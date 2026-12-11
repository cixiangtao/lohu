import {
  type ContextAnalysis,
  type ContextBudget,
  type MessageReference,
  type ToolOutputReference,
} from '@lohu/protocol'
import type { Message, ModelContextInput, ModelService } from '../contracts.ts'

const maxInputTokens = 96_000
const maxHistoryTokens = 32_000
const maxSummaryTokens = 1_500
const maxSummaryTurns = 6
const maxToolResultLength = 12_000
const estimatedToolImageTokens = 4096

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

function limitToolResults(messages: readonly Message[], limit: number, canLookUp: boolean) {
  let clipped = 0
  const separator = canLookUp
    ? '\n\n[Tool output clipped by Lohu. Search this call ID with search_history to read the missing text.]\n\n'
    : '\n\n[Tool output clipped by Lohu]\n\n'
  const bounded = messages.map((stored) => {
    const message = withImageReference(stored)
    if (message.role !== 'tool') return message
    if (message.text.length <= limit) {
      if (message.output && message.output.length > message.text.length) clipped++
      return message
    }
    clipped++
    return {
      ...message,
      text: excerpt(
        message.text,
        Math.max(limit, message.output ? outputHint(message.output).length + 80 : 0),
        message.output ? '\n[Tool output clipped by Lohu]' + outputHint(message.output) : separator,
      ),
    }
  })
  return { messages: bounded, clipped }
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
  const measureHistory = (messages: Message[]) => {
    const { tokens } = estimate(model, { history: messages, prompt: '', tools: [] })
    return tokens.history + tokens.toolHistory
  }
  const initial = analyze([])
  const inputLimit =
    initial.contextWindow === null
      ? maxInputTokens
      : Math.min(maxInputTokens, Math.max(1, Math.floor(initial.contextWindow * 0.8)))
  const activeOutputs = active.filter(({ role }) => role === 'tool').length
  const activeLimit = activeOutputs ? Math.floor(inputLimit / 2 / activeOutputs) : maxToolResultLength
  const toolLimit = Math.max(128, Math.min(maxToolResultLength, activeLimit))
  const full = preserveActiveResults && active.length ? active.map(withImageReference) : undefined
  const fullAnalysis = full && analyze(full)
  const keepFull = full && fullAnalysis && total(fullAnalysis.tokens) <= inputLimit
  const pending = keepFull
    ? { messages: full, clipped: 0 }
    : limitToolResults(active, toolLimit, Boolean(historyLookup))
  const pendingAnalysis = keepFull
    ? fullAnalysis
    : pending.messages.length
      ? analyze(pending.messages)
      : initial
  const remaining = inputLimit - total(pendingAnalysis.tokens)
  const historyLimit = Math.max(0, Math.min(remaining, maxHistoryTokens))
  const turns = splitTurns(history)
  const kept: { messages: Message[]; clipped: number; tokens: number }[] = []
  let used = 0
  for (const turn of turns.toReversed()) {
    const capped = limitToolResults(turn, toolLimit, Boolean(historyLookup))
    const tokens = measureHistory(capped.messages)
    if (used + tokens > historyLimit) break
    kept.push({ ...capped, tokens })
    used += tokens
  }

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
  const analysis = retained.length ? analyze([...retained, ...pending.messages]) : pendingAnalysis
  const summarizedTurns = compacted?.excerpts.length ?? 0
  const budget: ContextBudget = {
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
  return { analysis: { ...analysis, budget }, messages, budget, clippedActiveResults: pending.clipped }
}
