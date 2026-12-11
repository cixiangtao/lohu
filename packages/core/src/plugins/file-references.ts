import { LocalizedError, type WorkspaceFileReference } from '@lohu/protocol'
import { visibleWorkspaceEntry } from './tools.ts'
import { listWorkspaceDirectory } from './workspace-files.ts'

/** Browse a single directory or find a name in a bounded walk. Only directory entries are read. */
export async function findFileReferences(directory: string, query: string, signal: AbortSignal) {
  const input = query.replace(/^\.\//, '')
  if (
    input.length > 1024 ||
    /[\\:]/u.test(input) ||
    Array.from(input).some((c) => c < ' ') ||
    input.startsWith('/')
  )
    throw new LocalizedError({ code: 'DOCUMENT_PATH_INVALID' })
  const parts = input.split('/')
  const term = parts.pop()!.toLowerCase()
  if (parts.some((part) => !part || !visibleWorkspaceEntry(part)))
    throw new LocalizedError({ code: 'DOCUMENT_PATH_INVALID' })
  const root = parts.join('/')
  const recursive = !!term && !root && !query.startsWith('./')
  const directories = [root]
  const matches: (WorkspaceFileReference & { rank: number })[] = []
  let visited = 0
  for (let i = 0; i < directories.length && i < 250; i++) {
    signal.throwIfAborted()
    const parent = directories[i]
    let entries
    try {
      entries = await listWorkspaceDirectory({ directory, extraRoots: [] }, parent || '.')
    } catch (error) {
      if (i === 0) throw error
      continue
    }
    for (const { name, kind } of entries) {
      if (!visibleWorkspaceEntry(name)) continue
      const path = parent ? parent + '/' + name : name
      const offset = name.toLowerCase().indexOf(term)
      if (offset >= 0) matches.push({ path, kind, rank: offset })
      if (recursive && kind === 'directory') directories.push(path)
      if (recursive && ++visited >= 4000) break
    }
    if (!recursive || visited >= 4000) break
  }
  return matches
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
        a.path.localeCompare(b.path),
    )
    .slice(0, 32)
    .map(({ path, kind }) => ({ path, kind }))
}
