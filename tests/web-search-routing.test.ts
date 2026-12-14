import { EventEmitter, once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime, estimateContextByBytes, type ToolScope } from '@lohu/core'
import type { ModelAdapter } from '@lohu/providers'
import { expect, test, type TestContext } from 'vitest'
import { openModelSettings } from '../apps/server/src/model-settings.ts'
import { webTools } from '../apps/server/src/web-tools.ts'

async function setup({ onTestFinished }: TestContext, beforeCall?: Promise<unknown>) {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-search-'))
  onTestFinished(() => rm(directory, { force: true, recursive: true }))
  const path = join(directory, 'settings.json')
  const searches: string[][] = []
  const adapters: ModelAdapter[] = ['openai', 'anthropic', 'gateway'].map((id) => ({
    id,
    name: id,
    models: [],
    listModels: async () => [],
    createModel: () => ({
      analyzeContext: estimateContextByBytes,
      async decide(messages, tools) {
        const last = messages.at(-1)
        if (last?.role === 'tool') return { kind: 'answer', text: last.text }
        if (!tools.some(({ name }) => name === 'web_search')) return { kind: 'answer', text: 'offline' }
        await beforeCall
        return {
          kind: 'tools',
          text: '',
          calls: [{ id: 'call', name: 'web_search', args: '{"query":"news"}' }],
        }
      },
    }),
    searchWeb:
      id === 'gateway'
        ? undefined
        : async (key, model, query) => {
            searches.push([id, key, model, query])
            if (model === 'denied') throw new Error('Rejected ' + key)
            return { summary: 'News', sources: [{ url: 'https://example.com', title: 'Example' }] }
          },
  }))
  const settings = await openModelSettings(path, adapters)
  for (const { id } of adapters) await settings.save({ provider: id, apiKey: id + '-key' })
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'scripted',
    plugins: {
      modelProvider: settings.modelProvider,
      toolProvider: {
        provide: ['toolProvider'],
        apply(ctx) {
          ctx.provide('toolProvider', { forScope: (scope: ToolScope) => [webTools(scope.webSearch)] })
        },
      },
    },
  })
  onTestFinished(() => runtime.close())
  return { settings, searches, runtime, reopen: () => openModelSettings(path, adapters) }
}

test('Chat and Work use the selected provider, model and credential with no implicit cross-provider search', async (context) => {
  const { settings, runtime, searches } = await setup(context)
  const chat = runtime.createSession()
  await runtime.start(chat, 'Search', 'openai/selected').done
  await runtime.createWork({ taskId: crypto.randomUUID(), prompt: 'Search', model: 'anthropic/org/selected' })
    .done
  const scope = { mode: 'chat' as const, model: 'gateway/selected' }
  const tools = await runtime.availableTools(scope)
  expect(tools.map(({ name }) => name)).not.toContain('web_search')
  expect(tools.map(({ name }) => name)).toContain('web_fetch')
  const before = await runtime.analyzeContext({ ...scope, prompt: 'Search' })
  await runtime.start(chat, 'Search', scope.model).done
  expect(searches).toEqual([
    ['openai', 'openai-key', 'selected', 'news'],
    ['anthropic', 'anthropic-key', 'org/selected', 'news'],
  ])
  await settings.save({ webSearch: { mode: 'fallback', model: 'anthropic/backup' } })
  expect(
    (await runtime.availableTools(scope)).find(({ name }) => name === 'web_search')?.description,
  ).toContain('anthropic (backup)')
  const after = await runtime.analyzeContext({ ...scope, prompt: 'Search' })
  expect(after!.tokens.toolDefinitions).toBeGreaterThan(before!.tokens.toolDefinitions)
  expect(searches).toHaveLength(2)
  await runtime.start(chat, 'Search', scope.model).done
  await runtime.start(chat, 'Search', 'denied').done
  expect(searches.slice(2)).toEqual([
    ['anthropic', 'anthropic-key', 'backup', 'news'],
    ['openai', 'openai-key', 'denied', 'news'],
  ])
  const last = runtime.sessions.get(chat)!.runs.at(-1)!
  expect(last.events.find((event) => event.kind === 'result')).toMatchObject({ failed: true })
  expect(JSON.stringify(last)).not.toContain('openai-key')
})

test('a running search keeps the initial fixed destination and key when settings change', async (context) => {
  const gate = new EventEmitter()
  const { settings, runtime, searches, reopen } = await setup(context, once(gate, 'ready'))
  const webSearch = { mode: 'fixed', model: 'anthropic/other' }
  await settings.save({ webSearch })
  const restored = await reopen()
  expect(restored.public().webSearch).toEqual(webSearch)
  expect(
    restored
      .providers()
      .filter((provider) => provider.supportsWebSearch)
      .map(({ id }) => id),
  ).toEqual(['openai', 'anthropic'])
  const chat = runtime.createSession()
  const run = runtime.start(chat, 'Search', 'native')
  try {
    await Promise.all([
      settings.save({ provider: 'anthropic', apiKey: 'rotated' }),
      settings.save({ webSearch: null }),
    ])
    expect(searches).toHaveLength(0)
  } finally {
    gate.emit('ready')
  }
  await run.done
  await runtime.start(chat, 'Search', 'native').done
  expect(searches).toEqual([
    ['anthropic', 'anthropic-key', 'other', 'news'],
    ['openai', 'openai-key', 'native', 'news'],
  ])
  expect((await reopen()).public().webSearch).toBeUndefined()
})

test('search settings reject unavailable targets and reset only on disconnecting the selected account', async (context) => {
  const { settings, reopen } = await setup(context)
  const webSearch = { mode: 'fixed', model: 'custom-model' }
  await settings.save({ webSearch })
  await settings.remove('anthropic')
  const revision = settings.revision()
  for (const invalid of [
    { mode: 'wrong', model: 'valid' },
    { mode: 'fixed', model: 'anthropic/missing' },
    { mode: 'fixed', model: 'invalid model' },
    { mode: 'fallback', model: 'gateway/unsupported' },
  ])
    await expect(settings.save({ webSearch: invalid })).rejects.toThrow()
  await expect(settings.save({ webSearch: null, apiKey: 'unexpected' })).rejects.toThrow()
  expect(settings.revision()).toBe(revision)
  expect((await reopen()).public().webSearch).toEqual(webSearch)
  await settings.remove('openai')
  expect((await reopen()).public().webSearch).toBeUndefined()
})
