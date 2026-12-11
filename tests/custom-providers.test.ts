import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'
import type { Message } from '@lohu/core'
import {
  LocalizedError,
  modelProtocols,
  newCustomProvider,
  type ModelProtocol,
  type ModelOutputDelta,
} from '@lohu/protocol'
import { customProvider } from '@lohu/providers'
import { openModelSettings } from '../apps/server/src/model-settings.ts'
import { claudeResult, responsesResult, sseFrame } from './fixtures/model-stream.ts'

test('restores the old Chat connection ID and keeps distinct protocols and paths at a shared root', async ({
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-custom-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'settings.json')
  const baseURL = 'https://fixture.invalid/team/v1'
  const oldId = 'custom-' + createHash('sha256').update(baseURL).digest('hex').slice(0, 24)
  await writeFile(
    file,
    JSON.stringify({
      providers: { [oldId]: { apiKey: 'legacy-secret', connection: { name: 'Original', baseURL } } },
    }),
  )
  const store = await openModelSettings(file)
  assert.deepEqual(store.providers().find((p) => p.id === oldId)?.custom, {
    protocol: 'chat-completions',
    auth: 'bearer',
    keyHeader: undefined,
    requestPath: '/chat/completions',
    stream: true,
  })
  const draft = { provider: newCustomProvider, baseURL, modelIds: ['vendor/shared', 'vendor/shared'] }
  await Promise.all([
    store.save({ ...draft, name: 'Responses', protocol: 'responses', apiKey: 'responses-secret' }),
    store.save({ ...draft, name: 'Messages', protocol: 'messages', auth: 'none' }),
    store.save({
      ...draft,
      name: 'Other route',
      protocol: 'responses',
      requestPath: 'gateway/run?api-version=1',
      auth: 'header',
      keyHeader: 'X-Tenant-Key',
      apiKey: 'other-secret',
    }),
  ])
  const custom = store.providers().filter((p) => p.custom)
  assert.equal(new Set(custom.map((p) => p.id)).size, 4)
  const messages = custom.find((p) => p.name === 'Messages')!
  assert.deepEqual(store.public(messages.id), { provider: messages.id, hasApiKey: false })
  assert.deepEqual(await store.catalog(messages.id), { configured: true, models: ['vendor/shared'] })
  assert.ok(store.active(messages.id))
  const responses = custom.find((p) => p.name === 'Responses')!
  await store.save({ provider: responses.id, name: 'New label', modelIds: ['other/alias'], stream: false })
  assert.deepEqual(await store.catalog(responses.id), { configured: true, models: ['other/alias'] })
  assert.equal(store.active(responses.id)?.apiKey, 'responses-secret')
  await assert.rejects(store.test({ provider: responses.id, requestPath: '/elsewhere' }), /另存/)
  await assert.rejects(store.save({ ...draft, protocol: 'responses' }), /API Key/)
  for (const invalid of [
    { protocol: 'other' },
    { modelIds: ['bad id'] },
    { requestPath: '//other.host/steal' },
    { requestPath: '../elsewhere' },
    { auth: 'header', keyHeader: 'host' },
    { stream: 'false' },
  ])
    await assert.rejects(store.save({ ...draft, apiKey: 'fixture', ...invalid }), LocalizedError)
  const restored = await openModelSettings(file)
  assert.deepEqual(restored.providers(), store.providers())
  assert.equal(restored.active(oldId)?.apiKey, 'legacy-secret')
  assert.doesNotMatch(JSON.stringify(restored.providers()), /-secret/)
})

for (const protocol of ['responses', 'messages', 'chat-completions'] as const) {
  test(
    'routes ' + protocol + ' tools, manual model probes and credentials through a custom endpoint',
    async ({ onTestFinished }) => {
      vi.stubEnv('OPENAI_CUSTOM_HEADERS', 'X-Ambient: do-not-send')
      vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'ambient')
      onTestFinished(() => {
        vi.unstubAllEnvs()
      })
      const model = 'team/shared'
      const baseURL = 'https://fixture.invalid/proxy/v1'
      const path = '/invoke?api-version=1'
      const calls: Record<string, unknown>[] = []
      const adapter = customProvider(
        {
          id: 'test',
          name: 'Fixture',
          baseURL,
          protocol,
          requestPath: path,
          auth: protocol === 'messages' ? 'header' : 'bearer',
          keyHeader: 'x-service-key',
          modelIds: [model],
          stream: protocol !== 'chat-completions',
        },
        {
          async fetch(input, init) {
            const req = new Request(input, init)
            assert.equal(req.method, 'POST')
            assert.equal(req.url, baseURL + path)
            assert.equal(req.redirect, 'error')
            assert.equal(req.headers.has('x-ambient'), false)
            assert.equal(
              req.headers.get('authorization'),
              protocol === 'messages' ? null : 'Bearer explicit-key',
            )
            assert.equal(req.headers.get('x-service-key'), protocol === 'messages' ? 'explicit-key' : null)
            assert.equal(req.headers.get('anthropic-version'), protocol === 'messages' ? '2023-06-01' : null)
            const body = await req.json()
            assert.equal(body.model, model)
            calls.push(body)
            const tool = calls.length === 1
            if (protocol === 'responses') {
              assert.ok(Array.isArray(body.input))
              assert.equal(body.reasoning, undefined)
              return responsesResult({
                status: 'completed',
                output: [
                  tool
                    ? { type: 'function_call', id: 'fc_1', call_id: 'tool1', name: 'read', arguments: '{}' }
                    : { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK' }] },
                ],
              })
            }
            if (protocol === 'messages') {
              assert.equal(body.stream, true)
              return tool
                ? claudeResult([{ type: 'tool_use', id: 'tool1', name: 'read', input: {} }], 'tool_use')
                : claudeResult([{ type: 'text', text: 'OK' }])
            }
            assert.equal(body.stream, undefined)
            return Response.json({
              choices: [
                {
                  finish_reason: tool ? 'tool_calls' : 'stop',
                  message: tool
                    ? {
                        role: 'assistant',
                        content: null,
                        tool_calls: [
                          { type: 'function', id: 'tool1', function: { name: 'read', arguments: '{}' } },
                        ],
                      }
                    : { role: 'assistant', content: 'OK' },
                },
              ],
            })
          },
        },
      )
      assert.deepEqual(await adapter.listModels('explicit-key'), [model])
      assert.equal(calls.length, 0)
      const service = adapter.createModel('explicit-key', model)
      const history: Message[] = [{ role: 'user', text: 'Read' }]
      const tools = [{ name: 'read', description: 'Read', parameters: { type: 'object' } }]
      const signal = AbortSignal.timeout(3000)
      const output: ModelOutputDelta[] = []
      const decide = () =>
        service.decide(history, tools, signal, undefined, undefined, (part) => output.push(part))
      const first = await decide()
      assert.equal(first.kind, 'tools')
      history.push(
        { role: 'request', text: first.text, calls: first.calls },
        { role: 'tool', id: 'tool1', text: 'tool evidence' },
      )
      assert.deepEqual(await decide(), { kind: 'answer', text: 'OK' })
      assert.match(JSON.stringify(calls[1]), /tool evidence/)
      await adapter.testModel!('explicit-key')
      assert.equal(calls[2][protocol === 'responses' ? 'max_output_tokens' : 'max_tokens'], 64)
      assert.equal(calls[2].tools, undefined)
      assert.doesNotMatch(JSON.stringify(calls[2]), /tool evidence/)
    },
  )
}

test('paginates a Messages catalog and omits credentials on an unauthenticated connection', async () => {
  const urls: string[] = []
  const adapter = customProvider(
    {
      id: 'custom',
      name: 'Local',
      baseURL: 'http://localhost:8765/v1',
      protocol: 'messages',
      auth: 'none',
      requestPath: '/messages',
      stream: false,
      modelIds: [],
    },
    {
      async fetch(input, init) {
        const request = new Request(input, init)
        assert.equal(request.headers.has('authorization'), false)
        assert.equal(request.headers.has('x-api-key'), false)
        urls.push(request.url)
        const cursor = new URL(request.url).searchParams.get('after_id')
        return Response.json({
          data: [{ id: cursor ? 'second' : 'first' }],
          has_more: !cursor,
          last_id: cursor ? 'second' : 'first',
        })
      },
    },
  )
  assert.deepEqual(await adapter.listModels(''), ['first', 'second'])
  assert.deepEqual(urls, [
    'http://localhost:8765/v1/models',
    'http://localhost:8765/v1/models?after_id=first',
  ])
})

test('retries compatible streams without usage options only when the endpoint rejects that field', async () => {
  const protocol: ModelProtocol = 'chat-completions'
  const options: unknown[] = []
  const adapter = customProvider(
    {
      id: 'local',
      name: 'Local',
      baseURL: 'https://fixture.invalid/v1',
      protocol,
      auth: 'none',
      requestPath: modelProtocols[protocol].path,
      stream: true,
      modelIds: [],
    },
    {
      async fetch(input, init) {
        const request = new Request(input, init)
        const body = await request.json()
        options.push(body.stream_options)
        if (body.stream_options)
          return Response.json(
            { error: { message: 'unknown stream_options', param: 'stream_options' } },
            { status: 400 },
          )
        return new Response(
          sseFrame({
            id: 'reply',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'test',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          }) + 'data: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    },
  )
  const deltas: ModelOutputDelta[] = []
  assert.deepEqual(
    await adapter
      .createModel('', 'test')
      .decide(
        [{ role: 'user', text: 'test' }],
        [],
        AbortSignal.timeout(3000),
        undefined,
        undefined,
        (delta) => deltas.push(delta),
      ),
    { kind: 'answer', text: 'OK' },
  )
  assert.deepEqual(options, [{ include_usage: true }, undefined])
  assert.deepEqual(deltas, [{ channel: 'answer', text: 'OK' }])
})

test('a bounded connection probe handles newer token limits and recognizes a valid budget-limited reply', async () => {
  const budgets: unknown[][] = []
  const adapter = customProvider(
    {
      id: 'test',
      name: 'Proxy',
      baseURL: 'https://fixture.invalid/v1',
      protocol: 'chat-completions',
      requestPath: '/chat/completions',
      auth: 'none',
      stream: false,
      modelIds: ['reasoner'],
    },
    {
      async fetch(input, init) {
        const body = await new Request(input, init).json()
        budgets.push([body.max_tokens, body.max_completion_tokens])
        if (body.max_tokens)
          return Response.json(
            { error: { message: 'Use max_completion_tokens instead of max_tokens', param: 'max_tokens' } },
            { status: 400 },
          )
        return Response.json({
          choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '' } }],
        })
      },
    },
  )
  await adapter.testModel!('')
  assert.deepEqual(budgets, [
    [64, undefined],
    [undefined, 64],
  ])
})

test('a rejected model or credential never replays a generation request with different options', async () => {
  let attempts = 0
  const adapter = customProvider(
    {
      id: 'test',
      name: 'Proxy',
      baseURL: 'https://fixture.invalid/v1',
      protocol: 'chat-completions',
      requestPath: '/chat/completions',
      auth: 'bearer',
      stream: true,
      modelIds: ['unknown'],
    },
    {
      async fetch() {
        attempts++
        return Response.json({ error: { message: 'Unknown model', param: 'model' } }, { status: 400 })
      },
    },
  )
  await assert.rejects(
    adapter.testModel!('fixture'),
    (error) => error instanceof LocalizedError && error.notice?.code === 'MODEL_PROBE_FAILED',
  )
  assert.equal(attempts, 1)
})
