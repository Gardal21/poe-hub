import { ref, watch } from 'vue'
import type { CraftMethod, CraftReason, CraftRoute, Game } from '../../shared/types.ts'
import { describe, leads, odds, situation } from '../craft/words.ts'

/** What may come out of a step. `to`: the step it leads to, -1 when the item is finished, null when it is time to stop. */
export interface Outcome { chance: string; text: string; tone: 'up' | 'down' | ''; to: number | null; /** the same in a word, where the text does not say it */ where?: string }
export interface Step { title: string; icons: string[]; /** a white base instead of something to use */ base?: string; when: string; why: CraftReason[]; cost: string; then: Outcome[] }
/** A strategy being followed in the game, already in words: it stays the same whatever happens on the crafting page. */
export interface Followed { game: Game; name: string; base: string; goal: string[]; cost: string; steps: Step[]; at: number; /** how many times the step on screen was done again */ again?: number }

type Money = (n: number | null) => string
export const stepsOfMethod = (m: CraftMethod, names: string[], sides: ('Prefix' | 'Suffix')[], most: number, money: Money): Step[] => m.steps.map((s, i) => ({
  title: s.label, icons: [...s.parts].reverse().slice(0, 3).map(p => p.name), when: i ? situation(s.state, names, sides, most) : '', why: s.why, cost: money(s.cost),
  then: s.then.map(t => ({ chance: odds(t.chance), ...leads(t, i), to: t.kind === 'done' ? -1 : t.kind === 'step' ? t.step : null })),
}))
export const stepsOfRoute = (r: CraftRoute, names: string[], game: Game, base: string, money: Money): Step[] => r.steps.map((s, i) => ({
  title: s.name === 'Base nuova' ? `Base nuova (${base})` : s.name, icons: s.id === 'base' ? [] : s.parts.slice(0, 1).map(p => p.name), base: s.id === 'base' ? base : undefined,
  when: describe(s.when[0].state, names, game), why: s.why ?? [], cost: money(s.cost),
  then: s.then.slice(0, 5).map(t => ({ chance: odds(t.chance), text: `${describe(t.state, names, game)}${t.similar ? ' o simile' : ''}`, tone: t.step < 0 ? 'up' as const : '' as const, to: t.step < 0 ? -1 : t.step, where: t.step < 0 ? 'finito' : t.step === i ? 'riprova' : `passo ${t.step + 1}` })),
}))

const KEY = 'overlay:craft'
const read = (): Followed | null => { try { const f = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Followed | null; return f?.steps?.length ? f : null } catch { return null } }
export const followed = ref(read())
watch(followed, f => { try { if (f) localStorage.setItem(KEY, JSON.stringify(f)); else localStorage.removeItem(KEY) } catch { /* it lasts as long as the page */ } }, { deep: true })
