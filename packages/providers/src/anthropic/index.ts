import Anthropic from '@anthropic-ai/sdk'
import {
  estimateContextByBytes,
  isToolImageMimeType,
  type Message,
  type ModelService,
  type ToolImage,
} from '@lohu/core'
import { LocalizedError, type ReasoningEffort, type ToolRequest } from '@lohu/protocol'
import {
  catalogError,
  combineInstructions,
  instructions,
  type GatewayGenerationOptions,
  type ModelAdapter,
  type Transport,
} from '../adapter.ts'
import { windowSizes } from '../windows.ts'

const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const
// https://platform.claude.com/docs/en/models/overview
const models = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', reasoningEfforts: efforts },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', reasoningEfforts: efforts },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', reasoningEfforts: efforts },
]

function imageBlocks(images: readonly ToolImage[] = []): Anthropic.ImageBlockParam[] {
  return images.flatMap(({ data, mimeType }) => {
    if (!isToolImageMimeType(mimeType)) return []
    return [{ type: 'image', source: { type: 'base64', media_type: mimeType, data } }]
  })
}

type NativeBatches = WeakMap<ToolRequest[], Anthropic.ContentBlock[]>

function messagesFor(history: readonly Message[], batches: NativeBatches): Anthropic.MessageParam[] {
  const messages: { role: 'assistant' | 'user'; content: Anthropic.ContentBlockParam[] }[] = []
  const text = (value: string): Anthropic.TextBlockParam => ({ type: 'text', text: value })
  function append(role: 'user' | 'assistant', blocks: Anthropic.ContentBlockParam[]) {
    if (!blocks.length) return
    // A compacted assistant summary can precede a signed turn. Keep the native assistant blocks intact.
    if (role === 'assistant' && messages.at(-1)?.role !== 'user')
      messages.push({ role: 'user', content: [text('Previous conversation context:')] })
    const last = messages.at(-1)
    if (last?.role === role) last.content.push(...blocks)
    else messages.push({ role, content: [...blocks] })
  }
  let nativeResults = new Set<string>()
  for (const message of history) {
    if (message.role === 'request') {
      const native = batches.get(message.calls)
      nativeResults = new Set(native ? message.calls.map(({ id }) => id) : [])
      // Restored and cross-provider turns lack Claude's signed blocks. Replay them as recorded evidence.
      append(
        'assistant',
        native ?? [
          text(
            [message.text, 'Recorded tool calls: ' + JSON.stringify(message.calls)]
              .filter(Boolean)
              .join('\n'),
          ),
        ],
      )
    } else if (message.role === 'tool') {
      const images = imageBlocks(message.images)
      if (nativeResults.delete(message.id))
        append('user', [
          {
            type: 'tool_result',
            tool_use_id: message.id,
            is_error: message.failed,
            content: images.length
              ? [...(message.text ? [text(message.text)] : []), ...images]
              : message.text,
          },
        ])
      else {
        const kind = message.failed ? 'error' : 'result'
        append('user', [text(`Recorded tool ${kind} (${message.id}):\n${message.text}`), ...images])
      }
    } else if (message.text) append(message.role, [text(message.text)])
  }
  return messages
}

export function messagesModel(
  client: Anthropic,
  model: string,
  effort?: ReasoningEffort,
  gateway?: GatewayGenerationOptions,
  resolvedWindow?: number,
): ModelService {
  if (effort === 'none' || effort === 'minimal')
    throw new LocalizedError({ code: 'INVALID_REASONING_EFFORT' })
  const batches: NativeBatches = new WeakMap()
  const preset = !gateway && models.some(({ id }) => id === model)
  const windowPolicy = preset ? windowSizes(1_000_000, 'preset') : undefined
  const selected = resolvedWindow ?? windowPolicy?.standard
  // Messages requires max_tokens on every request, including small custom endpoints.
  const maxTokens = Math.min(
    gateway?.maxOutputTokens ?? (preset ? 64_000 : 4096),
    selected ? Math.floor(selected / 4) : Infinity,
  )
  return {
    imageInput: gateway
      ? gateway.imageInput === true
      : models.some(({ id }) => model === id || model.startsWith(id + '-')) ||
        /^claude-(?:3[.-]|(?:sonnet|opus|haiku)-4(?:[.-]|$))/.test(model),
    analyzeContext(input) {
      const estimate = estimateContextByBytes({
        ...input,
        taskInstructions: combineInstructions(instructions, input.taskInstructions),
      })
      return {
        ...estimate,
        contextWindow: windowPolicy?.extended ?? null,
        windowPolicy,
        outputReserve: maxTokens,
      }
    },
    async decide(messages, tools, signal, scoped, reportUsage, reportOutput) {
      const request: Anthropic.MessageCreateParamsNonStreaming = {
        model,
        max_tokens: maxTokens,
        output_config: effort ? { effort } : undefined,
        system: combineInstructions(instructions, scoped),
        messages: messagesFor(messages, batches),
        tools: tools.length
          ? tools.map(({ name, description, parameters }) => ({
              name,
              description,
              input_schema: { ...parameters, type: 'object' },
            }))
          : undefined,
      }
      let response: Anthropic.Message
      if (gateway?.stream === false) response = await client.messages.create(request, { signal })
      else {
        const stream = client.messages.stream(request, { signal })
        if (reportOutput) stream.on('text', (text) => reportOutput({ channel: 'answer', text }))
        response = await stream.finalMessage()
      }
      const usage = response.usage
      const input =
        usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
      reportUsage?.({
        input,
        output: usage.output_tokens,
        total: input + usage.output_tokens,
        cachedInput: usage.cache_read_input_tokens ?? undefined,
      })
      const text = response.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      const calls = response.content
        .filter((block) => block.type === 'tool_use')
        .map(({ id, name, input }) => ({ id, name, args: JSON.stringify(input) }))
      if (response.stop_reason === 'tool_use' && calls.length) {
        batches.set(calls, response.content)
        return { kind: 'tools', text, calls }
      }
      if (
        !calls.length &&
        (response.stop_reason === 'end_turn' || response.stop_reason === 'stop_sequence')
      ) {
        if (text.trim()) return { kind: 'answer', text }
        throw new LocalizedError({ code: 'MODEL_EMPTY_ANSWER' })
      }
      throw new LocalizedError({
        code: 'MODEL_INCOMPLETE',
        params: { reason: response.stop_reason ?? { code: 'MODEL_UNKNOWN_REASON' } },
      })
    },
  }
}

/** Keep provider-only encrypted result blocks out of the durable tool transcript. */
function searchResult(response: Anthropic.Message) {
  let searched = false
  const snippets: string[] = []
  const sources = new Map<string, string>()
  for (const block of response.content) {
    if (block.type === 'web_search_tool_result') {
      // The Messages API also reports search failures inside successful HTTP responses.
      if (!Array.isArray(block.content)) throw new Error('Web search failed')
      searched = true
      for (const { url, title } of block.content) sources.set(url, title || url)
    } else if (block.type === 'text' && sources.size) {
      snippets.push(block.text)
      for (const citation of block.citations ?? []) {
        if (citation.type === 'web_search_result_location')
          sources.set(citation.url, citation.title || sources.get(citation.url) || citation.url)
      }
    }
  }
  if (response.stop_reason !== 'end_turn' || !searched) throw new Error('Web search did not complete')
  return {
    summary: snippets.join('').slice(0, 8000),
    sources: [...sources].slice(0, 30).map(([url, title]) => ({ url, title })),
  }
}

/** Connects the native Claude Models and Messages APIs using this provider's saved credential. */
export function anthropicProvider(transport?: Transport): ModelAdapter {
  const clientFor = (apiKey: string, timeout: number, maxRetries: number) =>
    new Anthropic({
      apiKey,
      baseURL: 'https://api.anthropic.com',
      fetch: transport?.fetch,
      timeout,
      maxRetries,
      logLevel: 'off',
    })
  return {
    id: 'anthropic',
    name: 'Anthropic',
    keyUrl: 'https://platform.claude.com/settings/keys',
    models,
    async listModels(key, reportLimits) {
      try {
        const ids: string[] = []
        for await (const model of clientFor(key, 10_000, 0).models.list()) {
          ids.push(model.id)
          if (model.max_input_tokens) reportLimits?.(model.id, { maxInputTokens: model.max_input_tokens })
        }
        return ids
      } catch (error) {
        const status = error instanceof Anthropic.APIError ? error.status : undefined
        throw catalogError('Anthropic', status)
      }
    },
    createModel: (key, model, options, resolvedWindow) =>
      messagesModel(clientFor(key, 300_000, 2), model, options?.reasoningEffort, undefined, resolvedWindow),
    async searchWeb(key, model, query, signal) {
      // Some Claude models reject forced tool_choice. Require proof of search in the response instead.
      const response = await clientFor(key, 60_000, 0)
        .messages.create(
          {
            model,
            max_tokens: 4096,
            system:
              'Use web_search for the supplied query. Summarize only the search results and cite sources.',
            messages: [{ role: 'user', content: query }],
            tools: [{ name: 'web_search', type: 'web_search_20250305', max_uses: 3 }],
          },
          { signal },
        )
        .catch(() => {
          signal?.throwIfAborted()
          throw new Error('Web search failed')
        })
      return searchResult(response)
    },
  }
}
