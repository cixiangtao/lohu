import type { Run } from './index.ts'

export interface TaskStep {
  text: string
  status: 'pending' | 'active' | 'done'
}
export interface WorkQuestion {
  kind: 'question'
  id: string
  call: string
  prompt: string
  options: string[]
  status: 'waiting' | 'expired' | 'answered' | 'skipped' | 'closed'
  deadline?: number
  answer?: string
}
export interface WorkPlan {
  kind: 'plan'
  id: string
  call: string
  version: number
  steps: string[]
  status: 'review' | 'approved' | 'revise' | 'closed'
  feedback?: string
}
export type WorkUpdate = WorkQuestion | WorkPlan | { kind: 'tasks'; items: TaskStep[] }
export type WorkDecision = { action: 'answer' | 'skip' | 'approve' | 'revise'; text?: string }

/** Projects durable operator decisions and agent progress in their original order. */
export function workBoard(runs: readonly Run[]) {
  const questions = new Map<string, WorkQuestion>()
  const plans = new Map<string, WorkPlan>()
  let planning = false
  let items: TaskStep[] = []
  for (const run of runs) {
    const stopped = run.status === 'cancelled' || run.status === 'error'
    if (/^\/plan(?:\s|$)/i.test(run.prompt.trimStart())) planning = true
    for (const event of run.events) {
      if (event.kind !== 'workflow') continue
      const update = event.update
      if (update.kind === 'question')
        questions.set(
          update.id,
          stopped && update.status === 'waiting' ? { ...update, status: 'closed' } : update,
        )
      else if (update.kind === 'tasks') items = update.items
      else {
        plans.set(update.id, stopped && update.status === 'review' ? { ...update, status: 'closed' } : update)
        planning = update.status !== 'approved'
      }
    }
    if (stopped) planning = false
  }
  return { planning, questions: [...questions.values()], plans: [...plans.values()], items }
}
