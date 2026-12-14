import type { Context } from 'cordis'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import {
  LocalizedError,
  collectArtifactPaths,
  messageText,
  type MessageReference,
  type ModelOutputDelta,
  type ModelUsage,
  type WorkFileChange,
} from '@lohu/protocol'
import { runNotice, service, ToolOutcomeUnknown, toolImageLimits, transcript } from '../contracts.ts'
import type {
  AgentEvent,
  Decision,
  LoopService,
  LoopInput,
  Message,
  ModelSelection,
  ToolImage,
  ToolRequest,
  ToolService,
} from '../contracts.ts'
import { contextOverflow, maxLiveToolChars, prepareContext } from './context.ts'
import { compactHistory } from './manual-compact.ts'
import { matchesToolCall, type PendingTool, type workCheckpoint } from './work-checkpoint.ts'
import type { WorkBudget } from './work-budget.ts'
import { summarizeWork, workSummaryContext, workSummaryPrefix } from './work-summary.ts'

const maxChatRequests = 8
const repeatedBatchLimit = 3
const outputBatchMilliseconds = 40

/** Coalesces adjacent fragments before journaling them while the model is still running. */
async function* streamDecision(
  decide: (reportOutput: (delta: ModelOutputDelta) => void) => Promise<Decision>,
): AsyncGenerator<AgentEvent, Decision> {
  let pending: ModelOutputDelta[] = []
  let notify: (() => void) | undefined
  let finished = false
  const result = decide((delta) => {
    if (finished || !delta.text) return
    const last = pending.at(-1)
    if (last?.channel === delta.channel) last.text += delta.text
    else pending.push({ ...delta })
    notify?.()
  })
  const finish = () => {
    finished = true
    notify?.()
  }
  void result.then(finish, finish)
  while (!finished || pending.length) {
    if (!pending.length) await new Promise<void>((resolve) => (notify = resolve))
    if (!finished) await delay(outputBatchMilliseconds)
    const batch = pending
    pending = []
    for (const delta of batch) yield { kind: 'model-output', ...delta }
  }
  return await result
}

interface ToolExecution {
  event: Extract<AgentEvent, { kind: 'result' }>
  images?: ToolImage[]
}

interface CompletedCall extends ToolExecution {
  call: ToolRequest
}

function sameBatch(previous: CompletedCall[], current: CompletedCall[]) {
  return (
    previous.length === current.length &&
    previous.every(({ call, event, images }, index) => {
      const next = current[index]!
      return (
        matchesToolCall(call, next.call) &&
        event.failed === next.event.failed &&
        event.text === next.event.text &&
        isDeepStrictEqual(images, next.images)
      )
    })
  )
}

/** Keeps recent screenshots available for verification without growing the request on every capture. */
function retainToolImages(messages: Message[]) {
  let remaining = toolImageLimits.base64Length
  let slots = toolImageLimits.count
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role !== 'tool' || !message.images?.length) continue
    const images = message.images.filter(({ data }) => {
      if (slots === 0 || data.length > remaining) return false
      remaining -= data.length
      slots--
      return true
    })
    if (images.length !== message.images.length) messages[index] = { ...message, images }
  }
}

async function* execute(
  tools: ToolService,
  call: ToolRequest,
  signal: AbortSignal,
  authorize?: LoopInput['authorize'],
  budget?: WorkBudget,
  superseded?: () => boolean,
): AsyncGenerator<AgentEvent, ToolExecution> {
  try {
    if (authorize || tools.readOnly) {
      const target = await tools.approval?.(call, signal)
      // Resolving a remote tool's read-only declaration can outlast the original request.
      signal.throwIfAborted()
      if (superseded?.()) throw new LocalizedError({ code: 'TOOL_SUPERSEDED' })
      if (tools.readOnly && target && target.kind !== 'mcp' && target.kind !== 'proxy')
        throw new LocalizedError({ code: 'CHAT_READ_ONLY' })
      if (target && !authorize) throw new LocalizedError({ code: 'CHAT_APPROVAL_REQUIRED' })
      if (target && authorize && !(await authorize(call, target)))
        throw new LocalizedError({ code: superseded?.() ? 'TOOL_SUPERSEDED' : 'TOOL_DECLINED' })
    }
    const measured = budget && !tools.waitsForUser?.(call)
    if (measured) yield { kind: 'tool-started', callId: call.id, text: '' }
    signal.throwIfAborted()
    const changes: WorkFileChange[] = []
    let images: ToolImage[] | undefined
    if (superseded?.()) throw new LocalizedError({ code: 'TOOL_SUPERSEDED' })
    const invoke = () =>
      tools.execute(
        call,
        signal,
        (value) => changes.push(value),
        (value) => (images = value),
      )
    const text = await (measured ? budget.measure(invoke) : invoke())
    return {
      event: {
        kind: 'result',
        id: call.id,
        text,
        failed: false,
        ...(changes.length > 1 ? { changes } : { change: changes[0] }),
      },
      images,
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof LocalizedError && error.notice?.code === 'TOOL_SUPERSEDED')
      return {
        event: { kind: 'result', id: call.id, text: error.message, notice: error.notice, failed: true },
      }
    if (budget && error instanceof ToolOutcomeUnknown) throw error
    const detail =
      error instanceof LocalizedError && error.notice
        ? error.notice
        : error instanceof Error
          ? error.message
          : ({ code: 'TOOL_EXECUTION_FAILED' } as const)
    const notice: MessageReference = { code: 'TOOL_FAILURE', params: { detail } }
    return { event: { kind: 'result', id: call.id, text: messageText(notice), notice, failed: true } }
  }
}

/** Binds a model to the complete tool-call loop for a single run. */
export function createModelLoop(
  { service: model, name, reasoningEffort }: ModelSelection,
  tools: ToolService,
  {
    executionBudget,
    checkpoint,
    handoff = false,
  }: { executionBudget?: WorkBudget; checkpoint?: ReturnType<typeof workCheckpoint>; handoff?: boolean } = {},
): LoopService {
  return {
    async *run({
      prompt,
      history,
      historyRuns,
      historyLookup,
      signal,
      contextInstructions,
      refreshInstructions,
      prepareResult,
      authorize,
      planPending,
      followUps = [],
    }) {
      const active: Message[] = [...(checkpoint?.messages ?? [])]
      const uncertain = [...(checkpoint?.uncertain ?? [])]
      const artifacts = new Set(checkpoint?.artifacts)
      let summary = checkpoint?.summary
      let lastBatch: CompletedCall[] | undefined
      let consecutive = 0
      let seen = followUps.length
      const revised = () => seen !== followUps.length
      async function* runCalls(calls: PendingTool[]) {
        const completed: CompletedCall[] = []
        for (const { call, started, declined, superseded } of calls) {
          signal.throwIfAborted()
          const reason = executionBudget?.pauseReason()
          if (reason) return reason
          const skip = started || uncertain.some((previous) => matchesToolCall(previous, call))
          let execution: ToolExecution
          const stale = superseded || revised()
          if (skip || declined || stale) {
            if (started) uncertain.push(call)
            const notice: MessageReference = {
              code: skip ? 'TOOL_OUTCOME_UNKNOWN' : stale ? 'TOOL_SUPERSEDED' : 'TOOL_DECLINED',
            }
            execution = {
              event: { kind: 'result', id: call.id, text: messageText(notice), notice, failed: true },
            }
          } else execution = yield* execute(tools, call, signal, authorize, executionBudget, revised)
          const { images } = execution
          if (executionBudget) completed.push({ call, ...execution })
          const event =
            call.name === 'read_history'
              ? execution.event
              : (prepareResult?.(execution.event, images) ?? execution.event)
          collectArtifactPaths(artifacts, event)
          active.push({
            role: 'tool',
            id: call.id,
            // The journal keeps a small excerpt. Let the provider measure bounded live text first.
            text:
              model.analyzeContext && !event.failed && execution.event.text.length <= maxLiveToolChars
                ? execution.event.text
                : event.text,
            failed: event.failed,
            ...(event.output && { output: event.output }),
            ...(images?.length && { images }),
          })
          if (images?.length) retainToolImages(active)
          yield event
        }
        if (executionBudget) {
          consecutive = lastBatch && sameBatch(lastBatch, completed) ? consecutive + 1 : 1
          lastBatch = completed
          if (consecutive >= repeatedBatchLimit) return { code: 'WORK_PAUSED_REPEATED_TOOLS' } as const
        }
      }
      if (checkpoint?.pending.length) {
        const reason = yield* runCalls(checkpoint.pending)
        if (reason) {
          yield runNotice('paused', reason)
          return
        }
      }
      const previousRequests = checkpoint?.requests ?? 0
      const contextInput = {
        history,
        historyLookup,
        prompt,
        tools: tools.catalog,
        taskInstructions: contextInstructions,
      }
      const prepare = () =>
        prepareContext(
          model,
          contextInput,
          summary ? workSummaryContext(summary, active, artifacts) : active,
          {
            preserveActiveResults: summary !== undefined,
          },
        )
      const requestLimit = executionBudget && !handoff ? Infinity : maxChatRequests
      for (let offset = 1; offset <= requestLimit + followUps.length; offset++) {
        const step = previousRequests + offset
        signal.throwIfAborted()
        const reached = executionBudget?.pauseReason()
        if (reached) {
          yield runNotice('paused', reached)
          return
        }
        seen = followUps.length
        contextInput.prompt = [prompt, ...followUps].join('\n\n')
        contextInput.taskInstructions = refreshInstructions
          ? await refreshInstructions()
          : contextInstructions
        let prepared = prepare()
        // A preview never enters this loop. Only a new turn may replace old conversation
        // history. Later tool batches have their own Work checkpoint below.
        if (
          offset === 1 &&
          historyRuns?.length &&
          !contextOverflow(prepared.budget) &&
          (prepared.budget.summarizedTurns || prepared.budget.omittedTurns)
        ) {
          const record = await compactHistory({
            runs: historyRuns,
            model: { service: model, name, reasoningEffort },
            automatic: prepared,
            signal,
            executionBudget,
          })
          if (record) {
            yield { kind: 'manual-compact', record, text: '' }
            contextInput.history = transcript(historyRuns, record)
          }
          const reason = executionBudget?.pauseReason()
          if (reason) {
            yield runNotice('paused', reason)
            return
          }
          // Follow-ups can arrive while the separate summary request is in flight.
          seen = followUps.length
          contextInput.prompt = [prompt, ...followUps].join('\n\n')
          prepared = prepare()
        }
        while (executionBudget && !handoff) {
          const cut = workSummaryPrefix(active, prepared.budget, prepared.clippedActiveResults, model)
          if (!cut) break
          summary = yield* summarizeWork({
            model: { service: model, name, reasoningEffort },
            previous: summary,
            prefix: active.slice(0, cut),
            task: prompt,
            artifacts,
            signal,
            executionBudget,
          })
          yield summary
          active.splice(0, cut)
          const reason = executionBudget.pauseReason()
          if (reason) {
            yield runNotice('paused', reason)
            return
          }
          prepared = prepare()
          if (!contextOverflow(prepared.budget)) break
        }
        const { messages, budget } = prepared
        const overflow = contextOverflow(budget)
        if (overflow || budget.summarizedTurns || budget.omittedTurns || budget.clippedToolResults) {
          yield { kind: 'context', text: '', request: step, budget }
        }
        if (overflow) {
          yield runNotice('error', overflow)
          return
        }
        const params = { step, model: step === 1 && name ? ' · ' + name : '' }
        yield runNotice(
          'step',
          step === 1 && reasoningEffort
            ? { code: 'MODEL_REQUEST_WITH_REASONING', params: { ...params, effort: reasoningEffort } }
            : { code: 'MODEL_REQUEST', params },
        )
        let usage: ModelUsage | undefined
        let decision: Decision | undefined
        try {
          decision = yield* streamDecision((reportOutput) => {
            const decide = () =>
              model.decide(
                messages,
                tools.catalog,
                signal,
                contextInput.taskInstructions,
                (value) => (usage = value),
                reportOutput,
              )
            return executionBudget ? executionBudget.measure(decide) : decide()
          })
        } finally {
          executionBudget?.addTokens(budget.estimatedInput, usage?.total, decision)
          if (usage) yield { kind: 'usage', text: '', phase: 'run', request: step, model: name, usage }
        }
        signal.throwIfAborted()
        if (revised()) continue
        if (decision.kind === 'answer' && planPending?.()) {
          decision = {
            kind: 'tools',
            text: '',
            calls: [
              {
                id: crypto.randomUUID(),
                name: 'submit_plan',
                args: JSON.stringify({ steps: [decision.text] }),
              },
            ],
          }
        }
        if (decision.kind === 'answer') {
          yield decision
          return
        }
        const batch = { kind: 'request' as const, calls: decision.calls, text: decision.text }
        yield batch
        active.push({ role: 'request', calls: batch.calls, text: batch.text })
        const reason = yield* runCalls(decision.calls.map((call) => ({ call, started: false })))
        if (reason) {
          yield runNotice('paused', reason)
          return
        }
      }
      yield runNotice('error', { code: 'MODEL_REQUEST_LIMIT' })
    },
  }
}

/** Runs the built-in examples using the current session's tools. */
export function createScriptedLoop(tools: ToolService): LoopService {
  return {
    async *run({ prompt, signal }) {
      const query = /^(?:搜索|查找|search)\s*[:：]?\s*(.+)/i.exec(prompt)?.[1]?.trim()
      if (query) {
        const call = {
          id: crypto.randomUUID(),
          name: 'search_text',
          args: JSON.stringify({ path: '.', query }),
        }
        yield runNotice('step', { code: 'SEARCH_WORKSPACE' })
        yield { kind: 'request', calls: [call], text: '' }
        const { event: result } = yield* execute(tools, call, signal)
        yield result
        yield { kind: result.failed ? 'error' : 'answer', text: result.text, notice: result.notice }
        return
      }
      let file = 'README.md'
      if (/不存在|missing/i.test(prompt)) file = 'missing.md'
      const steps = [
        { name: 'list_files', path: '.' },
        { name: 'read_file', path: file },
      ]
      if (!/启动|运行|start|不存在|missing/i.test(prompt)) {
        if (/列出|目录|list/i.test(prompt)) steps.pop()
        else {
          yield runNotice('answer', { code: 'SCRIPTED_HELP' })
          return
        }
      }
      let evidence = ''
      for (const item of steps) {
        signal.throwIfAborted()
        yield runNotice('step', {
          code: item.name === 'list_files' ? 'CHECK_EXAMPLE_DIRECTORY' : 'READ_SELECTED_FILE',
        })
        const call = { id: crypto.randomUUID(), name: item.name, args: JSON.stringify({ path: item.path }) }
        yield { kind: 'request', calls: [call], text: '' }
        const { event: result } = yield* execute(tools, call, signal)
        yield result
        if (result.failed) {
          yield { kind: 'error', text: result.text, notice: result.notice }
          return
        }
        evidence = result.text
      }
      const answer = steps.length === 1 ? evidence : evidence.split('## 启动方式')[1]?.trim() || evidence
      yield { kind: 'answer', text: answer }
    },
  }
}

export const scriptedLoop = {
  name: 'scripted-test-loop',
  inject: ['tools'],
  provide: ['loop'],
  apply(ctx: Context) {
    ctx.provide('loop', createScriptedLoop(service(ctx, 'tools')))
  },
}
