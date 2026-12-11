import type { ToolDescription } from '@lohu/core'
import { messageText, type MessageCode } from '@lohu/protocol'

/** Builds the shared model schema and localized inventory entry for a built-in tool. */
export function tool(
  name: string,
  code: MessageCode,
  properties: Record<string, unknown>,
  required = Object.keys(properties),
): ToolDescription {
  return {
    name,
    description: messageText({ code }, 'en'),
    descriptionMessage: { code },
    parameters: { type: 'object', properties, required, additionalProperties: false },
  }
}
