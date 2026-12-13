import type { DatabaseSync } from 'node:sqlite'
import { attachmentPromptTitle, type Run, type Workspace } from '@lohu/protocol'
import type { HistoryRecords, ProjectHistory, ProjectSessionEntry } from '../contracts.ts'

type Row = Record<string, unknown>

const title = `coalesce(s.display_title,(SELECT prompt FROM runs WHERE session=s.id AND superseded_by IS NULL ORDER BY rowid LIMIT 1))`

function sessionEntry(row: Row): ProjectSessionEntry {
  return {
    session_id: String(row.session_id),
    mode: row.mode === 'work' ? 'work' : 'chat',
    title: Array.from(attachmentPromptTitle(typeof row.title === 'string' ? row.title : ''))
      .slice(0, 80)
      .join(''),
    ...(typeof row.origin_session === 'string' && {
      source: { sessionId: row.origin_session, runId: String(row.origin_run) },
    }),
  }
}

/** Both readers page through visible turns. The SQL binding sets their distinct access boundaries. */
function openRecords(db: DatabaseSync, readRun: (row: Row) => Run, from: string) {
  const fields = `SELECT r.rowid AS seq, r.id, r.profile, r.prompt, r.status, s.id AS session_id, s.mode, ${title} AS title`
  const inOrder = (direction: 'ASC' | 'DESC') =>
    db.prepare(`${fields} ${from} AND (? IS NULL OR s.id=?) AND r.rowid<=?
      AND r.rowid ${direction === 'ASC' ? '>' : '<'} ? ORDER BY r.rowid ${direction} LIMIT 16`)
  const latest = db.prepare('SELECT coalesce(max(rowid),0) AS boundary FROM runs')
  const ordered = { oldest: inOrder('ASC'), newest: inOrder('DESC') }
  const single = db.prepare(`SELECT r.id, r.profile, r.prompt, r.status ${from} AND s.id=? AND r.id=?`)
  return (...scope: (string | null)[]): HistoryRecords => ({
    *runs(order, session) {
      const end = Number(latest.get()!.boundary)
      let position = order === 'oldest' ? 0 : end + 1
      for (;;) {
        const rows = ordered[order].all(...scope, session ?? null, session ?? null, end, position)
        for (const row of rows) {
          position = Number(row.seq)
          yield { run: readRun(row), session: sessionEntry(row) }
        }
        if (rows.length < 16) return
      }
    },
    read(session, run) {
      const row = single.get(...scope, session, run)
      return row && readRun(row)
    },
  })
}

/** Mirrors the workbench's workspace groups, including per-session directories under the default root. */
export function openSessionSearch(db: DatabaseSync, readRun: (row: Row) => Run) {
  const records = openRecords(
    db,
    readRun,
    `
    FROM runs r JOIN sessions s ON s.id=r.session JOIN workspaces w ON w.id=s.workspace_id
    WHERE r.superseded_by IS NULL
      AND (? IS NULL OR CASE WHEN w.listed=0 THEN 'ungrouped' ELSE coalesce(w.parent_id,w.id) END=?)
  `,
  )
  return (workspaceId?: string) => records(workspaceId ?? null, workspaceId ?? null)
}

export function openProjectHistory(
  db: DatabaseSync,
  workspaceFor: (id: string) => Workspace | undefined,
  readRun: (row: Row) => Run,
) {
  const binding = db.prepare(`
    SELECT s.workspace_id, t.origin_session FROM sessions s
    LEFT JOIN work_tasks t ON t.session=s.id WHERE s.id=?
  `)
  const scoped = `
    FROM sessions caller JOIN sessions s ON s.workspace_id=caller.workspace_id
    LEFT JOIN work_tasks handoff ON handoff.session=caller.id
  `
  // Peers exclude the live Chat that supplied this Work. Only the pinned snapshot is readable as source.
  const peerRuns = `${scoped} JOIN runs r ON r.session=s.id
    WHERE caller.id=? AND s.id<>caller.id AND s.id IS NOT handoff.origin_session
      AND r.superseded_by IS NULL`
  const records = openRecords(db, readRun, peerRuns)
  const directory = db.prepare(`
    SELECT s.id AS session_id, s.mode, origin.id AS origin_session, t.origin_run,
      CASE WHEN s.id=handoff.origin_session THEN (SELECT prompt FROM runs WHERE id=handoff.origin_run)
        ELSE ${title} END AS title
    ${scoped} LEFT JOIN work_tasks t ON t.session=s.id
    LEFT JOIN sessions origin ON origin.id=t.origin_session AND origin.workspace_id=caller.workspace_id
    WHERE caller.id=? AND (? IS NULL OR origin.id=?)
    ORDER BY s.rowid DESC LIMIT ? OFFSET ?
  `)
  return (sessionId: string): ProjectHistory | undefined => {
    const bound = binding.get(sessionId)
    const workspace = bound && workspaceFor(String(bound.workspace_id))
    if (!workspace) return
    return {
      sessionId,
      workspace,
      sourceId: typeof bound.origin_session === 'string' ? bound.origin_session : undefined,
      list: (skip, limit, parent) =>
        directory.all(sessionId, parent ?? null, parent ?? null, limit, skip).map(sessionEntry),
      ...records(sessionId),
    }
  }
}
