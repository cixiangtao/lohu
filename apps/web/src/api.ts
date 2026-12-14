import {
  isMessageCode,
  LocalizedError,
  preferredLocale,
  runStatusForEvent,
  type ApiErrorBody,
  type AttachmentPreview,
  type Change,
  type Run,
  type Session,
} from '@lohu/protocol'

export async function api<T>(route: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = new Headers({ 'Accept-Language': preferredLocale([document.documentElement.lang]) })
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const response = await fetch('/api/' + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as Partial<ApiErrorBody> | null
    if (data && isMessageCode(data.code)) throw new LocalizedError({ code: data.code, params: data.params })
    if (typeof data?.error === 'string') throw new Error(data.error)
    throw new LocalizedError({ code: 'REQUEST_FAILED' })
  }
  return response.json() as Promise<T>
}
export async function loadAttachmentPreview(id: string, signal: AbortSignal) {
  const route = 'attachments/' + encodeURIComponent(id)
  const preview = await api<AttachmentPreview>(route + '/preview', undefined, signal)
  return preview.kind === 'image' ? { kind: 'image' as const, url: '/api/' + route + '/image' } : preview
}

export function applyChange(session: Session, change: Change): Session {
  if (change.sequence <= session.cursor) return session
  const { event, runId } = change
  if (event.kind === 'chat-access') return { ...session, cursor: change.sequence, chatAccess: event.access }
  if (event.kind === 'queue-changed') {
    const queue = session.queue ?? []
    const item = event.item
    const next = !item
      ? queue.filter((q) => q.id !== event.id)
      : queue.some((q) => q.id === item.id)
        ? queue.map((q) => (q.id === item.id ? item : q))
        : [...queue, item]
    return { ...session, cursor: change.sequence, queue: next }
  }
  if (event.kind === 'started') {
    const replacement = event.replacesRunId
      ? session.runs.findIndex(({ id }) => id === event.replacesRunId)
      : -1
    const earlier = replacement < 0 ? session.runs : session.runs.slice(0, replacement)
    return {
      ...session,
      cursor: change.sequence,
      runs: [
        ...earlier,
        {
          id: runId,
          profile: event.profile,
          model: event.model,
          prompt: event.prompt,
          status: 'running',
          events: [],
        },
      ],
    }
  }
  const runs = session.runs.map((run): Run => {
    if (run.id !== runId) return run
    const status = runStatusForEvent(event.kind) ?? run.status
    return { ...run, status, events: [...run.events, event] }
  })
  return {
    ...session,
    cursor: change.sequence,
    runs,
    ...(event.kind === 'work-permissions' && { workPermissions: event.permissions }),
  }
}
