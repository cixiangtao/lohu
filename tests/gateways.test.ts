import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { Message } from '@lohu/core'
import { LocalizedError, type ModelOutputDelta, type ModelUsage } from '@lohu/protocol'
import { openRouterProvider } from '@lohu/providers'
import { sseFrame } from './fixtures/model-stream.ts'

test('OpenRouter checks the account catalog, scopes the key and filters non-tool models', async () => {
  const adapter = openRouterProvider({
    async fetch(input, init) {
      const request = new Request(input, init)
      assert.equal(request.url, 'https://openrouter.ai/api/v1/models/user')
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
