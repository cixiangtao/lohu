import { defineConfig } from 'vite'
import tailwind from '@tailwindcss/vite'
export default defineConfig({
  plugins: [tailwind()],
  resolve: { tsconfigPaths: true },
  build: {
    license: { fileName: 'THIRD_PARTY_UI.md' },
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index', cssFileName: 'styles' },
    rolldownOptions: {
      external: (id) =>
        /^(react|react-dom)(\/|$)/.test(id) ||
        id.startsWith('@base-ui/react/') ||
        id === 'class-variance-authority' ||
        id === 'cn' ||
        id === '@lohu/protocol' ||
        id === 'lucide-react' ||
        id === 'streamdown' ||
        id === 'pdfjs-dist' ||
        id.startsWith('pdfjs-dist/'),
    },
  },
})
