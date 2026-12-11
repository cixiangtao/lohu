import { useEffect, useState } from 'react'
import type { ContextAnalysis, ContextPreviewRequest } from '@lohu/protocol'
import type { ContextPreviewState } from '@lohu/ui'
import { api } from './api'

const typingDelay = 300

/** Refreshes the local preview when its draft or completed transcript changes. */
export function useContextPreview({
  mode,
  model,
  prompt,
  sessionId,
  workspaceId,
  beforeRunId,
  enabled,
  lastCompletedRun,
  extensionsRevision,
}: Omit<ContextPreviewRequest, 'model'> & {
  model: string | null
  enabled: boolean
  lastCompletedRun?: string
  extensionsRevision?: number
}) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ key: string; state: ContextPreviewState }>()
  const key = JSON.stringify([
    mode,
    model,
    prompt,
    sessionId,
    workspaceId,
    beforeRunId,
    lastCompletedRun,
    extensionsRevision,
    attempt,
    enabled,
  ])

  useEffect(() => {
    if (!model || !enabled) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const request: ContextPreviewRequest = { mode, model, prompt, sessionId, workspaceId, beforeRunId }
      void api<ContextAnalysis | null>('context', request, controller.signal)
        .then((analysis) => {
          if (!controller.signal.aborted) {
            setResult({ key, state: analysis ? { status: 'ready', analysis } : { status: 'unavailable' } })
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ key, state: { status: 'error' } })
        })
    }, typingDelay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [key, enabled, mode, model, prompt, sessionId, workspaceId, beforeRunId])

  const state: ContextPreviewState = !model
    ? { status: 'local' }
    : enabled && result?.key === key
      ? result.state
      : { status: 'loading' }
  return { state, retry: () => setAttempt((count) => count + 1) }
}
