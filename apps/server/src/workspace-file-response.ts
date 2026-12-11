import { basename, extname } from 'node:path'
import type { ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { openWorkspaceFile, type WorkspaceFileScope } from '@lohu/core'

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

export async function sendWorkspaceFile(
  res: ServerResponse,
  scope: WorkspaceFileScope,
  path: string,
  download: boolean,
) {
  const { handle, size } = await openWorkspaceFile(scope, path)
  try {
    const ext = extname(path).toLowerCase()
    const mime = types[ext] ?? (source.test(ext) ? 'text/plain; charset=utf-8' : 'application/octet-stream')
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
