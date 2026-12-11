import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime, type ModelService } from '@lohu/core'
import { workBoard } from '@lohu/protocol'

function call(id: string, name: string, args: Record<string, unknown>) {
  return { kind: 'tools' as const, text: '', calls: [{ id, name, args: JSON.stringify(args) }] }
}
test('规划中的写入被拦截，回答、退回、批准和任务清单可跨重启恢复', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-plan-'))
  const id = crypto.randomUUID()
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      if (last.role !== 'tool')
        return call('early', 'create_document', { path: 'draft.txt', content: 'early' })
      switch (last.id) {
        case 'early':
          return call('question', 'ask_user', { question: '语言？', options: ['中文', '英文'] })
        case 'question':
          return call('plan1', 'submit_plan', { steps: ['写' + JSON.parse(last.text).answer] })
        case 'plan1':
          return call('plan2', 'submit_plan', { steps: [JSON.parse(last.text).feedback] })
        case 'plan2':
          return call('started', 'update_tasks', { items: [{ text: '写定稿', status: 'active' }] })
        case 'started':
          return call('write', 'create_document', { path: 'draft.txt', content: '定稿' })
        case 'write':
          return call('finished', 'update_tasks', { items: [{ text: '写定稿', status: 'done' }] })
        default:
          return { kind: 'answer', text: '完成' }
      }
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
  const board = () => workBoard(runtime.sessions.get(id)!.runs)
  const task = runtime.createWork({ taskId: id, prompt: '/plan 写文档' })
  await expect.poll(() => board().questions.length).toBe(1)
  expect(runtime.answerWorkItem(id, board().questions[0].id, { action: 'answer', text: '中文' })).toBe(true)
  await expect.poll(() => board().plans[0]?.steps).toEqual(['写中文'])
  expect(runtime.answerWorkItem(id, board().plans[0].id, { action: 'revise', text: '写定稿' })).toBe(true)
  await expect.poll(() => board().plans[1]?.steps).toEqual(['写定稿'])
  await expect(readFile(join(directory, 'draft.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  const review = board().plans[1].id
  await runtime.close()
  await task.done
  runtime = await open()
  const session = runtime.sessions.get(id)!
  expect(session.runs[0].status).toBe('paused')
  const resumed = runtime.resumeWork(id, task.id, session.cursor)
  expect(runtime.answerWorkItem(id, review, { action: 'approve' })).toBe(true)
  await resumed.done
  expect(await readFile(join(directory, 'draft.txt'), 'utf8')).toBe('定稿')
  expect(board().plans.map((p) => p.status)).toEqual(['revise', 'approved'])
  expect(board().items).toEqual([{ text: '写定稿', status: 'done' }])
  expect(board().planning).toBe(false)
  expect(runtime.answerWorkItem(id, review, { action: 'revise', text: '晚到的操作' })).toBe(false)
})

test('限时问题可继续执行，迟到的答复归入原轮并送入下次模型请求', async ({ onTestFinished }) => {
  const id = crypto.randomUUID()
  const model: ModelService = {
    async decide(messages, _tools, _signal, instructions) {
      const last = messages.at(-1)!
      if (last.role === 'tool') return { kind: 'answer', text: JSON.parse(last.text).status }
      if (last.text.endsWith('再次读取')) return { kind: 'answer', text: instructions ?? '' }
      return call('timed', 'ask_user', { question: '补充？', timeout_seconds: 1 })
    },
  }
  const runtime = await createRuntime({
    profile: 'model',
    directory: tmpdir(),
    database: ':memory:',
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(() => runtime.close())
  await runtime.createWork({ taskId: id, prompt: '限时提问' }).done
  const run = runtime.sessions.get(id)!.runs[0]
  expect(run.events.at(-1)).toMatchObject({ kind: 'answer', text: 'expired' })
  const [q] = workBoard([run]).questions
  expect(runtime.answerWorkItem(id, q.id, { action: 'answer', text: '补充内容' })).toBe(true)
  expect(runtime.answerWorkItem(id, q.id, { action: 'skip' })).toBe(false)
  await runtime.start(id, '再次读取').done
  expect(runtime.sessions.get(id)!.runs[1].events.at(-1)?.text).toContain('补充内容')
})
