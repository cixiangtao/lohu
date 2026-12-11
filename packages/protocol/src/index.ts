import { messageText, type MessageReference } from './messages.ts'
import type { Locale } from './locale.ts'
export * from './locale.ts'
export * from './messages.ts'
export * from './extensions.ts'
export * from './attachments.ts'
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
  | { operation: 'edit'; patch?: string }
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

export interface ToolApproval {
  id: string
  callId: string
  target: ToolApprovalTarget
  canAlwaysAllow?: boolean
}
/** A user-visible text fragment from the current model request. */
export interface ModelOutputDelta {
  /** The reasoning channel contains a provider-supplied summary. */
  channel: 'answer' | 'commentary' | 'reasoning'
  text: string
}

/** Tool request batches keep the exact pairing needed to reconstruct model history. */
export type AgentEvent = (
  | { kind: 'follow-up'; messageId: string; text: string }
  | { kind: 'step'; text: string }
  | ({ kind: 'model-output' } & ModelOutputDelta)
  | { kind: 'work-start'; text: string; model?: string; reasoningEffort?: ReasoningEffort }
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
  | { kind: 'result'; id: string; text: string; failed: boolean; artifact?: string; change?: WorkFileChange }
  | { kind: 'brief'; text: string }
  | { kind: 'answer' | 'error' | 'cancelled' | 'paused' | 'resumed'; text: string }
) & { notice?: MessageReference }

/** Resolves Lohu-owned events while preserving saved content from older runs or plugins. */
export function eventText(event: AgentEvent, locale: Locale): string {
  return event.notice ? messageText(event.notice, locale) : event.text
}

export interface Run {
  id: string
  profile: Profile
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
  /** For an edited Chat, use the revised prompt to distinguish it from its source conversation. */
  title?: string
  mode?: Mode
  work?: WorkSource
  workspaceId?: string
  workspace?: Workspace
  cursor: number
  runs: Run[]
}

/** Returns the original Work brief, including the prepared brief from a Chat handoff. */
export function workBrief(run: Run): string {
  return run.events.find((event) => event.kind === 'brief')?.text ?? run.prompt
}

/** Collects paths confirmed by tool results, including files written before a cancellation. */
export function workArtifacts(runs: readonly Run[]): string[] {
  const paths = new Set<string>()
  for (const run of runs) {
    for (const event of run.events) {
      if (event.kind === 'result' && !event.failed) {
        const path = event.change?.path ?? event.artifact
        if (path) paths.add(path)
      }
    }
  }
  return [...paths]
}

export interface SessionSummary {
  id: string
  mode?: Mode
  work?: WorkSource
  workspaceId?: string
  /** Start time of the latest run in Unix milliseconds. Legacy runs can lack a timestamp. */
  updatedAt?: number
  title: string
  count: number
  status: Run['status'] | null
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
  modelSettings?: ModelSettings
  computerAccess?: ComputerAccess
  workspace: string
  defaultWorkspaceId?: string
  managedWorkspaces?: boolean
  chatEditing?: boolean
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

/** The Chat turn that supplied a Work task's context. */
export interface WorkSource {
  sessionId: string
  runId: string
}

/** The task ID doubles as an idempotency key for retries of the handoff request. */
export interface WorkRequest extends ModelRunOptions {
  taskId: string
  sourceRunId: string
  model?: string | null
}

/** Starts Work from a directly entered brief instead of a Chat turn. */
export interface DirectWorkRequest extends RunRequest {
  taskId: string
  workspaceId?: string
}

/** Public settings for the workbench. The stored API key is represented by its presence. */
export interface ModelSettings {
  provider: 'openai'
  hasApiKey: boolean
}

/** A blank or omitted key keeps the server's last saved key. */
export interface ModelSettingsUpdate {
  apiKey?: string
}

export interface ModelCatalog {
  configured: boolean
  models: string[]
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

/** Resends an edited Chat prompt in place using the caller's view of the conversation. */
export interface ChatEditRequest extends RunRequest {
  /** The replacement run ID, reused if the same edit is retried. */
  editId: string
  cursor: number
}

/** Identifies the mode and workspace of a draft or an existing session. */
export interface SessionScope {
  mode: Mode
  sessionId?: string
  workspaceId?: string
}

/** Inputs for a local preview of the next Chat or Work request. */
export interface ContextPreviewRequest extends SessionScope {
  model: string
  prompt: string
  /** In Chat, preview only the history preceding this turn. */
  beforeRunId?: string
}

/** Estimated input tokens for the first model request, before any new tool calls. */
export interface ContextAnalysis {
  /** Full input and output window, if the model's capacity is known. */
  contextWindow: number | null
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
  inputLimit: number
  estimatedInput: number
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

/** The model ID syntax accepted by the run API, including OpenAI fine-tuned IDs. */
export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.:-]{1,200}$/.test(value)
}

export interface Change {
  sequence: number
  runId: string
  event: AgentEvent | { kind: 'started'; profile: Profile; prompt: string; replacesRunId?: string }
}
