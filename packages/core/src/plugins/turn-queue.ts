import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { QueuedPrompt } from '@lohu/protocol'
import { SessionBusy, type QueueClaim, type SessionQueueStore } from '../contracts.ts'

function stale(): never {
  throw new SessionBusy({ code: 'QUEUE_STALE' })
}

export function openTurnQueue(db: DatabaseSync, notify: (session: string) => void) {
  const first = db.prepare(
    'SELECT value FROM turn_queue WHERE session=? AND value IS NOT NULL ORDER BY rowid LIMIT 1',
  )
  const pending = db.prepare(
    'SELECT value FROM turn_queue WHERE session=? AND value IS NOT NULL ORDER BY rowid',
  )
  const pendingSessions = db.prepare('SELECT DISTINCT session FROM turn_queue WHERE value IS NOT NULL')
  const lookup = db.prepare('SELECT session,value,fingerprint,receipt FROM turn_queue WHERE id=?')
  const latest = db.prepare(
    'SELECT id FROM runs WHERE session=? AND superseded_by IS NULL ORDER BY rowid DESC LIMIT 1',
  )
  const add = db.prepare('INSERT INTO turn_queue(id,session,origin_run,fingerprint,value) VALUES(?,?,?,?,?)')
  const update = db.prepare('UPDATE turn_queue SET value=?, receipt=? WHERE id=? AND session=?')
  // The feed retains IDs only. Reconnecting clients replay the current projection without exposing unsent text to the model journal.
  const signal = db.prepare(
    'INSERT INTO change_log(session,run,queue_item) SELECT session,origin_run,id FROM turn_queue WHERE session=? AND id=?',
  )
  const appendSteering = db.prepare(
    "INSERT INTO events(run,data) SELECT id,? FROM runs WHERE session=? AND id=? AND status='running' AND profile='model' AND owner=?",
  )
  function decode(row?: Record<string, unknown>): QueuedPrompt | undefined {
    if (typeof row?.value === 'string') return JSON.parse(row.value) as QueuedPrompt
  }
  function transaction(session: string, change: () => void) {
    db.exec('BEGIN IMMEDIATE')
    try {
      change()
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    notify(session)
  }
  function save(session: string, id: string, item: QueuedPrompt | null, receipt?: string) {
    update.run(item && JSON.stringify(item), receipt ?? null, id, session)
    signal.run(session, id)
  }
  function current(session: string, claim: QueueClaim) {
    const row = lookup.get(claim.id)
    const item = row?.session === session ? decode(row) : undefined
    if (!item || item.revision !== claim.revision) stale()
    return item
  }
  const steerReceipt = (claim: QueueClaim, run: string) => 'steered/' + run + '/' + claim.revision
  const queue = {
    head: (session) => decode(first.get(session)),
    sessions: () => pendingSessions.all().map((row) => String(row.session)),
    add(session, afterRun, id, request) {
      const { prompt, model, reasoningEffort } = request
      const fingerprint = createHash('sha256')
        .update(JSON.stringify({ afterRun, prompt, model, reasoningEffort }))
        .digest('hex')
      transaction(session, () => {
        const existing = lookup.get(id)
        if (existing) {
          if (existing.session !== session || existing.fingerprint !== fingerprint) stale()
          return
        }
        if (latest.get(session)?.id !== afterRun) stale()
        const item: QueuedPrompt = { id, revision: 1, prompt, model, reasoningEffort }
        add.run(id, session, afterRun, fingerprint, JSON.stringify(item))
        signal.run(session, id)
      })
    },
    change(session, claim, change) {
      transaction(session, () => {
        const removed = 'removed/' + claim.revision
        const row = lookup.get(claim.id)
        if (change.action === 'remove' && row?.session === session && row.receipt === removed) return
        const item = current(session, claim)
        if (change.action === 'remove') return save(session, item.id, null, removed)
        if (change.action === 'edit')
          return save(session, item.id, { ...item, prompt: change.prompt, revision: item.revision + 1 })
        if (!item.problem) stale()
        save(session, item.id, {
          ...item,
          model: change.model,
          reasoningEffort: change.reasoningEffort,
          problem: undefined,
          revision: item.revision + 1,
        })
      })
    },
    block(session, claim, problem) {
      transaction(session, () => {
        const head = queue.head(session)
        if (head?.id === claim.id && head.revision === claim.revision)
          save(session, head.id, { ...head, revision: head.revision + 1, problem })
      })
    },
    wasSteered(session, claim, run) {
      const row = lookup.get(claim.id)
      return row?.session === session && row.receipt === steerReceipt(claim, run)
    },
    steer(session, claim, run) {
      transaction(session, () => {
        const item = current(session, claim)
        const event = { kind: 'follow-up', messageId: item.id, text: item.prompt }
        if (!appendSteering.run(JSON.stringify(event), session, run, process.pid).changes) stale()
        save(session, item.id, null, steerReceipt(claim, run))
      })
    },
  } satisfies SessionQueueStore
  return {
    ...queue,
    list: (session: string) => pending.all(session).map((row) => decode(row)!),
    /** Invoked inside the same transaction that inserts the run. A rollback restores the head. */
    claim(session: string, expected: QueueClaim | undefined, run: string) {
      const head = queue.head(session)
      if (!expected) {
        if (head) throw new SessionBusy({ code: 'QUEUE_PENDING' })
        return
      }
      if (head?.id !== expected.id || head.revision !== expected.revision || head.problem) stale()
      save(session, expected.id, null, 'sent/' + run)
    },
  }
}
