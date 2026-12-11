import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

// PDF.js looks up character maps, fonts, and image decoders by their original names.
export function pdfAssets(): Plugin {
  const require = createRequire(new URL('../../packages/ui/package.json', import.meta.url))
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const files = new Map<string, string>()
  files.set('/assets/pdf/LICENSE', join(root, 'LICENSE'))
  for (const group of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    for (const file of readdirSync(join(root, group)))
      files.set('/assets/pdf/' + group + '/' + file, join(root, group, file))
  }
  return {
    name: 'lohu-pdf-resources',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split('?')[0] ?? ''
        const path = files.get(name)
        if (!path) return next()
        res.setHeader(
          'Content-Type',
          name.endsWith('.wasm')
            ? 'application/wasm'
            : name.endsWith('.js')
              ? 'text/javascript'
              : 'application/octet-stream',
        )
        res.end(readFileSync(path))
      })
    },
    generateBundle() {
      for (const [url, path] of files)
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: readFileSync(path) })
    },
  }
}
