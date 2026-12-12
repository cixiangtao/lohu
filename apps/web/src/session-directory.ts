import { useCallback, useEffect, useRef } from 'react'
import type {
  ReadAction,
  SessionAction,
  SessionListPage,
  SessionSummary,
  Workspace,
  WorkspaceAction,
} from '@lohu/protocol'
import { api } from './api'

/** Poll only the catalog revision while the page is visible. Streamed model text never invalidates it. */
export function useSessionDirectory(
  enabled: boolean | undefined,
  setItems: (items: SessionSummary[]) => void,
  setWorkspaces: (workspaces: Workspace[]) => void,
  syncModels: (revision: string) => Promise<void>,
  onError: (error: unknown) => void,
) {
  const revision = useRef<number | null>(null)
  const latest = useRef(0)
  const refreshList = useCallback(
    async (quiet = false) => {
      if (enabled === undefined) return
      const version = ++latest.current
      try {
        const page: SessionListPage = enabled
          ? await api<SessionListPage>(
              'session-list' + (revision.current === null ? '' : '?since=' + revision.current),
            )
          : { revision: null, items: await api<SessionSummary[]>('sessions') }
        if (version === latest.current) {
          revision.current = page.revision
          if (page.items) setItems(page.items)
          if (page.workspaces) setWorkspaces(page.workspaces)
          if (page.modelSettingsRevision) await syncModels(page.modelSettingsRevision)
        }
      } catch (error) {
        if (!quiet && version === latest.current) onError(error)
      }
    },
    [enabled, onError, setItems, setWorkspaces, syncModels],
  )
  useEffect(() => {
    if (enabled === undefined) return
    void refreshList()
    let polling = false
    const poll = async () => {
      if (document.hidden || polling) return
      polling = true
      try {
        await refreshList(true)
      } finally {
        polling = false
      }
    }
    const timer = enabled ? window.setInterval(poll, 2000) : undefined
    window.addEventListener('focus', poll)
    document.addEventListener('visibilitychange', poll)
    return () => {
      latest.current++
      window.clearInterval(timer)
      window.removeEventListener('focus', poll)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [enabled, refreshList])
  const mark = useCallback(
    async (id: string, action: ReadAction, cursor: number) => {
      try {
        await api('sessions/' + id + '/reading', { action, cursor })
        await refreshList()
      } catch (error) {
        onError(error)
      }
    },
    [onError, refreshList],
  )
  const organize = useCallback(
    async (id: string, change: SessionAction) => {
      await api('sessions/' + id + '/organize', change)
      await refreshList()
    },
    [refreshList],
  )
  const organizeWorkspace = useCallback(
    async (id: string, change: WorkspaceAction) => {
      await api('workspaces/' + id + '/organize', change)
      await refreshList()
    },
    [refreshList],
  )
  return { refreshList, mark, organize, organizeWorkspace }
}

/** A visible page acknowledges just the completion it has actually rendered. */
export function useReadReceipt(
  id: string | null,
  cursor: number | undefined,
  attention: SessionSummary['attention'],
  mark: (id: string, action: ReadAction, cursor: number) => Promise<void>,
) {
  const opened = useRef<string | null>(null)
  useEffect(() => {
    opened.current = null
  }, [id])
  useEffect(() => {
    if (!id || cursor === undefined || !attention || cursor < attention.completed) return
    let frame = 0
    function acknowledge() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!id || !attention || cursor === undefined || document.hidden || !document.hasFocus()) return
        const entering = opened.current !== id
        opened.current = id
        if (attention.unread && (!attention.manual || entering))
          void mark(id, entering && attention.manual ? 'read' : 'seen', cursor)
      })
    }
    acknowledge()
    window.addEventListener('focus', acknowledge)
    document.addEventListener('visibilitychange', acknowledge)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('focus', acknowledge)
      document.removeEventListener('visibilitychange', acknowledge)
    }
  }, [id, cursor, attention, mark])
}
