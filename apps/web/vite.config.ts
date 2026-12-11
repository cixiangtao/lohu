import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { pdfAssets } from './pdf-assets.ts'
import { webDevOrigin } from './dev-server.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))
export default defineConfig(({ command }) => {
  const port = process.env.PORT || loadEnv('development', root, 'PORT').PORT || '4392'
  return {
    plugins: [react(), tailwind(), pdfAssets()],
    build: { license: { fileName: 'THIRD_PARTY_WEB.md' } },
    resolve: {
      alias:
        command === 'serve'
          ? [
              {
                find: '@lohu/ui/styles.css',
                replacement: fileURLToPath(new URL('../../packages/ui/src/styles.css', import.meta.url)),
              },
              {
                find: /^@lohu\/ui$/,
                replacement: fileURLToPath(new URL('../../packages/ui/src/index.ts', import.meta.url)),
              },
            ]
          : [],
    },
    server: {
      host: webDevOrigin.hostname,
      port: Number(webDevOrigin.port),
      strictPort: true,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:' + port,
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (out, req) => {
              // Preserve same-origin checking while translating the local development origin.
              if (req.headers.origin === 'http://' + req.headers.host)
                out.setHeader('origin', 'http://127.0.0.1:' + port)
            })
          },
        },
      },
    },
  }
})
