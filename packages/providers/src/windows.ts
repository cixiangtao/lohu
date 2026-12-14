import { isContextWindow, type ContextAnalysis, type ContextWindowPolicy } from '@lohu/protocol'
import type { ModelAdapter, ModelCredential } from './adapter.ts'

// Standard windows follow the Codex model catalog. Only exact native aliases inherit API limits.
// https://developers.openai.com/api/docs/models
const openAIStandardWindows = new Map([
  ['gpt-6.3-astra', 272_000],
  ['gpt-6.2-sol', 500_000],
  ['gpt-6.2-astra', 272_000],
  ['gpt-6.1-terra', 500_000],
  ['gpt-6.1-sol', 500_000],
  ['gpt-6-astra', 272_000],
  ['gpt-6-sol', 272_000],
  ['gpt-6-luna', 272_000],
  ['gpt-5.6-luna', 272_000],
])

export function openAIWindow(model: string): ContextWindowPolicy | undefined {
  const standard = openAIStandardWindows.get(model)
  if (standard) return { source: 'preset', standard, extended: 1_050_000 }
}

export function windowSizes(capacity: number, source: 'catalog' | 'preset'): ContextWindowPolicy {
  // Avoid enabling very long requests by default on newly discovered endpoints.
  const standard = Math.min(capacity, 272_000)
  return { standard, source, ...(capacity > standard && { extended: capacity }) }
}

/** Resolve capacity within the selected connection. A proxy can differ from its namesake model. */
export function contextWindowsFor(
  adapter: ModelAdapter,
  model: string,
  credential: ModelCredential,
  analyze?: () => ContextAnalysis | undefined,
): ContextWindowPolicy {
  const catalog = credential.contextLimits
  const capacity = catalog && Object.hasOwn(catalog, model) ? catalog[model]?.window : undefined
  if (isContextWindow(capacity)) return windowSizes(capacity, 'catalog')
  if (adapter.id === 'openai') {
    const preset = openAIWindow(model)
    if (preset) return preset
  }
  if (adapter.id === 'anthropic' && adapter.models.some(({ id }) => id === model))
    return windowSizes(1_000_000, 'preset')
  const reported = analyze?.()
  if (reported?.contextWindow) return reported.windowPolicy ?? windowSizes(reported.contextWindow, 'preset')
  return { source: 'fallback', standard: null }
}
