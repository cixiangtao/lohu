import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRuntime, estimateContextByBytes, type ModelService } from '@lohu/core'
import { currentGoal } from '@lohu/protocol'
import { expect, test } from 'vitest'
import { setTimeout as delay } from 'node:timers/promises'
import { EventEmitter, once } from 'node:events'

test('启用跨轮目标的草稿预览与第一轮使用相同的目标指令和工具', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-goal-preview-'))
  const objective = '核对两份资料'
  const instructions: string[] = []
  let available: string[] = []
  const model: ModelService = {
    analyzeContext(input) {
      if (input.tools.length && input.taskInstructions) instructions.push(input.taskInstructions)
      return estimateContextByBytes(input)
    },
    async decide(messages, tools, _signal, context) {
      if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: '已完成' }
      available = tools.map((t) => t.name)
      expect(context).toContain(instructions[0])
      return {
        kind: 'tools',
        text: '',
        calls: [
          {
            id: 'done',
            name: 'report_goal',
            args: JSON.stringify({ status: 'completed', reason: '已核对' }),
          },
        ],
      }
    },
  }
  const runtime = await createRuntime({
    directory,
    profile: 'model',
    database: ':memory:',
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply: (ctx) =>
          ctx.provide('modelProvider', { current: () => ({ name: 'fixture', service: model }) }),
      },
    },
  })
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const scope = { mode: 'work' as const, model: 'fixture', prompt: objective }
  const plain = await runtime.analyzeContext(scope)
  instructions.length = 0
  const preview = await runtime.analyzeContext({ ...scope, draftGoal: true })
  expect(instructions[0]).toContain('Active user goal: ' + objective)
  expect(preview!.tokens.instructions).toBeGreaterThan(plain!.tokens.instructions)
  expect(preview!.tokens.toolDefinitions).toBeGreaterThan(plain!.tokens.toolDefinitions)
  expect(preview!.tokens.draft).toEqual(plain!.tokens.draft)
  const catalog = await runtime.availableTools({ mode: 'work', draftGoal: true })
  const id = crypto.randomUUID()
  await runtime.createWork({
    taskId: id,
    prompt: objective,
    goal: { objective, autoResume: false, maxRounds: 1 },
  }).done
  expect(available).toEqual(catalog.map((t) => t.name))
  expect(currentGoal(runtime.sessions.get(id)!.runs)?.status).toBe('completed')
  expect(await runtime.availableTools({ mode: 'work', sessionId: id })).not.toContainEqual(
    expect.objectContaining({ name: 'report_goal' }),
  )
})

test('暂停仍在收尾时点击继续，从同一轮的安全检查点恢复', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-goal-toggle-'))
  const gate = new EventEmitter()
  const waiting = once(gate, 'waiting')
  const finishPause = once(gate, 'finishPause')
  let decisions = 0
  const model: ModelService = {
    async decide(messages) {
      if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: '已完成' }
      if (++decisions === 1) {
        gate.emit('waiting')
        await finishPause
      }
      return {
        kind: 'tools',
        text: '',
        calls: [
          {
            id: 'finish',
            name: 'report_goal',
            args: JSON.stringify({ status: 'completed', reason: 'checked' }),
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
    gate.emit('finishPause')
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const id = crypto.randomUUID()
  const job = runtime.createWork({
    taskId: id,
    prompt: '核对',
    goal: { objective: '核对', autoResume: false, maxRounds: 1 },
  })
  await waiting
  const goal = () => currentGoal(runtime.sessions.get(id)!.runs)!
  runtime.updateGoal(id, goal().revision, { action: 'pause' })
  runtime.updateGoal(id, goal().revision, { action: 'resume' })
  gate.emit('finishPause')
  await job.done
  await expect.poll(() => goal().status).toBe('completed')
  expect(runtime.sessions.get(id)!.runs.map((r) => r.id)).toEqual([job.id])
  expect(decisions).toBe(2)
})

test('重启一次自动接续原轮，连续重启后等待人工选择', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-recovery-'))
  const id = crypto.randomUUID()
  let finish = false
  let decisions = 0
  const model: ModelService = {
    async decide(_messages, _tools, signal) {
      decisions++
      if (!finish) await delay(60000, undefined, { signal })
      return { kind: 'answer', text: '完成' }
    },
  }
  const open = () =>
    createRuntime({
      profile: 'model',
      directory,
      database: join(directory, 'state.db'),
      plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const job = runtime.createWork({
    taskId: id,
    prompt: '测试恢复',
    goal: { objective: '测试恢复', autoResume: true, maxRounds: 1 },
  })
  await expect.poll(() => decisions).toBe(1)
  await runtime.close()
  await job.done
  runtime = await open()
  await expect.poll(() => decisions).toBe(2)
  await runtime.close()
  runtime = await open()
  const runs = () => runtime.sessions.get(id)!.runs
  expect(runs()).toHaveLength(1)
  expect(runs()[0].id).toBe(job.id)
  expect(currentGoal(runs())).toMatchObject({
    status: 'blocked',
    reason: expect.stringContaining('再次中断'),
  })
  finish = true
  runtime.updateGoal(id, currentGoal(runs())!.revision, { action: 'resume' })
  await expect.poll(() => runs()[0].status).toBe('answer')
})

test('目标在两轮间重启，沿用工作区完成余项，已完成的文档只写一次', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-goal-'))
  const id = crypto.randomUUID()
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      const tools = messages.filter((m) => m.role === 'tool')
      if (last.role === 'tool' && (last.id === 'first' || last.id === 'done'))
        return { kind: 'answer', text: last.id }
      const name = last.role === 'tool' ? 'report_goal' : 'create_document'
      const key = name === 'report_goal' ? 'done' : tools.some((t) => t.id === 'first') ? 'second' : 'first'
      const args =
        key === 'done'
          ? { status: 'completed', reason: 'Both documents checked' }
          : { path: key + '.md', content: key }
      return { kind: 'tools', text: '', calls: [{ name, id: key, args: JSON.stringify(args) }] }
    },
  }
  const open = () =>
    createRuntime({
      profile: 'model',
      directory,
      database: join(directory, 'state.db'),
      plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  await runtime.createWork({
    taskId: id,
    prompt: '更新两份文档',
    goal: { objective: '更新两份文档', autoResume: true, maxRounds: 2 },
  }).done
  await runtime.close()
  runtime = await open()
  const snapshot = () => runtime.sessions.get(id)!.runs
  await expect.poll(() => snapshot().at(-1)?.status).toBe('answer')
  expect(currentGoal(snapshot())?.status).toBe('completed')
  expect(snapshot()).toHaveLength(2)
  expect(
    snapshot().flatMap((r) => r.events.filter((e) => e.kind === 'result' && e.change).map((e) => e.text)),
  ).toEqual(['first.md', 'second.md'])
  expect(await readFile(join(directory, 'second.md'), 'utf8')).toBe('second')
})

test('目标支持轮次上限、编辑和手动暂停，重启不会唤醒已暂停目标', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-paused-goal-'))
  const id = crypto.randomUUID()
  const settings = { objective: '核对资料', autoResume: true, maxRounds: 1 }
  const model: ModelService = {
    async decide() {
      return { kind: 'answer', text: '还需要下一轮' }
    },
  }
  const open = () =>
    createRuntime({
      profile: 'model',
      directory,
      database: join(directory, 'state.db'),
      plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  await runtime.createWork({ taskId: id, prompt: settings.objective, goal: settings }).done
  const goal = () => currentGoal(runtime.sessions.get(id)!.runs)!
  await expect.poll(() => goal().status).toBe('blocked')
  expect(goal().reason).toMatch(/上限/)
  runtime.updateGoal(id, goal().revision, {
    action: 'save',
    settings: { ...settings, maxRounds: 2, objective: '核对两份资料' },
  })
  runtime.updateGoal(id, goal().revision, { action: 'pause' })
  await runtime.close()
  runtime = await open()
  expect(goal().status).toBe('paused')
  expect(runtime.sessions.get(id)!.runs).toHaveLength(1)
  runtime.updateGoal(id, goal().revision, { action: 'resume' })
  await expect.poll(() => goal().status).toBe('blocked')
  expect(runtime.sessions.get(id)!.runs).toHaveLength(2)
  runtime.updateGoal(id, goal().revision, { action: 'complete' })
  expect(goal().status).toBe('completed')
  runtime.updateGoal(id, goal().revision, { action: 'clear' })
  expect(goal()).toBeUndefined()
})
