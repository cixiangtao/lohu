import type { AgentEvent, Run, ToolRequest } from '@lohu/protocol'

export interface ToolStep {
  call: ToolRequest
  result?: Extract<AgentEvent, { kind: 'result' }>
  status:
    | 'toolQueued'
    | 'running'
    | 'awaitingApproval'
    | 'awaitingReply'
    | 'awaitingReview'
    | 'paused'
    | 'cancelled'
    | 'error'
    | 'toolComplete'
    | 'toolNoResult'
}

/** Pair events in order. Call IDs can be reused in a later batch of the same turn. */
export function toolActivity(run: Run) {
  const batches = new Map<number, ToolStep[]>()
  const pending = new Map<string, ToolStep[]>()
  let approval: { id: string; step: ToolStep } | undefined
  let ticket: { id: string; step: ToolStep } | undefined
  for (const [index, event] of run.events.entries()) {
    if (event.kind === 'request') {
      const steps = event.calls.map((call): ToolStep => ({ call, status: 'toolQueued' }))
      batches.set(index, steps)
      for (const step of steps) {
        const queue = pending.get(step.call.id)
        if (queue) queue.push(step)
        else pending.set(step.call.id, [step])
      }
    } else if (event.kind === 'result') {
      const queue = pending.get(event.id)
      const step = queue?.shift()
      if (!step) continue
      step.result = event
      step.status = event.failed ? 'error' : 'toolComplete'
      if (!queue?.length) pending.delete(event.id)
    } else if (event.kind === 'tool-started') {
      const step = pending.get(event.callId)?.[0]
      if (step) step.status = 'running'
    } else if (event.kind === 'approval') {
      const step = pending.get(event.approval.callId)?.[0]
      if (step) {
        step.status = 'awaitingApproval'
        approval = { id: event.approval.id, step }
      }
    } else if (event.kind === 'approval-decision' && event.approvalId === approval?.id) {
      approval.step.status = event.allow ? 'running' : 'error'
      approval = undefined
    } else if (event.kind === 'workflow' && event.update.kind !== 'tasks') {
      const step = pending.get(event.update.call)?.[0]
      if (!step) continue
      const { status, id } = event.update
      if (status === 'waiting' || status === 'review') {
        ticket = { id, step }
        step.status = status === 'waiting' ? 'awaitingReply' : 'awaitingReview'
      } else if (ticket?.id === id && ticket.step === step) {
        step.status = 'running'
        ticket = undefined
      }
    } else if (event.kind === 'resumed') {
      // Approval requests expire on restart, but workflow tickets survive it.
      if (approval) approval.step.status = 'toolQueued'
      approval = undefined
    }
  }

  // Chat and scripted loops run calls sequentially without emitting tool-started.
  if (pending.size) {
    for (const steps of batches.values()) {
      for (const step of steps) {
        if (step.result) continue
        if (run.status === 'running') {
          if (step.status === 'toolQueued') step.status = 'running'
          return { batches, pending: true }
        }
        step.status = run.status === 'answer' ? 'toolNoResult' : run.status
      }
    }
  }
  return { batches, pending: pending.size > 0 }
}
