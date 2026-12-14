import { expect, it } from 'vitest'
import type { AgentEvent, Run } from '@lohu/protocol'
import { toolActivity } from './tool-activity.js'

const request: AgentEvent = {
  kind: 'request',
  text: '',
  calls: [
    { id: 'a', name: 'ask_user', args: '{}' },
    { id: 'b', name: 'submit_plan', args: '{}' },
  ],
}

function statuses(events: AgentEvent[], status: Run['status'] = 'running') {
  const { batches } = toolActivity({ id: 'run', prompt: '', profile: 'model', status, events })
  return [...batches.values()].flat().map((step) => step.status)
}

it('tracks operator waits, pauses, and resumption of the same batch', () => {
  const events: AgentEvent[] = [request]
  expect(statuses(events)).toEqual(['running', 'toolQueued'])
  events.push({
    kind: 'workflow',
    text: '',
    update: { kind: 'question', id: 'q', call: 'a', status: 'waiting', prompt: 'Which?', options: [] },
  })
  expect(statuses(events)).toEqual(['awaitingReply', 'toolQueued'])
  expect(statuses(events, 'paused')).toEqual(['paused', 'paused'])
  events.push({ kind: 'paused', text: '' }, { kind: 'resumed', text: '' })
  expect(statuses(events)).toEqual(['awaitingReply', 'toolQueued'])
  events.push(
    { kind: 'result', text: '', id: 'a', failed: false },
    {
      kind: 'workflow',
      text: '',
      update: { kind: 'plan', id: 'p', call: 'b', status: 'review', version: 1, steps: [] },
    },
  )
  expect(statuses(events)).toEqual(['toolComplete', 'awaitingReview'])
  events.push({ kind: 'paused', text: '' }, { kind: 'resumed', text: '' })
  expect(statuses(events)).toEqual(['toolComplete', 'awaitingReview'])
  expect(statuses(events, 'cancelled')).toEqual(['toolComplete', 'cancelled'])
  events.push(
    { kind: 'paused', text: '' },
    {
      kind: 'workflow',
      text: '',
      update: { kind: 'plan', id: 'p', call: 'b', status: 'approved', version: 1, steps: [] },
    },
    { kind: 'resumed', text: '' },
  )
  expect(statuses(events)).toEqual(['toolComplete', 'running'])
})

it('discards a stale approval on resume', () => {
  const events: AgentEvent[] = [
    request,
    {
      kind: 'approval',
      text: '',
      approval: { id: 'approval', callId: 'a', target: { kind: 'computer', tool: 'click' } },
    },
  ]
  expect(statuses(events)).toEqual(['awaitingApproval', 'toolQueued'])
  events.push({ kind: 'paused', text: '' }, { kind: 'resumed', text: '' })
  expect(statuses(events)).toEqual(['running', 'toolQueued'])
})

it('pairs out-of-order results and reused IDs with their own batch', () => {
  const events: AgentEvent[] = [
    request,
    { kind: 'result', id: 'b', failed: true, text: 'missing' },
    { kind: 'result', id: 'a', failed: false, text: '' },
    request,
    { kind: 'result', id: 'a', failed: true, text: 'failed' },
  ]
  expect(statuses(events)).toEqual(['toolComplete', 'error', 'error', 'running'])
  expect(statuses(events, 'answer').at(-1)).toBe('toolNoResult')
})

it('keeps the current question pending when a reply arrives for an expired ticket', () => {
  const question = (id: string, status: 'waiting' | 'expired' | 'answered'): AgentEvent => ({
    kind: 'workflow',
    text: '',
    update: { kind: 'question', id, call: 'a', status, prompt: 'Which?', options: [] },
  })
  const ask: AgentEvent = { ...request, calls: request.calls.slice(0, 1) }
  expect(
    statuses([
      ask,
      question('old', 'waiting'),
      question('old', 'expired'),
      { kind: 'result', id: 'a', text: 'expired', failed: false },
      ask,
      question('current', 'waiting'),
      question('old', 'answered'),
    ]),
  ).toEqual(['toolComplete', 'awaitingReply'])
})

it('consumes duplicate IDs within one batch in execution order', () => {
  const events: AgentEvent[] = [
    { kind: 'request', text: '', calls: request.calls.map((call) => ({ ...call, id: 'same' })) },
    { kind: 'result', id: 'same', failed: true, text: 'failed' },
  ]
  expect(statuses(events)).toEqual(['error', 'running'])
  events.push({ kind: 'result', id: 'same', failed: false, text: 'ok' })
  expect(statuses(events, 'answer')).toEqual(['error', 'toolComplete'])
})
