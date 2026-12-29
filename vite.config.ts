import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'
import { english } from './lang/plugin.ts'
import { vendorParsers } from './src/parsers/plugin.ts'

export default defineConfig(({ mode }) => ({
  plugins: [english(), vendorParsers(), vue()],
  // the pages in English go next to the Italian ones, which have everything else
  build: { chunkSizeWarningLimit: 800, ...(mode === 'en' ? { outDir: 'dist/en', copyPublicDir: false } : {}) },
  server: { proxy: Object.fromEntries(['/api', '/art'].map(p => [p, { target: 'http://127.0.0.1:' + (process.env.HUB_PORT ?? 4790), changeOrigin: true }])) },
  test: { include: ['test/**/*.test.ts'], env: { POE_HUB_DB: ':memory:', POE_HUB_HELPERS: '0' } },
}))
