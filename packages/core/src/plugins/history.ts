import { LocalizedError, messageText, type Run, type ToolOutputReference } from '@lohu/protocol'
import type { ToolService, StoredOutputs } from '../contracts.ts'

interface HistoryView {
  current: readonly Run[]
  source: readonly Run[]
}

const maxHits = 6
const snippetSize = 240
const pageSize = 2_000
const searchName = 'search_history'
const readName = 'read_history'

const catalog: ToolService['catalog'] = [
  {
    name: searchName,
    description: messageText({ code: 'TOOL_SEARCH_HISTORY' }),
    descriptionMessage: { code: 'TOOL_SEARCH_HISTORY' },
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Literal text, tool name or call ID. Omit to browse.' },
        order: { type: 'string', enum: ['oldest', 'newest'], description: 'Defaults to newest.' },
        scope: { type: 'string', enum: ['current', 'source'], description: 'Omit to search both.' },
        skip: { type: 'integer', minimum: 0, description: 'Continue with next_skip from a search.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: readName,
    description: messageText({ code: 'TOOL_READ_HISTORY' }),
    descriptionMessage: { code: 'TOOL_READ_HISTORY' },
    parameters: {
      type: 'object',
      properties: {
        run_id: { type: 'string' },
        event: { type: 'integer', minimum: 0 },
        ref: {
          type: 'string',
          description: 'Output reference from a tool result, instead of an event number.',
        },
        image: {
          type: 'integer',
          minimum: 1,
          description: 'Return this original image (one-based) to the model.',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'Use offset from a hit or next_offset from a page.',
        },
        length: {
          type: 'integer',
          minimum: 1,
          maximum: pageSize,
          description: 'Optional smaller page in UTF-16 code units.',
        },
      },
      required: ['run_id'],
      additionalProperties: false,
    },
  },
]

interface HistoryRecord {
  event: number
  kind: string
  text: string
  tool?: string
  call_id?: string
  output?: ToolOutputReference
}

/** Event zero is the original prompt. Journal indexes remain stable across restarts and Chat edits. */
function* records(run: Run): Generator<HistoryRecord> {
  yield { event: 0, kind: 'user', text: run.prompt }
  const tools = new Map<string, string>()
  for (const [index, entry] of run.events.entries()) {
    const event = index + 1
    if (entry.kind === 'request') {
      for (const call of entry.calls) tools.set(call.id, call.name)
      // Do not index earlier lookups recursively as new evidence.
      const calls = entry.calls.filter(({ name }) => name !== searchName && name !== readName)
      if (calls.length)
        yield {
          event,
          kind: entry.kind,
          tool: calls.map((call) => call.name).join(' '),
          text: JSON.stringify({ text: entry.text, calls }),
        }
    } else if (entry.kind === 'result') {
      const tool = tools.get(entry.id)
      if (tool !== searchName && tool !== readName)
        yield {
          event,
          kind: entry.failed ? 'error' : 'result',
          tool,
          call_id: entry.id,
          text: entry.text,
          output: entry.output,
        }
    } else if (entry.kind === 'work-summary') {
      yield { event, kind: entry.kind, text: entry.summary }
    } else if (entry.kind === 'answer' || entry.kind === 'follow-up' || entry.kind === 'brief') {
      yield { event, kind: entry.kind, text: entry.text }
    }
  }
}

function position(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function badArguments(): never {
  throw new LocalizedError({ code: 'TOOL_HISTORY_ARGUMENTS' })
}

function recordText(record: HistoryRecord, offset: number, length: number, outputs?: StoredOutputs) {
  return record.output && !record.output.inline && outputs
    ? outputs.text(record.output, offset, length)
    : record.text.slice(offset, offset + length)
}

function matchOffset(
  record: HistoryRecord,
  pattern: RegExp | undefined,
  needle: string,
  outputs?: StoredOutputs,
) {
  if (!pattern) return 0
  if (!record.output || record.output.inline || !outputs) return record.text.search(pattern)
  const window = 32_768
  for (let offset = 0; offset < record.output.length; offset += window) {
    const match = outputs.text(record.output, offset, window + needle.length).search(pattern)
    if (match >= 0) return offset + match
  }
  return -1
}

function search(
  view: HistoryView,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  outputs?: StoredOutputs,
) {
  const { query = '', order = 'newest', scope, skip = 0 } = args
  if (
    typeof query !== 'string' ||
    !position(skip) ||
    (order !== 'newest' && order !== 'oldest') ||
    (scope !== undefined && scope !== 'current' && scope !== 'source')
  )
    badArguments()
  const needle = query.trim()
  const pattern = needle ? new RegExp(needle.replace(/[|\\{}()[\]^$+*?.]/gu, '\\$&'), 'iu') : undefined
  const hits = []
  let skipped = 0
  const scopes = order === 'oldest' ? (['source', 'current'] as const) : (['current', 'source'] as const)
  for (const origin of scopes) {
    if (scope && scope !== origin) continue
    const runs = view[origin]
    for (const run of order === 'oldest' ? runs : runs.toReversed()) {
      signal?.throwIfAborted()
      const entries = records(run)
      for (const record of order === 'oldest' ? entries : Array.from(entries).reverse()) {
        const { event, kind, tool, call_id, output } = record
        const match = matchOffset(record, pattern, needle, outputs)
        if (match < 0 && !(tool && pattern?.test(tool)) && call_id !== needle) continue
        if (skipped++ < skip) continue
        if (hits.length === maxHits) return { hits, next_skip: skip + hits.length }
        const offset = Math.max(0, match - 60)
        hits.push({
          scope: origin,
          run_id: run.id,
          event,
          kind,
          tool,
          call_id,
          offset,
          excerpt: recordText(record, offset, snippetSize, outputs),
          ...(output && { ref: output.id, images: output.images }),
        })
      }
    }
  }
  return { hits }
}

/** Exposes paged journal text from the bound conversation and its pinned handoff only. */
export function createHistoryTools(load: () => HistoryView, outputs?: StoredOutputs): ToolService {
  return {
    catalog,
    async execute(call, signal, _change, reportImages) {
      signal?.throwIfAborted()
      const args: unknown = JSON.parse(call.args)
      if (!args || typeof args !== 'object' || Array.isArray(args)) badArguments()
      const view = load()
      if (call.name === searchName) return JSON.stringify(search(view, { ...args }, signal, outputs))
      if (call.name !== readName) throw new LocalizedError({ code: 'TOOL_UNKNOWN' })
      const offset = 'offset' in args ? args.offset : 0
      const length = 'length' in args ? args.length : pageSize
      if (
        !('run_id' in args) ||
        typeof args.run_id !== 'string' ||
        Object.hasOwn(args, 'event') === Object.hasOwn(args, 'ref') ||
        ('event' in args && !position(args.event)) ||
        ('ref' in args && typeof args.ref !== 'string') ||
        ('image' in args && (!position(args.image) || args.image < 1)) ||
        !position(offset) ||
        !position(length) ||
        length < 1 ||
        length > pageSize
      )
        badArguments()
      const run =
        view.current.find(({ id }) => id === args.run_id) ?? view.source.find(({ id }) => id === args.run_id)
      if (run) {
        for (const record of records(run)) {
          if (
            'event' in args
              ? record.event !== args.event
              : !record.output || record.output.id !== ('ref' in args && args.ref)
          )
            continue
          const size = record.output?.length ?? record.text.length
          if (offset > size) badArguments()
          if ('image' in args) {
            const index = args.image
            if (!position(index) || !record.output || index > record.output.images.length || !outputs)
              badArguments()
            reportImages?.([outputs.image(record.output, index)])
          }
          const text = recordText(record, offset, length, outputs)
          const next = offset + text.length
          return JSON.stringify({
            ...record,
            run_id: run.id,
            offset,
            text,
            next_offset: next < size ? next : undefined,
          })
        }
      }
      throw new LocalizedError({ code: 'TOOL_HISTORY_NOT_FOUND' })
    },
  }
}
