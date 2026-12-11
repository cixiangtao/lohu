import type { ModelPreset, ReasoningEffort } from '@lohu/protocol'

const standard = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly ReasoningEffort[]
const withNone = ['none', ...standard] as const satisfies readonly ReasoningEffort[]

// Ordering follows the Codex picker. Effort levels follow each model's public API documentation.
// https://developers.openai.com/api/docs/models
export const openAIModels: readonly ModelPreset[] = [
  {
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    reasoningEfforts: standard,
  },
  {
    id: 'gpt-6.2-astra',
    label: 'GPT-6.2 Astra',
    reasoningEfforts: standard,
  },
  {
    id: 'gpt-6.1-terra',
    label: 'GPT-6.1 Terra',
    reasoningEfforts: withNone,
  },
  {
    id: 'gpt-6.1-sol',
    label: 'GPT-6.1 Sol',
    reasoningEfforts: standard,
  },
  {
    id: 'gpt-6-astra',
    label: 'GPT-6 Astra',
    reasoningEfforts: standard,
  },
  {
    id: 'gpt-6-sol',
    label: 'GPT-6 Sol',
    reasoningEfforts: withNone,
  },
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    reasoningEfforts: withNone,
  },
  {
    id: 'gpt-5.6-luna',
    label: 'GPT-5.6 Luna',
    reasoningEfforts: withNone,
  },
]
