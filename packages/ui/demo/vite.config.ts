import tailwind from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [tailwind()],
  resolve: { tsconfigPaths: true },
  server: {
    host: '127.0.0.1',
    port: 4394,
    strictPort: true,
    // Limit the demo to the UI, its protocol types and workspace dependencies.
    fs: { allow: ['..', '../../protocol/src', '../../../node_modules'] },
  },
})
