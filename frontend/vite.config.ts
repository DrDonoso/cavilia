import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

function captureShell(): Plugin {
  return {
    name: 'cavilia-capture-shell',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      if (!dir) throw new Error('Missing web output directory')
      const files = new Set(['index.html', 'manifest.webmanifest', 'cavilia.svg', 'apple-touch-icon.png',
        'icon-192.png', 'icon-512.png', 'icon-maskable.png'])
      // Follow static imports only: the workspace and ZIP tools are lazy chunks.
      function include(name: string) {
        if (files.has(name)) return
        const chunk = bundle[name]
        if (chunk?.type !== 'chunk') return
        files.add(name)
        chunk.imports.forEach(include)
      }
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && item.isEntry) include(item.fileName)
        if (item.type === 'asset' && /\.(css|woff2)$/.test(item.fileName)) files.add(item.fileName)
      }
      const source = readFileSync('public/sw.js', 'utf8')
      const hash = createHash('sha256').update(source)
      const paths = [...files].sort().map((name) => {
        hash.update(name).update(readFileSync(join(dir, name)))
        return `/${name}`
      })
      const manifest = { version: hash.digest('hex'), paths }
      writeFileSync(join(dir, 'sw.js'), source.replace('self.__CAVILIA_SHELL', JSON.stringify(manifest)))
    },
  }
}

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
      : [captureShell()]),
  ],
  server: {
    proxy: { '/api': 'http://127.0.0.1:7781', '/health': 'http://127.0.0.1:7781' },
  },
}))
