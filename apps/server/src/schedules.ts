import { DatabaseSync } from 'node:sqlite'
import { CronExpressionParser } from 'cron-parser'
import type { Runtime, ToolScope, ToolService } from '@lohu/core'
import { objectOf } from '@lohu/plugin-mcp'
import { isModelId, LocalizedError, type ScheduleSummary } from '@lohu/protocol'
import { tool } from './tool-definition.ts'

interface ScheduleRow {
  id: string
  prompt: string
  model: string
  workspace: string | null
  cron: string | null
  at_time: number | null
  zone: string
  enabled: number
  next_at: number | null
}
interface Delivery {
  task: string
  schedule: string
  due: number
  dispatched: number
  error: string | null
}
const invalid = () => new LocalizedError({ code: 'INVALID_SCHEDULE' })
const hostZone = Intl.DateTimeFormat().resolvedOptions().timeZone

function nextTime(cron: string | null, at: number | null, zone: string, now: number) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    if (cron) {
      if (cron.length > 100 || cron.trim().split(/\s+/).length !== 5 || /[H#L]/i.test(cron)) throw invalid()
      return CronExpressionParser.parse(cron, { tz: zone, currentDate: new Date(now) })
        .next()
        .getTime()
    }
    if (at !== null && Number.isSafeInteger(at) && at > now) return at
  } catch {
    throw invalid()
  }
  throw invalid()
}

/** Persists schedule advances and delivery IDs atomically, so a restart can replay a pending dispatch. */
export function openSchedules(file: string, runtime: Runtime) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY, prompt TEXT NOT NULL, model TEXT NOT NULL, workspace TEXT, cron TEXT, at_time INTEGER, zone TEXT NOT NULL, enabled INTEGER NOT NULL, next_at INTEGER);
 CREATE TABLE IF NOT EXISTS deliveries(task TEXT PRIMARY KEY, schedule TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE, due INTEGER NOT NULL, dispatched INTEGER DEFAULT 0, error TEXT, UNIQUE(schedule,due));
 CREATE INDEX IF NOT EXISTS pending_deliveries ON deliveries(dispatched);`)
  const rows = () =>
    db.prepare('SELECT * FROM schedules ORDER BY rowid DESC').all() as unknown as ScheduleRow[]
  const get = (id: string) =>
    db.prepare('SELECT * FROM schedules WHERE id=?').get(id) as unknown as ScheduleRow | undefined
  function create(value: unknown, model: unknown, workspace: unknown, now = Date.now()) {
    const input = objectOf(value)
    if (
      !input ||
      typeof input.prompt !== 'string' ||
      !input.prompt.trim() ||
      input.prompt.length > 8000 ||
      !isModelId(model)
    )
      throw invalid()
    if (workspace != null && (typeof workspace !== 'string' || !runtime.workspaces?.get(workspace)))
      throw invalid()
    const cron = input.cron ?? null
    const zone = input.timeZone ?? hostZone
    if (
      typeof zone !== 'string' ||
      (cron !== null && typeof cron !== 'string') ||
      (cron !== null) === (input.at != null)
    )
      throw invalid()
    if (input.at != null && (typeof input.at !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/i.test(input.at)))
      throw invalid()
    const at = typeof input.at === 'string' ? Date.parse(input.at) : null
    const next = nextTime(cron, at, zone, now)
    const id = crypto.randomUUID()
    db.prepare('INSERT INTO schedules VALUES(?,?,?,?,?,?,?,1,?)').run(
      id,
      input.prompt.trim(),
      model,
      workspace ?? null,
      cron,
      at,
      zone,
      next,
    )
    return { id, nextAt: next }
  }
  function list(workspace?: string): ScheduleSummary[] {
    return rows()
      .filter((row) => workspace === undefined || row.workspace === workspace)
      .map((row) => {
        const events = db
          .prepare('SELECT * FROM deliveries WHERE schedule=? ORDER BY due DESC LIMIT 20')
          .all(row.id) as unknown as Delivery[]
        return {
          id: row.id,
          prompt: row.prompt,
          model: row.model,
          workspaceId: row.workspace,
          cron: row.cron,
          at: row.at_time,
          timeZone: row.zone,
          enabled: !!row.enabled,
          nextAt: row.next_at,
          history: events.map((event) => {
            const task = runtime.sessions.get(event.task)
            return {
              due: event.due,
              taskId: task?.id,
              status: task?.runs[0]?.status ?? (event.error ? 'error' : 'pending'),
              error: event.error,
            }
          }),
        }
      })
  }
  function change(id: string, action: unknown, workspace?: string) {
    const row = get(id)
    if (!row || (workspace !== undefined && row.workspace !== workspace)) throw invalid()
    if (action === 'delete') db.prepare('DELETE FROM schedules WHERE id=?').run(id)
    else if (action === 'pause') db.prepare('UPDATE schedules SET enabled=0,next_at=NULL WHERE id=?').run(id)
    else if (action === 'resume') {
      if (!row.enabled)
        db.prepare('UPDATE schedules SET enabled=1,next_at=? WHERE id=?').run(
          nextTime(row.cron, row.at_time, row.zone, Date.now()),
          id,
        )
    } else throw invalid()
    return { id }
  }
  function tick(now = Date.now()) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const due = db
        .prepare('SELECT * FROM schedules WHERE enabled=1 AND next_at<=?')
        .all(now) as unknown as ScheduleRow[]
      for (const row of due) {
        db.prepare('INSERT OR IGNORE INTO deliveries(task,schedule,due) VALUES(?,?,?)').run(
          crypto.randomUUID(),
          row.id,
          row.next_at,
        )
        const next = row.cron ? nextTime(row.cron, null, row.zone, now) : null
        db.prepare('UPDATE schedules SET enabled=?,next_at=? WHERE id=?').run(
          Number(next !== null),
          next,
          row.id,
        )
      }
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    const pending = db
      .prepare('SELECT * FROM deliveries WHERE dispatched=0 ORDER BY due')
      .all() as unknown as Delivery[]
    for (const item of pending) {
      const row = get(item.schedule)
      if (!row) continue
      let error: string | null = null
      try {
        if (!runtime.sessions.get(item.task)) {
          const job = runtime.createWork({
            taskId: item.task,
            prompt: row.prompt,
            model: row.model,
            workspaceId: row.workspace ?? undefined,
          })
          void job.done.catch((e) => console.error('Scheduled Work:', e))
        }
      } catch (e) {
        error = e instanceof Error ? e.message : 'Schedule dispatch failed'
      }
      db.prepare('UPDATE deliveries SET dispatched=1,error=? WHERE task=? AND dispatched=0').run(
        error,
        item.task,
      )
    }
  }
  function forScope(scope: ToolScope): ToolService {
    const read: ToolService = {
      readOnly: true,
      catalog: [tool('schedule_list', 'TOOL_SCHEDULE_LIST', {})],
      async execute(call) {
        if (call.name !== 'schedule_list') throw new LocalizedError({ code: 'TOOL_UNKNOWN' })
        if (!scope.workspaceId || !objectOf(JSON.parse(call.args))) throw invalid()
        return JSON.stringify(list(scope.workspaceId))
      },
    }
    if (scope.mode !== 'work') return read
    const schema = { type: 'string' }
    return {
      readOnly: false,
      catalog: [
        tool(
          'schedule_create',
          'TOOL_SCHEDULE_CREATE',
          {
            prompt: schema,
            timeZone: { type: 'string', description: 'IANA time zone. Host: ' + hostZone },
            cron: { type: 'string', description: 'Five-field minute cron for recurring tasks' },
            at: { type: 'string', description: 'ISO timestamp with offset for one-time tasks' },
          },
          ['prompt'],
        ),
        ...read.catalog,
        tool('schedule_change', 'TOOL_SCHEDULE_CHANGE', {
          id: schema,
          action: { type: 'string', enum: ['pause', 'resume', 'delete'] },
        }),
      ],
      approval(call) {
        if (call.name !== 'schedule_list')
          return { kind: 'schedule', operation: call.name, details: call.args }
      },
      async execute(call) {
        if (call.name === 'schedule_list') return read.execute(call)
        const input = objectOf(JSON.parse(call.args))
        if (!input || !scope.workspaceId) throw invalid()
        if (call.name === 'schedule_create')
          return JSON.stringify(create(input, scope.model, scope.workspaceId))
        if (call.name === 'schedule_change' && typeof input.id === 'string')
          return JSON.stringify(change(input.id, input.action, scope.workspaceId))
        throw invalid()
      },
    }
  }
  const timer = setInterval(() => {
    try {
      tick()
    } catch (e) {
      console.error('Schedule timer:', e)
    }
  }, 1000)
  timer.unref()
  return {
    create,
    list,
    change,
    tick,
    forScope,
    close() {
      clearInterval(timer)
      db.close()
    },
  }
}
export type ScheduleStore = ReturnType<typeof openSchedules>
