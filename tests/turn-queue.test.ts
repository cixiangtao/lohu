import { EventEmitter, once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime, type ModelService, type ModelProvider, type RuntimeConfig } from '@lohu/core'
import { currentGoal } from '@lohu/protocol'

function modelConfig(directory: string, service: ModelService): RuntimeConfig {
  return {
    directory,
    database: join(directory, 'sessions.db'),
    profile: 'model',
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply(ctx) {
          ctx.provide('modelProvider', {
            current: (model, options) =>
              model === 'gone'
                ? undefined
                : { name: model ?? 'original', service, reasoningEffort: options?.reasoningEffort },
          } satisfies ModelProvider)
        },
      },
    },
  }
}

test('Work 队列按修改后顺序执行，重试、撤回和转为本轮追加均不会重复投递', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-queue-'))
  const gate = new EventEmitter()
  const wait = once(gate, 'release')
  const started = once(gate, 'start')
  const prompts: string[] = []
  const runtime = await createRuntime(
    modelConfig(root, {
      async decide(messages) {
        prompts.push(messages.findLast((m) => m.role === 'user')!.text)
        if (prompts.length === 1) {
          gate.emit('start')
          await wait
        }
        return { kind: 'answer', text: '已完成' }
      },
    }),
  )
  onTestFinished(async () => {
    gate.emit('release')
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const id = crypto.randomUUID(),
    ids = Array.from({ length: 4 }, () => crypto.randomUUID())
  const job = runtime.createWork({ taskId: id, prompt: '最初的任务' })
  await started
  const queue = runtime.queue!
  const get = () => runtime.sessions.get(id)!
  const cursor = get().cursor
  const add = (i: number, prompt: string) =>
    queue.add(id, job.id, ids[i], { prompt, model: 'second', reasoningEffort: 'high' })
  add(0, '草案')
  add(0, '草案')
  add(1, '撤回条目')
  add(2, '即时纠正')
  add(3, '最后指令')
  queue.change(id, { id: ids[0], revision: 1 }, { action: 'edit', prompt: '正式稿' })
  expect(() =>
    queue.change(id, { id: ids[0], revision: 1 }, { action: 'edit', prompt: '过期修改' }),
  ).toThrow()
  const another = runtime.createSession()
  expect(() => queue.change(another, { id: ids[0], revision: 2 }, { action: 'remove' })).toThrow()
  queue.change(id, { id: ids[1], revision: 1 }, { action: 'remove' })
  queue.change(id, { id: ids[1], revision: 1 }, { action: 'remove' })
  queue.change(id, { id: ids[2], revision: 1 }, { action: 'steer', runId: job.id })
  queue.change(id, { id: ids[2], revision: 1 }, { action: 'steer', runId: job.id })
  expect(get().queue?.map((q) => q.prompt)).toEqual(['正式稿', '最后指令'])
  expect(JSON.stringify(get().runs)).not.toMatch(/草案|正式稿|最后指令|撤回条目/)
  expect(get().runs[0].events.filter((e) => e.kind === 'follow-up')).toEqual([
    { kind: 'follow-up', messageId: ids[2], text: '即时纠正' },
  ])
  expect(runtime.sessions.changes(id, cursor).filter((c) => c.event.kind === 'queue-changed').length).toBe(7)
  gate.emit('release')
  await job.done
  await expect
    .poll(() => get().runs.map((r) => [r.prompt, r.status]))
    .toEqual([
      ['最初的任务', 'answer'],
      ['正式稿', 'answer'],
      ['最后指令', 'answer'],
    ])
  expect(prompts[1]).toContain('即时纠正')
  expect(prompts[1]).not.toContain('正式稿')
  expect(get().runs[1].events[0]).toMatchObject({
    kind: 'work-start',
    model: 'second',
    reasoningEffort: 'high',
  })
  add(0, '草案')
  add(1, '撤回条目')
  add(2, '即时纠正')
  expect(get().runs).toHaveLength(3)
  expect(get().queue).toEqual([])
  expect(() => add(0, '另一份请求')).toThrow()
})

test.for([1, 2])(
  '跨轮目标最多执行 %i 轮，优先处理排队任务并遵守目标上限',
  async (maxRounds, { onTestFinished }) => {
    const root = await mkdtemp(join(tmpdir(), 'lohu-queue-goal-'))
    const gate = new EventEmitter()
    const release = once(gate, 'release')
    const goalTools: boolean[] = []
    const runtime = await createRuntime(
      modelConfig(root, {
        async decide(_messages, tools) {
          goalTools.push(tools.some((tool) => tool.name === 'report_goal'))
          if (goalTools.length === 1) await release
          return { kind: 'answer', text: '本轮完成' }
        },
      }),
    )
    onTestFinished(async () => {
      gate.emit('release')
      await runtime.close()
      await rm(root, { recursive: true, force: true })
    })
    const id = crypto.randomUUID()
    const job = runtime.createWork({
      taskId: id,
      prompt: '先核对目录',
      goal: { objective: '核对文件', maxRounds, autoResume: false },
    })
    runtime.queue!.add(id, job.id, crypto.randomUUID(), { prompt: '再核对清单' })
    gate.emit('release')
    await job.done
    const runs = () => runtime.sessions.get(id)!.runs
    await expect
      .poll(() => runs().map((r) => [r.prompt, r.status]))
      .toEqual([
        ['先核对目录', 'answer'],
        ['再核对清单', 'answer'],
      ])
    await expect.poll(() => currentGoal(runs())?.status).toBe('blocked')
    expect(goalTools).toEqual([true, maxRounds === 2])
  },
)

test.for(['继续执行', '结束本轮'] as const)(
  '暂停的 Work 重启后保留队列，「%s」后可更换失效模型继续投递',
  async (action, { onTestFinished }) => {
    const root = await mkdtemp(join(tmpdir(), 'lohu-queue-pause-'))
    let pause = true
    const config = modelConfig(root, {
      async decide() {
        if (pause) throw Object.assign(new Error('暂时中断'), { status: 503 })
        return { kind: 'answer', text: 'done' }
      },
    })
    let runtime = await createRuntime(config)
    onTestFinished(async () => {
      await runtime.close()
      await rm(root, { recursive: true, force: true })
    })
    const id = crypto.randomUUID(),
      item = crypto.randomUUID()
    const job = runtime.createWork({ taskId: id, prompt: '先完成本轮' })
    runtime.queue!.add(id, job.id, item, { prompt: '之后处理', model: 'gone' })
    await job.done
    expect(runtime.sessions.get(id)?.runs[0].status).toBe('paused')
    await runtime.close()
    pause = false
    runtime = await createRuntime(config)
    const state = runtime.sessions.get(id)!
    expect(state.queue?.[0].prompt).toBe('之后处理')
    expect(state.runs).toHaveLength(1)
    if (action === '继续执行') await runtime.resumeWork(id, job.id, state.cursor).done
    else expect(runtime.endPausedWork(id, job.id, state.cursor)).toBe(true)
    await expect.poll(() => runtime.sessions.get(id)?.queue?.[0].problem?.code).toBe('WORK_MODEL_REQUIRED')
    expect(runtime.sessions.get(id)?.runs).toHaveLength(1)
    const head = runtime.sessions.get(id)!.queue![0]
    runtime.queue!.change(id, head, { action: 'retry', model: 'available' })
    await expect.poll(() => runtime.sessions.get(id)?.runs.at(-1)?.status).toBe('answer')
    expect(runtime.sessions.get(id)?.runs.map((r) => [r.prompt, r.status])).toEqual([
      ['先完成本轮', action === '继续执行' ? 'answer' : 'cancelled'],
      ['之后处理', 'answer'],
    ])
  },
)

test('关闭页面后遗留的队首在两台宿主恢复时只创建一轮 Chat', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-queue-duplicate-'))
  let decides = 0
  const config = modelConfig(root, {
    async decide() {
      decides++
      return { kind: 'answer', text: 'ok' }
    },
  })
  const initial = await createRuntime(config)
  const id = initial.createSession(),
    item = crypto.randomUUID()
  const first = initial.sessions.begin(id, 'model', '原任务')
  initial.queue!.add(id, first, item, { prompt: '排队任务', model: 'specific' })
  initial.sessions.append(first, { kind: 'answer', text: '已完成' })
  expect(() =>
    initial.editChat(id, first, {
      editId: crypto.randomUUID(),
      prompt: '改写上一轮',
      cursor: initial.sessions.get(id)!.cursor,
    }),
  ).toThrow(expect.objectContaining({ notice: { code: 'QUEUE_PENDING' } }))
  await initial.close()
  const hosts = await Promise.all([createRuntime(config), createRuntime(config)])
  onTestFinished(async () => {
    await Promise.all(hosts.map((h) => h.close()))
    await rm(root, { recursive: true, force: true })
  })
  const session = () => hosts[0].sessions.get(id)!
  await expect
    .poll(() => session().runs.map((r) => [r.prompt, r.status]))
    .toEqual([
      ['原任务', 'answer'],
      ['排队任务', 'answer'],
    ])
  hosts[1].queue!.add(id, first, item, { prompt: '排队任务', model: 'specific' })
  expect(session().queue).toEqual([])
  expect(decides).toBe(1)
})
