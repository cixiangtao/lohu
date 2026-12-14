import { spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { createRuntime, SessionBusy, type ModelService, type ToolProvider } from '@lohu/core'
import { requestSummary } from '../packages/core/src/plugins/summary.ts'

test('进程崩溃后保留已确认结果、跳过结果不明的调用并执行尚未发出的调用', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-work-crash-'))
  const database = join(directory, 'sessions.sqlite')
  const log = join(directory, 'operations.log')
  const taskId = crypto.randomUUID()
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const tool = { name: 'record_operation', description: 'Record a test operation', parameters: {} }
  const calls = ['confirmed', 'uncertain', 'pending'].map((id) => ({
    id,
    name: tool.name,
    args: JSON.stringify({ operation: id, payload: 'fixture' }),
  }))
  const fixture = `
    import { appendFile } from 'node:fs/promises'
    import { setTimeout } from 'node:timers/promises'
    import { createRuntime } from './packages/core/src/index.ts'
    const [directory, database, log, taskId, fixture] = process.argv.slice(1)
    const { tool, calls } = JSON.parse(fixture)
    const runtime = await createRuntime({
      directory, database, profile: 'model', plugins: {
        model: { provide: ['model'], apply: (ctx) => ctx.provide('model', {
          async decide() { return { kind: 'tools', calls, text: '' } },
        }) },
        toolProvider: { provide: ['toolProvider'], apply: (ctx) => ctx.provide('toolProvider', {
          forScope: () => [{
            catalog: [tool],
            async execute({ id }) {
              await appendFile(log, id + '\\n')
              if (id === 'uncertain') {
                process.stdout.write('dispatched\\n')
                await setTimeout(30_000)
              }
              return id + ' result'
            },
          }],
        }) },
      },
    })
    await runtime.createWork({ taskId, prompt: '执行三项操作' }).done
    await runtime.close()
  `
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      fixture,
      directory,
      database,
      log,
      taskId,
      JSON.stringify({ tool, calls }),
    ],
    { cwd: new URL('../', import.meta.url), stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const exited = once(child, 'exit')
  const output = createInterface({ input: child.stdout })
  try {
    const line = await Promise.race([once(output, 'line'), exited.then(() => [])])
    expect(line).toEqual(['dispatched'])
  } finally {
    child.kill('SIGKILL')
    await exited
    output.close()
  }
  expect(await readFile(log, 'utf8')).toBe('confirmed\nuncertain\n')
  const model: ModelService = {
    async decide(messages) {
      const evidence = messages.filter((message) => message.role === 'tool')
      expect(evidence.map(({ id }) => id).slice(0, 3)).toEqual(['confirmed', 'uncertain', 'pending'])
      expect(evidence[0]?.text).toBe('confirmed result')
      expect(evidence[1]?.text).toContain('执行结果不明确')
      expect(evidence[2]?.text).toBe('pending result')
      if (evidence.length === 4) {
        expect(evidence[3]?.text).toContain('执行结果不明确')
        return { kind: 'answer', text: '已接续执行。' }
      }
      return {
        kind: 'tools',
        text: '',
        calls: [
          {
            id: 'repeat-uncertain',
            name: tool.name,
            args: '{"payload":"fixture","operation":"uncertain"}',
          },
        ],
      }
    },
  }
  const provider: ToolProvider = {
    forScope: () => [
      {
        catalog: [tool],
        async execute({ id }) {
          await appendFile(log, id + '\n')
          return id + ' result'
        },
      },
    ],
  }
  const runtime = await createRuntime({
    directory,
    database,
    profile: 'model',
    plugins: {
      model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
      toolProvider: { provide: ['toolProvider'], apply: (ctx) => ctx.provide('toolProvider', provider) },
    },
  })
  onTestFinished(() => runtime.close())
  const before = runtime.sessions.get(taskId)!
  const run = before.runs[0]
  expect(run.status).toBe('paused')
  expect(run.events.at(-1)?.notice).toEqual({
    code: 'WORK_PAUSED_UNCERTAIN_TOOL',
    params: { tool: tool.name },
  })
  expect(() => runtime.start(taskId, '新开一轮')).toThrow(SessionBusy)
  const resumed = runtime.resumeWork(taskId, run.id, before.cursor)
  expect(() => runtime.resumeWork(taskId, run.id, before.cursor)).toThrow(SessionBusy)
  await resumed.done
  expect(runtime.sessions.get(taskId)?.runs[0].status).toBe('answer')
  expect(await readFile(log, 'utf8')).toBe('confirmed\nuncertain\npending\n')
})

test('Work 的临时模型错误保留暂停状态，结束后才可发起下一轮', async ({ onTestFinished }) => {
  const model: ModelService = {
    async decide(messages) {
      if (messages.at(-1)?.text.endsWith('临时限流'))
        throw Object.assign(new Error('fixture rate limit'), { status: 429 })
      return { kind: 'answer', text: '已完成。' }
    },
  }
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'model',
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(() => runtime.close())
  const taskId = crypto.randomUUID()
  const run = runtime.createWork({ taskId, prompt: '临时限流' })
  await run.done
  const snapshot = runtime.sessions.get(taskId)!
  expect(snapshot.runs[0].status).toBe('paused')
  expect(snapshot.runs[0].events.at(-1)?.notice?.code).toBe('WORK_PAUSED_MODEL')
  expect(runtime.endPausedWork(taskId, run.id, snapshot.cursor - 1)).toBe(false)
  expect(runtime.endPausedWork(taskId, run.id, snapshot.cursor)).toBe(true)
  await runtime.start(taskId, '新的要求').done
  expect(runtime.sessions.get(taskId)?.runs.map(({ status }) => status)).toEqual(['cancelled', 'answer'])
})

test.each(['token', 'time'] as const)(
  'Work 达到 %s 预算时保存待执行的调用，续跑只执行一次',
  async (limit) => {
    const calls: string[] = []
    const tool = { name: 'record_budgeted_action', description: 'Record a fixture action', parameters: {} }
    const model: ModelService = {
      async decide(messages, _tools, _signal, _instructions, reportUsage) {
        if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: '已交付。' }
        if (limit === 'time') await setTimeout(40)
        reportUsage?.({ input: 40, output: 20, total: 60 })
        return { kind: 'tools', text: '', calls: [{ id: 'write-once', name: tool.name, args: '{}' }] }
      },
    }
    const provider: ToolProvider = {
      forScope: () => [
        {
          catalog: [tool],
          async execute(call) {
            calls.push(call.id)
            return 'saved'
          },
        },
      ],
    }
    const runtime = await createRuntime({
      directory: tmpdir(),
      database: ':memory:',
      profile: 'model',
      workLimits: limit === 'token' ? { maxTokens: 50 } : { maxActiveMs: 10 },
      plugins: {
        model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
        toolProvider: { provide: ['toolProvider'], apply: (ctx) => ctx.provide('toolProvider', provider) },
      },
    })
    try {
      const taskId = crypto.randomUUID()
      const run = runtime.createWork({ taskId, prompt: '记录一次操作' })
      await run.done
      const snapshot = runtime.sessions.get(taskId)!
      expect(snapshot.runs[0].status).toBe('paused')
      expect(snapshot.runs[0].events.at(-1)?.notice?.code).toBe(
        limit === 'token' ? 'WORK_PAUSED_TOKEN_BUDGET' : 'WORK_PAUSED_TIME_BUDGET',
      )
      expect(calls).toEqual([])
      await runtime.resumeWork(taskId, run.id, snapshot.cursor).done
      expect(runtime.sessions.get(taskId)?.runs[0].status).toBe('answer')
      expect(calls).toEqual(['write-once'])
    } finally {
      await runtime.close()
    }
  },
)

test('Work 在相同参数和结果的工具批次连续重复时暂停', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-work-repeated-'))
  const model: ModelService = {
    async decide(messages) {
      const attempts = messages.filter((message) => message.role === 'tool').length
      return {
        kind: 'tools',
        text: '',
        calls: [
          {
            id: `read-${attempts}`,
            name: 'list_files',
            args: attempts % 2 ? '{ "path": "." }' : '{"path":"."}',
          },
        ],
      }
    },
  }
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const taskId = crypto.randomUUID()
  await runtime.createWork({ taskId, prompt: '检查目录' }).done
  const run = runtime.sessions.get(taskId)!.runs[0]
  expect(run.status).toBe('paused')
  expect(run.events.at(-1)?.notice?.code).toBe('WORK_PAUSED_REPEATED_TOOLS')
  expect(run.events.filter(({ kind }) => kind === 'result')).toHaveLength(3)
})

test('Work 压缩老批次后在重启及续聊时使用摘要，保留近期原文和已确认的文件', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-work-summary-'))
  const database = join(directory, 'sessions.sqlite')
  const taskId = crypto.randomUUID()
  const reached = new EventEmitter()
  const recorded: number[] = []
  const file = 'verified.md'
  const summary = '已确认保存 verified.md，旧批次已复核。待办是核对剩余项目。'
  const evidence = (index: number) => `result-${index}\n${'核对材料'.repeat(700)}\nend-${index}`
  let interrupt = true
  let followup = false
  let checkedResume = false
  const summaryRequests: { instructions?: string; prompt: string }[] = []
  const tool = { name: 'read_observation', description: 'Read a fixture observation', parameters: {} }
  const model: ModelService = {
    analyzeContext({ history, prompt, tools, taskInstructions }) {
      return {
        contextWindow: 12_000,
        tokens: {
          instructions: taskInstructions?.length ?? 0,
          toolDefinitions: tools.length * 10,
          draft: prompt.length,
          history: history
            .filter((message) => message.role === 'assistant' || message.role === 'user')
            .reduce((sum, message) => sum + message.text.length, 0),
          toolHistory: history.reduce((sum, message) => {
            if (message.role === 'request')
              return sum + message.calls.reduce((count, call) => count + call.args.length, 0)
            return sum + (message.role === 'tool' ? message.text.length : 0)
          }, 0),
        },
      }
    },
    async decide(messages, tools, signal, instructions, reportUsage) {
      if (!tools.length) {
        summaryRequests.push({ instructions, prompt: messages.at(-1)!.text })
        reportUsage?.({ input: 800, output: 100, total: 900 })
        return { kind: 'answer', text: summary }
      }
      const progress = messages.find(
        (message) => message.role === 'assistant' && message.text.includes(summary),
      )
      const results = messages.filter((message) => message.role === 'tool')
      if (followup) {
        expect(progress).toBeDefined()
        expect(results.some(({ id }) => id === 'read-1')).toBe(false)
        return { kind: 'answer', text: '续聊已使用摘要。' }
      }

      if (progress && (interrupt || !checkedResume)) {
        expect(progress.text).toContain(`from tool results):\n["${file}"]`)
        expect(results.some(({ id }) => id === 'read-1')).toBe(false)
        expect(results).toHaveLength(2)
        for (const result of results) expect(result.text).toBe(evidence(Number(result.id.slice(5))))
        if (interrupt) {
          const aborted = once(signal, 'abort')
          reached.emit('summary')
          await aborted
          signal.throwIfAborted()
        }
        checkedResume = true
      }

      const last = results.at(-1)
      const index = last?.id.startsWith('read-') ? Number(last.id.slice(5)) + 1 : 1
      if (index === 15) return { kind: 'answer', text: '已完成 14 项核对。' }
      const call = last
        ? { id: `read-${index}`, name: tool.name, args: JSON.stringify({ index }) }
        : { id: 'write', name: 'create_document', args: JSON.stringify({ path: file, content: '已保存' }) }
      return { kind: 'tools', text: '', calls: [call] }
    },
  }
  const provider: ToolProvider = {
    forScope: () => [
      {
        catalog: [tool],
        async execute({ args }) {
          const { index } = JSON.parse(args) as { index: number }
          recorded.push(index)
          return evidence(index)
        },
      },
    ],
  }
  const open = () =>
    createRuntime({
      directory,
      database,
      profile: 'model',
      plugins: {
        model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
        toolProvider: { provide: ['toolProvider'], apply: (ctx) => ctx.provide('toolProvider', provider) },
      },
    })
  let runtime = await open()
  try {
    const savedSummary = once(reached, 'summary')
    const run = runtime.createWork({ taskId, prompt: '记录核对证据并完成 14 项核对' })
    await Promise.race([
      savedSummary,
      run.done.then(() => {
        throw new Error(
          runtime.sessions.get(taskId)?.runs[0].events.at(-1)?.text ?? 'Work ended before compacting',
        )
      }),
    ])
    await runtime.close()

    interrupt = false
    runtime = await open()
    const paused = runtime.sessions.get(taskId)!
    expect(paused.runs[0].status).toBe('paused')
    expect(paused.runs[0].events.find((event) => event.kind === 'work-summary')?.summary).toBe(summary)
    await runtime.resumeWork(taskId, run.id, paused.cursor).done
    expect(checkedResume).toBe(true)
    expect(recorded).toEqual(Array.from({ length: 14 }, (_, index) => index + 1))
    const delivered = runtime.sessions.get(taskId)!.runs[0]
    expect(delivered.status).toBe('answer')
    expect(summaryRequests.length).toBeGreaterThan(0)
    for (const [i, request] of summaryRequests.entries()) {
      expect(request.instructions).toContain('Summarize completed Lohu Work progress')
      const { files, evidence: source } = JSON.parse(request.prompt)
      expect(files).toContain(file)
      if (i === 0) expect(source).toContain('result-1')
    }
    expect(delivered.events.filter((event) => event.kind === 'result')).toHaveLength(15)
    expect(delivered.events.find((event) => event.kind === 'result' && event.id === 'read-1')?.text).toBe(
      evidence(1),
    )
    const summaryUsage = delivered.events.find((event) => event.kind === 'usage' && event.phase === 'summary')
    expect(summaryUsage?.kind === 'usage' && summaryUsage.usage.total).toBe(900)
    expect(await readFile(join(directory, file), 'utf8')).toBe('已保存')

    followup = true
    await runtime.start(taskId, '复核已有结果').done
    expect(runtime.sessions.get(taskId)?.runs.at(-1)?.events.at(-1)?.text).toBe('续聊已使用摘要。')
  } finally {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('摘要超时可回退，主动取消会中止调用，即使模型忽略取消信号', async () => {
  const caller = new AbortController()
  const timer = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timer.signal)
  const generate = () =>
    requestSummary({
      model: { service: { decide: () => new Promise<never>(() => {}) } },
      signal: caller.signal,
      instructions: 'Summarize',
      prompt: 'Long history',
    })
  try {
    const timedOut = generate()
    expect(timeout).toHaveBeenCalledWith(30_000)
    timer.abort()
    expect((await timedOut).text).toBeUndefined()
    const cancelled = generate()
    caller.abort(new Error('user cancelled'))
    await expect(cancelled).rejects.toBe(caller.signal.reason)
  } finally {
    timeout.mockRestore()
  }
})

test.each([false, true])('Work 摘要请求失败仍保存摘录并继续，触发用量上限 %s', async (pause) => {
  const tool = { name: 'read_observation', description: 'Read a fixture observation', parameters: {} }
  const model: ModelService = {
    async decide(messages, tools, _signal, _instructions, reportUsage) {
      if (!tools.length) {
        reportUsage?.({ input: 900, output: 0, total: 900 })
        throw new Error('summary unavailable')
      }
      reportUsage?.({ input: 9, output: 1, total: 10 })
      const progress = messages.find(
        (message) => message.role === 'assistant' && message.text.includes('observation-read-1'),
      )
      if (progress) return { kind: 'answer', text: progress.text }
      const index = messages.filter((message) => message.role === 'tool').length + 1
      if (index > 4) throw new Error('Expected compaction after four clipped results')
      const call = { id: 'read-' + index, name: tool.name, args: JSON.stringify({ index }) }
      return { kind: 'tools', text: '', calls: [call] }
    },
  }
  const provider: ToolProvider = {
    forScope: () => [
      {
        catalog: [tool],
        async execute({ id }) {
          return 'observation-' + id + 'x'.repeat(12_000)
        },
      },
    ],
  }
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'model',
    workLimits: pause ? { maxTokens: 900 } : undefined,
    plugins: {
      model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
      toolProvider: { provide: ['toolProvider'], apply: (ctx) => ctx.provide('toolProvider', provider) },
    },
  })
  try {
    const taskId = crypto.randomUUID()
    const run = runtime.createWork({ taskId, prompt: '汇总四份记录' })
    await run.done
    if (pause) {
      const snapshot = runtime.sessions.get(taskId)!
      expect(snapshot.runs[0].events.at(-1)?.notice?.code).toBe('WORK_PAUSED_TOKEN_BUDGET')
      await runtime.resumeWork(taskId, run.id, snapshot.cursor).done
    }
    const { events, status } = runtime.sessions.get(taskId)!.runs[0]
    expect(status).toBe('answer')
    expect(events.filter((event) => event.kind === 'result')).toHaveLength(4)
    expect(events.filter((event) => event.kind === 'usage' && event.phase === 'summary')).toMatchObject([
      { usage: { total: 900 } },
    ])
    expect(events.find((event) => event.kind === 'work-summary')?.summary).toContain('observation-read-1')
    expect(events.at(-1)?.text).toContain('observation-read-1')
  } finally {
    await runtime.close()
  }
})
