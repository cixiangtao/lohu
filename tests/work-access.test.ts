import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { AgentEvent, ToolApprovalTarget } from '@lohu/protocol'
import { openComputerAccess } from '../apps/server/src/computer-access.ts'
import { createToolApprovals } from '../packages/core/src/approvals.ts'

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
