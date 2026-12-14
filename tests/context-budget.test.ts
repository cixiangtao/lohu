import { tmpdir } from 'node:os'
import { createRuntime, estimateContextByBytes, type Message, type ModelService } from '@lohu/core'
import { expect, test } from 'vitest'
import { prepareContext } from '../packages/core/src/plugins/context.ts'

const prompt = '整理一下今天的新闻'
const answer = '今天的新闻和出处'
const model: ModelService = {
  analyzeContext: estimateContextByBytes,
  async decide() {
    throw new Error('Planning must stay local')
  },
}

function batch(results: string[], name = 'web_fetch'): Message[] {
  const calls = results.map((_, index) => ({ id: name + index, name, args: '{}' }))
  return [
    { role: 'request', text: '', calls },
    ...calls.map(({ id }, index) => ({ role: 'tool' as const, id, text: results[index] })),
  ]
}

function storedBatch(results: string[]) {
  const sessionId = crypto.randomUUID()
  const runId = crypto.randomUUID()
  return batch(results).map((m): Message =>
    m.role !== 'tool' || m.text.length <= 128
      ? m
      : {
          ...m,
          output: {
            sessionId,
            runId,
            id: crypto.randomUUID(),
            length: m.text.length,
            images: [],
            ...(m.text.length <= 12_000 && { inline: true }),
          },
        },
  )
}

test('混合语言超限时只缩短最长的网页，保留能放下的短页', () => {
  const short = '甲'.repeat(3425)
  const active = storedBatch(['a'.repeat(32_000), ...Array<string>(8).fill(short)])
  const plan = prepareContext(
    model,
    { history: [], tools: [], taskInstructions: 'x'.repeat(5300), prompt, historyLookup: 'session' },
    active,
  )
  expect(plan.budget.estimatedInput).toBeLessThanOrEqual(plan.budget.inputLimit)
  expect(plan.budget.clippedToolResults).toBe(1)
  expect(plan.messages.slice(-8)).toEqual(active.slice(-8))
})

test('带引用的摘录比原文更贵时，正好能放下的历史保留原文', () => {
  const history: Message[] = [
    { role: 'user', text: prompt },
    ...storedBatch(['a'.repeat(274)]),
    { role: 'assistant', text: answer },
  ]
  const { tokens } = estimateContextByBytes({ history, tools: [], prompt: '' })
  history[0].text += 'x'.repeat(32_000 - tokens.history - tokens.toolHistory)
  const plan = prepareContext(model, { history, tools: [], prompt: '继续', historyLookup: 'session' })
  expect(plan.budget).toMatchObject({
    retainedTurns: 1,
    clippedToolResults: 0,
    summarizedTurns: 0,
    omittedTurns: 0,
  })
  expect(plan.messages.slice(0, -1)).toEqual(history)
})

test('空间紧张时仍可混用长页摘录和比回读引用更省的短页原文', () => {
  const active = storedBatch(['a'.repeat(5000), ...Array<string>(8).fill('x'.repeat(360))])
  const compactModel: ModelService = {
    ...model,
    analyzeContext(input) {
      const analysis = estimateContextByBytes(input)
      for (const message of input.history) {
        if (message.role === 'tool' && message.text === 'x'.repeat(360)) analysis.tokens.toolHistory -= 320
      }
      return analysis
    },
  }
  const plan = prepareContext(
    compactModel,
    { history: [], tools: [], taskInstructions: 'x'.repeat(92_000), prompt, historyLookup: 'session' },
    active,
  )
  expect(plan.budget.estimatedInput).toBeLessThanOrEqual(plan.budget.inputLimit)
  expect(plan.budget.clippedToolResults).toBe(1)
  expect(plan.messages.slice(-8)).toEqual(active.slice(-8))
})

test('小窗口优先保住最近一轮问答中间的要求，同时保留当前工具配对', () => {
  const history: Message[] = [
    { role: 'user', text: 'a'.repeat(2200) + '必须附上来源' + 'b'.repeat(2200) },
    { role: 'assistant', text: '好的' },
  ]
  const active = storedBatch(['n'.repeat(2830), ...Array<string>(6).fill('ok')])
  const plan = prepareContext(
    { ...model, analyzeContext: (input) => ({ ...estimateContextByBytes(input), contextWindow: 10_000 }) },
    { history, tools: [], prompt, historyLookup: 'session' },
    active,
  )
  expect(plan.budget).toMatchObject({
    inputLimit: 8000,
    retainedTurns: 1,
    summarizedTurns: 0,
    omittedTurns: 0,
    clippedToolResults: 1,
  })
  expect(plan.messages).toContainEqual(history[0])
  expect(plan.messages).toContainEqual(active[0])
  expect(plan.budget.estimatedInput).toBeLessThanOrEqual(8000)
})

test('首轮搜索后追加短结果不挤掉搜索正文，也不影响已有历史的工具配对', () => {
  const search = batch(['a'.repeat(6765), 'b'.repeat(7523)], 'web_search')
  const history: Message[] = [
    { role: 'user', text: '之前的要求' },
    ...batch(['x'.repeat(8600)], 'read_file'),
    { role: 'assistant', text: '确认' },
  ]
  const active = [...search, ...batch([...Array<string>(6).fill('短错误'), 'c'.repeat(5805)])]
  const plan = prepareContext(model, { history, prompt, tools: [], historyLookup: 'session' }, active)
  expect(plan.budget).toMatchObject({
    retainedTurns: 1,
    clippedToolResults: 0,
    omittedTurns: 0,
    summarizedTurns: 0,
  })
  expect(plan.messages).toEqual([...history, { role: 'user', text: prompt }, ...active])
  expect(plan.budget.estimatedInput).toBeLessThan(plan.budget.inputLimit)
})

test('超预算的中文工具结果先缩短正文，保留问题、回答、工具配对和短结果', () => {
  const active = batch(['甲'.repeat(11_000), '乙'.repeat(11_000), '丙'.repeat(11_000), '无内容'])
  const history: Message[] = [{ role: 'user', text: prompt }, ...active, { role: 'assistant', text: answer }]
  for (const replay of [false, true]) {
    const plan = prepareContext(
      model,
      {
        history: replay ? history : [],
        prompt: replay ? '详细说说' : prompt,
        tools: [],
        historyLookup: 'session',
      },
      replay ? [] : active,
    )
    expect(plan.budget.estimatedInput).toBeLessThanOrEqual(plan.budget.inputLimit)
    expect(plan.budget).toMatchObject({
      retainedTurns: replay ? 1 : 0,
      summarizedTurns: 0,
      omittedTurns: 0,
      clippedToolResults: 3,
    })
    expect(plan.messages).toContainEqual({ role: 'user', text: prompt })
    expect(plan.messages).toContainEqual(active[0])
    const results = plan.messages.filter((message) => message.role === 'tool')
    expect(results.map((message) => message.id)).toEqual([
      'web_fetch0',
      'web_fetch1',
      'web_fetch2',
      'web_fetch3',
    ])
    expect(results[0].text).toMatch(/^甲+.*\s+\[Tool output clipped[\s\S]*甲+$/)
    expect(results.at(-1)?.text).toBe('无内容')
    if (replay) {
      expect(plan.messages).toContainEqual({ role: 'assistant', text: answer })
      expect(plan.analysis.tokens.history + plan.analysis.tokens.toolHistory).toBeLessThanOrEqual(32_000)
    }
  }
})

test('历史工具正文不能挤掉先前的约定，实在放不下的输入仍报告超限', () => {
  const earlier: Message = { role: 'user', text: '一定要附出处' + 'a'.repeat(6000) }
  const history: Message[] = [
    earlier,
    { role: 'assistant', text: '好的' },
    { role: 'user', text: prompt },
    ...batch(['a'.repeat(10_000), 'b'.repeat(10_000), 'c'.repeat(10_000)]),
    { role: 'assistant', text: answer },
  ]
  const plan = prepareContext(model, { history, prompt: '接着说', tools: [] })
  expect(plan.budget).toMatchObject({ retainedTurns: 2, summarizedTurns: 0, omittedTurns: 0 })
  expect(plan.messages).toContainEqual(earlier)
  expect(plan.budget.clippedToolResults).toBeGreaterThan(0)
  const oversized = '文'.repeat(32_001)
  const blocked = prepareContext(model, { history, prompt: oversized, tools: [] })
  expect(blocked.budget.estimatedInput).toBeGreaterThan(blocked.budget.inputLimit)
  expect(blocked.messages).toEqual([{ role: 'user', text: oversized }])
})

test('首轮新闻页在预算内完整交给模型，日志仍存摘录，追问保留完整问答且无需压缩', async ({
  onTestFinished,
}) => {
  const page = '新'.repeat(6000) + '中段来源' + '闻'.repeat(6061)
  const requests: Message[][] = []
  const service: ModelService = {
    ...model,
    async decide(messages) {
      requests.push(messages)
      if (requests.length === 1)
        return {
          kind: 'tools',
          calls: [{ id: 'article', name: 'fetch_article', args: '{}' }],
          text: '',
        }
      return { kind: 'answer', text: answer }
    },
  }
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'model',
    plugins: {
      modelProvider: {
        provide: ['modelProvider'],
        apply: (ctx) => ctx.provide('modelProvider', { current: () => ({ service, name: 'fixture' }) }),
      },
      tools: {
        provide: ['tools'],
        apply: (ctx) =>
          ctx.provide('tools', {
            readOnly: true,
            catalog: [{ name: 'fetch_article', description: 'Article', parameters: {} }],
            execute: async () => page,
          }),
      },
    },
  })
  onTestFinished(() => runtime.close())
  const sessionId = runtime.createSession()
  await runtime.start(sessionId, prompt).done
  const first = runtime.sessions.get(sessionId)!.runs[0]
  expect(first.status).toBe('answer')
  expect(first.events.some((event) => event.kind === 'context')).toBe(false)
  expect(requests[1].at(-1)?.text).toBe(page)
  const saved = first.events.find((event) => event.kind === 'result')!
  expect(saved.text).not.toContain('中段来源')
  expect(runtime.sessions.outputs?.text(saved.output!, 0, page.length)).toBe(page)
  const followup = '第一条消息来自哪里？'
  const preview = await runtime.analyzeContext({
    mode: 'chat',
    sessionId,
    model: 'fixture',
    prompt: followup,
  })
  expect(preview?.budget).toMatchObject({
    retainedTurns: 1,
    summarizedTurns: 0,
    omittedTurns: 0,
    clippedToolResults: 1,
  })
  await runtime.start(sessionId, followup).done
  expect(requests).toHaveLength(3)
  expect(requests[2]).toContainEqual({ role: 'user', text: prompt })
  expect(requests[2]).toContainEqual({ role: 'assistant', text: answer })
  expect(requests[2].find((message) => message.role === 'tool')?.text).toContain(saved.output!.id)
  const next = runtime.sessions.get(sessionId)!.runs[1]
  expect(next.events.find((event) => event.kind === 'context')?.budget).toEqual(preview?.budget)
})
