import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'
import { createRuntime, type Message } from '@lohu/core'
import {
  LocalizedError,
  modelReference,
  newCompatibleProvider,
  type ModelOutputDelta,
  type ModelUsage,
} from '@lohu/protocol'
import { openRouterProvider } from '@lohu/providers'
import { openModelSettings } from '../apps/server/src/model-settings.ts'
import { openChatGateway } from './fixtures/chat-gateway.ts'
import { sseFrame } from './fixtures/model-stream.ts'

test('OpenRouter checks the account catalog, scopes the key and filters non-tool models', async ({
  onTestFinished,
}) => {
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', 'X-Account-Token: native-only\nAuthorization: Bearer native-only')
  vi.stubEnv('OPENAI_ORG_ID', 'native-org')
  vi.stubEnv('OPENAI_ADMIN_KEY', 'native-admin')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const adapter = openRouterProvider({
    async fetch(input, init) {
      const request = new Request(input, init)
      assert.equal(request.url, 'https://openrouter.ai/api/v1/models/user')
      assert.equal(request.headers.has('x-account-token'), false)
      assert.equal(request.headers.has('openai-organization'), false)
      if (request.headers.get('authorization') !== 'Bearer router-valid')
        return Response.json({ error: { message: 'Rejected router-invalid' } }, { status: 401 })
      const valid = { id: 'vendor/model:free', supported_parameters: ['tools'] }
      return Response.json({
        data: [
          valid,
          valid,
          { id: 'invalid model' },
          { id: 'no-tools', supported_parameters: [] },
          { id: 'not-text', supported_parameters: ['tools'], architecture: { output_modalities: ['image'] } },
        ],
      })
    },
  })
  assert.deepEqual(await adapter.listModels('router-valid'), ['vendor/model:free'])
  await assert.rejects(
    adapter.listModels('router-invalid'),
    (error) =>
      error instanceof LocalizedError &&
      error.notice?.code === 'PROVIDER_KEY_REJECTED' &&
      !error.message.includes('router-invalid'),
  )
})

test('OpenRouter streams tools and usage, replays the signed batch, and forwards the upstream model ID verbatim', async () => {
  const model = 'anthropic/fixture:free'
  const bodies: {
    model: string
    messages: Record<string, unknown>[]
    reasoning?: unknown
    provider?: unknown
    stream?: boolean
  }[] = []
  const adapter = openRouterProvider({
    async fetch(input, init) {
      const request = new Request(input, init)
      assert.equal(request.url, 'https://openrouter.ai/api/v1/chat/completions')
      assert.equal(request.headers.get('authorization'), 'Bearer router-key')
      const body = await request.json()
      bodies.push(body)
      if (!body.stream)
        return Response.json({
          object: 'chat.completion',
          id: 'second',
          created: 0,
          model,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Ready' } }],
        })
      const base = { id: 'first', object: 'chat.completion.chunk', created: 0, model }
      const chunk = (delta: object, finish_reason: string | null = null) =>
        sseFrame({ ...base, choices: [{ index: 0, delta, finish_reason }] })
      const detail = { type: 'reasoning.encrypted', index: 0 }
      return new Response(
        [
          chunk({
            role: 'assistant',
            content: 'Checking',
            reasoning_details: [{ ...detail, data: 'part1' }],
          }),
          chunk({
            reasoning_details: [{ ...detail, data: 'part2' }],
            tool_calls: [
              { index: 0, id: 'call_1', type: 'function', function: { name: 'read', arguments: '{"path":' } },
            ],
          }),
          chunk({ tool_calls: [{ index: 0, function: { arguments: '"notes"}' } }] }, 'tool_calls'),
          sseFrame({
            ...base,
            choices: [],
            usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
          }),
          'data: [DONE]\n\n',
        ].join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  })
  const service = adapter.createModel('router-key', model, { reasoningEffort: 'high' })
  const history: Message[] = [{ role: 'user', text: 'Read notes' }]
  const tools = [{ name: 'read', description: 'Read', parameters: { type: 'object' } }]
  const signal = AbortSignal.timeout(3000)
  const deltas: ModelOutputDelta[] = []
  const usage: ModelUsage[] = []
  const first = await service.decide(
    history,
    tools,
    signal,
    undefined,
    (part) => usage.push(part),
    (part) => deltas.push(part),
  )
  assert.equal(first.kind, 'tools')
  assert.deepEqual(first.calls, [{ id: 'call_1', name: 'read', args: '{"path":"notes"}' }])
  history.push(
    { role: 'request', calls: first.calls, text: first.text },
    { role: 'tool', id: 'call_1', text: 'Notes' },
  )
  assert.deepEqual(await service.decide(history, tools, signal), { kind: 'answer', text: 'Ready' })
  assert.deepEqual(
    bodies.map((body) => body.model),
    [model, model],
  )
  assert.deepEqual(bodies[0].reasoning, { effort: 'high' })
  assert.deepEqual(bodies[0].provider, { require_parameters: true })
  assert.deepEqual(bodies[1].messages.at(-2)?.reasoning_details, [
    { type: 'reasoning.encrypted', index: 0, data: 'part1part2' },
  ])
  assert.equal(bodies[1].messages.at(-1)?.tool_call_id, 'call_1')
  assert.deepEqual(deltas, [{ channel: 'answer', text: 'Checking' }])
  assert.equal(usage[0]?.total, 16)
  await adapter.createModel('router-key', model).decide(history, tools, signal)
  const restored = bodies[2].messages
  assert.match(String(restored.at(-2)?.content), /Recorded tool calls/)
  assert.deepEqual(restored.at(-1), { role: 'user', content: 'Recorded tool result (call_1):\nNotes' })
})

test('compatible connections keep model references and keys bound to their endpoint across saves and restarts', async ({
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-gateways-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'models.json')
  const east = await openChatGateway('east-secret', 'rotated-secret')
  onTestFinished(() => east.close())
  const west = await openChatGateway('west-secret')
  onTestFinished(() => west.close())
  const store = await openModelSettings(path)
  const runtime = await createRuntime({
    profile: 'scripted',
    directory,
    database: ':memory:',
    plugins: { modelProvider: store.modelProvider },
  })
  onTestFinished(() => runtime.close())
  const first = {
    provider: newCompatibleProvider,
    name: 'East',
    baseURL: east.baseURL + '/',
    apiKey: 'east-secret',
  }
  const second = {
    provider: newCompatibleProvider,
    name: 'West',
    baseURL: west.baseURL,
    apiKey: 'west-secret',
  }
  await store.test(first)
  assert.equal(
    store.providers().some(({ baseURL }) => baseURL),
    false,
  )
  await Promise.all([store.save(first), store.save(second)])
  const [a, b] = store.providers().filter(({ baseURL }) => baseURL)
  assert.equal(a.baseURL, east.baseURL)
  assert.equal(b.baseURL, west.baseURL)
  assert.notEqual(a.id, b.id)
  assert.doesNotMatch(JSON.stringify(store.providers()), /east-secret|west-secret/)
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  assert.deepEqual(await store.catalog(a.id), { configured: true, models: [east.model] })
  assert.deepEqual(await store.catalog(b.id), { configured: true, models: [west.model] })

  // A new address or a redirected request cannot reuse a saved key.
  await assert.rejects(store.test({ ...second, baseURL: west.baseURL + '/other', apiKey: '' }), /API Key/)
  await assert.rejects(store.test({ provider: a.id, baseURL: west.baseURL }))
  await assert.rejects(store.save({ provider: 'openai', baseURL: east.baseURL, apiKey: 'unused' }))
  assert.deepEqual(
    west.requests.map(({ authorization }) => authorization),
    ['Bearer west-secret'],
  )
  const before = east.requests.length
  await assert.rejects(store.test({ ...first, baseURL: east.baseURL + '/redirect' }))
  assert.deepEqual(
    east.requests.slice(before).map(({ path }) => path),
    ['/v1/redirect/models'],
  )

  const session = runtime.sessions.create()
  const selection = modelReference(a.id, east.model)
  const inFlight = runtime.start(session, 'First', selection)
  await store.save({ provider: a.id, apiKey: 'rotated-secret' })
  await inFlight.done
  await runtime.start(session, 'Second', selection).done
  const taskId = crypto.randomUUID()
  await runtime.createWork({ taskId, prompt: 'Run on West', model: modelReference(b.id, west.model) }).done
  assert.equal(runtime.sessions.get(taskId)?.runs[0].status, 'answer')
  assert.deepEqual(
    east.requests
      .filter(({ model }) => model)
      .map(({ model, authorization, path }) => [model, authorization, path]),
    [
      [east.model, 'Bearer east-secret', '/v1/chat/completions'],
      [east.model, 'Bearer rotated-secret', '/v1/chat/completions'],
    ],
  )
  assert.equal(west.requests.at(-1)?.authorization, 'Bearer west-secret')
  assert.equal(west.requests.at(-1)?.model, east.model)

  await store.save({ ...first, name: 'Renamed', baseURL: east.baseURL, apiKey: 'rotated-secret' })
  const restored = await openModelSettings(path)
  assert.deepEqual(
    restored
      .providers()
      .filter(({ baseURL }) => baseURL)
      .map(({ id, name }) => [id, name]),
    [
      [a.id, 'Renamed'],
      [b.id, 'West'],
    ],
  )
  await restored.test({ provider: a.id })
  assert.equal(east.requests.at(-1)?.authorization, 'Bearer rotated-secret')
  await restored.test({ provider: b.id })
  assert.equal(west.requests.at(-1)?.authorization, 'Bearer west-secret')
})

test('rejects invalid gateway addresses and keeps registrations private until a successful write', async ({
  onTestFinished,
}) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-invalid-gateway-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const store = await openModelSettings(join(directory, 'missing', 'models.json'))
  for (const baseURL of [
    '',
    'relative/v1',
    'file:///models',
    'https://key@host/v1',
    'https://host/v1?token=a',
    'https://host/v1#hash',
    'https://host/' + '界'.repeat(240),
  ]) {
    await assert.rejects(
      store.save({ provider: newCompatibleProvider, baseURL, apiKey: 'fixture' }),
      (error) => error instanceof LocalizedError && error.notice?.code === 'INVALID_MODEL_BASE_URL',
    )
  }
  await assert.rejects(
    store.save({ provider: newCompatibleProvider, baseURL: 'https://example.test/v1', apiKey: 'fixture' }),
    { code: 'ENOENT' },
  )
  assert.equal(
    store.providers().some(({ baseURL }) => baseURL),
    false,
  )
})
