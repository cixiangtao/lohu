import { LocalizedError, type ModelOutputDelta } from '@lohu/protocol'
import { APIError } from 'openai'
import type OpenAI from 'openai'
import type {
  ResponseCreateParamsNonStreaming,
  ResponseInput,
  ResponseOutputItem,
} from 'openai/resources/responses/responses'
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems'
import type { Message, ModelService, ReasoningEffort, ToolDescription } from '@lohu/core'
import { combineInstructions, estimateGatewayContext, type GatewayGenerationOptions } from '../adapter.ts'
import { contextAnalyzer } from './context.ts'

// Image tokens are estimated separately from the base64 transport encoding.
const highDetailImageTokens = 4096

function serialize(message: Message, includePhase = true): ResponseInput {
  switch (message.role) {
    case 'user':
      return [{ role: 'user', content: message.text }]
    case 'assistant':
      return [{ role: 'assistant', ...(includePhase && { phase: 'final_answer' }), content: message.text }]
    case 'tool': {
      const { id, text, images } = message
      return [
        {
          type: 'function_call_output',
          call_id: id,
          output: images?.length
            ? [
                { type: 'input_text', text },
                ...images.map(({ mimeType, data }) => ({
                  type: 'input_image' as const,
                  image_url: `data:${mimeType};base64,${data}`,
                  detail: 'high' as const,
                })),
              ]
            : text,
        },
      ]
    }
    case 'request': {
      const items: ResponseInput = []
      if (message.text)
        items.push({ role: 'assistant', ...(includePhase && { phase: 'commentary' }), content: message.text })
      for (const call of message.calls) {
        items.push({ type: 'function_call', call_id: call.id, name: call.name, arguments: call.args })
      }
      return items
    }
  }
}

const serializeTool = ({ name, description, parameters }: ToolDescription) => ({
  type: 'function' as const,
  strict: false,
  name,
  description,
  parameters,
})

function summaryUnavailable(error: unknown) {
  return (
    error instanceof APIError &&
    (error.status === 400 || error.status === 403) &&
    (error.param === 'reasoning.summary' || /\breasoning summar(?:y|ies|izer)\b/i.test(error.message))
  )
}

/** Streams display text and returns the provider's complete response for tool calls and usage. */
async function readResponse(
  client: OpenAI,
  request: ResponseCreateParamsNonStreaming,
  signal: AbortSignal,
  reportOutput?: (delta: ModelOutputDelta) => void,
  requestSummary = true,
) {
  const options = { signal, timeout: 300_000 }
  if (!reportOutput) return await client.responses.create(request, options)

  const open = (reasoning: typeof request.reasoning) =>
    client.responses.create({ ...request, reasoning, stream: true }, options)
  let stream
  if (!requestSummary || request.reasoning?.effort === 'none') stream = await open(request.reasoning)
  else {
    try {
      stream = await open({ ...request.reasoning, summary: 'auto' })
    } catch (error) {
      if (!summaryUnavailable(error)) throw error
      stream = await open(request.reasoning)
    }
  }
  const commentary = new Set<number>()
  const lastParts = new Map<ModelOutputDelta['channel'], string>()
  const summaryParts = new Map<string, string>()
  function report(channel: ModelOutputDelta['channel'], part: string, text: string) {
    if (!text) return
    if (channel === 'reasoning') summaryParts.set(part, (summaryParts.get(part) ?? '') + text)
    const previous = lastParts.get(channel)
    lastParts.set(channel, part)
    reportOutput?.({ channel, text: previous !== undefined && previous !== part ? '\n\n' + text : text })
  }
  function reportSummarySnapshot(outputIndex: number, summaryIndex: number, text: string) {
    const part = `${outputIndex}:${summaryIndex}`
    const sent = summaryParts.get(part) ?? ''
    // Completed parts and items can repeat streamed text or supply its missing suffix.
    if (text.startsWith(sent)) report('reasoning', part, text.slice(sent.length))
  }
  function reportItemSummary(item: ResponseOutputItem, outputIndex: number) {
    if (item.type === 'reasoning')
      item.summary?.forEach(({ text }, index) => reportSummarySnapshot(outputIndex, index, text))
  }
  for await (const event of stream) {
    if (event.type === 'response.output_item.added' || event.type === 'response.output_item.done') {
      if (event.item.type === 'message' && event.item.phase === 'commentary')
        commentary.add(event.output_index)
      reportItemSummary(event.item, event.output_index)
    }
    if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
      report(
        commentary.has(event.output_index) ? 'commentary' : 'answer',
        `${event.output_index}:${event.content_index}`,
        event.delta,
      )
    }
    if (event.type === 'response.reasoning_summary_text.delta') {
      report('reasoning', `${event.output_index}:${event.summary_index}`, event.delta)
    }
    if (event.type === 'response.reasoning_summary_text.done')
      reportSummarySnapshot(event.output_index, event.summary_index, event.text)
    if (
      event.type === 'response.reasoning_summary_part.added' ||
      event.type === 'response.reasoning_summary_part.done'
    )
      reportSummarySnapshot(event.output_index, event.summary_index, event.part.text)
    if (
      event.type === 'response.completed' ||
      event.type === 'response.incomplete' ||
      event.type === 'response.failed'
    ) {
      event.response.output?.forEach(reportItemSummary)
      return event.response
    }
  }
  signal.throwIfAborted()
  throw new APIError(undefined, undefined, 'The model stream ended before its terminal response.', undefined)
}

/** Keeps native response items in memory for the tool loop of one run. */
export function responsesModel(
  client: OpenAI,
  model: string,
  instructions: string,
  reasoningEffort?: ReasoningEffort,
  gateway?: GatewayGenerationOptions,
): ModelService {
  const nativeBatches = new WeakMap<Extract<Message, { role: 'request' }>['calls'], ResponseInput>()
  return {
    imageInput: gateway ? gateway.imageInput === true : true,
    analyzeContext: gateway
      ? estimateGatewayContext
      : contextAnalyzer(model, instructions, serialize, serializeTool, highDetailImageTokens),
    async decide(messages, tools, signal, contextInstructions, reportUsage, reportOutput) {
      const input = messages.flatMap((message) =>
        message.role === 'request'
          ? (nativeBatches.get(message.calls) ?? serialize(message, !gateway))
          : serialize(message, !gateway),
      )
      const response = await readResponse(
        client,
        {
          model,
          instructions: combineInstructions(instructions, contextInstructions),
          store: false,
          max_output_tokens: gateway?.maxOutputTokens,
          reasoning: reasoningEffort ? { effort: reasoningEffort } : undefined,
          input,
          tools: tools.length ? tools.map(serializeTool) : undefined,
        },
        signal,
        gateway?.stream === false ? undefined : reportOutput,
        !gateway,
      )
      if (response.usage) {
        const { input_tokens, output_tokens, total_tokens, input_tokens_details, output_tokens_details } =
          response.usage
        reportUsage?.({
          input: input_tokens,
          output: output_tokens,
          total: total_tokens,
          cachedInput: input_tokens_details?.cached_tokens ?? undefined,
          reasoningOutput: output_tokens_details?.reasoning_tokens ?? undefined,
        })
      }
      if (response.status !== 'completed') {
        const reason =
          response.incomplete_details?.reason ??
          response.status ??
          ({ code: 'MODEL_UNKNOWN_REASON' } as const)
        throw new LocalizedError({ code: 'MODEL_INCOMPLETE', params: { reason } })
      }
      const calls = response.output
        .filter((item) => item.type === 'function_call')
        .map(({ call_id, name, arguments: args }) => ({ id: call_id, name, args }))
      const text = response.output
        .flatMap((item) => {
          if (item.type !== 'message' || (!calls.length && item.phase === 'commentary')) return []
          return item.content.map((part) => (part.type === 'output_text' ? part.text : part.refusal))
        })
        .join('\n')
      if (calls.length) {
        // The core keeps the call array when budgeting context again before each request.
        nativeBatches.set(calls, toResponseInputItems(response.output))
        return { kind: 'tools', text, calls }
      }
      if (text.trim()) return { kind: 'answer', text }
      throw new LocalizedError({ code: 'MODEL_EMPTY_ANSWER' })
    },
  }
}
