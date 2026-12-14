import { expect, test } from 'vitest'
import { createRuntime, type ModelService, type ToolProvider } from '@lohu/core'
import type { ToolRequest } from '@lohu/protocol'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSchedules, type ScheduleStore } from '../apps/server/src/schedules.ts'

function scheduleRuntime(
  service: ModelService = {
    async decide() {
      return { kind: 'answer', text: 'weekly report' }
    },
  },
  toolProvider?: ToolProvider,
) {
  return createRuntime({
    profile: 'model',
    database: ':memory:',
    directory: process.cwd(),
    toolApprovals: true,
    plugins: {
      toolProvider: toolProvider && {
        provide: ['toolProvider'],
        apply: (ctx) => ctx.provide('toolProvider', toolProvider),
      },
      modelProvider: {
        provide: ['modelProvider'],
        apply(ctx) {
          ctx.provide('modelProvider', {
            current: () => ({ name: 'test', service }),
          })
        },
      },
    },
  })
}

test('Chat can list schedules but cannot request approval or run forged schedule writes', async ({
  onTestFinished,
}) => {
  let schedules: ScheduleStore
  let visible: string[] = []
  const scheduleNames = (tools: { name: string }[]) =>
    tools.map(({ name }) => name).filter((name) => name.startsWith('schedule_'))
  const calls: ToolRequest[] = []
  const runtime = await scheduleRuntime(
    {
      async decide(messages, tools) {
        visible = scheduleNames(tools)
        if (messages.at(-1)?.role === 'tool') return { kind: 'answer', text: 'done' }
        return { kind: 'tools', text: '', calls }
      },
    },
    { forScope: (scope) => [schedules.forScope(scope)] },
  )
  onTestFinished(() => runtime.close())
  schedules = openSchedules(':memory:', runtime)
  onTestFinished(() => schedules.close())
  const workspaceId = runtime.workspaces!.defaultId
  const scope = { directory: process.cwd(), workspaceId, model: 'test' }
  const work = schedules.forScope({ ...scope, mode: 'work' })
  const chat = schedules.forScope({ ...scope, mode: 'chat' })
  expect(scheduleNames(runtime.tools)).toEqual(['schedule_list'])
  expect(scheduleNames(runtime.workTools!)).toEqual(['schedule_create', 'schedule_list', 'schedule_change'])
  const at = new Date(Date.now() + 86_400_000).toISOString()
  schedules.create({ prompt: 'outside workspace', at }, 'test', undefined)
  const create = {
    id: 'create',
    name: 'schedule_create',
    args: JSON.stringify({ prompt: 'report', at }),
  }
  const { id } = JSON.parse(await work.execute(create))
  const remove = { id: 'remove', name: 'schedule_change', args: JSON.stringify({ id, action: 'delete' }) }
  const before = schedules.list(workspaceId)
  for (const call of [create, remove]) {
    expect(work.approval?.(call)).toEqual({ kind: 'schedule', operation: call.name, details: call.args })
    expect(chat.approval?.(call)).toBeUndefined()
    await expect(chat.execute(call)).rejects.toMatchObject({ notice: { code: 'TOOL_UNKNOWN' } })
  }
  calls.push(create, remove, { id: 'list', name: 'schedule_list', args: '{}' })
  const session = runtime.createSession(workspaceId)
  await runtime.start(session, 'List schedules').done
  expect(visible).toEqual(['schedule_list'])
  const events = runtime.sessions.get(session)!.runs[0]!.events
  expect(events.some((event) => event.kind === 'approval')).toBe(false)
  expect(events.filter((event) => event.kind === 'result')).toMatchObject([
    { id: 'create', failed: true },
    { id: 'remove', failed: true },
    { id: 'list', failed: false, text: JSON.stringify(before) },
  ])
  expect(schedules.list(workspaceId)).toEqual(before)
  await work.execute(remove)
  expect(schedules.list(workspaceId)).toEqual([])
})

test('removing a project from the sidebar keeps scheduled Work in its original folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-schedule-project-'))
  const runtime = await scheduleRuntime()
  const schedules = openSchedules(':memory:', runtime)
  try {
    const project = await runtime.workspaces!.add(root)
    const now = Date.parse('2026-12-10T12:00:00Z')
    const { nextAt } = schedules.create(
      { at: '2026-12-10T12:05:00Z', prompt: 'weekly report' },
      'test',
      project.id,
      now,
    )
    expect(runtime.workspaces!.organize!(project.id, { action: 'remove' })).toBe(true)
    schedules.tick(nextAt)
    await expect.poll(() => schedules.list(project.id)[0]?.history[0]?.status).toBe('answer')
    const task = schedules.list(project.id)[0]!.history[0]!.taskId!
    expect(runtime.sessions.get(task)?.workspace).toEqual(project)
    expect(runtime.sessions.list()[0]).toMatchObject({ id: task, ungrouped: true })
  } finally {
    schedules.close()
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('weekly tasks use the configured zone and catch up once across a host restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-schedule-'))
  const runtime = await scheduleRuntime()
  const file = join(root, 'schedules.sqlite')
  let schedules = openSchedules(file, runtime)
  const now = Date.parse('2026-12-10T12:00:00Z')
  try {
    const created = schedules.create(
      { cron: '0 17 * * 5', timeZone: 'Asia/Shanghai', prompt: 'weekly report' },
      'test',
      runtime.workspaces!.defaultId,
      now,
    )
    expect(created.nextAt).toBe(Date.parse('2026-12-11T09:00:00Z'))
    schedules.close()
    schedules = openSchedules(file, runtime)
    const tick = Date.parse('2026-12-25T10:00:00Z')
    schedules.tick(tick)
    schedules.tick(tick)
    await expect.poll(() => schedules.list()[0]?.history[0]?.status).toBe('answer')
    const [item] = schedules.list()
    expect(item!.history).toHaveLength(1)
    expect(item!.nextAt).toBe(Date.parse('2027-01-01T09:00:00Z'))
    expect(() => schedules.change(created.id, 'pause', 'other')).toThrow()
    schedules.change(created.id, 'pause')
    expect(schedules.list()[0]?.nextAt).toBeNull()
    schedules.change(created.id, 'resume')
    expect(schedules.list()[0]?.nextAt).toBeGreaterThan(Date.now())
    schedules.change(created.id, 'delete')
    expect(schedules.list()).toEqual([])
  } finally {
    schedules.close()
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})
