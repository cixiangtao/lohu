import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime } from '@lohu/core'

test('整理会话保留原事件、分叉起点及工作区，归档和恢复可重复提交', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-organization-'))
  const open = () =>
    createRuntime({ directory, database: join(directory, 'sessions.db'), profile: 'scripted' })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const id = runtime.createSession()
  const store = runtime.sessions
  const run = store.begin(id, 'scripted', '最初的任务')
  store.append(run, { kind: 'answer', text: '原始答案' })
  const source = store.get(id)!
  const child = crypto.randomUUID()
  store.forkChat!({ kind: 'branch', sessionId: id, runId: run }, child)
  const change = store.organize!.bind(store)
  const before = store.reading!.revision()
  for (const title of ['   ', '👋'.repeat(81), '一\n二'])
    expect(() => change(id, { action: 'rename', title })).toThrow()
  expect(change(crypto.randomUUID(), { action: 'pin' })).toBe(false)
  expect(store.reading!.revision()).toBe(before)
  change(id, { action: 'rename', title: '  新名字 · 🌱  ' })
  change(id, { action: 'pin' })
  expect(store.list()[0]).toMatchObject({ id, title: '新名字 · 🌱', pinned: true })
  expect(
    store.projectHistory!(child)!
      .list(0, 10)
      .find((s) => s.session_id === id)?.title,
  ).toBe('新名字 · 🌱')
  store.reading!.mark(id, 'unread', source.cursor)
  change(id, { action: 'archive' })
  const revision = store.reading!.revision()
  change(id, { action: 'archive' })
  store.reading!.mark(id, 'unread', source.cursor)
  expect(store.reading!.revision()).toBe(revision)
  expect(() => change(id, { action: 'pin' })).toThrow()
  await runtime.close()
  runtime = await open()
  const reopened = runtime.sessions
  expect(reopened.list().find((s) => s.id === id)).toMatchObject({
    title: '新名字 · 🌱',
    archived: true,
    pinned: false,
    attention: { unread: false },
  })
  expect(reopened.get(id)).toMatchObject({
    cursor: source.cursor,
    workspaceId: source.workspaceId,
    runs: source.runs,
    archived: true,
  })
  expect(reopened.get(child)?.branch).toMatchObject({ sessionId: id, runId: run })
  reopened.organize!(id, { action: 'restore' })
  reopened.organize!(id, { action: 'restore' })
  expect(reopened.get(id)).toMatchObject({ title: '新名字 · 🌱', archived: false })
  reopened.organize!(id, { action: 'archive' })
  await runtime.editChat(id, run, {
    cursor: source.cursor,
    editId: crypto.randomUUID(),
    prompt: '改写提问',
    model: null,
  }).done
  expect(reopened.get(id)).toMatchObject({ title: '新名字 · 🌱', archived: false })
  expect(reopened.getRun!(id, run)?.prompt).toBe('最初的任务')
})

test('运行、待恢复和排队中的 Work 始终留在活动列表', async ({ onTestFinished }) => {
  const runtime = await createRuntime({
    directory: 'examples/notes',
    database: ':memory:',
    profile: 'scripted',
  })
  onTestFinished(() => runtime.close())
  const store = runtime.sessions
  const id = crypto.randomUUID()
  const run = store.beginWork!(id, '继续排版')!
  const archive = () => store.organize!(id, { action: 'archive' })
  store.organize!(id, { action: 'rename', title: '排版任务' })
  expect(archive).toThrow()
  store.queue!.add(id, run, crypto.randomUUID(), { prompt: '修订封面', model: 'example' })
  store.append(run, { kind: 'paused', text: '等待' })
  expect(archive).toThrow()
  store.transitionWork!(id, run, store.get(id)!.cursor, 'cancelled')
  expect(archive).toThrow()
  expect(store.list()[0]).toMatchObject({ title: '排版任务', archived: false })
})

test('工作区重排和移除跨重启保留，原会话、子项目及目录内容可以继续使用', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-project-order-'))
  const managedWorkspaceRoot = join(directory, 'managed')
  const open = () =>
    createRuntime({
      directory: managedWorkspaceRoot,
      managedWorkspaceRoot,
      database: join(directory, 'sessions.db'),
      profile: 'scripted',
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const path = join(directory, 'notes')
  const nested = join(path, 'nested')
  await mkdir(nested, { recursive: true })
  await writeFile(join(path, 'README.md'), '原工作区的文件')
  const store = runtime.workspaces!
  const parent = await store.add(path)
  const child = await store.add(nested)
  const managed = runtime.sessions.get(runtime.createSession())!.workspaceId!
  for (const id of [managed, store.defaultId]) {
    expect(store.organize!(id, { action: 'remove' })).toBe(false)
    expect(() => store.organize!(parent.id, { action: 'move', target: id, after: true })).toThrow()
  }
  const chat = runtime.createSession(parent.id)
  await runtime.start(chat, '列出文件').done
  const cursor = runtime.sessions.get(chat)!.cursor
  const revision = runtime.sessions.reading!.revision()
  store.organize!(parent.id, { action: 'rename', name: ' 项目笔记 ' })
  store.organize!(child.id, { action: 'move', target: parent.id, after: false })
  expect(runtime.sessions.reading!.revision()).toBeGreaterThan(revision)
  await runtime.close()
  runtime = await open()
  const projectIds = () =>
    runtime
      .workspaces!.list()
      .filter((w) => !w.parentId && w.id !== store.defaultId)
      .map((w) => w.id)
  expect(projectIds()).toEqual([child.id, parent.id])
  expect(runtime.sessions.get(chat)?.workspace).toEqual({ ...parent, name: '项目笔记' })
  runtime.workspaces!.organize!(parent.id, { action: 'remove' })
  runtime.workspaces!.organize!(parent.id, { action: 'remove' })
  expect(runtime.workspaces!.organize!(parent.id, { action: 'rename', name: '过期修改' })).toBe(false)
  await runtime.close()
  runtime = await open()
  expect(projectIds()).toEqual([child.id])
  expect(runtime.sessions.get(chat)).toMatchObject({ cursor, workspaceId: parent.id })
  expect(runtime.sessions.list()[0]).toMatchObject({ id: chat, ungrouped: true })
  await runtime.start(chat, '查看启动方式').done
  expect(
    runtime.sessions
      .get(chat)!
      .runs.at(-1)
      ?.events.some((event) => event.text.includes('原工作区的文件')),
  ).toBe(true)
  expect(await readFile(join(path, 'README.md'), 'utf8')).toBe('原工作区的文件')
  expect(await runtime.workspaces!.add(path)).toEqual({ ...parent, name: '项目笔记' })
  expect(projectIds()).toEqual([child.id, parent.id])
  expect(runtime.sessions.list()[0].ungrouped).toBeFalsy()
})
