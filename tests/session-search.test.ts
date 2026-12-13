import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime } from '@lohu/core'
import type { WorkspaceHistoryResults } from '@lohu/protocol'
import { webServer } from '@lohu/server'
import { expect, test } from 'vitest'

test('全局搜索按工作区分页查找可见正文，同时保持原会话的历史查询范围', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-session-search-'))
  const directory = join(root, 'managed')
  const other = join(root, 'notes')
  await Promise.all([mkdir(directory), mkdir(other)])
  const runtime = await createRuntime({
    directory,
    managedWorkspaceRoot: directory,
    database: ':memory:',
    profile: 'scripted',
  })
  const server = webServer(runtime, directory)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const api = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
  const post = (body: unknown, path = 'session-search') =>
    fetch(api + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const find = async (query: string, workspaceId?: string, skip?: number) =>
    (await (await post({ query, workspaceId, skip })).json()) as WorkspaceHistoryResults
  expect(await (await fetch(api + 'config')).json()).toMatchObject({ sessionSearch: true })

  const sessions = runtime.sessions
  const projects = runtime.workspaces!
  const chat = runtime.createSession()
  const old = sessions.begin(chat, 'model', '原提问')
  sessions.append(old, { kind: 'answer', text: '配色旧版' })
  await runtime.editChat(chat, old, {
    editId: crypto.randomUUID(),
    cursor: sessions.get(chat)!.cursor,
    prompt: '列出文件',
    model: null,
  }).done
  const visible = sessions.begin(chat, 'model', '设计记录')
  sessions.append(visible, { kind: 'model-output', channel: 'reasoning', text: '配色草稿' })
  sessions.append(visible, { kind: 'answer', text: '配色蓝色' })
  sessions.organize!(chat, { action: 'archive' })
  const task = crypto.randomUUID()
  const work = sessions.beginWork!(task, '整理报告')!
  sessions.append(work, { kind: 'answer', text: '配色橙色' })
  const project = await projects.add(other)
  const note = runtime.createSession(project.id)
  const run = sessions.begin(note, 'model', '评审意见')
  sessions.append(run, { kind: 'answer', text: '配色紫色' + '附录'.repeat(1100) + '终稿' })

  const all = await find('配色')
  expect(all.hits.map((hit) => hit.session_id)).toEqual([note, task, chat])
  expect((await find('配色', projects.defaultId)).hits).toMatchObject([
    { session_id: task, mode: 'work' },
    { session_id: chat, mode: 'chat', event: 2 },
  ])
  expect((await find('配色', project.id)).hits).toMatchObject([{ session_id: note, run_id: run }])
  const record = { session_id: note, run_id: run, event: 1 }
  expect(await (await post(record)).json()).toMatchObject({ next_offset: 2000 })
  expect(await (await post({ ...record, offset: 2000 })).json()).toMatchObject({
    previous_offset: 0,
    text: expect.stringMatching(/终稿$/u),
  })
  const scoped = 'sessions/' + chat + '/history'
  expect(await (await post({ query: '配色' }, scoped)).json()).toEqual({ hits: [] })
  expect(await (await post(record, scoped)).json()).toMatchObject({ code: 'TOOL_HISTORY_NOT_FOUND' })
  expect(await (await post({ ...record, workspaceId: projects.defaultId })).json()).toMatchObject({
    code: 'TOOL_HISTORY_NOT_FOUND',
  })
  for (const run_id of [old, visible, run]) {
    const denied = await post({ session_id: chat, run_id, event: 1 })
    expect(denied.status).toBe(400)
    expect(await denied.json()).toMatchObject({ code: 'TOOL_HISTORY_NOT_FOUND' })
  }
  for (const body of [
    { query: ' ' },
    { query: '配色', skip: -1 },
    { query: '配色', workspaceId: 'invalid' },
    { ...record, event: -1 },
  ])
    expect((await post(body)).status).toBe(400)

  projects.organize!(project.id, { action: 'remove' })
  expect((await find('配色', project.id)).hits).toEqual([])
  expect((await find('配色', 'ungrouped')).hits).toMatchObject([{ session_id: note }])
  for (let i = 0; i < 19; i++) {
    const turn = sessions.begin(note, 'model', '补充资料')
    sessions.append(turn, { kind: 'answer', text: '备注 ' + i })
  }
  expect((await find('备注')).next_skip).toBe(6)
  expect(await find('备注', undefined, 18)).toMatchObject({
    hits: [{ excerpt: '备注 0' }],
    previous_skip: 12,
  })
})
