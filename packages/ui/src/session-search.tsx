import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { ArrowLeft, ArrowUpRight, BriefcaseBusiness, MessageSquare, Search } from 'lucide-react'
import type {
  HistoryTextPage,
  SessionSummary,
  Workspace,
  WorkspaceHistoryHit,
  WorkspaceHistoryResults,
} from '@lohu/protocol'
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/input-group.js'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/select.js'
import { Alert } from './layout.js'
import { useLocale } from './locale.js'
import { Button, Dialog } from './primitives.js'

export interface SessionSearchService {
  find(
    params: { query: string; workspaceId?: string; skip: number },
    signal: AbortSignal,
  ): Promise<WorkspaceHistoryResults>
  read(
    params: Pick<WorkspaceHistoryHit, 'session_id' | 'run_id' | 'event' | 'offset'> & {
      workspaceId?: string
    },
    signal: AbortSignal,
  ): Promise<HistoryTextPage>
}

interface SearchProps {
  items: SessionSummary[]
  workspaces?: Workspace[]
  defaultWorkspaceId?: string
  service?: SessionSearchService
  onSelect: (item: SessionSummary) => void
}

export function SessionSearchDialog({
  open,
  onOpenChange,
  finalFocus,
  ...props
}: SearchProps & {
  open: boolean
  onOpenChange: (open: boolean) => void
  finalFocus?: ComponentProps<typeof Dialog>['finalFocus']
}) {
  const { t } = useLocale()
  const input = useRef<HTMLInputElement>(null)
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('globalSearch')}
      className="ha-session-search"
      initialFocus={input}
      finalFocus={finalFocus}
    >
      <SearchBody {...props} input={input} />
    </Dialog>
  )
}

function SearchBody({
  items,
  workspaces,
  defaultWorkspaceId,
  service,
  onSelect,
  input,
}: SearchProps & { input: RefObject<HTMLInputElement | null> }) {
  const { t } = useLocale()
  const [value, setValue] = useState('')
  const [scope, setScope] = useState('')
  const [preview, setPreview] = useState<WorkspaceHistoryHit>()
  const results = useRef<HTMLDivElement>(null)
  const lastMatch = useRef<HTMLButtonElement | null>(null)
  const query = value.trim()
  const projects = useMemo(
    () => new Map(workspaces?.filter((w) => !w.parentId).map((w) => [w.id, w.name])),
    [workspaces],
  )
  const options = [
    { value: '', label: t('allWorkspaces') },
    ...Array.from(projects, ([value, label]) => ({
      value,
      label: value === defaultWorkspaceId ? t('defaultWorkspace') : label,
    })),
    ...(items.some((item) => item.ungrouped) ? [{ value: 'ungrouped', label: t('ungrouped') }] : []),
  ]
  const workspaceId = options.some((o) => o.value === scope) ? scope || undefined : undefined
  const directory = useMemo(() => {
    const rows = new Map<string, Entry>()
    for (const item of items) {
      const project = item.ungrouped
        ? 'ungrouped'
        : item.workspaceId && projects.has(item.workspaceId)
          ? item.workspaceId
          : defaultWorkspaceId
      if (workspaceId && workspaceId !== project) continue
      const workspace =
        project === 'ungrouped'
          ? t('ungrouped')
          : project === defaultWorkspaceId
            ? t('defaultWorkspace')
            : projects.get(project ?? '')
      rows.set(item.id, { item, workspace })
    }
    return rows
  }, [items, projects, workspaceId, defaultWorkspaceId, t])
  const titles = useMemo(() => {
    const needle = query.toLowerCase()
    return Array.from(directory.values())
      .filter(({ item }) => (needle ? item.title.toLowerCase().includes(needle) : !item.archived))
      .sort((a, b) => (b.item.updatedAt ?? 0) - (a.item.updatedAt ?? 0))
  }, [query, directory])
  useLayoutEffect(() => {
    if (preview || !lastMatch.current) return
    const match = lastMatch.current
    lastMatch.current = null
    if (match.isConnected) match.focus()
    else input.current?.focus()
  }, [preview, input])
  function back() {
    setPreview(undefined)
  }
  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) return
    const target = event.currentTarget
    if (event.key === 'Escape' && (preview || (target === input.current && value))) {
      event.preventDefault()
      event.stopPropagation()
      if (preview) back()
      else setValue('')
      return
    }
    if (preview || !['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return
    const rows = Array.from(results.current?.querySelectorAll<HTMLButtonElement>('.ha-search-match') ?? [])
    if (event.key === 'Enter' && target === input.current) {
      event.preventDefault()
      rows[0]?.click()
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const index = rows.findIndex((row) => row === target)
      if (event.key === 'ArrowUp' && index <= 0) input.current?.focus()
      else rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }
  const placeholder = t(service ? 'searchSessionText' : 'searchSessionTitle')
  return (
    <div className="ha-search-body">
      <div className="ha-search-controls" hidden={!!preview}>
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            ref={input}
            maxLength={8000}
            aria-label={placeholder}
            placeholder={placeholder}
            value={value}
            onKeyDown={keyDown}
            onChange={(e) => setValue(e.target.value)}
          />
        </InputGroup>
        {options.length > 1 && (
          <Select
            items={options}
            modal={false}
            value={workspaceId ?? ''}
            onValueChange={(next) => {
              if (next !== null) setScope(next)
            }}
          >
            <SelectTrigger aria-label={t('searchWorkspace')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="ha-search-scopes">
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <div
        key={JSON.stringify([workspaceId, query])}
        className="ha-search-results"
        ref={results}
        hidden={!!preview}
      >
        <Matches
          titles={titles}
          results={results}
          directory={directory}
          query={query}
          workspaceId={workspaceId}
          service={service}
          onSelect={onSelect}
          onKeyDown={keyDown}
          onRead={(hit, button) => {
            lastMatch.current = button
            setPreview(hit)
          }}
        />
      </div>
      {preview && service && (
        <Original
          hit={preview}
          service={service}
          workspaceId={workspaceId}
          back={back}
          query={query}
          onKeyDown={keyDown}
        />
      )}
    </div>
  )
}

function Highlight({ text, query }: { text: string; query: string }) {
  const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1
  if (start < 0) return text
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, start + query.length)}</mark>
      {text.slice(start + query.length)}
    </>
  )
}

type Entry = { item: SessionSummary; workspace?: string }

function Matches({
  titles,
  results,
  directory,
  query,
  workspaceId,
  service,
  onSelect,
  onKeyDown,
  onRead,
}: {
  titles: Entry[]
  results: RefObject<HTMLDivElement | null>
  directory: Map<string, Entry>
  query: string
  workspaceId?: string
  service?: SessionSearchService
  onSelect: SearchProps['onSelect']
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onRead: (hit: WorkspaceHistoryHit, button: HTMLButtonElement) => void
}) {
  const { t, errorText } = useLocale()
  const [limit, setLimit] = useState(5)
  const [skip, setSkip] = useState(0)
  const [result, setResult] = useState<WorkspaceHistoryResults>()
  const [error, setError] = useState<unknown>()
  useEffect(() => {
    if (!query || !service) return
    const ctrl = new AbortController()
    const timer = setTimeout(
      () => {
        service
          .find({ query, workspaceId, skip }, ctrl.signal)
          .then((data) => {
            if (!ctrl.signal.aborted) setResult(data)
          })
          .catch((reason) => {
            if (!ctrl.signal.aborted) setError(reason)
          })
      },
      skip ? 0 : 200,
    )
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [query, workspaceId, service, skip])
  const loading = Boolean(query && service && !result && error === undefined)
  function showPage(next: number) {
    setResult(undefined)
    setSkip(next)
    results.current?.scrollTo(0, 0)
  }
  const visibleTitles = titles.slice(0, limit)
  const titled = new Set(visibleTitles.map(({ item }) => item.id))
  const bySession = new Map<Entry, WorkspaceHistoryHit[]>()
  for (const hit of result?.hits ?? []) {
    const entry = directory.get(hit.session_id)
    if (!entry) continue
    // A short initial prompt is also the default title. Offer one destination for it.
    if (
      titled.has(hit.session_id) &&
      hit.kind === 'user' &&
      hit.offset === 0 &&
      hit.excerpt === entry.item.title
    )
      continue
    const hits = bySession.get(entry)
    if (hits) hits.push(hit)
    else bySession.set(entry, [hit])
  }
  const messageMatches = Array.from(bySession.keys()).filter(({ item }) => !titled.has(item.id))
  function match(entry: Entry) {
    const { item, workspace } = entry
    const Icon = item.mode === 'work' || item.work ? BriefcaseBusiness : MessageSquare
    const header = (
      <>
        <Icon size={16} aria-hidden="true" />
        <strong>
          <Highlight text={item.title} query={query} />
        </strong>
        <small>{[item.archived && t('archivedSessions'), workspace].filter(Boolean).join(' · ')}</small>
      </>
    )
    const hasTitle = titled.has(item.id)
    return (
      <div key={item.id} className="ha-search-session">
        {hasTitle && (
          <button
            type="button"
            className="ha-search-match"
            onKeyDown={onKeyDown}
            onClick={() => onSelect(item)}
          >
            {header}
          </button>
        )}
        {bySession.get(entry)?.map((hit, index) => {
          const showTitle = !hasTitle && index === 0
          return (
            <button
              key={hit.run_id + '-' + hit.event}
              type="button"
              className="ha-search-match"
              onKeyDown={onKeyDown}
              onClick={(event) => onRead(hit, event.currentTarget)}
            >
              {showTitle ? header : <span className="ha-sr-only">{item.title}</span>}
              <span className="ha-search-snippet">
                {hit.tool && <b>{hit.tool} · </b>}
                <Highlight text={hit.excerpt} query={query} />
              </span>
            </button>
          )
        })}
      </div>
    )
  }
  return (
    <>
      {titles.length > 0 && (
        <section>
          <h3>{t(query ? 'searchTitles' : 'sortByRecent')}</h3>
          {visibleTitles.map(match)}
          {query && titles.length > limit && (
            <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 10)}>
              {t('searchMoreTitles')}
            </Button>
          )}
        </section>
      )}
      <section>
        {messageMatches.length > 0 && <h3>{t('searchMessages')}</h3>}
        {messageMatches.map(match)}
        {loading && <output>{t('historyLoading')}</output>}
        {error !== undefined ? (
          <Alert>{errorText(error)}</Alert>
        ) : (
          !titles.length &&
          !loading &&
          !messageMatches.length && <output>{t(query ? 'noHistoryMatches' : 'searchEmpty')}</output>
        )}
        {result && <Pages previous={result.previous_skip} next={result.next_skip} onPage={showPage} />}
      </section>
    </>
  )
}

function Pages({
  previous,
  next,
  onPage,
}: {
  previous?: number
  next?: number
  onPage: (page: number) => void
}) {
  const { t } = useLocale()
  if (previous === undefined && next === undefined) return null
  return (
    <div className="ha-search-pages">
      {previous !== undefined && (
        <Button size="sm" variant="outline" onClick={() => onPage(previous)}>
          {t('filePrevPage')}
        </Button>
      )}
      {next !== undefined && (
        <Button size="sm" variant="outline" onClick={() => onPage(next)}>
          {t('fileNextPage')}
        </Button>
      )}
    </div>
  )
}

function Original({
  hit,
  workspaceId,
  service,
  back,
  onKeyDown,
  query,
}: {
  hit: WorkspaceHistoryHit
  workspaceId?: string
  service: SessionSearchService
  back: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  query: string
}) {
  const { t, errorText } = useLocale()
  const [offset, setOffset] = useState(hit.offset)
  const [page, setPage] = useState<HistoryTextPage>()
  const [error, setError] = useState<unknown>()
  const backButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    backButton.current?.focus()
  }, [])
  useEffect(() => {
    const ctrl = new AbortController()
    const { session_id, run_id, event } = hit
    service
      .read({ session_id, run_id, event, offset, workspaceId }, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setPage(data)
      })
      .catch((reason) => {
        if (!ctrl.signal.aborted) setError(reason)
      })
    return () => ctrl.abort()
  }, [hit, service, workspaceId, offset])
  return (
    <section className="ha-search-original">
      <div>
        <Button ref={backButton} onKeyDown={onKeyDown} variant="ghost" size="sm" onClick={back}>
          <ArrowLeft />
          {t('historyBack')}
        </Button>
        <a
          href={'?mode=' + hit.mode + '&session=' + hit.session_id + '#run-' + hit.run_id}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('historyOpenSession')}
          <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div>
      <strong>{hit.title}</strong>
      {error !== undefined ? (
        <Alert>{errorText(error)}</Alert>
      ) : page ? (
        <>
          <pre>
            <Highlight text={page.text} query={query} />
          </pre>
          <Pages
            previous={page.previous_offset}
            next={page.next_offset}
            onPage={(next) => {
              setPage(undefined)
              setOffset(next)
            }}
          />
        </>
      ) : (
        <output>{t('historyLoading')}</output>
      )}
    </section>
  )
}
