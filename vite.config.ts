import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

const { version } = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
) as { version: string }

function blockPrivateData(): Plugin {
  return {
    name: 'block-private-data',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawPath = req.url?.split('?')[0] ?? ''
        let path = rawPath
        try {
          path = decodeURIComponent(rawPath)
        } catch {
          /* path malformato: usa quello grezzo */
        }
        const segments = path.split('/').filter(Boolean)
        if (segments.includes('data')) {
          res.statusCode = 403
          res.end('Forbidden')
          return
        }
        next()
      })
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [vue(), blockPrivateData()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  server: {
    host: true,
    port: 3000,
    strictPort: true,
    allowedHosts: true,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        'data/**',
        '**/data/**',
        '**/*.db',
        '**/*.sqlite',
        '**/*.sqlite3',
      ],
    },
    proxy: {
      '/api': {
        target: process.env.API_URL ?? 'http://localhost:8788',
        changeOrigin: true,
      },
    },
  }
})
