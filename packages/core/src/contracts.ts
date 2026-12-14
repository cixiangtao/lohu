import { latestManualCompact } from '@lohu/protocol'
import type {
  Profile,
  ToolRequest,
  Run,
  Session,
  AgentEvent,
  SessionSummary,
  SessionAction,
  RunRequest,
  QueuedPrompt,
  QueueAction,
  Change,
  ReasoningEffort,
  ModelRunOptions,
  ModelUsage,
  ModelOutputDelta,
  Mode,
  WorkSource,
  ChatBranch,
  ReadAction,
  WorkPermissions,
  Workspace,
  WorkspaceAction,
  WorkGoal,
  ToolOutputReference,
  WorkFileChange,
  ToolApprovalTarget,
  ContextAnalysis,
  ContextBudget,
} from '@lohu/protocol'
export type { Profile, ToolRequest, Run, Session, AgentEvent } from '@lohu/protocol'
import type { Context } from 'cordis'
import { effectivePrompt, LocalizedError, messageText, type MessageReference } from '@lohu/protocol'

export interface ToolDescription {
  name: string
  description: string
  parameters: Record<string, unknown>
  descriptionMessage?: MessageReference
}

/** A base64 image returned by a tool for use during the current run. */
export interface ToolImage {
  mimeType: string
  data: string
}

/** Bounds the number and total base64 length of tool images retained in one request. */
export const toolImageLimits = { count: 4, base64Length: 8 * 1024 * 1024 }

const imageMimeTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

/** Media types accepted by the model-facing tool image pipeline. */
export function isToolImageMimeType(value: string): value is (typeof imageMimeTypes)[number] {
  return imageMimeTypes.some((mimeType) => mimeType === value)
}

/** Selects supported image parts within the model request's size and count limits. */
export function selectToolImages(images: readonly ToolImage[]) {
  let remaining = toolImageLimits.base64Length
  const selected: ToolImage[] = []
  for (const image of images) {
    if (selected.length === toolImageLimits.count) break
    const { mimeType, data } = image
    if (!isToolImageMimeType(mimeType) || data.length > remaining || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data))
      continue
    remaining -= data.length
    selected.push(image)
  }
  return selected
}

export interface ToolService {
  /** The host explicitly vouches that every tool in this service is read-only. Required in Chat. */
  readOnly?: boolean
  catalog: ToolDescription[]
  /** A durable interactive call can reattach after restart without replaying an external action. */
  waitsForUser?(call: ToolRequest): boolean
  /** Resolves the user-visible target before a side-effecting call executes. */
  approval?(
    call: ToolRequest,
    signal?: AbortSignal,
  ): ToolApprovalTarget | undefined | Promise<ToolApprovalTarget | undefined>
  /** Returns result text and can report a file write or transient model images separately. */
  execute(
    call: ToolRequest,
    signal?: AbortSignal,
    reportChange?: (change: WorkFileChange) => void,
    reportImages?: (images: ToolImage[]) => void,
  ): Promise<string>
}

export interface WebSearchResult {
  summary: string
  sources: { url: string; title: string }[]
}

/** Search is bound to a single model and credential when the run starts. */
export interface WebSearch {
  provider: string
  model: string
  search(query: string, signal?: AbortSignal): Promise<WebSearchResult>
}

/** The mode and resolved working directory for a tool contribution. */
export interface ToolScope {
  mode: Mode
  imageInput?: boolean
  webSearch?: WebSearch
  /** Returns the current grant at dispatch, including edits made during an approval. */
  permissions?: () => WorkPermissions | undefined
  watchPermissions?: (listener: () => void) => () => void
  directory: string
  /** Isolates tools with transient state when a new run starts. */
  runId?: string
  sessionId?: string
  model?: string
  workspaceId?: string
  workspaceParentId?: string
}

/** Supplies already-discovered tool services for a scope. Discovery and connection setup belong to the provider. */
export interface ToolProvider {
  forScope(scope: ToolScope): readonly ToolService[]
}

/** Skill instructions and tools visible for a single run or context preview. */
export interface SkillContext {
  instructions: string
  tools: ToolService
  selected?: string
}

/** Discovers configured skills after the session's workspace has been resolved. */
export interface SkillProvider {
  forScope(scope: ToolScope, prompt: string): Promise<SkillContext | undefined>
}

export type Message =
  | { role: 'user' | 'assistant'; text: string }
  | { role: 'request'; calls: ToolRequest[]; text: string }
  | {
      role: 'tool'
      id: string
      text: string
      failed?: boolean
      images?: ToolImage[]
      output?: ToolOutputReference
    }

export type Decision =
  | { kind: 'tools'; calls: ToolRequest[]; text: string }
  | { kind: 'answer'; text: string }

/** The latest durable summary replaces the tool batches it covers in model context. */
export function savedWorkProgress(summary: string): Message {
  return { role: 'assistant', text: 'Saved Work progress for reference:\n' + summary }
}

export interface ModelService {
  /** The selected model and its transport both accept image tool results. */
  imageInput?: boolean
  /** Reports optional display fragments and returns the complete decision used for execution and history. */
  decide(
    messages: Message[],
    tools: ToolDescription[],
    signal: AbortSignal,
    contextInstructions?: string,
    reportUsage?: (usage: ModelUsage) => void,
    reportOutput?: (delta: ModelOutputDelta) => void,
  ): Promise<Decision>
  /** Previews the request locally, without invoking the model or executing tools. */
  analyzeContext?(input: ModelContextInput): ContextAnalysis
}

/** The visible inputs to the first provider request of a run. */
export interface ModelContextInput {
  history: Message[]
  prompt: string
  tools: ToolDescription[]
  taskInstructions?: string
}

/** A model instance and its public identifier, held for the full duration of one run. */
export interface ModelSelection {
  name?: string
  reasoningEffort?: ReasoningEffort
  webSearch?: WebSearch
  service: ModelService
}

/** Selects the configured model for a new run, or delegates to the default loop when unset. */
export interface ModelProvider {
  current(name?: string, options?: ModelRunOptions): ModelSelection | undefined
}

export interface LoopInput {
  /** Completed history available for incremental compaction on a new turn. */
  historyRuns?: Run[]
  prepareResult?: (result: ToolResult, images?: ToolImage[]) => ToolResult
  storedOutputs?: StoredOutputs
  planPending?: () => boolean
  prompt: string
  history: Message[]
  historyLookup?: ContextBudget['historyLookup']
  signal: AbortSignal
  contextInstructions?: string
  refreshInstructions?: () => Promise<string | undefined>
  followUps?: readonly string[]
  authorize?: (call: ToolRequest, target: ToolApprovalTarget) => Promise<boolean>
}
export interface LoopService {
  run(input: LoopInput): AsyncIterable<AgentEvent>
}
export class SessionBusy extends LocalizedError {}
export class ModelUnavailable extends LocalizedError {}
export class WorkspaceError extends LocalizedError {}
/** The tool was dispatched, but its result could not be confirmed. */
export class ToolOutcomeUnknown extends LocalizedError {}

/** Builds a system event with presentation metadata and a fallback for older clients. */
export function runNotice<T extends 'step' | 'answer' | 'error' | 'cancelled' | 'paused' | 'resumed'>(
  kind: T,
  notice: MessageReference,
) {
  return { kind, text: messageText(notice), notice }
}

/** Stores canonical workspace directories alongside the records that reference them. */
export interface WorkspaceStore {
  defaultWorkspace: Workspace
  list(): Workspace[]
  get(id: string): Workspace | undefined
  add(directory: string): Workspace
  organize?(id: string, change: WorkspaceAction): boolean
}

export type ToolResult = Extract<AgentEvent, { kind: 'result' }>
export interface OutputPayload {
  reference: ToolOutputReference
  text: string
  images: ToolImage[]
}
export interface StoredOutputs {
  text(ref: ToolOutputReference, offset: number, length: number): string
  image(ref: ToolOutputReference, index: number): ToolImage
}

export interface ProjectSessionEntry {
  session_id: string
  mode: Mode
  title: string
  source?: WorkSource
}

export interface HistoryRecords {
  runs(order: 'oldest' | 'newest', session?: string): Iterable<{ run: Run; session: ProjectSessionEntry }>
  read(session: string, run: string): Run | undefined
}

/** Scoped to one persisted workspace binding and the caller's pinned handoff. */
export interface ProjectHistory extends HistoryRecords {
  sessionId: string
  sourceId?: string
  workspace: Workspace
  list(skip: number, limit: number, parent?: string): ProjectSessionEntry[]
}

export type QueueClaim = Pick<QueuedPrompt, 'id' | 'revision'>
export interface SessionQueueStore {
  head(session: string): QueuedPrompt | undefined
  sessions(): string[]
  add(session: string, afterRun: string, id: string, request: RunRequest): void
  change(session: string, claim: QueueClaim, change: Exclude<QueueAction, { action: 'steer' }>): void
  block(session: string, claim: QueueClaim, problem: MessageReference): void
  wasSteered(session: string, claim: QueueClaim, run: string): boolean
  steer(session: string, claim: QueueClaim, run: string): void
}

export interface SessionStore {
  queue?: SessionQueueStore
  projectHistory?(session: string): ProjectHistory | undefined
  /** Local operator search across visible turns. Never supply this to a model tool. */
  sessionSearch?(workspaceId?: string): HistoryRecords
  outputs?: StoredOutputs
  /** Appends operator or host metadata to an existing turn, including a completed turn. */
  annotate?(
    session: string,
    run: string,
    cursor: number,
    event: Extract<AgentEvent, { kind: 'workflow' | 'manual-compact' | 'work-goal' }>,
  ): boolean
  reviewBaselines?: { get(run: string): string | undefined; save(run: string, snapshot: string): void }
  workspaces?: WorkspaceStore
  /** Optional for stores that predate task-scoped grants. */
  workPermissions?: {
    get(session: string): WorkPermissions | undefined
    set(session: string, permissions: WorkPermissions, expected?: WorkPermissions): boolean
  }
  list(): SessionSummary[]
  organize?(session: string, change: SessionAction): boolean
  changes(session: string, after: number): Change[]
  subscribe(session: string, callback: () => void): () => void
  create(workspaceId?: string): string
  /** Forks the visible prefix in one transaction. The destination ID also deduplicates retries. */
  forkChat?(source: ChatBranch, destination: string): void
  reading?: { revision(): number; mark(session: string, action: ReadAction, cursor: number): boolean }
  get(id: string): Session | undefined
  /** Reads one run without loading the rest of its session when a tool needs new journal entries. */
  getRun?(session: string, run: string): Run | undefined
  /** Returns the Chat history as it appeared through this turn, including superseded Work sources. */
  chatHistoryThrough?(session: string, run: string): Run[]
  /** Starts a run and atomically records its model and any Work checkpoint. */
  begin(
    session: string,
    profile: Profile,
    prompt: string,
    workStart?: WorkStartEvent,
    expectedCursor?: number,
    queued?: QueueClaim,
    model?: string,
  ): string
  goalSessions?(): string[]
  /** Replaces a Chat turn and its successors atomically if the session cursor still matches. */
  beginChatEdit?(
    session: string,
    run: string,
    editId: string,
    cursor: number,
    profile: Profile,
    prompt: string,
    model?: string,
  ): boolean
  /** Creates a task and its first run together. Returns undefined if the task ID already exists. */
  beginWork?(
    session: string,
    prompt: string,
    source?: WorkSource,
    workspaceId?: string,
    workStart?: WorkStartEvent,
    permissions?: WorkPermissions,
    goal?: WorkGoal,
  ): string | undefined
  /** Claims the latest paused Work run or ends it, provided its journal cursor still matches. */
  transitionWork?(
    session: string,
    run: string,
    cursor: number,
    event: 'resumed' | 'cancelled',
    automatic?: boolean,
  ): boolean
  append(run: string, event: AgentEvent, output?: OutputPayload): void
}

type WorkStartEvent = Extract<AgentEvent, { kind: 'work-start' }>

interface Services {
  sessions: SessionStore
  tools: ToolService
  toolProvider: ToolProvider
  skillProvider: SkillProvider
  model: ModelService
  modelProvider: ModelProvider
  loop: LoopService
}

/** Resolves a required Cordis service when assembling a plugin or host. */
export function service<K extends keyof Services>(ctx: Context, key: K): Services[K] {
  const value: Services[K] | undefined = ctx.get(key)
  if (!value) throw new Error('未装配服务：' + key)
  return value
}

export function compactMessages(summary: string): Message[] {
  return [
    {
      role: 'user',
      text: 'Recall the earlier conversation. Exact messages and tool results remain in search_history and read_history.',
    },
    { role: 'assistant', text: summary },
  ]
}

/** Only completed turns are replayed, so interrupted tool batches never reach the model. */
export function transcript(runs: Run[], compact = latestManualCompact(runs)): Message[] {
  const through = compact ? runs.findIndex((r) => r.id === compact.throughRunId) : -1
  const messages: Message[] = compact && through >= 0 ? compactMessages(compact.summary) : []
  for (const run of runs.slice(through + 1).filter((run) => run.status === 'answer')) {
    messages.push({ role: 'user', text: effectivePrompt(run) })
    const progress = run.events.findLast((event) => event.kind === 'work-summary')
    if (progress) messages.push(savedWorkProgress(progress.summary))
    const summarizedThrough = progress?.throughRequest ?? 0
    let batches = 0
    for (const event of run.events) {
      if (event.kind === 'request') {
        batches++
        if (batches > summarizedThrough)
          messages.push({ role: 'request', calls: event.calls, text: event.text })
      }
      if (event.kind === 'result' && (!progress || batches > summarizedThrough))
        messages.push({
          role: 'tool',
          id: event.id,
          text: event.text,
          ...(event.output && { output: event.output }),
        })
      if (event.kind === 'answer') messages.push({ role: 'assistant', text: event.text })
    }
  }
  return messages
}
