import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createRuntime, estimateContextByBytes, type ModelService, type ToolService } from '@lohu/core'
import type { ToolApprovalTarget } from '@lohu/protocol'
import { webServer } from '@lohu/server'
import { expect, test } from 'vitest'

const definition = (name: string) => ({ name, description: name, parameters: {} })
const request = (name: string) => ({ id: name, name, args: '{}' })

for (const toolApprovals of [false, true]) {
  test(`Chat 仅分派登记的只读工具，拒绝隐藏调用和写入目标（toolApprovals=${toolApprovals}）`, async ({
    onTestFinished,
  }) => {
    const targets: ToolApprovalTarget[] = [
      { kind: 'file', operation: 'edit', path: 'note.txt' },
      { kind: 'patch', files: [{ operation: 'delete', path: 'note.txt' }] },
      { kind: 'command', command: 'pwd', directory: tmpdir() },
      { kind: 'computer', tool: 'computer_list_apps' },
      { kind: 'schedule', operation: 'schedule_create', details: '{}' },
    ]
    if (!toolApprovals)
      targets.push(
        { kind: 'mcp', server: 'fixture', tool: 'echo' },
        { kind: 'proxy', url: 'https://example.invalid/' },
      )
    const executed: string[] = []
    const base: ToolService = {
      readOnly: true,
      catalog: [definition('status'), ...targets.map(({ kind }) => definition(kind))],
      approval: ({ name }) => targets.find((target) => target.kind === name),
      async execute({ name }) {
        executed.push(name)
        return 'ok'
      },
    }
    const unmarked: ToolService = {
      catalog: [definition('write_any')],
      async execute({ name }) {
        executed.push(name)
        return 'untrusted'
      },
    }
    const blocked = ['write_any', 'read_skill', 'missing', ...targets.map(({ kind }) => kind)]
    let preview: string[] = []
    let visible: string[] = []
    const model: ModelService = {
      analyzeContext(input) {
        if (input.tools.length) preview = input.tools.map(({ name }) => name)
        return estimateContextByBytes(input)
      },
      async decide(messages, tools) {
        visible = tools.map(({ name }) => name)
        if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: '请在 Work 中执行' }
        return { kind: 'tools', text: '', calls: [...blocked, 'status'].map(request) }
      },
    }
    const runtime = await createRuntime({
      directory: tmpdir(),
      database: ':memory:',
      profile: 'model',
      toolApprovals,
      plugins: {
        modelProvider: {
          provide: ['modelProvider'],
          apply: (ctx) => ctx.provide('modelProvider', { current: () => ({ service: model }) }),
        },
        tools: { provide: ['tools'], apply: (ctx) => ctx.provide('tools', base) },
        toolProvider: {
          provide: ['toolProvider'],
          apply: (ctx) => ctx.provide('toolProvider', { forScope: () => [unmarked] }),
        },
        skillProvider: {
          provide: ['skillProvider'],
          apply: (ctx) =>
            ctx.provide('skillProvider', {
              forScope: async () => ({
                instructions: 'Use read_skill',
                tools: { ...unmarked, catalog: [definition('read_skill')] },
              }),
            }),
        },
      },
    })
    onTestFinished(() => runtime.close())
    const sessionId = runtime.createSession()
    const scope = { mode: 'chat', sessionId, model: 'fixture' } as const
    const names = (await runtime.availableTools(scope)).map(({ name }) => name)
    expect(names).toContain('status')
    expect(names).not.toContain('write_any')
    expect(names).not.toContain('read_skill')
    expect(runtime.tools.map(({ name }) => name)).toEqual(names)
    await runtime.analyzeContext({ ...scope, prompt: '检查' })
    expect(preview).toEqual(names)
    await runtime.start(sessionId, '检查', scope.model).done
    expect(visible).toEqual(names)
    expect(executed).toEqual(['status'])
    const events = runtime.sessions.get(sessionId)!.runs[0].events
    expect(events.some((e) => e.kind === 'approval')).toBe(false)
    expect(events.filter((e) => e.kind === 'result')).toMatchObject([
      ...blocked.map((id) => ({
        id,
        failed: true,
        notice: {
          params: {
            detail: { code: id === 'mcp' || id === 'proxy' ? 'CHAT_APPROVAL_REQUIRED' : 'CHAT_READ_ONLY' },
          },
        },
      })),
      { id: 'status', failed: false, text: 'ok' },
    ])
  })
}

test('查询只读工具期间追加要求，过期操作不会再弹出审批', async ({ onTestFinished }) => {
  let release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  let checking = false
  const tools: ToolService = {
    readOnly: true,
    catalog: [definition('lookup')],
    async approval() {
      checking = true
      await waiting
      return { kind: 'mcp', server: 'fixture', tool: 'lookup' }
    },
    async execute() {
      throw new Error('Stale call')
    },
  }
  const model: ModelService = {
    async decide(messages) {
      return messages.at(-1)?.text === '查询'
        ? { kind: 'tools', text: '', calls: [request('lookup')] }
        : { kind: 'answer', text: '已改为草稿' }
    },
  }
  const runtime = await createRuntime({
    profile: 'model',
    directory: tmpdir(),
    database: ':memory:',
    toolApprovals: true,
    plugins: {
      tools: { provide: ['tools'], apply: (ctx) => ctx.provide('tools', tools) },
      model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
    },
  })
  onTestFinished(() => runtime.close())
  const id = runtime.createSession()
  const job = runtime.start(id, '查询')
  await expect.poll(() => checking).toBe(true)
  expect(runtime.followUp(id, job.id, crypto.randomUUID(), '只写草稿')).toBe(true)
  release()
  const events = () => runtime.sessions.get(id)!.runs[0].events
  await expect.poll(() => events().at(-1)?.kind).toBe('answer')
  await job.done
  expect(events().some((event) => event.kind === 'approval')).toBe(false)
  expect(events().find((event) => event.kind === 'result')).toMatchObject({
    failed: true,
    notice: { code: 'TOOL_SUPERSEDED' },
  })
})

test('本地模式下工具加载失败会结束本轮，仍可继续提问', async ({ onTestFinished }) => {
  let failed = false
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'scripted',
    plugins: {
      toolProvider: {
        provide: ['toolProvider'],
        apply(ctx) {
          ctx.provide('toolProvider', {
            forScope() {
              if (!failed) {
                failed = true
                throw new Error('Unavailable tool provider')
              }
              return []
            },
          })
        },
      },
    },
  })
  onTestFinished(() => runtime.close())
  const id = runtime.createSession()
  await runtime.start(id, 'list').done
  expect(runtime.sessions.get(id)?.runs.at(-1)?.status).toBe('error')
  await runtime.start(id, '帮助').done
  expect(runtime.sessions.get(id)?.runs.at(-1)?.status).toBe('answer')
})

test('未声明只读的基础工具不能通过模型或本地测试模式执行，Work 仍可用', async ({ onTestFinished }) => {
  const executed: string[] = []
  const tools: ToolService = {
    catalog: ['list_files', 'custom_write'].map(definition),
    async execute({ name }) {
      executed.push(name)
      return 'ok'
    },
  }
  const model: ModelService = {
    async decide(messages) {
      if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: '完成' }
      return { kind: 'tools', text: '', calls: [request('custom_write')] }
    },
  }
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'model',
    plugins: {
      model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
      tools: { provide: ['tools'], apply: (ctx) => ctx.provide('tools', tools) },
    },
  })
  onTestFinished(() => runtime.close())
  const chat = runtime.createSession()
  expect(runtime.tools.map(({ name }) => name)).not.toContain('custom_write')
  await runtime.start(chat, '测试').done
  await runtime.start(chat, '列出目录', null).done
  expect(executed).toEqual([])
  await runtime.createWork({ taskId: crypto.randomUUID(), prompt: '测试' }).done
  expect(executed).toEqual(['custom_write'])
})

test('旧 Chat 的自动授权和变更记录失效，MCP 与代理读取仍逐次确认', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-chat-access-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const database = join(directory, 'sessions.sqlite')
  const first = await createRuntime({ directory, database, profile: 'scripted' })
  const chat = first.createSession()
  const run = first.sessions.begin(chat, 'model', '旧提问')
  first.sessions.append(run, {
    kind: 'approval-decision',
    approvalId: crypto.randomUUID(),
    text: '已批准',
    notice: { code: 'CHAT_ACCESS_APPROVED' },
    allow: true,
  })
  first.sessions.append(run, { kind: 'answer', text: '旧回答' })
  const history = first.sessions.changes(chat, 0)
  await first.close()

  const old = new DatabaseSync(database)
  try {
    old.exec(`
      ALTER TABLE sessions ADD COLUMN chat_access TEXT NOT NULL DEFAULT 'ask';
      ALTER TABLE change_log ADD COLUMN session_event TEXT;
      UPDATE sessions SET chat_access='auto';
    `)
    old
      .prepare("INSERT INTO change_log(session, run, session_event) VALUES (?, '', ?)")
      .run(chat, JSON.stringify({ kind: 'chat-access', access: 'auto' }))
  } finally {
    old.close()
  }

  const executed: string[] = []
  const tools: ToolService = {
    readOnly: true,
    catalog: ['mcp', 'proxy'].map(definition),
    approval: ({ name }) =>
      name === 'mcp'
        ? { kind: 'mcp', server: 'fixture', tool: 'status' }
        : { kind: 'proxy', url: 'https://example.invalid/' },
    async execute({ name }) {
      executed.push(name)
      return 'ok'
    },
  }
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      if (last.role === 'tool') return { kind: 'answer', text: '完成' }
      return { kind: 'tools', text: '', calls: [request(last.text)] }
    },
  }
  const runtime = await createRuntime({
    directory,
    database,
    profile: 'model',
    toolApprovals: true,
    plugins: {
      model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
      tools: { provide: ['tools'], apply: (ctx) => ctx.provide('tools', tools) },
    },
  })
  onTestFinished(() => runtime.close())
  expect('chatAccess' in runtime.sessions.get(chat)!).toBe(false)
  expect(runtime.sessions.changes(chat, 0)).toEqual(history)
  const events = () => runtime.sessions.get(chat)!.runs.at(-1)!.events
  for (const name of ['mcp', 'proxy']) {
    for (const allow of [true, false]) {
      const before = executed.length
      const job = runtime.start(chat, name)
      const pending = () => events().find((e) => e.kind === 'approval')?.approval
      await expect.poll(pending).toMatchObject({ target: { kind: name } })
      expect(executed).toHaveLength(before)
      expect(runtime.decideApproval(chat, pending()!.id, allow)).toBe(true)
      await job.done
      expect(events().find((e) => e.kind === 'result')).toMatchObject({ failed: !allow })
    }
  }
  expect(executed).toEqual(['mcp', 'proxy'])
  const changes = runtime.sessions.changes(chat, history.at(-1)!.sequence)
  expect(changes[0].event).toMatchObject({ kind: 'started', prompt: 'mcp' })
  expect(changes.at(-1)!.event).toMatchObject({ kind: 'answer', text: '完成' })
})

test('HTTP 不再接受 Chat 授权，Chat 拒绝写入后可由用户交给 Work 确认执行', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-chat-http-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const path = 'note.txt'
  const call = { ...request('create_document'), args: JSON.stringify({ path, content: '备忘' }) }
  const chatInstructions: (string | undefined)[] = []
  const model: ModelService = {
    async decide(messages, tools, _signal, instructions) {
      if (!tools.length) return { kind: 'answer', text: '保存备忘' }
      if (!tools.some(({ name }) => name === call.name)) chatInstructions.push(instructions)
      if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: '完成本轮' }
      return { kind: 'tools', text: '', calls: [call] }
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
  const config = await (await fetch(url + 'config')).json()
  expect('sessionChatAccess' in config).toBe(false)
  for (const chatAccess of ['auto', 'ask', null])
    expect((await post('sessions', { chatAccess })).status).toBe(400)
  const created = await post('sessions', {})
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }
  const route = 'sessions/' + id
  expect('chatAccess' in (await (await fetch(url + route)).json())).toBe(false)
  expect((await fetch(url + route + '/chat-access')).status).toBe(404)
  expect((await post(route + '/chat-access', { access: 'auto', expected: 'ask' })).status).toBe(404)

  const source = runtime.start(id, '保存备忘')
  await source.done
  const chat = runtime.sessions.get(id)!
  expect(chat.runs[0].status).toBe('answer')
  expect(chatInstructions).toHaveLength(2)
  for (const instructions of chatInstructions) {
    expect(instructions).toContain('Chat is read-only')
    expect(instructions).toContain('Work')
  }
  expect(chat.runs[0].events.find((e) => e.kind === 'result')).toMatchObject({
    failed: true,
    notice: { params: { detail: { code: 'CHAT_READ_ONLY' } } },
  })
  await expect(readFile(join(directory, path))).rejects.toMatchObject({ code: 'ENOENT' })

  const taskId = crypto.randomUUID()
  const job = runtime.startWork(id, { taskId, sourceRunId: source.id })
  const task = () => runtime.sessions.get(taskId)!
  expect(task()).toMatchObject({
    workspaceId: chat.workspaceId,
    work: { sessionId: id, runId: source.id },
    workPermissions: { access: 'ask' },
  })
  const pending = () => task().runs[0].events.find((e) => e.kind === 'approval')?.approval
  await expect.poll(pending).toMatchObject({ target: { kind: 'file', path } })
  await expect(readFile(join(directory, path))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(runtime.decideApproval(taskId, pending()!.id, true)).toBe(true)
  await job.done
  expect(await readFile(join(directory, path), 'utf8')).toBe('备忘')
})
