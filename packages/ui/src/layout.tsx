import { useLocale, type UiCopy } from './locale.js'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from 'react'
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  BriefcaseBusiness,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Folder,
  MessageSquare,
  Mail,
  MailOpen,
  Menu,
  MessageSquareText,
  PanelLeftClose,
  PanelRight,
  Pin,
  Search,
  SquarePen,
  X,
} from 'lucide-react'
import type { Mode, SessionAction, SessionSummary, Workspace } from '@lohu/protocol'
import {
  DirectoryActions,
  ViewOptions,
  WorkspaceActions,
  type SessionView,
  type WorkspaceChangeHandler,
} from './session-actions.js'
import { useListDrag } from './hooks/use-list-drag.js'
import { useMediaQuery } from './hooks/use-media-query.js'
import { Alert as AlertRoot, AlertDescription } from './components/alert.js'
import { ToggleGroup, ToggleGroupItem } from './components/toggle-group.js'
import { BrandMark, Button, Dialog, IconButton, Tooltip } from './primitives.js'

interface HistoryControls {
  pinned: boolean
  canPin: boolean
  togglePin: () => void
  close: () => void
}

const OpenHistoryContext = createContext<(() => void) | null>(null)
const HistoryContext = createContext<HistoryControls | null>(null)

export function SchedulesButton(props: ComponentProps<typeof Button>) {
  const { t } = useLocale()
  return (
    <Button variant="ghost" aria-label={t('schedules')} {...props}>
      <CalendarDays aria-hidden="true" />
      <span>{t('schedules')}</span>
    </Button>
  )
}

function byActivity(a: SessionSummary, b: SessionSummary) {
  return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
}

export function RecentSessions({
  items,
  mode,
  onSelect,
}: {
  items: SessionSummary[]
  mode: Mode
  onSelect: (id: string) => void
}) {
  const { t, locale } = useLocale()
  const openHistory = useContext(OpenHistoryContext)
  const [today] = useState(() => new Date().toDateString())
  const rows = useMemo(
    () =>
      items
        .filter((item) => !item.archived)
        .sort(byActivity)
        .slice(0, 3),
    [items],
  )
  if (!rows.length) return null
  return (
    <section className="ha-home-history">
      <header>
        <h2>{t(mode === 'work' ? 'recentWork' : 'recentChats')}</h2>
        {openHistory && (
          <Button variant="ghost" size="sm" onClick={openHistory}>
            {t(mode === 'work' ? 'allWork' : 'allChats')}
            <ChevronRight aria-hidden="true" />
          </Button>
        )}
      </header>
      {rows.map((item) => {
        const Icon = item.pinned ? Pin : mode === 'work' ? BriefcaseBusiness : MessageSquare
        const date = item.updatedAt ? new Date(item.updatedAt) : undefined
        return (
          <Button key={item.id} variant="ghost" onClick={() => onSelect(item.id)} title={item.title}>
            <Icon aria-hidden="true" />
            <span>{item.title}</span>
            {item.attention?.unread && <i className="ha-dot" aria-label={t('unreadNotice')} />}
            {date && (
              <time dateTime={date.toISOString()}>
                {date.toDateString() === today
                  ? date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
                  : date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}
              </time>
            )}
          </Button>
        )
      })}
    </section>
  )
}

export function Navigation({
  children,
  onNew,
  onSearch,
  footer,
  workspace,
  workspacePath,
  mode = 'chat',
}: {
  children: ReactNode
  onNew: () => void
  onSearch?: () => void
  footer?: ReactNode
  workspace?: string
  workspacePath?: string
  mode?: Mode
}) {
  const { t } = useLocale()
  const panel = useContext(HistoryContext)
  return (
    <div className="ha-nav">
      <div className="ha-nav-body">
        {!panel && (
          <Button className="ha-new" onClick={onNew}>
            <SquarePen data-icon="inline-start" />
            {mode === 'work' ? t('newWork') : t('newConversation')}
          </Button>
        )}
        {!panel && onSearch && (
          <Button variant="ghost" className="ha-search-entry" onClick={onSearch}>
            <Search aria-hidden="true" />
            {t('globalSearch')}
          </Button>
        )}
        {workspace && (
          <div className="ha-nav-workspace" title={workspacePath ?? t('workspaceName', { workspace })}>
            <Folder size={17} aria-hidden="true" />
            <div>
              <span>{t('workspace')}</span>
              <strong>{workspace}</strong>
            </div>
          </div>
        )}
        {children}
      </div>
      {!panel && footer && <div className="ha-nav-foot">{footer}</div>}
    </div>
  )
}

interface RecordGroup {
  key: string
  title?: string
  workspace?: Workspace
  items: SessionSummary[]
}

function recordGroups(
  t: UiCopy,
  items: SessionSummary[],
  workspaces?: Workspace[],
  defaultWorkspaceId?: string,
  view?: SessionView,
): RecordGroup[] {
  if (view?.flat || !workspaces || !defaultWorkspaceId) return [{ key: 'all', items }]

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const recent = new Date(today)
  recent.setDate(today.getDate() - 6)
  const dates = view?.manual
    ? [{ key: 'default', title: t('defaultWorkspace'), since: -Infinity, items: [] as SessionSummary[] }]
    : [
        { key: 'today', title: t('today'), since: today.getTime(), items: [] as SessionSummary[] },
        {
          key: 'yesterday',
          title: t('yesterday'),
          since: yesterday.getTime(),
          items: [] as SessionSummary[],
        },
        { key: 'recent', title: t('recent'), since: recent.getTime(), items: [] as SessionSummary[] },
        { key: 'earlier', title: t('earlier'), since: -Infinity, items: [] as SessionSummary[] },
      ]
  const byWorkspace = new Map<string, RecordGroup>()
  for (const workspace of workspaces) {
    if (workspace.id !== defaultWorkspaceId && !workspace.parentId)
      byWorkspace.set(workspace.id, { key: workspace.id, title: workspace.name, workspace, items: [] })
  }
  const ungrouped: RecordGroup = { key: 'ungrouped', title: t('ungrouped'), items: [] }
  for (const item of items) {
    const group = item.workspaceId ? byWorkspace.get(item.workspaceId) : undefined
    if (group) group.items.push(item)
    else if (item.ungrouped) ungrouped.items.push(item)
    else dates.find(({ since }) => (item.updatedAt ?? -Infinity) >= since)?.items.push(item)
  }
  return [...byWorkspace.values(), ungrouped, ...dates].filter(({ items }) => items.length)
}

/** Lists mode-specific history by workspace, with calendar buckets for the default workspace. */
export function SessionList({
  items,
  selected,
  onSelect,
  onMark,
  onOrganize,
  onWorkspaceChange,
  view,
  mode = 'chat',
  workspaces,
  defaultWorkspaceId,
  presentation = 'sidebar',
}: {
  items: SessionSummary[]
  selected?: string
  onSelect: (id: string) => void
  onMark?: (item: SessionSummary) => void
  onOrganize?: (id: string, change: SessionAction) => Promise<void>
  onWorkspaceChange?: WorkspaceChangeHandler
  view?: SessionView
  mode?: Mode
  workspaces?: Workspace[]
  defaultWorkspaceId?: string
  presentation?: 'sidebar' | 'queue'
}) {
  const { t, errorText } = useLocale()
  const panel = useContext(HistoryContext)
  const [folded, setFolded] = useState<Set<string>>(() => new Set())
  const [archived, setArchived] = useState(false)
  const filtered = items.filter((item) => !!item.archived === archived)
  const pinned = filtered.filter((item) => item.pinned)
  const groups = recordGroups(
    t,
    filtered.filter((item) => !item.pinned),
    workspaces,
    defaultWorkspaceId,
    view,
  )
  if (pinned.length) groups.unshift({ key: 'pinned', title: t('pinned'), items: pinned })
  const heading = t(archived ? 'archivedSessions' : mode === 'work' ? 'workHistory' : 'chatHistory')
  const archiveLabel = t(archived ? 'exitArchive' : 'viewArchive')
  const move = archived ? undefined : view?.move
  const drag = useListDrag(move)
  const [moveError, setMoveError] = useState<unknown>()
  const projects = groups.flatMap((group) => (group.workspace ? [group.workspace] : []))
  const dragProject = useListDrag(
    onWorkspaceChange && !archived
      ? (source, target, after) => {
          setMoveError(undefined)
          void onWorkspaceChange(source, { action: 'move', target, after }).catch(setMoveError)
        }
      : undefined,
  )
  return (
    <div className="ha-session-list" data-presentation={presentation}>
      <div className="ha-session-header">
        <div className="ha-session-heading">
          <h2>{heading}</h2>
          {view && <ViewOptions view={view} />}
          {onOrganize && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={archiveLabel}
              title={archiveLabel}
              onClick={() => setArchived(!archived)}
            >
              {archived ? <ArrowLeft /> : <Archive />}
            </Button>
          )}
          {panel?.canPin && (
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={t(panel.pinned ? 'unpinNavigation' : 'pinNavigation')}
              title={t(panel.pinned ? 'unpinNavigation' : 'pinNavigation')}
              aria-pressed={panel.pinned}
              onClick={panel.togglePin}
            >
              <Pin />
            </IconButton>
          )}
          {panel && (
            <IconButton variant="ghost" size="icon-sm" label={t('close')} onClick={panel.close}>
              <X />
            </IconButton>
          )}
        </div>
      </div>
      <nav aria-label={heading}>
        {moveError !== undefined && <Alert>{errorText(moveError)}</Alert>}
        {groups.map((group) => (
          <div className="ha-history-group" key={group.key}>
            {group.title && (
              <div
                className="ha-project-heading"
                {...(group.workspace && dragProject(group.key, 'workspaces', projects))}
              >
                <h3 title={group.workspace?.directory}>
                  <button
                    type="button"
                    aria-expanded={!folded.has(group.key)}
                    onClick={() => {
                      const next = new Set(folded)
                      if (next.has(group.key)) next.delete(group.key)
                      else next.add(group.key)
                      setFolded(next)
                    }}
                  >
                    {group.workspace && <Folder size={13} aria-hidden="true" />}
                    <span>{group.title}</span>
                    <ChevronDown size={13} aria-hidden="true" />
                  </button>
                </h3>
                {group.workspace && onWorkspaceChange && (
                  <WorkspaceActions
                    workspace={group.workspace}
                    siblings={archived ? [] : projects}
                    onChange={onWorkspaceChange}
                  />
                )}
              </div>
            )}
            {!folded.has(group.key) &&
              group.items.map((item, index) => (
                <div className="ha-session-row" key={item.id} {...drag(item.id, group.key, group.items)}>
                  <Button
                    variant="ghost"
                    title={item.title}
                    aria-current={selected === item.id ? 'page' : undefined}
                    className="ha-session"
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                      const list = event.currentTarget.closest('.ha-session-list')
                      if (!list) return
                      const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('.ha-session'))
                      const index = rows.indexOf(event.currentTarget)
                      event.preventDefault()
                      rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
                    }}
                    onClick={() => onSelect(item.id)}
                  >
                    {item.mode === 'work' || item.work ? (
                      <BriefcaseBusiness data-icon="inline-start" aria-label={t('workTask')} />
                    ) : (
                      <MessageSquare data-icon="inline-start" aria-hidden="true" />
                    )}
                    <span>
                      {item.branch && t(item.branch.kind === 'side' ? 'sideChat' : 'branchChat') + ' · '}
                      {item.title}
                    </span>
                    {item.attention?.waiting ? (
                      <small className="ha-session-waiting">
                        {t(
                          (
                            {
                              approval: 'awaitingApproval',
                              question: 'awaitingReply',
                              plan: 'awaitingReview',
                            } as const
                          )[item.attention.waiting],
                        )}
                      </small>
                    ) : (
                      item.status === 'running' && (
                        <>
                          <i className="ha-dot" aria-hidden="true" />
                          <span className="ha-sr-only">{t('running')}</span>
                        </>
                      )
                    )}
                  </Button>
                  {onMark && item.attention && !item.archived && (
                    <Button
                      className="ha-session-read"
                      variant="ghost"
                      size="icon-sm"
                      data-unread={item.attention.unread || undefined}
                      data-failed={item.attention.failed || undefined}
                      title={
                        (item.attention.unread
                          ? (item.attention.failed ? t('unreadFailure') : t('unreadNotice')) + ' · '
                          : '') + t(item.attention.unread ? 'markRead' : 'markUnread')
                      }
                      aria-label={t(item.attention.unread ? 'markRead' : 'markUnread') + ' · ' + item.title}
                      onClick={() => onMark(item)}
                    >
                      {item.attention.unread ? <Mail /> : <MailOpen />}
                    </Button>
                  )}
                  {onOrganize && (
                    <DirectoryActions
                      item={item}
                      onOrganize={onOrganize}
                      moveUp={
                        move && index > 0 ? () => move(item.id, group.items[index - 1].id, false) : undefined
                      }
                      moveDown={
                        move && index + 1 < group.items.length
                          ? () => move(item.id, group.items[index + 1].id, true)
                          : undefined
                      }
                    />
                  )}
                </div>
              ))}
          </div>
        ))}
        {!filtered.length && (
          <p className="ha-muted">
            {t(archived ? 'archivedEmpty' : mode === 'work' ? 'workHistoryEmpty' : 'chatHistoryEmpty')}
          </p>
        )}
      </nav>
    </div>
  )
}

/** Switches between the conversation and task workspaces. */
export function ModeSwitch({
  mode,
  workEnabled = true,
  onChange,
}: {
  mode: Mode
  workEnabled?: boolean
  onChange: (mode: Mode) => void
}) {
  const { t } = useLocale()
  return (
    <nav className="ha-mode-switch" aria-label={t('workMode')}>
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={0}
        value={[mode]}
        onValueChange={([next]) => {
          if (next === 'chat' || next === 'work') onChange(next)
        }}
      >
        <ToggleGroupItem value="chat">
          <MessageSquare aria-hidden="true" />
          Chat
        </ToggleGroupItem>
        <ToggleGroupItem value="work" disabled={!workEnabled}>
          <BriefcaseBusiness aria-hidden="true" />
          Work
        </ToggleGroupItem>
      </ToggleGroup>
    </nav>
  )
}

export function SplitLayout({
  embedded,
  mode = 'chat',
  unread,
  navigation,
  modeSwitch,
  actions,
  home = false,
  onHome,
  onSearch,
  detail,
  children,
  workspace,
  workspacePath,
  title,
  detailOpen,
  onDetailChange,
  navOpen,
  onNavChange,
  navigationToggleRef,
  restoreNavigationFocus = true,
}: {
  embedded?: boolean
  mode?: Mode
  unread?: boolean
  navigation: ReactNode
  modeSwitch?: ReactNode
  actions?: ReactNode
  home?: boolean
  onHome?: () => void
  onSearch?: () => void
  detail: ReactNode
  children: ReactNode
  workspace?: string
  workspacePath?: string
  title: string
  detailOpen: boolean
  onDetailChange: (open: boolean) => void
  navOpen: boolean
  onNavChange: (open: boolean) => void
  navigationToggleRef?: Ref<HTMLButtonElement>
  restoreNavigationFocus?: boolean
}) {
  const { t } = useLocale()
  const mobile = useMediaQuery('(max-width: 719px)')
  const dockDetails = useMediaQuery('(min-width: 1080px)')
  const canPin = useMediaQuery(detailOpen && dockDetails ? '(min-width: 1200px)' : '(min-width: 900px)')
  const [pin, setPin] = useState(false)
  const sidebar = useRef<HTMLElement>(null)
  const pinned = pin && canPin
  const visible = navOpen || pinned
  const navLabel = visible ? t('closeNavigation') : t('openNavigation')
  const newLabel = t(mode === 'work' ? 'newWork' : 'newConversation')
  const searchLabel = t('globalSearch')
  const closeHistory = useCallback(() => {
    setPin(false)
    onNavChange(false)
    sidebar.current?.querySelector<HTMLButtonElement>('.ha-rail [aria-controls]')?.focus()
  }, [onNavChange])
  useEffect(() => {
    if (embedded) return
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector('[role="dialog"]:not([hidden])')
      )
        return
      if (onSearch && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        onSearch()
      } else if (!mobile && event.key === 'Escape' && visible && !pinned) {
        event.preventDefault()
        closeHistory()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [mobile, embedded, visible, pinned, closeHistory, onSearch])
  const detailLabel = detailOpen ? t('closeRunDetails') : t('openRunDetails')
  const detailId = useId()
  const navId = useId()
  if (embedded)
    return (
      <main className="ha-side-main">
        {children}
        <Dialog title={t('runDetails')} open={detailOpen} onOpenChange={onDetailChange}>
          {detail}
        </Dialog>
      </main>
    )

  return (
    <div
      className="ha-layout"
      data-home={home || undefined}
      data-navigation={mobile ? 'hidden' : pinned ? 'pinned' : visible ? 'floating' : 'rail'}
      onPointerDownCapture={(e) => {
        if (
          !mobile &&
          navOpen &&
          !pinned &&
          e.target instanceof Node &&
          e.currentTarget.contains(e.target) &&
          !sidebar.current?.contains(e.target)
        )
          onNavChange(false)
      }}
    >
      {!mobile && (
        <aside ref={sidebar} className="ha-desktop-nav" aria-label={t('conversationNavigation')}>
          <div className="ha-rail">
            {onHome && (
              <Tooltip label={newLabel} side="right">
                <IconButton className="ha-new" label={newLabel} onClick={onHome}>
                  <SquarePen />
                </IconButton>
              </Tooltip>
            )}
            <Tooltip label={navLabel} side="right">
              <IconButton
                ref={navigationToggleRef}
                variant="ghost"
                label={navLabel}
                data-unread={unread || undefined}
                aria-controls={navId}
                aria-expanded={visible}
                onClick={() => (visible ? closeHistory() : onNavChange(true))}
              >
                {visible ? <PanelLeftClose /> : <MessageSquareText />}
              </IconButton>
            </Tooltip>
            {onSearch && (
              <Tooltip label={searchLabel} side="right">
                <IconButton
                  variant="ghost"
                  label={searchLabel}
                  aria-keyshortcuts="Control+K Meta+K"
                  aria-haspopup="dialog"
                  onClick={onSearch}
                >
                  <Search />
                </IconButton>
              </Tooltip>
            )}
            <div className="ha-rail-foot">{actions}</div>
          </div>
          <div className="ha-history-panel" id={navId} hidden={!visible}>
            {visible && (
              <HistoryContext.Provider
                value={{
                  pinned,
                  canPin,
                  close: closeHistory,
                  togglePin: () => {
                    setPin(!pinned)
                    onNavChange(pinned)
                  },
                }}
              >
                {navigation}
              </HistoryContext.Provider>
            )}
          </div>
        </aside>
      )}
      <header className="ha-bar">
        <div className="ha-bar-nav">
          {mobile && (
            <Dialog
              title={t('conversationNavigation')}
              side="left"
              open={navOpen}
              onOpenChange={onNavChange}
              finalFocus={restoreNavigationFocus ? undefined : false}
              trigger={
                <IconButton
                  ref={navigationToggleRef}
                  data-unread={unread || undefined}
                  label={t('openNavigation')}
                  variant="ghost"
                >
                  <Menu size={19} />
                </IconButton>
              }
            >
              {navigation}
            </Dialog>
          )}
          {onHome && (
            <Button className="ha-home-link" variant="ghost" aria-label={t('home')} onClick={onHome}>
              <BrandMark size={23} />
              <span>Lohu</span>
            </Button>
          )}
        </div>
        <div className="ha-bar-content">
          <div className="ha-bar-context">
            {!home && workspace && (
              <span className="ha-workspace" title={workspacePath ?? t('workspaceName', { workspace })}>
                <Folder size={13} aria-hidden="true" />
                <span>{workspace}</span>
                <i aria-hidden="true">/</i>
              </span>
            )}
            <p className="ha-bar-title" title={title}>
              {title}
            </p>
          </div>
          {modeSwitch}
          {dockDetails ? (
            <Button
              className="ha-detail-toggle"
              variant="ghost"
              aria-label={detailLabel}
              aria-expanded={detailOpen}
              aria-controls={detailOpen ? detailId : undefined}
              onClick={() => onDetailChange(!detailOpen)}
            >
              <PanelRight data-icon="inline-start" />
              <span>{t('runDetails')}</span>
            </Button>
          ) : (
            <Dialog
              title={t('runDetails')}
              side="right"
              open={detailOpen}
              onOpenChange={onDetailChange}
              trigger={
                <Button className="ha-detail-toggle" variant="ghost" aria-label={t('openRunDetails')}>
                  <PanelRight data-icon="inline-start" />
                  <span>{t('runDetails')}</span>
                </Button>
              }
            >
              {detail}
            </Dialog>
          )}
        </div>
      </header>
      <main className="ha-main">
        <OpenHistoryContext.Provider
          value={() => {
            if (pinned)
              sidebar.current
                ?.querySelector<HTMLButtonElement>('.ha-session, .ha-session-heading button')
                ?.focus()
            else onNavChange(true)
          }}
        >
          {children}
        </OpenHistoryContext.Provider>
      </main>
      {dockDetails && detailOpen && (
        <aside id={detailId} aria-label={t('runDetails')} className="ha-desktop-trace">
          {detail}
        </aside>
      )}
    </div>
  )
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <AlertRoot variant="destructive" className="ha-alert">
      <AlertCircle aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </AlertRoot>
  )
}
