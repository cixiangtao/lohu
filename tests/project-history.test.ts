import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime, type ModelService, type Runtime } from '@lohu/core'
import type { WorkspaceHistoryResults } from '@lohu/protocol'
import { createHistoryTools } from '../packages/core/src/plugins/history.ts'

function turn(runtime: Runtime, session: string, prompt: string, text: string) {
  const run = runtime.sessions.begin(session, 'model', prompt)
  runtime.sessions.append(run, { kind: 'answer', text })
  return run
}

test('新 Chat 重启后用正文定位同工作区决定，分页读原文，隔离其他项目和被编辑的轮次', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-history-project-'))
  const otherDir = join(root, 'other')
  await mkdir(otherDir)
  const marker = '决议编号'
  const original = '依据'.repeat(1500) + marker + ' D-497，保留青色边框。' + '补充'.repeat(1300) + '终稿'
  let first = ''
  let evidenceRun = ''
  const model: ModelService = {
    async decide(messages, tools) {
      const step = (id: string, name: string, args: Record<string, unknown>) => ({
        kind: 'tools' as const,
        text: '',
        calls: [{ id, name, args: JSON.stringify(args) }],
      })
      const last = messages.at(-1)!
      if (last.role !== 'tool') {
        expect(tools.map((t) => t.name)).toContain('list_sessions')
        expect(messages.some((m) => m.text.includes('D-497'))).toBe(false)
        return step('default', 'search_history', { query: marker })
      }
      if (last.id === 'default') {
        expect(JSON.parse(last.text)).toEqual({ hits: [] })
        return step('project', 'search_history', { query: marker, scope: 'workspace' })
      }
      if (last.id === 'project') {
        const { hits } = JSON.parse(last.text) as WorkspaceHistoryResults
        expect(hits).toHaveLength(1)
        const [{ session_id, run_id, event, offset }] = hits
        expect(hits[0]).toMatchObject({ session_id: first, run_id: evidenceRun, event: 1, title: '评审记录' })
        expect(hits[0].excerpt).toContain('D-497')
        expect(offset).toBeGreaterThan(2000)
        return step('read', 'read_history', { session_id, run_id, event, offset })
      }
      expect(last.failed).toBe(false)
      const page = JSON.parse(last.text) as { text: string; next_offset?: number }
      if (last.id === 'read') {
        expect(page.text).toContain('保留青色边框')
        expect(page.next_offset).toBeGreaterThan(4000)
        return step('last', 'read_history', {
          session_id: first,
          run_id: evidenceRun,
          event: 1,
          offset: page.next_offset,
        })
      }
      expect(page.text).toMatch(/终稿$/u)
      return { kind: 'answer', text: 'D-497，保留青色边框。' }
    },
  }
  const open = () =>
    createRuntime({
      directory: root,
      database: join(root, 'sessions.sqlite'),
      profile: 'model',
      plugins: {
        modelProvider: {
          provide: ['modelProvider'],
          apply: (ctx) =>
            ctx.provide('modelProvider', { current: () => ({ name: 'fixture', service: model }) }),
        },
      },
    })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  first = runtime.createSession()
  evidenceRun = turn(runtime, first, '评审记录', original)
  const superseded = turn(runtime, first, '废弃条款', marker + ' 已废弃')
  await runtime.editChat(first, superseded, {
    editId: crypto.randomUUID(),
    cursor: runtime.sessions.get(first)!.cursor,
    prompt: '列出文件',
    model: null,
  }).done
  const other = runtime.createSession((await runtime.workspaces!.add(otherDir)).id)
  const privateRun = turn(runtime, other, '另一工作区', marker + ' 私有答案')
  const caller = runtime.createSession()
  await runtime.close()
  runtime = await open()
  const project = runtime.projectHistory!(caller)!
  expect(() => project.read(other, privateRun, 1, 0)).toThrow()
  expect(() => project.read(first, superseded, 1, 0)).toThrow()
  expect(() => project.read(first, privateRun, 1, 0)).toThrow()
  expect(await project.search('私有答案', 0)).toMatchObject({ hits: [] })
  await runtime.start(caller, '找回评审决定并核对原文').done
  expect(runtime.sessions.get(caller)!.runs[0].events.at(-1)).toMatchObject({
    kind: 'answer',
    text: 'D-497，保留青色边框。',
  })
  for (let i = 0; i < 19; i++) turn(runtime, first, '附录 ' + i, '索引翻页 ' + i)
  const page = await project.search('索引翻页', 0)
  expect(page.next_skip).toBe(6)
  expect(page.hits[0].excerpt).toBe('索引翻页 18')
  expect((await project.search('索引翻页', 18)).hits.map((h) => h.excerpt)).toEqual(['索引翻页 0'])
})

test('会话目录追踪 Chat 与 Work，默认工作区的同级目录和交接后的来源内容不可见', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-history-relations-'))
  const runtime = await createRuntime({
    directory: root,
    managedWorkspaceRoot: join(root, 'managed'),
    database: ':memory:',
    profile: 'scripted',
  })
  onTestFinished(async () => {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  })
  const chat = runtime.createSession()
  const workspaceId = runtime.sessions.get(chat)!.workspaceId!
  const pinned = turn(runtime, chat, '交接原版', '旧版颜色')
  const child = crypto.randomUUID()
  const job = runtime.sessions.beginWork!(child, '核对旧版', { sessionId: chat, runId: pinned }, workspaceId)!
  runtime.sessions.append(job, { kind: 'answer', text: '已交接' })
  const peer = runtime.createSession(workspaceId)
  const peerRun = turn(runtime, peer, '评审补充', '同目录记录')
  const outsider = runtime.createSession()
  const outsiderRun = turn(runtime, outsider, '另一个默认项目', '同级私有记录')
  const edit = crypto.randomUUID()
  await runtime.editChat(chat, pinned, {
    cursor: runtime.sessions.get(chat)!.cursor,
    editId: edit,
    prompt: '替换标题',
    model: null,
  }).done
  const tools = createHistoryTools(
    () => ({
      current: runtime.sessions.get(child)!.runs,
      source: runtime.sessions.chatHistoryThrough!(chat, pinned),
    }),
    runtime.sessions.outputs,
    () => runtime.sessions.projectHistory!(child),
  )
  const execute = (name: string, args: Record<string, unknown>) =>
    tools.execute({ id: 'probe', name, args: JSON.stringify(args) })
  const catalog = JSON.parse(await execute('list_sessions', {})) as {
    workspace: { id: string; parentId: string }
    sessions: { session_id: string; title: string; source?: { sessionId: string; runId: string } }[]
  }
  expect(catalog.workspace).toMatchObject({ id: workspaceId, parentId: runtime.workspaces!.defaultId })
  expect(catalog.sessions.map((s) => s.session_id).sort()).toEqual([chat, child, peer].sort())
  expect(catalog.sessions.find((s) => s.session_id === chat)?.title).toBe('交接原版')
  const children = JSON.parse(await execute('list_sessions', { parent_session_id: chat }))
  expect(children.sessions).toMatchObject([{ session_id: child, source: { sessionId: chat, runId: pinned } }])
  expect(await execute('search_history', { scope: 'workspace', query: '替换标题' })).not.toContain('替换标题')
  expect(JSON.parse(await execute('search_history', { scope: 'workspace', session_id: outsider }))).toEqual({
    hits: [],
  })
  await expect(execute('read_history', { session_id: chat, run_id: edit, event: 0 })).rejects.toThrow()
  await expect(
    execute('read_history', { session_id: outsider, run_id: outsiderRun, event: 1 }),
  ).rejects.toThrow()
  expect(await execute('read_history', { session_id: chat, run_id: pinned, event: 1 })).toContain('旧版颜色')
  expect(await execute('read_history', { session_id: peer, run_id: peerRun, event: 1 })).toContain(
    '同目录记录',
  )
  expect(await execute('list_sessions', { parent_session_id: outsider })).not.toContain(outsider)
})
