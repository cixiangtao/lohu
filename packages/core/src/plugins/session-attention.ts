import type { DatabaseSync } from 'node:sqlite'
import { workBoard, type AgentEvent, type ReadAction, type Run, type SessionAttention } from '@lohu/protocol'

/** Reading a conversation changes host metadata only. Existing history starts read when this is installed. */
export function openSessionAttention(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_reads(session TEXT PRIMARY KEY REFERENCES sessions(id),completed INTEGER NOT NULL DEFAULT 0,seen INTEGER NOT NULL DEFAULT 0,manual INTEGER NOT NULL DEFAULT 0,failed INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS session_list_clock(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL);
    INSERT OR IGNORE INTO session_list_clock VALUES(1,0);
    CREATE TRIGGER IF NOT EXISTS list_new_turn AFTER INSERT ON runs BEGIN
      UPDATE session_list_clock SET revision=revision+1;
    END;
    CREATE TRIGGER IF NOT EXISTS list_event AFTER INSERT ON change_log WHEN NEW.event_row IS NOT NULL
      AND (SELECT json_extract(data,'$.kind') FROM events WHERE rowid=NEW.event_row)
        IN ('answer','error','cancelled','paused','resumed','approval','approval-decision','workflow') BEGIN
      UPDATE session_list_clock SET revision=revision+1;
      INSERT INTO session_reads(session,completed,failed)
        SELECT NEW.session,NEW.seq,json_extract(e.data,'$.kind')='error' FROM events e
        WHERE e.rowid=NEW.event_row AND json_extract(e.data,'$.kind') IN ('answer','error','cancelled','paused')
        ON CONFLICT(session) DO UPDATE SET completed=excluded.completed,failed=excluded.failed;
    END;
    CREATE INDEX IF NOT EXISTS pending_interactions ON events(run) WHERE json_extract(data,'$.kind') IN ('approval','approval-decision','workflow','resumed');
  `)
  const clock = db.prepare('SELECT revision FROM session_list_clock')
  const pending = db.prepare(
    "SELECT data FROM events WHERE run=? AND json_extract(data,'$.kind') IN ('approval','approval-decision','workflow','resumed') ORDER BY rowid",
  )
  const get = db.prepare('SELECT completed,seen,manual,failed FROM session_reads WHERE session=?')
  const exists = db.prepare('SELECT archived FROM sessions WHERE id=?')
  const mark = db.prepare(`INSERT INTO session_reads(session,seen,manual) VALUES(?,0,?)
    ON CONFLICT(session) DO UPDATE SET seen=CASE WHEN ?='unread' THEN seen ELSE max(seen,min(completed,?)) END,
    manual=CASE WHEN ?='seen' THEN manual ELSE excluded.manual END`)
  function waiting(run: string, status: Run['status']): SessionAttention['waiting'] {
    if (status !== 'running' && status !== 'paused') return
    const events = pending.all(run).map((row) => JSON.parse(String(row.data)) as AgentEvent)
    const active = events.slice(events.findLastIndex((e) => e.kind === 'resumed') + 1)
    const decided = new Set(active.flatMap((e) => (e.kind === 'approval-decision' ? [e.approvalId] : [])))
    if (status === 'running' && active.some((e) => e.kind === 'approval' && !decided.has(e.approval.id)))
      return 'approval'
    const board = workBoard([{ id: run, profile: 'model', prompt: '', status, events }])
    if (board.questions.some((q) => q.status === 'waiting')) return 'question'
    if (board.plans.some((p) => p.status === 'review')) return 'plan'
  }
  return {
    revision: () => Number(clock.get()!.revision),
    inherit: (session: string) => {
      db.prepare('UPDATE session_reads SET seen=completed WHERE session=?').run(session)
    },
    summary(row: Record<string, unknown>, run: string, status: Run['status']): SessionAttention {
      const completed = Number(row.completed ?? 0)
      const manual = !!row.manual
      const unread = manual || completed > Number(row.seen ?? 0)
      return { completed, manual, unread, failed: unread && !!row.failed, waiting: waiting(run, status) }
    },
    mark(session: string, action: ReadAction, cursor: number) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const found = exists.get(session)
        if (found && !found.archived) {
          const before = get.get(session)
          mark.run(session, Number(action === 'unread'), action, cursor, action)
          const after = get.get(session)!
          if (Number(before?.seen ?? 0) !== after.seen || Number(before?.manual ?? 0) !== after.manual)
            db.exec('UPDATE session_list_clock SET revision=revision+1')
        }
        db.exec('COMMIT')
        return !!found
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}
