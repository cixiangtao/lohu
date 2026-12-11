import { test, expect } from 'vitest'
import { fetchPage, webTools } from '../apps/server/src/web-tools.ts'
import { searchWeb } from '@lohu/plugin-openai'

test('web search returns provider URLs in the durable tool result', async () => {
  const url = 'https://example.com/news'
  const search = (query: string, signal?: AbortSignal) =>
    searchWeb('test', query, signal, {
      fetch: async (_input, init) => {
        expect(JSON.parse(typeof init?.body === 'string' ? init.body : '{}')).toMatchObject({
          input: 'news',
          tools: [{ type: 'web_search' }],
          store: false,
        })
        return Response.json({
          status: 'completed',
          output: [
            { type: 'web_search_call', action: { type: 'search', sources: [{ url }] } },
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
  const result = await webTools(search).execute({ id: '1', name: 'web_search', args: '{"query":"news"}' })
  expect(JSON.parse(result)).toMatchObject({ summary: 'News', sources: [{ url, title: 'Publisher' }] })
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
  const web = webTools(async () => ({}))
  const call = {
    id: '2',
    name: 'web_fetch',
    args: JSON.stringify({ url: 'https://127.0.0.1', use_proxy_dns: true }),
  }
  expect(web.approval?.(call)).toEqual({ kind: 'proxy', url: 'https://127.0.0.1' })
  await expect(web.execute(call)).rejects.toThrow('Expected a public internet address')
  expect(web.approval?.({ ...call, args: JSON.stringify({ url: 'https://example.com' }) })).toBeUndefined()
})
