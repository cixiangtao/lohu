import {
  effectivePrompt,
  latestManualCompact,
  workArtifacts,
  type CompactRecord,
  type Run,
} from '@lohu/protocol'
import { compactMessages, transcript, type ModelService, type Message } from '../contracts.ts'
import { estimateContextByBytes, excerpt } from './context.ts'

function turnNote(run: Run) {
  const answer = run.events.findLast((e) => e.kind === 'answer')?.text ?? ''
  const progress = run.events.findLast((e) => e.kind === 'work-summary')?.summary
  const files = workArtifacts([run])
  const tools = run.events.filter((e) => e.kind === 'request').flatMap((e) => e.calls.map((c) => c.name))
  return JSON.stringify({
    run: run.id,
    user: excerpt(effectivePrompt(run), 360, ' … '),
    answer: excerpt(answer, 420, ' … '),
    progress: progress && excerpt(progress, 200, ' … '),
    files: files.length ? files : undefined,
    tools: tools.length ? [...new Set(tools)] : undefined,
  })
}

/** Condenses the next request's transcript. Journal lookup keeps original messages and tool results. */
export function compactHistory(
  runs: Run[],
  analyze?: ModelService['analyzeContext'],
): CompactRecord | undefined {
  const answered = runs.filter((r) => r.status === 'answer')
  if (!answered.length) return
  const keep = answered.length > 1 ? 1 : 0
  const prefix = answered.slice(0, answered.length - keep)
  const boundary = prefix.at(-1)!
  if (latestManualCompact(runs)?.throughRunId === boundary.id) return
  const summary = excerpt(prefix.map(turnNote).join('\n'), 3800, '\n[…]\n')
  const measure = (history: Message[]) => {
    const input = { history, tools: [], prompt: '' }
    const { tokens } = analyze?.(input) ?? estimateContextByBytes(input)
    return tokens.history + tokens.toolHistory
  }
  const through = runs.indexOf(boundary)
  const beforeTokens = measure(transcript(runs))
  const afterTokens = measure([...compactMessages(summary), ...transcript(runs.slice(through + 1))])
  if (afterTokens >= beforeTokens) return
  return {
    summary,
    throughRunId: boundary.id,
    fromRound: runs.indexOf(prefix[0]) + 1,
    throughRound: through + 1,
    turns: prefix.length,
    retainedTurns: keep,
    beforeTokens,
    afterTokens,
  }
}
