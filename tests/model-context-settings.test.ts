import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type TestContext } from 'vitest'
import { createRuntime, estimateContextByBytes } from '@lohu/core'
import { resolveContextWindow } from '@lohu/protocol'
import { anthropicProvider, openRouterProvider, type ModelAdapter } from '@lohu/providers'
import { ModelSettingsError, openModelSettings } from '../apps/server/src/model-settings.ts'

async function settingsPath({ onTestFinished }: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-windows-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  return join(directory, 'settings.json')
}

const preference = (model: string, window: unknown) => ({ contextPreference: { model, window } })

test('context preferences are scoped to the selected connection, restored and validated', async (context) => {
  const path = await settingsPath(context)
  const store = await openModelSettings(path)
  await store.save({ apiKey: 'fixture' })
  await store.save({
    provider: 'custom',
    baseURL: 'https://example.test/v1',
    auth: 'none',
    modelIds: ['gpt-6.1-terra', '__proto__'],
  })
  const custom = store.providers().find(({ custom }) => custom)!.id
  await Promise.all([
    store.save(preference('openai/gpt-6.1-terra', 'extended')),
    store.save(preference(custom + '/gpt-6.1-terra', 64_000)),
    store.save(preference(custom + '/__proto__', 12_000)),
  ])
  const revision = store.revision()
  for (const invalid of [
    ...[0, 1023, 12_345.5, 10_000_001, '128000', 'extended', {}, undefined].map((value) =>
      preference('unknown', value),
    ),
    preference('gpt-6.1-terra', 1_050_001),
    preference(custom + '/gpt-6.1-terra', 'extended'),
    preference('not-configured/model', 8192),
    preference('bad id', 8192),
    { ...preference('gpt-6.1-terra', null), apiKey: 'replacement' },
    { contextLimits: { model: 10_000 } },
  ])
    await assert.rejects(store.save(invalid), ModelSettingsError)
  assert.equal(store.revision(), revision)
  const restored = await openModelSettings(path)
  assert.deepEqual(restored.active('openai')?.contextPreferences, { 'gpt-6.1-terra': 'extended' })
  assert.deepEqual(restored.active(custom)?.contextPreferences, {
    'gpt-6.1-terra': 64_000,
    ['__proto__']: 12_000,
  })
  await restored.save(preference('gpt-6.1-terra', null))
  assert.equal(restored.active('openai')?.contextPreferences, undefined)
  await restored.remove(custom)
  assert.doesNotMatch(await readFile(path, 'utf8'), /contextPreferences/)
})

test('catalog windows are filtered, persisted, refreshed and applied without a new preview request upstream', async (context) => {
  const path = await settingsPath(context)
  const id = 'vendor/nested/model:free'
  let data: unknown[] = [
    { id, context_length: 400_000, description: 'private-note' },
    { id, context_length: 500_000 },
    { id: 'constructor', context_window: 65_536 },
    { id: 'invalid', context_length: '999999', max_input_tokens: -1 },
    { id: 'overflow', context_length: 10_000_001 },
    { id: 'non-tool', context_length: 100_000, supported_parameters: [] },
  ]
  let requests = 0
  const router = openRouterProvider({
    async fetch() {
      requests++
      return Response.json({ data })
    },
  })
  const store = await openModelSettings(path, [router])
  await store.save({ provider: router.id, apiKey: 'fixture' })
  const initial = store.revision()
  const catalog = await store.catalog(router.id)
  assert.notEqual(catalog.modelSettingsRevision, initial)
  assert.equal(catalog.modelSettingsRevision, store.revision())
  assert.deepEqual(store.active(router.id)?.contextLimits, {
    [id]: { window: 400_000 },
    constructor: { window: 65_536 },
  })
  assert.doesNotMatch(JSON.stringify([store.providers(), store.public(), catalog]), /fixture|private-note/)
  assert.doesNotMatch(await readFile(path, 'utf8'), /private-note|non-tool|invalid/)
  await store.catalog(router.id)
  assert.equal(store.revision(), catalog.modelSettingsRevision)
  const model = router.id + '/' + id
  await assert.rejects(store.save(preference(model, 400_001)), ModelSettingsError)
  await store.save(preference(model, 350_000))
  const restored = await openModelSettings(path, [router])
  const runtime = await createRuntime({
    directory: dirname(path),
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: restored.modelProvider },
  })
  context.onTestFinished(() => runtime.close())
  const preview = async () =>
    (await runtime.analyzeContext({ mode: 'chat', model, prompt: 'hi' }))!.windowPolicy!
  assert.equal(resolveContextWindow(await preview()), 350_000)
  assert.equal(requests, 2)
  data = [{ id, context_length: 32_768 }]
  await restored.catalog(router.id)
  assert.equal(resolveContextWindow(await preview()), 32_768)
  data = [{ id }]
  assert.ok((await restored.catalog(router.id)).modelSettingsRevision)
  assert.equal(restored.active(router.id)?.contextLimits, undefined)
  assert.equal((await preview()).source, 'fallback')
  await restored.save({ provider: router.id, apiKey: 'different-fixture' })
  assert.equal(resolveContextWindow(await preview()), null)
})

test('concurrent catalog reads share a request and cannot revive a disconnected provider', async (context) => {
  const path = await settingsPath(context)
  let respond!: (response: Response) => void
  const response = new Promise<Response>((resolve) => {
    respond = resolve
  })
  let requests = 0
  const router = openRouterProvider({
    async fetch() {
      requests++
      return response
    },
  })
  const store = await openModelSettings(path, [router])
  await store.save({ provider: router.id, apiKey: 'fixture' })
  const first = store.catalog(router.id)
  const second = store.catalog(router.id)
  await store.remove(router.id)
  respond(Response.json({ data: [{ id: 'test', context_length: 128_000 }] }))
  await Promise.all([assert.rejects(first, ModelSettingsError), assert.rejects(second, ModelSettingsError)])
  assert.equal(requests, 1)
  assert.equal(store.active(router.id), undefined)
  assert.doesNotMatch(await readFile(path, 'utf8'), /fixture|contextLimits/)
})

test('embedded adapters honor catalog and manual sizes without a tokenizer and can save their advertised extensions', async (context) => {
  const path = await settingsPath(context)
  let calls = 0
  const adapter: ModelAdapter = {
    id: 'embedded',
    name: 'Embedded',
    models: [],
    async listModels(_, report) {
      report?.('small', { window: 8192 })
      return ['small', 'manual', 'reported']
    },
    createModel(_, model) {
      return {
        analyzeContext:
          model === 'reported'
            ? (input) => ({ ...estimateContextByBytes(input), contextWindow: 400_000 })
            : undefined,
        async decide() {
          calls++
          return { kind: 'answer', text: 'done' }
        },
      }
    },
  }
  const store = await openModelSettings(path, [adapter])
  await store.save({ provider: adapter.id, apiKey: 'fixture' })
  await store.catalog(adapter.id)
  const runtime = await createRuntime({
    directory: dirname(path),
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: store.modelProvider },
  })
  context.onTestFinished(() => runtime.close())
  const preview = (model: string) => runtime.analyzeContext({ mode: 'chat', prompt: '你好', model })
  const fallback = {
    windowPolicy: { source: 'fallback', standard: null },
    budget: { inputLimit: 96_000 },
  }
  expect(await preview('embedded/manual')).toMatchObject(fallback)
  await store.save(preference('embedded/manual', 8192))
  for (const model of ['embedded/small', 'embedded/manual']) {
    expect((await preview(model))?.budget).toMatchObject({ resolvedWindow: 8192, inputLimit: 6553 })
    const session = runtime.createSession()
    await runtime.start(session, 'p'.repeat(7000), model).done
    expect(runtime.sessions.get(session)?.runs[0].events.at(-1)?.notice?.code).toBe('MODEL_CONTEXT_BUDGET')
  }
  expect(calls).toBe(0)
  await store.save(preference('embedded/manual', null))
  expect(await preview('embedded/manual')).toMatchObject(fallback)
  expect((await preview('embedded/reported'))?.windowPolicy?.extended).toBe(400_000)
  await store.save(preference('embedded/reported', 'extended'))
  expect((await preview('embedded/reported'))?.budget?.inputLimit).toBe(380_000)
  await assert.rejects(store.save(preference('embedded/reported', 400_001)), ModelSettingsError)
})

test('input-only catalog limits constrain both fallback and configured windows without inflating capacity', async (context) => {
  const path = await settingsPath(context)
  const adapters = [
    openRouterProvider({
      async fetch() {
        return Response.json({
          data: [
            { id: 'limited', context_length: 128_000, max_input_tokens: 8192 },
            { id: 'input-only', max_input_tokens: 8192 },
          ],
        })
      },
    }),
    anthropicProvider({
      async fetch() {
        return Response.json({ data: [{ id: 'input-only', max_input_tokens: 8192 }], has_more: false })
      },
    }),
  ]
  const store = await openModelSettings(path, adapters)
  for (const { id } of adapters) {
    await store.save({ provider: id, apiKey: 'fixture' })
    if (id === 'anthropic') {
      const revision = store.revision()
      await store.test({ provider: id, apiKey: 'unsaved-key' })
      expect(store.revision()).toBe(revision)
      await store.test({ provider: id })
      expect(store.revision()).not.toBe(revision)
    } else await store.catalog(id)
  }
  const restored = await openModelSettings(path, adapters)
  const runtime = await createRuntime({
    directory: dirname(path),
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: restored.modelProvider },
  })
  context.onTestFinished(() => runtime.close())
  for (const model of ['openrouter/limited', 'openrouter/input-only', 'anthropic/input-only']) {
    const preview = () => runtime.analyzeContext({ mode: 'chat', model, prompt: 'hi' })
    expect((await preview())?.contextWindow).toBe(model.endsWith('only') ? null : 128_000)
    expect((await preview())?.budget?.inputLimit).toBe(8192)
    await restored.save(preference(model, 64_000))
    expect((await preview())?.budget?.inputLimit).toBe(8192)
  }
})
