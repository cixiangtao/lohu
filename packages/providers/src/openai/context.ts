import { countTokens } from 'gpt-tokenizer/encoding/o200k_base'
import type { ContextAnalysis, Message, ModelContextInput, ToolDescription } from '@lohu/core'

// Published API context windows for the curated model aliases.
// https://developers.openai.com/api/docs/models
const longContextModels = new Set([
  'gpt-6.2-sol',
  'gpt-6.2-astra',
  'gpt-6.1-terra',
  'gpt-6.1-sol',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-6-luna',
  'gpt-5.6-luna',
])

// Reserved marker spellings in drafts and tool output are ordinary text here.
const tokenOptions = { disallowedSpecial: new Set<string>() }
const textTokens = (text: string) => countTokens(text, tokenOptions)
const payloadTokens = (payload: unknown) => textTokens(JSON.stringify(payload))

/** Appends the scoped instruction block using the same representation as the preview. */
export function combineInstructions(base: string, scoped?: string) {
  return scoped ? base + '\n\n' + scoped : base
}

/** Estimates visible input locally from the adapter's own message and tool representations. */
export function contextAnalyzer(
  model: string,
  instructions: string,
  serializeMessage: (message: Message) => unknown,
  serializeTool: (tool: ToolDescription) => unknown,
  imageTokens = 0,
) {
  return ({ history, prompt, tools, taskInstructions }: ModelContextInput): ContextAnalysis => {
    const tokens = {
      instructions: textTokens(combineInstructions(instructions, taskInstructions)),
      toolDefinitions: tools.length ? payloadTokens(tools.map(serializeTool)) : 0,
      draft: prompt ? payloadTokens(serializeMessage({ role: 'user', text: prompt })) : 0,
      history: 0,
      toolHistory: 0,
    }
    for (const message of history) {
      const category = message.role === 'request' || message.role === 'tool' ? 'toolHistory' : 'history'
      if (imageTokens && message.role === 'tool' && message.images?.length) {
        const { images, ...textMessage } = message
        tokens.toolHistory += payloadTokens(serializeMessage(textMessage)) + images.length * imageTokens
      } else tokens[category] += payloadTokens(serializeMessage(message))
    }
    return { contextWindow: longContextModels.has(model) ? 1_050_000 : null, tokens }
  }
}
