import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createRuntime, type ModelService } from '@lohu/core'
import type { Run } from '@lohu/protocol'
import { estimateContextByBytes } from '../packages/core/src/plugins/context.ts'
import { createHistoryTools } from '../packages/core/src/plugins/history.ts'

test('原文定位支持按工具名查找、搜索翻页和连续读取，跳过查询本身及推理片段', async () => {
  const original = '背景'.repeat(1800) + '蓝标签' + '补充'.repeat(1600)
  const run: Run = {
    id: 'visible',
    prompt: '开始',
    profile: 'model',
    status: 'answer',
    events: [
      { kind: 'model-output', channel: 'reasoning', text: '内部片段' },
      { kind: 'request', calls: [{ id: 'call', name: 'read_file', args: '{}' }], text: '' },
      { kind: 'result', id: 'call', text: original, failed: false },
      { kind: 'request', calls: [{ id: 'lookup', name: 'read_history', args: '{}' }], text: '' },
      { kind: 'result', id: 'lookup', text: '旧查询回声', failed: false },
      { kind: 'answer', text: '结束' },
    ],
  }
  const tools = createHistoryTools(() => ({
    source: [],
    current: [...Array.from({ length: 7 }, (_, i) => ({ ...run, id: String(i), events: [] })), run],
  }))
  const execute = (name: string, args: Record<string, unknown>) =>
    tools.execute({ id: 't', name, args: JSON.stringify(args) })
  const lookup = async (args: Record<string, unknown>) =>
    JSON.parse(await execute('search_history', args)) as {
      hits: { run_id: string; event: number; offset: number; excerpt: string }[]
      next_skip?: number
    }
  const {
    hits: [hit],
  } = await lookup({ query: '蓝标签' })
  expect(hit).toMatchObject({ run_id: run.id, event: 3 })
  expect(hit.offset).toBeGreaterThan(3000)
  expect(hit.excerpt).toContain('蓝标签')
  expect((await lookup({ query: 'READ_FILE' })).hits.map((h) => h.event)).toEqual([3, 2])
  expect((await lookup({ query: '内部片段' })).hits).toEqual([])
  expect((await lookup({ query: '旧查询回声' })).hits).toEqual([])
  const first = await lookup({ order: 'oldest' })
  expect(first.hits[0].run_id).toBe('0')
  expect((await lookup({ order: 'oldest', skip: first.next_skip })).hits[0].run_id).toBe('6')
  let offset: number | undefined = 0
  let recovered = ''
  while (offset !== undefined) {
    const page = JSON.parse(await execute('read_history', { run_id: run.id, event: 3, offset })) as {
      text: string
      next_offset?: number
    }
    recovered += page.text
    offset = page.next_offset
  }
  expect(recovered).toBe(original)
  await expect(execute('read_history', { run_id: 'unrelated', event: 0 })).rejects.toThrow()
  await expect(execute('read_history', { run_id: run.id, event: 3, offset: -1 })).rejects.toThrow()
})

test('同一轮内能找回刚被截断的工具原文', async ({ onTestFinished }) => {
  const marker = '数据编号 T-593'
  const original = 'a'.repeat(14_000) + marker + 'b'.repeat(14_000)
  const model: ModelService = {
    async decide(messages) {
      const last = messages.at(-1)!
      const call = (id: string, name: string, args: Record<string, unknown>) => ({
        kind: 'tools' as const,
        text: '',
        calls: [{ id, name, args: JSON.stringify(args) }],
      })
      if (last.role !== 'tool') return call('report-1', 'report', {})
      if (last.id === 'report-1') {
        expect(last.text).not.toContain(marker)
        expect(last.text).toContain('search_history')
        return call('locate', 'search_history', { query: 'report-1' })
      }
      if (last.id === 'locate') {
        const { hits } = JSON.parse(last.text) as { hits: { run_id: string; event: number; kind: string }[] }
        const result = hits.find((hit) => hit.kind === 'result')!
        return call('recover', 'read_history', {
          run_id: result.run_id,
          event: result.event,
          offset: 14_000,
          length: marker.length,
        })
      }
      return { kind: 'answer', text: (JSON.parse(last.text) as { text: string }).text }
    },
  }
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'model',
    plugins: {
      model: { provide: ['model'], apply: (ctx) => ctx.provide('model', model) },
      tools: {
        provide: ['tools'],
        apply: (ctx) =>
          ctx.provide('tools', {
            readOnly: true,
            catalog: [{ name: 'report', description: 'Report', parameters: {} }],
            execute: async () => original,
          }),
      },
    },
  })
  onTestFinished(() => runtime.close())
  const chat = runtime.createSession()
  await runtime.start(chat, '取报告中段的编号').done
  expect(runtime.sessions.get(chat)!.runs[0].events.at(-1)).toMatchObject({ kind: 'answer', text: marker })
})

test('长 Chat 的同一条早期约定可在预览、交接、重启续跑和 Work 追问之间核对', async ({ onTestFinished }) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-history-'))
  const database = join(directory, 'sessions.sqlite')
  const decision = '配色约定为钴蓝色 B-17'
  const query = '配色约定'
  let firstRun: string
  let interrupt = true
  const checked: string[] = []
  const model: ModelService = {
    analyzeContext: (input) => ({ ...estimateContextByBytes(input), contextWindow: 24_000 }),
    async decide(messages, tools, _signal, instructions) {
      if (!tools.length && instructions?.startsWith('Summarize completed Lohu'))
        return { kind: 'answer', text: '已定位历史记录，继续核对原文。' }
      const last = messages.at(-1)!
      const prompt = messages.findLast((message) => message.role === 'user')!.text
      const stage = prompt.includes('用户选定的交接轮次')
        ? 'handoff'
        : tools.some((tool) => tool.name === 'create_document')
          ? 'work'
          : 'chat'
      if (last.role === 'user') {
        if (stage === 'chat') {
          expect(messages.some((message) => message.text.includes(decision))).toBe(false)
          expect(messages.some((message) => message.text.includes('search_history'))).toBe(true)
        }
        if (stage === 'work' && interrupt) throw Object.assign(new Error('temporary'), { status: 503 })
        expect(tools.map((tool) => tool.name)).toContain('search_history')
        return {
          kind: 'tools',
          text: '',
          calls: [
            {
              name: 'search_history',
              id: 'search',
              args: JSON.stringify({
                query,
                scope: stage === 'chat' ? 'current' : 'source',
                order: 'oldest',
              }),
            },
          ],
        }
      }
      expect(last.role).toBe('tool')
      if (last.role === 'tool' && last.id === 'search') {
        const { hits } = JSON.parse(last.text) as {
          hits: { run_id: string; event: number; offset: number; excerpt: string }[]
        }
        expect(hits[0]).toMatchObject({ run_id: firstRun, event: 0 })
        expect(hits[0].excerpt).toContain(decision)
        expect(last.text).not.toMatch(/交接以后|替换以后的颜色|另一个会话独有/u)
        const { run_id, event, offset } = hits[0]
        return {
          kind: 'tools',
          text: '',
          calls: [{ name: 'read_history', id: 'read', args: JSON.stringify({ run_id, event, offset }) }],
        }
      }
      expect((JSON.parse(last.text) as { text: string }).text).toContain(decision)
      checked.push(stage)
      return { kind: 'answer', text: stage === 'work' ? decision : '后续交付需要核对原始配色编号。' }
    },
  }
  const open = () =>
    createRuntime({
      directory,
      database,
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
  const addTurn = (session: string, prompt: string) => {
    const id = runtime.sessions.begin(session, 'model', prompt)
    runtime.sessions.append(id, { kind: 'answer', text: '已记录' })
    return id
  }
  const chat = runtime.createSession()
  addTurn(runtime.createSession(), query + '：另一个会话独有')
  firstRun = addTurn(chat, '背景'.repeat(1400) + decision + '附件说明'.repeat(650))
  for (let i = 0; i < 20; i++) addTurn(chat, '讨论其他细节 ' + i + '。' + '备选项'.repeat(400))
  const prompt = '按第一轮的标签颜色准备交付'
  const preview = await runtime.analyzeContext({ mode: 'chat', sessionId: chat, model: 'fixture', prompt })
  expect(preview?.budget?.omittedTurns).toBeGreaterThan(0)
  expect(preview?.budget?.historyLookup).toBe('session')
  const handoff = runtime.start(chat, prompt)
  await handoff.done
  const turn = runtime.sessions.get(chat)!.runs.at(-1)!
  expect(turn.status).toBe('answer')
  expect(turn.events.find((event) => event.kind === 'manual-compact')?.record).toMatchObject({
    trigger: 'auto',
    method: 'model',
    summary: '已定位历史记录，继续核对原文。',
  })
  for (const event of turn.events) {
    if (event.kind === 'context')
      expect(event.budget.estimatedInput).toBeLessThanOrEqual(preview!.budget!.inputLimit)
  }
  addTurn(chat, query + '：交接以后讨论的颜色')
  const taskId = crypto.randomUUID()
  const work = runtime.startWork(chat, { taskId, sourceRunId: handoff.id })
  await work.done
  const paused = runtime.sessions.get(taskId)!
  expect(
    paused.runs[0].events.some(
      (event) =>
        event.kind === 'context' && event.phase === 'handoff' && event.budget.historyLookup === 'source',
    ),
  ).toBe(true)
  expect(paused.runs[0].status).toBe('paused')
  await runtime.editChat(chat, firstRun, {
    cursor: runtime.sessions.get(chat)!.cursor,
    editId: crypto.randomUUID(),
    prompt: query + '：替换以后的颜色',
    model: null,
  }).done
  await runtime.close()
  interrupt = false
  runtime = await open()
  await runtime.resumeWork(taskId, work.id, paused.cursor).done
  expect(runtime.sessions.get(taskId)!.runs[0].events.at(-1)).toMatchObject({
    kind: 'answer',
    text: decision,
  })
  const followup = '再次核对原始编号'
  const workPreview = await runtime.analyzeContext({
    mode: 'work',
    sessionId: taskId,
    model: 'fixture',
    prompt: followup,
  })
  expect(workPreview?.budget?.historyLookup).toBe('session-and-source')
  await runtime.start(taskId, followup).done
  expect(runtime.sessions.get(taskId)!.runs.at(-1)!.events.at(-1)).toMatchObject({
    kind: 'answer',
    text: decision,
  })
  expect(checked).toEqual(['chat', 'handoff', 'work', 'work'])
})
