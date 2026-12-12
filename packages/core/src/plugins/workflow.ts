import {
  LocalizedError,
  messageText,
  type MessageCode,
  workBoard,
  type Session,
  type WorkDecision,
  type WorkPlan,
  type WorkQuestion,
  type WorkUpdate,
  type TaskStep,
} from '@lohu/protocol'
import type { SessionStore, ToolDescription, ToolScope, ToolService } from '../contracts.ts'

const string = { type: 'string' }
const strings = { type: 'array', items: string }
function definition(
  name: string,
  code: MessageCode,
  properties: Record<string, unknown>,
  required: string[],
): ToolDescription {
  return {
    name,
    description: messageText({ code }),
    descriptionMessage: { code },
    parameters: { type: 'object', properties, required, additionalProperties: false },
  }
}
const catalog = [
  definition(
    'ask_user',
    'TOOL_ASK_USER',
    { question: string, options: strings, timeout_seconds: { type: 'integer', minimum: 1, maximum: 86400 } },
    ['question'],
  ),
  definition('submit_plan', 'TOOL_SUBMIT_PLAN', { steps: strings }, ['steps']),
  definition(
    'update_tasks',
    'TOOL_UPDATE_TASKS',
    {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: { text: string, status: { type: 'string', enum: ['pending', 'active', 'done'] } },
          required: ['text', 'status'],
          additionalProperties: false,
        },
      },
    },
    ['items'],
  ),
]
const research = new Set([
  'report_goal',
  'list_files',
  'find_files',
  'search_text',
  'read_file',
  'read_image',
  'read_skill',
  'search_history',
  'read_history',
  'web_search',
  'web_fetch',
  'read_attachment',
  ...catalog.map((t) => t.name),
])
const invalid = (): never => {
  throw new LocalizedError({ code: 'WORK_FLOW_INVALID' })
}
function line(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 8000) return invalid()
  return value.trim()
}
function lines(value: unknown, allowEmpty = false): string[] {
  if (!Array.isArray(value) || value.length > 100 || (!value.length && !allowEmpty)) return invalid()
  return value.map(line)
}

/** Uses the same journal for browser decisions, waiting model calls and restart recovery. */
export function createWorkFlow(sessions: SessionStore) {
  function save(session: Session, run: string, update: WorkUpdate) {
    if (!sessions.annotate?.(session.id, run, session.cursor, { kind: 'workflow', text: '', update }))
      throw new LocalizedError({ code: 'WORK_DECISION_STALE' })
  }
  function reply(id: string, request: string, decision: WorkDecision) {
    const session = sessions.get(id)
    if (!session || session.mode !== 'work') return false
    for (const run of session.runs.toReversed()) {
      const event = run.events.findLast(
        (e) => e.kind === 'workflow' && e.update.kind !== 'tasks' && e.update.id === request,
      )
      if (event?.kind !== 'workflow' || event.update.kind === 'tasks') continue
      const original = event.update
      if (original.kind === 'question') {
        if (decision.action !== 'answer' && decision.action !== 'skip') return false
        const answer = decision.action === 'answer' ? line(decision.text) : undefined
        const status = decision.action === 'answer' ? 'answered' : 'skipped'
        if (original.status === 'answered' || original.status === 'skipped')
          return original.status === status && original.answer === answer
        if (original.status === 'waiting' && (run.status === 'error' || run.status === 'cancelled'))
          return false
        save(session, run.id, { ...original, status, answer })
      } else {
        if (decision.action !== 'approve' && decision.action !== 'revise') return false
        const status = decision.action === 'approve' ? 'approved' : 'revise'
        const feedback = decision.action === 'revise' ? line(decision.text) : undefined
        if (original.status !== 'review') return original.status === status && original.feedback === feedback
        if (run.status !== 'running' && run.status !== 'paused') return false
        save(session, run.id, { ...original, status, feedback })
      }
      return true
    }
    return false
  }
  function wait(sessionId: string, runId: string, item: WorkQuestion | WorkPlan, signal?: AbortSignal) {
    return new Promise<string>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>
      const off = sessions.subscribe(sessionId, check)
      function clear() {
        off()
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      }
      function abort() {
        clear()
        reject(signal?.reason)
      }
      function check() {
        try {
          clearTimeout(timer)
          if (signal?.aborted) return abort()
          const session = sessions.get(sessionId)
          const entry = session?.runs
            .find((r) => r.id === runId)
            ?.events.findLast(
              (e) => e.kind === 'workflow' && e.update.kind !== 'tasks' && e.update.id === item.id,
            )
          if (!session || entry?.kind !== 'workflow' || entry.update.kind === 'tasks')
            throw new LocalizedError({ code: 'WORK_DECISION_STALE' })
          const current = entry.update
          if (current.status !== 'waiting' && current.status !== 'review') {
            clear()
            resolve(JSON.stringify(current))
            return
          }
          const remaining =
            current.kind === 'question' && current.deadline ? current.deadline - Date.now() : Infinity
          if (current.kind === 'question' && remaining <= 0) {
            save(session, runId, { ...current, status: 'expired' })
            return
          }
          timer = setTimeout(check, Math.min(remaining, 2000))
        } catch (error) {
          clear()
          reject(error)
        }
      }
      signal?.addEventListener('abort', abort, { once: true })
      check()
    })
  }
  function tools(scope: ToolScope): ToolService {
    return {
      catalog,
      waitsForUser: (call) => call.name === 'ask_user' || call.name === 'submit_plan',
      async execute(call, signal) {
        signal?.throwIfAborted()
        const session = scope.sessionId && sessions.get(scope.sessionId)
        const run = session && session.runs.find((r) => r.id === scope.runId)
        if (!session || !run || run.status !== 'running') return invalid()
        const args = JSON.parse(call.args)
        if (!args || typeof args !== 'object') return invalid()
        if (call.name === 'update_tasks') {
          if (!Array.isArray(args.items) || args.items.length > 100) return invalid()
          const items: TaskStep[] = args.items.map((item: TaskStep) => {
            if (!item || !['pending', 'active', 'done'].includes(item.status)) return invalid()
            return { text: line(item.text), status: item.status }
          })
          save(session, run.id, { kind: 'tasks', items })
          return JSON.stringify(items)
        }
        // Resume a waiting call using its original ticket even if the reply arrived offline.
        const lastRequest = run.events.findLastIndex(
          (e) => e.kind === 'request' && e.calls.some((c) => c.id === call.id),
        )
        const previous = run.events
          .slice(lastRequest + 1)
          .findLast((e) => e.kind === 'workflow' && e.update.kind !== 'tasks' && e.update.call === call.id)
        if (previous?.kind === 'workflow' && previous.update.kind !== 'tasks')
          return wait(session.id, run.id, previous.update, signal)
        const key = { id: crypto.randomUUID(), call: call.id }
        let item: WorkQuestion | WorkPlan
        if (call.name === 'ask_user') {
          const seconds = args.timeout_seconds
          if (seconds !== undefined && (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400))
            return invalid()
          item = {
            ...key,
            kind: 'question',
            prompt: line(args.question),
            options: lines(args.options ?? [], true),
            status: 'waiting',
            deadline: seconds && Date.now() + seconds * 1000,
          }
        } else if (call.name === 'submit_plan') {
          item = {
            ...key,
            kind: 'plan',
            steps: lines(args.steps),
            version: workBoard(session.runs).plans.length + 1,
            status: 'review',
          }
        } else return invalid()
        save(session, run.id, item)
        return wait(session.id, run.id, item, signal)
      },
    }
  }
  function board(id?: string) {
    return workBoard((id && sessions.get(id)?.runs) || [])
  }
  function guard(id: string | undefined, name: string) {
    if (!research.has(name) && board(id).planning) throw new LocalizedError({ code: 'WORK_PLAN_REQUIRED' })
  }
  return {
    tools,
    board,
    guard,
    reply,
    supersede(id: string, runId: string, text: string) {
      const run = sessions.get(id)?.runs.find((r) => r.id === runId)
      if (!run) return
      const state = workBoard([run])
      for (const q of state.questions) if (q.status === 'waiting') reply(id, q.id, { action: 'skip' })
      const plan = state.plans.at(-1)
      if (plan?.status === 'review') reply(id, plan.id, { action: 'revise', text })
    },
  }
}
