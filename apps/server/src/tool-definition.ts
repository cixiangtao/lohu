import type { ToolDescription } from '@lohu/core'
import { messageText, type MessageCode, type MessageReference } from '@lohu/protocol'

/** Builds the shared model schema and localized inventory entry for a built-in tool. */
export function tool(
  name: string,
  message: MessageCode | MessageReference,
  properties: Record<string, unknown>,
  required = Object.keys(properties),
): ToolDescription {
  const descriptionMessage = typeof message === 'string' ? { code: message } : message
  return {
    name,
    description: messageText(descriptionMessage, 'en'),
    descriptionMessage,
    parameters: { type: 'object', properties, required, additionalProperties: false },
  }
}
