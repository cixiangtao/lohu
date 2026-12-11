import {
  currentGoal,
  eventText,
  LocalizedError,
  messageText,
  validGoalSettings,
  type GoalAction,
  type GoalSettings,
  type Session,
  type WorkGoal,
} from '@lohu/protocol'
import { SessionBusy, type SessionStore, type ToolService } from '../contracts.ts'

export function newGoal(settings: GoalSettings, firstRound: number): WorkGoal {
  if (!validGoalSettings(settings)) throw new LocalizedError({ code: 'WORK_GOAL_INVALID' })
  return {
    objective: settings.objective.trim(),
    maxRounds: settings.maxRounds,
    autoResume: settings.autoResume,
    firstRound,
    revision: crypto.randomUUID(),
    status: 'active',
  }
}

interface Driver {
  start(session: Session): void
  resume(session: Session, automatic: boolean): void
  stop(run: string, pause: boolean): void
  closing(): boolean
}

export function createWorkGoals(sessions: SessionStore, driver: Driver) {
  function save(session: Session, goal: WorkGoal | null) {
    const run = session.runs.at(-1)
    if (
      !run ||
      !sessions.annotate?.(session.id, run.id, session.cursor, {
        kind: 'work-goal',
        text: '',
        goal: goal && { ...goal, revision: crypto.randomUUID() },
      })
    )
      throw new SessionBusy({ code: 'WORK_GOAL_STALE' })
  }
  function advance(id: string, trigger: 'finish' | 'startup' | 'operator' | 'goal-pause') {
    if (driver.closing()) return
    const session = sessions.get(id)
    const last = session?.runs.at(-1)
    const goal = session && currentGoal(session.runs)
    if (!session || !last || goal?.status !== 'active' || last.status === 'running') return
    const block = (reason: string) => save(session, { ...goal, status: 'blocked', reason })
    const round = session.runs.length - goal.firstRound + 1
    try {
      if (trigger === 'startup' && !goal.autoResume)
        return save(session, { ...goal, status: 'paused', reason: messageText({ code: 'WORK_GOAL_MANUAL' }) })
      if (last.status === 'paused') {
        const pause = last.events.findLast((e) => e.kind === 'paused')
        // A resume can arrive while the previous model call is still acknowledging the pause.
        if (trigger === 'goal-pause' && pause?.notice?.code === 'WORK_PAUSED_INTERRUPTED')
          return driver.resume(session, false)
        if (trigger === 'startup' && pause?.notice?.code === 'WORK_PAUSED_INTERRUPTED') {
          const resumed = last.events.findLast((e) => e.kind === 'resumed')
          if (resumed?.kind === 'resumed' && resumed.automatic)
            return block(messageText({ code: 'WORK_GOAL_RECOVERY' }))
          return driver.resume(session, true)
        }
        if (trigger === 'operator') return driver.resume(session, false)
        return block(pause ? eventText(pause, 'zh-CN') : messageText({ code: 'WORK_GOAL_MANUAL' }))
      }
      if (round > 0 && last.status !== 'answer' && trigger !== 'operator') {
        const terminal = last.events.findLast((e) => e.kind === last.status)
        return block(terminal ? eventText(terminal, 'zh-CN') : messageText({ code: 'WORK_GOAL_MANUAL' }))
      }
      if (round >= goal.maxRounds) return block(messageText({ code: 'WORK_GOAL_LIMIT' }))
      driver.start(session)
    } catch (error) {
      // Another host or a user command can win the transactional claim.
      if (sessions.get(id)?.cursor !== session.cursor) return
      block(error instanceof Error ? error.message : messageText({ code: 'RUN_FAILED' }))
    }
  }
  function update(id: string, expected: string | null, change: GoalAction) {
    const session = sessions.get(id)
    const run = session?.runs.at(-1)
    if (session?.mode !== 'work' || !run) throw new SessionBusy({ code: 'WORK_GOAL_STALE' })
    const goal = currentGoal(session.runs)
    if ((goal?.revision ?? null) !== expected) throw new SessionBusy({ code: 'WORK_GOAL_STALE' })
    if (change.action === 'save') {
      const next = newGoal(
        change.settings,
        session.runs.length + (run.status === 'running' || run.status === 'paused' ? 0 : 1),
      )
      save(
        session,
        goal && goal.status !== 'completed'
          ? { ...goal, objective: next.objective, autoResume: next.autoResume, maxRounds: next.maxRounds }
          : next,
      )
    } else {
      if (!goal) throw new SessionBusy({ code: 'WORK_GOAL_STALE' })
      if (change.action === 'clear') save(session, null)
      else {
        const status = { pause: 'paused', resume: 'active', complete: 'completed' } as const
        save(session, { ...goal, status: status[change.action], reason: undefined })
      }
      if (change.action !== 'resume' && run.status === 'running')
        driver.stop(run.id, change.action === 'pause')
    }
    if (change.action === 'resume' || (change.action === 'save' && !goal)) advance(id, 'operator')
    else if (change.action === 'save' && goal?.status === 'completed') advance(id, 'operator')
  }
  function tools(
    sessionId: string | undefined,
    runId: string | undefined,
    goal: WorkGoal | undefined,
  ): ToolService {
    return {
      catalog: [
        {
          name: 'report_goal',
          descriptionMessage: { code: 'TOOL_REPORT_GOAL' },
          description: messageText({ code: 'TOOL_REPORT_GOAL' }),
          parameters: {
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['completed', 'blocked'] },
              reason: { type: 'string' },
            },
            required: ['status', 'reason'],
            additionalProperties: false,
          },
        },
      ],
      async execute(call) {
        const { status, reason } = JSON.parse(call.args)
        if (
          !['completed', 'blocked'].includes(status) ||
          typeof reason !== 'string' ||
          !reason.trim() ||
          reason.length > 8000
        )
          throw new LocalizedError({ code: 'WORK_GOAL_INVALID' })
        const session = sessionId && sessions.get(sessionId)
        if (
          !goal ||
          !runId ||
          !session ||
          session.runs.at(-1)?.id !== runId ||
          currentGoal(session.runs)?.revision !== goal.revision
        )
          throw new SessionBusy({ code: 'WORK_GOAL_STALE' })
        save(session, { ...goal, status, reason: reason.trim() })
        return status
      },
    }
  }
  return { advance, update, tools }
}
