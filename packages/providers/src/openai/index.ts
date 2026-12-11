import { LocalizedError } from '@lohu/protocol'
import OpenAI from 'openai'
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions'
import type { Message, ModelService, ReasoningEffort, ToolDescription } from '@lohu/core'
import { instructions, type ModelAdapter, type Transport } from '../adapter.ts'
import { openAIModels } from './models.ts'
import { responsesModel } from './responses.ts'
import { combineInstructions, contextAnalyzer } from './context.ts'

// Use Responses for tool calling with the current GPT-6 and GPT-5.6 Luna presets.
const responsesFamily = /^(?:ft:)?gpt-(?:6|5\.6-luna)(?:[.:-]|$)/

const generationRetries = 2

function clientFor(apiKey: string, timeout: number, transport?: Transport, maxRetries = 0) {
  return new OpenAI({
    apiKey,
    baseURL: 'https://api.openai.com/v1',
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
      ? `${text}\n[Tool images require a Responses model in Lohu, such as GPT-6.2.]`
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

function chatModel(client: OpenAI, model: string, reasoningEffort?: ReasoningEffort): ModelService {
  return {
    analyzeContext: contextAnalyzer(model, instructions, serialize, serializeTool),
    async decide(messages, tools, signal, contextInstructions, reportUsage, reportOutput) {
      const request = {
        model,
        reasoning_effort: reasoningEffort,
        messages: [
          { role: 'system', content: combineInstructions(instructions, contextInstructions) },
          ...messages.map(serialize),
        ],
        tools: tools.length ? tools.map(serializeTool) : undefined,
      } satisfies ChatCompletionCreateParamsNonStreaming
      const completion = reportOutput
        ? await client.chat.completions
            .stream({ ...request, stream_options: { include_usage: true } }, { signal })
            .on('chunk', ({ choices }) => {
              const delta = choices.find(({ index }) => index === 0)?.delta
              const text = delta?.content ?? delta?.refusal
              if (text) reportOutput({ channel: 'answer', text })
            })
            .finalChatCompletion()
        : await client.chat.completions.create(request, { signal })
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
        return {
          kind: 'tools',
          text: choice.message.content ?? '',
          calls: choice.message.tool_calls.map((call) => {
            if (call.type !== 'function') throw new LocalizedError({ code: 'MODEL_UNSUPPORTED_TOOL' })
            return { id: call.id, name: call.function.name, args: call.function.arguments }
          }),
        }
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

/** Connects OpenAI's native Responses and Chat Completions endpoints. */
export function openAIProvider(transport?: Transport): ModelAdapter {
  return {
    id: 'openai',
    name: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    models: openAIModels,
    listModels: (key) => listOpenAIModels(key, transport),
    createModel(key, model, options) {
      const client = clientFor(key, 60000, transport, generationRetries)
      return responsesFamily.test(model)
        ? responsesModel(client, model, instructions, options?.reasoningEffort)
        : chatModel(client, model, options?.reasoningEffort)
    },
  }
}

// The catalog does not publish endpoint capabilities. Omit dedicated modality families.
const specializedModel =
  /(?:^|[-:])(?:embedding|moderation|whisper|tts|transcribe|audio|realtime|image|dall-e|sora|search-preview|computer-use)(?:$|[-:])/i

/** Lists models visible to the key. Errors are safe to display. */
async function listOpenAIModels(apiKey: string, transport?: Transport) {
  try {
    const { data } = await clientFor(apiKey, 10000, transport).models.list()
    return [...new Set(data.map(({ id }) => id))]
      .filter((id) => !specializedModel.test(id))
      .sort((first, second) => first.localeCompare(second, 'en', { numeric: true }))
  } catch (error) {
    if (error instanceof OpenAI.APIError) {
      switch (error.status) {
        case 401:
          throw new LocalizedError({ code: 'OPENAI_KEY_REJECTED' })
        case 403:
          throw new LocalizedError({ code: 'OPENAI_MODELS_FORBIDDEN' })
        case 429:
          throw new LocalizedError({ code: 'OPENAI_RATE_LIMITED' })
      }
    }
    throw new LocalizedError({ code: 'OPENAI_MODELS_UNAVAILABLE' })
  }
}

/** Searches with the workbench credential and returns only sources identified by the search provider. */
export async function searchWeb(apiKey: string, query: string, signal?: AbortSignal, transport?: Transport) {
  const response = await clientFor(apiKey, 60_000, transport).responses.create(
    {
      model: 'gpt-5-mini',
      store: false,
      tools: [{ type: 'web_search' }],
      tool_choice: 'required',
      include: ['web_search_call.action.sources'],
      input: query,
    },
    { signal },
  )
  if (response.status !== 'completed') throw new Error('Web search did not complete')
  const snippets: string[] = []
  const sources = new Map<string, string>()
  for (const item of response.output) {
    if (item.type === 'web_search_call' && item.action.type === 'search')
      for (const source of item.action.sources ?? []) sources.set(source.url, source.url)
    if (item.type === 'message')
      for (const part of item.content) {
        if (part.type === 'output_text') snippets.push(part.text)
        if (part.type === 'output_text')
          for (const citation of part.annotations) {
            if (citation.type === 'url_citation') sources.set(citation.url, citation.title)
          }
      }
  }
  return {
    summary: snippets.join('\n').slice(0, 8000),
    sources: [...sources].slice(0, 30).map(([url, title]) => ({ url, title })),
  }
}
