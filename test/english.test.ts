import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@vue/compiler-sfc'
import { describe, expect, it } from 'vitest'
import en from '../lang/en.json' with { type: 'json' }
import { speaker } from '../lang/say.ts'
import { textsOf, translated } from '../lang/texts.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8')
const files = ['src', 'shared', 'server'].flatMap(d => (fs.readdirSync(path.join(ROOT, d), { recursive: true }) as string[]).filter(f => /\.(vue|ts)$/.test(f) && !/shims|\.d\.ts/.test(f)).map(f => path.join(d, f).replaceAll('\\', '/')))
const texts = files.flatMap(file => textsOf(file, read(file)).filter(t => !t.compared).map(t => ({ ...t, file })))
const all: Record<string, string> = { ...en.pages, ...en.server, ...en.engine }

/** Italian: a word our Italian texts have and the English ones never use. */
const words = (s: string) => s.toLowerCase().match(/(?<![\w/-])[a-zàèéìòù]+(?![\w-])/g) ?? []
const english = new Set(Object.values(all).flatMap(words)), common = new Set('la le un il lo gli una di del della dei delle dal nel con non che è più ogni sei hai ti si al alla ai e'.split(' '))
const known = new Set(Object.keys(all).flatMap(k => words(k.replace(/^src[^|]*\|/, ''))).filter(w => common.has(w) || w.length > 3 && !english.has(w)))
// words of the game, which our texts use too
for (const w of ['rune', 'soul', 'core', 'fire', 'item', 'slot', 'keystone', 'alteration', 'eldritch', 'ichor', 'ember', 'forgemark']) known.delete(w)
const italian = (s: string) => /[àèéìòù]/i.test(s) || words(s).some(w => known.has(w))
/** Names in the code, addresses, messages for who develops the hub. */
const code = (s: string) => /^[a-z-]+$|^#|\/build|^popup|^motore|^ricerca BiS|\bSELECT|\bUPDATE|\bINSERT|\bDELETE|\bCREATE|liv\|/.test(s) || ['Obiettivo', 'abilità'].includes(s)

describe('the hub in English', () => {
  it('has every text of the pages and of the server', () => {
    const here = (t: (typeof texts)[number]) => (t.file.startsWith('server') ? en.server : en.pages) as Record<string, string>
    const missing = texts.filter(t => !Object.hasOwn(here(t), t.key) && !Object.hasOwn(en.pages, `${t.file}|${t.key}`) && italian(t.key) && (t.sure || !code(t.key)))
    expect([...new Set(missing.map(t => `${t.file}: ${t.key}`))]).toEqual([])
  })
  it('has every note of the calculation engine', () => {
    const lua = read('engine-src/engine.lua').split('\n').map(l => l.replace(/^\s*--.*|\s--\s.*/, ''))
    const said = speaker({ ...en.server, ...en.engine }).say
    const missing = lua.flatMap(l => [...l.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1])).filter(s => italian(s) && !code(s) && !/\[|\?/.test(s))
      // with something in the places, and after what is left open; a piece of a sentence is translated inside it
      .map(s => (/%[sd]/.test(s) ? s.replace('%d%%', '75%').replace(/%[sd]/g, '12') : /: $/.test(s) ? `${s}x` : / $/.test(s) ? `${s}12` : s)).filter(s => said(s) === s && !/^( |con )/.test(s))
    expect([...new Set(missing)]).toEqual([])
  })
  it('keeps in each text what is worked out', () => {
    const places = (s: string) => [...new Set(s.match(/\{\d+\}/g))].sort().join()
    expect(Object.entries(all).filter(([k, v]) => places(k) !== places(v))).toEqual([])
  })
  it('has no text that nobody writes any more', () => {
    const now = new Set(texts.flatMap(t => [t.key, `${t.file}|${t.key}`]))
    expect(Object.keys({ ...en.pages, ...en.server }).filter(k => !now.has(k))).toEqual([])
  })
  it('gives back sources that still read well', () => {
    const wrong = files.filter(f => f.endsWith('.vue')).filter(f => parse(translated(f, read(f), en.pages), { sourceMap: false }).errors.length)
    expect(wrong).toEqual([])
    // without a dictionary nothing changes
    expect(files.filter(f => translated(f, read(f), {}) !== read(f) && !f.endsWith('.vue'))).toEqual([])
  })
})

describe('texts in a source', () => {
  const to = { 'Letti {0} unici': '{0} uniques read', aperto: 'open', 'Cerca {0} in {1}': 'In {1} look for {0}', "l'item": 'the item' }
  it('turns a template around its values', () => {
    expect(translated('a.ts', 'const a = `Letti ${n} unici`, b = `Cerca ${x ? \'aperto\' : y} in ${z}`', to)).toBe('const a = `${n} uniques read`, b = `In ${z} look for ${x ? \'open\' : y}`')
  })
  it('changes a value and what it is compared with, not a name', () => {
    expect(translated('a.ts', "const s = { aperto: 1 }, v = 'aperto'; if (v === 'aperto') s['aperto']", to)).toBe("const s = { aperto: 1 }, v = 'open'; if (v === 'open') s['aperto']")
    expect(translated('a.ts', "const v = 'chiuso'; if (v === 'chiuso') 0", { 'a.ts|chiuso': 'closed' })).toBe("const v = 'closed'; if (v === 'chiuso') 0")
  })
  it('reads a page: texts, attributes, expressions', () => {
    expect(translated('a.vue', '<template><p title="l\'item" :class="x">Letti {{ n }} unici</p><b v-if="v === \'x\'">{{ v ? \'aperto\' : \'\' }}</b></template>', to))
      .toBe('<template><p title="the item" :class="x">{{ n }} uniques read</p><b v-if="v === \'x\'">{{ v ? \'open\' : \'\' }}</b></template>')
  })
})

describe('what the server says', () => {
  const { say, all: answer } = speaker({ ...en.server, ...en.engine })
  it('recognises a sentence around its values', () => {
    expect(say('Un jewel raro ha al massimo 2 prefissi.')).toBe('A rare jewel has at most 2 prefixes.')
    expect(say('resistenza fuoco a 62%')).toBe('fire resistance at 62%')
    expect(say('Arma: The Flame of Hope, Faretra: Brimstone Flight e altri 21 cambi')).toBe('Weapon: The Flame of Hope, Quiver: Brimstone Flight and 21 more changes')
    expect(say('codice: Codice non valido. In Path of Building apri Import/Export Build e copia tutto il codice.')).toMatch(/^code: Invalid code\. In Path of Building open/)
  })
  it('writes numbers the English way, inside a sentence', () => {
    expect(say('A caso tra 3 prefissi: 33,3% che vada via quello da togliere, 50% che tocchi al blocco.')).toBe("At random among 3 prefixes: 33.3% that the one to remove goes, 50% that it's the block's turn.")
  })
  it('leaves alone names in the code, texts of the game and what players write', () => {
    for (const s of ['buono', 'gemme', 'Omen of Sinistral Erasure', '+(17-20) to Strength', '1.234']) expect(say(s)).toBe(s)
    const mine = { note: 'Livello 90', name: 'Livello 90', title: 'Livello 90', raw: 'Livello 90' }
    expect(answer(mine, true)).toEqual({ ...mine, title: 'Level 90' })
  })
})
