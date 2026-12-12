import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createRuntime, ModelUnavailable } from '@lohu/core'
import { modelReference, parseModelReference } from '@lohu/protocol'
import type { ModelAdapter } from '@lohu/providers'
import { openModelSettings } from '../apps/server/src/model-settings.ts'

test('routes identical model names and keeps credentials scoped across migration and concurrent saves', async (context) => {
  const dir = await mkdtemp(join(tmpdir(), 'lohu-providers-'))
  context.onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'models.json')
  await writeFile(path, JSON.stringify({ apiKey: 'first-key', enabled: true, model: 'shared' }))
  const requests: string[][] = []
  const lists: string[][] = []
  const adapters: ModelAdapter[] = ['openai', 'example'].map((id) => ({
    id,
    name: id,
    models: [{ id: 'shared', label: 'Shared' }],
    async listModels(key) {
      lists.push([id, key])
      return ['shared']
    },
    createModel(key, model) {
      return {
        async decide() {
          requests.push([id, key, model])
          return { kind: 'answer', text: id }
        },
      }
    },
  }))
  const store = await openModelSettings(path, adapters)
  await assert.rejects(store.test({ provider: 'example' }), /API Key/)
  await store.test({ provider: 'example', apiKey: 'test-key' })
  assert.equal(store.public('example').hasApiKey, false)
  await assert.rejects(store.save({ provider: 'unknown', apiKey: 'unused' }))
  await Promise.all([store.save({}), store.save({ provider: 'example', apiKey: 'other-key' })])
  const saved = await openModelSettings(path, adapters)
  assert.equal(saved.active('openai')?.defaultModel, 'shared')
  assert.deepEqual(await saved.catalog('example'), { configured: true, models: ['shared'] })
  assert.deepEqual(lists, [
    ['example', 'test-key'],
    ['example', 'other-key'],
  ])
  assert.doesNotMatch(JSON.stringify(saved.providers()), /first-key|other-key|test-key/)
  const runtime = await createRuntime({
    directory: dir,
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: saved.modelProvider },
  })
  context.onTestFinished(() => runtime.close())
  const session = runtime.sessions.create()
  for (const name of [undefined, 'openai/shared', 'example/shared'])
    await runtime.start(session, 'Answer', name).done
  assert.throws(() => runtime.start(session, 'No fallback', 'unknown/shared'), ModelUnavailable)
  const taskId = crypto.randomUUID()
  await runtime.createWork({ taskId, prompt: 'Answer', model: 'example/shared' }).done
  assert.equal(
    runtime.sessions.get(taskId)?.runs[0].events.find((e) => e.kind === 'work-start')?.model,
    'example/shared',
  )
  assert.deepEqual(requests, [
    ['openai', 'first-key', 'shared'],
    ['openai', 'first-key', 'shared'],
    ['example', 'other-key', 'shared'],
    ['example', 'other-key', 'shared'],
  ])
})

test('preserves native model identifiers in durable provider references', () => {
  for (const [provider, model] of [
    ['openai', 'ft:gpt-4.1:org::id'],
    ['openai', 'org/model'],
    ['example', 'org/model:v2'],
  ]) {
    assert.deepEqual(parseModelReference(modelReference(provider, model)), { provider, model })
  }
  for (const invalid of ['/model', 'example/', 'example/org//model', 'unknown provider/model'])
    assert.equal(parseModelReference(invalid), undefined)
})

test('removing a provider clears only its local settings and invalidates future selections', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-disconnect-'))
  context.onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'models.json')
  const store = await openModelSettings(path)
  await store.save({ provider: 'openai', apiKey: 'keep-this-key' })
  await store.save({
    provider: 'custom',
    name: 'My gateway',
    baseURL: 'https://example.test/v1',
    apiKey: 'remove-this-key',
    modelIds: ['team/one'],
  })
  const gateway = store.providers().find((item) => item.name === 'My gateway')!
  const revision = store.revision()
  for (const id of [undefined, null, '', 'unknown', 'anthropic']) await assert.rejects(store.remove(id))
  assert.equal(store.revision(), revision)
  const runtime = await createRuntime({
    directory,
    database: ':memory:',
    profile: 'scripted',
    plugins: { modelProvider: store.modelProvider },
  })
  context.onTestFinished(() => runtime.close())
  const session = runtime.createSession()
  await store.remove(gateway.id)
  assert.notEqual(store.revision(), revision)
  assert.equal(store.active(gateway.id), undefined)
  assert.equal(
    store.providers().some((item) => item.id === gateway.id),
    false,
  )
  assert.throws(() => runtime.start(session, 'test', gateway.id + '/team/one'), ModelUnavailable)
  assert.equal(runtime.sessions.get(session)!.runs.length, 0)
  assert.doesNotMatch(await readFile(path, 'utf8'), /remove-this-key|example\.test/)
  const restored = await openModelSettings(path)
  assert.equal(
    restored.providers().some((item) => item.id === gateway.id),
    false,
  )
  assert.equal(restored.active('openai')?.apiKey, 'keep-this-key')
  await restored.remove('openai')
  const disconnected = await openModelSettings(path)
  assert.equal(disconnected.providers().find((item) => item.id === 'openai')?.hasApiKey, false)
  assert.doesNotMatch(await readFile(path, 'utf8'), /keep-this-key/)
})

test('provider order survives restart and catalog churn without reintroducing removed models', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-model-order-'))
  context.onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'models.json')
  await writeFile(path, JSON.stringify({ apiKey: 'existing', enabled: true, model: 'second' }))
  let ids = ['org/one', 'org/two', 'org/three']
  const adapters: ModelAdapter[] = ['openai', 'gateway'].map((id) => ({
    id,
    name: id,
    remoteCatalog: id === 'gateway',
    models: id === 'gateway' ? [] : ['first', 'second'].map((id) => ({ id, label: id })),
    listModels: async () => ids,
    createModel: () => {
      throw new Error('Ordering must not run a model')
    },
  }))
  const store = await openModelSettings(path, adapters)
  await store.save({ provider: 'gateway', apiKey: 'fixture' })
  await Promise.all([
    store.save({ provider: 'openai', modelOrder: ['second', 'first'] }),
    store.save({ provider: 'gateway', modelOrder: ['org/three', 'org/one', 'org/two'] }),
  ])
  for (const modelOrder of [['missing'], ['first', 'first'], ['invalid id']])
    await assert.rejects(store.save({ provider: 'openai', modelOrder }))
  const reopened = await openModelSettings(path, adapters)
  assert.equal(reopened.active('openai')?.defaultModel, 'second')
  assert.deepEqual(
    reopened.providers()[0].models.map(({ id }) => id),
    ['second', 'first'],
  )
  assert.deepEqual((await reopened.catalog('gateway')).models, ['org/three', 'org/one', 'org/two'])
  ids = ['new-b', 'org/two', 'new-a', 'org/three']
  assert.deepEqual((await reopened.catalog('gateway')).models, ['org/three', 'org/two', 'new-b', 'new-a'])
  assert.deepEqual(
    adapters[0].models.map(({ id }) => id),
    ['first', 'second'],
  )
  await reopened.save({ provider: 'gateway', apiKey: 'different' })
  assert.deepEqual((await reopened.catalog('gateway')).models, ['org/three', 'org/two', 'new-b', 'new-a'])
})

test('Chat records its selection without usage and keeps the original model across edits, forks and restarts', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'lohu-turn-model-'))
  const settings = await openModelSettings(join(directory, 'models.json'), [
    {
      id: 'example',
      name: 'Example',
      models: [],
      listModels: async () => [],
      createModel: (_key, model) => ({ decide: async () => ({ kind: 'answer', text: model }) }),
    },
  ])
  await settings.save({ provider: 'example', apiKey: 'fixture' })
  const open = () =>
    createRuntime({
      directory,
      database: join(directory, 'history.sqlite'),
      profile: 'scripted',
      plugins: { modelProvider: settings.modelProvider },
    })
  let runtime = await open()
  context.onTestFinished(async () => {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })
  const source = runtime.createSession()
  const run = runtime.start(source, 'first', 'example/org/first')
  await run.done
  const first = runtime.sessions.get(source)!
  assert.equal(first.runs[0].model, 'example/org/first')
  assert.equal(
    first.runs[0].events.some((e) => e.kind === 'usage'),
    false,
  )
  const child = crypto.randomUUID()
  runtime.sessions.forkChat!({ kind: 'branch', sessionId: source, runId: run.id }, child)
  const edit = runtime.editChat(source, run.id, {
    editId: crypto.randomUUID(),
    cursor: first.cursor,
    prompt: 'replace',
    model: 'example/org/second',
  })
  await edit.done
  await runtime.close()
  runtime = await open()
  assert.equal(runtime.sessions.get(child)!.runs[0].model, 'example/org/first')
  assert.equal(runtime.sessions.getRun!(source, run.id)?.model, 'example/org/first')
  assert.equal(runtime.sessions.chatHistoryThrough!(source, edit.id)[0].model, 'example/org/second')
  assert.equal(runtime.sessions.get(source)!.runs[0].model, 'example/org/second')
  assert.deepEqual(
    runtime.sessions
      .changes(source, 0)
      .flatMap(({ event }) => (event.kind === 'started' ? [event.model] : [])),
    ['example/org/first', 'example/org/second'],
  )
})
