import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { LocalizedError, type Run, type ToolRequest } from '@lohu/protocol'
import { parseFilePatch } from './patch.ts'
import type { ToolService } from '../contracts.ts'

export interface ProjectContextOptions {
  /** User-level files in ascending precedence, supplied by the host. */
  userFiles?: string[]
  includeTime?: boolean
  timeZone?: string
  includeTmux?: boolean
}
const fileLimit = 16_384
const contextLimit = 32_768
const writeTools = new Set(['create_document', 'edit_file', 'apply_patch'])
const directoryTools = new Set(['list_files', 'find_files', 'search_text'])

function directories(root: string, call: ToolRequest) {
  if (
    !directoryTools.has(call.name) &&
    !writeTools.has(call.name) &&
    call.name !== 'read_file' &&
    call.name !== 'read_image' &&
    call.name !== 'present_file'
  )
    return []
  try {
    const paths =
      call.name === 'apply_patch'
        ? parseFilePatch(call.args).flatMap((edit) => (edit.move ? [edit.path, edit.move] : [edit.path]))
        : [JSON.parse(call.args).path ?? '.']
    const dirs = new Set<string>()
    for (const path of paths) {
      if (typeof path !== 'string') continue
      const target = resolve(root, path)
      const local = relative(root, target)
      if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) continue
      dirs.add(directoryTools.has(call.name) ? target : dirname(target))
    }
    return [...dirs]
  } catch {
    return []
  } // Let the file tool report its own argument errors.
}

async function guidance(path: string, project: boolean) {
  try {
    // Project rules must come from an actual file within the bound tree.
    if (project && (await realpath(path)) !== path) return
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const before = await handle.stat()
      if (!before.isFile()) return
      if (project) {
        const current = await stat(path)
        if (current.dev !== before.dev || current.ino !== before.ino || (await realpath(path)) !== path)
          return
      }
      const data = Buffer.alloc(Math.min(before.size, fileLimit + 1))
      let offset = 0
      while (offset < data.length) {
        const { bytesRead } = await handle.read(data, offset, data.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      const clipped = offset > fileLimit
      const text = new TextDecoder()
        .decode(data.subarray(0, Math.min(offset, fileLimit)), { stream: clipped })
        .trim()
      if (text) return text + (clipped ? '\n[AGENTS.md excerpt ends here]' : '')
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return
    throw error
  }
}

/** Rebuild the last file scope from the journal, including an interrupted tool batch. */
export function createProjectContext(
  root: string,
  runs: readonly Run[],
  options: ProjectContextOptions = {},
) {
  let active: string[] = []
  for (let i = runs.length - 1; i >= 0 && !active.length; i--) {
    for (const e of runs[i].events.toReversed()) {
      if (e.kind === 'request') {
        active = e.calls.flatMap((c) => directories(root, c))
        if (active.length) break
      }
    }
  }
  const pending = new Set<string>()
  let shown = new Map<string, string | undefined>()
  const globals = new Set((options.userFiles ?? []).map((path) => resolve(path)))
  async function sources(targets: Iterable<string>) {
    const paths = new Set(globals)
    paths.add(join(root, 'AGENTS.md'))
    for (const dir of targets) {
      if (dir === root) continue
      let folder = root
      for (const part of relative(root, dir).split(sep)) {
        if (!part || part === '..') break
        folder = join(folder, part)
        paths.add(join(folder, 'AGENTS.md'))
      }
    }
    return new Map(
      await Promise.all(
        [...paths].map(async (path) => [path, await guidance(path, !globals.has(path))] as const),
      ),
    )
  }
  function environment() {
    const parts: string[] = []
    if (options.includeTime) {
      const formatter = new Intl.DateTimeFormat('sv-SE', {
        timeZone: options.timeZone,
        dateStyle: 'short',
        timeStyle: 'medium',
      })
      parts.push(
        'Current local time: ' +
          formatter.format(new Date()) +
          ' (' +
          formatter.resolvedOptions().timeZone +
          ')',
      )
    }
    if (options.includeTmux && process.env.TMUX && /^%\d+$/.test(process.env.TMUX_PANE ?? ''))
      parts.push('tmux pane: ' + process.env.TMUX_PANE)
    return parts.join('\n')
  }
  return {
    async read() {
      if (pending.size) {
        active = [...pending]
        pending.clear()
      }
      shown = await sources(active)
      const sections: string[] = []
      let remaining = contextLimit
      // Retain the most specific guidance first when a large stack exceeds the request budget.
      for (const [path, content] of [...shown].reverse()) {
        if (!content) continue
        const name = globals.has(path)
          ? 'user guidance (' + path + ')'
          : relative(root, path).split(sep).join('/')
        const header = '\n[' + name + ']\n'
        if (remaining < header.length + 64) break
        const block =
          header +
          (content.length + header.length <= remaining
            ? content
            : content.slice(0, remaining - header.length - 20) + '\n[excerpt ends here]')
        sections.unshift(block)
        remaining -= block.length
      }
      return (
        [
          sections.length
            ? 'Follow these project instructions within their directory scopes. More specific directories refine their ancestors. Explicit user requests take precedence.\n' +
              sections.join('\n')
            : undefined,
          environment(),
        ]
          .filter(Boolean)
          .join('\n\n') || undefined
      )
    },
    wrap(tools: ToolService): ToolService {
      return {
        ...tools,
        async execute(call, ...args) {
          const targets = directories(root, call)
          for (const dir of targets) pending.add(dir)
          if (writeTools.has(call.name) && targets.length) {
            const next = await sources(targets)
            if ([...next].some(([path, content]) => shown.get(path) !== content))
              throw new LocalizedError({ code: 'PROJECT_GUIDANCE_CHANGED' })
          }
          return tools.execute(call, ...args)
        },
      }
    },
  }
}
