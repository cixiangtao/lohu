import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { customProvider, modelAdapters, modelProviderPlugin, type ModelCredential } from '@lohu/providers'
import {
  isProviderModelId,
  legacyModelProvider,
  LocalizedError,
  newCompatibleProvider,
  newCustomProvider,
  orderModels,
  parseModelReference,
  type CustomModelConnection,
  type ModelCatalog,
  type ModelProviderInfo,
  type ModelSettings,
  type WebSearchSettings,
} from '@lohu/protocol'
import { readCustomConnection, customConnectionId } from './custom-model-connection.ts'

export class ModelSettingsError extends LocalizedError {}

interface SavedCredential extends ModelCredential {
  connection?: CustomModelConnection
  modelOrder?: string[]
}

interface SavedSettings {
  providers: Map<string, SavedCredential>
  webSearch?: WebSearchSettings
}

function readWebSearch(input: unknown): WebSearchSettings {
  if (
    !record(input) ||
    (input.mode !== 'fixed' && input.mode !== 'fallback') ||
    typeof input.model !== 'string' ||
    !parseModelReference(input.model)
  )
    throw new ModelSettingsError({ code: 'INVALID_WEB_SEARCH_MODEL' })
  return { mode: input.mode, model: input.model }
}

function readOrder(value: unknown) {
  if (value === undefined) return
  if (
    !Array.isArray(value) ||
    value.length > 4096 ||
    !value.every(isProviderModelId) ||
    new Set(value).size !== value.length
  )
    throw new ModelSettingsError({ code: 'INVALID_MODEL_ORDER' })
  return value
}

function record(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
}

function readKey(input: Record<string, unknown>): string {
  if (!('apiKey' in input)) return ''
  if (typeof input.apiKey !== 'string') throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
  const key = input.apiKey.trim()
  if (key && !/^[!-~]{1,4096}$/.test(key)) throw new ModelSettingsError({ code: 'INVALID_API_KEY' })
  return key
}

function restore(input: unknown) {
  if (!record(input)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
  const saved = 'providers' in input ? input.providers : { [legacyModelProvider]: input }
  if (!record(saved)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
  const credentials = new Map<string, SavedCredential>()
  for (const [provider, entry] of Object.entries(saved)) {
    if (!record(entry)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    const apiKey = readKey(entry)
    const modelOrder = readOrder(entry.modelOrder)
    if (entry.connection !== undefined) {
      if (!record(entry.connection)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
      const connection = readCustomConnection(entry.connection)
      if (provider !== customConnectionId(connection))
        throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
      if (connection.auth === 'none' || apiKey)
        credentials.set(provider, {
          apiKey: connection.auth === 'none' ? '' : apiKey,
          connection,
          modelOrder,
        })
    } else if (apiKey) {
      // The earliest settings used enabled + model for the OpenAI default.
      const model = entry.defaultModel ?? (entry.enabled === true ? entry.model : undefined)
      credentials.set(provider, {
        apiKey,
        modelOrder,
        ...(isProviderModelId(model) && { defaultModel: model }),
      })
    }
  }
  return {
    providers: credentials,
    webSearch: input.webSearch === undefined ? undefined : readWebSearch(input.webSearch),
  }
}

/** Stores credentials per provider. Bare settings from existing installations belong to OpenAI. */
export async function openModelSettings(path: string, adapters = modelAdapters) {
  let current: SavedSettings = { providers: new Map() }
  try {
    current = restore(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('无法读取本机模型设置。')
  }
  function registryFor(entries: Map<string, SavedCredential>) {
    const result = [...adapters]
    for (const [id, { connection }] of entries) {
      if (connection) result.push(customProvider({ id, ...connection }))
    }
    return result
  }
  const registered = registryFor(current.providers)

  function adapterFor(provider: unknown = legacyModelProvider) {
    const adapter = registered.find(({ id }) => id === provider)
    if (!adapter) throw new ModelSettingsError({ code: 'INVALID_MODEL_PROVIDER' })
    return adapter
  }

  function draftFor(input: unknown) {
    if (!record(input)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    const creating = input.provider === newCustomProvider || input.provider === newCompatibleProvider
    const saved = typeof input.provider === 'string' ? current.providers.get(input.provider) : undefined
    if (creating || saved?.connection) {
      const connection = readCustomConnection({ ...saved?.connection, ...input })
      const id = customConnectionId(connection)
      if (!creating && id !== input.provider) throw new ModelSettingsError({ code: 'MODEL_ENDPOINT_CHANGED' })
      const apiKey = connection.auth === 'none' ? '' : readKey(input) || saved?.apiKey
      if (apiKey === undefined || (!apiKey && connection.auth !== 'none'))
        throw new ModelSettingsError({ code: 'API_KEY_REQUIRED' })
      return { adapter: customProvider({ id, ...connection }), apiKey, connection }
    }
    if (
      [
        'baseURL',
        'name',
        'protocol',
        'requestPath',
        'auth',
        'keyHeader',
        'stream',
        'modelIds',
        'imageModelIds',
      ].some((field) => field in input)
    )
      throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    const adapter = adapterFor(input.provider)
    const apiKey = readKey(input) || current.providers.get(adapter.id)?.apiKey
    if (!apiKey) throw new ModelSettingsError({ code: 'API_KEY_REQUIRED' })
    return { adapter, apiKey }
  }

  const active = (provider: string) =>
    registered.some(({ id }) => id === provider) ? current.providers.get(provider) : undefined
  let pending = Promise.resolve()
  let revision = crypto.randomUUID()
  function write(change: (next: SavedSettings) => void) {
    const saved = pending.then(async () => {
      const next = { ...current, providers: new Map(current.providers) }
      change(next)
      const registry = registryFor(next.providers)
      const temp = path + '.' + crypto.randomUUID()
      try {
        await writeFile(temp, JSON.stringify({ ...next, providers: Object.fromEntries(next.providers) }), {
          mode: 0o600,
          flag: 'wx',
        })
        await rename(temp, path)
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {})
        throw error
      }
      // The router retains this array. Running turns already hold their own adapter and credential.
      registered.splice(0, registered.length, ...registry)
      current = next
      revision = crypto.randomUUID()
    })
    pending = saved.catch(() => {})
    return saved
  }
  return {
    modelProvider: modelProviderPlugin(registered, active, () => current.webSearch),
    active,
    revision: () => revision,
    public(provider?: unknown): ModelSettings {
      const id = provider === undefined ? legacyModelProvider : adapterFor(provider).id
      return {
        provider: id,
        hasApiKey: Boolean(active(id)?.apiKey),
        ...(provider === undefined && current.webSearch && { webSearch: current.webSearch }),
      }
    },
    providers(): ModelProviderInfo[] {
      return registered.map(({ id, name, keyUrl, models, remoteCatalog, baseURL, custom, searchWeb }) => ({
        id,
        name,
        keyUrl,
        models: orderModels(models, current.providers.get(id)?.modelOrder, (item) => item.id),
        ...(searchWeb && { supportsWebSearch: true }),
        remoteCatalog,
        baseURL,
        custom,
        hasApiKey: Boolean(current.providers.get(id)?.apiKey),
      }))
    },
    async catalog(provider?: unknown): Promise<ModelCatalog> {
      const adapter = adapterFor(provider)
      const credential = current.providers.get(adapter.id)
      return credential
        ? {
            configured: true,
            models: orderModels(
              await adapter.listModels(credential.apiKey),
              credential.modelOrder,
              (id) => id,
            ),
          }
        : { configured: false, models: [] }
    },
    save(input: unknown) {
      return write((next) => {
        if (record(input) && 'webSearch' in input) {
          if (Object.keys(input).length !== 1)
            throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
          const preference = input.webSearch === null ? undefined : readWebSearch(input.webSearch)
          if (preference) {
            const ref = parseModelReference(preference.model)!
            if (!active(ref.provider) || !adapterFor(ref.provider).searchWeb)
              throw new ModelSettingsError({ code: 'INVALID_WEB_SEARCH_MODEL' })
          }
          next.webSearch = preference
          return
        }
        const { adapter, apiKey, connection } = draftFor(input)
        const previous = current.providers.get(adapter.id)
        const order = readOrder(record(input) ? input.modelOrder : undefined)
        if (
          order &&
          !adapter.remoteCatalog &&
          order.some((id) => !adapter.models.some((model) => model.id === id))
        )
          throw new ModelSettingsError({ code: 'INVALID_MODEL_ORDER' })
        // Hand-entered lists already carry the desired order, including the first model used in a connection test.
        const modelOrder = connection?.modelIds.length ? undefined : (order ?? previous?.modelOrder)
        next.providers.set(adapter.id, {
          ...(previous?.apiKey === apiKey && previous),
          apiKey,
          connection: connection ?? previous?.connection,
          modelOrder,
        })
      })
    },
    remove(provider: unknown) {
      return write((next) => {
        if (typeof provider !== 'string' || !active(provider) || !next.providers.delete(provider))
          throw new ModelSettingsError({ code: 'INVALID_MODEL_PROVIDER' })
        if (parseModelReference(next.webSearch?.model)?.provider === provider) next.webSearch = undefined
      })
    },
    async test(input: unknown) {
      const { adapter, apiKey } = draftFor(input)
      if (adapter.testModel) await adapter.testModel(apiKey)
      else await adapter.listModels(apiKey)
    },
  }
}

export type ModelSettingsStore = Awaited<ReturnType<typeof openModelSettings>>
