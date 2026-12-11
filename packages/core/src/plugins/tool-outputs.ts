import type { DatabaseSync } from 'node:sqlite'
import { LocalizedError } from '@lohu/protocol'
import {
  selectToolImages,
  type OutputPayload,
  type StoredOutputs,
  type ToolImage,
  type ToolResult,
} from '../contracts.ts'
import { excerpt, outputHint } from './context.ts'

const inlineLength = 12_000

export function prepareToolOutput(
  sessionId: string,
  runId: string,
  result: ToolResult,
  images: ToolImage[] | undefined,
  stage: (data: OutputPayload) => void,
): ToolResult {
  const saved = selectToolImages(images ?? [])
  if (result.text.length <= 128 && !saved.length) return result
  const reference = {
    sessionId,
    runId,
    id: crypto.randomUUID(),
    length: result.text.length,
    images: saved.map((i) => i.mimeType),
  }
  if (result.text.length <= inlineLength && !saved.length)
    return { ...result, output: { ...reference, inline: true } }
  stage({ reference, text: result.text, images: saved })
  const hint = outputHint(reference)
  const text =
    result.text.length > inlineLength
      ? excerpt(result.text, inlineLength, '\n[Tool output clipped by Lohu]' + hint)
      : result.text + hint
  // Arbitrary exception details can also appear inside a localized notice.
  return { ...result, notice: undefined, text, output: reference }
}

/** The journal and payload are committed together. BLOB slicing matches JavaScript string offsets. */
export function openToolOutputs(db: DatabaseSync): StoredOutputs & { save(payload: OutputPayload): void } {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tool_outputs(id TEXT PRIMARY KEY,run TEXT NOT NULL REFERENCES runs(id),content BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS tool_images(output TEXT NOT NULL REFERENCES tool_outputs(id),position INTEGER NOT NULL,mime TEXT NOT NULL,bytes BLOB NOT NULL,PRIMARY KEY(output,position));
  `)
  const insert = db.prepare('INSERT INTO tool_outputs(id,run,content) VALUES(?,?,?)')
  const addImage = db.prepare('INSERT INTO tool_images(output,position,mime,bytes) VALUES(?,?,?,?)')
  const page = db.prepare('SELECT substr(content,?,?) AS data FROM tool_outputs WHERE id=? AND run=?')
  const picture = db.prepare(
    'SELECT i.mime,i.bytes FROM tool_images i JOIN tool_outputs o ON o.id=i.output WHERE o.run=? AND i.output=? AND i.position=?',
  )
  return {
    save({ reference, text, images }) {
      insert.run(reference.id, reference.runId, Buffer.from(text, 'utf16le'))
      images.forEach((image, index) =>
        addImage.run(reference.id, index + 1, image.mimeType, Buffer.from(image.data, 'base64')),
      )
    },
    text(ref, offset, length) {
      const row = page.get(offset * 2 + 1, length * 2, ref.id, ref.runId)
      if (!(row?.data instanceof Uint8Array)) throw new LocalizedError({ code: 'TOOL_HISTORY_NOT_FOUND' })
      return Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength).toString('utf16le')
    },
    image(ref, index) {
      const row = picture.get(ref.runId, ref.id, index)
      if (!(row?.bytes instanceof Uint8Array)) throw new LocalizedError({ code: 'TOOL_HISTORY_NOT_FOUND' })
      return { mimeType: String(row.mime), data: Buffer.from(row.bytes).toString('base64') }
    },
  }
}
