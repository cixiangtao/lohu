import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { modelAdapters, modelProviderPlugin, type ModelCredential } from '@lohu/providers'
import {
  isProviderModelId,
  legacyModelProvider,
  LocalizedError,
  type ModelCatalog,
  type ModelProviderInfo,
  type ModelSettings,
} from '@lohu/protocol'

export class ModelSettingsError extends LocalizedError {}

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
  const credentials = new Map<string, ModelCredential>()
  for (const [provider, entry] of Object.entries(saved)) {
    if (!record(entry)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    const apiKey = readKey(entry)
    if (!apiKey) continue
    // The earliest settings used enabled + model for the OpenAI default.
    const model = entry.defaultModel ?? (entry.enabled === true ? entry.model : undefined)
    credentials.set(provider, isProviderModelId(model) ? { apiKey, defaultModel: model } : { apiKey })
  }
  return credentials
}

/** Stores credentials per provider. Bare settings from existing installations belong to OpenAI. */
export async function openModelSettings(path: string, adapters = modelAdapters) {
  let current = new Map<string, ModelCredential>()
  try {
    current = restore(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('无法读取本机模型设置。')
  }

  function adapterFor(provider: unknown = legacyModelProvider) {
    const adapter = adapters.find(({ id }) => id === provider)
    if (!adapter) throw new ModelSettingsError({ code: 'INVALID_MODEL_PROVIDER' })
    return adapter
  }

  function draftFor(input: unknown) {
    if (!record(input)) throw new ModelSettingsError({ code: 'INVALID_MODEL_SETTINGS' })
    const adapter = adapterFor(input.provider)
    const apiKey = readKey(input) || current.get(adapter.id)?.apiKey
    if (!apiKey) throw new ModelSettingsError({ code: 'API_KEY_REQUIRED' })
    return { adapter, apiKey }
  }

  const active = (provider: string) =>
    adapters.some(({ id }) => id === provider) ? current.get(provider) : undefined
  let pending = Promise.resolve()
  return {
    modelProvider: modelProviderPlugin(adapters, active),
    active,
    public(provider?: unknown): ModelSettings {
      const id = provider === undefined ? legacyModelProvider : adapterFor(provider).id
      return { provider: id, hasApiKey: Boolean(active(id)) }
    },
    providers(): ModelProviderInfo[] {
      return adapters.map(({ id, name, keyUrl, models, remoteCatalog }) => ({
        id,
        name,
        keyUrl,
        models,
        remoteCatalog,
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
        const { adapter, apiKey } = draftFor(input)
        const next = new Map(current)
        if (next.get(adapter.id)?.apiKey !== apiKey) next.set(adapter.id, { apiKey })
        const temp = path + '.' + crypto.randomUUID()
        try {
          await writeFile(temp, JSON.stringify({ providers: Object.fromEntries(next) }), {
            mode: 0o600,
            flag: 'wx',
          })
          await rename(temp, path)
          current = next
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
