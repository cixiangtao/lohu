import { expect, test } from 'vitest'
import { createRuntime } from '@lohu/core'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSchedules } from '../apps/server/src/schedules.ts'

function scheduleRuntime() {
  return createRuntime({
    profile: 'model',
    database: ':memory:',
    directory: process.cwd(),
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply(ctx) {
          ctx.provide('modelProvider', {
            current: () => ({
              name: 'test',
              service: {
                async decide() {
                  return { kind: 'answer', text: 'weekly report' }
                },
              },
            }),
          })
        },
      },
    },
  })
}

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
