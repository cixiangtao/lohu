import { expect, test } from 'vitest'
import { createRuntime, type Decision, type Message } from '@lohu/core'
test('a follow-up arriving during a decision supersedes its tools and survives a retry', async () => {
  let release!: (value: Decision) => void
  const pending = new Promise<Decision>((resolve) => {
    release = resolve
  })
  let notify!: () => void
  const started = new Promise<void>((resolve) => {
    notify = resolve
  })
  const requests: Message[][] = []
  const runtime = await createRuntime({
    profile: 'model',
    database: ':memory:',
    directory: process.cwd(),
    plugins: {
      model: {
        provide: ['model'],
        apply(ctx) {
          ctx.provide('model', {
            async decide(messages: Message[]) {
              requests.push(messages)
              if (requests.length === 1) {
                notify()
                return pending
              }
              return { kind: 'answer', text: 'updated' }
            },
          })
        },
      },
    },
  })
  try {
    const sid = runtime.sessions.create()
    const job = runtime.start(sid, 'original')
    await started
    const mid = crypto.randomUUID()
    expect(runtime.followUp(sid, job.id, mid, 'revised')).toBe(true)
    expect(runtime.followUp(sid, job.id, mid, 'revised')).toBe(true)
    release({ kind: 'tools', text: '', calls: [{ name: 'read_file', id: 'stale', args: '{}' }] })
    await job.done
    expect(JSON.stringify(requests[1])).toContain('revised')
    const run = runtime.sessions.get(sid)!.runs[0]!
    expect(run.status).toBe('answer')
    expect(run.events.filter((e) => e.kind === 'follow-up')).toHaveLength(1)
    expect(run.events.some((e) => e.kind === 'request')).toBe(false)
    expect(runtime.followUp(sid, job.id, mid, 'revised')).toBe(true)
    expect(runtime.followUp(sid, job.id, crypto.randomUUID(), 'late')).toBe(false)
  } finally {
    await runtime.close()
  }
})

test('resuming after an instruction superseded a pending write preserves the new task outcome', async () => {
  const { createWorkLoop } = await import('../packages/core/src/plugins/work.ts')
  const call = { id: 'old', name: 'create_document', args: '{"path":"obsolete.txt","content":"obsolete"}' }
  const loop = createWorkLoop(
    {
      service: {
        async decide() {
          return { kind: 'answer', text: 'oral summary' }
        },
      },
    },
    {
      catalog: [],
      execute: async () => {
        throw new Error('obsolete call executed')
      },
    },
    {
      events: [
        { kind: 'brief', text: 'write a file' },
        { kind: 'request', calls: [call], text: '' },
        { kind: 'follow-up', messageId: 'new', text: 'just summarize' },
        { kind: 'paused', text: 'shutdown' },
      ],
    },
  )
  const events = []
  for await (const event of loop.run({
    history: [],
    prompt: 'write a file',
    signal: new AbortController().signal,
    followUps: ['just summarize'],
  }))
    events.push(event)
  expect(events.find((e) => e.kind === 'result')?.notice?.code).toBe('TOOL_SUPERSEDED')
  expect(events.at(-1)).toMatchObject({ kind: 'answer', text: 'oral summary' })
})
