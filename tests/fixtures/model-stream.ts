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

type ClaudeBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }

/** Emits the Messages API's named SSE frames through the real SDK stream decoder. */
export function claudeResult(blocks: ClaudeBlock[], stopReason = 'end_turn') {
  const frames: string[] = []
  function emit(type: string, fields: Record<string, unknown> = {}) {
    frames.push('event: ' + type + '\n' + sseFrame({ type, ...fields }))
  }
  emit('message_start', {
    message: {
      id: 'msg_fixture',
      type: 'message',
      role: 'assistant',
      model: 'fixture',
      content: [],
      stop_reason: null,
      usage: {
        input_tokens: 10,
        cache_creation_input_tokens: 2,
        cache_read_input_tokens: 3,
        output_tokens: 0,
      },
    },
  })
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'text') {
      emit('content_block_start', { index, content_block: { type: 'text', text: '' } })
      emit('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } })
    } else if (block.type === 'tool_use') {
      emit('content_block_start', { index, content_block: { ...block, input: {} } })
      emit('content_block_delta', {
        index,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
      })
    } else emit('content_block_start', { index, content_block: block })
    emit('content_block_stop', { index })
  }
  emit('message_delta', {
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 4 },
  })
  emit('message_stop')
  return new Response(frames.join(''), { headers: { 'content-type': 'text/event-stream' } })
}
