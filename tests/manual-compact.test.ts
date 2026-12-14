import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, estimateContextByBytes, type ModelService } from '@lohu/core'
import { expect, test } from 'vitest'

for (const mode of ['chat', 'work'] as const) {
  test(mode + ' 主动压缩改变预览和真实请求，重启后可按原始事件回查', async ({ onTestFinished }) => {
    const directory = await mkdtemp(join(tmpdir(), 'lohu-compact-'))
    const marker = 'middle-evidence-294'
    const text = 'p'.repeat(3000) + marker + 'q'.repeat(3000)
    const summaries: string[] = []
    const summary = '已记录中段编号，必要时查询第一轮原文。'
    let first: string
    const model: ModelService = {
      analyzeContext: estimateContextByBytes,
      async decide(messages, tools, _signal, _instructions, reportUsage) {
        const last = messages.at(-1)!
        if (!tools.length) {
          summaries.push(last.text)
          reportUsage?.({ input: 1300, output: 25, total: 1325 })
          return { kind: 'answer', text: summary + first }
        }
        if (last.role === 'tool') return { kind: 'answer', text: JSON.parse(last.text).text }
        if (last.text.endsWith('original')) return { kind: 'answer', text: 'Recorded' }
        if (last.text.endsWith('recover')) {
          expect(messages.some((m) => m.text === summary + first)).toBe(true)
          expect(messages.some((m) => m.text.includes(marker))).toBe(false)
          expect(messages.some((m) => m.text.includes('search_history'))).toBe(true)
          expect(messages.some((m) => m.text.includes('recent intact'))).toBe(true)
          return {
            kind: 'tools',
            text: '',
            calls: [
              {
                id: 'recover',
                name: 'read_history',
                args: JSON.stringify({
                  scope: 'current',
                  run_id: first,
                  event: 0,
                  offset: 3000,
                  length: marker.length,
                }),
              },
            ],
          }
        }
        return { kind: 'answer', text: 'done' }
      },
    }
    const open = () =>
      createRuntime({
        directory,
        database: join(directory, 'state.db'),
        profile: 'model',
        plugins: {
          modelProvider: {
            provide: ['modelProvider'],
            apply: (ctx) =>
              ctx.provide('modelProvider', { current: () => ({ service: model, name: 'fixture' }) }),
          },
        },
      })
    let runtime = await open()
    onTestFinished(async () => {
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    })
    const id = mode === 'chat' ? runtime.createSession() : crypto.randomUUID()
    const task =
      mode === 'chat'
        ? runtime.start(id, text + ' original')
        : runtime.createWork({ taskId: id, prompt: text + ' original' })
    first = task.id
    expect((await runtime.compact(id)).status).toBe('busy')
    await task.done
    await runtime.start(id, 'recent intact').done
    const request = { mode, sessionId: id, model: 'fixture', prompt: 'recover' }
    const before = (await runtime.analyzeContext(request))!
    const result = await runtime.compact(id, 'fixture')
    expect(result.status).toBe('compacted')
    if (result.status !== 'compacted') throw new Error('expected compaction')
    expect(result.record).toMatchObject({
      fromRound: 1,
      throughRound: 1,
      turns: 1,
      retainedTurns: 1,
      method: 'model',
      trigger: 'manual',
      model: 'fixture',
      summary: summary + first,
      usage: { total: 1325 },
    })
    expect(summaries[0]).toContain(marker)
    expect(summaries[0]).not.toContain('recent intact')
    if (mode === 'chat') {
      const child = crypto.randomUUID()
      const runId = runtime.sessions.get(id)!.runs.at(-1)!.id
      runtime.sessions.forkChat!({ sessionId: id, runId, kind: 'branch' }, child)
      const runs = runtime.sessions.get(child)!.runs
      const copy = runs.at(-1)!.events.find((event) => event.kind === 'manual-compact')
      expect(copy?.record).toMatchObject({ throughRunId: runs[0].id, summary: summary + runs[0].id })
    }
    const cursor = runtime.sessions.get(id)!.cursor
    expect((await runtime.compact(id)).status).toBe('empty')
    expect(summaries).toHaveLength(1)
    expect(runtime.sessions.get(id)!.cursor).toBe(cursor)
    await runtime.close()
    runtime = await open()
    const after = (await runtime.analyzeContext(request))!
    expect(after.tokens.history).toBeLessThan(before.tokens.history)
    expect(result.record.beforeTokens - result.record.afterTokens).toBe(
      before.tokens.history - after.tokens.history,
    )
    await runtime.start(id, 'recover').done
    expect(runtime.sessions.get(id)!.runs.at(-1)!.events.at(-1)).toMatchObject({
      kind: 'answer',
      text: marker,
    })
    expect(runtime.sessions.get(id)!.runs[0].prompt).toContain(marker)
  })
}
test('空会话和短对话保持原记录，不生成压缩事件', async ({ onTestFinished }) => {
  const runtime = await createRuntime({ profile: 'scripted', database: ':memory:', directory: tmpdir() })
  onTestFinished(() => runtime.close())
  const id = runtime.createSession()
  expect(await runtime.compact(id, null)).toEqual({ status: 'empty' })
  const run = runtime.sessions.begin(id, 'scripted', 'hi')
  runtime.sessions.append(run, { kind: 'answer', text: 'hello' })
  const cursor = runtime.sessions.get(id)!.cursor
  expect(await runtime.compact(id, null)).toEqual({ status: 'empty' })
  expect(runtime.sessions.get(id)!.cursor).toBe(cursor)
})

test('模型摘要和默认摘录都太长时，保存更短的摘录与用量，重复压缩不再计费', async ({ onTestFinished }) => {
  let calls = 0
  const model: ModelService = {
    async decide(_messages, _tools, _signal, _instructions, reportUsage) {
      calls++
      reportUsage?.({ input: 300, output: 200, total: 500 })
      return { kind: 'answer', text: 'summary'.repeat(150) }
    },
  }
  const runtime = await createRuntime({
    profile: 'model',
    database: ':memory:',
    directory: tmpdir(),
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(() => runtime.close())
  const id = runtime.createSession()
  const run = runtime.sessions.begin(id, 'model', 'x'.repeat(480))
  runtime.sessions.append(run, { kind: 'answer', text: 'ok' })
  const result = await runtime.compact(id)
  expect(result).toMatchObject({ status: 'compacted', record: { method: 'local', usage: { total: 500 } } })
  if (result.status === 'compacted')
    expect(result.record.afterTokens).toBeLessThan(result.record.beforeTokens)
  expect(await runtime.compact(id)).toEqual({ status: 'empty' })
  expect(calls).toBe(1)
})

test('手动压缩去重并拒绝写入过期结果，取消时不降级覆盖历史', async ({ onTestFinished }) => {
  let resolve!: (text: string) => void
  const pending = new Promise<string>((done) => {
    resolve = done
  })
  let calls = 0
  const model: ModelService = {
    async decide() {
      calls++
      return { kind: 'answer', text: await pending }
    },
  }
  const runtime = await createRuntime({
    profile: 'model',
    database: ':memory:',
    directory: tmpdir(),
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(() => runtime.close())
  const id = runtime.createSession()
  function add(prompt: string) {
    const run = runtime.sessions.begin(id, 'model', prompt)
    runtime.sessions.append(run, { kind: 'answer', text: '已确认' })
  }
  add('保留原决定。'.repeat(600))
  const cancel = new AbortController()
  const interrupted = runtime.compact(id, undefined, cancel.signal)
  expect(await runtime.compact(id)).toEqual({ status: 'busy' })
  expect(calls).toBe(1)
  cancel.abort()
  await expect(interrupted).rejects.toBe(cancel.signal.reason)

  const stale = runtime.compact(id)
  add('另一页已经追加了消息')
  resolve('过期摘要')
  await expect(stale).rejects.toMatchObject({ notice: { code: 'COMPACT_STALE' } })
  expect(runtime.sessions.get(id)?.runs.flatMap((r) => r.events.map((e) => e.kind))).toEqual([
    'answer',
    'answer',
  ])
  const result = await runtime.compact(id, null)
  expect(result).toMatchObject({
    status: 'compacted',
    record: { method: 'local', trigger: 'manual', retainedTurns: 1 },
  })
  expect(calls).toBe(2)
})

test('摘要返回工具请求时不执行工具，改用本地摘录并记录服务商用量', async ({ onTestFinished }) => {
  const model: ModelService = {
    async decide(_messages, _tools, _signal, _instructions, reportUsage) {
      reportUsage?.({ input: 750, output: 10, total: 760 })
      return { kind: 'tools', text: '错误的摘要', calls: [{ id: 'bad', name: 'unexpected', args: '{}' }] }
    },
  }
  const runtime = await createRuntime({
    profile: 'model',
    database: ':memory:',
    directory: tmpdir(),
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(() => runtime.close())
  const id = runtime.createSession()
  const run = runtime.sessions.begin(id, 'model', '确认采用浅色导航。'.repeat(300))
  runtime.sessions.append(run, { kind: 'answer', text: '已确认' })
  const result = await runtime.compact(id)
  expect(result).toMatchObject({ status: 'compacted', record: { method: 'local', usage: { total: 760 } } })
  expect(runtime.sessions.get(id)?.runs[0].events.map((e) => e.kind)).toEqual(['answer', 'manual-compact'])
  if (result.status === 'compacted') expect(result.record.summary).toContain('确认采用浅色导航')
})
