import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, useLocale } from '@lohu/ui'
import type { HistoryTextPage, WorkspaceHistoryHit, WorkspaceHistoryResults } from '@lohu/protocol'
import { api } from './api'

export function ProjectHistoryPanel({ sessionId }: { sessionId: string }) {
  const { t, errorText } = useLocale()
  const [draft, setDraft] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [results, setResults] = useState<WorkspaceHistoryResults>()
  const [hit, setHit] = useState<WorkspaceHistoryHit>()
  const [page, setPage] = useState<HistoryTextPage>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function load<T>(body: unknown, accept: (value: T) => void) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError(undefined)
    try {
      const value = await api<T>('sessions/' + sessionId + '/history', body, controller.signal)
      if (!controller.signal.aborted) accept(value)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function find(query: string, skip = 0) {
    setSubmitted(query)
    setResults(undefined)
    setHit(undefined)
    void load<WorkspaceHistoryResults>({ query, skip }, setResults)
  }
  function read(selected: WorkspaceHistoryHit, offset: number) {
    setHit(selected)
    setPage(undefined)
    const { session_id, run_id, event } = selected
    void load<HistoryTextPage>({ session_id, run_id, event, offset }, setPage)
  }
  function back() {
    request.current?.abort()
    setHit(undefined)
    setBusy(false)
    setError(undefined)
  }
  return (
    <section className="ha-project-history">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (draft.trim()) find(draft.trim())
        }}
      >
        <label htmlFor={'history-' + sessionId}>{t('workspaceHistorySearch')}</label>
        <div>
          <Input
            id={'history-' + sessionId}
            type="search"
            value={draft}
            maxLength={8000}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button size="sm" type="submit" disabled={!draft.trim()}>
            {t('historyFind')}
          </Button>
        </div>
      </form>
      {error !== undefined && <Alert>{errorText(error)}</Alert>}
      {busy && <output>{t('historyLoading')}</output>}
      {hit ? (
        <div className="ha-history-original">
          <div className="ha-history-actions">
            <Button size="sm" variant="ghost" onClick={back}>
              {t('historyBack')}
            </Button>
            <a
              href={'?mode=' + hit.mode + '&session=' + hit.session_id + '#run-' + hit.run_id}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('historyOpenSession')}
            </a>
          </div>
          <strong>{hit.title}</strong>
          {page && (
            <>
              <pre>{page.text}</pre>
              <div className="ha-history-actions">
                {page.previous_offset !== undefined && (
                  <Button size="sm" variant="outline" onClick={() => read(hit, page.previous_offset!)}>
                    {t('filePrevPage')}
                  </Button>
                )}
                {page.next_offset !== undefined && (
                  <Button size="sm" variant="outline" onClick={() => read(hit, page.next_offset!)}>
                    {t('fileNextPage')}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        results && (
          <>
            {results.hits.length ? (
              <ul>
                {results.hits.map((item) => (
                  <li key={item.run_id + '-' + item.event}>
                    <button type="button" onClick={() => read(item, item.offset)}>
                      <strong>{item.title || t(item.mode === 'work' ? 'workTask' : 'conversation')}</strong>
                      <span>{item.excerpt}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <output>{t('noHistoryMatches')}</output>
            )}
            <div className="ha-history-actions">
              {results.previous_skip !== undefined && (
                <Button size="sm" variant="outline" onClick={() => find(submitted, results.previous_skip)}>
                  {t('filePrevPage')}
                </Button>
              )}
              {results.next_skip !== undefined && (
                <Button size="sm" variant="outline" onClick={() => find(submitted, results.next_skip)}>
                  {t('fileNextPage')}
                </Button>
              )}
            </div>
          </>
        )
      )}
    </section>
  )
}
