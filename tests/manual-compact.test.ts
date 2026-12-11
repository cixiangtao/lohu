import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, estimateContextByBytes, type ModelService } from '@lohu/core'
import { expect, test } from 'vitest'

for (const mode of ['chat', 'work'] as const) {
  test(mode + ' 主动压缩改变预览和真实请求，重启后可按原始事件回查', async ({ onTestFinished }) => {
    const directory = await mkdtemp(join(tmpdir(), 'lohu-compact-'))
    const marker = 'middle-evidence-294'
    const text = 'p'.repeat(3000) + marker + 'q'.repeat(3000)
    let first: string
    const model: ModelService = {
      analyzeContext: estimateContextByBytes,
      async decide(messages) {
        const last = messages.at(-1)!
        if (last.role === 'tool') return { kind: 'answer', text: JSON.parse(last.text).text }
        if (last.text.endsWith('original')) return { kind: 'answer', text: 'Recorded' }
        if (last.text.endsWith('recover')) {
          expect(messages.some((m) => m.text.includes(marker))).toBe(false)
          expect(messages.some((m) => m.text.includes('search_history'))).toBe(true)
          expect(messages.some((m) => m.text.includes('recent intact'))).toBe(true)
          return {
            kind: 'tools',
            text: '',
            calls: [
              {
                id: 'recover',
                name: 'read_history',
                args: JSON.stringify({
                  scope: 'current',
                  run_id: first,
                  event: 0,
                  offset: 3000,
                  length: marker.length,
                }),
              },
            ],
          }
        }
        return { kind: 'answer', text: 'done' }
      },
    }
    const open = () =>
      createRuntime({
        directory,
        database: join(directory, 'state.db'),
        profile: 'model',
        plugins: {
          modelProvider: {
            provide: ['modelProvider'],
            apply: (ctx) =>
              ctx.provide('modelProvider', { current: () => ({ service: model, name: 'fixture' }) }),
          },
        },
      })
    let runtime = await open()
    onTestFinished(async () => {
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    })
    const id = mode === 'chat' ? runtime.createSession() : crypto.randomUUID()
    const task =
      mode === 'chat'
        ? runtime.start(id, text + ' original')
        : runtime.createWork({ taskId: id, prompt: text + ' original' })
    first = task.id
    expect(runtime.compact(id).status).toBe('busy')
    await task.done
    await runtime.start(id, 'recent intact').done
    const request = { mode, sessionId: id, model: 'fixture', prompt: 'recover' }
    const before = (await runtime.analyzeContext(request))!
    const result = runtime.compact(id, 'fixture')
    expect(result.status).toBe('compacted')
    if (result.status !== 'compacted') throw new Error('expected compaction')
    expect(result.record).toMatchObject({ fromRound: 1, throughRound: 1, turns: 1, retainedTurns: 1 })
    const cursor = runtime.sessions.get(id)!.cursor
    expect(runtime.compact(id).status).toBe('empty')
    expect(runtime.sessions.get(id)!.cursor).toBe(cursor)
    await runtime.close()
    runtime = await open()
    const after = (await runtime.analyzeContext(request))!
    expect(after.tokens.history).toBeLessThan(before.tokens.history)
    expect(result.record.beforeTokens - result.record.afterTokens).toBe(
      before.tokens.history - after.tokens.history,
    )
    await runtime.start(id, 'recover').done
    expect(runtime.sessions.get(id)!.runs.at(-1)!.events.at(-1)).toMatchObject({
      kind: 'answer',
      text: marker,
    })
    expect(runtime.sessions.get(id)!.runs[0].prompt).toContain(marker)
  })
}
test('空会话和短对话保持原记录，不生成压缩事件', async ({ onTestFinished }) => {
  const runtime = await createRuntime({ profile: 'scripted', database: ':memory:', directory: tmpdir() })
  onTestFinished(() => runtime.close())
  const id = runtime.createSession()
  expect(runtime.compact(id, null)).toEqual({ status: 'empty' })
  const run = runtime.sessions.begin(id, 'scripted', 'hi')
  runtime.sessions.append(run, { kind: 'answer', text: 'hello' })
  const cursor = runtime.sessions.get(id)!.cursor
  expect(runtime.compact(id, null)).toEqual({ status: 'empty' })
  expect(runtime.sessions.get(id)!.cursor).toBe(cursor)
})
