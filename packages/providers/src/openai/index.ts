import { LocalizedError } from '@lohu/protocol'
import OpenAI from 'openai'
import { instructions, type ModelAdapter, type Transport } from '../adapter.ts'
import { chatClient, chatModel } from '../chat-completions.ts'
import { openAIModels } from './models.ts'
import { responsesModel } from './responses.ts'

// Use Responses for tool calling with the current GPT-6 and GPT-5.6 Luna presets.
const responsesFamily = /^(?:ft:)?gpt-(?:6|5\.6-luna)(?:[.:-]|$)/

const generationRetries = 2

const clientFor = (apiKey: string, timeout: number, transport?: Transport, maxRetries = 0) =>
  chatClient('https://api.openai.com/v1', apiKey, timeout, transport, maxRetries)

/** Connects OpenAI's native Responses and Chat Completions endpoints. */
export function openAIProvider(transport?: Transport): ModelAdapter {
  return {
    id: 'openai',
    name: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    models: openAIModels,
    listModels: (key) => listOpenAIModels(key, transport),
    searchWeb: (key, model, query, signal) => searchWeb(key, model, query, signal, transport),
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
export async function searchWeb(
  apiKey: string,
  model: string,
  query: string,
  signal?: AbortSignal,
  transport?: Transport,
) {
  const response = await clientFor(apiKey, 60_000, transport).responses.create(
    {
      model,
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
  let searched = false
  for (const item of response.output) {
    if (item.type === 'web_search_call' && item.action.type === 'search' && item.status === 'completed') {
      searched = true
      for (const source of item.action.sources ?? []) sources.set(source.url, source.url)
    }
    if (item.type === 'message' && searched)
      for (const part of item.content) {
        if (part.type !== 'output_text') continue
        snippets.push(part.text)
        for (const citation of part.annotations) {
          if (citation.type === 'url_citation') sources.set(citation.url, citation.title)
        }
      }
  }
  if (!searched) throw new Error('Web search did not complete')
  return {
    summary: sources.size ? snippets.join('\n').slice(0, 8000) : '',
    sources: [...sources].slice(0, 30).map(([url, title]) => ({ url, title })),
  }
}
