import {
  constants,
  linkSync,
  lstatSync,
  realpathSync,
  renameSync,
  unlinkSync,
  type BigIntStats,
} from 'node:fs'
import { access, chmod, lstat, mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { LocalizedError, messageText, type WorkFileChange } from '@lohu/protocol'
import type { ToolDescription } from '../contracts.ts'
import {
  documentChanges,
  readRevision,
  requireRealDirectory,
  sameRevision,
  workspaceFileTarget,
} from './documents.ts'
import { validateWorkspaceText, writableTextBytes } from './text-files.ts'

export const patchDefinition: ToolDescription = {
  name: 'apply_patch',
  description: messageText({ code: 'TOOL_APPLY_PATCH' }),
  descriptionMessage: { code: 'TOOL_APPLY_PATCH' },
  parameters: {
    type: 'object',
    properties: {
      input: {
        type: 'string',
        description:
          'Start with *** Begin Patch and end with *** End Patch. Use *** Add File: path with + lines, *** Delete File: path, or *** Update File: path with optional *** Move to: path. Start hunks with @@ or @@ anchor, use space for context, - and + for changes. *** End of File anchors the last hunk.',
      },
    },
    required: ['input'],
    additionalProperties: false,
  },
}

type Hunk = { anchor: string; lines: string[]; end?: boolean }
type Edit = {
  path: string
  operation: 'create' | 'edit' | 'delete'
  move?: string
  lines: string[]
  hunks: Hunk[]
}
function invalid(): never {
  throw new LocalizedError({ code: 'PATCH_INVALID' })
}
export function parseFilePatch(json: string): Edit[] {
  const input: unknown = JSON.parse(json)?.input
  if (typeof input !== 'string' || Buffer.byteLength(input) > 1024 * 1024) return invalid()
  const lines = input.replaceAll('\r\n', '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  if (lines.shift() !== '*** Begin Patch' || lines.pop() !== '*** End Patch') return invalid()
  const edits: Edit[] = []
  let edit: Edit | undefined
  let hunk: Hunk | undefined
  for (const line of lines) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line)
    if (header) {
      edit = {
        path: header[2],
        operation: header[1] === 'Add' ? 'create' : header[1] === 'Update' ? 'edit' : 'delete',
        lines: [],
        hunks: [],
      }
      edits.push(edit)
      hunk = undefined
    } else if (!edit) return invalid()
    else if (edit.operation === 'create' && line.startsWith('+')) edit.lines.push(line.slice(1))
    else if (edit.operation !== 'edit') return invalid()
    else if (line.startsWith('*** Move to: ') && !edit.move && !hunk) edit.move = line.slice(13)
    else if (line === '@@' || line.startsWith('@@ ')) {
      hunk = { anchor: line.slice(3), lines: [] }
      edit.hunks.push(hunk)
    } else if (line === '*** End of File' && hunk) hunk.end = true
    else if (/^[ +-]/.test(line) && !hunk?.end) {
      if (!hunk) {
        hunk = { anchor: '', lines: [] }
        edit.hunks.push(hunk)
      }
      hunk.lines.push(line)
    } else return invalid()
  }
  if (
    !edits.length ||
    edits.length > 100 ||
    edits.some((e) => e.operation === 'edit' && !e.move && !e.hunks.length)
  )
    return invalid()
  return edits
}

function applyHunks(source: string, hunks: Hunk[]) {
  const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const eol = source.match(/\r?\n/)?.[0] ?? '\n'
  const plain = (value: string) => value.replace(/\r?\n$/, '')
  const output: string[] = []
  let from = 0
  for (const hunk of hunks) {
    const context = hunk.lines.filter((l) => l[0] !== '+').map((l) => l.slice(1))
    if (!hunk.lines.some((l) => l[0] === '+' || l[0] === '-')) return invalid()
    let start = from
    if (hunk.anchor) {
      const anchor = lines.findIndex((l, i) => i >= from && plain(l) === hunk.anchor)
      if (anchor < 0) throw new LocalizedError({ code: 'DOCUMENT_MATCH_NOT_FOUND' })
      start = anchor + 1
    }
    if (hunk.end) start = lines.length - context.length
    let at = -1
    if (!context.length) at = hunk.anchor || hunk.end ? start : lines.length
    else
      for (let i = start; i >= from && i + context.length <= lines.length; i++) {
        if (!context.every((value, n) => value === plain(lines[i + n]))) continue
        if (at >= 0) throw new LocalizedError({ code: 'DOCUMENT_MATCH_NOT_UNIQUE' })
        at = i
        if (hunk.end || hunk.anchor) break
      }
    if (at < from) throw new LocalizedError({ code: 'DOCUMENT_MATCH_NOT_FOUND' })
    for (let i = from; i < at; i++) output.push(lines[i])
    from = at
    for (const line of hunk.lines) {
      if (line[0] === ' ') output.push(lines[from++])
      else if (line[0] === '-') from++
      else output.push(line.slice(1) + eol)
    }
  }
  const result = output.concat(lines.slice(from))
  return result
    .map((line, i) => {
      if (i + 1 < result.length && !line.endsWith('\n')) return line + eol
      if (i === result.length - 1 && source && !source.endsWith('\n')) return plain(line)
      return line
    })
    .join('')
}

type Location = Awaited<ReturnType<typeof workspaceFileTarget>>
type Change = Location & {
  before?: BigIntStats
  prior: string
  next: string | null
  stage: string
  published?: BigIntStats
}

function checkRevision(change: Change, expected: BigIntStats | undefined) {
  if (realpathSync(change.folder) !== change.folder)
    throw new LocalizedError({ code: 'DOCUMENT_REAL_DIRECTORY_REQUIRED' })
  const now = lstatSync(change.target, { bigint: true, throwIfNoEntry: false })
  if (expected ? !sameRevision(expected, now) : !!now) throw new LocalizedError({ code: 'DOCUMENT_CHANGED' })
}

/** Preflight all hunks before publication. Roll back only revisions this patch still owns. */
export async function applyFilePatch(
  directory: string,
  json: string,
  signal?: AbortSignal,
  report?: (change: WorkFileChange) => void,
  roots?: readonly string[],
  checkRead?: (path: string, revision: BigIntStats) => void,
) {
  const changes: Change[] = []
  const locks = new Set<string>()
  const stages: string[] = []
  const directories: string[] = []
  const published: Change[] = []
  let file = ''
  let committed = false
  async function prepare(path: string, create: boolean) {
    file = path
    signal?.throwIfAborted()
    const location = await workspaceFileTarget(directory, path, roots, create)
    if (documentChanges.has(location.target)) throw new LocalizedError({ code: 'DOCUMENT_EDIT_BUSY' })
    documentChanges.add(location.target)
    locks.add(location.target)
    if (create) {
      let parent = location.root
      await requireRealDirectory(parent)
      for (const part of relative(parent, location.folder).split(sep).filter(Boolean)) {
        parent = join(parent, part)
        try {
          await mkdir(parent)
          directories.push(parent)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
        await requireRealDirectory(parent)
      }
    }
    const before = await lstat(location.target, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
    if (create && before) throw new LocalizedError({ code: 'DOCUMENT_ALREADY_EXISTS' })
    let prior = ''
    if (!create) {
      if (!before?.isFile()) throw new LocalizedError({ code: 'DOCUMENT_REGULAR_FILE_REQUIRED' })
      if (before.size > BigInt(writableTextBytes)) throw new LocalizedError({ code: 'DOCUMENT_TOO_LARGE' })
      checkRead?.(location.target, before)
      await access(location.target, constants.W_OK)
      prior = await readRevision(location.target, before, signal)
    }
    const stage = await mkdtemp(join(location.folder, '.lohu-patch-'))
    stages.push(stage)
    const change: Change = { ...location, before, prior, stage, next: null }
    changes.push(change)
    return change
  }
  try {
    for (const edit of parseFilePatch(json)) {
      const change = await prepare(edit.path, edit.operation === 'create')
      if (edit.operation === 'delete') continue
      const text =
        edit.operation === 'create'
          ? edit.lines.join('\n') + (edit.lines.length ? '\n' : '')
          : applyHunks(change.prior, edit.hunks)
      const dest = edit.move ? await prepare(edit.move, true) : change
      validateWorkspaceText(text)
      if (Buffer.byteLength(text) > writableTextBytes)
        throw new LocalizedError({ code: 'DOCUMENT_TOO_LARGE' })
      dest.next = text
      await writeFile(join(dest.stage, 'new'), text, { signal })
      if (change.before) await chmod(join(dest.stage, 'new'), Number(change.before.mode & 0o777n))
    }
    for (const change of changes) {
      file = change.path
      checkRevision(change, change.before)
      if (change.before) {
        await writeFile(join(change.stage, 'old'), change.prior, { signal })
        await chmod(join(change.stage, 'old'), Number(change.before.mode & 0o777n))
      }
    }
    signal?.throwIfAborted()
    for (const change of changes) {
      file = change.path
      checkRevision(change, change.before)
      if (change.next === null) unlinkSync(change.target)
      else if (change.before) renameSync(join(change.stage, 'new'), change.target)
      else linkSync(join(change.stage, 'new'), change.target)
      published.push(change)
      if (change.next !== null) change.published = lstatSync(change.target, { bigint: true })
    }
    committed = true
    for (const change of changes) {
      const operation = change.next === null ? 'delete' : change.before ? 'edit' : 'create'
      report?.({
        path: change.path,
        content: change.next ?? '',
        operation,
        ...(operation !== 'create' && {
          patch: createTwoFilesPatch(
            change.path,
            change.path,
            change.prior,
            change.next ?? '',
            undefined,
            undefined,
            { context: 3, timeout: 75, maxEditLength: 4000 },
          ),
        }),
      })
    }
    return changes.map((c) => c.path).join('\n')
  } catch (error) {
    const unresolved: string[] = []
    if (!committed)
      for (const change of published.reverse()) {
        try {
          checkRevision(change, change.published)
          if (!change.before) unlinkSync(change.target)
          else if (change.next === null) linkSync(join(change.stage, 'old'), change.target)
          else renameSync(join(change.stage, 'old'), change.target)
        } catch {
          unresolved.push(change.path)
        }
      }
    if (unresolved.length)
      throw new LocalizedError({ code: 'PATCH_ROLLBACK', params: { paths: unresolved.join(', ') } })
    if (!file) throw error
    const detail =
      error instanceof LocalizedError && error.notice
        ? error.notice
        : error instanceof Error
          ? error.message
          : String(error)
    throw new LocalizedError({ code: 'PATCH_FILE_ERROR', params: { path: file, detail } })
  } finally {
    for (const path of locks) documentChanges.delete(path)
    for (const path of stages) {
      if (
        await requireRealDirectory(path).then(
          () => true,
          () => false,
        )
      )
        await rm(path, { recursive: true, force: true })
    }
    if (!committed)
      for (const path of directories.reverse()) {
        if (
          await requireRealDirectory(path).then(
            () => true,
            () => false,
          )
        )
          await rmdir(path).catch(() => undefined)
      }
  }
}
