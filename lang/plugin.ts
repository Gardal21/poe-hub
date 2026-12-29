import path from 'node:path'
import type { Plugin } from 'vite'
import en from './en.json' with { type: 'json' }
import { translated } from './texts.ts'

const ROOT = path.resolve(import.meta.dirname, '..')

/** `vite build --mode en`: the same pages with their texts in English. */
export function english(): Plugin {
  return {
    name: 'hub-in-english', enforce: 'pre', apply: (_, { mode }) => mode === 'en',
    transform: {
      filter: { id: /\/(src|shared)\/[^?]*\.(vue|ts)$/ },
      handler(code, id) {
        const file = path.relative(ROOT, id).replaceAll('\\', '/')
        return { code: translated(file, code, en.pages).replaceAll("'it-IT'", "'en-GB'"), map: null }
      },
    },
    transformIndexHtml: html => html.replace('<html lang="it">', '<html lang="en">'),
  }
}
