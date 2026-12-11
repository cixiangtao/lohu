import { constants } from 'node:fs'
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import { LocalizedError, type WorkspaceEntry } from '@lohu/protocol'
import { grantedFileLocation } from '../work-permissions.ts'
// Build folders may hold explicit deliverables even when the model's search skips them.
const browsable = (name: string) =>
  name &&
  !name.startsWith('.') &&
  name !== 'node_modules' &&
  !Array.from(name).some((c) => c < ' ') &&
  !/[\\:]/.test(name)

export interface WorkspaceFileScope {
  directory: string
  extraRoots: readonly string[]
}

async function locate(scope: WorkspaceFileScope, path: string) {
  const grant = isAbsolute(path) ? await grantedFileLocation(path, scope.extraRoots) : undefined
  const local = (grant?.path ?? path).replace(/^\.\//, '')
  if (
    !local ||
    (local !== '.' &&
      (/[\\:]/.test(local) ||
        Array.from(local).some((c) => c < ' ') ||
        !local.split('/').every((part) => part && browsable(part))))
  )
    throw new LocalizedError({ code: 'DOCUMENT_PATH_INVALID' })
  const root = grant?.directory ?? scope.directory
  const target = resolve(root, local)
  if ((await realpath(target).catch(() => undefined)) !== target)
    throw new LocalizedError({ code: 'TOOL_PATH_NOT_FOUND' })
  return { target, path: grant ? target : local }
}

/** Only regular files and real directories are exposed through the session's file browser. */
export async function listWorkspaceDirectory(
  scope: WorkspaceFileScope,
  path: string,
): Promise<WorkspaceEntry[]> {
  const { target } = await locate(scope, path)
  if (!(await stat(target)).isDirectory()) throw new LocalizedError({ code: 'TOOL_NOT_A_DIRECTORY' })
  const entries = await readdir(target, { withFileTypes: true })
  await locate(scope, path)
  return entries
    .filter((entry) => browsable(entry.name) && (entry.isDirectory() || entry.isFile()))
    .map((entry) => ({
      name: entry.name,
      kind: entry.isDirectory() ? ('directory' as const) : ('file' as const),
    }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1))
}

/** The original is streamed from the verified descriptor, including for binary deliverables. */
export async function openWorkspaceFile(scope: WorkspaceFileScope, path: string) {
  const { target, path: displayPath } = await locate(scope, path)
  const handle = await open(
    target,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    const info = await handle.stat({ bigint: true })
    if (!info.isFile()) throw new LocalizedError({ code: 'TOOL_NOT_A_FILE' })
    await locate(scope, path)
    const current = await stat(target, { bigint: true })
    if (info.dev !== current.dev || info.ino !== current.ino)
      throw new LocalizedError({ code: 'DOCUMENT_CHANGED' })
    return { handle, size: Number(info.size), path: displayPath.split(sep).join('/') }
  } catch (error) {
    await handle.close()
    throw error
  }
}
