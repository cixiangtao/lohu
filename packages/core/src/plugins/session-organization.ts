import type { DatabaseSync } from 'node:sqlite'
import { LocalizedError, validDisplayName, type SessionAction } from '@lohu/protocol'
import { SessionBusy } from '../contracts.ts'

/** Keep sidebar changes out of the turn journal, including when a second client is editing a prompt. */
export function openSessionOrganization(db: DatabaseSync) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS list_session_organization AFTER UPDATE OF display_title,pinned,archived ON sessions
    WHEN OLD.display_title IS NOT NEW.display_title OR OLD.pinned<>NEW.pinned OR OLD.archived<>NEW.archived BEGIN
      UPDATE session_list_clock SET revision=revision+1;
    END;
    CREATE TRIGGER IF NOT EXISTS archive_marks_read AFTER UPDATE OF archived ON sessions WHEN NEW.archived=1 BEGIN
      UPDATE session_reads SET seen=completed,manual=0 WHERE session=NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS restore_on_new_turn AFTER INSERT ON runs BEGIN
      UPDATE sessions SET archived=0 WHERE id=NEW.session AND archived=1;
    END;
  `)
  const find = db.prepare('SELECT archived FROM sessions WHERE id=?')
  const busy = db.prepare(`
    SELECT 1 WHERE EXISTS(SELECT 1 FROM runs WHERE session=? AND superseded_by IS NULL AND status IN ('running','paused'))
      OR EXISTS(SELECT 1 FROM turn_queue WHERE session=? AND value IS NOT NULL)
  `)
  const rename = db.prepare('UPDATE sessions SET display_title=? WHERE id=?')
  const pin = db.prepare('UPDATE sessions SET pinned=? WHERE id=?')
  const archive = db.prepare('UPDATE sessions SET archived=1,pinned=0 WHERE id=?')
  const restore = db.prepare('UPDATE sessions SET archived=0 WHERE id=?')
  return (session: string, change: SessionAction) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const row = find.get(session)
      if (row) {
        switch (change.action) {
          case 'rename':
            if (!validDisplayName(change.title)) throw new LocalizedError({ code: 'INVALID_DISPLAY_NAME' })
            rename.run(change.title.trim(), session)
            break
          case 'pin':
          case 'unpin':
            if (row.archived) throw new SessionBusy({ code: 'SESSION_ARCHIVED' })
            pin.run(Number(change.action === 'pin'), session)
            break
          case 'archive':
            if (busy.get(session, session)) throw new SessionBusy({ code: 'SESSION_ARCHIVE_BUSY' })
            archive.run(session)
            break
          case 'restore':
            restore.run(session)
            break
        }
      }
      db.exec('COMMIT')
      return !!row
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}
