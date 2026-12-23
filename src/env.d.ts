declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const c: DefineComponent<object, object, any>
  export default c
}

interface VendorRoll { value: number; min: number; max: number; dp?: boolean; option?: number }
interface VendorStat { ref: string; better: number; trade: { ids: Record<string, string[]>; inverted?: boolean } }
interface VendorMod {
  info: { type: string; generation?: string; name?: string; tier?: number; rank?: number; tags: string[] }
  stats: { stat: VendorStat; translation: { string: string; negate?: boolean }; roll?: VendorRoll }[]
}
/** The slice of upstream's ParsedItem the hub reads. */
interface VendorItem {
  rarity?: string; itemLevel?: number; quality?: number; isCorrupted?: unknown; isMirrored?: boolean; isUnidentified: boolean
  category?: string; rawText: string
  info: { name: string; refName: string; namespace: string; unique?: { base: string } }
  newMods: VendorMod[]
  statsByType: { stat: VendorStat; type: string; sources: { contributes?: VendorRoll }[] }[]
  unknownModifiers: { text: string; type: string }[]
}
interface VendorParser { parseClipboard(text: string): { isOk(): boolean; value: VendorItem; error: string } }
interface VendorData { init(lang: string): Promise<void> }

declare module 'vendor:apt/parser' { export const parseClipboard: VendorParser['parseClipboard'] }
declare module 'vendor:ee2/parser' { export const parseClipboard: VendorParser['parseClipboard'] }
declare module 'vendor:apt/assets/data' { export const init: VendorData['init'] }
declare module 'vendor:ee2/assets/data' { export const init: VendorData['init'] }
