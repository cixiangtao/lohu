import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, estimateContextByBytes, type ModelService } from '@lohu/core'
import { latestManualCompact } from '@lohu/protocol'
import { expect, test } from 'vitest'

for (const [mode, method] of [
  ['chat', 'model'],
  ['work', 'model'],
  ['chat', 'local'],
] as const) {
  test(`${mode} 自动压缩仅在发送时触发，重启后复用${method === 'model' ? '模型摘要' : '服务失败后的本地摘录'}并可回读原文`, async ({
    onTestFinished,
  }) => {
    const directory = await mkdtemp(join(tmpdir(), 'lohu-auto-compact-'))
    const decision = '确认沿用 4A 的模式切换组件'
    const padding = 'p'.repeat(450)
    const original = padding + decision + 'q'.repeat(450)
    const summary = '设计约定：' + decision
    const usage = { input: 800, output: 40, total: 840 }
    const evidence: string[] = []
    const requests: string[][] = []
    let first: string
    const model: ModelService = {
      analyzeContext: estimateContextByBytes,
      async decide(messages, tools, _signal, _instructions, reportUsage) {
        const last = messages.at(-1)!
        if (!tools.length) {
          evidence.push(last.text)
          if (method === 'local') throw Object.assign(new Error('unavailable'), { status: 503 })
          reportUsage?.(usage)
          return { kind: 'answer', text: summary }
        }
        if (last.role === 'tool') return { kind: 'answer', text: JSON.parse(last.text).text }
        requests.push(messages.map((message) => message.text))
        if (last.text.endsWith('核对原文')) {
          const args = { run_id: first, event: 0, offset: padding.length, length: decision.length }
          return {
            kind: 'tools',
            text: '',
            calls: [{ id: 'lookup', name: 'read_history', args: JSON.stringify(args) }],
          }
        }
        return { kind: 'answer', text: '已记录' }
      },
    }
    const open = () =>
      createRuntime({
        directory,
        database: join(directory, 'sessions.db'),
        profile: 'model',
        plugins: {
          modelProvider: {
            provide: ['modelProvider'],
            apply: (ctx) =>
              ctx.provide('modelProvider', { current: () => ({ name: 'fixture', service: model }) }),
          },
        },
      })
    let runtime = await open()
    onTestFinished(async () => {
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    })
    const id = mode === 'chat' ? runtime.createSession() : crypto.randomUUID()
    const initial =
      mode === 'chat' ? runtime.start(id, original) : runtime.createWork({ taskId: id, prompt: original })
    first = initial.id
    await initial.done
    const seed = (prompt: string) => {
      const run = runtime.sessions.begin(id, 'model', prompt)
      runtime.sessions.append(run, { kind: 'answer', text: '已记录' })
    }
    const addDiscussion = (topic: string) => {
      for (let i = 0; i < 7; i++) seed(topic + i + 'x'.repeat(6200))
    }
    addDiscussion('备选方案')
    const recent = '最近一轮保留原文'
    seed(recent)
    const session = () => runtime.sessions.get(id)!
    const cursor = session().cursor
    const preview = { mode, sessionId: id, model: 'fixture', prompt: '继续设计' }
    const analysis = await runtime.analyzeContext(preview)
    expect(analysis?.budget?.retainedTurns).toBeLessThan(session().runs.length)
    await runtime.analyzeContext({ ...preview, prompt: '继续设计侧栏' })
    expect(session().cursor).toBe(cursor)
    expect(evidence).toHaveLength(0)
    expect(requests).toHaveLength(1)

    await runtime.start(id, preview.prompt).done
    expect(evidence).toHaveLength(1)
    expect(evidence[0]).toContain(decision)
    expect(evidence[0]).not.toContain(preview.prompt)
    expect(session().runs.at(-1)?.status).toBe('answer')
    const record = latestManualCompact(session().runs)!
    expect(record).toMatchObject({ trigger: 'auto', method })
    expect(record.afterTokens).toBeLessThan(record.beforeTokens)
    if (method === 'model') expect(record).toMatchObject({ summary, model: 'fixture', usage })
    expect(requests.at(-1)).toContain(record.summary)
    expect(requests.at(-1)).toContain(recent)
    expect(requests.at(-1)).not.toContain(original)

    await runtime.close()
    runtime = await open()
    await runtime.start(id, '核对原文').done
    expect(evidence).toHaveLength(1)
    expect(requests.at(-1)).toContain(record.summary)
    expect(session().runs.at(-1)?.events.at(-1)).toMatchObject({ kind: 'answer', text: decision })

    addDiscussion('第二次讨论')
    await runtime.start(id, '合并新变更').done
    expect(evidence).toHaveLength(2)
    expect(evidence[1]).toContain(JSON.stringify(record.summary))
    expect(evidence[1]).toContain('第二次讨论')
    expect(evidence[1]).not.toContain(original)
    expect(latestManualCompact(session().runs)?.throughRound).toBeGreaterThan(record.throughRound)
  })
}

test('Work 自动压缩计入执行预算，暂停后复用已写入当前轮的摘要', async ({ onTestFinished }) => {
  const summary = '已确认只修改首页'
  const requests: string[][] = []
  let calls = 0
  const model: ModelService = {
    async decide(messages, tools, _signal, _instructions, reportUsage) {
      if (!tools.length) {
        calls++
        reportUsage?.({ input: 34_000, output: 10, total: 34_010 })
        return { kind: 'answer', text: summary }
      }
      requests.push(messages.map((m) => m.text))
      return { kind: 'answer', text: '继续更新首页' }
    },
  }
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'model',
    workLimits: { maxTokens: 34_000 },
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(() => runtime.close())
  const id = crypto.randomUUID()
  const first = runtime.sessions.beginWork!(id, '首页'.repeat(6000))!
  runtime.sessions.append(first, { kind: 'answer', text: '已确认' })
  const run = runtime.start(id, '继续')
  await run.done
  const paused = runtime.sessions.get(id)!
  expect(paused.runs.at(-1)?.events.at(-1)?.notice?.code).toBe('WORK_PAUSED_TOKEN_BUDGET')
  expect(requests).toHaveLength(0)
  await runtime.resumeWork(id, run.id, paused.cursor).done
  expect(calls).toBe(1)
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain(summary)
  expect(runtime.sessions.get(id)?.runs.at(-1)?.status).toBe('answer')
})
