import { useLocale, type UiCopy } from './locale.js'
import { useId, useState, type ReactNode, type Ref } from 'react'
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  BriefcaseBusiness,
  ChevronRight,
  Folder,
  MessageSquare,
  Mail,
  MailOpen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Search,
  SquarePen,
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
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/input-group.js'
import { ToggleGroup, ToggleGroupItem } from './components/toggle-group.js'
import { BrandMark, Button, Dialog, IconButton, Tooltip } from './primitives.js'

export function Navigation({
  children,
  onNew,
  footer,
  workspace,
  workspacePath,
  mode = 'chat',
}: {
  children: ReactNode
  onNew: () => void
  footer?: ReactNode
  workspace?: string
  workspacePath?: string
  mode?: Mode
}) {
  const { t } = useLocale()
  return (
    <div className="ha-nav">
      <div className="ha-brand">
        <BrandMark size={26} />
        <b>Lohu</b>
      </div>
      <div className="ha-nav-body">
        <Button className="ha-new" onClick={onNew}>
          <SquarePen data-icon="inline-start" />
          {mode === 'work' ? t('newWork') : t('newConversation')}
        </Button>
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
      {footer && <div className="ha-nav-foot">{footer}</div>}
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
  const [searchLabel, listLabel, emptyLabel] =
    mode === 'work'
      ? [t('searchWork'), t('workHistory'), t('workHistoryEmpty')]
      : [t('searchConversations'), t('chatHistory'), t('chatHistoryEmpty')]
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const filter = query.trim().toLowerCase()
  const filtered = items.filter(
    (item) => !!item.archived === archived && item.title.toLowerCase().includes(filter),
  )
  const pinned = filtered.filter((item) => item.pinned)
  const groups = recordGroups(
    t,
    filtered.filter((item) => !item.pinned),
    workspaces,
    defaultWorkspaceId,
    view,
  )
  if (pinned.length) groups.unshift({ key: 'pinned', title: t('pinned'), items: pinned })
  const heading = archived ? t('archivedSessions') : listLabel
  const archiveLabel = t(archived ? 'exitArchive' : 'viewArchive')
  const move = !archived && !filter ? view?.move : undefined
  const drag = useListDrag(move)
  const [moveError, setMoveError] = useState<unknown>()
  const projects = groups.flatMap((group) => (group.workspace ? [group.workspace] : []))
  const dragProject = useListDrag(
    onWorkspaceChange && !filter && !archived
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
              onClick={() => {
                setQuery('')
                setArchived(!archived)
              }}
            >
              {archived ? <ArrowLeft /> : <Archive />}
            </Button>
          )}
        </div>
        <InputGroup className="ha-search">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </InputGroup>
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
                  {group.workspace && <Folder size={13} aria-hidden="true" />}
                  <span>{group.title}</span>
                </h3>
                {group.workspace && onWorkspaceChange && (
                  <WorkspaceActions
                    workspace={group.workspace}
                    siblings={filter || archived ? [] : projects}
                    onChange={onWorkspaceChange}
                  />
                )}
              </div>
            )}
            {group.items.map((item, index) => (
              <div className="ha-session-row" key={item.id} {...drag(item.id, group.key, group.items)}>
                <Button
                  variant="ghost"
                  title={item.title}
                  aria-current={selected === item.id ? 'page' : undefined}
                  className="ha-session"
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
            {filter ? t('noHistoryMatches') : archived ? t('archivedEmpty') : emptyLabel}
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
        <ToggleGroupItem value="chat">Chat</ToggleGroupItem>
        <ToggleGroupItem value="work" disabled={!workEnabled}>
          Work
        </ToggleGroupItem>
      </ToggleGroup>
    </nav>
  )
}

export function SplitLayout({
  embedded,
  navigation,
  modeSwitch,
  actions,
  home = false,
  onHome,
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
  navigation: ReactNode
  modeSwitch?: ReactNode
  actions?: ReactNode
  home?: boolean
  onHome?: () => void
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
  const [navCollapsed, setNavCollapsed] = useState(false)
  const collapsed = mobile || navCollapsed
  const navLabel = navCollapsed ? t('openNavigation') : t('closeNavigation')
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
      data-navigation={collapsed ? 'hidden' : undefined}
    >
      {!mobile && (
        <aside
          id={navId}
          className="ha-desktop-nav"
          aria-label={t('conversationNavigation')}
          hidden={navCollapsed}
        >
          {navigation}
        </aside>
      )}
      <header className="ha-bar">
        <div className="ha-bar-nav">
          {mobile ? (
            <Dialog
              title={t('conversationNavigation')}
              side="left"
              open={navOpen}
              onOpenChange={onNavChange}
              finalFocus={restoreNavigationFocus ? undefined : false}
              trigger={
                <IconButton ref={navigationToggleRef} label={t('openNavigation')} variant="ghost">
                  <PanelLeftOpen size={19} />
                </IconButton>
              }
            >
              {navigation}
            </Dialog>
          ) : (
            <Tooltip label={navLabel}>
              <IconButton
                ref={navigationToggleRef}
                label={navLabel}
                variant="ghost"
                aria-expanded={!navCollapsed}
                aria-controls={navId}
                onClick={() => setNavCollapsed(!navCollapsed)}
              >
                {navCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
              </IconButton>
            </Tooltip>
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
                <ChevronRight size={12} aria-hidden="true" />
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
          {actions}
        </div>
      </header>
      <main className="ha-main">{children}</main>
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
