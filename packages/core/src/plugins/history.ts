import { LocalizedError, messageText, type Run } from '@lohu/protocol'
import type { ToolService } from '../contracts.ts'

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
      required: ['run_id', 'event'],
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
        yield { event, kind: entry.failed ? 'error' : 'result', tool, call_id: entry.id, text: entry.text }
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

function search(view: HistoryView, args: Record<string, unknown>, signal?: AbortSignal) {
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
      for (const { event, kind, tool, call_id, text } of order === 'oldest'
        ? entries
        : Array.from(entries).reverse()) {
        const match = pattern ? text.search(pattern) : 0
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
          excerpt: text.slice(offset, offset + snippetSize),
        })
      }
    }
  }
  return { hits }
}

/** Exposes paged journal text from the bound conversation and its pinned handoff only. */
export function createHistoryTools(load: () => HistoryView): ToolService {
  return {
    catalog,
    async execute(call, signal) {
      signal?.throwIfAborted()
      const args: unknown = JSON.parse(call.args)
      if (!args || typeof args !== 'object' || Array.isArray(args)) badArguments()
      const view = load()
      if (call.name === searchName) return JSON.stringify(search(view, { ...args }, signal))
      if (call.name !== readName) throw new LocalizedError({ code: 'TOOL_UNKNOWN' })
      const offset = 'offset' in args ? args.offset : 0
      const length = 'length' in args ? args.length : pageSize
      if (
        !('run_id' in args) ||
        typeof args.run_id !== 'string' ||
        !('event' in args) ||
        !position(args.event) ||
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
          if (record.event !== args.event) continue
          if (offset > record.text.length) badArguments()
          const text = record.text.slice(offset, offset + length)
          const next = offset + text.length
          return JSON.stringify({
            ...record,
            run_id: run.id,
            offset,
            text,
            next_offset: next < record.text.length ? next : undefined,
          })
        }
      }
      throw new LocalizedError({ code: 'TOOL_HISTORY_NOT_FOUND' })
    },
  }
}
