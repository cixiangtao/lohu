import type { Component } from 'cordis'
import type { ModelProvider } from '@lohu/core'
import { legacyModelProvider, modelReference, parseModelReference } from '@lohu/protocol'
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
): Component<void> {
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
          const ref = parseModelReference(name)
          if (!ref) return
          const adapter = adapters.find(({ id }) => id === ref.provider)
          if (!adapter) return
          const config = read(ref.provider)
          if (!config || (!config.apiKey && adapter.custom?.auth !== 'none')) return
          return {
            name,
            reasoningEffort: options?.reasoningEffort,
            service: adapter.createModel(config.apiKey, ref.model, options),
          }
        },
      }
      ctx.provide('modelProvider', provider)
    },
  }
}
