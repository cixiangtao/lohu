import { realpathSync, statSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { isWorkPermissions, LocalizedError, type WorkPermissions } from '@lohu/protocol'
import { WorkspaceError } from './contracts.ts'

/** Resolves the operator's directory choices once, before a task can use them. */
export function resolveWorkPermissions(
  value: WorkPermissions,
  existing: readonly string[] = [],
): WorkPermissions {
  if (!isWorkPermissions(value)) throw new WorkspaceError({ code: 'WORK_ACCESS_INVALID' })
  const roots = new Set<string>()
  for (const path of value.writableDirectories) {
    // Changing approval mode must not rebind a previously granted path to a new link target.
    if (existing.includes(path)) {
      roots.add(path)
      continue
    }
    if (!isAbsolute(path)) throw new WorkspaceError({ code: 'WORKSPACE_ABSOLUTE_PATH_REQUIRED' })
    try {
      const canonical = realpathSync(path)
      if (statSync(canonical).isDirectory()) {
        roots.add(canonical)
        continue
      }
    } catch {
      // Use the same localized error for missing and inaccessible folders.
    }
    throw new WorkspaceError({ code: 'WORKSPACE_PATH_INVALID' })
  }
  return {
    access: value.access,
    ...(value.requireRead && { requireRead: true }),
    writableDirectories: [...roots],
    ...(value.sandbox && value.sandbox !== 'workspace' && { sandbox: value.sandbox }),
  }
}

/** Maps an absolute tool path to a directory granted by this session. */
export async function grantedFileLocation(path: string, roots: readonly string[]) {
  function withinGrant(candidate: string) {
    for (const directory of roots) {
      const local = relative(directory, candidate)
      if (!isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep))
        return { directory, path: local.split(sep).join('/') || '.' }
    }
  }
  if (roots.length && !path.split(sep).includes('..')) {
    const direct = withinGrant(path)
    if (direct) return direct
    // Resolve system folder aliases in user-supplied paths without following the final file entry.
    const parent = await realpath(dirname(path)).catch(() => undefined)
    const canonical = parent && withinGrant(join(parent, basename(path)))
    if (canonical) return canonical
    const folder = await realpath(path).catch(() => undefined)
    if (folder && roots.includes(folder)) return { directory: folder, path: '.' }
  }
  throw new LocalizedError({ code: 'WORK_DIRECTORY_NOT_GRANTED' })
}
