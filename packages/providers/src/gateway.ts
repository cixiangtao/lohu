import Anthropic from '@anthropic-ai/sdk'
import {
  isContextWindow,
  isProviderModelId,
  LocalizedError,
  modelProtocols,
  type CustomModelConnection,
  type ReasoningEffort,
} from '@lohu/protocol'
import { catalogError, instructions, type ModelAdapter, type Transport } from './adapter.ts'
import { messagesModel } from './anthropic/index.ts'
import { chatClient, chatModel } from './chat-completions.ts'
import { responsesModel } from './openai/responses.ts'

interface CatalogEntry {
  id: string
  context_length?: unknown
  context_window?: unknown
  max_input_tokens?: unknown
  supported_parameters?: string[]
  architecture?: { output_modalities?: string[] }
}

interface CatalogPage {
  data: CatalogEntry[]
  has_more?: boolean
  last_id?: string
}

function gateway(
  {
    id,
    name,
    baseURL,
    protocol,
    auth,
    keyHeader,
    requestPath,
    stream,
    modelIds,
    imageModelIds,
  }: CustomModelConnection & { id: string },
  transport?: Transport,
  openRouter = false,
): ModelAdapter {
  const send = transport?.fetch ?? globalThis.fetch
  const endpoint = baseURL + requestPath

  // Construct the outgoing headers ourselves. SDKs can otherwise forward ambient credentials.
  function headers(key: string) {
    const result = new Headers({
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    })
    if (auth === 'bearer') result.set('authorization', 'Bearer ' + key)
    if (auth === 'header') result.set(keyHeader ?? 'x-api-key', key)
    if (protocol === 'messages') result.set('anthropic-version', '2023-06-01')
    return result
  }

  function service(
    key: string,
    model: string,
    effort?: ReasoningEffort,
    maxOutputTokens?: number,
    resolvedWindow?: number,
  ) {
    // Pin the destination for every generation attempt, including SDK retries and tool continuations.
    const fetch: typeof globalThis.fetch = (_input, init) =>
      send(endpoint, { ...init, headers: headers(key), redirect: 'error' })
    const retries = maxOutputTokens ? 0 : 2
    const options = { stream, maxOutputTokens, imageInput: imageModelIds?.includes(model) }
    if (protocol === 'messages') {
      const client = new Anthropic({
        apiKey: 'gateway',
        baseURL,
        fetch,
        timeout: 300_000,
        maxRetries: retries,
        logLevel: 'off',
      })
      return messagesModel(client, model, effort, options, resolvedWindow)
    }
    const client = chatClient(baseURL, 'gateway', 60_000, { fetch }, retries)
    if (protocol === 'responses') return responsesModel(client, model, instructions, effort, options)
    return chatModel(client, model, effort, openRouter ? 'openrouter' : 'compatible', options)
  }

  return {
    id,
    name,
    ...(openRouter
      ? { keyUrl: 'https://openrouter.ai/settings/keys' }
      : {
          baseURL,
          custom: {
            protocol,
            requestPath,
            auth,
            keyHeader,
            stream,
            ...(imageModelIds?.length && { imageModelIds }),
          },
        }),
    models: modelIds.map((id) => ({ id, label: id })),
    remoteCatalog: modelIds.length === 0,
    async listModels(key, reportLimits) {
      if (modelIds.length) return [...modelIds]
      const url = new URL(baseURL + (openRouter ? '/models/user' : '/models'))
      const ids = new Set<string>()
      const cursors = new Set<string>()
      const signal = AbortSignal.timeout(10_000)
      try {
        while (true) {
          const response = await send(url, { headers: headers(key), redirect: 'error', signal })
          if (!response.ok) throw catalogError(name, response.status)
          const page = (await response.json()) as CatalogPage
          for (const entry of page.data) {
            if (
              entry &&
              isProviderModelId(entry.id) &&
              (!entry.supported_parameters || entry.supported_parameters.includes('tools')) &&
              (!entry.architecture?.output_modalities ||
                entry.architecture.output_modalities.includes('text'))
            ) {
              ids.add(entry.id)
              // A provider may cap inputs separately from the combined window.
              const windows = [entry.context_length, entry.context_window].filter(isContextWindow)
              reportLimits?.(entry.id, {
                window: windows.length ? Math.min(...windows) : undefined,
                maxInputTokens:
                  typeof entry.max_input_tokens === 'number' ? entry.max_input_tokens : undefined,
              })
            }
          }
          if (protocol !== 'messages' || !page.has_more) return [...ids]
          if (!page.last_id || cursors.has(page.last_id)) throw catalogError(name)
          cursors.add(page.last_id)
          url.searchParams.set('after_id', page.last_id)
        }
      } catch (error) {
        if (error instanceof LocalizedError) throw error
        throw catalogError(name)
      }
    },
    createModel: (key, model, options, resolvedWindow) =>
      service(key, model, options?.reasoningEffort, undefined, resolvedWindow),
    testModel: modelIds.length
      ? async (key) => {
          try {
            await service(key, modelIds[0], undefined, 64).decide(
              [{ role: 'user', text: 'Reply with OK.' }],
              [],
              AbortSignal.timeout(30_000),
              undefined,
              undefined,
              () => {},
            )
          } catch (error) {
            // A bounded probe may spend its output budget on reasoning before returning text.
            if (error instanceof LocalizedError && error.notice?.code === 'MODEL_INCOMPLETE') {
              const reason = error.notice.params?.reason
              if (reason === 'length' || reason === 'max_tokens' || reason === 'max_output_tokens') return
            }
            const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
            if (status === 401 || status === 429) throw catalogError(name, status)
            throw new LocalizedError({ code: 'MODEL_PROBE_FAILED', params: { name } })
          }
        }
      : undefined,
  }
}

const chatDefaults = {
  protocol: 'chat-completions',
  auth: 'bearer',
  requestPath: modelProtocols['chat-completions'].path,
  stream: true,
} as const

/** Uses the authenticated, account-filtered OpenRouter catalog and native upstream model slugs. */
export function openRouterProvider(transport?: Transport): ModelAdapter {
  return gateway(
    {
      ...chatDefaults,
      modelIds: [],
      id: 'openrouter',
      name: 'OpenRouter',
      baseURL: 'https://openrouter.ai/api/v1',
    },
    transport,
    true,
  )
}

export function customProvider(
  connection: CustomModelConnection & { id: string },
  transport?: Transport,
): ModelAdapter {
  return gateway(connection, transport)
}

/** Original Chat Completions factory for hosts embedding an existing gateway. */
export function compatibleProvider(
  connection: Pick<CustomModelConnection, 'name' | 'baseURL'> & { id: string },
  transport?: Transport,
): ModelAdapter {
  return customProvider({ ...chatDefaults, modelIds: [], ...connection }, transport)
}
