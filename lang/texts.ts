import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'

/**
 * Finds the texts a source shows to people and can write them again in another language. The code keeps its Italian texts
 * where they are; `en.json` has the English of each, and the pages in English are built from sources already translated.
 * A text with something calculated in it has numbered places: "Letti {0} unici".
 */
export type Dictionary = Record<string, string>
export interface Text { key: string; at: number; /** in the template of a page: always meant for people */ sure: boolean; /** what a value is compared with: it changes together with the value */ compared: boolean }

/** "e", "o" and "È" join values: the only texts of one letter. */
const letters = (s: string) => /\p{L}{2,}|(^|\s)[eoèÈ](\s|$)/u.test(s.replace(/\{\d+\}/g, ' '))
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()
/** The spaces around a text belong to the page, not to the text. */
const around = (s: string, inside: string) => (s.match(/^\s*/)![0]) + inside + (s.trim() ? s.match(/\s*$/)![0] : '')
const fill = (en: string, parts: string[], wrap: (s: string) => string, plain: (s: string) => string) => en.split(/(\{\d+\})/).map(p => { const m = p.match(/^\{(\d+)\}$/); return m ? wrap(parts[Number(m[1])]) : plain(p) }).join('')

class Reader {
  found: Text[] = []
  #to: Dictionary | null
  #file: string
  constructor(to: Dictionary | null, file: string) { this.#to = to; this.#file = file }
  /** The English of a text, if this is one; the same call takes note of it. "file|text" is for a word shown by one file that is a name in the code elsewhere: there it is not touched where it is compared. */
  text(key: string, at: number, how: Partial<Text> = {}) {
    if (!letters(key)) return
    this.found.push({ key, at, sure: false, compared: false, ...how })
    return (how.compared ? undefined : this.#to?.[`${this.#file}|${key}`]) ?? (this.#to && Object.hasOwn(this.#to, key) ? this.#to[key] : undefined)
  }

  /** `code` is a file, or an expression of a page between brackets. */
  script(code: string, at = 0): string {
    const file = ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true), cuts: { from: number; to: number; as: string }[] = []
    const visit = (n: ts.Node, into: typeof cuts): void => {
      if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return
      // String.raw and the like: patterns, not texts
      if (ts.isTaggedTemplateExpression(n)) return
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
        const p = n.parent, compared = ts.isBinaryExpression(p) && /^[!=]==?$/.test(p.operatorToken.getText()) || ts.isCaseClause(p)
        // names of things, not texts
        if (ts.isElementAccessExpression(p) || (ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.name === n) return
        const en = this.text(tidy(n.text), at + n.getStart(), { compared })
        if (en !== undefined) into.push({ from: n.getStart(), to: n.end, as: ts.isStringLiteral(n) && !code.startsWith('`', n.getStart()) ? quote(around(n.text, en), code[n.getStart()]) : `\`${around(n.text, en).replace(/[`\\]|\$\{/g, '\\$&')}\`` })
        return
      }
      if (ts.isTemplateExpression(n)) {
        const own = n.templateSpans.map(s => { const c: typeof cuts = []; visit(s.expression, c); return c }), parts = n.templateSpans.map((s, i) => apply(code, own[i], s.expression.getStart(), s.expression.end))
        const whole = n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join(''), en = this.text(tidy(whole), at + n.getStart())
        const plain = (s: string) => s.replace(/[`\\]|\$\{/g, '\\$&')
        if (en === undefined) into.push(...own.flat())
        else into.push({ from: n.getStart(), to: n.end, as: `\`${fill(around(whole, en), parts, e => `\${${e}}`, plain)}\`` })
        return
      }
      n.forEachChild(c => visit(c, into))
    }
    file.forEachChild(n => visit(n, cuts))
    return apply(code, cuts, 0, code.length)
  }

  page(code: string): string {
    const { descriptor: d } = parse(code, { sourceMap: false }), cuts: { from: number; to: number; as: string }[] = []
    for (const s of [d.scriptSetup, d.script]) if (s) cuts.push({ from: s.loc.start.offset, to: s.loc.end.offset, as: this.script(s.content, s.loc.start.offset) })
    /** An expression can be a list of statements or of names with a default: only what holds a text is read. */
    const expression = (s: string, at: number) => (/['`]/.test(s) ? this.script(`(${s})`, at - 1).slice(1, -1) : s)
    type Node = NonNullable<NonNullable<typeof d.template>['ast']>['children'][number]
    const walk = (nodes: Node[]) => {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]
        if (n.type === 2 || n.type === 5) {
          // texts and values in a row make one sentence
          const run: Node[] = []
          while (i < nodes.length && (nodes[i].type === 2 || nodes[i].type === 5)) run.push(nodes[i++])
          i--
          const parts: string[] = []
          const whole = run.map(r => { if (r.type === 2) return r.content; const e = (r as unknown as { content: { loc: { source: string; start: { offset: number } } } }).content.loc; parts.push(expression(e.source, e.start.offset)); return `{${parts.length - 1}}` }).join('')
          const from = run[0].loc.start.offset, to = run.at(-1)!.loc.end.offset, en = this.text(tidy(whole), from, { sure: true })
          cuts.push({ from, to, as: fill(en === undefined ? whole : around(whole, en), parts, e => `{{ ${e} }}`, s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')) })
        } else if (n.type === 1) {
          for (const p of n.props) {
            if (p.type === 6 && p.value && !/^(class|id|name|type|href|rel|target|role|for|slot|kind|is|tag|d|viewBox|fill|stroke|autocomplete|spellcheck|style|inputmode|appear|mode)$/.test(p.name)) {
              const en = this.text(tidy(p.value.content), p.value.loc.start.offset, { sure: /^(title|placeholder|alt|label|aria-label|about|text)$/.test(p.name) })
              if (en !== undefined) cuts.push({ from: p.value.loc.start.offset, to: p.value.loc.end.offset, as: `"${en.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` })
            } else if (p.type === 7 && p.exp && p.name !== 'for' && p.name !== 'slot' && /['`]/.test(p.exp.loc.source)) {
              // inside double quotes: none can come in with the English
              const source = p.exp.loc.source, handler = p.name === 'on' && /;/.test(source)
              const as = handler ? this.script(source, p.exp.loc.start.offset) : expression(source, p.exp.loc.start.offset)
              cuts.push({ from: p.exp.loc.start.offset, to: p.exp.loc.end.offset, as: as === source ? source : as.replace(/"/g, '&quot;') })
            } else if (p.type === 7 && p.name === 'for' && p.exp && /['`]/.test(p.exp.loc.source)) {
              const source = p.exp.loc.source, k = source.search(/\s(?:in|of)\s/) + 4
              cuts.push({ from: p.exp.loc.start.offset, to: p.exp.loc.end.offset, as: source.slice(0, k) + expression(source.slice(k), p.exp.loc.start.offset + k).replace(/"/g, '&quot;') })
            }
          }
          walk(n.children as Node[])
        }
      }
    }
    if (d.template?.ast) walk(d.template.ast.children as Node[])
    return apply(code, cuts, 0, code.length)
  }
}
const quote = (s: string, q: string) => q + s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replaceAll(q, `\\${q}`) + q
function apply(code: string, cuts: { from: number; to: number; as: string }[], from: number, to: number) {
  let out = '', at = from
  for (const c of cuts.sort((a, b) => a.from - b.from)) { out += code.slice(at, c.from) + c.as; at = c.to }
  return out + code.slice(at, to)
}

const read = (r: Reader, file: string, code: string) => (file.endsWith('.vue') ? r.page(code) : r.script(code))
export function textsOf(file: string, code: string): Text[] { const r = new Reader(null, file); read(r, file, code); return r.found.sort((a, b) => a.at - b.at) }
export const translated = (file: string, code: string, to: Dictionary) => read(new Reader(to, file), file, code)
