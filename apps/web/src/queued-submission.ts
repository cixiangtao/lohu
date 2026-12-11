import { LocalizedError, type RunRequest } from '@lohu/protocol'
import { api } from './api'

interface Submission {
  id: string
  afterRun: string
  request: RunRequest
}
const unsaved = new Map<string, Submission>()
const key = (session: string) => 'lohu.queueSubmission.' + session

function pending(session: string): Submission | undefined {
  const memory = unsaved.get(session)
  if (memory) return memory
  try {
    const item = JSON.parse(sessionStorage.getItem(key(session)) ?? 'null') as Submission | null
    if (item && /^[a-f0-9-]{36}$/.test(item.id) && typeof item.request?.prompt === 'string') return item
  } catch {
    /* A restricted browser can still retry for the lifetime of the page. */
  }
}

function save(session: string, item?: Submission) {
  if (item) unsaved.set(session, item)
  else unsaved.delete(session)
  try {
    if (item) sessionStorage.setItem(key(session), JSON.stringify(item))
    else sessionStorage.removeItem(key(session))
  } catch {
    /* Keep the in-memory copy. */
  }
}

/** Retry only a submission explicitly queued by this tab, including after a lost response and a reload. */
export async function settleSubmission(session: string) {
  const item = pending(session)
  if (!item) return
  const forget = () => {
    if (pending(session)?.id === item.id) save(session)
  }
  try {
    await api('sessions/' + session + '/queue/' + item.id, {
      action: 'add',
      afterRun: item.afterRun,
      ...item.request,
    })
    forget()
    return item.request.prompt
  } catch (error) {
    if (
      error instanceof LocalizedError &&
      error.notice &&
      [
        'QUEUE_STALE',
        'INVALID_RUN',
        'INVALID_MODEL',
        'INVALID_PROMPT',
        'INVALID_REASONING_EFFORT',
        'SESSION_NOT_FOUND',
        'NOT_FOUND',
      ].includes(error.notice.code)
    )
      forget()
    throw error
  }
}

export async function submitQueued(session: string, afterRun: string, request: RunRequest) {
  const previous = pending(session)
  if (previous) {
    await settleSubmission(session)
    if (JSON.stringify(previous.request) === JSON.stringify(request)) return
  }
  save(session, { id: crypto.randomUUID(), afterRun, request })
  await settleSubmission(session)
}
