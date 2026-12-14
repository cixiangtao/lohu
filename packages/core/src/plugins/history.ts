import {
  LocalizedError,
  messageText,
  type Run,
  type ToolOutputReference,
  type WorkspaceHistoryResults,
} from '@lohu/protocol'
import { scheduler } from 'node:timers/promises'
import type { HistoryRecords, ProjectHistory, ToolService, StoredOutputs } from '../contracts.ts'

interface HistoryView {
  current: readonly Run[]
  source: readonly Run[]
}

const maxHits = 6
const snippetSize = 240
const pageSize = 2_000
const searchName = 'search_history'
const readName = 'read_history'

const listName = 'list_sessions'
const historyTools = new Set([searchName, readName, listName])

function catalog(withProject: boolean): ToolService['catalog'] {
  const searchCode = withProject ? 'TOOL_SEARCH_PROJECT_HISTORY' : 'TOOL_SEARCH_HISTORY'
  const sessionFilter = withProject
    ? { session_id: { type: 'string', description: 'Session ID from a workspace hit or list_sessions.' } }
    : {}
  return [
    {
      name: searchName,
      description: messageText({ code: searchCode }),
      descriptionMessage: { code: searchCode },
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Literal text, tool name or call ID. Omit to browse.' },
          order: { type: 'string', enum: ['oldest', 'newest'], description: 'Defaults to newest.' },
          scope: {
            type: 'string',
            enum: withProject ? ['current', 'source', 'workspace'] : ['current', 'source'],
            description: withProject
              ? 'Defaults to current conversation and pinned source. Use workspace explicitly to search other sessions in this directory.'
              : 'Omit to search both current conversation and pinned source.',
          },
          ...sessionFilter,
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
          ...sessionFilter,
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
    ...(withProject
      ? [
          {
            name: listName,
            description: messageText({ code: 'TOOL_LIST_SESSIONS' }),
            descriptionMessage: { code: 'TOOL_LIST_SESSIONS' as const },
            parameters: {
              type: 'object',
              properties: {
                parent_session_id: {
                  type: 'string',
                  description: 'List only Work tasks handed off by this Chat.',
                },
                skip: { type: 'integer', minimum: 0 },
              },
              additionalProperties: false,
            },
          },
        ]
      : []),
  ]
}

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
      const calls = entry.calls.filter(({ name }) => !historyTools.has(name))
      if (calls.length)
        yield {
          event,
          kind: entry.kind,
          tool: calls.map((call) => call.name).join(' '),
          text: JSON.stringify({ text: entry.text, calls }),
        }
    } else if (entry.kind === 'result') {
      const tool = tools.get(entry.id)
      if (!tool || !historyTools.has(tool))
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

type Order = 'oldest' | 'newest'
type SearchRun<L extends object> = { run: Run; location: L }

function* sessionRuns(view: HistoryView, order: Order, scope?: 'current' | 'source') {
  const scopes = order === 'oldest' ? (['source', 'current'] as const) : (['current', 'source'] as const)
  for (const origin of scopes) {
    if (scope && scope !== origin) continue
    const runs = view[origin]
    for (const run of order === 'oldest' ? runs : runs.toReversed())
      yield { run, location: { scope: origin } }
  }
}

async function search<L extends object>(
  runs: Iterable<SearchRun<L>>,
  query: string,
  skip: number,
  order: Order,
  outputs?: StoredOutputs,
  signal?: AbortSignal,
) {
  if (typeof query !== 'string' || query.length > 8000 || !position(skip)) badArguments()
  const needle = query.trim()
  const pattern = needle ? new RegExp(needle.replace(/[|\\{}()[\]^$+*?.]/gu, '\\$&'), 'iu') : undefined
  const hits = []
  let skipped = 0
  let scanned = 0
  for (const { run, location } of runs) {
    const entries = records(run)
    for (const record of order === 'oldest' ? entries : Array.from(entries).reverse()) {
      if (++scanned % 32 === 0) await scheduler.yield()
      signal?.throwIfAborted()
      const { event, kind, tool, call_id, output } = record
      const match = matchOffset(record, pattern, needle, outputs)
      if (match < 0 && !(tool && pattern?.test(tool)) && call_id !== needle) continue
      if (skipped++ < skip) continue
      if (hits.length === maxHits) return { hits, next_skip: skip + hits.length }
      const offset = Math.max(0, match - 60)
      hits.push({
        ...location,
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
  return { hits }
}

export async function searchProjectHistory(
  project: HistoryRecords,
  query: string,
  skip: number,
  outputs?: StoredOutputs,
  signal?: AbortSignal,
  order: Order = 'newest',
  sessionId?: string,
): Promise<WorkspaceHistoryResults> {
  function* peers() {
    for (const { run, session } of project.runs(order, sessionId))
      yield {
        run,
        location: {
          ...('workspace' in project && { scope: 'workspace' as const }),
          session_id: session.session_id,
          mode: session.mode,
          title: session.title,
        },
      }
  }
  const result = await search(peers(), query, skip, order, outputs, signal)
  return skip ? { ...result, previous_skip: Math.max(0, skip - maxHits) } : result
}

function readRecord(
  run: Run | undefined,
  args: Record<string, unknown>,
  outputs?: StoredOutputs,
  reportImages?: Parameters<ToolService['execute']>[3],
) {
  const { offset = 0, length = pageSize, event, ref, image } = args
  if (
    typeof args.run_id !== 'string' ||
    (event === undefined) === (ref === undefined) ||
    (event !== undefined && !position(event)) ||
    (ref !== undefined && typeof ref !== 'string') ||
    (image !== undefined && (!position(image) || image < 1)) ||
    !position(offset) ||
    !position(length) ||
    length < 1 ||
    length > pageSize
  )
    badArguments()
  if (run) {
    for (const record of records(run)) {
      if (event !== undefined ? record.event !== event : !record.output || record.output.id !== ref) continue
      const size = record.output?.length ?? record.text.length
      if (offset > size) badArguments()
      if (image !== undefined) {
        if (!record.output || image > record.output.images.length || !outputs) badArguments()
        reportImages?.([outputs.image(record.output, image)])
      }
      const text = recordText(record, offset, length, outputs)
      const next = offset + text.length
      return { ...record, run_id: run.id, offset, text, next_offset: next < size ? next : undefined }
    }
  }
  throw new LocalizedError({ code: 'TOOL_HISTORY_NOT_FOUND' })
}

export function readProjectHistory(
  project: HistoryRecords,
  sessionId: string,
  runId: string,
  event: number,
  offset: number,
  outputs?: StoredOutputs,
) {
  const page = readRecord(project.read(sessionId, runId), { run_id: runId, event, offset }, outputs)
  return {
    text: page.text,
    offset,
    previous_offset: offset ? Math.max(0, offset - pageSize) : undefined,
    next_offset: page.next_offset,
  }
}

export function createHistoryTools(
  load: () => HistoryView,
  outputs?: StoredOutputs,
  loadProject?: () => ProjectHistory | undefined,
): ToolService {
  return {
    readOnly: true,
    catalog: catalog(Boolean(loadProject)),
    async execute(call, signal, _change, reportImages) {
      signal?.throwIfAborted()
      const input: unknown = JSON.parse(call.args)
      if (!input || typeof input !== 'object' || Array.isArray(input)) badArguments()
      const args = input as Record<string, unknown>
      const { session_id, scope, skip = 0, order = 'newest', query = '' } = args
      if (session_id !== undefined && (!loadProject || typeof session_id !== 'string')) badArguments()
      if (call.name === listName && loadProject) {
        const project = loadProject()
        const parent = args.parent_session_id
        if (!project || !position(skip) || (parent !== undefined && typeof parent !== 'string'))
          badArguments()
        const sessions = project.list(skip, maxHits + 1, parent)
        return JSON.stringify({
          workspace: project.workspace,
          current_session_id: project.sessionId,
          sessions: sessions.slice(0, maxHits),
          next_skip: sessions.length > maxHits ? skip + maxHits : undefined,
        })
      }
      if (call.name === searchName) {
        if (typeof query !== 'string' || !position(skip) || (order !== 'newest' && order !== 'oldest'))
          badArguments()
        if (scope === 'workspace') {
          const project = loadProject?.()
          if (!project) badArguments()
          return JSON.stringify(
            await searchProjectHistory(project, query, skip, outputs, signal, order, session_id),
          )
        }
        if (session_id !== undefined || (scope !== undefined && scope !== 'current' && scope !== 'source'))
          badArguments()
        return JSON.stringify(
          await search(sessionRuns(load(), order, scope), query, skip, order, outputs, signal),
        )
      }
      if (call.name !== readName) throw new LocalizedError({ code: 'TOOL_UNKNOWN' })
      const { run_id } = args
      if (typeof run_id !== 'string') badArguments()
      let run: Run | undefined
      if (session_id === undefined) {
        const view = load()
        run = view.current.find(({ id }) => id === run_id) ?? view.source.find(({ id }) => id === run_id)
      } else {
        const project = loadProject?.()
        if (session_id === project?.sessionId) run = load().current.find(({ id }) => id === run_id)
        else if (session_id === project?.sourceId) run = load().source.find(({ id }) => id === run_id)
        else run = project?.read(session_id, run_id)
      }
      return JSON.stringify(readRecord(run, args, outputs, reportImages))
    },
  }
}
