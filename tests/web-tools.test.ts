import { test, expect } from 'vitest'
import { fetchPage, webTools } from '../apps/server/src/web-tools.ts'
import { openAIProvider } from '@lohu/providers'

test('web search returns provider URLs in the durable tool result', async () => {
  const url = 'https://example.com/news'
  const model = 'selected-model'
  const provider = openAIProvider({
    fetch: async (_input, init) => {
      expect(JSON.parse(typeof init?.body === 'string' ? init.body : '{}')).toMatchObject({
        model,
        input: 'news',
        tools: [{ type: 'web_search' }],
        tool_choice: 'required',
        include: ['web_search_call.action.sources'],
        store: false,
      })
      return Response.json({
        status: 'completed',
        output: [
          { type: 'web_search_call', status: 'completed', action: { type: 'search', sources: [{ url }] } },
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: 'News',
                annotations: [{ type: 'url_citation', url, title: 'Publisher' }],
              },
            ],
          },
        ],
      })
    },
  })
  const tools = webTools({
    provider: provider.id,
    model,
    search: (query, signal) => provider.searchWeb!('test', model, query, signal),
  })
  const result = await tools.execute({ id: '1', name: 'web_search', args: '{"query":"news"}' })
  expect(JSON.parse(result)).toEqual({
    provider: 'openai',
    model,
    summary: 'News',
    sources: [{ url, title: 'Publisher' }],
  })
})
test('OpenAI requires a completed search before returning a sourced summary', async () => {
  const message = { type: 'message', content: [{ type: 'output_text', text: 'Unverified', annotations: [] }] }
  const search = (output: unknown[]) =>
    openAIProvider({
      fetch: async () => Response.json({ status: 'completed', output }),
    }).searchWeb!('fixture', 'selected-model', 'news')
  const call = { type: 'web_search_call', action: { type: 'search', sources: [] } }
  await expect(search([message])).rejects.toThrow('Web search did not complete')
  await expect(search([{ ...call, status: 'failed' }, message])).rejects.toThrow(
    'Web search did not complete',
  )
  await expect(search([{ ...call, status: 'completed' }, message])).resolves.toEqual({
    summary: '',
    sources: [],
  })
})

test('web fetch rejects local, private and non-HTTP targets', async () => {
  for (const url of [
    'file:///etc/hosts',
    'http://127.0.0.1',
    'http://[::1]',
    'https://[::ffff:10.0.0.1]',
    'https://user:pass@example.com',
  ])
    await expect(fetchPage(url)).rejects.toThrow('Expected a public')
})
test('proxy DNS retry identifies its destination for approval and still rejects local addresses', async () => {
  const web = webTools()
  const call = {
    id: '2',
    name: 'web_fetch',
    args: JSON.stringify({ url: 'https://127.0.0.1', use_proxy_dns: true }),
  }
  expect(web.approval?.(call)).toEqual({ kind: 'proxy', url: 'https://127.0.0.1' })
  await expect(web.execute(call)).rejects.toThrow('Expected a public internet address')
  expect(web.approval?.({ ...call, args: JSON.stringify({ url: 'https://example.com' }) })).toBeUndefined()
})
