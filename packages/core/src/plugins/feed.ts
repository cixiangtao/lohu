import type { DatabaseSync } from 'node:sqlite'
import type { Change, ChatAccess, Profile } from '@lohu/protocol'

/** The journal indexes existing payloads. Triggers commit each cursor with its originating write. */
export function journal(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE name='change_log'").get()) {
      db.exec(`
        CREATE TABLE change_log (seq INTEGER PRIMARY KEY, session TEXT NOT NULL, run TEXT NOT NULL, event_row INTEGER);
        CREATE INDEX changes_by_session ON change_log(session,seq);
        INSERT INTO change_log(session,run,event_row)
          SELECT session,id,event_row FROM (
            SELECT r.session,r.id,r.rowid AS run_order,0 AS event_order,NULL AS event_row FROM runs r
            UNION ALL SELECT r.session,r.id,r.rowid,e.rowid,e.rowid FROM events e JOIN runs r ON r.id=e.run
          ) ORDER BY run_order,event_order;
        CREATE TRIGGER log_start AFTER INSERT ON runs BEGIN
          INSERT INTO change_log(session,run) VALUES(NEW.session,NEW.id);
        END;
        CREATE TRIGGER log_event AFTER INSERT ON events BEGIN
          INSERT INTO change_log(session,run,event_row)
          SELECT session,id,NEW.rowid FROM runs WHERE id=NEW.run;
        END;
      `)
    }
    const columns = db
      .prepare('PRAGMA table_info(change_log)')
      .all()
      .map((row) => row.name)
    if (!columns.includes('queue_item')) db.exec('ALTER TABLE change_log ADD COLUMN queue_item TEXT')
    if (!columns.includes('session_event')) db.exec('ALTER TABLE change_log ADD COLUMN session_event TEXT')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  const read = db.prepare(`
    SELECT l.seq,l.run,r.profile,r.model,r.prompt,coalesce(l.session_event,e.data) AS data,l.queue_item,q.value AS queued,
      CASE WHEN l.event_row IS NULL AND l.queue_item IS NULL THEN (
        SELECT id FROM runs WHERE superseded_by=l.run ORDER BY rowid LIMIT 1
      ) END AS replaces_run
    FROM change_log l LEFT JOIN runs r ON r.id=l.run
    LEFT JOIN turn_queue q ON q.id=l.queue_item AND q.session=l.session
    LEFT JOIN events e ON e.rowid=l.event_row WHERE l.session=? AND l.seq>?
      AND (r.id IS NOT NULL OR l.session_event IS NOT NULL) ORDER BY l.seq LIMIT 128
  `)
  const record = db.prepare("INSERT INTO change_log(session, run, session_event) VALUES (?, '', ?)")
  const last = db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM change_log WHERE session=?')
  return {
    // Session changes must replay before the first run and never be copied into a branch.
    chatAccess(id: string, access: ChatAccess) {
      record.run(id, JSON.stringify({ kind: 'chat-access', access }))
    },
    cursor: (id: string) => Number(last.get(id)?.n),
    changes(id: string, after: number): Change[] {
      return read.all(id, after).map((row) => ({
        sequence: Number(row.seq),
        runId: String(row.run),
        event:
          typeof row.queue_item === 'string'
            ? {
                kind: 'queue-changed',
                id: row.queue_item,
                ...(typeof row.queued === 'string' && { item: JSON.parse(row.queued) }),
              }
            : row.data === null
              ? {
                  kind: 'started',
                  profile: row.profile as Profile,
                  ...(typeof row.model === 'string' && { model: row.model }),
                  prompt: String(row.prompt),
                  ...(typeof row.replaces_run === 'string' && { replacesRunId: row.replaces_run }),
                }
              : JSON.parse(String(row.data)),
      }))
    },
  }
}
