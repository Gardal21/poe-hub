import fs from 'node:fs'
import path from 'node:path'
import type { TreeData } from '../shared/types.ts'
import { getBuild, loaded } from './builds.ts'
import { DATA } from './config.ts'
import { askBuild, engineInfo } from './engine.ts'

const FORMAT = 1
/** Shape of the passive tree used by a build; the same for every build on that version. */
export async function treeOf(id: unknown): Promise<TreeData> {
  const row = getBuild(id), l = loaded(row)
  const { tree } = await askBuild(row.game, l, null)
  const file = path.join(DATA, `tree-${row.game}-${String(tree).replace(/[^\w]/g, '')}.json`), version = `${engineInfo(row.game)?.commit}/${FORMAT}`
  if (fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (saved.made === version) return saved
  }
  const data = { ...await askBuild(row.game, l, { cmd: 'tree' }), made: version }
  fs.writeFileSync(file, JSON.stringify(data))
  return data
}
