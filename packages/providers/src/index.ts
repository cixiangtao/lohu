import type { Component } from 'cordis'
import { estimateContextByBytes, type ModelProvider, type ModelService, type WebSearch } from '@lohu/core'
import {
  legacyModelProvider,
  modelReference,
  parseModelReference,
  resolveContextWindow,
  type ModelRunOptions,
  type WebSearchSettings,
} from '@lohu/protocol'
import type { ModelAdapter, ModelCredential } from './adapter.ts'
import { anthropicProvider } from './anthropic/index.ts'
import { openAIProvider } from './openai/index.ts'
import { openRouterProvider } from './gateway.ts'
import { contextWindowsFor } from './windows.ts'

export type { CatalogLimits, ModelAdapter, ModelCredential, Transport } from './adapter.ts'
export { anthropicProvider } from './anthropic/index.ts'
export { openAIProvider, searchWeb } from './openai/index.ts'
export { compatibleProvider, customProvider, openRouterProvider } from './gateway.ts'
export { contextWindowsFor } from './windows.ts'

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
    return { adapter, config, model: ref.model }
  }

  function bindModel(
    { adapter, config, model }: NonNullable<ReturnType<typeof resolve>>,
    options?: ModelRunOptions,
  ): ModelService {
    const policy = contextWindowsFor(adapter, model, config)
    const preferences = config.contextPreferences
    if (preferences && Object.hasOwn(preferences, model)) policy.preference = preferences[model]
    const resolved = resolveContextWindow(policy)
    const service = adapter.createModel(config.apiKey, model, options, resolved ?? undefined)
    const limits = config.contextLimits
    const maxInput = limits && Object.hasOwn(limits, model) ? limits[model]?.maxInputTokens : undefined
    // Pin the same policy to preview, generation and subsequent tool calls. Embedded adapters
    // can still supply their own capacity through analyzeContext.
    const analyze = service.analyzeContext?.bind(service) ?? estimateContextByBytes
    return {
      imageInput: service.imageInput,
      decide: service.decide.bind(service),
      analyzeContext(input) {
        const analysis = analyze(input)
        const windowPolicy =
          policy.source === 'fallback' && analysis.contextWindow
            ? { ...contextWindowsFor(adapter, model, config, () => analysis), preference: policy.preference }
            : policy
        return {
          ...analysis,
          contextWindow: windowPolicy.extended ?? windowPolicy.standard,
          windowPolicy,
          ...(maxInput && { maxInputTokens: Math.min(maxInput, analysis.maxInputTokens ?? maxInput) }),
        }
      },
    }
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
      search: (query, signal) => search(target.config.apiKey, target.model, query, signal),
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
            service: bindModel(current, options),
          }
        },
      }
      ctx.provide('modelProvider', provider)
    },
  }
}
