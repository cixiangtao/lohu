import { countTokens } from 'gpt-tokenizer/encoding/o200k_base'
import type { ContextAnalysis, Message, ModelContextInput, ToolDescription } from '@lohu/core'
import { combineInstructions } from '../adapter.ts'
import { openAIWindow } from '../windows.ts'

// Reserved marker spellings in drafts and tool output are ordinary text here.
const tokenOptions = { disallowedSpecial: new Set<string>() }
const textTokens = (text: string) => countTokens(text, tokenOptions)
const payloadTokens = (payload: unknown) => textTokens(JSON.stringify(payload))

/** Estimates visible input locally from the adapter's own message and tool representations. */
export function contextAnalyzer(
  model: string,
  instructions: string,
  serializeMessage: (message: Message) => unknown,
  serializeTool: (tool: ToolDescription) => unknown,
  imageTokens = 0,
) {
  const windowPolicy = openAIWindow(model)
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
    return {
      contextWindow: windowPolicy?.extended ?? null,
      // Leave the full 128K generation allowance at the API ceiling (922K max input).
      ...(windowPolicy && { windowPolicy, maxInputTokens: 922_000 }),
      tokens,
    }
  }
}
