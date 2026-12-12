import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { createRuntime, type ModelService } from '@lohu/core'
import { outputHint } from '../packages/core/src/plugins/context.ts'

test('旧分支表升级后仍可列出历史会话，新分支保留创建时间', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-branch-migration-'))
  const database = join(directory, 'history.db')
  const open = () => createRuntime({ directory, database, profile: 'scripted' })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const sessionId = runtime.createSession()
  const runId = runtime.sessions.begin(sessionId, 'model', '原始会话')
  runtime.sessions.append(runId, { kind: 'answer', text: '原始回复' })
  const source = { sessionId, runId, kind: 'branch' } as const
  const child = crypto.randomUUID()
  runtime.sessions.forkChat!(source, child)
  await runtime.close()

  const legacy = new DatabaseSync(database)
  try {
    legacy.exec('ALTER TABLE chat_branches DROP COLUMN created_at; UPDATE runs SET started_at=123')
  } finally {
    legacy.close()
  }

  runtime = await open()
  const items = runtime.sessions.list()
  expect(items).toHaveLength(2)
  expect(items.find((item) => item.id === child)).toMatchObject({ branch: source, updatedAt: 123 })
  const next = crypto.randomUUID()
  const before = Date.now()
  runtime.sessions.forkChat!(source, next)
  await runtime.close()

  runtime = await open()
  expect(runtime.sessions.list().find((item) => item.id === next)?.updatedAt).toBeGreaterThanOrEqual(before)
  expect(runtime.sessions.get(child)?.runs[0].events[0].text).toBe('原始回复')
})

test('分叉只复制选中轮以前的记录，重试、再次分叉和原会话改写后仍能读原件', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-branches-'))
  const database = join(directory, 'history.db')
  const requests: string[][] = []
  const model: ModelService = {
    async decide(messages) {
      requests.push(messages.filter((m) => m.role === 'user').map((m) => m.text))
      return { kind: 'answer', text: '分支决定' }
    },
  }
  const open = () =>
    createRuntime({
      directory,
      database,
      profile: 'model',
      plugins: {
        modelProvider: {
          provide: ['modelProvider'],
          apply(ctx) {
            ctx.provide('modelProvider', { current: () => ({ name: 'fixture', service: model }) })
          },
        },
      },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const store = runtime.sessions
  const parent = runtime.createSession()
  const runId = store.begin(parent, 'model', '最初约定')
  const output = { sessionId: parent, runId, id: crypto.randomUUID(), length: 15000, images: ['image/png'] }
  const text = 'A'.repeat(output.length)
  const image = { mimeType: 'image/png', data: 'YWJj' }
  store.append(runId, { kind: 'request', text: '', calls: [{ id: 'one', name: 'read_image', args: '{}' }] })
  store.append(
    runId,
    { kind: 'result', id: 'one', failed: false, text: outputHint(output), output },
    { reference: output, text, images: [image] },
  )
  store.append(runId, { kind: 'answer', text: '选中的回复' })
  const later = store.begin(parent, 'model', '后续保密讨论')
  store.append(later, { kind: 'answer', text: '稍后的回复' })
  const source = { sessionId: parent, runId, kind: 'branch' } as const
  const child = crypto.randomUUID()
  store.forkChat!(source, child)
  store.forkChat!(source, child)
  expect(() => store.forkChat!({ ...source, runId: later }, child)).toThrow()
  const branch = store.get(child)!
  expect(branch.workspaceId).toBe(store.get(parent)!.workspaceId)
  expect(branch.runs.map((r) => r.prompt)).toEqual(['最初约定'])
  const nested = crypto.randomUUID()
  store.forkChat!({ sessionId: child, runId: branch.runs[0].id, kind: 'branch' }, nested)
  await runtime.start(child, '子会话独有').done
  expect(requests.at(-1)).toEqual(['最初约定', '子会话独有'])
  await runtime.editChat(parent, runId, {
    editId: crypto.randomUUID(),
    cursor: store.get(parent)!.cursor,
    prompt: '重写来源',
  }).done
  await runtime.close()
  runtime = await open()
  const pinned = runtime.sessions.get(nested)!.runs[0]
  const result = pinned.events.find((e) => e.kind === 'result')!
  expect(result.output).toMatchObject({ sessionId: nested, runId: pinned.id })
  expect(result.text).toContain(pinned.id)
  expect(runtime.sessions.outputs!.text(result.output!, 42, 4)).toBe('AAAA')
  expect(runtime.sessions.outputs!.image(result.output!, 1)).toEqual(image)
  expect(runtime.sessions.get(parent)!.runs.map((r) => r.prompt)).toEqual(['重写来源'])
  expect(runtime.sessions.get(child)!.runs.map((r) => r.prompt)).toEqual(['最初约定', '子会话独有'])
})

test('运行中的侧聊只继承完整工具批次，队列、审批和正在执行的请求留在来源', async ({ onTestFinished }) => {
  const runtime = await createRuntime({
    directory: 'examples/notes',
    database: ':memory:',
    profile: 'scripted',
  })
  onTestFinished(() => runtime.close())
  const store = runtime.sessions,
    parent = runtime.createSession()
  const runId = store.begin(parent, 'model', '讨论中')
  const call = (id: string) => ({ id, name: 'read_file', args: '{}' })
  store.append(runId, { kind: 'request', text: '', calls: [call('done')] })
  store.append(runId, { kind: 'result', text: '已读', id: 'done', failed: false })
  store.append(runId, { kind: 'request', text: '', calls: [call('pending')] })
  const side = crypto.randomUUID()
  expect(() => store.forkChat!({ sessionId: parent, runId, kind: 'branch' }, side)).toThrow()
  store.forkChat!({ sessionId: parent, runId, kind: 'side' }, side)
  const snapshot = store.get(side)!
  expect(snapshot.queue).toEqual([])
  expect(snapshot.runs[0].status).toBe('answer')
  expect(snapshot.runs[0].events.map((e) => e.kind)).toEqual(['request', 'result', 'answer'])
  expect(store.get(parent)!.runs[0].status).toBe('running')
  expect(() =>
    store.forkChat!({ sessionId: side, runId: snapshot.runs[0].id, kind: 'side' }, crypto.randomUUID()),
  ).toThrow()
})
