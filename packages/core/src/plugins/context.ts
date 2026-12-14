import {
  resolveContextWindow,
  type ContextAnalysis,
  type ContextBudget,
  type MessageReference,
  type ToolOutputReference,
} from '@lohu/protocol'
import type { Message, ModelContextInput, ModelService } from '../contracts.ts'

const fallbackInputLimit = 96_000
const fallbackHistoryLimit = 32_000
const maxSummaryTokens = 1_500
const maxSummaryTurns = 6
// Bound temporary live results independently of the smaller durable journal excerpts.
export const maxLiveToolChars = 48_000
const minToolChars = 128
const estimatedToolImageTokens = 4096

/** Keep generation headroom even on small windows. Apply explicit API limits independently. */
function requestLimits(analysis: ContextAnalysis) {
  const window = analysis.windowPolicy ? resolveContextWindow(analysis.windowPolicy) : analysis.contextWindow
  if (window === null) {
    const inputLimit = Math.min(fallbackInputLimit, analysis.maxInputTokens ?? fallbackInputLimit)
    return { inputLimit, historyCap: Math.min(inputLimit, fallbackHistoryLimit) }
  }
  const reserve = Math.max(
    Math.ceil(window / 20),
    Math.min(8192, Math.ceil(window / 5)),
    analysis.outputReserve ?? 0,
  )
  const inputLimit = Math.max(1, Math.min(window - reserve, analysis.maxInputTokens ?? window))
  return { resolvedWindow: window, inputLimit, historyCap: inputLimit }
}

/** Provides a localized reason if fixed request inputs cannot fit after budgeting. */
export function contextOverflow({ estimatedInput, inputLimit }: ContextBudget): MessageReference | undefined {
  if (estimatedInput > inputLimit) {
    return { code: 'MODEL_CONTEXT_BUDGET', params: { estimated: estimatedInput, limit: inputLimit } }
  }
}

function total(tokens: ContextAnalysis['tokens']) {
  return Object.values(tokens).reduce((sum, count) => sum + count, 0)
}

/** Conservative local input estimate for providers without a local tokenizer. */
export function estimateContextByBytes(input: ModelContextInput): ContextAnalysis {
  const tokens = {
    instructions: Buffer.byteLength(input.taskInstructions ?? ''),
    toolDefinitions: input.tools.length ? Buffer.byteLength(JSON.stringify(input.tools)) : 0,
    draft: Buffer.byteLength(input.prompt),
    history: 0,
    toolHistory: 0,
  }
  for (const message of input.history) {
    const category = message.role === 'request' || message.role === 'tool' ? 'toolHistory' : 'history'
    if (message.role === 'tool' && message.images?.length) {
      const { images, ...textMessage } = message
      tokens.toolHistory +=
        Buffer.byteLength(JSON.stringify(textMessage)) + images.length * estimatedToolImageTokens
    } else tokens[category] += Buffer.byteLength(JSON.stringify(message))
  }
  return { contextWindow: null, tokens }
}

function estimate(model: ModelService, input: ModelContextInput): ContextAnalysis {
  return model.analyzeContext?.(input) ?? estimateContextByBytes(input)
}

/** Bounds a text excerpt while retaining its beginning and ending. */
export function excerpt(text: string, limit: number, separator: string) {
  if (text.length <= limit) return text
  const half = Math.floor((limit - separator.length) / 2)
  // Each slice may end inside a surrogate pair.
  return (
    text.slice(0, half).replace(/[\ud800-\udbff]$/u, '') +
    separator +
    text.slice(-half).replace(/^[\udc00-\udfff]/u, '')
  )
}

/** The locator stays in the middle when the request planner shortens the excerpt again. */
export function outputHint(ref: ToolOutputReference) {
  const locator = JSON.stringify({ run_id: ref.runId, ref: ref.id })
  return (
    '\n[Original tool output: read_history ' +
    locator +
    '; offset/length for text' +
    (ref.images.length ? ', image 1–' + ref.images.length + ' for original images' : '') +
    '. Use search_history to locate text.]\n'
  )
}

/** Keep live structured output intact. Once pixels leave the request, expose their durable locator. */
function withImageReference(message: Message): Message {
  if (
    message.role !== 'tool' ||
    !message.output?.images.length ||
    message.images?.length === message.output.images.length ||
    message.text.length !== message.output.length
  )
    return message
  return { ...message, text: message.text + outputHint(message.output) }
}

function limitToolResults(
  messages: readonly Message[],
  limit: number,
  canLookUp: boolean,
  keep: ReadonlySet<number>,
) {
  let clipped = 0
  const separator = canLookUp
    ? '\n\n[Tool output clipped by Lohu. Search this call ID with search_history to read the missing text.]\n\n'
    : '\n\n[Tool output clipped by Lohu]\n\n'
  const bounded = messages.map((message, index) => {
    if (message.role !== 'tool') return message
    const cap = keep.has(index) ? maxLiveToolChars : limit
    const hint = message.output && message.text.length > cap ? outputHint(message.output) : ''
    const text = excerpt(
      message.text,
      hint ? Math.max(cap, hint.length + 80) : cap,
      hint ? '\n[Tool output clipped by Lohu]' + hint : separator,
    )
    if (text.length < (message.output?.length ?? message.text.length)) clipped++
    return text === message.text ? withImageReference(message) : { ...message, text }
  })
  return { messages: bounded, clipped }
}

/** A shorter excerpt can cost more tokens than the original once it includes a lookup reference. */
function toolResultOptions(
  messages: readonly Message[],
  analyze: (messages: Message[]) => ContextAnalysis,
  canLookUp: boolean,
  space: number | (() => number),
  measureHistory: (messages: Message[]) => number,
) {
  const keep = new Set<number>()
  const measure = (limit: number) => {
    const bounded = limitToolResults(messages, limit, canLookUp, keep)
    const analysis = analyze(bounded.messages)
    const tokens = analysis.tokens.history + analysis.tokens.toolHistory
    return { ...bounded, tokens, analysis }
  }
  let longest = minToolChars
  for (const message of messages)
    if (message.role === 'tool') longest = Math.max(longest, message.text.length)
  const ceiling = Math.min(longest, maxLiveToolChars)
  const full = measure(ceiling)
  let short = ceiling > minToolChars ? measure(minToolChars) : full
  // In mixed batches, shortening a long page can hide the cost of adding locators to short pages.
  if (short.clipped > 1 && full.tokens > (typeof space === 'number' ? space : space())) {
    for (const [index, excerpt] of short.messages.entries()) {
      const original = full.messages[index]!
      if (excerpt.text !== original.text && measureHistory([original]) <= measureHistory([excerpt]))
        keep.add(index)
    }
    if (keep.size) short = measure(minToolChars)
  }
  const minimum = full.tokens <= short.tokens ? full : short
  function fit(available: number) {
    if (full.tokens <= available) return full
    // Once only a few tokens remain, avoid re-tokenizing every older turn for negligible gains.
    if (available - minimum.tokens < 16) return minimum
    // Probe a shared length cap. Only the longer results change, and every candidate is measured.
    let best = minimum
    let low = minToolChars
    let high = ceiling
    for (let step = 0; step < 7 && high - low > 1; step++) {
      const mid = Math.floor((low + high) / 2)
      const candidate = measure(mid)
      if (candidate.tokens > available) high = mid
      else {
        low = mid
        best = candidate
      }
    }
    return best
  }
  return { minimum, fit }
}

function splitTurns(history: readonly Message[]) {
  const turns: Message[][] = []
  for (const message of history) {
    if (message.role === 'user' || !turns.length) turns.push([])
    turns[turns.length - 1]!.push(message)
  }
  return turns
}

const lookupHint = 'Earlier context was shortened. Verify missing text with search_history and read_history.'

function summarize(turns: readonly Message[][], canLookUp: boolean) {
  const excerpts = turns.map((turn) => ({
    user: excerpt(turn.find(({ role }) => role === 'user')?.text ?? '', 640, ' … '),
    answer: excerpt(turn.findLast(({ role }) => role === 'assistant')?.text ?? '', 420, ' … '),
  }))
  const message: Message = {
    role: 'assistant',
    text:
      (canLookUp ? lookupHint + '\n' : '') +
      'Earlier conversation excerpts for reference:\n' +
      JSON.stringify(excerpts),
  }
  return { message, excerpts }
}

/** Plans the next request while preserving tool call pairs and the current user prompt. */
export function prepareContext(
  model: ModelService,
  {
    history,
    prompt,
    tools,
    taskInstructions,
    historyLookup,
  }: ModelContextInput & Pick<ContextBudget, 'historyLookup'>,
  active: readonly Message[] = [],
  { preserveActiveResults = false }: { preserveActiveResults?: boolean } = {},
) {
  const analyze = (messages: Message[]) =>
    estimate(model, { history: messages, prompt, tools, taskInstructions })
  const analyzeHistory = (messages: Message[]) =>
    estimate(model, { history: messages, prompt: '', tools: [] })
  const measureHistory = (messages: Message[]) => {
    const { tokens } = analyzeHistory(messages)
    return tokens.history + tokens.toolHistory
  }
  const initial = analyze([])
  const { resolvedWindow, inputLimit, historyCap } = requestLimits(initial)
  const turns = splitTurns(history)
  const available = Math.max(0, inputLimit - total(initial.tokens))
  const canLookUp = Boolean(historyLookup)
  function uncontested() {
    const latest = turns.at(-1)
    if (!latest || preserveActiveResults) return available
    if (!resolvedWindow) return available - historyCap
    // A full recent turn bounds its minimum. Only probe individual live results if they
    // might compete with that turn or the half-window share for older conversations.
    return Math.min(Math.ceil(inputLimit / 2), available - measureHistory(latest))
  }
  const live = active.length
    ? toolResultOptions(active, analyze, canLookUp, uncontested, measureHistory)
    : undefined
  // Reserve complete questions, answers and tool pairs before spending space on their tool bodies.
  const recent: ReturnType<typeof toolResultOptions>[] = []
  const historySpace = Math.min(historyCap, available - (live?.minimum.tokens ?? 0))
  let used = 0
  for (const turn of turns.toReversed()) {
    const options = toolResultOptions(turn, analyzeHistory, canLookUp, historySpace - used, measureHistory)
    if (used + options.minimum.tokens > historySpace) break
    recent.push(options)
    used += options.minimum.tokens
  }

  // Protect at least the latest turn when it fits. After a Work summary, prioritize its recent batches.
  const reserve = preserveActiveResults
    ? 0
    : Math.min(used, Math.max(recent[0]?.minimum.tokens ?? 0, available - Math.ceil(inputLimit / 2)))
  const pending = live?.fit(available - reserve) ?? { messages: [], clipped: 0, analysis: initial }
  const remaining = inputLimit - total(pending.analysis.tokens)
  const historyLimit = Math.max(0, Math.min(remaining, historyCap))
  while (used > historyLimit) used -= recent.pop()!.minimum.tokens
  const kept = recent.map(({ minimum, fit }) => {
    const fitted = fit(historyLimit - used + minimum.tokens)
    used += fitted.tokens - minimum.tokens
    return fitted
  })

  let compacted: ReturnType<typeof summarize> | undefined
  if (kept.length < turns.length) {
    const reserve = Math.min(maxSummaryTokens, Math.floor(historyLimit / 4))
    const deferred: typeof kept = []
    // Keep the latest complete turn whenever it already fits. Reclaim space from older retained turns.
    while (kept.length > 1 && historyLimit - used < reserve) {
      const turn = kept.pop()!
      deferred.push(turn)
      used -= turn.tokens
    }
    const earlier = turns.slice(0, turns.length - kept.length)
    for (let count = Math.min(maxSummaryTurns, earlier.length); count > 0; count--) {
      const candidate = summarize(earlier.slice(-count), Boolean(historyLookup))
      if (measureHistory([candidate.message]) > Math.min(maxSummaryTokens, historyLimit - used)) continue
      compacted = candidate
      break
    }
    if (!compacted) kept.push(...deferred.reverse())
  }

  const clippedToolResults = kept.reduce((sum, turn) => sum + turn.clipped, pending.clipped)
  const retained = kept.toReversed().flatMap(({ messages }) => messages)
  if (compacted) retained.unshift(compacted.message)
  else if (historyLookup && (kept.length < turns.length || clippedToolResults)) {
    const hint: Message = { role: 'assistant', text: lookupHint }
    if (measureHistory([hint]) <= historyLimit - kept.reduce((sum, turn) => sum + turn.tokens, 0))
      retained.unshift(hint)
  }
  const analysis = retained.length ? analyze([...retained, ...pending.messages]) : pending.analysis
  const summarizedTurns = compacted?.excerpts.length ?? 0
  const budget: ContextBudget = {
    ...(resolvedWindow && { resolvedWindow }),
    inputLimit,
    ...(historyLookup && { historyLookup }),
    estimatedInput: total(analysis.tokens),
    retainedTurns: kept.length,
    summarizedTurns,
    omittedTurns: turns.length - kept.length - summarizedTurns,
    clippedToolResults,
    summary: compacted?.excerpts,
  }
  const messages: Message[] = [...retained, { role: 'user', text: prompt }, ...pending.messages]
  return {
    analysis: { ...analysis, budget },
    messages,
    budget,
    clippedActiveResults: pending.clipped,
    historyLimit,
    // Newest first. The automatic compactor must leave room for its own summary.
    retainedTurnTokens: kept.map(({ tokens }) => tokens),
  }
}
