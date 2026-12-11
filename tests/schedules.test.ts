import { expect, test } from 'vitest'
import { createRuntime } from '@lohu/core'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSchedules } from '../apps/server/src/schedules.ts'
test('weekly tasks use the configured zone and catch up once across a host restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lohu-schedule-'))
  const runtime = await createRuntime({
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
