import { tmpdir } from 'node:os'
import { createRuntime, estimateContextByBytes, type Message, type ModelService } from '@lohu/core'
import { anthropicProvider, modelProviderPlugin, openAIProvider } from '@lohu/providers'
import { expect, test } from 'vitest'
import { prepareContext, contextOverflow } from '../packages/core/src/plugins/context.ts'
import { workSummaryPrefix } from '../packages/core/src/plugins/work-summary.ts'
import { claudeResult, fixtureOpenAI, responsesResult } from './fixtures/model-stream.ts'

const empty = { history: [], tools: [], prompt: '' }

test('OpenAI 标准窗口跟随具体型号，未识别的名称不继承同系列能力', () => {
  const adapter = openAIProvider()
  for (const model of [...adapter.models.map(({ id }) => id), 'gpt-6.3-astra', 'gpt-6.1-terra-other']) {
    const service = adapter.createModel('fixture', model)
    const { budget } = prepareContext(service, empty)
    if (model.endsWith('-other')) {
      expect(budget.resolvedWindow).toBeUndefined()
      expect(budget.inputLimit).toBe(96_000)
    } else if (['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.1-terra'].includes(model)) {
      expect(budget).toMatchObject({ resolvedWindow: 500_000, inputLimit: 475_000 })
    } else {
      expect(budget).toMatchObject({ resolvedWindow: 272_000, inputLimit: 258_400 })
    }
  }
})

const service: ModelService = {
  analyzeContext: (input) => ({ ...estimateContextByBytes(input), contextWindow: 272_000 }),
  async decide() {
    throw new Error('planning must stay local')
  },
}

test('已知窗口在 96K 以上仍能容纳整段新闻检索和历史，超限时先摘录工具正文', () => {
  const history: Message[] = Array.from({ length: 20 }, (_, i) => [
    { role: 'user' as const, text: String(i) + 'x'.repeat(4_000) },
    { role: 'assistant' as const, text: '收到' },
  ]).flat()
  const calls = Array.from({ length: 4 }, (_, i) => ({ name: 'web_fetch', id: String(i), args: '{}' }))
  const active: Message[] = [
    { role: 'request', text: '', calls },
    ...calls.map(({ id }) => ({ role: 'tool' as const, id, text: '新'.repeat(12_000) })),
  ]
  const input = { ...empty, history, prompt: '整理新闻', taskInstructions: 'a'.repeat(10_000) }
  const plan = prepareContext(service, input, active)
  expect(plan.budget.estimatedInput).toBeGreaterThan(230_000)
  expect(plan.budget).toMatchObject({
    retainedTurns: 20,
    summarizedTurns: 0,
    omittedTurns: 0,
    clippedToolResults: 0,
  })
  expect(plan.messages).toEqual([...history, { role: 'user', text: input.prompt }, ...active])
  const tight = prepareContext(service, { ...input, taskInstructions: 'b'.repeat(45_000) }, active)
  expect(tight.budget.clippedToolResults).toBeGreaterThan(0)
  expect(tight.budget.retainedTurns).toBe(20)
  expect(tight.budget.estimatedInput).toBeLessThanOrEqual(258_400)
  expect(tight.messages).toContainEqual(active[0])
  expect(
    contextOverflow(prepareContext(service, { ...empty, prompt: 'p'.repeat(258_400) }).budget),
  ).toBeUndefined()
  expect(
    contextOverflow(prepareContext(service, { ...empty, prompt: 'p'.repeat(258_401) }).budget)?.code,
  ).toBe('MODEL_CONTEXT_BUDGET')
})

test('Work 对已知大窗口按占用触发摘要，很多短调用也保留原文', () => {
  const batches: Message[] = Array.from({ length: 35 }, (_, i) => [
    { role: 'request' as const, text: '', calls: [{ name: 'read', id: String(i), args: '{}' }] },
    { role: 'tool' as const, id: String(i), text: 'ok' },
  ]).flat()
  const { budget } = prepareContext(service, empty, batches)
  expect(workSummaryPrefix(batches, budget, 5, service)).toBe(0)
  const recent = batches.slice(-6)
  recent[5].text = 'a'.repeat(5000)
  expect(workSummaryPrefix(recent, { ...budget, estimatedInput: 245_000 }, 0, service)).toBe(0)
  batches[1].text = 'a'.repeat(6000)
  expect(workSummaryPrefix(batches, { ...budget, estimatedInput: 244_799 }, 0, service)).toBe(0)
  expect(workSummaryPrefix(batches, { ...budget, estimatedInput: 244_800 }, 0, service)).toBe(66)
  expect(workSummaryPrefix(batches, { ...budget, estimatedInput: 258_401 }, 0, service)).toBe(68)
})

test('真实路由的本地预览和下一次发送使用同一个窗口，切换上限会改变保留历史', async ({ onTestFinished }) => {
  const model = 'gpt-6.1-terra'
  const requests: string[] = []
  const preferences: Record<string, number | 'extended'> = {}
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'scripted',
    plugins: {
      modelProvider: fixtureOpenAI(() => ({ apiKey: 'fixture', contextPreferences: preferences }), {
        async fetch(_url, init) {
          requests.push(await new Request(_url, init).text())
          return responsesResult({
            status: 'completed',
            output: [{ type: 'message', content: [{ type: 'output_text', text: '收到' }] }],
          })
        },
      }),
    },
  })
  onTestFinished(() => runtime.close())
  const sessionId = runtime.createSession()
  for (let i = 0; i < 8; i++) {
    const run = runtime.sessions.begin(sessionId, 'model', 'source-' + i + ' 新闻'.repeat(5100))
    runtime.sessions.append(run, { kind: 'answer', text: '已确认' })
  }
  const preview = () => runtime.analyzeContext({ mode: 'chat', model, sessionId, prompt: '继续' })
  preferences[model] = 16_000
  expect((await preview())?.budget?.retainedTurns).toBeLessThan(8)
  preferences[model] = 'extended'
  const analysis = await preview()
  expect(analysis?.tokens.history).toBeGreaterThan(32_000)
  expect(analysis?.budget).toMatchObject({ inputLimit: 922_000, resolvedWindow: 1_050_000, retainedTurns: 8 })
  expect(requests).toHaveLength(0)
  await runtime.start(sessionId, '继续', model).done
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain('source-0')
  expect(requests[0]).toContain('source-7')
})

test('Messages 小窗口预览为实际发送的 max_tokens 留出空间', async ({ onTestFinished }) => {
  const id = 'claude-sonnet-5-5'
  const model = 'anthropic/' + id
  const sent: number[] = []
  const adapter = anthropicProvider({
    async fetch(_url, init) {
      sent.push(JSON.parse(await new Request(_url, init).text()).max_tokens)
      return claudeResult([{ type: 'text', text: 'OK' }])
    },
  })
  const runtime = await createRuntime({
    directory: tmpdir(),
    database: ':memory:',
    profile: 'scripted',
    plugins: {
      modelProvider: modelProviderPlugin([adapter], () => ({
        apiKey: 'fixture',
        contextPreferences: { [id]: 24_000 },
      })),
    },
  })
  onTestFinished(() => runtime.close())
  const sessionId = runtime.createSession()
  const analysis = await runtime.analyzeContext({ mode: 'chat', model, sessionId, prompt: '你好' })
  expect(analysis?.budget).toMatchObject({ resolvedWindow: 24_000, inputLimit: 18_000 })
  await runtime.start(sessionId, '你好', model).done
  expect(sent).toEqual([6000])
})
