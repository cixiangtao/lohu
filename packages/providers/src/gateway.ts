import OpenAI from 'openai'
import { isProviderModelId } from '@lohu/protocol'
import { catalogError, type ModelAdapter, type Transport } from './adapter.ts'
import { chatClient, chatModel } from './chat-completions.ts'

interface Gateway {
  id: string
  name: string
  baseURL: string
  keyUrl?: string
  dialect: 'openrouter' | 'compatible'
}

interface CatalogEntry {
  id: string
  supported_parameters?: string[]
  architecture?: { output_modalities?: string[] }
}

/** Binds both discovery and generation to a single gateway endpoint. */
export function chatGateway(
  { id, name, baseURL, keyUrl, dialect }: Gateway,
  transport?: Transport,
): ModelAdapter {
  return {
    id,
    name,
    keyUrl,
    models: [],
    remoteCatalog: true,
    async listModels(key) {
      try {
        const client = chatClient(baseURL, key, 10_000, transport)
        const { data } = await client.get<{ data: CatalogEntry[] }>(
          dialect === 'openrouter' ? '/models/user' : '/models',
        )
        const ids = data
          .filter(
            (entry) =>
              entry &&
              isProviderModelId(entry.id) &&
              (!entry.supported_parameters || entry.supported_parameters.includes('tools')) &&
              (!entry.architecture?.output_modalities ||
                entry.architecture.output_modalities.includes('text')),
          )
          .map(({ id }) => id)
        return [...new Set(ids)]
      } catch (error) {
        throw catalogError(name, error instanceof OpenAI.APIError ? error.status : undefined)
      }
    },
    createModel: (key, model, options) =>
      chatModel(chatClient(baseURL, key, 60_000, transport, 2), model, options?.reasoningEffort, dialect),
  }
}

/** Uses the authenticated, account-filtered OpenRouter catalog and native upstream model slugs. */
export function openRouterProvider(transport?: Transport) {
  return chatGateway(
    {
      id: 'openrouter',
      name: 'OpenRouter',
      keyUrl: 'https://openrouter.ai/settings/keys',
      baseURL: 'https://openrouter.ai/api/v1',
      dialect: 'openrouter',
    },
    transport,
  )
}
