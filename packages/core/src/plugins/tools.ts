import { LocalizedError, messageText } from '@lohu/protocol'
import type { Context } from 'cordis'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, resolve, relative, isAbsolute, join, posix, sep } from 'node:path'
import type { ToolService, ToolDescription } from '../contracts.ts'
import { decodeWorkspaceText, WorkspaceTextError, writableTextBytes } from './text-files.ts'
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
const scanLimitNotice = '已达到扫描上限。'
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
    name: 'search_text',
    description: messageText({ code: 'TOOL_SEARCH_TEXT' }),
    descriptionMessage: { code: 'TOOL_SEARCH_TEXT' },
    parameters: {
      ...parameters,
      properties: { path: pathProperty, query: { type: 'string' } },
      required: ['path', 'query'],
    },
  },
]

/** Walks visible files without following links. A null item signals the scan budget was exhausted. */
async function* workspaceFiles(directory: string, signal?: AbortSignal) {
  const dirs = [directory]
  let visited = 0
  while (dirs.length) {
    signal?.throwIfAborted()
    const here = dirs.pop()!
    const entries = await readdir(here, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      signal?.throwIfAborted()
      if (!visibleWorkspaceEntry(entry.name) || entry.isSymbolicLink()) continue
      if (++visited > scanLimit) {
        yield null
        return
      }
      const path = join(here, entry.name)
      if (entry.isDirectory()) dirs.push(path)
      else if (entry.isFile()) yield path
    }
  }
}

async function search(root: string, directory: string, query: string, signal?: AbortSignal) {
  const hits: string[] = []
  const term = query.toLowerCase()
  let searchedBytes = 0
  for await (const path of workspaceFiles(directory, signal)) {
    if (!path) return [...hits, scanLimitNotice].join('\n')
    const { size } = await stat(path)
    if (size > writableTextBytes) continue
    if (searchedBytes + size > searchByteBudget)
      return [...hits, '已达到搜索内容上限，请缩小目录范围。'].join('\n')
    const bytes = await readFile(path, { signal })
    searchedBytes += bytes.length
    if (bytes.length > writableTextBytes) continue
    let content: string
    try {
      content = decodeWorkspaceText(bytes)
    } catch (error) {
      if (error instanceof WorkspaceTextError) continue
      throw error
    }
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      const match = line.toLowerCase().indexOf(term)
      if (match >= 0) {
        const start = match < 200 ? 0 : match - 80
        hits.push(
          `${relative(root, path)}:${index + 1} ${start > 0 ? '…' : ''}${line.slice(start, start + 240)}`,
        )
      }
      if (hits.length === 40) return [...hits, '已达到 40 条匹配上限。'].join('\n')
    }
  }
  return hits.join('\n') || '未找到匹配文本。'
}

async function findFiles(root: string, directory: string, pattern: unknown, signal?: AbortSignal) {
  const glob = typeof pattern === 'string' ? pattern.trim().replace(/^\.\//, '') : ''
  if (
    glob.length > 200 ||
    /[\\:[\]{}()!]/.test(glob) ||
    (glob.match(/[*?]/g)?.length ?? 0) > 16 ||
    !glob.split('/').every((part) => part && visibleWorkspaceEntry(part))
  )
    throw new LocalizedError({ code: 'TOOL_PATTERN_REQUIRED' })

  const matches: string[] = []
  const matchPath = glob.includes('/')
  for await (const path of workspaceFiles(directory, signal)) {
    if (!path) return [...matches, scanLimitNotice].join('\n')
    const candidate = matchPath ? relative(directory, path).split(sep).join('/') : basename(path)
    if (!posix.matchesGlob(candidate, glob)) continue
    matches.push(relative(root, path).split(sep).join('/'))
    if (matches.length === 100) return [...matches, '已达到 100 个匹配上限。'].join('\n')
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
export function createWorkspaceTools(workspace: string, extraRoots?: () => readonly string[]): ToolService {
  return {
    catalog,
    async execute(call, signal) {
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
        return findFiles(root, path, 'pattern' in args ? args.pattern : undefined, signal)
      if (call.name === 'search_text') {
        if (!('query' in args) || typeof args.query !== 'string' || !args.query.trim())
          throw new LocalizedError({ code: 'TOOL_SEARCH_TERM_REQUIRED' })
        return search(root, path, args.query.trim(), signal)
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
