import { createHash } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { compatibleProvider, modelAdapters, modelProviderPlugin, type ModelCredential } from '@lohu/providers'
import {
  isProviderModelId,
  legacyModelProvider,
  LocalizedError,
  newCompatibleProvider,
  type ModelCatalog,
  type ModelProviderInfo,
  type ModelSettings,
} from '@lohu/protocol'

export class ModelSettingsError extends LocalizedError {}

interface CompatibleConnection {
  name: string
  baseURL: string
}

interface SavedCredential extends ModelCredential {
  connection?: CompatibleConnection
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

function readConnection(input: Record<string, unknown>): CompatibleConnection {
  const address = typeof input.baseURL === 'string' ? input.baseURL.trim() : ''
  const url = URL.parse(address)
  if (
    !url ||
    !/^https?:\/\//i.test(address) ||
    address.length > 2048 ||
    url.href.length > 2048 ||
    /[\s\\?#]/u.test(address) ||
    url.username ||
    url.password
  )
    throw new ModelSettingsError({ code: 'INVALID_MODEL_BASE_URL' })
  if (
    input.name !== undefined &&
    (typeof input.name !== 'string' ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input.name) ||
      input.name.trim().length > 80)
  )
    throw new ModelSettingsError({ code: 'INVALID_PROVIDER_NAME' })
  return { name: input.name?.trim() || url.host.slice(0, 80), baseURL: url.href.replace(/\/+$/, '') }
}

// Include the path: one host can serve several accounts or independent gateways.
function connectionId(baseURL: string) {
  return 'custom-' + createHash('sha256').update(baseURL).digest('hex').slice(0, 24)
}

function restore(input: unknown) {
  if (!record(input)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
  const saved = 'providers' in input ? input.providers : { [legacyModelProvider]: input }
  if (!record(saved)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
  const credentials = new Map<string, SavedCredential>()
  for (const [provider, entry] of Object.entries(saved)) {
    if (!record(entry)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    const apiKey = readKey(entry)
    if (!apiKey) continue
    if (entry.connection !== undefined) {
      if (!record(entry.connection)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
      const connection = readConnection(entry.connection)
      if (provider !== connectionId(connection.baseURL))
        throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
      credentials.set(provider, { apiKey, connection })
      continue
    }
    // The earliest settings used enabled + model for the OpenAI default.
    const model = entry.defaultModel ?? (entry.enabled === true ? entry.model : undefined)
    credentials.set(provider, isProviderModelId(model) ? { apiKey, defaultModel: model } : { apiKey })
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
    if (connection) registered.push(compatibleProvider({ id, ...connection }))
  }

  function adapterFor(provider: unknown = legacyModelProvider) {
    const adapter = registered.find(({ id }) => id === provider)
    if (!adapter) throw new ModelSettingsError({ code: 'INVALID_MODEL_PROVIDER' })
    return adapter
  }

  function draftFor(input: unknown) {
    if (!record(input)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    if (input.provider === newCompatibleProvider) {
      const connection = readConnection(input)
      const apiKey = readKey(input)
      if (!apiKey) throw new ModelSettingsError({ code: 'API_KEY_REQUIRED' })
      const id = connectionId(connection.baseURL)
      return { adapter: compatibleProvider({ id, ...connection }), apiKey, connection }
    }
    if ('baseURL' in input || 'name' in input)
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
      return { provider: id, hasApiKey: Boolean(active(id)) }
    },
    providers(): ModelProviderInfo[] {
      return registered.map(({ id, name, keyUrl, models, remoteCatalog, baseURL }) => ({
        id,
        name,
        keyUrl,
        models,
        remoteCatalog,
        baseURL,
        hasApiKey: current.has(id),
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
      await adapter.listModels(apiKey)
    },
  }
}

export type ModelSettingsStore = Awaited<ReturnType<typeof openModelSettings>>
