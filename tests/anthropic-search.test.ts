import { expect, test } from 'vitest'
import { anthropicProvider } from '@lohu/providers'

const model = 'claude-sonnet-5-5'
const query = 'news'
const url = 'https://example.com/story'

test('Claude searches with the selected model and returns only public source details', async () => {
  let request: Request | undefined
  const provider = anthropicProvider({
    async fetch(input, init) {
      request = new Request(input, init)
      return Response.json({
        stop_reason: 'end_turn',
        content: [
          { type: 'text', text: 'I will search now.' },
          { type: 'server_tool_use', name: 'web_search', id: 'call', input: { query } },
          {
            type: 'web_search_tool_result',
            tool_use_id: 'call',
            content: [
              { type: 'web_search_result', url, title: 'Story', encrypted_content: 'opaque' },
              { type: 'web_search_result', url: url + '/more', title: 'More' },
            ],
          },
          { type: 'text', text: 'Latest ' },
          {
            type: 'text',
            text: 'news',
            citations: [
              { type: 'web_search_result_location', url, title: 'News', encrypted_index: 'opaque' },
            ],
          },
        ],
      })
    },
  })
  const result = await provider.searchWeb!('fixture-claude', model, query)
  expect(request?.url).toBe('https://api.anthropic.com/v1/messages')
  expect(request?.headers.get('authorization')).toBe('Bearer fixture-claude')
  const body = await request?.json()
  expect(body).toMatchObject({
    model,
    messages: [{ role: 'user', content: query }],
    tools: [{ name: 'web_search', type: 'web_search_20250305' }],
  })
  expect(body.tool_choice).toBeUndefined()
  expect(result).toEqual({
    summary: 'Latest news',
    sources: [
      { url, title: 'News' },
      { url: url + '/more', title: 'More' },
    ],
  })
})

test('Claude distinguishes empty search results from missing, failed and unfinished searches', async () => {
  const text = { type: 'text', text: 'Unsupported answer' }
  const empty = { type: 'web_search_tool_result', content: [] }
  const search = (content: unknown[], stop_reason = 'end_turn') =>
    anthropicProvider({ fetch: async () => Response.json({ content, stop_reason }) }).searchWeb!(
      'fixture',
      model,
      query,
    )
  await expect(search([empty, text])).resolves.toEqual({ summary: '', sources: [] })
  await expect(search([text])).rejects.toThrow('Web search')
  await expect(search([empty], 'pause_turn')).rejects.toThrow('Web search')
  const error = { type: 'web_search_tool_result_error', error_code: 'unavailable' }
  await expect(search([{ ...empty, content: error }, text])).rejects.toThrow('Web search')
})

test('Claude search preserves cancellation and redacts provider failures', async () => {
  const provider = anthropicProvider({
    fetch: async () => Response.json({ error: { message: 'Rejected fixture-key' } }, { status: 401 }),
  })
  await expect(provider.searchWeb!('fixture-key', model, query)).rejects.toThrow(/^Web search failed$/)
  const reason = new Error('Cancelled')
  await expect(provider.searchWeb!('fixture-key', model, query, AbortSignal.abort(reason))).rejects.toBe(
    reason,
  )
})
