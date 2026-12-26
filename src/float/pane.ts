import { nextTick, reactive, ref, shallowRef, watch } from 'vue'
import { moved, tidy, type PanelId } from './taste.ts'

// The small window that stays over the game. It is a window of the browser with a piece of the hub drawn in it: it knows nothing of the game,
// and all it reads is what was copied, when somebody clicks on it.
interface Floating { requestWindow(o: { width: number; height: number }): Promise<Window> }
const floating = (window as { documentPictureInPicture?: Floating }).documentPictureInPicture
/** Only Chrome and Edge can keep a window over all the others. */
export const canPin = !!floating

const KEY = 'overlay'
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }
export const taste = reactive(tidy(read()))
watch(taste, t => { try { localStorage.setItem(KEY, JSON.stringify(t)) } catch { /* it lasts as long as the page */ } })
/** Puts a panel where another one is. */
export const place = (id: PanelId, to: PanelId) => { taste.order = moved(taste.order, id, to) }
export const flip = (list: 'off' | 'shut', id: PanelId) => { taste[list] = taste[list].includes(id) ? taste[list].filter(x => x !== id) : [...taste[list], id] }

export const pane = shallowRef<Window | null>(null)
export const pinned = ref(false)
/** Only a click on the hub's own page may raise a window over the others: somebody asked for it from the window. */
export const awaited = ref(false)
/** Too low for the panels: one line with the last item. */
export const strip = ref(false)
const LOW = 130, LINE = 50

function dress(w: Window) {
  const d = w.document
  // a blank window would be drawn with the rules of twenty years ago
  if (d.compatMode === 'BackCompat') { d.open(); d.write('<!doctype html><html><head></head><body></body></html>'); d.close() }
  d.title = 'PoE Hub'; d.documentElement.lang = 'it'
  document.querySelectorAll<HTMLElement>('link[rel=stylesheet], style').forEach(s => { const copy = s.cloneNode(true) as HTMLLinkElement; if (copy.href) copy.href = (s as HTMLLinkElement).href; d.head.append(copy) })
}
function measure(w: Window) {
  strip.value = w.innerHeight < LOW
  if (!strip.value && w.innerWidth && w.innerHeight) { taste.w = w.innerWidth; taste.h = w.innerHeight }
}
/** `pin`: over everything else. The panels move from the window open before, with what they were showing. */
export async function openPane(pin = canPin) {
  const old = pane.value
  awaited.value = false
  if (old && old.screenX > -30_000) { taste.x = old.screenX; taste.y = old.screenY }
  const w = pin && floating ? await floating.requestWindow({ width: taste.w, height: taste.h }) : window.open('', 'poe-hub-overlay', `popup,width=${taste.w},height=${taste.h},left=${taste.x},top=${taste.y}`)
  if (!w) throw new Error('Il browser ha bloccato la finestra: permetti i popup per questa pagina.')
  dress(w)
  w.addEventListener('pagehide', () => { if (pane.value === w) { pane.value = null; awaited.value = false } })
  w.addEventListener('resize', () => { if (pane.value === w) measure(w) })
  pane.value = w; pinned.value = pin && canPin; strip.value = false
  await nextTick()
  old?.close()
}
export function closePane() { pane.value?.close(); pane.value = null; awaited.value = false }
// the window lives in this page: without it nothing in it would work any more
addEventListener('pagehide', () => pane.value?.close())

/** From the panels to one line and back. */
export function fold() {
  const w = pane.value
  if (!w) return
  // the browser may have opened it with a size of its own: that is the one to come back to
  measure(w)
  const [side, top] = [w.outerWidth - w.innerWidth, w.outerHeight - w.innerHeight], tall = strip.value
  try { w.resizeTo(taste.w + side, (tall ? Math.max(taste.h, LOW + 100) : LINE) + top) } catch { /* the browser wants a click just made */ }
}
/** Brings the hub's page to the front. */
export function toHub(hash?: string) {
  if (hash !== undefined) location.hash = hash
  // the one asking has to be the window that was clicked
  try { (pane.value as unknown as { Function: FunctionConstructor } | null)?.Function('opener && opener.focus()')() } catch { /* the hub is one click away */ }
  window.focus()
}
export function togglePin() {
  if (pinned.value) return openPane(false)
  awaited.value = true; toHub()
}

// ---- what was copied
export const mayRead = ref<PermissionState>('prompt')
void navigator.permissions?.query({ name: 'clipboard-read' as PermissionName }).then(p => { mayRead.value = p.state; p.onchange = () => { mayRead.value = p.state } }, () => {})
export const readCopied = (w: Window = window) => w.navigator.clipboard.readText()
