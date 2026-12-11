import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { json } from 'node:stream/consumers'
import { sseFrame } from './model-stream.ts'

/** A loopback gateway with a versioned root, authenticated catalog and streaming chat. */
export async function openChatGateway(...keys: string[]) {
  const model = 'gpt-6.2-astra'
  const requests: { path: string; authorization?: string; model?: string }[] = []
  const server = createServer(async (req, res) => {
    const path = req.url ?? ''
    const authorization = req.headers.authorization
    const body = req.method === 'POST' ? ((await json(req)) as { model: string }) : undefined
    requests.push({ path, authorization, model: body?.model })
    if (path === '/v1/redirect/models') {
      res.writeHead(307, { location: '/v1/models' }).end()
    } else if (!keys.some((key) => authorization === 'Bearer ' + key)) {
      res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"Invalid key"}}')
    } else if (path === '/v1/models') {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ data: [{ id: model }] }))
    } else if (path === '/v1/chat/completions' && body?.model === model) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(
        sseFrame({
          id: 'gateway-completion',
          object: 'chat.completion.chunk',
          created: 0,
          model,
          choices: [
            { index: 0, finish_reason: 'stop', delta: { role: 'assistant', content: 'Gateway answered' } },
          ],
        }) + 'data: [DONE]\n\n',
      )
    } else {
      res.writeHead(404).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    baseURL: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
    model,
    requests,
    close() {
      server.closeAllConnections()
      return new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    },
  }
}
