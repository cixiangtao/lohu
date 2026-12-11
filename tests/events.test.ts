import { test } from 'vitest'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '@lohu/core'
import { openAIPlugin } from '@lohu/plugin-openai'
import { webServer } from '@lohu/server'
import type { Change, Session } from '@lohu/protocol'
import { sseFrame } from './fixtures/model-stream.ts'

function readFrames(stream: Response) {
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  return async function frame(): Promise<Change> {
    while (!pending.includes('\n\n')) {
      const result = await reader.read()
      if (result.done) throw new Error('premature end')
      pending += result.value
    }
    const end = pending.indexOf('\n\n')
    const raw = pending.slice(0, end)
    pending = pending.slice(end + 2)
    const line = raw.split('\n').find((line) => line.startsWith('data: '))
    if (!line) throw new Error('missing event data')
    return JSON.parse(line.slice(6)) as Change
  }
}

test('SSE replays missed events and follows new turns on the same connection', async (context) => {
  const directory = fileURLToPath(new URL('../examples/notes', import.meta.url))
  const rt = await createRuntime({ profile: 'scripted', directory, database: ':memory:' })
  const server = webServer(rt, directory)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const controller = new AbortController()
  context.onTestFinished(async () => {
    controller.abort()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rt.close()
  })
  const id = rt.sessions.create(),
    route = url + '/api/sessions/' + id
  await rt.start(id, '这个项目怎么启动？').done
  const snapshot = (await (await fetch(route)).json()) as Session
  const changes = rt.sessions.changes(id, 0)
  assert.equal(changes.at(-1)?.sequence, snapshot.cursor)
  const previous = changes.at(-2)!.sequence
  const stream = await fetch(route + '/events?after=0', {
    headers: { 'Last-Event-ID': String(previous) },
    signal: controller.signal,
  })
  const frame = readFrames(stream)
  assert.equal((await frame()).sequence, snapshot.cursor)
  await rt.start(id, '搜索 Node').done
  assert.equal((await frame()).event.kind, 'started')
  const latest = rt.sessions.get(id)!.runs.at(-1)!
  assert.equal(latest.status, 'answer')
  assert.ok(latest.events.some((e) => e.kind === 'result' && e.text.includes('README.md:')))
  assert.equal(rt.sessions.list()[0].count, 2)
})

test('Responses 的推理摘要、模型说明和未写完的正文会在完成前通过 SSE 到达', async (context) => {
  const upstream = new TransformStream<Uint8Array, Uint8Array>()
  const writer = upstream.writable.getWriter()
  const encoder = new TextEncoder()
  const emit = (...events: object[]) => writer.write(encoder.encode(events.map(sseFrame).join('')))
  const directory = fileURLToPath(new URL('../examples/notes', import.meta.url))
  const rt = await createRuntime({
    profile: 'model',
    directory,
    database: ':memory:',
    plugins: {
      modelProvider: openAIPlugin(() => ({ apiKey: 'fixture', defaultModel: 'gpt-6.2-astra' }), {
        async fetch(input, init) {
          const request = new Request(input, init)
          const body = await request.json()
          assert.equal(body.stream, true)
          assert.equal(body.reasoning.summary, 'auto')
          return new Response(upstream.readable, { headers: { 'content-type': 'text/event-stream' } })
        },
      }),
    },
  })
  const server = webServer(rt, directory)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const controller = new AbortController()
  context.onTestFinished(async () => {
    await writer.abort().catch(() => undefined)
    controller.abort()
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await Promise.all([closed, rt.close()])
  })
  const id = rt.sessions.create()
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/sessions/${id}`
  const frame = readFrames(await fetch(`${url}/events?after=0`, { signal: controller.signal }))
  const run = rt.start(id, '写启动步骤', 'gpt-6.2-astra')
  assert.equal((await frame()).event.kind, 'started')
  assert.equal((await frame()).event.kind, 'step')

  const parts = ['定位入口。', '核对启动脚本。', '查阅文档。', '确认运行方式。'].map((text) => ({
    type: 'summary_text',
    text,
  }))
  const firstPart = { output_index: 0, summary_index: 0 }
  await emit(
    { type: 'response.reasoning_summary_text.delta', ...firstPart, delta: '定位' },
    { type: 'response.reasoning_summary_text.done', ...firstPart, text: '定位入口。' },
  )
  assert.deepEqual((await frame()).event, { kind: 'model-output', channel: 'reasoning', text: '定位入口。' })
  await emit(
    { type: 'response.reasoning_summary_part.done', ...firstPart, part: parts[0] },
    { type: 'response.reasoning_summary_part.done', output_index: 0, summary_index: 1, part: parts[1] },
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: { type: 'reasoning', summary: parts.slice(0, 3) },
    },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'message', phase: 'commentary' } },
    { type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: '我先列出步骤。' },
    { type: 'response.output_text.delta', output_index: 2, content_index: 0, delta: '**运行' },
  )
  for (const [channel, text] of [
    ['reasoning', '\n\n核对启动脚本。\n\n查阅文档。'],
    ['commentary', '我先列出步骤。'],
    ['answer', '**运行'],
  ]) {
    assert.deepEqual((await frame()).event, { kind: 'model-output', channel, text })
  }
  assert.equal(rt.sessions.get(id)?.runs[0]?.status, 'running')

  const text = '**运行** `node index.mjs`。'
  await emit({
    type: 'response.completed',
    response: {
      status: 'completed',
      output: [
        { type: 'reasoning', summary: parts },
        { type: 'message', phase: 'commentary', content: [{ type: 'output_text', text: '我先列出步骤。' }] },
        { type: 'message', phase: 'final_answer', content: [{ type: 'output_text', text }] },
      ],
    },
  })
  assert.deepEqual((await frame()).event, {
    kind: 'model-output',
    channel: 'reasoning',
    text: '\n\n确认运行方式。',
  })
  assert.deepEqual((await frame()).event, { kind: 'answer', text })
  await run.done
  assert.equal(rt.sessions.get(id)?.runs[0]?.status, 'answer')
})
