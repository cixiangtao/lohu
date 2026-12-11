import { LocalizedError } from '@lohu/protocol'
import OpenAI from 'openai'
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions'
import { type Message, type ModelService, type ReasoningEffort, type ToolDescription } from '@lohu/core'
import {
  combineInstructions,
  estimateGatewayContext,
  instructions,
  type Transport,
  type GatewayGenerationOptions,
} from './adapter.ts'
import { contextAnalyzer } from './openai/context.ts'

export function chatClient(
  baseURL: string,
  apiKey: string,
  timeout: number,
  transport?: Transport,
  maxRetries = 0,
) {
  return new OpenAI({
    apiKey,
    baseURL,
    organization: null,
    project: null,
    timeout,
    maxRetries,
    logLevel: 'off',
    fetch: transport?.fetch,
  })
}

function serialize(message: Message): ChatCompletionMessageParam {
  if (message.role === 'tool') {
    const { id, text, images } = message
    const content = images?.length
      ? `${text}\n[Use a model with tool image support to inspect these images.]`
      : text
    return { role: 'tool', tool_call_id: id, content }
  }
  if (message.role === 'request')
    return {
      role: 'assistant',
      content: message.text || null,
      tool_calls: message.calls.map((call) => ({
        type: 'function',
        id: call.id,
        function: { name: call.name, arguments: call.args },
      })),
    }
  return { role: message.role, content: message.text }
}

const serializeTool = ({ name, description, parameters }: ToolDescription) => ({
  type: 'function' as const,
  function: { name, description, parameters },
})

type Dialect = 'openai' | 'openrouter' | 'compatible'
type AssistantMessage = Extract<ChatCompletionMessageParam, { role: 'assistant' }>
interface GatewayFields {
  reasoning?: string
  reasoning_content?: string
  reasoning_details?: Record<string, unknown>[]
}

async function readCompletion(
  client: OpenAI,
  request: ChatCompletionCreateParamsNonStreaming,
  signal: AbortSignal,
  onChunk: ((chunk: ChatCompletionChunk) => void) | undefined,
  compatible: boolean,
) {
  let body = request
  let includeUsage = Boolean(onChunk)
  let received = false
  // Two optional parameters vary across compatible APIs. Each rejection can change its parameter once.
  while (true) {
    try {
      if (!onChunk) return await client.chat.completions.create(body, { signal })
      return await client.chat.completions
        .stream(
          { ...body, stream: true, ...(includeUsage && { stream_options: { include_usage: true } }) },
          { signal },
        )
        .on('chunk', (chunk) => {
          received = true
          onChunk(chunk)
        })
        .finalChatCompletion()
    } catch (error) {
      if (
        !compatible ||
        received ||
        !(error instanceof OpenAI.APIError) ||
        (error.status !== 400 && error.status !== 422)
      )
        throw error
      const detail = (error.param ?? '') + ' ' + error.message
      if (includeUsage && /stream_options|include_usage/i.test(detail)) includeUsage = false
      else if (body.max_tokens != null && /\bmax_tokens\b/i.test(detail)) {
        const { max_tokens, ...rest } = body
        body = { ...rest, max_completion_tokens: max_tokens }
      } else throw error
    }
  }
}

/** Gateways can split a single signed reasoning block across several SSE chunks. */
function appendReasoning(target: GatewayFields, delta: GatewayFields) {
  if (delta.reasoning) target.reasoning = (target.reasoning ?? '') + delta.reasoning
  if (delta.reasoning_content)
    target.reasoning_content = (target.reasoning_content ?? '') + delta.reasoning_content
  if (!Array.isArray(delta.reasoning_details)) return
  const details = (target.reasoning_details ??= [])
  for (const part of delta.reasoning_details) {
    if (!part || typeof part !== 'object') continue
    const previous = details.find(
      (item) =>
        item.type === part.type &&
        (part.id == null || item.id == null || part.id === item.id) &&
        (part.index != null ? item.index === part.index : part.id != null && item.id === part.id),
    )
    if (!previous) {
      details.push({ ...part })
      continue
    }
    for (const field of ['text', 'summary', 'data', 'signature']) {
      const before = previous[field]
      if (typeof part[field] === 'string')
        previous[field] = (typeof before === 'string' ? before : '') + part[field]
    }
    if (part.id != null) previous.id = part.id
  }
}

/** Uses Chat Completions for every gateway model, including IDs that also exist on native APIs. */
export function chatModel(
  client: OpenAI,
  model: string,
  reasoningEffort?: ReasoningEffort,
  dialect: Dialect = 'openai',
  gateway?: GatewayGenerationOptions,
): ModelService {
  const nativeBatches = new WeakMap<Extract<Message, { role: 'request' }>['calls'], AssistantMessage>()

  function chatHistory(messages: readonly Message[]): ChatCompletionMessageParam[] {
    if (dialect === 'openai') return messages.map(serialize)
    let pending = new Set<string>()
    return messages.map((message) => {
      if (message.role === 'request') {
        const native = nativeBatches.get(message.calls)
        pending = new Set(native ? message.calls.map(({ id }) => id) : [])
        // Restored or cross-provider tool calls do not carry this gateway's signed assistant state.
        return (
          native ?? {
            role: 'assistant',
            content: [message.text, 'Recorded tool calls: ' + JSON.stringify(message.calls)]
              .filter(Boolean)
              .join('\n'),
          }
        )
      }
      if (message.role === 'tool' && !pending.delete(message.id))
        return {
          role: 'user',
          content: `Recorded tool ${message.failed ? 'error' : 'result'} (${message.id}):\n${message.text}`,
        }
      return serialize(message)
    })
  }

  return {
    analyzeContext:
      dialect === 'openai'
        ? contextAnalyzer(model, instructions, serialize, serializeTool)
        : estimateGatewayContext,
    async decide(messages, tools, signal, contextInstructions, reportUsage, reportOutput) {
      const request = {
        model,
        max_tokens: gateway?.maxOutputTokens,
        ...(dialect === 'openrouter'
          ? {
              reasoning: reasoningEffort ? { effort: reasoningEffort } : undefined,
              provider: tools.length ? { require_parameters: true } : undefined,
            }
          : { reasoning_effort: reasoningEffort }),
        messages: [
          { role: 'system', content: combineInstructions(instructions, contextInstructions) },
          ...chatHistory(messages),
        ],
        tools: tools.length ? tools.map(serializeTool) : undefined,
      } satisfies ChatCompletionCreateParamsNonStreaming
      const streamed: GatewayFields = {}
      const onChunk =
        reportOutput && gateway?.stream !== false
          ? ({ choices }: ChatCompletionChunk) => {
              const delta = choices.find(({ index }) => index === 0)?.delta
              if (dialect !== 'openai' && delta) appendReasoning(streamed, delta as GatewayFields)
              const text = delta?.content ?? delta?.refusal
              if (text) reportOutput({ channel: 'answer', text })
            }
          : undefined
      const completion = await readCompletion(client, request, signal, onChunk, dialect === 'compatible')
      if (completion.usage) {
        const {
          prompt_tokens,
          completion_tokens,
          total_tokens,
          prompt_tokens_details,
          completion_tokens_details,
        } = completion.usage
        reportUsage?.({
          input: prompt_tokens,
          output: completion_tokens,
          total: total_tokens,
          cachedInput: prompt_tokens_details?.cached_tokens ?? undefined,
          reasoningOutput: completion_tokens_details?.reasoning_tokens ?? undefined,
        })
      }
      const choice = completion.choices[0]
      if (choice?.finish_reason === 'tool_calls' && choice.message.tool_calls?.length) {
        const calls = choice.message.tool_calls.map((call) => {
          if (call.type !== 'function') throw new LocalizedError({ code: 'MODEL_UNSUPPORTED_TOOL' })
          return { id: call.id, name: call.function.name, args: call.function.arguments }
        })
        if (dialect !== 'openai') nativeBatches.set(calls, { ...choice.message, ...streamed })
        return { kind: 'tools', text: choice.message.content ?? '', calls }
      }
      const text = choice?.message.content ?? choice?.message.refusal
      if (choice?.finish_reason === 'stop' && !choice.message.tool_calls?.length && text?.trim())
        return { kind: 'answer', text }
      throw new LocalizedError({
        code: 'MODEL_INCOMPLETE',
        params: { reason: choice?.finish_reason ?? { code: 'MODEL_UNKNOWN_REASON' } },
      })
    },
  }
}
