import { basename, extname } from 'node:path'
import type { ServerResponse } from 'node:http'
import type { BigIntStats } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { openWorkspaceFile, type WorkspaceFileScope } from '@lohu/core'
import { LocalizedError, type WorkspacePreview } from '@lohu/protocol'

const types: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
}
const source =
  /^\.(?:md|txt|csv|tsv|log|js|jsx|cjs|mjs|ts|tsx|json|html?|css|svg|xml|yaml|yml|toml|py|sh|rs|go|java|c|cpp|h|sql)$/i

function fileRevision(stat: BigIntStats) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('-')
}

/** Read a bounded UTF-8 page, keeping byte offsets valid across long lines and multibyte characters. */
export async function previewWorkspaceFile(
  scope: WorkspaceFileScope,
  path: string,
  offset: number,
  expected: string | null,
): Promise<WorkspacePreview> {
  const { handle, size } = await openWorkspaceFile(scope, path)
  try {
    const stat = await handle.stat({ bigint: true })
    const revision = fileRevision(stat)
    if (expected && expected !== revision) throw new LocalizedError({ code: 'FILE_PREVIEW_CHANGED' })
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > size)
      throw new LocalizedError({ code: 'INVALID_FILE_PAGE' })
    const ext = extname(path).toLowerCase()
    const meta = { size, revision }
    if (types[ext]?.startsWith('image/') || ext === '.svg') return { ...meta, kind: 'image' }
    if (ext === '.pdf') return { ...meta, kind: 'pdf' }
    const pageBytes = 32 * 1024
    const data = Buffer.alloc(Math.min(pageBytes + 1, size - offset))
    let read = 0
    while (read < data.length) {
      const { bytesRead } = await handle.read(data, read, data.length - read, offset + read)
      if (!bytesRead) throw new LocalizedError({ code: 'FILE_PREVIEW_CHANGED' })
      read += bytesRead
    }
    let end = read
    if (read > pageBytes) {
      end = data.lastIndexOf(10, pageBytes - 1) + 1
      if (!end) {
        end = pageBytes
        while (end > 0 && (data[end] & 0xc0) === 0x80) end--
        if (!end) return { ...meta, kind: 'binary' }
      }
    }
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: offset > 0 }).decode(data.subarray(0, end))
    } catch {
      return { ...meta, kind: 'binary' }
    }
    if (Array.from(text).some((c) => c < '\t' || (c > '\r' && c < ' ') || c === '\u007f'))
      return { ...meta, kind: 'binary' }
    const after = await handle.stat({ bigint: true })
    if (after.ctimeNs !== stat.ctimeNs || after.size !== stat.size)
      throw new LocalizedError({ code: 'FILE_PREVIEW_CHANGED' })
    return {
      ...meta,
      kind: /^\.(md|markdown|mdown)$/.test(ext) ? 'markdown' : /^\.html?$/.test(ext) ? 'html' : 'text',
      text,
      ...(offset + end < size && { next: offset + end }),
    }
  } finally {
    await handle.close()
  }
}

export async function sendWorkspaceFile(
  res: ServerResponse,
  scope: WorkspaceFileScope,
  path: string,
  download: boolean,
  expected?: string | null,
  image = false,
) {
  const { handle, size } = await openWorkspaceFile(scope, path)
  try {
    if (expected && fileRevision(await handle.stat({ bigint: true })) !== expected)
      throw new LocalizedError({ code: 'FILE_PREVIEW_CHANGED' })
    const ext = extname(path).toLowerCase()
    const mime =
      image && !download && ext === '.svg'
        ? 'image/svg+xml'
        : (types[ext] ?? (source.test(ext) ? 'text/plain; charset=utf-8' : 'application/octet-stream'))
    const disposition = download || mime === 'application/octet-stream' ? 'attachment' : 'inline'
    const filename = encodeURIComponent(basename(path)).replace(
      /['()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16),
    )
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': size,
      'Content-Disposition': disposition + "; filename*=UTF-8''" + filename,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    })
    if (!size) {
      res.end()
      return
    }
    await pipeline(handle.createReadStream({ autoClose: false, end: size - 1 }), res)
  } finally {
    await handle.close()
  }
}
