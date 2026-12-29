import { copyFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    ...(mode === 'demo'
      ? [
          {
            name: 'cavilia-demo-worker',
            writeBundle() {
              copyFileSync('node_modules/msw/lib/mockServiceWorker.js', 'dist-demo/mockServiceWorker.js')
            },
          },
        ]
      : []),
  ],
  server: {
    proxy: { '/api': 'http://127.0.0.1:7781', '/health': 'http://127.0.0.1:7781' },
  },
}))
