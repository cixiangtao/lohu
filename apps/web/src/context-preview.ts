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
  compactedThrough,
  extensionsRevision,
  modelSettingsRevision,
  writableDirectories,
  draftGoal,
  goalRevision,
}: Omit<ContextPreviewRequest, 'model'> & {
  model: string | null
  enabled: boolean
  lastCompletedRun?: string
  compactedThrough?: string
  extensionsRevision?: number
  modelSettingsRevision?: string
  goalRevision?: string
}) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ scope: string; prompt: string; state: ContextPreviewState }>()
  // Only draft edits may reuse an earlier estimate while the next one is pending.
  const scope = JSON.stringify([
    mode,
    model,
    sessionId,
    workspaceId,
    beforeRunId,
    lastCompletedRun,
    compactedThrough,
    extensionsRevision,
    modelSettingsRevision,
    writableDirectories,
    draftGoal,
    goalRevision,
    attempt,
  ])

  useEffect(() => {
    if (!model || !enabled) return
    const controller = new AbortController()
    const settle = (state: ContextPreviewState) => {
      if (!controller.signal.aborted) setResult({ scope, prompt, state })
    }
    const timer = setTimeout(() => {
      const request: ContextPreviewRequest = {
        mode,
        model,
        prompt,
        sessionId,
        workspaceId,
        beforeRunId,
        writableDirectories: sessionId ? undefined : writableDirectories,
        draftGoal,
      }
      void api<ContextAnalysis | null>('context', request, controller.signal)
        .then((analysis) => settle(analysis ? { status: 'ready', analysis } : { status: 'unavailable' }))
        .catch(() => settle({ status: 'error' }))
    }, typingDelay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [
    scope,
    enabled,
    mode,
    model,
    prompt,
    sessionId,
    workspaceId,
    beforeRunId,
    writableDirectories,
    draftGoal,
  ])

  let state: ContextPreviewState = { status: 'loading' }
  if (!model) state = { status: 'local' }
  else if (enabled && result?.scope === scope) {
    if (result.prompt === prompt) state = result.state
    else if (result.state.status === 'ready') state = { ...result.state, refreshing: true }
  }
  return { state, retry: () => setAttempt((count) => count + 1) }
}
