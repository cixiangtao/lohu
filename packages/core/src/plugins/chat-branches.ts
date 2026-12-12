import type { DatabaseSync } from 'node:sqlite'
import { messageText, type AgentEvent, type ChatBranch, type ToolOutputReference } from '@lohu/protocol'
import { SessionBusy } from '../contracts.ts'
import { outputHint } from './context.ts'

type Row = Record<string, unknown>

export function branchFrom(row: Row): ChatBranch | undefined {
  if (row.branch_kind === 'branch' || row.branch_kind === 'side')
    return { kind: row.branch_kind, sessionId: String(row.branch_session), runId: String(row.branch_run) }
}

/** Never carry a pending tool call, approval or queued input into a new side conversation. */
function completedSteps(events: AgentEvent[]): AgentEvent[] {
  const request = events.findLastIndex((e) => e.kind === 'request')
  const batch = events[request]
  if (batch?.kind === 'request') {
    const done = new Set(events.slice(request + 1).flatMap((e) => (e.kind === 'result' ? [e.id] : [])))
    if (batch.calls.some((c) => !done.has(c.id))) events = events.slice(0, request)
  }
  const notice = { code: 'CHAT_BRANCH_CHECKPOINT' } as const
  return [...events, { kind: 'answer', text: messageText(notice), notice }]
}

/** Run inside the session schema transaction so concurrent hosts cannot add the column twice. */
export function migrateChatBranches(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS chat_branches (
    session TEXT PRIMARY KEY REFERENCES sessions(id), origin_session TEXT NOT NULL REFERENCES sessions(id),
    origin_run TEXT NOT NULL REFERENCES runs(id), kind TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS branches_by_source ON chat_branches(origin_session,origin_run)`)
  const columns = db.prepare('PRAGMA table_info(chat_branches)').all()
  // Leave unknown creation times NULL so the session list falls back to the latest run.
  if (!columns.some(({ name }) => name === 'created_at'))
    db.exec('ALTER TABLE chat_branches ADD COLUMN created_at INTEGER')
}

/** Creates independent journal rows while sharing immutable tool payloads through local references. */
export function openChatBranches(
  db: DatabaseSync,
  readEvents: (id: string) => AgentEvent[],
  link: (id: string, run: string, source: ToolOutputReference) => void,
  inheritRead: (session: string) => void,
) {
  const existing = db.prepare(
    'SELECT b.origin_session AS branch_session,b.origin_run AS branch_run,b.kind AS branch_kind FROM sessions s LEFT JOIN chat_branches b ON b.session=s.id WHERE s.id=?',
  )
  const point =
    db.prepare(`SELECT r.rowid AS position,r.status,s.workspace_id,b.kind AS branch_kind FROM runs r JOIN sessions s ON s.id=r.session
    LEFT JOIN chat_branches b ON b.session=s.id WHERE r.id=? AND r.session=? AND s.mode='chat' AND r.superseded_by IS NULL`)
  const prefix = db.prepare(
    'SELECT id,profile,model,prompt,status,started_at FROM runs WHERE session=? AND superseded_by IS NULL AND rowid<=? ORDER BY rowid',
  )
  const newRun = db.prepare(
    'INSERT INTO runs(id,session,profile,prompt,status,owner,started_at,model) VALUES(?,?,?,?,?,?,?,?)',
  )
  const addEvent = db.prepare('INSERT INTO events(run,data) VALUES(?,?)')
  return (source: ChatBranch, destination: string) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const found = existing.get(destination)
      if (found) {
        const old = branchFrom(found)
        if (old?.sessionId !== source.sessionId || old.runId !== source.runId || old.kind !== source.kind)
          throw new SessionBusy({ code: 'CHAT_BRANCH_CONFLICT' })
      } else {
        const cut = point.get(source.runId, source.sessionId)
        if (!cut || (source.kind === 'side' ? cut.branch_kind === 'side' : cut.status === 'running'))
          throw new SessionBusy({ code: 'CHAT_BRANCH_INVALID' })
        db.prepare('INSERT INTO sessions(id,workspace_id) VALUES(?,?)').run(destination, cut.workspace_id)
        db.prepare(
          'INSERT INTO chat_branches(session,origin_session,origin_run,kind,created_at) VALUES(?,?,?,?,?)',
        ).run(destination, source.sessionId, source.runId, source.kind, Date.now())
        const rows = prefix.all(source.sessionId, cut.position)
        const ids = new Map(rows.map((row) => [String(row.id), crypto.randomUUID()]))
        for (const row of rows) {
          const id = ids.get(String(row.id))!
          newRun.run(
            id,
            destination,
            row.profile,
            row.prompt,
            row.status === 'running' ? 'answer' : row.status,
            process.pid,
            row.started_at,
            row.model,
          )
          const events = readEvents(String(row.id))
          for (let event of row.status === 'running' ? completedSteps(events) : events) {
            if (event.kind === 'result' && event.output) {
              const original = event.output
              const output = { ...original, id: crypto.randomUUID(), runId: id, sessionId: destination }
              if (!original.inline) link(output.id, id, original)
              event = { ...event, output, text: event.text.replace(outputHint(original), outputHint(output)) }
            } else if (event.kind === 'manual-compact') {
              const record = event.record
              const throughRunId = ids.get(record.throughRunId)
              if (!throughRunId) continue
              const summary = record.summary.replace(/"run":"([a-f0-9-]{36})"/g, (match, run: string) =>
                ids.has(run) ? '"run":"' + ids.get(run) + '"' : match,
              )
              event = { ...event, record: { ...record, throughRunId, summary } }
            }
            addEvent.run(id, JSON.stringify(event))
          }
        }
        inheritRead(destination)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}
