import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'vite'

const ROOT = path.resolve(import.meta.dirname, '../..')
const posix = (p: string) => p.replaceAll('\\', '/')
const VENDOR = posix(path.join(ROOT, 'vendor'))
const SHIMS = posix(path.join(ROOT, 'src/parsers/shims'))

// Tests have no web server: point the parsers straight at the files on disk.
const dataUrl = (key: string) => (process.env.VITEST ? pathToFileURL(path.join(ROOT, 'public')).href : '') + `/vendor-data/${key}/`

/** Both upstream parsers use "@/" for their own source root; resolve it per project, then per shim. */
export function vendorParsers(): Plugin {
  const owner = (file?: string) => {
    const f = posix(file ?? '')
    return ['apt', 'ee2'].find(k => f.startsWith(`${VENDOR}/${k}/`) || f.startsWith(`${SHIMS}/${k}/`))
  }
  const find = (base: string) => [`${base}.ts`, `${base}/index.ts`, base].find(f => fs.existsSync(f) && fs.statSync(f).isFile())
  return {
    name: 'vendor-parsers',
    enforce: 'pre',
    resolveId(id, importer) {
      const entry = id.match(/^vendor:(apt|ee2)\/(.+)$/)
      if (entry) return find(`${VENDOR}/${entry[1]}/${entry[2]}`)
      const key = owner(importer)
      if (key && id.startsWith('@/')) return find(`${VENDOR}/${key}/${id.slice(2)}`) ?? find(`${SHIMS}/${key}/${id.slice(2)}`)
    },
    transform(code, id) {
      const key = owner(id)
      if (key && code.includes('import.meta.env.BASE_URL')) {
        return { code: code.replaceAll('import.meta.env.BASE_URL', JSON.stringify(dataUrl(key))), map: null }
      }
    },
  }
}
