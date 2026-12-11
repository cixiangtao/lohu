import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import type { AgentEvent, ToolApprovalTarget } from '@lohu/protocol'
import { openComputerAccess } from '../apps/server/src/computer-access.ts'
import { createToolApprovals } from '../packages/core/src/approvals.ts'
import { createRuntime, type ModelService } from '@lohu/core'

test('旧版桌面授权只覆盖桌面，Work 完全访问覆盖每种工具并可撤销', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-work-access-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'computer-access.json')
  await writeFile(path, JSON.stringify({ access: 'full' }))
  const store = await openComputerAccess(path)
  const events: AgentEvent[] = []
  const approvals = createToolApprovals({ append: (_run, event) => events.push(event) }, store)
  expect(approvals.workAccess).toBe('desktop')

  const targets: ToolApprovalTarget[] = [
    { kind: 'computer', tool: 'computer_list_apps' },
    { kind: 'file', operation: 'edit', path: 'note.txt' },
    { kind: 'command', command: 'pwd', directory },
    { kind: 'mcp', server: 'fixture', tool: 'status' },
    { kind: 'schedule', operation: 'schedule_create', details: '{}' },
    { kind: 'proxy', url: 'https://example.com/' },
  ]
  const signal = new AbortController().signal
  const request = (target: ToolApprovalTarget) =>
    approvals.request(
      'work',
      'task',
      'run',
      {
        id: crypto.randomUUID(),
        name: target.kind,
        args: '{}',
      },
      target,
      signal,
    )
  const pending = targets.map(request)
  expect(events.map((event) => event.kind === 'approval' && event.approval.target.kind)).toEqual([
    'file',
    'command',
    'mcp',
    'schedule',
    'proxy',
  ])

  await approvals.setWorkAccess('full')
  expect(await Promise.all(pending)).toEqual(targets.map(() => true))
  const decisions = events.filter((event) => event.kind === 'approval-decision')
  expect(decisions).toHaveLength(5)
  expect(decisions.every((event) => event.allow && event.notice?.code === 'WORK_ACCESS_APPROVED')).toBe(true)
  events.length = 0
  await Promise.all(targets.map(request))
  expect(events).toEqual([])

  await approvals.setComputerAccess('full')
  expect((await openComputerAccess(path)).work.read()).toBe('full')
  await approvals.setComputerAccess('ask')
  expect((await openComputerAccess(path)).work.read()).toBe('ask')
  await approvals.setComputerAccess('full')
  expect((await openComputerAccess(path)).work.read()).toBe('desktop')
})

test('同一工作区的任务独立授权目录，撤销后立即约束待审批的写入', async ({ onTestFinished }) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lohu-work-grants-')))
  const directory = join(root, 'workspace')
  const extra = join(root, 'extra')
  await Promise.all([mkdir(directory), mkdir(extra)])
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const alias = join(root, 'delivery')
  await symlink(extra, alias, 'dir')
  const path = join(alias, 'draft.txt')
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      if (last.role === 'tool') return { kind: 'answer', text: last.text }
      const edit = last.text.endsWith('修改')
      const read = last.text.endsWith('读取')
      return {
        kind: 'tools',
        text: '',
        calls: [
          {
            id: 'file',
            name: edit ? 'edit_file' : read ? 'read_file' : 'create_document',
            args: JSON.stringify(
              edit
                ? { path, old_text: '初稿', new_text: '定稿' }
                : read
                  ? { path }
                  : { path, content: '初稿' },
            ),
          },
        ],
      }
    },
  }
  const runtime = await createRuntime({
    profile: 'model',
    directory,
    database: ':memory:',
    toolApprovals: true,
    plugins: { model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) } },
  })
  onTestFinished(() => runtime.close())
  const writer = crypto.randomUUID()
  const other = crypto.randomUUID()
  const task = runtime.createWork({
    taskId: writer,
    prompt: '创建',
    permissions: { access: 'full', writableDirectories: [extra, alias] },
  })
  await task.done
  expect(await readFile(path, 'utf8')).toBe('初稿')
  expect(runtime.sessions.get(writer)?.workPermissions?.writableDirectories).toEqual([extra])
  await runtime.start(writer, '读取').done
  const lastResult = (id: string) =>
    runtime.sessions
      .get(id)
      ?.runs.at(-1)
      ?.events.find((e) => e.kind === 'result')
  expect(lastResult(writer)).toMatchObject({ failed: false, text: '初稿' })
  await runtime.start(writer, '修改').done
  expect(await readFile(path, 'utf8')).toBe('定稿')

  const local = { access: 'full' as const, writableDirectories: [] }
  await runtime.createWork({ taskId: other, prompt: '读取', permissions: local }).done
  expect(lastResult(other)).toMatchObject({ failed: true })
  await runtime.start(other, '修改').done
  const outsideGrant = {
    failed: true,
    notice: { code: 'TOOL_FAILURE', params: { detail: { code: 'WORK_DIRECTORY_NOT_GRANTED' } } },
  }
  expect(lastResult(other)).toMatchObject(outsideGrant)
  const ask = { access: 'ask' as const, writableDirectories: [extra] }
  expect(runtime.setSessionWorkPermissions(writer, ask)).toBe(true)
  const pending = runtime.start(writer, '修改')
  await expect
    .poll(() =>
      runtime.sessions
        .get(writer)
        ?.runs.at(-1)
        ?.events.some((e) => e.kind === 'approval'),
    )
    .toBe(true)
  expect(runtime.setSessionWorkPermissions(writer, local, ask)).toBe(true)
  await pending.done
  expect(lastResult(writer)).toMatchObject(outsideGrant)
  expect(runtime.setSessionWorkPermissions(writer, ask, ask)).toBe(false)
  expect(() => runtime.setSessionWorkPermissions(writer, { ...local, writableDirectories: [path] })).toThrow()
  expect(runtime.sessions.get(writer)?.workPermissions).toEqual(local)
  expect(await readFile(path, 'utf8')).toBe('定稿')
  expect(runtime.setSessionWorkPermissions(writer, { access: 'full', writableDirectories: [extra] })).toBe(
    true,
  )
  await rename(extra, join(root, 'archived'))
  expect(runtime.setSessionWorkPermissions(writer, ask)).toBe(true)
})

test('旧任务只在升级时继承一次桌面授权，重启后仍保留原选择', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-work-migration-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const database = join(directory, 'sessions.sqlite')
  const old = new DatabaseSync(database)
  old.exec(
    "CREATE TABLE sessions(id TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'chat'); INSERT INTO sessions VALUES ('old-task','work'),('chat','chat')",
  )
  old.close()
  const file = join(directory, 'access.json')
  await writeFile(file, JSON.stringify({ access: 'full' }))
  const open = async () =>
    createRuntime({
      directory,
      database,
      profile: 'scripted',
      toolApprovals: true,
      computerAccess: await openComputerAccess(file),
    })
  const first = await open()
  try {
    expect(first.sessions.get('old-task')?.workPermissions).toEqual({
      access: 'desktop',
      writableDirectories: [],
    })
    expect(first.sessions.get('chat')?.workPermissions).toBeUndefined()
    await first.setWorkAccess('ask')
  } finally {
    await first.close()
  }
  const restored = await open()
  onTestFinished(() => restored.close())
  expect(restored.workAccess).toBe('ask')
  expect(restored.sessions.get('old-task')?.workPermissions?.access).toBe('desktop')
})
