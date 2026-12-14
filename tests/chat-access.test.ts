import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createRuntime, type ModelService, type ToolService } from '@lohu/core'
import type { ToolApprovalTarget } from '@lohu/protocol'
import { webServer } from '@lohu/server'
import { expect, test } from 'vitest'

test('Chat 自动批准只放行当前会话已有的工具，撤销后恢复逐次确认', async ({ onTestFinished }) => {
  const restricted: ToolApprovalTarget[] = [
    { kind: 'file', operation: 'edit', path: 'note.txt' },
    { kind: 'patch', files: [{ operation: 'delete', path: 'note.txt' }] },
    { kind: 'command', command: 'pwd', directory: tmpdir() },
    { kind: 'computer', tool: 'computer_list_apps' },
  ]
  const targets: ToolApprovalTarget[] = [
    { kind: 'mcp', server: 'fixture', tool: 'status' },
    { kind: 'schedule', operation: 'schedule_create', details: '{}' },
    { kind: 'proxy', url: 'https://example.invalid/' },
    ...restricted,
  ]
  const executed: string[] = []
  const tools: ToolService = {
    catalog: targets.map(({ kind }) => ({ name: kind, description: kind, parameters: {} })),
    approval: (call) => targets.find((target) => target.kind === call.name),
    async execute({ name }) {
      executed.push(name)
      return 'ok'
    },
  }
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      if (last.role === 'tool') return { kind: 'answer', text: '完成' }
      return { kind: 'tools', text: '', calls: [{ id: 'probe', name: last.text, args: '{}' }] }
    },
  }
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'model',
    toolApprovals: true,
    plugins: {
      model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
      tools: { provide: ['tools'], apply: (ctx) => ctx.provide('tools', tools) },
    },
  })
  onTestFinished(() => runtime.close())
  const chat = runtime.createSession()
  const other = runtime.createSession()
  const events = (id: string) => runtime.sessions.get(id)!.runs.at(-1)!.events
  async function pending(id: string, name: string) {
    const job = runtime.start(id, name)
    const approval = () => events(id).find((event) => event.kind === 'approval')?.approval
    await expect.poll(approval).toMatchObject({ target: { kind: name } })
    return { ...job, approvalId: approval()!.id }
  }
  const [first, second] = await Promise.all([pending(chat, 'mcp'), pending(other, 'mcp')])
  expect(runtime.setSessionChatAccess(chat, 'auto', 'auto')).toBe(false)
  expect(executed).toEqual([])
  expect(runtime.setSessionChatAccess(chat, 'auto', 'ask')).toBe(true)
  await first.done
  expect(events(chat).find((event) => event.kind === 'approval-decision')).toMatchObject({
    approvalId: first.approvalId,
    allow: true,
    notice: { code: 'CHAT_ACCESS_APPROVED' },
  })
  expect(runtime.decideApproval(other, second.approvalId, false)).toBe(true)
  await second.done
  expect(executed).toEqual(['mcp'])

  for (const name of ['mcp', 'schedule', 'proxy']) {
    await runtime.start(chat, name).done
    expect(events(chat).some((event) => event.kind === 'approval')).toBe(false)
  }
  for (const { kind } of restricted) {
    const job = await pending(chat, kind)
    expect(runtime.decideApproval(chat, job.approvalId, false)).toBe(true)
    await job.done
  }
  expect(runtime.setSessionChatAccess(chat, 'ask', 'auto')).toBe(true)
  expect(runtime.sessions.changes(chat, 0).at(-1)?.event).toEqual({ kind: 'chat-access', access: 'ask' })
  const revoked = await pending(chat, 'mcp')
  expect(runtime.decideApproval(chat, revoked.approvalId, false)).toBe(true)
  await revoked.done
  expect(executed).toEqual(['mcp', 'mcp', 'schedule', 'proxy'])
})

test('旧 Chat 默认逐次确认，重启保留单个会话的选择，新会话不继承', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-chat-access-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const database = join(directory, 'sessions.sqlite')
  const old = new DatabaseSync(database)
  old.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY); INSERT INTO sessions VALUES ('old'),('other')")
  old.close()
  const open = () => createRuntime({ directory, database, profile: 'scripted', toolApprovals: true })
  const first = await open()
  try {
    expect(first.sessions.get('old')?.chatAccess).toBe('ask')
    expect(first.setSessionChatAccess('old', 'auto', 'ask')).toBe(true)
  } finally {
    await first.close()
  }
  const restored = await open()
  onTestFinished(() => restored.close())
  expect(restored.sessions.get('old')?.chatAccess).toBe('auto')
  expect(restored.sessions.get('other')?.chatAccess).toBe('ask')
  expect(restored.sessions.get(restored.createSession())?.chatAccess).toBe('ask')
})

test('Chat 授权接口校验新旧值，拒绝过期更新、Work 和不存在的会话', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-chat-http-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  let visible: string[] = []
  const model: ModelService = {
    async decide(_messages, tools) {
      visible = tools.map(({ name }) => name)
      return { kind: 'answer', text: '完成' }
    },
  }
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'model',
    toolApprovals: true,
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  const server = webServer(runtime, directory)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await runtime.close()
  })
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
  const post = (path: string, input: unknown) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  const route = (id: string) => 'sessions/' + id + '/chat-access'
  const create = async (input: object) => {
    const response = await post('sessions', input)
    expect(response.status).toBe(201)
    return ((await response.json()) as { id: string }).id
  }
  expect(await (await fetch(url + 'config')).json()).toMatchObject({ sessionChatAccess: true })
  expect((await post('sessions', { chatAccess: 'full' })).status).toBe(400)
  const automatic = await create({ chatAccess: 'auto' })
  expect(await (await fetch(url + route(automatic))).json()).toEqual({ access: 'auto' })
  const source = runtime.start(automatic, '工作交接')
  await source.done
  expect(visible).toEqual(runtime.tools.map(({ name }) => name))
  expect(visible).not.toContain('edit_file')
  expect(runtime.setSessionChatAccess(automatic, 'ask', 'auto')).toBe(true)
  expect(runtime.setSessionChatAccess(automatic, 'auto', 'ask')).toBe(true)
  for (const kind of ['branch', 'side'] as const) {
    const branch = crypto.randomUUID()
    runtime.sessions.forkChat!({ sessionId: automatic, runId: source.id, kind }, branch)
    expect(runtime.sessions.get(branch)?.chatAccess).toBe('ask')
    expect(runtime.sessions.changes(branch, 0).some(({ event }) => event.kind === 'chat-access')).toBe(false)
  }
  const taskId = crypto.randomUUID()
  await runtime.startWork(automatic, { taskId, sourceRunId: source.id }).done
  expect(runtime.sessions.get(taskId)?.workPermissions?.access).toBe('ask')
  expect(runtime.sessions.get(taskId)?.chatAccess).toBeUndefined()
  expect(runtime.setSessionChatAccess(taskId, 'auto', 'ask')).toBe(false)

  const chat = await create({})
  expect(await (await fetch(url + route(chat))).json()).toEqual({ access: 'ask' })
  const grant = { access: 'auto', expected: 'ask' }
  for (const invalid of [
    null,
    { access: 'auto' },
    { expected: 'ask' },
    { ...grant, access: 'full' },
    { ...grant, expected: false },
  ])
    expect((await post(route(chat), invalid)).status).toBe(400)
  expect((await post(route(taskId), grant)).status).toBe(404)
  expect((await post(route(crypto.randomUUID()), grant)).status).toBe(404)
  expect(runtime.sessions.get(taskId)?.workPermissions?.access).toBe('ask')
  const response = await post(route(chat), grant)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ access: 'auto' })
  expect(runtime.sessions.changes(chat, 0).map(({ event }) => event)).toEqual([
    { kind: 'chat-access', access: 'auto' },
  ])
  expect((await post(route(chat), { access: 'ask', expected: 'ask' })).status).toBe(409)
  expect(await (await fetch(url + 'sessions/' + chat)).json()).toMatchObject({ chatAccess: 'auto' })
})
