import type { DatabaseSync } from 'node:sqlite'
import type { Change, Profile } from '@lohu/protocol'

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
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  const read = db.prepare(`
    SELECT l.seq,l.run,r.profile,r.prompt,e.data,
      CASE WHEN l.event_row IS NULL THEN (
        SELECT id FROM runs WHERE superseded_by=l.run ORDER BY rowid LIMIT 1
      ) END AS replaces_run
    FROM change_log l JOIN runs r ON r.id=l.run
    LEFT JOIN events e ON e.rowid=l.event_row WHERE l.session=? AND l.seq>? ORDER BY l.seq LIMIT 128
  `)
  const last = db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM change_log WHERE session=?')
  return {
    cursor: (id: string) => Number(last.get(id)?.n),
    changes(id: string, after: number): Change[] {
      return read.all(id, after).map((row) => ({
        sequence: Number(row.seq),
        runId: String(row.run),
        event:
          row.data === null
            ? {
                kind: 'started',
                profile: row.profile as Profile,
                prompt: String(row.prompt),
                ...(typeof row.replaces_run === 'string' && { replacesRunId: row.replaces_run }),
              }
            : JSON.parse(String(row.data)),
      }))
    },
  }
}
