import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readlink, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { createTwoFilesPatch } from 'diff'
import type { AgentEvent, WorkspaceChange } from '@lohu/protocol'
import { decodeWorkspaceText } from './text-files.ts'

const execute = promisify(execFile)
const previewLimit = 64 * 1024
const previewBudget = 4 * 1024 * 1024
const git = (directory: string, args: string[]) =>
  execute('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', directory, ...args], {
    encoding: 'buffer',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
    env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
  }).then((r) => r.stdout)
const paths = (output: Buffer) => output.toString('utf8').split('\0').filter(Boolean)

interface Revision {
  hash: string
  mode: string
  blob?: boolean
  text?: string
}
type Snapshot =
  | { state: 'ready'; entries: [string, Revision][]; dirty: string[] }
  | { state: 'outside' | 'unavailable' }
type Review = Extract<AgentEvent, { kind: 'workspace-changes' }>
function isMissing(error: unknown) {
  return (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  )
}
function preview(buffer: Buffer) {
  try {
    return decodeWorkspaceText(buffer)
  } catch {
    return undefined
  }
}

async function workingFile(
  directory: string,
  path: string,
  algorithm: string,
  indexed: Revision | undefined,
): Promise<Revision | undefined> {
  const target = join(directory, path)
  try {
    // A tracked directory may have been replaced with a symlink. Do not traverse it.
    if ((await realpath(dirname(target))) !== dirname(target)) return
    const info = await lstat(target)
    if (info.isSymbolicLink()) {
      const content = await readlink(target, { encoding: 'buffer' })
      return {
        mode: '120000',
        hash: createHash(algorithm)
          .update('blob ' + content.length + '\0')
          .update(content)
          .digest('hex'),
        text: preview(content),
      }
    }
    if (info.isDirectory() && indexed?.mode === '160000') {
      if ((await git(target, ['rev-parse', '--show-prefix'])).toString().trim()) return indexed
      const head = (await git(target, ['rev-parse', '--verify', 'HEAD'])).toString().trim()
      const nested = await captureWorktree(target)
      if (nested.state !== 'ready') throw new Error('Submodule state unavailable')
      let hash = head
      if (nested.dirty.length) {
        const entries = new Map(nested.entries)
        const digest = createHash('sha256')
        for (const name of nested.dirty.sort()) {
          const file = entries.get(name)
          digest.update(JSON.stringify([name, file?.mode, file?.hash]))
        }
        hash = head + '-dirty-' + digest.digest('hex').slice(0, 16)
      }
      return { mode: '160000', hash }
    }
    if (!info.isFile()) return
    const handle = await open(
      target,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    )
    try {
      const opened = await handle.stat()
      if (
        !opened.isFile() ||
        opened.dev !== info.dev ||
        opened.ino !== info.ino ||
        (await realpath(dirname(target))) !== dirname(target)
      )
        throw new Error('File changed while inspecting')
      const hash = createHash(algorithm).update('blob ' + opened.size + '\0')
      let text: string | undefined
      if (opened.size <= previewLimit) {
        const bytes = Buffer.alloc(opened.size)
        let offset = 0
        while (offset < bytes.length) {
          const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
          if (!bytesRead) throw new Error('File changed while inspecting')
          offset += bytesRead
        }
        hash.update(bytes)
        text = preview(bytes)
      } else for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk)
      return { hash: hash.digest('hex'), mode: opened.mode & 0o111 ? '100755' : '100644', text }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (!isMissing(error)) throw error
  }
}

/** Uses index blobs for clean files. Only unstaged and untracked contents need reading at the boundary. */
export async function captureWorktree(directory: string): Promise<Snapshot> {
  try {
    if ((await realpath(directory)) !== directory) return { state: 'unavailable' }
    const index = await git(directory, ['ls-files', '--stage', '-z', '--', '.'])
    const [untracked, changed, staged, format] = await Promise.all([
      git(directory, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']),
      git(directory, [
        'diff-files',
        '--relative',
        '--name-only',
        '--ignore-submodules=none',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '-z',
        '--',
        '.',
      ]),
      git(directory, [
        'diff',
        '--cached',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--relative',
        '--name-only',
        '-z',
        '--',
        '.',
      ]),
      git(directory, ['rev-parse', '--show-object-format']),
    ])
    const files = new Map<string, Revision>()
    const dirty = new Set([...paths(changed), ...paths(untracked)])
    for (const entry of paths(index)) {
      const tab = entry.indexOf('\t')
      const [mode, hash, stage] = entry.slice(0, tab).split(' ')
      const path = entry.slice(tab + 1)
      if (stage !== '0') dirty.add(path)
      files.set(path, { mode, hash, blob: true })
    }
    const names = [...dirty]
    let budget = previewBudget
    for (let i = 0; i < names.length; i += 12) {
      const batch = names.slice(i, i + 12)
      const revisions = await Promise.all(
        batch.map((path) => workingFile(directory, path, format.toString().trim(), files.get(path))),
      )
      for (const [j, path] of batch.entries()) {
        const value = revisions[j]
        if (!value) {
          files.delete(path)
          continue
        }
        if (value.text !== undefined) {
          const size = Buffer.byteLength(value.text)
          if (size > budget) delete value.text
          else budget -= size
        }
        files.set(path, value)
      }
    }
    return { state: 'ready', entries: [...files], dirty: [...new Set([...dirty, ...paths(staged)])] }
  } catch (error) {
    return {
      state:
        error &&
        typeof error === 'object' &&
        'stderr' in error &&
        String(error.stderr).includes('not a git repository')
          ? 'outside'
          : 'unavailable',
    }
  }
}

async function contents(directory: string, revision?: Revision) {
  if (!revision) return ''
  if (revision.mode === '160000') return 'Subproject commit ' + revision.hash + '\n'
  if (!revision.blob) return revision.text
  const size = Number((await git(directory, ['cat-file', '-s', revision.hash])).toString())
  if (size <= previewLimit) return preview(await git(directory, ['cat-file', 'blob', revision.hash]))
}

export async function reviewWorktree(directory: string, before: Snapshot): Promise<Review | undefined> {
  if (before.state === 'outside') return
  const unavailable: Review = { kind: 'workspace-changes', text: '', changes: [], unavailable: true }
  if (before.state !== 'ready') return unavailable
  const after = await captureWorktree(directory)
  if (after.state !== 'ready') return unavailable
  const start = new Map(before.entries),
    end = new Map(after.entries)
  const dirty = new Set(before.dirty)
  const changes: WorkspaceChange[] = []
  let budget = previewBudget
  for (const path of [...new Set([...start.keys(), ...end.keys()])].sort()) {
    const a = start.get(path),
      b = end.get(path)
    if (a?.hash === b?.hash && a?.mode === b?.mode) continue
    const change: WorkspaceChange = {
      path,
      status: !a ? 'added' : !b ? 'deleted' : 'modified',
      preexisting: dirty.has(path),
    }
    if (budget > 0 && a?.hash !== b?.hash) {
      const [left, right] = await Promise.all(
        [a, b].map((r) => contents(directory, r).catch(() => undefined)),
      )
      if (left !== undefined && right !== undefined) {
        const patch = createTwoFilesPatch(path, path, left, right, '', '', {
          context: 3,
          maxEditLength: 4000,
          timeout: 75,
        })
        if (patch && Buffer.byteLength(patch) <= budget) {
          change.patch = patch
          budget -= Buffer.byteLength(patch)
        }
      }
    }
    if (a && b && a.mode !== b.mode) change.mode = a.mode + ' → ' + b.mode
    changes.push(change)
  }
  return { kind: 'workspace-changes', text: '', changes }
}
