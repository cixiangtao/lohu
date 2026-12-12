import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { customProvider, modelAdapters, modelProviderPlugin, type ModelCredential } from '@lohu/providers'
import {
  isProviderModelId,
  legacyModelProvider,
  LocalizedError,
  newCompatibleProvider,
  newCustomProvider,
  type CustomModelConnection,
  type ModelCatalog,
  type ModelProviderInfo,
  type ModelSettings,
} from '@lohu/protocol'
import { readCustomConnection, customConnectionId } from './custom-model-connection.ts'

export class ModelSettingsError extends LocalizedError {}

interface SavedCredential extends ModelCredential {
  connection?: CustomModelConnection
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
    if (entry.connection !== undefined) {
      if (!record(entry.connection)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
      const connection = readCustomConnection(entry.connection)
      if (provider !== customConnectionId(connection))
        throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
      if (connection.auth === 'none' || apiKey)
        credentials.set(provider, { apiKey: connection.auth === 'none' ? '' : apiKey, connection })
    } else if (apiKey) {
      // The earliest settings used enabled + model for the OpenAI default.
      const model = entry.defaultModel ?? (entry.enabled === true ? entry.model : undefined)
      credentials.set(provider, isProviderModelId(model) ? { apiKey, defaultModel: model } : { apiKey })
    }
  }
  return credentials
}

/** Stores credentials per provider. Bare settings from existing installations belong to OpenAI. */
export async function openModelSettings(path: string, adapters = modelAdapters) {
  let current = new Map<string, SavedCredential>()
  try {
    current = restore(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('无法读取本机模型设置。')
  }
  const registered = [...adapters]
  for (const [id, { connection }] of current) {
    if (connection) registered.push(customProvider({ id, ...connection }))
  }

  function adapterFor(provider: unknown = legacyModelProvider) {
    const adapter = registered.find(({ id }) => id === provider)
    if (!adapter) throw new ModelSettingsError({ code: 'INVALID_MODEL_PROVIDER' })
    return adapter
  }

  function draftFor(input: unknown) {
    if (!record(input)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    const creating = input.provider === newCustomProvider || input.provider === newCompatibleProvider
    const saved = typeof input.provider === 'string' ? current.get(input.provider) : undefined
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
    const apiKey = readKey(input) || current.get(adapter.id)?.apiKey
    if (!apiKey) throw new ModelSettingsError({ code: 'API_KEY_REQUIRED' })
    return { adapter, apiKey }
  }

  const active = (provider: string) =>
    registered.some(({ id }) => id === provider) ? current.get(provider) : undefined
  let pending = Promise.resolve()
  return {
    modelProvider: modelProviderPlugin(registered, active),
    active,
    public(provider?: unknown): ModelSettings {
      const id = provider === undefined ? legacyModelProvider : adapterFor(provider).id
      return { provider: id, hasApiKey: Boolean(active(id)?.apiKey) }
    },
    providers(): ModelProviderInfo[] {
      return registered.map(({ id, name, keyUrl, models, remoteCatalog, baseURL, custom }) => ({
        id,
        name,
        keyUrl,
        models,
        remoteCatalog,
        baseURL,
        custom,
        hasApiKey: Boolean(current.get(id)?.apiKey),
      }))
    },
    async catalog(provider?: unknown): Promise<ModelCatalog> {
      const adapter = adapterFor(provider)
      const credential = current.get(adapter.id)
      return credential
        ? { configured: true, models: await adapter.listModels(credential.apiKey) }
        : { configured: false, models: [] }
    },
    save(input: unknown) {
      const write = pending.then(async () => {
        const { adapter, apiKey, connection } = draftFor(input)
        const next = new Map(current)
        const previous = current.get(adapter.id)
        if (connection || previous?.apiKey !== apiKey)
          next.set(adapter.id, { apiKey, connection: connection ?? previous?.connection })
        const temp = path + '.' + crypto.randomUUID()
        try {
          await writeFile(temp, JSON.stringify({ providers: Object.fromEntries(next) }), {
            mode: 0o600,
            flag: 'wx',
          })
          await rename(temp, path)
          current = next
          if (connection) {
            const index = registered.findIndex(({ id }) => id === adapter.id)
            if (index === -1) registered.push(adapter)
            else registered[index] = adapter
          }
        } catch (error) {
          await rm(temp, { force: true }).catch(() => {})
          throw error
        }
      })
      pending = write.catch(() => {})
      return write
    },
    async test(input: unknown) {
      const { adapter, apiKey } = draftFor(input)
      if (adapter.testModel) await adapter.testModel(apiKey)
      else await adapter.listModels(apiKey)
    },
  }
}

export type ModelSettingsStore = Awaited<ReturnType<typeof openModelSettings>>
