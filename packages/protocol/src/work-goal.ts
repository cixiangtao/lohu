import type { Run } from './index.ts'

export interface GoalSettings {
  objective: string
  maxRounds: number
  autoResume: boolean
}

export interface WorkGoal extends GoalSettings {
  revision: string
  firstRound: number
  status: 'active' | 'paused' | 'blocked' | 'completed'
  reason?: string
}

export type GoalAction =
  | { action: 'save'; settings: GoalSettings }
  | { action: 'pause' | 'resume' | 'complete' | 'clear' }

export function validGoalSettings(value: unknown): value is GoalSettings {
  return (
    !!value &&
    typeof value === 'object' &&
    'objective' in value &&
    typeof value.objective === 'string' &&
    Boolean(value.objective.trim()) &&
    value.objective.length <= 8000 &&
    'maxRounds' in value &&
    typeof value.maxRounds === 'number' &&
    Number.isInteger(value.maxRounds) &&
    value.maxRounds >= 1 &&
    value.maxRounds <= 100 &&
    'autoResume' in value &&
    typeof value.autoResume === 'boolean'
  )
}

export function currentGoal(runs: readonly Run[]): WorkGoal | undefined {
  for (let i = runs.length - 1; i >= 0; i--) {
    const event = runs[i].events.findLast((e) => e.kind === 'work-goal')
    if (event) return event.goal ?? undefined
  }
}
