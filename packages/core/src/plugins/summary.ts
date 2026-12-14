import type { ModelUsage } from '@lohu/protocol'
import type { ModelSelection } from '../contracts.ts'
import { contextOverflow, prepareContext } from './context.ts'
import type { WorkBudget } from './work-budget.ts'

interface SummaryRequest {
  model: ModelSelection
  instructions: string
  /** Progressively shorter alternatives are measured locally. Only one can be sent. */
  prompt: string | Iterable<string>
  signal: AbortSignal
  executionBudget?: WorkBudget
}

/** Summaries have no tools. Missing text asks the caller to keep local evidence instead. */
export async function requestSummary({
  model: { service },
  instructions,
  prompt,
  signal,
  executionBudget,
}: SummaryRequest): Promise<{ text?: string; usage?: ModelUsage }> {
  signal.throwIfAborted()
  if (executionBudget?.pauseReason()) return {}
  let prepared: ReturnType<typeof prepareContext> | undefined
  try {
    for (const candidate of typeof prompt === 'string' ? [prompt] : prompt) {
      const plan = prepareContext(service, {
        prompt: candidate,
        history: [],
        tools: [],
        taskInstructions: instructions,
      })
      if (!contextOverflow(plan.budget)) {
        prepared = plan
        break
      }
    }
  } catch {
    signal.throwIfAborted()
    return {}
  }
  if (!prepared) return {}
  const { messages, budget } = prepared

  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)])
  let usage: ModelUsage | undefined
  const invoke = async () => {
    // Keep the wait bounded even if a provider ignores the abort signal.
    const stopped = new Promise<undefined>((resolve) => {
      deadline.onabort = () => resolve(undefined)
    })
    try {
      return await Promise.race([
        service.decide(messages, [], deadline, instructions, (value) => (usage = value)),
        stopped,
      ])
    } catch {
      return undefined
    } finally {
      deadline.onabort = null
    }
  }
  const decision = await (executionBudget ? executionBudget.measure(invoke) : invoke())
  executionBudget?.addTokens(budget.estimatedInput, usage?.total, decision)
  signal.throwIfAborted()
  const text = decision?.kind === 'answer' ? decision.text.trim() || undefined : undefined
  return { text, usage }
}
