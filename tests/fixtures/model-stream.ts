import { modelProviderPlugin, openAIProvider, type ModelCredential, type Transport } from '@lohu/providers'

/** Runs the production router and OpenAI adapter against a test transport. */
export function fixtureOpenAI(read: () => ModelCredential, transport: Transport) {
  return modelProviderPlugin([openAIProvider(transport)], read)
}

export function sseFrame(event: object) {
  return `data: ${JSON.stringify(event)}\n\n`
}

export function responsesResult(response: { status: string; output: object[]; [key: string]: unknown }) {
  return new Response(sseFrame({ type: `response.${response.status}`, response }), {
    headers: { 'content-type': 'text/event-stream' },
  })
}
