import { LocalizedError } from '@lohu/protocol'
import { openWorkspaceFile, type WorkspaceFileScope } from './workspace-files.ts'

/** Match the file signature before exposing a raster payload to a model. */
export function rasterMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (/^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'image/gif'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp'
}

export async function readWorkspaceImage(scope: WorkspaceFileScope, path: string, signal?: AbortSignal) {
  const file = await openWorkspaceFile(scope, path)
  try {
    const before = await file.handle.stat({ bigint: true })
    if (before.size > 5n * 1024n * 1024n) throw new LocalizedError({ code: 'WORKSPACE_IMAGE_SIZE' })
    const bytes = Buffer.alloc(Number(before.size))
    let offset = 0
    while (offset < bytes.length) {
      signal?.throwIfAborted()
      const part = await file.handle.read(bytes, offset, Math.min(bytes.length - offset, 65536), offset)
      if (!part.bytesRead) break
      offset += part.bytesRead
    }
    const after = await file.handle.stat({ bigint: true })
    if (offset !== bytes.length || before.size !== after.size || before.ctimeNs !== after.ctimeNs)
      throw new LocalizedError({ code: 'DOCUMENT_CHANGED' })
    const mimeType = rasterMime(bytes)
    if (!mimeType) throw new LocalizedError({ code: 'WORKSPACE_IMAGE_FORMAT' })
    return { path: file.path, bytes: bytes.length, image: { mimeType, data: bytes.toString('base64') } }
  } finally {
    await file.handle.close()
  }
}
