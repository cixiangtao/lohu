import { test } from 'vitest'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { EventEmitter, once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import {
  createRuntime,
  service,
  type Message,
  type LoopService,
  type ModelProvider,
  type RuntimeConfig,
  type ToolProvider,
} from '@lohu/core'
import { openAIProvider } from '@lohu/providers'
import { webServer } from '@lohu/server'
import { SessionBusy } from '@lohu/core'
import type { AgentEvent } from '@lohu/core'
import type { ContextAnalysis, ContextPreviewRequest, Run, RuntimeInfo } from '@lohu/protocol'
import { openModelSettings } from '../apps/server/src/model-settings.ts'
import { createWorkspaceTools } from '../packages/core/src/plugins/tools.ts'
import { editTextFile, writeDocument } from '../packages/core/src/plugins/documents.ts'
import { fixtureOpenAI, responsesResult, sseFrame } from './fixtures/model-stream.ts'

const directory = fileURLToPath(new URL('../examples/notes/', import.meta.url))
const base: RuntimeConfig = { directory, database: ':memory:', profile: 'scripted' }

test('旧数据库保留已有 Chat 会话及其 Work 交接记录，并迁移到默认工作区', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-work-modes-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const database = join(temp, 'sessions.sqlite')
  const config: RuntimeConfig = {
    ...base,
    database,
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply(ctx) {
          ctx.provide('modelProvider', {
            current: () => ({
              service: { decide: async () => ({ kind: 'answer', text: '还需要交付规格。' }) },
            }),
          })
        },
      },
    },
  }
  const runtime = await createRuntime(config)
  const chat = runtime.sessions.create()
  const task = crypto.randomUUID()
  const run = runtime.start(chat, '列出目录', null)
  try {
    await run.done
    await runtime.startWork(chat, { taskId: task, sourceRunId: run.id }).done
  } finally {
    await runtime.close()
  }
  const legacy = new DatabaseSync(database)
  try {
    legacy.exec(`
      DROP INDEX workspace_sessions;
      ALTER TABLE sessions DROP COLUMN mode;
      ALTER TABLE sessions DROP COLUMN workspace_id;
      ALTER TABLE runs DROP COLUMN started_at;
      DROP TABLE workspaces;
    `)
  } finally {
    legacy.close()
  }
  const reopened = await createRuntime(config)
  try {
    assert.equal(reopened.sessions.get(chat)?.mode, 'chat')
    assert.equal(reopened.sessions.get(task)?.mode, 'work')
    assert.deepEqual(reopened.sessions.get(task)?.work, { sessionId: chat, runId: run.id })
    assert.equal(reopened.sessions.get(chat)?.workspaceId, reopened.workspaces!.defaultId)
    const summary = reopened.sessions.list().find(({ id }) => id === task)
    assert.equal(summary?.mode, 'work')
    assert.equal(summary?.workspaceId, reopened.workspaces!.defaultId)
    assert.equal(summary?.updatedAt, undefined)
    assert.equal(reopened.sessions.get(task)?.runs[0].status, 'answer')
    assert.throws(() => reopened.start(task, '追加要求', null), /Work 需要已配置的模型/)
    await reopened.start(task, '生成一页说明。').done
    assert.deepEqual(
      reopened.sessions.get(task)?.runs.map(({ status }) => status),
      ['answer', 'answer'],
    )
  } finally {
    await reopened.close()
  }
})

test('默认 Chat 和独立 Work 各自分配日期目录，交接、重试和重启保留原绑定', async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lohu-managed-')))
  context.onTestFinished(() => rm(root, { recursive: true, force: true }))
  const manual = join(root, 'manual')
  await mkdir(manual)
  const database = join(root, 'sessions.sqlite')
  const legacy = await createRuntime({ ...base, database })
  const legacyId = legacy.createSession()
  const legacyWorkspace = legacy.sessions.get(legacyId)?.workspace
  await legacy.close()
  const managedWorkspaceRoot = join(root, '.lohu')
  const provider: ModelProvider = {
    current: () => ({
      service: {
        async decide(messages, tools) {
          if (!tools.length) return { kind: 'answer', text: '生成报告。' }
          if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: '报告已保存。' }
          return {
            kind: 'tools',
            text: '',
            calls: [
              {
                id: 'create',
                name: 'create_document',
                args: JSON.stringify({ path: 'report.md', content: '本轮报告' }),
              },
            ],
          }
        },
      },
    }),
  }
  const config: RuntimeConfig = {
    ...base,
    database,
    managedWorkspaceRoot,
    plugins: {
      modelProvider: { provide: ['modelProvider'], apply: (ctx) => ctx.provide('modelProvider', provider) },
    },
  }
  const runtime = await createRuntime(config)
  const directTaskId = crypto.randomUUID()
  let first: string
  let directPath: string
  try {
    assert.deepEqual(runtime.sessions.get(legacyId)?.workspace, legacyWorkspace)
    const defaultId = runtime.workspaces!.defaultId
    first = runtime.createSession()
    const another = runtime.createSession(defaultId)
    const firstWorkspace = runtime.sessions.get(first)!.workspace!
    const anotherWorkspace = runtime.sessions.get(another)!.workspace!
    assert.equal(firstWorkspace.parentId, defaultId)
    assert.equal(basename(firstWorkspace.directory), first)
    assert.equal(dirname(dirname(firstWorkspace.directory)), managedWorkspaceRoot)
    assert.match(basename(dirname(firstWorkspace.directory)), /^\d{4}-\d{2}-\d{2}$/)
    assert.notEqual(firstWorkspace.directory, anotherWorkspace.directory)
    const explicit = await runtime.workspaces!.add(manual)
    const custom = runtime.createSession(explicit.id)
    assert.equal(runtime.sessions.get(custom)?.workspace?.directory, manual)

    const direct = runtime.createWork({ taskId: directTaskId, prompt: '生成独立报告' })
    const retried = runtime.createWork({
      taskId: directTaskId,
      prompt: '生成独立报告',
      workspaceId: defaultId,
    })
    assert.equal(retried.id, direct.id)
    await direct.done
    directPath = runtime.sessions.get(directTaskId)!.workspace!.directory
    assert.equal(basename(directPath), directTaskId)
    assert.equal(await readFile(join(directPath, 'report.md'), 'utf8'), '本轮报告')
    assert.deepEqual(await readdir(anotherWorkspace.directory), [])

    const source = runtime.start(first, '列出文件', null)
    await source.done
    const request = { taskId: crypto.randomUUID(), sourceRunId: source.id }
    const handedOff = runtime.startWork(first, request)
    assert.equal(runtime.startWork(first, request).id, handedOff.id)
    await handedOff.done
    assert.equal(runtime.sessions.get(request.taskId)?.workspaceId, firstWorkspace.id)
    assert.equal(await readFile(join(firstWorkspace.directory, 'report.md'), 'utf8'), '本轮报告')
  } finally {
    await runtime.close()
  }
  const reopened = await createRuntime(config)
  try {
    assert.equal(reopened.sessions.get(directTaskId)?.workspace?.directory, directPath)
    const retry = reopened.createWork({ taskId: directTaskId, prompt: '生成独立报告' })
    assert.equal(reopened.sessions.get(directTaskId)?.runs[0].id, retry.id)
    await reopened.start(first, '列出文件', null).done
    assert.match(reopened.sessions.get(first)!.runs.at(-1)!.events.at(-1)!.text, /report\.md/)
  } finally {
    await reopened.close()
  }
})

test('默认工作区不会沿符号链接写入根目录之外', async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lohu-managed-link-')))
  context.onTestFinished(() => rm(root, { recursive: true, force: true }))
  const outside = join(root, 'outside')
  await mkdir(outside)
  const managedWorkspaceRoot = join(root, '.lohu')
  await symlink(outside, managedWorkspaceRoot, 'dir')
  await assert.rejects(createRuntime({ ...base, managedWorkspaceRoot }), /无法创建默认工作目录/)
  assert.deepEqual(await readdir(outside), [])
})

test('停用内置工作区后保留旧会话，也可以手动重新登记原目录', async (context) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lohu-retired-workspace-')))
  context.onTestFinished(() => rm(root, { recursive: true, force: true }))
  const legacyDefaultWorkspace = join(root, 'notes')
  const managedWorkspaceRoot = join(root, '.lohu')
  const manual = join(root, 'manual')
  const database = join(root, 'sessions.sqlite')
  const config: RuntimeConfig = {
    ...base,
    directory: managedWorkspaceRoot,
    managedWorkspaceRoot,
    legacyDefaultWorkspace,
    database,
  }
  const fresh = await createRuntime({ ...config, database: ':memory:' })
  try {
    assert.deepEqual(
      fresh.workspaces!.list().map(({ directory }) => directory),
      [managedWorkspaceRoot],
    )
  } finally {
    await fresh.close()
  }

  await mkdir(legacyDefaultWorkspace)
  await mkdir(manual)
  await writeFile(join(legacyDefaultWorkspace, 'README.md'), 'Example notes')
  const original = await createRuntime({ ...base, directory: legacyDefaultWorkspace, database })
  const session = original.createSession()
  const oldWorkspace = original.sessions.get(session)?.workspace
  await original.workspaces!.add(manual)
  await original.close()

  const db = new DatabaseSync(database)
  try {
    db.exec('ALTER TABLE workspaces DROP COLUMN listed')
  } finally {
    db.close()
  }

  const upgraded = await createRuntime(config)
  try {
    assert.deepEqual(
      upgraded.workspaces!.list().map(({ directory }) => directory),
      [managedWorkspaceRoot, manual],
    )
    assert.deepEqual(upgraded.sessions.get(session)?.workspace, oldWorkspace)
    await upgraded.start(session, '查看启动方式', null).done
    assert.equal(upgraded.sessions.get(session)?.runs[0]?.status, 'answer')
    const restored = await upgraded.workspaces!.add(legacyDefaultWorkspace)
    assert.deepEqual(restored, oldWorkspace)
  } finally {
    await upgraded.close()
  }

  const reopened = await createRuntime(config)
  try {
    assert.ok(reopened.workspaces!.list().some(({ directory }) => directory === legacyDefaultWorkspace))
  } finally {
    await reopened.close()
  }
})

test('Chat 使用绑定的目录，服务重启和默认目录调整后继续使用原目录', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-workspaces-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const project = join(temp, 'project')
  await mkdir(project)
  await writeFile(join(project, 'README.md'), '项目资料')
  const alias = join(temp, 'alias')
  await symlink(project, alias, 'dir')
  const config = { ...base, database: join(temp, 'sessions.sqlite') }
  const runtime = await createRuntime(config)
  const chat = runtime.createSession()
  const defaultId = runtime.workspaces!.defaultId
  let custom: string
  let projectId: string
  try {
    const workspace = await runtime.workspaces!.add(project)
    projectId = workspace.id
    assert.deepEqual(await runtime.workspaces!.add(alias), workspace)
    await assert.rejects(runtime.workspaces!.add(join(project, 'README.md')), /无法打开此目录/)
    assert.throws(() => runtime.createSession(crypto.randomUUID()), /找不到所选工作区/)
    custom = runtime.createSession(workspace.id)
    await Promise.all([runtime.start(chat, '启动方式').done, runtime.start(custom, '启动方式').done])
    assert.match(runtime.sessions.get(chat)!.runs[0].events.at(-1)!.text, /node index\.mjs/)
    assert.equal(runtime.sessions.get(custom)!.runs[0].events.at(-1)!.text, '项目资料')
    assert.equal(runtime.sessions.get(chat)?.workspaceId, defaultId)
    const summary = runtime.sessions.list().find(({ id }) => id === custom)
    assert.equal(summary?.workspaceId, projectId)
    assert.equal(typeof summary?.updatedAt, 'number')
  } finally {
    await runtime.close()
  }

  const reopened = await createRuntime({ ...config, directory: project })
  try {
    assert.equal(reopened.workspaces!.defaultId, projectId)
    assert.equal(reopened.sessions.get(reopened.createSession())?.workspaceId, projectId)
    assert.equal(reopened.sessions.get(custom)?.workspaceId, projectId)
    assert.equal(reopened.sessions.get(chat)?.workspaceId, defaultId)
    await reopened.start(chat, '启动方式').done
    assert.match(reopened.sessions.get(chat)!.runs.at(-1)!.events.at(-1)!.text, /node index\.mjs/)
  } finally {
    await reopened.close()
  }
})

test('工作区工具查找文件、分段读取大文件，并保留原有的读取结果与访问边界', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-read-tools-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const root = await realpath(temp)
  for (const folder of ['src/nested', '.private', 'node_modules'])
    await mkdir(join(root, folder), { recursive: true })
  await writeFile(join(root, 'readme.md'), '原文\r\n第二行\r\n')
  await writeFile(join(root, 'src/nested/more.md'), '可见的搜索内容\n')
  await writeFile(join(root, '.private/hidden.md'), '隐藏')
  await writeFile(join(root, 'node_modules/dependency.md'), '依赖')
  await symlink(join(root, 'src'), join(root, 'linked'), 'dir')
  await writeFile(join(root, 'large.txt'), '内容\r\n'.repeat(4500) + '结尾\r\n')
  const tools = createWorkspaceTools(root)
  const execute = (name: string, args: Record<string, unknown>, signal?: AbortSignal) =>
    tools.execute({ id: 'fixture', name, args: JSON.stringify(args) }, signal)
  assert.deepEqual((await execute('find_files', { path: '.', pattern: '*.md' })).split('\n').sort(), [
    'readme.md',
    'src/nested/more.md',
  ])
  assert.equal(await execute('find_files', { path: '.', pattern: 'src/**/*.md' }), 'src/nested/more.md')
  assert.equal(await execute('find_files', { path: 'src', pattern: 'nested/mor?.md' }), 'src/nested/more.md')
  await assert.rejects(execute('find_files', { path: '.', pattern: '../*.md' }), /路径模式/)
  await assert.rejects(execute('find_files', { path: '..', pattern: '*.md' }), /访问的工作区/)
  await assert.rejects(execute('find_files', { path: '.', pattern: '*.md' }, AbortSignal.abort()))
  assert.match(await execute('search_text', { path: '.', query: '搜索内容' }), /more\.md:1 可见的搜索内容/)
  assert.equal(await execute('read_file', { path: 'readme.md' }), '原文\r\n第二行\r\n')
  await assert.rejects(execute('read_file', { path: 'large.txt' }), /32 KiB/)
  assert.equal(
    await execute('read_file', { path: 'large.txt', start_line: 4500, line_count: 2 }),
    '4500: 内容\n4501: 结尾',
  )
  assert.match(
    await execute('read_file', { path: 'large.txt', start_line: 5, line_count: 2 }),
    /^5: 内容\n6: 内容\n.*第 7 行/,
  )
  await assert.rejects(execute('read_file', { path: 'large.txt', start_line: 0 }), /起始行/)
})

test('Work 原子创建工作区文档，保留同名文件并拒绝越界写入', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-work-files-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const workspace = join(temp, 'workspace')
  await mkdir(workspace)
  await symlink(temp, join(workspace, 'elsewhere'), 'dir')
  const args = (path: string, content = '内容') => JSON.stringify({ path, content })
  const writes = await Promise.allSettled([
    writeDocument(workspace, args('guide.md', '甲')),
    writeDocument(workspace, args('guide.md', '乙')),
  ])
  assert.equal(writes.filter((result) => result.status === 'fulfilled').length, 1)
  const saved = await readFile(join(workspace, 'guide.md'), 'utf8')
  assert.ok(saved === '甲' || saved === '乙')
  await assert.rejects(writeDocument(workspace, args('guide.md', '丙')), /同名文件已存在/)
  await assert.rejects(writeDocument(workspace, args('../outside.md')), /相对路径/)
  await assert.rejects(writeDocument(workspace, args('elsewhere/outside.md')), /真实目录/)
  await assert.rejects(writeDocument(workspace, args('stopped.txt'), AbortSignal.abort()))
  assert.equal(await readFile(join(workspace, 'guide.md'), 'utf8'), saved)
  assert.deepEqual((await readdir(workspace)).sort(), ['elsewhere', 'guide.md'])
})

test('Work 安全编辑唯一原文，保留编码和权限并拒绝冲突写入', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-edit-tools-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const workspace = join(temp, 'workspace')
  const document = join(workspace, 'guide.md')
  const outside = join(temp, 'outside.txt')
  const original = '\uFEFF第一行\r\n可更新\r\n重复\r\n重复\r\n'
  await mkdir(workspace)
  await writeFile(document, original, { mode: 0o640 })
  await writeFile(outside, '可更新')
  await writeFile(join(workspace, 'binary.txt'), Buffer.from([0xff, 0xfe, 0]))
  await symlink(outside, join(workspace, 'linked.md'))
  const mode = (await stat(document)).mode
  const edit = (path: string, before: string, after: string, signal?: AbortSignal) =>
    editTextFile(workspace, JSON.stringify({ path, old_text: before, new_text: after }), signal)

  await assert.rejects(edit('../outside.txt', '可更新', '新'), /相对路径/)
  await assert.rejects(edit('linked.md', '可更新', '新'), /普通文件/)
  await assert.rejects(edit('binary.txt', '可更新', '新'), /UTF-8/)
  await assert.rejects(edit('guide.md', '重复', '新'), /原文出现多次/)
  await assert.rejects(edit('guide.md', '不存在', '新'), /找不到要替换的原文/)
  await assert.rejects(edit('guide.md', '可更新', '新', AbortSignal.abort()))
  assert.equal(await readFile(document, 'utf8'), original)

  const attempts = await Promise.allSettled([
    edit('guide.md', '可更新', '甲'),
    edit('guide.md', '可更新', '乙'),
  ])
  assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 1)
  assert.match(await readFile(document, 'utf8'), /^\uFEFF第一行\r\n[甲乙]\r\n重复\r\n重复\r\n$/)
  assert.equal(await edit('guide.md', '第一行', ''), 'guide.md')
  assert.equal((await stat(document)).mode, mode)
  assert.equal(await readFile(outside, 'utf8'), '可更新')
  assert.deepEqual((await readdir(workspace)).sort(), ['binary.txt', 'guide.md', 'linked.md'])
})

test('工作区工具按 UTF-8 内容新建、查找、读取和编辑 SVG 及其他文本', async (context) => {
  const workspace = await mkdtemp(join(tmpdir(), 'lohu-text-file-types-'))
  context.onTestFinished(() => rm(workspace, { recursive: true, force: true }))
  const tools = createWorkspaceTools(await realpath(workspace))
  const execute = (name: string, args: Record<string, unknown>) =>
    tools.execute({ id: 'fixture', name, args: JSON.stringify(args) })
  const create = (path: string, content: string) =>
    writeDocument(workspace, JSON.stringify({ path, content }))
  const edit = (path: string, old_text: string, new_text: string) =>
    editTextFile(workspace, JSON.stringify({ path, old_text, new_text }))
  const fixtures = [
    ['mark.svg', '<svg xmlns="http://www.w3.org/2000/svg"><title>树🌱</title></svg>', '树🌱', '森林'],
    ['index.html', '<main>旧标题</main>', '旧标题', '新标题'],
    ['server.ts', 'export const port = 4391\n', '4391', '4392'],
    ['settings.yaml', 'port: 4391\n', '4391', '4392'],
    ['Makefile', 'run:\n\tnode app.js\n', 'app.js', 'server.js'],
  ] as const
  for (const [filename, original, before, after] of fixtures) {
    assert.equal(await create(filename, original), filename)
    assert.equal(await execute('read_file', { path: filename }), original)
    assert.equal(await edit(filename, before, after), filename)
    assert.equal(await execute('read_file', { path: filename }), original.replace(before, after))
  }
  assert.equal(await execute('find_files', { path: '.', pattern: '*.svg' }), 'mark.svg')
  await assert.rejects(create('mark.svg', '<svg/>'), /同名文件已存在/)

  const largeSvg =
    '<svg xmlns="http://www.w3.org/2000/svg">\n' + ' '.repeat(40_000) + '<title>后部标签</title>\n</svg>'
  await create('large.svg', largeSvg)
  await assert.rejects(execute('read_file', { path: 'large.svg' }), /32 KiB/)
  assert.match(await execute('read_file', { path: 'large.svg', start_line: 3 }), /^3: <\/svg>$/)
  assert.match(
    await execute('search_text', { path: '.', query: '后部标签' }),
    /large\.svg:2 .*<title>后部标签<\/title>/,
  )

  await writeFile(join(workspace, 'binary.data'), 'text\u0001payload')
  await assert.rejects(edit('binary.data', 'text', 'content'), /非文本控制字符/)
  await assert.rejects(execute('read_file', { path: 'binary.data' }), /非文本控制字符/)
  assert.equal(await execute('search_text', { path: '.', query: 'payload' }), '未找到匹配文本。')
  await assert.rejects(edit('server.ts', '4392', '4393\u0000'), /非文本控制字符/)
  await assert.rejects(create('invalid.svg', '<svg>\u0000</svg>'), /非文本控制字符/)
  await assert.rejects(create('invalid.ts', '\ud800'), /UTF-8/)
  assert.equal(await execute('find_files', { path: '.', pattern: 'invalid.*' }), '未找到匹配文件。')
})
async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
}
function close(server: Server) {
  server.closeAllConnections()
  return new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
}

test('开发服务将会话链接转到 Vite 并在原端口提供 API', async (context) => {
  const runtime = await createRuntime(base)
  const devWebOrigin = new URL('http://127.0.0.1:4391')
  const server = webServer(runtime, directory, undefined, undefined, { devWebOrigin })
  const url = await listen(server)
  context.onTestFinished(async () => {
    await close(server)
    await runtime.close()
  })

  const route = '/?mode=work&session=a%2Bb'
  const page = await fetch(url + route, { redirect: 'manual' })
  assert.equal(page.status, 302)
  assert.equal(page.headers.get('location'), devWebOrigin.origin + route)
  assert.equal(page.headers.get('cache-control'), 'no-store')
  const config = await fetch(url + '/api/config', { redirect: 'manual' })
  assert.equal(config.status, 200)
  assert.equal((await config.json()).profile, 'scripted')
})

test('固定循环的工具证据在重启后仍然存在', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const config = { ...base, database: join(temp, 'sessions.sqlite') }
  const runtime = await createRuntime(config)
  const id = runtime.sessions.create()
  await runtime.start(id, '这个项目怎么启动？').done
  const session = runtime.sessions.get(id)!
  assert.equal(session.runs[0].status, 'answer')
  assert.deepEqual(
    session.runs[0].events.flatMap((e) => (e.kind === 'request' ? e.calls.map((c) => c.name) : [])),
    ['list_files', 'read_file'],
  )
  await runtime.close()
  const reopened = await createRuntime(config)
  try {
    assert.deepEqual(reopened.sessions.get(id), session)
  } finally {
    await reopened.close()
  }
})

test('网页选择每轮的 OpenAI 模型，当前工具批次使用同一模型和密钥', { timeout: 8000 }, async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-model-'))
  const settingsPath = join(temp, '.model-settings.json')
  const gate = new EventEmitter()
  const firstRequest = once(gate, 'request')
  const resumeRun = once(gate, 'resume')
  const checks: { path?: string; auth?: string }[] = []
  const captured: {
    model: string
    auth?: string
    reasoning_effort?: string
    messages: { role: string; content: string; tool_call_id?: string }[]
  }[] = []
  const endpoint = createServer(async (req, res) => {
    if (req.method === 'GET') {
      checks.push({ path: req.url, auth: req.headers.authorization })
      if (req.headers.authorization === 'Bearer fixture-invalid-key') {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Rejected fixture-invalid-key' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          object: 'list',
          data: ['fixture', 'fixture-new', 'text-embedding-3-small'].map((id) => ({
            id,
            object: 'model',
            owned_by: 'test',
            created: 0,
          })),
        }),
      )
      return
    }
    const buffers = []
    for await (const chunk of req) buffers.push(chunk)
    const body = JSON.parse(Buffer.concat(buffers).toString())
    captured.push({ ...body, auth: req.headers.authorization })
    const request = captured.length === 1
    if (request) {
      gate.emit('request')
      await resumeRun
    }
    const message = request
      ? {
          role: 'assistant',
          content: '我先查看说明。',
          tool_calls: [
            {
              type: 'function',
              id: 'call-read',
              function: { name: 'read_file', arguments: '{"path":"README.md"}' },
            },
          ],
        }
      : { role: 'assistant', content: '依照 README 运行 node index.mjs。' }
    const reason = request ? 'tool_calls' : captured.length === 3 ? 'length' : 'stop'
    assert.equal(body.stream, true)
    assert.deepEqual(body.stream_options, { include_usage: true })
    const metadata = { object: 'chat.completion.chunk', id: 'fixture', created: 0, model: body.model }
    const [call] = message.tool_calls ?? []
    const delta = { role: message.role, content: message.content, tool_calls: undefined }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(sseFrame({ ...metadata, choices: [{ index: 0, delta, finish_reason: null }] }))
    if (call) {
      const { name, arguments: args } = call.function
      for (const toolCall of [
        { index: 0, ...call, function: { name, arguments: args.slice(0, 9) } },
        { index: 0, function: { arguments: args.slice(9) } },
      ]) {
        res.write(
          sseFrame({
            ...metadata,
            choices: [{ index: 0, delta: { tool_calls: [toolCall] }, finish_reason: null }],
          }),
        )
      }
    }
    res.write(sseFrame({ ...metadata, choices: [{ index: 0, delta: {}, finish_reason: reason }] }))
    res.write(
      sseFrame({
        ...metadata,
        choices: [],
        usage: {
          prompt_tokens: 20,
          completion_tokens: 5,
          total_tokens: 25,
          prompt_tokens_details: { cached_tokens: 3 },
        },
      }),
    )
    res.end('data: [DONE]\n\n')
  })
  const apiBase = await listen(endpoint)
  const transport = {
    fetch(input: RequestInfo | URL, init?: RequestInit) {
      const source = new URL(input instanceof Request ? input.url : input)
      assert.equal(source.origin, 'https://api.openai.com')
      return fetch(new URL(source.pathname, apiBase), init)
    },
  }
  const settings = await openModelSettings(settingsPath, [openAIProvider(transport)])
  const runtime = await createRuntime({
    ...base,
    plugins: { modelProvider: settings.modelProvider },
  })
  const server = webServer(runtime, directory, settings)
  const url = await listen(server)
  context.onTestFinished(async () => {
    gate.emit('resume')
    await close(server)
    await runtime.close()
    await close(endpoint)
    await rm(temp, { recursive: true, force: true })
  })
  const post = (path: string, data: unknown, origin = url) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(data),
    })
  const route = '/api/model-settings'
  const initial = { apiKey: 'fixture-original-key' }
  const modelRoute = url + '/api/models'
  assert.deepEqual(await (await fetch(modelRoute)).json(), { configured: false, models: [] })
  assert.equal((await post(route, initial, 'https://example.invalid')).status, 403)
  assert.equal((await post(route, {})).status, 400)
  const failed = await post(route + '/test', { ...initial, apiKey: 'fixture-invalid-key' })
  assert.equal(failed.status, 400)
  assert.deepEqual(await failed.json(), {
    code: 'OPENAI_KEY_REJECTED',
    error: 'OpenAI 拒绝了 API Key，请检查密钥。',
  })
  const failedInEnglish = await fetch(url + route + '/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept-language': 'en-US' },
    body: JSON.stringify({ apiKey: 'fixture-invalid-key' }),
  })
  assert.deepEqual(await failedInEnglish.json(), {
    code: 'OPENAI_KEY_REJECTED',
    error: 'OpenAI rejected the API key. Check your key and try again.',
  })
  assert.equal((await post(route + '/test', initial)).status, 200)
  assert.deepEqual(checks.at(-1), { path: '/v1/models', auth: 'Bearer fixture-original-key' })
  assert.equal(runtime.profile, 'scripted')
  const applied = await post(route, initial)
  assert.equal(applied.status, 200)
  const configured = (await applied.json()) as RuntimeInfo
  assert.equal(configured.profile, 'scripted')
  assert.deepEqual(configured.modelSettings, { provider: 'openai', hasApiKey: true })
  assert.equal((await stat(settingsPath)).mode & 0o777, 0o600)
  assert.deepEqual(await (await fetch(url + route)).json(), {
    provider: 'openai',
    hasApiKey: true,
  })
  assert.deepEqual(await (await fetch(modelRoute)).json(), {
    configured: true,
    models: ['fixture', 'fixture-new'],
  })

  const session = await (await post('/api/sessions', {})).json()
  const path = '/api/sessions/' + session.id
  assert.equal((await post(path + '/runs', { prompt: '这个项目怎么启动？', model: 'fixture' })).status, 202)
  await firstRequest
  assert.equal((await post(route, { apiKey: 'fixture-rotated-key' })).status, 200)
  gate.emit('resume')
  await new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + 3000
    const timer = setInterval(() => {
      if (runtime.sessions.get(session.id)?.runs[0].status !== 'running') {
        clearInterval(timer)
        resolve()
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error('模型循环超时'))
      }
    }, 10)
  })
  const result = await (await fetch(url + path)).json()
  assert.equal(result.runs[0].status, 'answer')
  assert.equal(result.runs[0].profile, 'model')
  assert.deepEqual(
    result.runs[0].events.filter(({ kind }: AgentEvent) => kind === 'model-output'),
    [
      { kind: 'model-output', channel: 'answer', text: '我先查看说明。' },
      { kind: 'model-output', channel: 'answer', text: '依照 README 运行 node index.mjs。' },
    ],
  )
  assert.deepEqual(
    result.runs[0].events.filter(({ kind }: AgentEvent) => kind === 'usage'),
    [1, 2].map((request) => ({
      kind: 'usage',
      text: '',
      phase: 'run',
      request,
      model: 'fixture',
      usage: { input: 20, output: 5, total: 25, cachedInput: 3 },
    })),
  )
  assert.ok(
    result.runs[0].events.some(
      (event: AgentEvent) => event.kind === 'step' && event.text.endsWith(' · fixture'),
    ),
  )
  assert.equal(captured[1].messages.at(-1)?.tool_call_id, 'call-read')
  assert.match(captured[1].messages.at(-1)!.content, /node index.mjs/)
  await runtime.start(session.id, '再确认一下', 'fixture-new', { reasoningEffort: 'low' }).done
  assert.equal(runtime.sessions.get(session.id)!.runs[1].status, 'error')
  assert.ok(runtime.sessions.get(session.id)!.runs[1].events.some(({ kind }) => kind === 'usage'))
  assert.ok(captured[2].messages.some((m) => m.role === 'tool' && m.tool_call_id === 'call-read'))
  assert.deepEqual(
    captured.map(({ reasoning_effort }) => reasoning_effort),
    [undefined, undefined, 'low'],
  )
  assert.deepEqual(
    captured.map(({ model, auth }) => [model, auth]),
    [
      ['fixture', 'Bearer fixture-original-key'],
      ['fixture', 'Bearer fixture-original-key'],
      ['fixture-new', 'Bearer fixture-rotated-key'],
    ],
  )
  await runtime.start(session.id, '列出工作区目录', null).done
  assert.equal(runtime.sessions.get(session.id)?.runs[2].profile, 'scripted')
  assert.equal(captured.length, 3)
  const reopened = await openModelSettings(settingsPath)
  assert.deepEqual(reopened.public(), {
    provider: 'openai',
    hasApiKey: true,
  })
  assert.equal(runtime.profile, 'scripted')
})

test('Work 的 OpenAI 请求遇到临时限流可以重试，不会再次执行已完成的工具', async (context) => {
  const outputs: string[][] = []
  const runtime = await createRuntime({
    ...base,
    plugins: {
      modelProvider: fixtureOpenAI(() => ({ apiKey: 'fixture-key' }), {
        async fetch(input, init) {
          const { input: messages } = (await new Request(input, init).json()) as {
            input: { type?: string; call_id?: string }[]
          }
          outputs.push(
            messages.flatMap(({ type, call_id }) => (type === 'function_call_output' ? [call_id!] : [])),
          )
          if (outputs.length === 1)
            return responsesResult({
              status: 'completed',
              output: [
                {
                  type: 'function_call',
                  call_id: 'read-once',
                  name: 'read_file',
                  arguments: '{"path":"README.md"}',
                },
              ],
            })
          if (outputs.length === 2)
            return Response.json(
              { error: { message: 'Temporary rate limit' } },
              {
                status: 429,
                headers: { 'retry-after': '0' },
              },
            )
          return responsesResult({
            status: 'completed',
            output: [{ type: 'message', content: [{ type: 'output_text', text: '读取完成。' }] }],
          })
        },
      }),
    },
  })
  context.onTestFinished(() => runtime.close())
  const taskId = crypto.randomUUID()
  await runtime.createWork({ taskId, prompt: '读 README', model: 'gpt-6.2' }).done
  const run = runtime.sessions.get(taskId)?.runs[0]
  assert.deepEqual(outputs, [[], ['read-once'], ['read-once']])
  assert.equal(run?.status, 'answer')
  assert.equal(run.events.filter(({ kind }) => kind === 'result').length, 1)
})

test('推理摘要未获授权时保留原推理档位并继续流式回答', async (context) => {
  const requests: unknown[] = []
  const runtime = await createRuntime({
    ...base,
    plugins: {
      modelProvider: fixtureOpenAI(() => ({ apiKey: 'fixture-key' }), {
        async fetch(input, init) {
          const { reasoning, stream } = await new Request(input, init).json()
          requests.push({ reasoning, stream })
          if (reasoning?.summary) {
            return Response.json(
              {
                error: { param: 'reasoning.summary', message: 'Reasoning summaries require verification.' },
              },
              { status: 403 },
            )
          }
          return responsesResult({
            status: 'completed',
            output: [{ type: 'message', content: [{ type: 'output_text', text: '回复完成。' }] }],
          })
        },
      }),
    },
  })
  context.onTestFinished(() => runtime.close())
  const session = runtime.sessions.create()
  await runtime.start(session, '给我一份总结', 'gpt-6.2-astra', { reasoningEffort: 'high' }).done
  assert.deepEqual(requests, [
    { stream: true, reasoning: { effort: 'high', summary: 'auto' } },
    { stream: true, reasoning: { effort: 'high' } },
  ])
  assert.deepEqual(runtime.sessions.get(session)?.runs[0]?.events.at(-1), {
    kind: 'answer',
    text: '回复完成。',
  })
})

test('GPT-6.2 通过 Responses 保持本轮强度、工具结果及加密推理上下文', { timeout: 8000 }, async (context) => {
  const reasoning = {
    type: 'reasoning',
    id: 'rs-fixture',
    encrypted_content: 'encrypted-fixture',
    summary: [],
  }
  const message = (phase: 'commentary' | 'final_answer', text: string) => ({
    type: 'message',
    id: 'msg-' + phase,
    role: 'assistant',
    status: 'completed',
    phase,
    content: [{ type: 'output_text', text, annotations: [] }],
  })
  const call = {
    type: 'function_call',
    id: 'fc-fixture',
    call_id: 'call-read',
    name: 'read_file',
    arguments: '{"path":"README.md"}',
    status: 'completed',
  }
  const requests: {
    model: string
    store: boolean
    reasoning?: { effort?: string; summary?: string }
    stream?: boolean
    input: { type?: string; call_id?: string; role?: string; phase?: string; output?: string }[]
    tools: { type: string; name: string; strict: boolean }[]
  }[] = []
  const runtime = await createRuntime({
    ...base,
    plugins: {
      modelProvider: fixtureOpenAI(() => ({ apiKey: 'fixture-key' }), {
        async fetch(input, init) {
          const request = new Request(input, init)
          assert.equal(request.url, 'https://api.openai.com/v1/responses')
          requests.push(await request.json())
          if (requests.length === 1)
            return responsesResult({
              status: 'completed',
              output: [reasoning, message('commentary', '读取说明'), call],
              usage: {
                input_tokens: 30,
                output_tokens: 6,
                total_tokens: 36,
                input_tokens_details: { cached_tokens: 4 },
                output_tokens_details: { reasoning_tokens: 2 },
              },
            })
          if (requests.length === 2)
            return responsesResult({
              status: 'completed',
              output: [message('commentary', '正在整理'), message('final_answer', '运行 node index.mjs。')],
            })
          return responsesResult({
            status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
            output: [message('final_answer', '尚未完成')],
          })
        },
      }),
    },
  })
  const server = webServer(runtime, directory)
  const url = await listen(server)
  context.onTestFinished(async () => {
    await close(server)
    await runtime.close()
  })
  const session = runtime.sessions.create()
  const preview = async (overrides: Partial<ContextPreviewRequest> = {}) => {
    const response = await fetch(url + '/api/context', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'chat', model: 'gpt-6.2-astra', prompt: '', ...overrides }),
    })
    assert.equal(response.status, 200)
    return (await response.json()) as ContextAnalysis
  }
  const empty = await preview({ sessionId: session })
  assert.equal(empty.contextWindow, 1_050_000)
  assert.ok(empty.tokens.instructions > 0 && empty.tokens.toolDefinitions > 0)
  assert.deepEqual([empty.tokens.history, empty.tokens.toolHistory, empty.tokens.draft], [0, 0, 0])
  const directWork = await preview({ mode: 'work' })
  assert.ok(directWork.tokens.instructions > empty.tokens.instructions)
  assert.ok(directWork.tokens.toolDefinitions > empty.tokens.toolDefinitions)
  assert.equal((await preview({ model: 'fixture-unknown' })).contextWindow, null)
  assert.ok((await preview({ prompt: '估算这段草稿 <|endoftext|>' })).tokens.draft > 0)
  const submit = (data: unknown) =>
    fetch(url + '/api/sessions/' + session + '/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  assert.equal(
    (await submit({ prompt: '启动方式', model: 'gpt-6.2-astra', reasoningEffort: 'ultra' })).status,
    400,
  )
  assert.equal((await submit({ prompt: '启动方式', model: null, reasoningEffort: 'high' })).status, 400)
  assert.equal(requests.length, 0)

  const started = await submit({ prompt: '启动方式', model: 'gpt-6.2-astra', reasoningEffort: 'max' })
  assert.equal(started.status, 202)
  const { id } = (await started.json()) as { id: string }
  const run = await new Promise<Run>((resolve) => {
    function check() {
      const latest = runtime.sessions.get(session)?.runs.find((item) => item.id === id)
      if (latest && latest.status !== 'running') {
        unsubscribe()
        resolve(latest)
      }
    }
    const unsubscribe = runtime.sessions.subscribe(session, check)
    check()
  })
  assert.equal(run.status, 'answer')
  assert.deepEqual(
    run.events.find(({ kind }) => kind === 'usage'),
    {
      kind: 'usage',
      text: '',
      request: 1,
      phase: 'run',
      model: 'gpt-6.2-astra',
      usage: { input: 30, output: 6, total: 36, cachedInput: 4, reasoningOutput: 2 },
    },
  )
  assert.deepEqual(run.events.at(-1), { kind: 'answer', text: '运行 node index.mjs。' })
  assert.match(run.events[0].text, /gpt-6\.2-astra · 推理 max/)
  assert.equal(requests.length, 2)
  for (const request of requests) {
    assert.equal(request.model, 'gpt-6.2-astra')
    assert.equal(request.store, false)
    assert.equal(request.stream, true)
    assert.deepEqual(request.reasoning, { effort: 'max', summary: 'auto' })
    assert.ok(
      request.tools.some((tool) => tool.name === 'read_file' && tool.type === 'function' && !tool.strict),
    )
  }
  const continuation = requests[1].input
  assert.deepEqual(
    continuation.find((item) => item.type === 'reasoning'),
    reasoning,
  )
  assert.ok(continuation.some((item) => item.role === 'assistant' && item.phase === 'commentary'))
  assert.deepEqual(
    continuation.filter((item) => item.type === 'function_call'),
    [call],
  )
  assert.equal(continuation.at(-1)?.call_id, call.call_id)
  assert.match(continuation.at(-1)!.output!, /node index.mjs/)

  await runtime.start(session, '再确认一次', 'gpt-6.2-sol').done
  assert.deepEqual(requests[2].reasoning, { summary: 'auto' })
  assert.ok(requests[2].input.some((item) => item.phase === 'final_answer'))
  assert.ok(
    requests[2].input.some((item) => item.type === 'function_call_output' && item.call_id === call.call_id),
  )
  assert.equal(runtime.sessions.get(session)?.runs[1].status, 'error')
  assert.match(runtime.sessions.get(session)!.runs[1].events.at(-1)!.text, /max_output_tokens/)
  const following = await preview({ sessionId: session })
  assert.ok(following.tokens.history > 0)
  assert.ok(following.tokens.toolHistory > 0)
  assert.equal(requests.length, 3)

  await runtime.start(session, '用另一个模型重试', 'gpt-5.6-luna', { reasoningEffort: 'none' }).done
  assert.equal(requests[3].model, 'gpt-5.6-luna')
  assert.deepEqual(requests[3].reasoning, { effort: 'none' })
  assert.deepEqual(await preview({ sessionId: session }), following)
})

test('上下文预览与请求共用预算，保留最近的完整轮次和在途工具配对', async (context) => {
  const inputs: Message[][] = []
  const summaries: Message[][] = []
  const toolText = 'FIRST\n' + '中间结果'.repeat(4_000) + '\nLAST'
  const call = { id: 'result-1', name: 'large_result', args: '{}' }
  const runtime = await createRuntime({
    ...base,
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply(ctx) {
          const provider: ModelProvider = {
            current: () => ({
              service: {
                analyzeContext({ history, prompt, tools }) {
                  const tokens = {
                    instructions: 30,
                    toolDefinitions: tools.length,
                    draft: prompt.length,
                    history: 0,
                    toolHistory: 0,
                  }
                  for (const message of history) {
                    const group =
                      message.role === 'request' || message.role === 'tool' ? 'toolHistory' : 'history'
                    tokens[group] += message.text.length
                  }
                  return { contextWindow: 10_000, tokens }
                },
                async decide(messages, tools) {
                  if (!tools.length) {
                    summaries.push(messages)
                    return { kind: 'answer', text: '已核对早期约定' }
                  }
                  inputs.push(messages)
                  if (inputs.length === 1) return { kind: 'tools', calls: [call], text: '' }
                  return { kind: 'answer', text: '完成' }
                },
              },
            }),
          }
          ctx.provide('modelProvider', provider)
        },
      },
      toolProvider: {
        provide: ['toolProvider'],
        apply(ctx) {
          const provider: ToolProvider = {
            forScope: () => [
              {
                readOnly: true,
                catalog: [{ name: call.name, description: 'Large test result', parameters: {} }],
                execute: async () => toolText,
              },
            ],
          }
          ctx.provide('toolProvider', provider)
        },
      },
    },
  })
  context.onTestFinished(() => runtime.close())
  const sessionId = runtime.sessions.create()
  const prompt = '当前要求'
  const recent = '历史要求 7 ' + '最近'.repeat(700)
  const earliest = '历史要求 1 ' + '原文'.repeat(700)
  for (let index = 1; index <= 7; index++) {
    const previous = index === 7 ? recent : index === 1 ? earliest : `历史要求 ${index} ` + '补充'.repeat(700)
    const id = runtime.sessions.begin(sessionId, 'model', previous)
    runtime.sessions.append(id, { kind: 'answer', text: '回答 ' + '记录'.repeat(300) })
  }
  const preview = await runtime.analyzeContext({ mode: 'chat', sessionId, prompt, model: 'fixture' })
  assert.equal(preview?.budget?.inputLimit, 8_000)
  assert.ok(preview?.budget?.summary?.length)
  assert.ok(preview.budget.omittedTurns > 0)
  assert.equal(summaries.length, 0)

  await runtime.start(sessionId, prompt, 'fixture').done
  const stored = runtime.sessions.get(sessionId)!.runs
  const run = stored.at(-1)!
  assert.equal(stored[0].prompt, earliest)
  assert.equal(run.status, 'answer')
  assert.equal(inputs.length, 2)
  assert.deepEqual(inputs[0].at(-1), { role: 'user', text: prompt })
  assert.ok(inputs[0].some(({ text }) => text === recent))
  assert.ok(!inputs[0].some(({ text }) => text === earliest))
  assert.equal(summaries.length, 1)
  assert.ok(inputs[0].some(({ text }) => text === '已核对早期约定'))
  const replay = await runtime.analyzeContext({ mode: 'chat', sessionId, prompt, model: 'fixture' })
  assert.equal(replay?.budget?.inputLimit, preview.budget.inputLimit)
  assert.ok(replay?.budget && replay.budget.estimatedInput <= replay.budget.inputLimit)
  assert.ok(replay.budget.omittedTurns < preview.budget.omittedTurns)
  const adjusted = run.events.filter((event) => event.kind === 'context')
  assert.equal(adjusted.at(-1)?.budget.clippedToolResults, 1)
  assert.equal(adjusted.at(-1)?.budget.inputLimit, preview.budget.inputLimit)
  assert.deepEqual(inputs[1].at(-2), { role: 'request', calls: [call], text: '' })
  const result = inputs[1].at(-1)
  assert.ok(result?.role === 'tool' && result.id === call.id)
  assert.match(result.text, /^FIRST[\s\S]+Tool output clipped by Lohu[\s\S]+LAST$/)
  assert.ok(result.text.length <= 4_000)
  const archived = run.events.find((e) => e.kind === 'result')
  const original = archived?.kind === 'result' ? archived.output : undefined
  assert.ok(original)
  assert.equal(runtime.sessions.outputs?.text(original, 0, original.length), toolText)
  assert.ok(result.text.includes(original.id))

  await runtime.start(sessionId, 'x'.repeat(9_000), 'fixture').done
  assert.equal(summaries.length, 1)
  assert.equal(inputs.length, 2)
  assert.equal(
    runtime.sessions.get(sessionId)?.runs.at(-1)?.events.at(-1)?.notice?.code,
    'MODEL_CONTEXT_BUDGET',
  )
})

test('旧版设置的密钥可以迁移，启用过的模型保留为默认项', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-model-legacy-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const path = join(temp, '.model-settings.json')
  for (const enabled of [false, true]) {
    await writeFile(path, JSON.stringify({ model: enabled ? 'fixture' : '', enabled, apiKey: 'fixture-key' }))
    const store = await openModelSettings(path)
    assert.equal(store.public().hasApiKey, true)
    assert.equal(store.active('openai')?.defaultModel, enabled ? 'fixture' : undefined)
  }
})

test('同一会话不能同时执行两次，取消后可以再用', async () => {
  const runtime = await createRuntime(base)
  try {
    const id = runtime.sessions.create()
    const first = runtime.start(id, '怎么启动')
    assert.throws(() => runtime.start(id, '再试一次'), SessionBusy)
    assert.ok(runtime.cancel(first.id))
    await first.done
    assert.equal(runtime.sessions.get(id)?.runs[0].status, 'cancelled')
    await runtime.start(id, '读取不存在的文件').done
    const last = runtime.sessions.get(id)!.runs.at(-1)!
    assert.equal(last.status, 'error')
    assert.ok(last.events.some((e: AgentEvent) => e.kind === 'result' && e.failed))
  } finally {
    await runtime.close()
  }
})

test('模型配置缺失时报告原因', async () => {
  await assert.rejects(createRuntime({ ...base, profile: 'model' }), /模型插件/)
})

test('自定义循环和工具可通过 Cordis 装配到同一会话服务', async () => {
  const runtime = await createRuntime({
    ...base,
    plugins: {
      tools: {
        name: 'clock-tools',
        provide: ['tools'],
        apply(ctx) {
          ctx.provide('tools', {
            readOnly: true,
            catalog: [{ name: 'clock', description: '示例时钟', parameters: {} }],
            async execute() {
              return '12:00'
            },
          })
        },
      },
      loop: {
        name: 'clock-loop',
        provide: ['loop'],
        inject: ['tools'],
        apply(ctx) {
          const tools = service(ctx, 'tools')
          const loop: LoopService = {
            async *run() {
              yield {
                kind: 'answer',
                text: await tools.execute({ name: 'clock', args: '{}', id: 'clock-1' }),
              }
            },
          }
          ctx.provide('loop', loop)
        },
      },
    },
  })
  try {
    const id = runtime.sessions.create()
    await runtime.start(id, '几点了').done
    assert.deepEqual(runtime.sessions.get(id)?.runs[0].events, [{ kind: 'answer', text: '12:00' }])
    assert.equal(runtime.tools[0].name, 'clock')
  } finally {
    await runtime.close()
  }
})

test('Cordis 增量工具按工作区和模式接入，并与预览和工具列表保持一致', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'lohu-tool-provider-'))
  context.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const project = await realpath(temp)
  await writeFile(join(project, 'README.md'), '绑定工作区中的内容')
  const describeTool = (name: string, description = name) => ({ name, description, parameters: {} })
  const toolProvider: ToolProvider = {
    forScope(scope) {
      if (scope.directory !== project) return []
      return [
        {
          readOnly: true,
          catalog: [describeTool('read_file', '重名工具'), describeTool('workspace_label')],
          async execute({ name }, signal) {
            assert.equal(name, 'workspace_label')
            assert.ok(signal)
            return scope.mode + ':' + scope.workspaceId
          },
        },
        {
          readOnly: true,
          catalog: [
            describeTool('workspace_label', '较晚注册的来源'),
            ...(scope.mode === 'work' ? [describeTool('work_marker')] : []),
          ],
          async execute() {
            throw new Error('本次测试应使用已匹配的工具来源')
          },
        },
      ]
    },
  }
  let previewed: string[] = []
  let executed: string[] = []
  const modelProvider: ModelProvider = {
    current: () => ({
      service: {
        analyzeContext({ tools }) {
          previewed = tools.map(({ name }) => name)
          return {
            contextWindow: null,
            tokens: { instructions: 0, history: 0, toolDefinitions: 0, toolHistory: 0, draft: 0 },
          }
        },
        async decide(messages, tools) {
          const last = messages.at(-1)
          if (last?.role === 'user') {
            executed = tools.map(({ name }) => name)
            return {
              kind: 'tools',
              text: '',
              calls: [
                { id: 'read', name: 'read_file', args: '{"path":"README.md"}' },
                { id: 'label', name: 'workspace_label', args: '{}' },
              ],
            }
          }
          return {
            kind: 'answer',
            text: messages
              .filter(({ role }) => role === 'tool')
              .map(({ text }) => text)
              .join('\n'),
          }
        },
      },
    }),
  }
  const runtime = await createRuntime({
    ...base,
    plugins: {
      toolProvider: { provide: ['toolProvider'], apply: (ctx) => ctx.provide('toolProvider', toolProvider) },
      modelProvider: {
        provide: ['modelProvider'],
        apply: (ctx) => ctx.provide('modelProvider', modelProvider),
      },
    },
  })
  const server = webServer(runtime, directory)
  const url = await listen(server)
  context.onTestFinished(async () => {
    await close(server)
    await runtime.close()
  })
  const workspace = await runtime.workspaces!.add(project)
  const chat = runtime.createSession(workspace.id)
  const expectedChat = [
    'list_files',
    'find_files',
    'read_file',
    'read_image',
    'search_text',
    'search_history',
    'read_history',
    'list_sessions',
    'workspace_label',
  ]
  assert.ok(!runtime.tools.some(({ name }) => name === 'workspace_label'))
  const response = await fetch(
    `${url}/api/tools?mode=chat&sessionId=${chat}&workspaceId=${runtime.workspaces!.defaultId}`,
  )
  assert.equal(response.status, 200)
  const list = (await response.json()) as RuntimeInfo['tools']
  assert.deepEqual(
    list.map(({ name }) => name),
    expectedChat,
  )
  assert.equal(
    list.find(({ name }) => name === 'read_file')?.description,
    runtime.tools.find(({ name }) => name === 'read_file')?.description,
  )
  assert.equal(list.find(({ name }) => name === 'workspace_label')?.description, 'workspace_label')
  assert.equal((await fetch(`${url}/api/tools?mode=work&sessionId=${chat}`)).status, 409)
  assert.equal((await fetch(`${url}/api/tools?mode=chat&workspaceId=bad`)).status, 400)

  await runtime.analyzeContext({ mode: 'chat', sessionId: chat, model: 'fixture', prompt: '' })
  assert.deepEqual(previewed, expectedChat)
  await runtime.start(chat, '查看工作区标签', 'fixture').done
  assert.deepEqual(executed, expectedChat)
  assert.equal(
    runtime.sessions.get(chat)?.runs[0].events.at(-1)?.text,
    '绑定工作区中的内容\nchat:' + workspace.id,
  )

  const taskId = crypto.randomUUID()
  const expectedWork = [
    'list_files',
    'find_files',
    'read_file',
    'read_image',
    'search_text',
    'create_document',
    'edit_file',
    'apply_patch',
    'present_file',
    'search_history',
    'read_history',
    'list_sessions',
    'ask_user',
    'submit_plan',
    'update_tasks',
    'workspace_label',
    'work_marker',
  ]
  assert.deepEqual(
    (await runtime.availableTools({ mode: 'work', workspaceId: workspace.id })).map(({ name }) => name),
    expectedWork,
  )
  await runtime.createWork({ taskId, workspaceId: workspace.id, model: 'fixture', prompt: '查看工作区标签' })
    .done
  assert.deepEqual(executed, expectedWork)
  assert.equal(
    runtime.sessions.get(taskId)?.runs[0].events.at(-1)?.text,
    '绑定工作区中的内容\nwork:' + workspace.id,
  )
})
