import { LocalizedError, messageText } from '@lohu/protocol'
import type { Context } from 'cordis'
import { Script } from 'node:vm'
import { openWorkspaceFile } from './workspace-files.ts'
import { readWorkspaceImage } from './workspace-image.ts'
import { readdir, readFile, realpath, stat, type FileHandle } from 'node:fs/promises'
import { basename, resolve, relative, isAbsolute, join, posix, sep } from 'node:path'
import type { ToolService, ToolDescription } from '../contracts.ts'
import { decodeWorkspaceText, WorkspaceTextError } from './text-files.ts'
import { grantedFileLocation } from '../work-permissions.ts'

const pathProperty = { type: 'string', description: '工作区内的相对路径，根目录为 .' }
const parameters = {
  type: 'object',
  properties: { path: pathProperty },
  required: ['path'],
  additionalProperties: false,
}
const skipped = new Set(['node_modules', 'dist', 'build', 'coverage'])
/** Applies the shared visibility policy to one path segment. */
export const visibleWorkspaceEntry = (name: string) => !name.startsWith('.') && !skipped.has(name)
const textLimit = 32 * 1024
const rangeSourceLimit = 2 * 1024 * 1024
const rangeLineLimit = 200
const scanLimit = 2000
const searchByteBudget = scanLimit * textLimit
const catalog: ToolDescription[] = [
  {
    name: 'list_files',
    description: messageText({ code: 'TOOL_LIST_FILES' }),
    descriptionMessage: { code: 'TOOL_LIST_FILES' },
    parameters,
  },
  {
    name: 'find_files',
    description: messageText({ code: 'TOOL_FIND_FILES' }),
    descriptionMessage: { code: 'TOOL_FIND_FILES' },
    parameters: {
      ...parameters,
      properties: {
        path: pathProperty,
        cursor: { type: 'string', description: 'Continue listing from the cursor in the previous response.' },
        pattern: {
          type: 'string',
          description: '支持 *、? 和 **。例如 *.svg 匹配所有层级的文件名，src/**/*.ts 匹配指定路径。',
        },
      },
      required: ['path', 'pattern'],
    },
  },
  {
    name: 'read_file',
    description: messageText({ code: 'TOOL_READ_FILE' }),
    descriptionMessage: { code: 'TOOL_READ_FILE' },
    parameters: {
      ...parameters,
      properties: {
        path: pathProperty,
        start_line: { type: 'integer', minimum: 1, description: '从第几行开始，行号从 1 起算。' },
        line_count: {
          type: 'integer',
          minimum: 1,
          maximum: rangeLineLimit,
          description: '最多读取的行数，按行读取时默认 200。',
        },
      },
    },
  },
  {
    name: 'read_image',
    description: messageText({ code: 'TOOL_READ_IMAGE' }),
    descriptionMessage: { code: 'TOOL_READ_IMAGE' },
    parameters,
  },
  {
    name: 'search_text',
    description: messageText({ code: 'TOOL_SEARCH_TEXT' }),
    descriptionMessage: { code: 'TOOL_SEARCH_TEXT' },
    parameters: {
      ...parameters,
      properties: {
        path: pathProperty,
        query: { type: 'string' },
        regex: {
          type: 'boolean',
          description: 'Treat query as a regular expression. Default: literal, case insensitive.',
        },
        glob: {
          type: 'string',
          description: 'Filter filenames or relative paths, e.g. *.ts or src/**/*.md.',
        },
        cursor: {
          type: 'string',
          description: 'Continue the same search using the cursor returned by the previous page.',
        },
      },
      required: ['path', 'query'],
    },
  },
]

/** Walks visible files without following links. A null item signals the scan budget was exhausted. */
async function* workspaceFiles(directory: string, signal?: AbortSignal, skip = 0) {
  const dirs = [directory]
  let visited = 0
  while (dirs.length) {
    signal?.throwIfAborted()
    const here = dirs.pop()!
    const entries = await readdir(here, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      signal?.throwIfAborted()
      if (!visibleWorkspaceEntry(entry.name) || entry.isSymbolicLink()) continue
      if (++visited > skip + scanLimit) {
        yield null
        return
      }
      const path = join(here, entry.name)
      if (entry.isDirectory()) dirs.push(path)
      else if (entry.isFile() && visited > skip) yield { path, index: visited - 1 }
    }
  }
}

// End each window at a line boundary so cursors preserve UTF-8 and CRLF byte offsets.
async function searchWindow(file: FileHandle, size: number, start: number, signal?: AbortSignal) {
  const chunks: Buffer[] = []
  let offset = start
  while (offset < size) {
    signal?.throwIfAborted()
    const data = Buffer.allocUnsafe(Math.min(64 * 1024, size - offset))
    const { bytesRead } = await file.read(data, 0, data.length, offset)
    if (!bytesRead) break
    const chunk = data.subarray(0, bytesRead)
    offset += bytesRead
    const newline = chunk.lastIndexOf(10)
    if (newline >= 0 && offset < size) {
      chunks.push(chunk.subarray(0, newline + 1))
      break
    }
    chunks.push(chunk)
    if (offset - start > searchByteBudget) throw new LocalizedError({ code: 'TOOL_LINE_TOO_LARGE' })
  }
  return Buffer.concat(chunks)
}

const regexSearch = new Script('scan()')
async function search(
  root: string,
  directory: string,
  query: string,
  options: { regex: unknown; glob: unknown; cursor: unknown },
  signal?: AbortSignal,
) {
  if (typeof options.regex !== 'boolean') throw new LocalizedError({ code: 'SEARCH_OPTIONS_INVALID' })
  let regex: RegExp | undefined
  if (options.regex) {
    try {
      regex = new RegExp(query, 'iu')
    } catch {
      throw new LocalizedError({ code: 'SEARCH_REGEX_INVALID' })
    }
  }
  const glob = options.glob === undefined ? undefined : checkedGlob(options.glob)
  const cursor = options.cursor ?? '0:0:1'
  if (typeof cursor !== 'string' || !/^\d{1,12}:\d{1,15}:[1-9]\d{0,12}$/.test(cursor))
    throw new LocalizedError({ code: 'SEARCH_OPTIONS_INVALID' })
  const [entryIndex, byteOffset, firstLine] = cursor.split(':').map(Number)
  const term = query.toLowerCase()
  const hits: string[] = []
  let scanned = 0
  const page = (entry: number, offset = 0, line = 1) =>
    [...hits, `（本页已截断，继续搜索请传 cursor="${entry}:${offset}:${line}"。）`].join('\n')
  for await (const entry of workspaceFiles(directory, signal, entryIndex)) {
    if (!entry) return page(entryIndex + scanLimit)
    const { index, path } = entry
    if (glob && !matchesGlob(directory, path, glob)) continue
    const name = relative(root, path).split(sep).join('/')
    const { handle, size } = await openWorkspaceFile({ directory: root, extraRoots: [] }, name)
    let offset = index === entryIndex ? byteOffset : 0
    let lineNumber = index === entryIndex ? firstLine : 1
    try {
      while (offset < size) {
        if (scanned >= searchByteBudget) return page(index, offset, lineNumber)
        const bytes = await searchWindow(handle, size, offset, signal)
        if (!bytes.length) break
        const lines = decodeWorkspaceText(bytes).split('\n')
        if (lines.at(-1) === '') lines.pop()
        scanned += bytes.length
        const scan = () => {
          for (const raw of lines) {
            const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
            const at = regex ? (regex.exec(line)?.index ?? -1) : line.toLowerCase().indexOf(term)
            if (at >= 0) {
              const start = at < 200 ? 0 : at - 80
              hits.push(`${name}:${lineNumber} ${start ? '…' : ''}${line.slice(start, start + 240)}`)
            }
            offset += Buffer.byteLength(raw) + 1
            lineNumber++
            if (hits.length === 40) break
          }
        }
        if (regex) {
          try {
            regexSearch.runInNewContext({ scan }, { timeout: 250 })
          } catch (error) {
            if (
              error &&
              typeof error === 'object' &&
              'code' in error &&
              error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
            )
              throw new LocalizedError({ code: 'SEARCH_REGEX_TIMEOUT' })
            throw error
          }
        } else scan()
        if (hits.length === 40) return offset < size ? page(index, offset, lineNumber) : page(index + 1)
      }
    } catch (error) {
      if (!(error instanceof WorkspaceTextError)) throw error
    } finally {
      await handle.close()
    }
  }
  return hits.join('\n') || '未找到匹配文本。'
}

function checkedGlob(pattern: unknown) {
  const glob = typeof pattern === 'string' ? pattern.trim().replace(/^\.\//, '') : ''
  if (
    glob.length > 200 ||
    /[\\:[\]()!]/.test(glob) ||
    /[{}]/.test(glob.replace(/\{[\w.-]+(?:,[\w.-]+){1,15}\}/u, '')) ||
    (glob.match(/[*?]/g)?.length ?? 0) > 16 ||
    !glob.split('/').every((part) => part && visibleWorkspaceEntry(part))
  )
    throw new LocalizedError({ code: 'TOOL_PATTERN_REQUIRED' })

  return glob
}

function matchesGlob(directory: string, path: string, glob: string) {
  return posix.matchesGlob(
    glob.includes('/') ? relative(directory, path).split(sep).join('/') : basename(path),
    glob,
  )
}

async function findFiles(
  root: string,
  directory: string,
  pattern: unknown,
  cursor: unknown,
  signal?: AbortSignal,
) {
  const glob = checkedGlob(pattern)
  const start = cursor ?? '0'
  if (typeof start !== 'string' || !/^\d{1,12}$/.test(start))
    throw new LocalizedError({ code: 'SEARCH_OPTIONS_INVALID' })
  const matches: string[] = []
  const page = (next: number) => [...matches, `（本页已截断，继续查找请传 cursor="${next}"。）`].join('\n')
  for await (const entry of workspaceFiles(directory, signal, Number(start))) {
    if (!entry) return page(Number(start) + scanLimit)
    const { path } = entry
    if (!matchesGlob(directory, path, glob)) continue
    matches.push(relative(root, path).split(sep).join('/'))
    if (matches.length === 100) return page(entry.index + 1)
  }
  return matches.join('\n') || '未找到匹配文件。'
}

async function readTextFile(
  path: string,
  size: number,
  args: { start_line?: unknown; line_count?: unknown },
  signal?: AbortSignal,
) {
  const ranged = args.start_line !== undefined || args.line_count !== undefined
  const sizeLimit = ranged ? rangeSourceLimit : textLimit
  const sizeError = { code: ranged ? 'TOOL_RANGE_FILE_TOO_LARGE' : 'TOOL_FILE_TOO_LARGE' } as const
  if (size > sizeLimit) throw new LocalizedError(sizeError)
  const input = await readFile(path, { signal })
  if (input.length > sizeLimit) throw new LocalizedError(sizeError)
  const text = decodeWorkspaceText(input)
  if (!ranged) return text

  const { start_line: start = 1, line_count: count = rangeLineLimit } = args
  if (
    typeof start !== 'number' ||
    !Number.isSafeInteger(start) ||
    start < 1 ||
    typeof count !== 'number' ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > rangeLineLimit
  )
    throw new LocalizedError({ code: 'TOOL_LINE_RANGE_INVALID' })
  if (!text && start === 1) return text
  const lines = text.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  if (start > lines.length) throw new LocalizedError({ code: 'TOOL_LINE_OUTSIDE_FILE' })
  const result: string[] = []
  let resultBytes = 0
  for (const [offset, line] of lines.slice(start - 1, start - 1 + count).entries()) {
    const numbered = `${start + offset}: ${line}`
    resultBytes += Buffer.byteLength(numbered) + 1
    if (resultBytes > textLimit) {
      if (!result.length) throw new LocalizedError({ code: 'TOOL_LINE_TOO_LARGE' })
      break
    }
    result.push(numbered)
  }
  const nextLine = start + result.length
  if (nextLine <= lines.length) result.push(`（还有内容，可从第 ${nextLine} 行继续读取。）`)
  return result.join('\n')
}

/** Binds the built-in read tools to a canonical workspace directory for one run. */
export function createWorkspaceTools(
  workspace: string,
  extraRoots?: () => readonly string[],
  imageInput = false,
): ToolService {
  return {
    readOnly: true,
    catalog,
    async execute(call, signal, _reportChange, reportImages) {
      signal?.throwIfAborted()
      if (!catalog.some((tool) => tool.name === call.name)) throw new LocalizedError({ code: 'TOOL_UNKNOWN' })
      const args: unknown = JSON.parse(call.args)
      if (
        !args ||
        typeof args !== 'object' ||
        !('path' in args) ||
        typeof args.path !== 'string' ||
        !args.path ||
        (isAbsolute(args.path) && !extraRoots)
      )
        throw new LocalizedError({ code: 'TOOL_RELATIVE_PATH_REQUIRED' })
      if (call.name === 'read_image') {
        if (!imageInput || !reportImages) throw new LocalizedError({ code: 'WORKSPACE_IMAGE_MODEL' })
        const result = await readWorkspaceImage(
          { directory: workspace, extraRoots: extraRoots?.() ?? [] },
          args.path,
          signal,
        )
        reportImages([result.image])
        return JSON.stringify({ path: result.path, bytes: result.bytes, image: result.image.mimeType })
      }
      const location =
        isAbsolute(args.path) && extraRoots ? await grantedFileLocation(args.path, extraRoots()) : undefined
      const root = location?.directory ?? workspace
      const path = await realpath(resolve(root, location?.path ?? args.path)).catch(() => {
        throw new LocalizedError({ code: 'TOOL_PATH_NOT_FOUND' })
      })
      const local = relative(root, path)
      if (isAbsolute(local) || (local && local.split(sep).some((part) => !visibleWorkspaceEntry(part))))
        throw new LocalizedError({ code: 'TOOL_PATH_OUTSIDE_WORKSPACE' })
      const info = await stat(path)
      if (call.name === 'read_file') {
        if (!info.isFile()) throw new LocalizedError({ code: 'TOOL_NOT_A_FILE' })
        const range = {
          start_line: 'start_line' in args ? args.start_line : undefined,
          line_count: 'line_count' in args ? args.line_count : undefined,
        }
        return readTextFile(path, info.size, range, signal)
      }
      if (!info.isDirectory()) throw new LocalizedError({ code: 'TOOL_NOT_A_DIRECTORY' })
      if (call.name === 'find_files')
        return findFiles(
          root,
          path,
          'pattern' in args ? args.pattern : undefined,
          'cursor' in args ? args.cursor : undefined,
          signal,
        )
      if (call.name === 'search_text') {
        if (!('query' in args) || typeof args.query !== 'string' || !args.query.trim())
          throw new LocalizedError({ code: 'TOOL_SEARCH_TERM_REQUIRED' })
        return search(
          root,
          path,
          args.query.trim(),
          {
            regex: 'regex' in args ? args.regex : false,
            glob: 'glob' in args ? args.glob : undefined,
            cursor: 'cursor' in args ? args.cursor : undefined,
          },
          signal,
        )
      }
      const files = await readdir(path, { withFileTypes: true })
      return (
        files
          .filter((f) => visibleWorkspaceEntry(f.name))
          .map((f) => f.name + (f.isDirectory() ? '/' : ''))
          .sort()
          .join('\n') || '（空目录）'
      )
    },
  }
}

export const workspaceTools = {
  name: 'workspace-tools',
  provide: ['tools'],
  apply(ctx: Context, directory: string) {
    ctx.provide('tools', createWorkspaceTools(directory))
  },
}
