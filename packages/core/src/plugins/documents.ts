import { LocalizedError, messageText, type WorkFileChange } from '@lohu/protocol'
import { createTwoFilesPatch } from 'diff'
import { constants, type BigIntStats } from 'node:fs'
import { access, chmod, link, lstat, mkdtemp, open, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { ToolDescription } from '../contracts.ts'
import { visibleWorkspaceEntry } from './tools.ts'
import { grantedFileLocation } from '../work-permissions.ts'
import { decodeWorkspaceText, validateWorkspaceText, writableTextBytes } from './text-files.ts'

const pathProperty = { type: 'string', description: '工作区内的相对文件路径，例如 assets/mark.svg' }

export const createDocument: ToolDescription = {
  name: 'create_document',
  description: messageText({ code: 'TOOL_CREATE_DOCUMENT' }),
  descriptionMessage: { code: 'TOOL_CREATE_DOCUMENT' },
  parameters: {
    type: 'object',
    properties: { path: pathProperty, content: { type: 'string', description: '完整的 UTF-8 文件内容' } },
    required: ['path', 'content'],
    additionalProperties: false,
  },
}

export const editFile: ToolDescription = {
  name: 'edit_file',
  description: messageText({ code: 'TOOL_EDIT_FILE' }),
  descriptionMessage: { code: 'TOOL_EDIT_FILE' },
  parameters: {
    type: 'object',
    properties: {
      path: pathProperty,
      old_text: { type: 'string', description: '从原文件读取的文本，须精确且只匹配一次，可包含多行。' },
      after_line: {
        type: 'integer',
        minimum: 0,
        description: 'Insert new_text after this line (0 for the start), instead of old_text.',
      },
      new_text: { type: 'string', description: '替换后的文本。空字符串表示删除匹配段落。' },
    },
    required: ['path', 'new_text'],
    additionalProperties: false,
  },
}

export async function requireRealDirectory(folder: string) {
  if ((await realpath(folder).catch(() => undefined)) !== folder)
    throw new LocalizedError({ code: 'DOCUMENT_REAL_DIRECTORY_REQUIRED' })
}

export async function workspaceFileTarget(
  directory: string,
  filename: string,
  extraRoots?: readonly string[],
  allowMissingParent = false,
) {
  const location =
    extraRoots && isAbsolute(filename) ? await grantedFileLocation(filename, extraRoots) : undefined
  const path = (location?.path ?? filename).replace(/^\.\//, '')
  if (
    isAbsolute(path) ||
    /[:\\]/.test(path) ||
    Array.from(path).some((char) => char < ' ') ||
    !path.split('/').every((part) => part && visibleWorkspaceEntry(part))
  )
    throw new LocalizedError({ code: 'DOCUMENT_PATH_INVALID' })
  // The runtime binds canonical roots. Re-resolving a replaced grant could follow a link elsewhere.
  const root = location?.directory ?? (extraRoots ? directory : await realpath(directory))
  const folder = resolve(root, dirname(path))
  if (!allowMissingParent) await requireRealDirectory(folder)
  const target = join(folder, basename(path))
  return { path: location ? target : path, folder, target, root }
}

/** Stages changes on the destination filesystem before publishing them. */
async function publishTextFile(
  folder: string,
  text: string,
  signal: AbortSignal | undefined,
  publish: (draft: string) => Promise<void>,
) {
  if (Buffer.byteLength(text) > writableTextBytes) throw new LocalizedError({ code: 'DOCUMENT_TOO_LARGE' })
  validateWorkspaceText(text)
  signal?.throwIfAborted()
  const staging = await mkdtemp(join(folder, '.lohu-'))
  try {
    const draft = join(staging, 'document')
    await writeFile(draft, text, { encoding: 'utf8', signal })
    await requireRealDirectory(folder)
    signal?.throwIfAborted()
    await publish(draft)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

type ReportChange = (change: WorkFileChange) => void

/** Creates a UTF-8 file atomically and reports its contents once published. */
export async function writeDocument(
  directory: string,
  json: string,
  signal?: AbortSignal,
  reportChange?: ReportChange,
  extraRoots?: readonly string[],
) {
  const args: unknown = JSON.parse(json)
  if (
    !args ||
    typeof args !== 'object' ||
    !('path' in args) ||
    typeof args.path !== 'string' ||
    !('content' in args) ||
    typeof args.content !== 'string' ||
    !args.content.trim()
  )
    throw new LocalizedError({ code: 'DOCUMENT_CONTENT_REQUIRED' })
  const { path, folder, target } = await workspaceFileTarget(directory, args.path, extraRoots)
  await publishTextFile(folder, args.content, signal, async (draft) => {
    try {
      await link(draft, target)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
        throw new LocalizedError({ code: 'DOCUMENT_ALREADY_EXISTS' })
      throw new LocalizedError({ code: 'DOCUMENT_CREATE_FAILED' })
    }
  })
  reportChange?.({ operation: 'create', path, content: args.content })
  return path
}

export const documentChanges = new Set<string>()

export function sameRevision(expected: BigIntStats, actual: BigIntStats | undefined) {
  return (
    actual?.isFile() &&
    expected.dev === actual.dev &&
    expected.ino === actual.ino &&
    expected.size === actual.size &&
    expected.mtimeNs === actual.mtimeNs &&
    expected.ctimeNs === actual.ctimeNs
  )
}

/** Reads the exact bounded revision that the edit will replace. */
export async function readRevision(path: string, revision: BigIntStats, signal?: AbortSignal) {
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    if (!sameRevision(revision, await handle.stat({ bigint: true })))
      throw new LocalizedError({ code: 'DOCUMENT_CHANGED' })
    const bytes = Buffer.alloc(Number(revision.size) + 1)
    let length = 0
    while (length < bytes.length) {
      signal?.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, null)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length !== Number(revision.size)) throw new LocalizedError({ code: 'DOCUMENT_CHANGED' })
    return decodeWorkspaceText(bytes.subarray(0, length))
  } finally {
    await handle.close()
  }
}

/** Replaces a unique text span and publishes the edit only if the original revision still matches. */
export async function editTextFile(
  directory: string,
  json: string,
  signal?: AbortSignal,
  reportChange?: ReportChange,
  extraRoots?: readonly string[],
  checkRead?: (path: string, revision: BigIntStats) => void,
) {
  const args: unknown = JSON.parse(json)
  if (
    !args ||
    typeof args !== 'object' ||
    !('path' in args) ||
    typeof args.path !== 'string' ||
    !('new_text' in args) ||
    typeof args.new_text !== 'string'
  )
    throw new LocalizedError({ code: 'DOCUMENT_EDIT_INVALID' })
  const before = 'old_text' in args ? args.old_text : undefined
  const afterLine = 'after_line' in args ? args.after_line : undefined
  const after = args.new_text
  if (
    afterLine === undefined
      ? typeof before !== 'string' || !before
      : before !== undefined ||
        typeof afterLine !== 'number' ||
        !Number.isSafeInteger(afterLine) ||
        afterLine < 0 ||
        !after
  )
    throw new LocalizedError({ code: 'DOCUMENT_EDIT_INVALID' })
  if (before === after) throw new LocalizedError({ code: 'DOCUMENT_EDIT_IDENTICAL' })
  const { path, folder, target } = await workspaceFileTarget(directory, args.path, extraRoots)
  if (documentChanges.has(target)) throw new LocalizedError({ code: 'DOCUMENT_EDIT_BUSY' })
  documentChanges.add(target)
  try {
    signal?.throwIfAborted()
    const revision = await lstat(target, { bigint: true }).catch(() => undefined)
    if (!revision?.isFile()) throw new LocalizedError({ code: 'DOCUMENT_REGULAR_FILE_REQUIRED' })
    checkRead?.(target, revision)
    if (revision.size > BigInt(writableTextBytes)) throw new LocalizedError({ code: 'DOCUMENT_TOO_LARGE' })
    await access(target, constants.W_OK)
    const text = await readRevision(target, revision, signal)
    let revised: string
    if (typeof before === 'string') {
      const index = text.indexOf(before)
      if (index < 0) throw new LocalizedError({ code: 'DOCUMENT_MATCH_NOT_FOUND' })
      if (text.indexOf(before, index + 1) >= 0)
        throw new LocalizedError({ code: 'DOCUMENT_MATCH_NOT_UNIQUE' })
      revised = text.slice(0, index) + after + text.slice(index + before.length)
    } else {
      const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
      if (typeof afterLine !== 'number' || afterLine > lines.length)
        throw new LocalizedError({ code: 'TOOL_LINE_OUTSIDE_FILE' })
      const end = text.includes('\r\n') ? '\r\n' : '\n'
      const prefix = lines.slice(0, afterLine).join('')
      const suffix = lines.slice(afterLine).join('')
      revised =
        prefix +
        (prefix && !prefix.endsWith('\n') ? end : '') +
        after +
        (!after.endsWith('\n') && (suffix || text.endsWith('\n')) ? end : '') +
        suffix
    }
    await publishTextFile(folder, revised, signal, async (draft) => {
      await chmod(draft, Number(revision.mode & 0o777n))
      await requireRealDirectory(folder)
      if (!sameRevision(revision, await lstat(target, { bigint: true }).catch(() => undefined)))
        throw new LocalizedError({ code: 'DOCUMENT_CHANGED' })
      signal?.throwIfAborted()
      await rename(draft, target)
    })
    if (reportChange) {
      // Large rewrites still get a content snapshot if the line diff exceeds its work limit.
      const patch = createTwoFilesPatch(path, path, text, revised, undefined, undefined, {
        context: 3,
        maxEditLength: 4_000,
        timeout: 75,
      })
      reportChange({ operation: 'edit', path, content: revised, patch })
    }
    return path
  } finally {
    documentChanges.delete(target)
  }
}
