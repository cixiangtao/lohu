import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { Message } from '@lohu/core'
import { LocalizedError, type ModelOutputDelta, type ModelUsage } from '@lohu/protocol'
import { anthropicProvider } from '@lohu/providers'
import { claudeResult } from './fixtures/model-stream.ts'

test('streams Claude text and returns signed parallel tool calls, images, failures and cache usage', async () => {
  const model = 'claude-sonnet-5-5'
  const requests: Record<string, unknown>[] = []
  const signed = { type: 'thinking' as const, thinking: '', signature: 'test-signature' }
  const provider = anthropicProvider({
    async fetch(input, init) {
      const request = new Request(input, init)
      assert.equal(request.url, 'https://api.anthropic.com/v1/messages')
      assert.equal(request.headers.get('authorization'), 'Bearer fixture-claude')
      requests.push(await request.json())
      if (requests.length === 1)
        return claudeResult(
          [
            signed,
            { type: 'tool_use', id: 'one', name: 'read', input: { path: 'image' } },
            { type: 'tool_use', id: 'two', name: 'read', input: { path: 'missing' } },
          ],
          'tool_use',
        )
      return claudeResult(
        [{ type: 'text', text: 'Done.' }],
        requests.length === 3 ? 'max_tokens' : 'end_turn',
      )
    },
  })
  const service = provider.createModel('fixture-claude', model, { reasoningEffort: 'high' })
  const tools = [
    {
      name: 'read',
      description: 'Read a file',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  ]
  const signal = AbortSignal.timeout(3000)
  const history: Message[] = [{ role: 'user', text: 'Read both.' }]
  const deltas: ModelOutputDelta[] = []
  const usage: ModelUsage[] = []
  const preview = service.analyzeContext?.({ history: [], prompt: 'Read both.', tools })
  assert.equal(preview?.contextWindow, 1_000_000)
  assert.ok(preview.tokens.instructions && preview.tokens.toolDefinitions && preview.tokens.draft)
  const first = await service.decide(
    history,
    tools,
    signal,
    'Use the read tool.',
    (value) => usage.push(value),
    (delta) => deltas.push(delta),
  )
  assert.equal(first.kind, 'tools')
  assert.deepEqual(first.calls, [
    { id: 'one', name: 'read', args: '{"path":"image"}' },
    { id: 'two', name: 'read', args: '{"path":"missing"}' },
  ])
  history.push(
    { role: 'assistant', text: 'Saved Work progress for reference:\nEarlier files were checked.' },
    { role: 'request', calls: first.calls, text: first.text },
    { role: 'tool', id: 'one', text: 'Screenshot', images: [{ mimeType: 'image/png', data: 'dGVzdA==' }] },
    { role: 'tool', id: 'two', text: 'Missing', failed: true },
  )
  const answer = await service.decide(history, tools, signal, undefined, undefined, (delta) =>
    deltas.push(delta),
  )
  assert.deepEqual(answer, { kind: 'answer', text: 'Done.' })
  assert.deepEqual(deltas, [{ channel: 'answer', text: 'Done.' }])
  assert.deepEqual(usage, [{ input: 15, cachedInput: 3, output: 4, total: 19 }])
  assert.equal(requests[0].model, model)
  assert.match(String(requests[0].system), /Use the read tool\./)
  assert.deepEqual(requests[0].output_config, { effort: 'high' })
  assert.deepEqual(requests[0].tools, [
    { name: 'read', description: 'Read a file', input_schema: tools[0].parameters },
  ])
  const turns = requests[1].messages as { role: string; content: unknown[] }[]
  assert.deepEqual(
    turns.map(({ role }) => role),
    ['user', 'assistant', 'user', 'assistant', 'user'],
  )
  assert.deepEqual(turns[3].content[0], signed)
  assert.deepEqual(turns[4].content, [
    {
      type: 'tool_result',
      tool_use_id: 'one',
      content: [
        { type: 'text', text: 'Screenshot' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'dGVzdA==' } },
      ],
    },
    { type: 'tool_result', tool_use_id: 'two', content: 'Missing', is_error: true },
  ])
  // Resuming after a restart only has the public tool transcript.
  await assert.rejects(
    service.decide(structuredClone(history), [], signal),
    (error) => error instanceof LocalizedError && error.notice?.code === 'MODEL_INCOMPLETE',
  )
  assert.match(JSON.stringify(requests[2].messages), /Recorded tool calls/)
  assert.match(JSON.stringify(requests[2].messages), /Missing/)
  assert.doesNotMatch(JSON.stringify(requests[2].messages), /test-signature|tool_result/)
})

test('loads all Claude model pages and keeps connection errors free of credentials', async () => {
  const paths: string[] = []
  const provider = anthropicProvider({
    async fetch(input, init) {
      const request = new Request(input, init)
      const url = new URL(request.url)
      assert.equal(url.origin, 'https://api.anthropic.com')
      paths.push(url.pathname)
      if (request.headers.get('authorization') === 'Bearer fixture-bad')
        return Response.json({ error: { message: 'Rejected fixture-bad' } }, { status: 401 })
      const next = url.searchParams.get('after_id') === 'first'
      const id = next ? 'second' : 'first'
      return Response.json({ data: [{ id }], has_more: !next, first_id: id, last_id: id })
    },
  })
  assert.deepEqual(await provider.listModels('fixture-good'), ['first', 'second'])
  await assert.rejects(
    provider.listModels('fixture-bad'),
    (error) =>
      error instanceof LocalizedError &&
      error.notice?.code === 'PROVIDER_KEY_REJECTED' &&
      !error.message.includes('fixture-bad'),
  )
  assert.deepEqual(paths, ['/v1/models', '/v1/models', '/v1/models'])
})
