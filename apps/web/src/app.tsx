import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  AgentPluginSummary,
  Change,
  ChatAccess,
  CompactResult,
  ChatEditRequest,
  ComputerAccess,
  DirectWorkRequest,
  McpCatalogTool,
  McpConnection,
  Mode,
  ModelSettings,
  ModelSettingsUpdate,
  ReasoningEffort,
  RuntimeInfo,
  Run,
  RunRequest,
  Session,
  SessionSummary,
  SkillSummary,
  WorkAccess,
  WorkPermissions,
  Workspace,
  WorkspaceEntry,
  WorkspaceFileReference,
  WorkspacePreview,
  WorkRequest,
} from '@lohu/protocol'
import {
  attachmentPrompt,
  attachmentPromptTitle,
  insertMessageQuote,
  splitAttachmentPrompt,
  currentGoal,
  latestManualCompact,
  isReasoningEffort,
  newCustomProvider,
  LocalizedError,
  runStatusForEvent,
  type Locale,
} from '@lohu/protocol'
import {
  AttachmentPreviewContext,
  ThemeScope,
  parseHexColor,
  themeAccents,
  readingLayouts,
  type ReadingLayout,
  type HexColor,
  type ThemeAccentChoice,
  LocaleScope,
  useLocale,
  Navigation,
  ModeSwitch,
  SessionList,
  SessionSearchDialog,
  SchedulesButton,
  Tooltip,
  type SessionSearchService,
  RecentSessions,
  SplitLayout,
  Composer,
  ChatBranchActions,
  ContextPreview,
  MessageList,
  Markdown,
  MessageQueue,
  ConversationPane,
  ConversationStart,
  PromptSuggestions,
  PluginSettingsPanel,
  Inspector,
  ModelPicker,
  McpSettingsPanel,
  SettingsButton,
  SettingsDialog,
  SkillSettingsPanel,
  type InspectorView,
  Alert,
  Button,
  WorkAction,
  WorkTask,
  WorkPermissionsControl,
  ChatPermissionsControl,
  WorkspacePicker,
  WorkspaceFiles,
} from '@lohu/ui'
import '@lohu/ui/styles.css'
import { Schedules } from './schedules'
import { useReadReceipt, useSessionDirectory } from './session-directory'
import { useSessionOrder } from './session-order'
import { useModelSelection } from './model-selection'
import { api, applyChange, loadAttachmentPreview } from './api'
import { useContextPreview } from './context-preview'
import { updateStoredDraft, useStoredDraft } from './drafts'
import { settleSubmission, submitQueued } from './queued-submission'
import { loadLocale, saveLocale, setDocumentLocale } from './locale'

// These keys belong to existing workbench profiles.
const effortPreferenceKey = 'hala.reasoningEfforts'
const accentPreferenceKey = 'hala.themeAccent'
const customAccentPreferenceKey = 'hala.customThemeAccent'
const defaultCustomAccent = '#6d28d9'
const loadMcpConnections = (signal: AbortSignal) => api<McpConnection[]>('extensions/mcp', undefined, signal)
const loadPlugins = (signal: AbortSignal) =>
  api<AgentPluginSummary[]>('extensions/plugins', undefined, signal)
const sessionSearch: SessionSearchService = {
  find: (params, signal) => api('session-search', params, signal),
  read: (params, signal) => api('session-search', params, signal),
}
const computerAccess = {
  load: async (signal: AbortSignal) =>
    (await api<{ access: ComputerAccess }>('computer-access', undefined, signal)).access,
  save: async (access: ComputerAccess) =>
    (await api<{ access: ComputerAccess }>('computer-access', { access })).access,
}
const workAccess = {
  load: async (signal: AbortSignal) =>
    (await api<{ access: WorkAccess }>('work-access', undefined, signal)).access,
  save: async (access: WorkAccess) => (await api<{ access: WorkAccess }>('work-access', { access })).access,
}

interface Route {
  mode: Mode
  id: string | null
  initialRun?: string
}

function readRoute(): Route {
  const query = new URL(location.href).searchParams
  return {
    mode: query.get('mode') === 'work' ? 'work' : 'chat',
    id: query.get('session'),
    initialRun: /^#run-([a-f0-9-]{36})$/.exec(location.hash)?.[1],
  }
}

function sessionMode(record: Session | SessionSummary): Mode {
  return record.mode ?? (record.work ? 'work' : 'chat')
}

function readEffortPreferences() {
  const preferences: Partial<Record<string, ReasoningEffort>> = {}
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(effortPreferenceKey) ?? '{}')
    if (!saved || typeof saved !== 'object') return preferences
    for (const [id, value] of Object.entries(saved)) if (isReasoningEffort(value)) preferences[id] = value
  } catch {
    // A missing or invalid preference uses the provider default.
  }
  return preferences
}

async function testModelSettings(draft: ModelSettingsUpdate, signal: AbortSignal) {
  await api('model-settings/test', draft, signal)
}

export function App() {
  const [locale, setLocale] = useState(loadLocale)
  useLayoutEffect(() => setDocumentLocale(locale), [locale])
  return (
    <LocaleScope locale={locale}>
      <AttachmentPreviewContext.Provider value={loadAttachmentPreview}>
        <Workbench
          onLocaleChange={(next) => {
            saveLocale(next)
            setLocale(next)
          }}
        />
      </AttachmentPreviewContext.Provider>
    </LocaleScope>
  )
}

function Workbench({ onLocaleChange }: { onLocaleChange: (locale: Locale) => void }) {
  const { t, errorText } = useLocale()
  const [info, setInfo] = useState<RuntimeInfo>()
  const [extensionsRevision, refreshExtensions] = useState(0)
  const [settings, setSettings] = useState<'general' | 'models' | null>(null)
  const embeddedSide = window.parent !== window && new URLSearchParams(location.search).get('view') === 'side'
  const [sideId, setSideId] = useState<string>()
  const branchAttempt = useRef<{ key: string; id: string }>(null)
  const composerInput = useRef<HTMLTextAreaElement>(null)
  const lastCaret = useRef<{ key: string; text: string; position: number }>(null)
  const pendingQuoteCaret = useRef<{ key: string; value: string; caret: number }>(null)
  const focusComposer = useRef(false)
  const navigationToggle = useRef<HTMLButtonElement>(null)
  const [navigationDialog, setNavigationDialog] = useState<'search' | 'schedules' | null>(null)
  const navigationOrigin = useRef<HTMLElement | null>(null)
  // Saves return the full runtime configuration. Apply snapshots in submission order across rows.
  const modelSaves = useRef(Promise.resolve())
  const modelRevision = useRef<string | undefined>(undefined)
  const applyModels = useCallback((snapshot: RuntimeInfo) => {
    modelRevision.current = snapshot.modelSettingsRevision
    setInfo((current) =>
      current
        ? {
            ...current,
            profile: snapshot.profile,
            model: snapshot.model,
            modelProviders: snapshot.modelProviders,
            modelSettings: snapshot.modelSettings,
            modelSettingsRevision: snapshot.modelSettingsRevision,
          }
        : snapshot,
    )
  }, [])
  const syncModels = useCallback(
    async (revision: string) => {
      const previous = modelRevision.current
      if (previous === revision) return
      const snapshot = await api<RuntimeInfo>('config')
      if (previous === modelRevision.current) applyModels(snapshot)
    },
    [applyModels],
  )
  function saveModelSettings(draft: ModelSettingsUpdate, signal: AbortSignal, path = 'model-settings') {
    const save = modelSaves.current.then(async () => {
      signal.throwIfAborted()
      // Once dispatched, the server can commit a new provider even if its settings row unmounts.
      applyModels(await api<RuntimeInfo>(path, draft))
    })
    modelSaves.current = save.catch(() => {})
    return save
  }
  const loadModelSettings = useCallback(async (signal: AbortSignal, id: string) => {
    const previous = modelRevision.current
    const saved = await api<ModelSettings>(
      'model-settings?provider=' + encodeURIComponent(id),
      undefined,
      signal,
    )
    if (!signal.aborted && previous === modelRevision.current) {
      setInfo(
        (current) =>
          current && {
            ...current,
            modelProviders: current.modelProviders?.map((provider) =>
              provider.id === id ? { ...provider, hasApiKey: saved.hasApiKey } : provider,
            ),
          },
      )
    }
    return saved
  }, [])
  const [route, setRoute] = useState(readRoute)
  const { id } = route
  const [session, setSession] = useState<Session>()
  const selection = useModelSelection(info, id, session)
  const { model, preset, providers: configuredProviders, unavailable } = selection
  const [effortPreferences, setEffortPreferences] = useState(readEffortPreferences)
  const providers = info?.modelProviders ?? []
  const modelsConfigured = configuredProviders.length > 0
  const savedEffort = model ? effortPreferences[model] : undefined
  const reasoningEffort =
    savedEffort && preset?.reasoningEfforts?.includes(savedEffort) ? savedEffort : undefined
  const [items, setItems] = useState<SessionSummary[]>([])
  const mode = session ? sessionMode(session) : route.mode
  const modeItems = useMemo(() => items.filter((item) => sessionMode(item) === mode), [items, mode])
  const { ordered, view } = useSessionOrder(mode, modeItems)
  const [workspacePreference, setDraftWorkspace] = useStoredDraft('lohu.draftWorkspace.' + mode)
  const [draftPermissions, setDraftPermissions] = useState<WorkPermissions>()
  const [approvedDraft, setApprovedDraft] = useState<{ workspaceId?: string }>()
  const [goalEnabled, setGoalEnabled] = useState(false)
  const [recoverGoal, setRecoverGoal] = useState(false)
  const taskPermissions: WorkPermissions | undefined = id
    ? session?.workPermissions
    : (draftPermissions ?? {
        access: info?.workAccess ?? (info?.computerAccess === 'full' ? 'desktop' : 'ask'),
        writableDirectories: [],
      })
  const selectedWorkspaceId = workspacePreference || undefined
  const draftWorkspaceId = selectedWorkspaceId ?? info?.defaultWorkspaceId
  // The shared workspace preference can also change in another tab. Discard the grant even if we switch back.
  if (approvedDraft && approvedDraft.workspaceId !== draftWorkspaceId) setApprovedDraft(undefined)
  const draftChatAccess = approvedDraft ? 'auto' : 'ask'
  const currentItem = items.find((item) => item.id === id)
  const recordWorkspaceId = session?.workspaceId ?? currentItem?.workspaceId
  const boundWorkspace = info?.workspaces?.find(({ id }) => id === recordWorkspaceId) ?? session?.workspace
  const skillWorkspaceId = (id ? recordWorkspaceId : draftWorkspaceId) ?? info?.defaultWorkspaceId
  const loadSkills = useCallback(
    (signal: AbortSignal) => {
      const query = skillWorkspaceId ? '?workspaceId=' + encodeURIComponent(skillWorkspaceId) : ''
      return api<SkillSummary[]>('extensions/skills' + query, undefined, signal)
    },
    [skillWorkspaceId],
  )
  const workspaceName = id
    ? boundWorkspace?.parentId
      ? t('defaultWorkspace')
      : (boundWorkspace?.name ?? info?.workspace)
    : undefined
  const [registeringWorkspace, setRegisteringWorkspace] = useState(false)
  const [compactNotice, setCompactNotice] = useState<{ status: 'empty' | 'busy'; command: boolean }>()
  const [compacting, setCompacting] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [edit, setEdit] = useState<{ runId: string; text: string }>()
  const draftKey = id ?? 'home.' + mode
  const [draft, setDraft] = useStoredDraft('lohu.draft.' + draftKey)
  const missingWorkspace = Boolean(
    !id &&
    selectedWorkspaceId &&
    info?.workspaceOrganization &&
    !info.workspaces?.some((workspace) => workspace.id === selectedWorkspaceId),
  )
  useEffect(() => {
    if (missingWorkspace && !draft) setDraftWorkspace('')
  }, [missingWorkspace, draft, setDraftWorkspace])
  const clearSentDraft = (text: string) => setDraft((current) => (current.trim() === text ? '' : current))
  const [selected, select] = useState<string>()
  const [navOpen, setNav] = useState(false),
    [detailOpen, setDetail] = useState(false)
  const [detailView, setDetailView] = useState<InspectorView>('trace')
  const [previewPath, setPreviewPath] = useState<string>()
  const [toolList, setToolList] = useState<{ route: string; tools: RuntimeInfo['tools']; error?: unknown }>()
  const [error, setError] = useState<unknown>(),
    [streamError, setStreamError] = useState(false),
    [sending, setSending] = useState<'chat' | 'work'>()
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const value = localStorage.getItem('hala.theme')
    return value === 'dark' || (value !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
      ? 'dark'
      : 'light'
  })
  const [reading, setReading] = useState<ReadingLayout>(() => {
    const saved = localStorage.getItem('lohu.readingLayout')
    return readingLayouts.find((key) => key === saved) ?? 'compact'
  })
  const [themeAccent, setThemeAccent] = useState<ThemeAccentChoice>(() => {
    const saved = localStorage.getItem(accentPreferenceKey)
    if (saved === 'custom') return saved
    return themeAccents.find((accent) => accent === saved) ?? 'default'
  })
  const [customAccent, setCustomAccent] = useState(
    () => parseHexColor(localStorage.getItem(customAccentPreferenceKey)) ?? defaultCustomAccent,
  )
  const active = useRef(route),
    inFlight = useRef(false)
  const setWorkspaces = useCallback((workspaces: Workspace[]) => {
    setInfo((current) => current && { ...current, workspaces })
  }, [])
  const { refreshList, mark, organize, organizeWorkspace } = useSessionDirectory(
    info && !!info.sessionReadState,
    setItems,
    setWorkspaces,
    syncModels,
    setError,
  )
  const manageWorkspace = info?.workspaceOrganization ? organizeWorkspace : undefined
  useReadReceipt(id, session?.id === id ? session?.cursor : undefined, currentItem?.attention, mark)
  const recent = useRef<Partial<Record<Mode, string | null>>>({})
  const workAttempt = useRef<{ key: string; taskId: string } | undefined>(undefined)
  const editAttempt = useRef<{ key: string; editId: string } | undefined>(undefined)
  function navigate(to: Route, push = true) {
    active.current = to
    setApprovedDraft(undefined)
    if (!to.id) recent.current[to.mode] = null
    setRoute(to)
    setSession(undefined)
    setSideId(undefined)
    setCompactNotice(undefined)
    setEdit(undefined)
    editAttempt.current = undefined
    select(undefined)
    setError(undefined)
    setStreamError(false)
    setNav(false)
    setNavigationDialog(null)
    setDetail(false)
    setDetailView('trace')
    setPreviewPath(undefined)
    if (push) {
      const query = new URLSearchParams()
      if (to.mode === 'work') query.set('mode', 'work')
      if (to.id) query.set('session', to.id)
      history.pushState(null, '', query.size ? '?' + query.toString() : location.pathname)
    }
  }
  useEffect(() => {
    void api<RuntimeInfo>('config')
      .then(applyModels)
      .catch((e) => setError(e))
    const pop = () => navigate(readRoute(), false)
    addEventListener('popstate', pop)
    return () => removeEventListener('popstate', pop)
  }, [applyModels])
  useEffect(() => {
    if (!id) return
    let disposed = false
    let stream: EventSource | undefined
    async function open() {
      const shot = await api<Session>(
        'sessions/' + id + (route.initialRun ? '?atRun=' + route.initialRun : ''),
      )
      if (disposed) return
      recent.current[sessionMode(shot)] = id
      setSession(shot)
      stream = new EventSource('/api/sessions/' + id + '/events?after=' + shot.cursor)
      stream.onopen = () => setStreamError(false)
      stream.onerror = () => setStreamError(true)
      stream.onmessage = (frame: MessageEvent<string>) => {
        if (disposed) return
        const change = JSON.parse(frame.data) as Change
        setSession((prev) => (prev && prev.id === id ? applyChange(prev, change) : prev))
        if (
          change.event.kind === 'started' ||
          ('text' in change.event && runStatusForEvent(change.event.kind))
        )
          void refreshList()
      }
    }
    void open().catch((e) => {
      if (!disposed) setError(e)
    })
    return () => {
      disposed = true
      stream?.close()
    }
  }, [route, id, refreshList])
  const toolQuery = new URLSearchParams({ mode })
  if (model) toolQuery.set('model', model)
  const draftGoal = mode === 'work' && !id && goalEnabled ? true : undefined
  const goalRevision = mode === 'work' && session ? currentGoal(session.runs)?.revision : undefined
  if (draftGoal) toolQuery.set('draftGoal', '1')
  if (id) toolQuery.set('sessionId', id)
  else if (draftWorkspaceId) toolQuery.set('workspaceId', draftWorkspaceId)
  const toolRoute = 'tools?' + toolQuery.toString()
  const sessionReady = !id || session?.id === id
  const composerKey = edit?.runId ?? draftKey
  const composerValue = edit?.text ?? draft
  useLayoutEffect(() => {
    const next = pendingQuoteCaret.current
    const input = composerInput.current
    if (!next || next.key !== composerKey || next.value !== composerValue || !input || !sessionReady) return
    pendingQuoteCaret.current = null
    input.focus()
    input.setSelectionRange(next.caret, next.caret)
  }, [composerKey, composerValue, sessionReady])
  const scopedTools = toolList?.route === toolRoute ? toolList : undefined
  useEffect(() => {
    if (!detailOpen || detailView !== 'tools' || !sessionReady) return
    const controller = new AbortController()
    void api<RuntimeInfo['tools']>(toolRoute, undefined, controller.signal)
      .then((tools) => {
        if (!controller.signal.aborted) setToolList({ route: toolRoute, tools })
      })
      .catch((e) => {
        if (!controller.signal.aborted) setToolList({ route: toolRoute, tools: [], error: e })
      })
    return () => controller.abort()
  }, [
    detailOpen,
    detailView,
    sessionReady,
    toolRoute,
    extensionsRevision,
    goalRevision,
    info?.modelSettingsRevision,
  ])
  const running = session?.runs.find((r) => r.status === 'running')
  const work = session?.work
  const inWorkTask = mode === 'work' && id !== null
  const compactRecord = latestManualCompact(session?.runs ?? [])
  const context = useContextPreview({
    draftGoal,
    goalRevision,
    compactedThrough: compactRecord?.throughRunId,
    mode,
    model,
    prompt: composerValue.trim(),
    sessionId: id ?? undefined,
    workspaceId: id ? undefined : draftWorkspaceId,
    beforeRunId: edit?.runId,
    enabled: sessionReady && !missingWorkspace,
    writableDirectories:
      mode === 'work' ? (id ? session?.workPermissions : draftPermissions)?.writableDirectories : undefined,
    extensionsRevision,
    modelSettingsRevision: info?.modelSettingsRevision,
    lastCompletedRun: session?.runs.findLast((run) =>
      mode === 'work' ? run.status !== 'running' : run.status === 'answer',
    )?.id,
  })
  const last = session?.runs.at(-1)
  const paused = inWorkTask && last?.status === 'paused' ? last : undefined
  function selectWorkspace(id: string) {
    setDraftWorkspace(id === info?.defaultWorkspaceId ? '' : id)
  }
  async function pickWorkspace(signal: AbortSignal) {
    if (inFlight.current) throw new LocalizedError({ code: 'WORKSPACE_OPERATION_PENDING' })
    const origin = active.current
    inFlight.current = true
    setRegisteringWorkspace(true)
    try {
      const workspace = await api<Workspace | null>('workspaces/pick', {}, signal)
      if (!workspace || signal.aborted) return false
      setInfo(
        (current) =>
          current && {
            ...current,
            workspaces: [...(current.workspaces ?? []).filter(({ id }) => id !== workspace.id), workspace],
          },
      )
      if (active.current === origin) selectWorkspace(workspace.id)
      if (info?.workspaceOrganization) await refreshList()
      return true
    } finally {
      inFlight.current = false
      setRegisteringWorkspace(false)
    }
  }
  async function attach(input: File[] | string) {
    if (inFlight.current) return
    const origin = active.current
    inFlight.current = true
    setAttaching(true)
    setError(undefined)
    const append = (name: string, identifier: string) => {
      const add = (value: string) => attachmentPrompt(value, [{ name, id: identifier }])
      if (edit)
        setEdit((previous) =>
          previous?.runId === edit.runId ? { ...previous, text: add(previous.text) } : previous,
        )
      else setDraft(add)
    }
    try {
      if (typeof input === 'string') {
        const saved = await api<{ id: string }>('sessions/' + input + '/reference', {})
        append(
          items.find((item) => item.id === input)?.title.slice(0, 100) ?? t('referenceSession'),
          saved.id,
        )
      } else
        for (const file of input) {
          if (file.size > 5 * 1024 * 1024) throw new LocalizedError({ code: 'INVALID_ATTACHMENT' })
          const response = await fetch('/api/attachments', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Lohu-Filename': encodeURIComponent(file.name),
            },
            body: file,
          })
          if (!response.ok) throw new LocalizedError({ code: 'INVALID_ATTACHMENT' })
          const saved = (await response.json()) as { name: string; id: string }
          append(saved.name, saved.id)
        }
    } catch (e) {
      if (active.current === origin) setError(e)
    } finally {
      inFlight.current = false
      setAttaching(false)
    }
  }
  function openModelSettings() {
    navigationOrigin.current = composerInput.current
    setSettings('models')
  }
  function readyForWork() {
    if (unavailable) return false
    if (model) return true
    if (!modelsConfigured) openModelSettings()
    else setError(new LocalizedError({ code: 'WORK_MODEL_SELECTION_REQUIRED' }))
    return false
  }
  function editPrompt(run: Run) {
    setEdit({ runId: run.id, text: run.prompt })
    composerInput.current?.focus()
  }
  function openSide(target: string) {
    setSideId(target)
    setDetail(true)
  }
  async function forkChat(run: Run | undefined, kind: 'branch' | 'side', command = false) {
    if (inFlight.current) return
    if (
      !id ||
      !run ||
      mode !== 'chat' ||
      (kind === 'side' && session?.branch?.kind === 'side') ||
      !info?.chatBranching
    ) {
      setError(new LocalizedError({ code: 'CHAT_BRANCH_INVALID' }))
      return
    }
    const origin = active.current
    const key = [id, run.id, kind].join('/')
    const target = branchAttempt.current?.key === key ? branchAttempt.current.id : crypto.randomUUID()
    branchAttempt.current = { key, id: target }
    inFlight.current = true
    setError(undefined)
    try {
      await api('sessions/' + id + '/runs/' + run.id + '/branch', { kind, id: target })
      branchAttempt.current = null
      if (active.current === origin) {
        if (command) clearSentDraft('/side')
        if (kind === 'side') openSide(target)
        else navigate({ mode: 'chat', id: target })
      }
      await refreshList()
    } catch (reason) {
      if (active.current === origin) setError(reason)
    } finally {
      inFlight.current = false
    }
  }
  function quoteAnswer(text: string, target?: SessionSummary) {
    const insert = (current: string) => {
      const input = lastCaret.current
      const position =
        !target && input?.key === composerKey && input.text === splitAttachmentPrompt(current).text
          ? input.position
          : undefined
      const next = insertMessageQuote(current, text, position)
      pendingQuoteCaret.current = { ...next, key: target?.id ?? composerKey }
      return next.value
    }
    if (target) {
      updateStoredDraft('lohu.draft.' + target.id, insert)
      navigate({ mode: sessionMode(target), id: target.id })
    } else if (edit) setEdit({ ...edit, text: insert(edit.text) })
    else setDraft(insert)
  }
  function cancelEdit() {
    setEdit(undefined)
    editAttempt.current = undefined
    composerInput.current?.focus()
  }
  const followUpAttempt = useRef<{ key: string; messageId: string } | undefined>(undefined)
  async function compact(command = false) {
    if (inFlight.current || unavailable) return
    const origin = active.current
    inFlight.current = true
    setCompacting(true)
    setError(undefined)
    try {
      const result: CompactResult = id
        ? await api('sessions/' + id + '/compact', { model })
        : { status: 'empty' }
      if (active.current !== origin) return
      setCompactNotice(result.status === 'compacted' ? undefined : { status: result.status, command })
      if (command && result.status !== 'busy') clearSentDraft('/compact')
    } catch (e) {
      if (active.current === origin) setError(e)
    } finally {
      inFlight.current = false
      setCompacting(false)
    }
  }
  useEffect(() => {
    if (!id) return
    let visible = true
    void settleSubmission(id)
      .then((text) => {
        if (text !== undefined) setDraft((current) => (current.trim() === text ? '' : current))
      })
      .catch((reason) => {
        if (visible) setError(reason)
      })
    return () => {
      visible = false
    }
  }, [id, setDraft])
  async function previouslyQueued(text: string) {
    if (!id) return false
    const confirmed = await settleSubmission(id)
    if (confirmed !== undefined) clearSentDraft(confirmed)
    return confirmed === text
  }
  const canQueue = !edit && !!session?.queue && !!last && (!!running || !!paused || session.queue.length > 0)
  async function enqueue(text: string) {
    if (inFlight.current || !session || !last || unavailable) return
    if (text === '/side' && mode === 'chat') return forkChat(last, 'side', true)
    if (text === '/compact') return compact(true)
    const inherited = inWorkTask ? last.events.find((e) => e.kind === 'work-start') : undefined
    const selected = inWorkTask ? (model ?? inherited?.model) : model
    const origin = active.current
    inFlight.current = true
    setSending(mode)
    setError(undefined)
    try {
      await submitQueued(session.id, last.id, {
        prompt: text,
        model: selected,
        reasoningEffort: model ? reasoningEffort : inherited?.reasoningEffort,
      })
      clearSentDraft(text)
    } catch (reason) {
      if (active.current === origin) setError(reason)
    } finally {
      inFlight.current = false
      setSending(undefined)
    }
  }
  async function sendFollowUp(text: string) {
    if (text === '/side' && mode === 'chat') return forkChat(last, 'side', true)
    if (text === '/compact') return compact(true)
    if (!running || inFlight.current) return
    const origin = active.current
    const key = JSON.stringify([running.id, text])
    const messageId =
      followUpAttempt.current?.key === key ? followUpAttempt.current.messageId : crypto.randomUUID()
    followUpAttempt.current = { key, messageId }
    inFlight.current = true
    setSending(mode)
    setError(undefined)
    try {
      if (await previouslyQueued(text)) return
      await api('sessions/' + id + '/runs/' + running.id + '/follow-up', { messageId, prompt: text })
      followUpAttempt.current = undefined
      clearSentDraft(text)
    } catch (e) {
      if (active.current === origin) setError(e)
    } finally {
      inFlight.current = false
      setSending(undefined)
    }
  }
  async function send(text: string) {
    if (!edit && text === '/side' && mode === 'chat') return forkChat(last, 'side', true)
    if (inFlight.current || unavailable || running || paused || (mode === 'work' && !readyForWork())) return
    inFlight.current = true
    setSending(mode)
    setError(undefined)
    const origin = active.current
    try {
      if (!edit && (await previouslyQueued(text))) return
      const request: RunRequest = { prompt: text, model, reasoningEffort }
      if (edit && session) {
        const key = JSON.stringify([origin.id, edit.runId, request])
        const editId = editAttempt.current?.key === key ? editAttempt.current.editId : crypto.randomUUID()
        editAttempt.current = { key, editId }
        const edited: ChatEditRequest = { ...request, editId, cursor: session.cursor }
        const job = await api<{ id: string }>(`sessions/${session.id}/runs/${edit.runId}/edit`, edited)
        if (active.current === origin) {
          setEdit(undefined)
          editAttempt.current = undefined
          select(job.id)
        }
        await refreshList()
        return
      }
      const target =
        origin.id ??
        (
          await api<{ id: string }>('sessions', {
            workspaceId: selectedWorkspaceId,
            chatAccess: draftChatAccess === 'auto' ? draftChatAccess : undefined,
          })
        ).id
      if (active.current !== origin) return
      const job = await api<{ id: string }>('sessions/' + target + '/runs', request)
      if (!origin.id) selection.rememberNewSession(target)
      if (active.current === origin) {
        if (!origin.id) navigate({ mode: 'chat', id: target })
        select(job.id)
      }
      clearSentDraft(text)
      await refreshList()
    } catch (e) {
      if (active.current === origin) setError(e)
    } finally {
      inFlight.current = false
      setSending(undefined)
    }
  }
  async function sendWork(input: { prompt: string } | { sessionId: string; sourceRunId: string }) {
    if (inFlight.current || !readyForWork()) return
    const origin = active.current
    const key =
      'prompt' in input
        ? JSON.stringify([draftWorkspaceId, input.prompt, draftPermissions, goalEnabled, recoverGoal])
        : input.sessionId + '/' + input.sourceRunId
    const taskId = workAttempt.current?.key === key ? workAttempt.current.taskId : crypto.randomUUID()
    workAttempt.current = { key, taskId }
    inFlight.current = true
    setSending('work')
    setError(undefined)
    try {
      const { sessionId, ...details } =
        'sessionId' in input
          ? input
          : {
              sessionId: undefined,
              ...input,
              goal: goalEnabled
                ? { objective: input.prompt, maxRounds: 8, autoResume: recoverGoal }
                : undefined,
              workspaceId: selectedWorkspaceId,
              permissions: draftPermissions,
            }
      const request: WorkRequest | DirectWorkRequest = { taskId, model, reasoningEffort, ...details }
      const path = sessionId ? 'sessions/' + sessionId + '/work' : 'work'
      const task = await api<{ sessionId: string }>(path, request)
      selection.rememberNewSession(task.sessionId)
      workAttempt.current = undefined
      if ('prompt' in input) {
        clearSentDraft(input.prompt)
        setDraftPermissions(undefined)
        setGoalEnabled(false)
        setRecoverGoal(false)
      }
      if (active.current === origin) navigate({ mode: 'work', id: task.sessionId })
      await refreshList()
    } catch (e) {
      if (active.current === origin) setError(e)
    } finally {
      inFlight.current = false
      setSending(undefined)
    }
  }
  function switchMode(next: Mode) {
    if (mode === next) return
    recent.current[mode] = id
    const remembered = recent.current[next]
    const target =
      remembered === undefined || items.some((item) => item.id === remembered && item.archived)
        ? items.find((item) => sessionMode(item) === next && !item.archived)?.id
        : remembered
    navigate({ mode: next, id: target ?? null })
    void refreshList()
  }
  function stopRun() {
    if (running) void api('sessions/' + id + '/runs/' + running.id + '/cancel', {}).catch((e) => setError(e))
  }
  async function updatePausedWork(action: 'resume' | 'end') {
    if (!session || !paused || inFlight.current) return
    const origin = active.current
    inFlight.current = true
    setSending('work')
    setError(undefined)
    try {
      await api(`sessions/${session.id}/runs/${paused.id}/${action}`, { cursor: session.cursor })
    } catch (e) {
      if (active.current === origin) setError(e)
    } finally {
      inFlight.current = false
      setSending(undefined)
    }
  }
  function inspect(run: string) {
    setDetail(!!sideId || !detailOpen || current?.id !== run || detailView !== 'trace')
    setSideId(undefined)
    select(run)
    setDetailView('trace')
  }
  const fileHref = useCallback(
    (path: string, download = false) =>
      '/api/sessions/' + id + '/file?' + new URLSearchParams(download ? { path, download: '1' } : { path }),
    [id],
  )
  const listFiles = useCallback(
    (path: string, signal: AbortSignal) =>
      api<WorkspaceEntry[]>('sessions/' + id + '/files?' + new URLSearchParams({ path }), undefined, signal),
    [id],
  )
  const listReferences = useCallback(
    (query: string, signal: AbortSignal) => {
      const params = new URLSearchParams({ query })
      if (id) params.set('sessionId', id)
      else if (draftWorkspaceId) params.set('workspaceId', draftWorkspaceId)
      return api<WorkspaceFileReference[]>('file-references?' + params, undefined, signal)
    },
    [id, draftWorkspaceId],
  )
  const readPreview = useCallback(
    (path: string, offset: number, revision: string | undefined, signal: AbortSignal) => {
      const query = new URLSearchParams({ path, offset: String(offset) })
      if (revision) query.set('revision', revision)
      return api<WorkspacePreview>('sessions/' + id + '/preview?' + query, undefined, signal)
    },
    [id],
  )
  function openPreview(path: string) {
    setSideId(undefined)
    setPreviewPath(path)
    setDetailView('files')
    setDetail(true)
  }
  const current = session?.runs.find((r) => r.id === selected) ?? session?.runs.at(-1)
  const blocked =
    missingWorkspace ||
    compacting ||
    attaching ||
    !info ||
    Boolean(sending) ||
    registeringWorkspace ||
    Boolean(id && !session)
  const empty = !id || session?.runs.length === 0
  const home = !id
  function permissionsControl(detailed: boolean) {
    if (!sessionReady) return
    const props = { detailed, disabled: Boolean(sending) }
    if (mode === 'chat' && info?.sessionChatAccess) {
      const access = id ? session?.chatAccess : draftChatAccess
      if (!access) return
      return (
        <ChatPermissionsControl
          key={id ? 'chat-access/' + id : 'draft-access/' + (draftWorkspaceId ?? '')}
          {...props}
          value={access}
          onSave={async (next, expected) => {
            if (!id) return setApprovedDraft(next === 'auto' ? { workspaceId: draftWorkspaceId } : undefined)
            const path = 'sessions/' + id + '/chat-access'
            // A disconnected event stream may lag the HTTP response. Never rewind a newer snapshot.
            const sync = ({ access }: { access: ChatAccess }) =>
              setSession((current) =>
                current?.id === id && current.cursor === session?.cursor
                  ? { ...current, chatAccess: access }
                  : current,
              )
            try {
              sync(await api(path, { access: next, expected }))
            } catch (error) {
              if (error instanceof LocalizedError && error.notice?.code === 'CHAT_ACCESS_STALE')
                sync(await api(path))
              throw error
            }
          }}
        />
      )
    }
    if (mode === 'work' && info?.sessionWorkPermissions && taskPermissions) {
      return (
        <WorkPermissionsControl
          key={'work-permissions/' + (id ?? 'draft')}
          {...props}
          value={taskPermissions}
          onSave={async (permissions, expected) => {
            if (id) await api('sessions/' + id + '/work-permissions', { permissions, expected })
            else setDraftPermissions(await api<WorkPermissions>('work-permissions/validate', permissions))
          }}
        />
      )
    }
  }
  function changeTheme(next: 'light' | 'dark') {
    localStorage.setItem('hala.theme', next)
    setTheme(next)
  }
  function changeThemeAccent(next: ThemeAccentChoice) {
    localStorage.setItem(accentPreferenceKey, next)
    setThemeAccent(next)
  }
  function changeCustomAccent(next: HexColor) {
    localStorage.setItem(customAccentPreferenceKey, next)
    setCustomAccent(next)
  }
  function newSession() {
    setDraftWorkspace('')
    navigate({ mode, id: null })
    void refreshList()
  }
  const openSearch = useCallback(() => {
    navigationOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setNav(false)
    setNavigationDialog('search')
  }, [])
  const navigationFocus = () => {
    const origin = navigationOrigin.current
    return origin && origin !== document.body && origin.getClientRects().length
      ? origin
      : navigationToggle.current
  }
  const openSettings = (event: React.MouseEvent<HTMLButtonElement>) => {
    navigationOrigin.current = event.currentTarget
    setNav(false)
    setSettings('general')
  }
  const sessionListProps = {
    mode,
    items: ordered.map((item) => (item.id === id && last ? { ...item, status: last.status } : item)),
    view: info?.sessionOrganization ? view : undefined,
    workspaces: info?.workspaces,
    defaultWorkspaceId: info?.defaultWorkspaceId,
    selected: id ?? undefined,
    onOrganize: info?.sessionOrganization ? organize : undefined,
    onWorkspaceChange: manageWorkspace,
    onMark: info?.sessionReadState
      ? (item: SessionSummary) =>
          void mark(item.id, item.attention?.unread ? 'read' : 'unread', item.attention?.completed ?? 0)
      : undefined,
    onSelect: (target: string) => {
      if (target !== id) navigate({ mode, id: target })
      else setNav(false)
    },
  }
  const schedulesButton = (
    <SchedulesButton
      aria-haspopup="dialog"
      onClick={(event) => {
        navigationOrigin.current = event.currentTarget
        setNav(false)
        setNavigationDialog('schedules')
      }}
    />
  )
  const settingsButton = <SettingsButton onClick={openSettings} />
  const nav = (
    <Navigation
      mode={mode}
      workspace={workspaceName}
      workspacePath={boundWorkspace?.directory}
      onNew={newSession}
      onSearch={openSearch}
      footer={
        <>
          {schedulesButton}
          {settingsButton}
        </>
      }
    >
      <SessionList key={mode} {...sessionListProps} />
    </Navigation>
  )
  return (
    <ThemeScope
      theme={theme}
      data-reading={reading}
      accent={themeAccent === 'custom' ? customAccent : themeAccent}
    >
      <SplitLayout
        embedded={embeddedSide}
        navigation={nav}
        home={home}
        onHome={newSession}
        onSearch={openSearch}
        mode={mode}
        unread={ordered.some((item) => !item.archived && item.attention?.unread)}
        actions={
          <>
            <Tooltip label={t('schedules')} side="right">
              {schedulesButton}
            </Tooltip>
            <Tooltip label={t('settings')} side="right">
              {settingsButton}
            </Tooltip>
          </>
        }
        modeSwitch={
          <ModeSwitch mode={mode} workEnabled={!info || Boolean(info.workTools)} onChange={switchMode} />
        }
        detail={
          sideId ? (
            <section className="ha-side-panel" aria-label={t('sideChat')}>
              <div className="ha-message-actions">
                <strong>{t('sideChat')}</strong>
                <Button size="sm" variant="ghost" onClick={() => navigate({ mode: 'chat', id: sideId })}>
                  {t('openInMain')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSideId(undefined)
                    setDetail(false)
                  }}
                >
                  {t('close')}
                </Button>
              </div>
              <iframe title={t('sideChat')} src={'?view=side&session=' + sideId} />
            </section>
          ) : (
            <Inspector
              run={current}
              permissionsControl={permissionsControl(true)}
              tools={scopedTools?.tools ?? []}
              toolsStatus={
                scopedTools
                  ? scopedTools.error === undefined
                    ? undefined
                    : errorText(scopedTools.error)
                  : t('loadingTools')
              }
              files={
                session && (
                  <WorkspaceFiles
                    key={session.id}
                    list={listFiles}
                    href={fileHref}
                    selected={previewPath}
                    onPreview={openPreview}
                    onBack={() => setPreviewPath(undefined)}
                    readPreview={readPreview}
                    previewKey={session.runs.findLast((r) => r.status !== 'running')?.id}
                  />
                )
              }
              view={detailView}
              onViewChange={setDetailView}
            />
          )
        }
        workspace={workspaceName}
        workspacePath={boundWorkspace?.directory}
        title={
          home
            ? t(mode === 'work' ? 'newTask' : 'newConversation')
            : (currentItem?.title ??
              attachmentPromptTitle(
                session?.title ??
                  session?.runs[0]?.prompt ??
                  t(mode === 'work' ? 'workTask' : 'conversation'),
              ))
        }
        navOpen={navOpen}
        onNavChange={setNav}
        navigationToggleRef={navigationToggle}
        restoreNavigationFocus={settings === null && navigationDialog === null}
        detailOpen={detailOpen}
        onDetailChange={setDetail}
      >
        {(error !== undefined || streamError) && (
          <Alert>{error === undefined ? t('streamReconnecting') : errorText(error)}</Alert>
        )}
        {missingWorkspace && draft && <Alert>{t('selectDraftWorkspace')}</Alert>}
        {unavailable && sessionReady && <Alert>{t('modelUnavailable', { model: unavailable })}</Alert>}
        {compactNotice?.command && (
          <output className="ha-compact-feedback">
            {t(compactNotice.status === 'busy' ? 'compactBusy' : 'compactEmpty')}
          </output>
        )}
        {id && (currentItem?.archived ?? session?.archived) && (
          <div className="ha-archived-notice">
            <span>{t('archivedNotice')}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void organize(id, { action: 'restore' }).catch(setError)}
            >
              {t('restoreSession')}
            </Button>
          </div>
        )}
        <ConversationPane
          intro={
            empty ? <ConversationStart mode={mode} workspace={home ? undefined : workspaceName} /> : undefined
          }
          suggestions={
            empty && mode === 'chat' ? (
              <PromptSuggestions
                disabled={blocked || !!unavailable}
                emptyWorkspace={info?.managedWorkspaces && draftWorkspaceId === info.defaultWorkspaceId}
                onSend={(text) => void send(text)}
              />
            ) : undefined
          }
          history={
            home ? (
              <RecentSessions items={ordered} mode={mode} onSelect={sessionListProps.onSelect} />
            ) : undefined
          }
          queue={
            session?.queue?.length ? (
              <MessageQueue
                key={session.id}
                items={session.queue}
                run={running?.profile === 'model' ? running.id : undefined}
                change={async (message, revision, action) => {
                  if (action.action === 'retry' && unavailable)
                    throw new LocalizedError({ code: 'MODEL_UNAVAILABLE' })
                  const options =
                    action.action === 'retry'
                      ? {
                          model:
                            model ??
                            (inWorkTask ? session.queue?.find((q) => q.id === message)?.model : null),
                          reasoningEffort,
                        }
                      : undefined
                  await api('sessions/' + session.id + '/queue/' + message, {
                    ...action,
                    revision,
                    ...options,
                  })
                }}
              />
            ) : null
          }
          composer={
            <Composer
              onFiles={(files) => void attach(files)}
              attaching={attaching}
              referenceSource={{
                scope: id ?? mode + '/' + draftWorkspaceId,
                files: listReferences,
                sessions: items.filter((item) => item.id !== id),
                selectSession: (other) => void attach(other),
              }}
              inputRef={composerInput}
              onCaret={(text, position) => {
                lastCaret.current = { key: composerKey, text, position }
              }}
              value={composerValue}
              placeholder={inWorkTask ? t('workFollowUp') : mode === 'work' ? t('workPrompt') : undefined}
              onChange={(text) => {
                setCompactNotice(undefined)
                if (edit) setEdit({ ...edit, text })
                else setDraft(text)
              }}
              onCancelEdit={edit ? cancelEdit : undefined}
              editRemovesFollowing={!!edit && edit.runId !== last?.id}
              disabled={blocked || (!!paused && !canQueue)}
              sendDisabled={!!unavailable}
              onQueue={canQueue ? (text) => void enqueue(text) : undefined}
              workspaceControl={
                (home || (mode === 'work' && !running && !paused)) && (
                  <>
                    {home && info?.defaultWorkspaceId && info.workspaces && draftWorkspaceId && (
                      <WorkspacePicker
                        key={mode}
                        defaultId={info.defaultWorkspaceId}
                        value={draftWorkspaceId}
                        workspaces={info.workspaces}
                        managedDefault={info.managedWorkspaces}
                        disabled={Boolean(sending)}
                        onPick={pickWorkspace}
                        onWorkspaceChange={manageWorkspace}
                        onChange={selectWorkspace}
                      />
                    )}
                    {home && mode === 'work' && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-pressed={goalEnabled}
                          onClick={() => setGoalEnabled(!goalEnabled)}
                        >
                          {t('workGoal')}
                        </Button>
                        {goalEnabled && (
                          <label>
                            <input
                              type="checkbox"
                              checked={recoverGoal}
                              onChange={(e) => setRecoverGoal(e.target.checked)}
                            />{' '}
                            {t('goalAutoResume')}
                          </label>
                        )}
                      </>
                    )}
                    {mode === 'work' && !running && !paused && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-pressed={/^\/plan(?:\s|$)/i.test(draft)}
                        disabled={blocked}
                        onClick={() => {
                          setDraft(
                            /^\/plan(?:\s|$)/i.test(draft)
                              ? draft.replace(/^\/plan\s*/i, '')
                              : '/plan ' + draft,
                          )
                          composerInput.current?.focus()
                        }}
                      >
                        {t('planFirst')}
                      </Button>
                    )}
                  </>
                )
              }
              permissionsControl={permissionsControl(false)}
              contextControl={
                <ContextPreview
                  state={unavailable ? { status: 'unavailable' } : context.state}
                  onRetry={context.retry}
                  onCompact={edit || unavailable ? undefined : () => void compact()}
                  compacting={compacting}
                  feedback={compactNotice?.command ? undefined : compactNotice?.status}
                  record={compactRecord}
                />
              }
              leadingControl={
                <ModelPicker
                  key={id ?? 'home'}
                  value={model}
                  disabled={!sessionReady || !info}
                  unavailable={!!unavailable}
                  isDefault={selection.isDefault}
                  onMakeDefault={id ? selection.makeDefault : undefined}
                  configured={modelsConfigured}
                  models={selection.models}
                  providers={configuredProviders}
                  loadModels={selection.loadModels}
                  onConfigure={openModelSettings}
                  reasoningEffort={reasoningEffort}
                  onReasoningEffortChange={(value) => {
                    if (!preset) return
                    const next = { ...effortPreferences, [preset.id]: value }
                    localStorage.setItem(effortPreferenceKey, JSON.stringify(next))
                    setEffortPreferences(next)
                  }}
                  onChange={selection.select}
                />
              }
              onFollowUp={running?.profile === 'model' ? (text) => void sendFollowUp(text) : undefined}
              running={!!running}
              onSend={(text) =>
                void (!edit && text === '/compact'
                  ? compact(true)
                  : mode === 'work' && !id
                    ? sendWork({ prompt: text })
                    : send(text))
              }
              onCancel={stopRun}
            />
          }
        >
          {inWorkTask && session?.runs.length ? (
            <WorkTask
              key={session.id}
              fileHref={fileHref}
              onPreview={openPreview}
              onGoal={async (expected, change) => {
                await api('sessions/' + session.id + '/goal', { expected, ...change })
              }}
              onDecision={async (item, decision) => {
                await api('sessions/' + session.id + '/workflow/' + item, decision)
              }}
              runs={session.runs}
              sourceHref={work ? '?session=' + work.sessionId : undefined}
            />
          ) : null}
          {session?.linkedRun && (
            <details className="ha-branch-origin" open id={'run-' + session.linkedRun.id}>
              <summary>{t('branchOriginalVersion')}</summary>
              <p>{attachmentPromptTitle(session.linkedRun.prompt)}</p>
              <Markdown>{session.linkedRun.events.findLast((e) => e.kind === 'answer')?.text ?? ''}</Markdown>
            </details>
          )}
          {session?.branch && !embeddedSide && (
            <div className="ha-branch-origin">
              <a href={'?session=' + session.branch.sessionId + '#run-' + session.branch.runId}>
                {t('branchOrigin')}
              </a>
            </div>
          )}
          {session?.runs.length ? (
            <MessageList
              initialRun={route.initialRun}
              fileHref={inWorkTask ? fileHref : undefined}
              onPreview={inWorkTask ? openPreview : undefined}
              runs={session.runs}
              selected={detailOpen && detailView === 'trace' ? current?.id : undefined}
              onInspect={inspect}
              work={inWorkTask}
              turnActions={
                info?.chatBranching && !inWorkTask && !embeddedSide
                  ? (run) => (
                      <ChatBranchActions
                        run={run}
                        side={session.branch?.kind !== 'side'}
                        create={(kind) => void forkChat(run, kind)}
                        open={(item) =>
                          item.branch?.kind === 'side'
                            ? openSide(item.id)
                            : navigate({ mode: 'chat', id: item.id })
                        }
                        items={items.filter(
                          (item) => item.branch?.sessionId === id && item.branch?.runId === run.id,
                        )}
                      />
                    )
                  : undefined
              }
              onEditPrompt={info?.chatEditing && mode === 'chat' ? editPrompt : undefined}
              quotes={{
                targets: edit || embeddedSide ? [] : items.filter((item) => item.id !== id && !item.archived),
                insert: quoteAnswer,
              }}
              editDisabled={blocked || !!running || !!session?.queue?.length}
              onApproval={async (approval, allow, always) => {
                await api('sessions/' + session.id + '/approvals/' + approval, { allow, always })
              }}
              afterLast={
                paused ? (
                  <div className="ha-work-actions">
                    <Button size="sm" disabled={blocked} onClick={() => void updatePausedWork('resume')}>
                      {t('resumeWork')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={blocked}
                      onClick={() => void updatePausedWork('end')}
                    >
                      {t('endPausedWork')}
                    </Button>
                  </div>
                ) : undefined
              }
              finalAction={
                !paused &&
                mode === 'chat' &&
                !embeddedSide &&
                id &&
                last?.status === 'answer' &&
                info?.workTools && (
                  <WorkAction
                    busy={sending === 'work'}
                    disabled={blocked || !!unavailable}
                    onStart={() => void sendWork({ sessionId: id, sourceRunId: last.id })}
                  />
                )
              }
            />
          ) : !empty && !error ? (
            <output className="ha-conversation-state">{t('loadingConversation')}</output>
          ) : null}
        </ConversationPane>
      </SplitLayout>
      <Schedules
        open={navigationDialog === 'schedules'}
        onOpenChange={(open) => setNavigationDialog(open ? 'schedules' : null)}
        finalFocus={navigationFocus}
        model={model}
        workspaceId={recordWorkspaceId ?? draftWorkspaceId}
        onOpenTask={(id) => navigate({ mode: 'work', id })}
      />
      <SessionSearchDialog
        open={navigationDialog === 'search'}
        onOpenChange={(open) => setNavigationDialog(open ? 'search' : null)}
        items={items}
        workspaces={info?.workspaces}
        defaultWorkspaceId={info?.defaultWorkspaceId}
        service={info?.sessionSearch ? sessionSearch : undefined}
        finalFocus={navigationFocus}
        onSelect={(item) => {
          setNavigationDialog(null)
          if (item.id !== id) navigate({ mode: sessionMode(item), id: item.id })
        }}
      />
      <SettingsDialog
        open={settings !== null}
        onOpenChange={(open) => setSettings(open ? 'general' : null)}
        showTrigger={false}
        finalFocus={() => {
          if (focusComposer.current) {
            focusComposer.current = false
            return composerInput.current
          }
          return navigationFocus()
        }}
        onLocaleChange={onLocaleChange}
        computerAccess={info?.computerAccess ? computerAccess : undefined}
        workAccess={
          info?.workAccess
            ? {
                ...workAccess,
                save: async (access) => {
                  const saved = await workAccess.save(access)
                  setInfo((prev) => prev && { ...prev, workAccess: saved })
                  return saved
                },
              }
            : undefined
        }
        sessionWorkPermissions={info?.sessionWorkPermissions}
        appearance={{
          value: theme,
          onChange: changeTheme,
          reading: {
            value: reading,
            onChange: (next) => {
              localStorage.setItem('lohu.readingLayout', next)
              setReading(next)
            },
          },
          accent: {
            value: themeAccent,
            onChange: changeThemeAccent,
            customColor: customAccent,
            onCustomColorChange: changeCustomAccent,
          },
        }}
        initialConnection={settings === 'models' ? providers[0]?.id : undefined}
        extensionPanels={{
          plugins: (
            <PluginSettingsPanel
              load={loadPlugins}
              importFolder={(signal) =>
                api<AgentPluginSummary[] | null>('extensions/plugins/pick', {}, signal)
              }
              change={async (change, signal) => {
                const next = await api<AgentPluginSummary[]>('extensions/plugins', change, signal)
                refreshExtensions((revision) => revision + 1)
                return next
              }}
            />
          ),
          skills: skillWorkspaceId && (
            <SkillSettingsPanel
              key={skillWorkspaceId}
              defaultForNew={info?.managedWorkspaces && skillWorkspaceId === info.defaultWorkspaceId}
              workspace={
                boundWorkspace?.parentId
                  ? t('skillSessionWorkspace')
                  : (workspaceName ??
                    (skillWorkspaceId === info?.defaultWorkspaceId
                      ? t('defaultWorkspace')
                      : (info?.workspaces?.find(({ id }) => id === skillWorkspaceId)?.name ??
                        t('defaultWorkspace'))))
              }
              load={loadSkills}
              change={async (name, enabled, signal) => {
                const next = await api<SkillSummary[]>(
                  'extensions/skills',
                  { workspaceId: skillWorkspaceId, name, enabled },
                  signal,
                )
                refreshExtensions((revision) => revision + 1)
                return next
              }}
              onUse={(name) => {
                setDraft('$' + name + ' ' + draft.replace(/^\s*\$[^\s]+\s*/u, ''))
                focusComposer.current = true
                setSettings(null)
              }}
            />
          ),
          mcp: (
            <McpSettingsPanel
              load={loadMcpConnections}
              change={async (change, signal) => {
                const next = await api<McpConnection[]>('extensions/mcp', change, signal)
                refreshExtensions((revision) => revision + 1)
                return next
              }}
              test={(name, signal) => api<McpCatalogTool[]>('extensions/mcp/test', { name }, signal)}
            />
          ),
        }}
        webSearch={
          info?.modelSettings && {
            settings: info.modelSettings.webSearch,
            save: (webSearch, signal) => saveModelSettings({ webSearch }, signal),
          }
        }
        connections={[
          ...providers,
          ...(info?.modelProviders ? [{ id: newCustomProvider, name: t('customProvider') }] : []),
        ].map((provider) => ({
          ...provider,
          load: loadModelSettings,
          loadModels: selection.loadModels,
          test: testModelSettings,
          save: saveModelSettings,
          remove: (signal: AbortSignal) =>
            saveModelSettings({ provider: provider.id }, signal, 'model-settings/remove'),
        }))}
      />
    </ThemeScope>
  )
}
