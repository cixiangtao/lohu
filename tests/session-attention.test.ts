import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime } from '@lohu/core'

test('完成游标和手动未读相互独立，旧确认不会覆盖新结果，重启后保留', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-reading-'))
  const open = () =>
    createRuntime({ directory, database: join(directory, 'sessions.db'), profile: 'scripted' })
  let runtime = await open()
  onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const id = runtime.createSession()
  const summary = () => runtime.sessions.list().find((item) => item.id === id)!.attention!
  const store = runtime.sessions,
    reading = store.reading!
  const first = store.begin(id, 'model', '第一条')
  const revision = reading.revision()
  store.append(first, { kind: 'model-output', channel: 'answer', text: '逐字输出' })
  expect(reading.revision()).toBe(revision)
  store.append(first, { kind: 'answer', text: '第一条完成' })
  const through = summary().completed
  expect(summary().unread).toBe(true)
  reading.mark(id, 'read', through)
  expect(summary().unread).toBe(false)
  const next = store.begin(id, 'model', '第二条')
  store.append(next, { kind: 'error', text: '服务暂时不可用' })
  reading.mark(id, 'seen', through)
  expect(summary()).toMatchObject({ unread: true, failed: true })
  const cursor = store.get(id)!.cursor
  reading.mark(id, 'unread', cursor)
  reading.mark(id, 'seen', cursor)
  expect(summary()).toMatchObject({ manual: true, unread: true })
  expect(store.get(id)!.cursor).toBe(cursor)
  await runtime.close()
  runtime = await open()
  expect(summary().unread).toBe(true)
  runtime.sessions.reading!.mark(id, 'read', cursor)
  expect(summary()).toMatchObject({ manual: false, unread: false, failed: false })
  const child = crypto.randomUUID()
  runtime.sessions.forkChat!({ sessionId: id, runId: first, kind: 'branch' }, child)
  expect(runtime.sessions.list().find((item) => item.id === child)?.attention?.unread).toBe(false)
})
