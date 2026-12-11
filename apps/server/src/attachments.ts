import { mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { objectOf } from '@lohu/plugin-mcp'
import { effectivePrompt, LocalizedError, type Session } from '@lohu/protocol'
import type { ToolService } from '@lohu/core'
import { tool } from './tool-definition.ts'

export const maxAttachmentBytes = 5 * 1024 * 1024
const invalid = () => new LocalizedError({ code: 'INVALID_ATTACHMENT' })
/** Stores operator-selected files under opaque IDs outside the workspace and exposes only ID-based reads. */
export function attachmentStore(root: string) {
  async function save(name: string, bytes: Buffer) {
    const filename = basename(name.replaceAll('\\', '/'))
      .replace(/[\p{Cc}]/gu, '')
      .trim()
    if (
      !filename ||
      filename === '.' ||
      filename === '..' ||
      Buffer.byteLength(filename) > 220 ||
      bytes.length > maxAttachmentBytes
    )
      throw invalid()
    const id = crypto.randomUUID()
    const directory = join(root, id)
    await mkdir(root, { recursive: true, mode: 0o700 })
    await mkdir(directory, { mode: 0o700 })
    try {
      await writeFile(join(directory, filename), bytes, { flag: 'wx', mode: 0o600 })
    } catch (e) {
      await rm(directory, { recursive: true, force: true })
      throw e
    }
    return { name: filename, id }
  }
  const reader: ToolService = {
    catalog: [tool('read_attachment', 'TOOL_READ_ATTACHMENT', { id: { type: 'string' } })],
    async execute(call, _signal, _change, images) {
      const id = objectOf(JSON.parse(call.args))?.id
      if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw invalid()
      const directory = join(root, id)
      const [file] = await readdir(directory).catch(() => [])
      if (!file) throw invalid()
      const path = join(directory, file)
      const bytes = await readFile(path)
      const mime = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        ? 'image/png'
        : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
          ? 'image/jpeg'
          : /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))
            ? 'image/gif'
            : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
              ? 'image/webp'
              : undefined
      if (mime) {
        images?.([{ mimeType: mime, data: bytes.toString('base64') }])
        return JSON.stringify({ name: file, path, image: mime })
      }
      let text: string | undefined
      if (!bytes.includes(0)) {
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch {
          /* Binary attachment */
        }
      }
      return JSON.stringify({
        name: file,
        path,
        bytes: bytes.length,
        text: text?.slice(0, 48000),
        truncated: text !== undefined && text.length > 48000,
      })
    },
  }
  return {
    save,
    reader,
    async reference(session: Session) {
      const turns = session.runs.map((run) => ({
        prompt: effectivePrompt(run),
        answer: run.events.findLast((e) => e.kind === 'answer')?.text,
      }))
      return save(
        'session-' + session.id + '.json',
        Buffer.from(JSON.stringify({ sessionId: session.id, cursor: session.cursor, turns })),
      )
    },
  }
}
export type AttachmentStore = ReturnType<typeof attachmentStore>
