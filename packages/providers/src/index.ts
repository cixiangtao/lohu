import type { Component } from 'cordis'
import type { ModelProvider } from '@lohu/core'
import { legacyModelProvider, parseModelReference } from '@lohu/protocol'
import type { ModelAdapter, ModelCredential } from './adapter.ts'
import { openAIProvider } from './openai/index.ts'

export type { ModelAdapter, ModelCredential, Transport } from './adapter.ts'
export { openAIProvider, searchWeb } from './openai/index.ts'

/** Built-in adapters in workbench display order. Hosts can supply their own registry. */
export const modelAdapters: readonly ModelAdapter[] = [openAIProvider()]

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
          const name = requested ?? read(legacyModelProvider)?.defaultModel
          const ref = parseModelReference(name)
          if (!ref) return
          const adapter = adapters.find(({ id }) => id === ref.provider)
          const config = read(ref.provider)
          if (!adapter || !config) return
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
