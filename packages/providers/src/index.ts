import type { Component } from 'cordis'
import type { ModelProvider, WebSearch } from '@lohu/core'
import {
  legacyModelProvider,
  modelReference,
  parseModelReference,
  type WebSearchSettings,
} from '@lohu/protocol'
import type { ModelAdapter, ModelCredential } from './adapter.ts'
import { anthropicProvider } from './anthropic/index.ts'
import { openAIProvider } from './openai/index.ts'
import { openRouterProvider } from './gateway.ts'

export type { ModelAdapter, ModelCredential, Transport } from './adapter.ts'
export { anthropicProvider } from './anthropic/index.ts'
export { openAIProvider, searchWeb } from './openai/index.ts'
export { compatibleProvider, customProvider, openRouterProvider } from './gateway.ts'

/** Built-in adapters in workbench display order. Hosts can supply their own registry. */
export const modelAdapters: readonly ModelAdapter[] = [
  openAIProvider(),
  anthropicProvider(),
  openRouterProvider(),
]

/** Captures the selected adapter and credential once per run, including its subsequent tool calls. */
export function modelProviderPlugin(
  adapters: readonly ModelAdapter[],
  read: (provider: string) => ModelCredential | undefined,
  searchSettings?: () => WebSearchSettings | undefined,
): Component<void> {
  function resolve(name: string) {
    const ref = parseModelReference(name)
    if (!ref) return
    const adapter = adapters.find(({ id }) => id === ref.provider)
    if (!adapter) return
    const config = read(ref.provider)
    if (!config || (!config.apiKey && adapter.custom?.auth !== 'none')) return
    return { adapter, apiKey: config.apiKey, model: ref.model }
  }

  function bindSearch(current: NonNullable<ReturnType<typeof resolve>>): WebSearch | undefined {
    const preference = searchSettings?.()
    // Decide before dispatch. Never retry a failed query with another provider's credentials.
    const target =
      preference && (preference.mode === 'fixed' || !current.adapter.searchWeb)
        ? resolve(preference.model)
        : current
    const search = target?.adapter.searchWeb
    if (!target || !search) return
    return {
      provider: target.adapter.id,
      model: target.model,
      search: (query, signal) => search(target.apiKey, target.model, query, signal),
    }
  }

  return {
    name: 'model-providers',
    provide: ['modelProvider'],
    apply(ctx) {
      const provider: ModelProvider = {
        current(requested, options) {
          let name = requested
          if (name === undefined) {
            const fallback = read(legacyModelProvider)?.defaultModel
            if (!fallback) return
            name = modelReference(legacyModelProvider, fallback)
          }
          const current = resolve(name)
          if (!current) return
          return {
            name,
            reasoningEffort: options?.reasoningEffort,
            webSearch: bindSearch(current),
            service: current.adapter.createModel(current.apiKey, current.model, options),
          }
        },
      }
      ctx.provide('modelProvider', provider)
    },
  }
}
