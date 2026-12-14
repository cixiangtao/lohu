import { messageText, type MessageReference } from './messages.ts'
import type { Locale } from './locale.ts'
import type { WorkUpdate } from './workflow.ts'
import type { GoalSettings, WorkGoal } from './work-goal.ts'
export * from './work-goal.ts'
export * from './workflow.ts'
export * from './locale.ts'
export * from './messages.ts'
export * from './extensions.ts'
export * from './attachments.ts'
export * from './message-quotes.ts'
export { formatTokenCount } from './token-format.ts'

export type Profile = 'scripted' | 'model'
export type Mode = 'chat' | 'work'

export interface ToolRequest {
  id: string
  name: string
  args: string
}
/** Immutable snapshot of a successful Work write. Its event supplies the run and tool call IDs. */
export type WorkFileChange = { path: string; content: string } & (
  | { operation: 'create' }
  | { operation: 'edit' | 'delete'; patch?: string }
)
/** Counts reported by the model provider for one request. Breakdowns are included in input and output. */
export interface ModelUsage {
  input: number
  output: number
  total: number
  cachedInput?: number
  reasoningOutput?: number
}

/** The target of a side-effecting tool call presented to the operator. */
export type ToolApprovalTarget =
  | { kind: 'patch'; files: { path: string; operation: 'create' | 'edit' | 'delete' }[] }
  | { kind: 'file'; path: string; operation: 'create' | 'edit' }
  | { kind: 'mcp'; server: string; tool: string }
  | { kind: 'computer'; tool: string }
  | { kind: 'proxy'; url: string }
  | { kind: 'schedule'; operation: string; details: string }
  | { kind: 'command'; command: string; directory: string }

export interface ScheduleSummary {
  id: string
  prompt: string
  model: string
  workspaceId: string | null
  cron: string | null
  at: number | null
  timeZone: string
  enabled: boolean
  nextAt: number | null
  history: { due: number; taskId?: string; status: Run['status'] | 'pending'; error: string | null }[]
}

/** The local policy for built-in desktop tools in Work. */
export type ComputerAccess = 'ask' | 'full'

/** Desktop grants cover only built-in desktop operations. */
export type WorkAccess = 'ask' | 'desktop' | 'full'
export type FileSandbox = 'read-only' | 'workspace' | 'full'

/** Approval mode and extra directories granted to the built-in file tools of one Work task. */
export interface WorkPermissions {
  requireRead?: boolean
  access: WorkAccess
  /** Older sessions use workspace confinement. Approval and filesystem scope are independent. */
  sandbox?: FileSandbox
  writableDirectories: string[]
}

export function isWorkAccess(value: unknown): value is WorkAccess {
  return value === 'ask' || value === 'desktop' || value === 'full'
}

export function isWorkPermissions(value: unknown): value is WorkPermissions {
  return (
    !!value &&
    typeof value === 'object' &&
    'access' in value &&
    isWorkAccess(value.access) &&
    (!('requireRead' in value) || typeof value.requireRead === 'boolean') &&
    (!('sandbox' in value) ||
      value.sandbox === undefined ||
      value.sandbox === 'read-only' ||
      value.sandbox === 'workspace' ||
      value.sandbox === 'full') &&
    'writableDirectories' in value &&
    Array.isArray(value.writableDirectories) &&
    value.writableDirectories.every((directory: unknown) => typeof directory === 'string')
  )
}

export interface ToolApproval {
  id: string
  callId: string
  target: ToolApprovalTarget
  canAlwaysAllow?: boolean
  alwaysScope?: 'session'
}
/** A user-visible text fragment from the current model request. */
export interface ModelOutputDelta {
  /** The reasoning channel contains a provider-supplied summary. */
  channel: 'answer' | 'commentary' | 'reasoning'
  text: string
}

/** Durable original content for a tool result. Text offsets use UTF-16 code units. */
export interface ToolOutputReference {
  /** Medium results remain inline until an individual request needs clipping. */
  inline?: boolean
  sessionId: string
  runId: string
  id: string
  length: number
  images: string[]
}

/** Tool request batches keep the exact pairing needed to reconstruct model history. */
export type AgentEvent = (
  | { kind: 'work-goal'; text: string; goal: WorkGoal | null }
  | { kind: 'manual-compact'; text: string; record: CompactRecord }
  | { kind: 'workspace-changes'; text: string; changes: WorkspaceChange[]; unavailable?: boolean }
  | { kind: 'workflow'; text: string; update: WorkUpdate }
  | { kind: 'follow-up'; messageId: string; text: string }
  | { kind: 'step'; text: string }
  | ({ kind: 'model-output' } & ModelOutputDelta)
  | { kind: 'work-start'; text: string; model?: string; reasoningEffort?: ReasoningEffort }
  | { kind: 'work-permissions'; text: string; permissions: WorkPermissions }
  | { kind: 'work-summary'; text: string; throughRequest: number; summary: string }
  | { kind: 'tool-started'; text: string; callId: string }
  | { kind: 'approval'; text: string; approval: ToolApproval }
  | { kind: 'approval-decision'; text: string; approvalId: string; allow: boolean }
  | { kind: 'context'; text: string; request: number; budget: ContextBudget; phase?: 'handoff' }
  | {
      kind: 'usage'
      text: string
      request: number
      phase: 'run' | 'handoff' | 'summary'
      model?: string
      usage: ModelUsage
    }
  | { kind: 'request'; calls: ToolRequest[]; text: string }
  | {
      kind: 'result'
      id: string
      text: string
      failed: boolean
      output?: ToolOutputReference
      artifact?: string
      change?: WorkFileChange
      changes?: WorkFileChange[]
    }
  | { kind: 'brief'; text: string }
  | { kind: 'answer' | 'error' | 'cancelled' | 'paused' | 'resumed'; text: string; automatic?: boolean }
) & { notice?: MessageReference }

/** Resolves Lohu-owned events while preserving saved content from older runs or plugins. */
export function eventText(event: AgentEvent, locale: Locale): string {
  return event.notice ? messageText(event.notice, locale) : event.text
}

export interface Run {
  id: string
  profile: Profile
  /** Provider-qualified selection captured when starting the turn, even without usage events. */
  model?: string
  prompt: string
  status: 'running' | 'answer' | 'error' | 'cancelled' | 'paused'
  events: AgentEvent[]
}

export function effectivePrompt(run: Run): string {
  return [
    run.prompt,
    ...run.events.filter((event) => event.kind === 'follow-up').map((event) => event.text),
  ].join('\n\n')
}

/** Resolves the status change recorded by an event, if it changes the run lifecycle. */
export function runStatusForEvent(kind: AgentEvent['kind']): Run['status'] | undefined {
  if (kind === 'resumed') return 'running'
  if (kind === 'answer' || kind === 'error' || kind === 'cancelled' || kind === 'paused') return kind
}
export interface Session {
  id: string
  /** A saved title takes precedence over an edited prompt or a branch point. */
  title?: string
  archived?: boolean
  mode?: Mode
  branch?: ChatBranch
  /** Read-only version requested by a link to a turn subsequently edited in this Chat. */
  linkedRun?: Run
  work?: WorkSource
  workPermissions?: WorkPermissions
  workspaceId?: string
  workspace?: Workspace
  cursor: number
  runs: Run[]
  /** Pending operator messages in FIFO order, when supported by the session store. */
  queue?: QueuedPrompt[]
}

/** Returns the original Work brief, including the prepared brief from a Chat handoff. */
export function workBrief(run: Run): string {
  return run.events.find((event) => event.kind === 'brief')?.text ?? run.prompt
}

export function collectArtifactPaths(paths: Set<string>, event: Extract<AgentEvent, { kind: 'result' }>) {
  if (event.failed) return
  if (event.artifact) paths.add(event.artifact)
  for (const change of event.changes ?? (event.change ? [event.change] : [])) {
    if (change.operation === 'delete') paths.delete(change.path)
    else paths.add(change.path)
  }
}

/** Collects paths confirmed by tool results, including files written before a cancellation. */
export function workArtifacts(runs: readonly Run[]): string[] {
  const paths = new Set<string>()
  for (const run of runs) {
    for (const event of run.events) {
      if (event.kind === 'result') collectArtifactPaths(paths, event)
    }
  }
  return [...paths]
}

export interface SessionSummary {
  id: string
  mode?: Mode
  branch?: ChatBranch
  work?: WorkSource
  workspaceId?: string
  /** The project was removed from navigation. The session still uses its original directory. */
  ungrouped?: boolean
  /** Start time of the latest run in Unix milliseconds. Legacy runs can lack a timestamp. */
  updatedAt?: number
  title: string
  pinned?: boolean
  archived?: boolean
  count: number
  status: Run['status'] | null
  attention?: SessionAttention
}
export type SessionAction =
  | { action: 'rename'; title: string }
  | { action: 'pin' | 'unpin' | 'archive' | 'restore' }

export function validDisplayName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    Array.from(value.trim()).length <= 80 &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
  )
}
export interface SessionAttention {
  /** Cursor of the latest completion notice, used to acknowledge only rendered content. */
  completed: number
  unread: boolean
  manual: boolean
  failed: boolean
  waiting?: 'approval' | 'question' | 'plan'
}
export type ReadAction = 'read' | 'unread' | 'seen'
export interface SessionListPage {
  revision: number | null
  modelSettingsRevision?: string
  items?: SessionSummary[]
  workspaces?: Workspace[]
}
/** Public tool metadata. The optional notice localizes the display description. */
export interface ToolSummary {
  name: string
  description: string
  descriptionMessage?: MessageReference
}

/** Resolves the catalog description for this locale when a tool supplies one. */
export function toolDescription(tool: ToolSummary, locale: Locale): string {
  return tool.descriptionMessage ? messageText(tool.descriptionMessage, locale) : tool.description
}

export interface RuntimeInfo {
  profile: Profile
  model?: string
  /** OpenAI connection status for clients predating provider selection. */
  modelSettings?: ModelSettings
  modelSettingsRevision?: string
  modelProviders?: ModelProviderInfo[]
  computerAccess?: ComputerAccess
  workAccess?: WorkAccess
  sessionWorkPermissions?: boolean
  workspace: string
  defaultWorkspaceId?: string
  managedWorkspaces?: boolean
  projectHistory?: boolean
  sessionSearch?: boolean
  chatEditing?: boolean
  chatBranching?: boolean
  sessionReadState?: boolean
  sessionOrganization?: boolean
  workspaceOrganization?: boolean
  workspaces?: Workspace[]
  tools: ToolSummary[]
  workTools?: RuntimeInfo['tools']
}

/** A registered local directory. The ID stays with saved sessions and tasks. */
export interface Workspace {
  id: string
  name: string
  directory: string
  /** The default workspace that allocated this session directory. */
  parentId?: string
}

export type WorkspaceAction =
  | { action: 'rename'; name: string }
  | { action: 'move'; target: string; after: boolean }
  | { action: 'remove' }

/** A visible entry returned by workspace history or the operator's session search. */
export interface WorkspaceHistoryHit {
  session_id: string
  title: string
  mode: Mode
  run_id: string
  event: number
  kind: string
  tool?: string
  offset: number
  excerpt: string
}
export interface WorkspaceHistoryResults {
  hits: WorkspaceHistoryHit[]
  previous_skip?: number
  next_skip?: number
}
export interface HistoryTextPage {
  text: string
  offset: number
  previous_offset?: number
  next_offset?: number
}

/** The Chat turn that supplied a Work task's context. */
export interface WorkSource {
  sessionId: string
  runId: string
}

/** The source turn and presentation chosen when a Chat was forked. */
export interface ChatBranch extends WorkSource {
  kind: 'branch' | 'side'
}

/** The task ID doubles as an idempotency key for retries of the handoff request. */
export interface WorkRequest extends ModelRunOptions {
  taskId: string
  sourceRunId: string
  permissions?: WorkPermissions
  model?: string | null
}

/** Starts Work from a directly entered brief instead of a Chat turn. */
export interface DirectWorkRequest extends RunRequest {
  goal?: GoalSettings
  taskId: string
  workspaceId?: string
  permissions?: WorkPermissions
}

/** Omitting this preference keeps web search on the current conversation's provider and model. */
export interface WebSearchSettings {
  mode: 'fixed' | 'fallback'
  /** A durable model reference, including the provider for non-OpenAI models. */
  model: string
}

/** Public settings for the workbench. The stored API key is represented by its presence. */
export interface ModelSettings {
  provider: string
  hasApiKey: boolean
  webSearch?: WebSearchSettings
}

export interface ModelPreset {
  id: string
  label: string
  reasoningEfforts?: readonly ReasoningEffort[]
}

/** Generation protocols supported by a user-defined model connection. Paths are relative to its API root. */
export const modelProtocols = {
  'chat-completions': { label: 'OpenAI Chat Completions', path: '/chat/completions', auth: 'bearer' },
  responses: { label: 'OpenAI Responses', path: '/responses', auth: 'bearer' },
  messages: { label: 'Anthropic Messages', path: '/messages', auth: 'header' },
} as const
export type ModelProtocol = keyof typeof modelProtocols
export type ModelAuth = 'bearer' | 'header' | 'none'

export interface CustomModelEndpoint {
  /** Models declared to accept image tool results on this endpoint. */
  imageModelIds?: string[]
  protocol: ModelProtocol
  requestPath: string
  auth: ModelAuth
  keyHeader?: string
  stream: boolean
}

export interface CustomModelConnection extends CustomModelEndpoint {
  name: string
  baseURL: string
  modelIds: string[]
}

/** Public catalog supplied by an adapter. Preset IDs are native to the provider. */
export interface ModelProviderDefinition {
  id: string
  name: string
  keyUrl?: string
  /** The user-configured API root of a compatible connection. */
  baseURL?: string
  custom?: CustomModelEndpoint
  /** Fetch the account catalog when the user opens the model picker. */
  remoteCatalog?: boolean
  models: readonly ModelPreset[]
}

export interface ModelProviderInfo extends ModelProviderDefinition {
  hasApiKey: boolean
  supportsWebSearch?: boolean
}

/** Existing provider IDs may reuse their stored key. A new compatible connection supplies its own key. */
export interface ModelSettingsUpdate extends Partial<CustomModelConnection> {
  provider?: string
  apiKey?: string
  /** Sent alone. A null window restores the standard size for this qualified model. */
  contextPreference?: { model: string; window: 'extended' | number | null }
  /** Sent on its own. Null restores the conversation model. */
  webSearch?: WebSearchSettings | null
  /** Native IDs for this provider only. Never treat a saved order as a model catalog. */
  modelOrder?: string[]
}

/** Preserve the catalog's relative order for newly discovered models and ignore missing IDs. */
export function orderModels<T>(
  items: readonly T[],
  order: readonly string[] | undefined,
  id: (item: T) => string,
): T[] {
  if (!order?.length) return [...items]
  const rank = new Map(order.map((value, index) => [value, index]))
  return [...items].sort((a, b) => (rank.get(id(a)) ?? order.length) - (rank.get(id(b)) ?? order.length))
}

export interface ModelCatalog {
  configured: boolean
  models: string[]
  modelSettingsRevision?: string
}

const reasoningEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export type ReasoningEffort = (typeof reasoningEfforts)[number]

/** Generation settings captured when a run starts. Omitted values use provider defaults. */
export interface ModelRunOptions {
  reasoningEffort?: ReasoningEffort
}

/** An explicit null selects the local loop. An omitted ID uses the runtime default. */
export interface RunRequest extends ModelRunOptions {
  prompt: string
  model?: string | null
}

export interface QueuedPrompt extends RunRequest {
  id: string
  revision: number
  problem?: MessageReference
}
export type QueueAction =
  | { action: 'edit'; prompt: string }
  | { action: 'remove' }
  | { action: 'steer'; runId: string }
  | ({ action: 'retry' } & Pick<RunRequest, 'model' | 'reasoningEffort'>)

/** Resends an edited Chat prompt in place using the caller's view of the conversation. */
export interface ChatEditRequest extends RunRequest {
  /** The replacement run ID, reused if the same edit is retried. */
  editId: string
  cursor: number
}

/** Identifies the mode and workspace of a draft or an existing session. */
export interface SessionScope {
  mode: Mode
  /** Select the same model-specific tools as the next run. */
  model?: string
  sessionId?: string
  workspaceId?: string
  /** The new Work will use its prompt as a persistent goal. */
  draftGoal?: boolean
}

/** Inputs for a local preview of the next Chat or Work request. */
export interface ContextPreviewRequest extends SessionScope {
  model: string
  prompt: string
  /** In Chat, preview only the history preceding this turn. */
  beforeRunId?: string
  /** Additional directory instructions for a Work draft before the session exists. */
  writableDirectories?: string[]
}

export const minimumContextWindow = 1024
export const maximumContextWindow = 10_000_000

/** Validate untrusted catalog sizes and manual overrides before using them in the planner. */
export function isContextWindow(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= minimumContextWindow &&
    value <= maximumContextWindow
  )
}

export interface ContextWindowPolicy {
  source: 'preset' | 'catalog' | 'fallback'
  standard: number | null
  extended?: number
  preference?: 'extended' | number
}

/** A refreshed provider catalog can reduce the window available to a saved preference. */
export function resolveContextWindow({ standard, extended, preference }: ContextWindowPolicy) {
  if (typeof preference === 'number' && isContextWindow(preference))
    return Math.min(preference, extended ?? standard ?? preference)
  return preference === 'extended' ? (extended ?? standard) : standard
}

/** Estimated input tokens for the first model request, before any new tool calls. */
export interface ContextAnalysis {
  /** Full input and output window, if the model's capacity is known. */
  contextWindow: number | null
  windowPolicy?: ContextWindowPolicy
  /** Output tokens explicitly requested by the provider adapter. */
  outputReserve?: number
  /** Some APIs also publish a separate upper bound for input alone. */
  maxInputTokens?: number
  budget?: ContextBudget
  tokens: {
    instructions: number
    history: number
    toolDefinitions: number
    toolHistory: number
    draft: number
  }
}

/** Local input budget and the history changes made for a single request. */
export interface ContextBudget {
  /** Selected total window before reserving space for output. Absent for the compatibility fallback. */
  resolvedWindow?: number
  inputLimit: number
  estimatedInput: number
  /** Journal sources the model can consult on demand, independent of the turns included in this input. */
  historyLookup?: 'session' | 'source' | 'session-and-source'
  retainedTurns: number
  summarizedTurns: number
  omittedTurns: number
  clippedToolResults: number
  summary?: { user: string; answer: string }[]
}

/** Checks the wire value. Each model can support a subset of these levels. */
export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return reasoningEfforts.some((effort) => effort === value)
}

/** Existing unqualified model IDs and settings belong to this provider. */
export const legacyModelProvider = 'openai'

/** Settings actions. The earlier name defaults to the original Chat Completions connection. */
export const newCustomProvider = 'custom'
export const newCompatibleProvider = 'openai-compatible'

export function isProviderModelId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && /^[\w.@~:+-]+(?:\/[\w.@~:+-]+)*$/.test(value)
}

/** Builds a durable run ID and keeps historical OpenAI preferences and checkpoints readable. */
export function modelReference(provider: string, model: string): string {
  return provider === legacyModelProvider && !model.includes('/') ? model : provider + '/' + model
}

/** Splits only the provider prefix, preserving slashes and fine-tuning identifiers in the native ID. */
export function parseModelReference(value: unknown) {
  if (typeof value !== 'string') return
  const slash = value.indexOf('/')
  const provider = slash < 0 ? legacyModelProvider : value.slice(0, slash)
  const model = slash < 0 ? value : value.slice(slash + 1)
  if (/^[a-z][a-z0-9-]{0,63}$/.test(provider) && isProviderModelId(model)) return { provider, model }
}

/** Validates a model reference accepted by Chat, Work, previews and schedules. */
export function isModelId(value: unknown): value is string {
  return parseModelReference(value) !== undefined
}

export interface CompactRecord {
  /** Older records are manual, local excerpts. */
  trigger?: 'manual' | 'auto'
  method?: 'model' | 'local'
  model?: string
  usage?: ModelUsage
  throughRunId: string
  fromRound: number
  throughRound: number
  turns: number
  retainedTurns: number
  beforeTokens: number
  afterTokens: number
  summary: string
}
export type CompactResult = { status: 'compacted'; record: CompactRecord } | { status: 'empty' | 'busy' }
/** Both triggers share the original manual-compact journal format. */
export function latestManualCompact(runs: readonly Run[]) {
  for (let i = runs.length - 1; i >= 0; i--) {
    const event = runs[i].events.findLast((e) => e.kind === 'manual-compact')
    if (event) return event.record
  }
}
export interface WorkspaceChange {
  path: string
  status: 'added' | 'deleted' | 'modified'
  preexisting: boolean
  patch?: string
  mode?: string
}

export interface WorkspaceEntry {
  name: string
  kind: 'directory' | 'file'
}

/** A name relative to the working directory used by the conversation's file tools. */
export interface WorkspaceFileReference {
  path: string
  kind: WorkspaceEntry['kind']
}

export interface WorkspacePreview {
  kind: 'text' | 'markdown' | 'html' | 'image' | 'pdf' | 'binary'
  revision: string
  size: number
  text?: string
  next?: number
}

export interface Change {
  sequence: number
  runId: string
  event:
    | AgentEvent
    | { kind: 'started'; profile: Profile; model?: string; prompt: string; replacesRunId?: string }
    | { kind: 'queue-changed'; id: string; item?: QueuedPrompt }
}
