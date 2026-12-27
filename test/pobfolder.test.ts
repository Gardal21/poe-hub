import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asFolder, copyInstalled, findInstalled, fromRegistry, lookInto, readList, released } from '../server/pobfolder.ts'

const sha = (s: string) => createHash('sha1').update(s).digest('hex')
const source = (repo: string) => `<Source url="https://raw.githubusercontent.com/PathOfBuildingCommunity/${repo}/{branch}/" part="default"/>`
let top = ''
beforeEach(() => { top = fs.mkdtempSync(path.join(os.tmpdir(), 'pob-')) })
afterEach(() => fs.rmSync(top, { recursive: true, force: true }))

/** A Path of Building as its installer leaves it: everything in one folder, the list with its attributes in any order. */
function make(where: string, version = '0.28.1', repo = 'PathOfBuilding-PoE2') {
  const dir = path.join(top, where), put = (name: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text) }
  const files: [string, string, string][] = [['Launch.lua', 'program', 'a\nb\n'], ['lua51.dll', 'runtime', 'dll'], ['TreeData/0_4/tree.lua', 'tree', 'tree'], ['Assets/ring.png', 'program', 'png'], ['help.txt', 'default', 'help'], ['Data/One Two.lua', 'program', 'spaced']]
  for (let i = 0; i < 100; i++) files.push([`Data/${i}.lua`, 'program', `return ${i}\n`])
  for (const [name, , text] of files) put(name, text)
  // the first is listed with the line ends of Windows
  put('manifest.xml', `<PoBVersion>\n<Version branch="master" number="${version}" platform="win32"/>\n${source(repo)}\n${files.map(([n, part, t]) => `<File sha1="${sha(n === 'Launch.lua' ? t.replaceAll('\n', '\r\n') : t)}" part="${part}" name="${n.replaceAll(' ', '{space}')}"/>`).join('\n')}\n</PoBVersion>`)
  return dir
}

describe('a Path of Building already installed', () => {
  it('is found where its installer puts it, the latest first, and only for its own game', async () => {
    make('Roaming/Path of Building Community (PoE2)', '0.27.0'); make('home/Downloads/PathOfBuilding-PoE2-Portable', '0.28.1'); make('Roaming/Path of Building Community', '2.69.1', 'PathOfBuilding')
    const env = { APPDATA: path.join(top, 'Roaming'), USERPROFILE: path.join(top, 'home') }
    expect(await findInstalled('poe2', [], env, false)).toMatchObject({ version: '0.28.1', game: 'poe2' })
    expect(await findInstalled('poe1', [], env, false)).toMatchObject({ version: '2.69.1' })
    expect(await findInstalled('poe2', [make('elsewhere', '0.29.0')], env, false)).toMatchObject({ version: '0.29.0' })
    expect(await findInstalled('poe2', [], {}, false)).toBeNull()
  })
  it('is copied as the repository has it, without what the calculations never read', async () => {
    const to = path.join(top, 'copy')
    await copyInstalled(lookInto(make('pob'))!, to)
    for (const f of ['src/Launch.lua', 'runtime/lua51.dll', 'src/TreeData/0_4/tree.lua', 'src/Data/One Two.lua', 'manifest.xml']) expect(fs.existsSync(path.join(to, f)), f).toBe(true)
    for (const f of ['src/Assets/ring.png', 'help.txt']) expect(fs.existsSync(path.join(to, f)), f).toBe(false)
  })
  it('is refused when a file has been changed or is missing', async () => {
    const dir = make('pob'), it = lookInto(dir)!
    fs.writeFileSync(path.join(dir, 'Data/7.lua'), 'return 8\n')
    await expect(copyInstalled(it, path.join(top, 'a'))).rejects.toThrow('7.lua non è quello originale')
    fs.rmSync(path.join(dir, 'Data/7.lua'))
    await expect(copyInstalled(it, path.join(top, 'b'))).rejects.toThrow('manca Data/7.lua')
  })
  it('never writes outside the copy', async () => {
    const it = lookInto(make('pob'))!
    it.files.push({ name: '../../out.lua', part: 'program', sha1: sha('x') })
    await expect(copyInstalled(it, path.join(top, 'c/d'))).rejects.toThrow('fuori dalla cartella')
  })
  it('is not any other folder', () => { fs.mkdirSync(path.join(top, 'x')); expect(lookInto(path.join(top, 'x'))).toBeNull(); expect(readList('<a/>')).toBeNull() })
  it('takes the folder as people paste it', () => { const dir = make('My PoB'); expect(asFolder(`"${dir}"`)).toBe(dir); expect(asFolder(path.join(dir, 'Path of Building.exe'))).toBe(dir) })
})

it('reads the folders out of the programs Windows knows', () => {
  const text = ['HKEY_CURRENT_USER\\Software\\Uninstall\\Git', '    DisplayName    REG_SZ    Git', '    InstallLocation    REG_SZ    C:\\Git', '',
    'HKEY_CURRENT_USER\\Software\\Uninstall\\PoB2', '    DisplayName    REG_SZ    Path of Building Community (PoE2)', '    UninstallString    REG_SZ    "D:\\Giochi\\PoB 2\\Uninstall.exe" /S', '    InstallLocation    REG_SZ    D:\\Giochi\\PoB 2', ''].join('\r\n')
  expect(fromRegistry(text)).toEqual(['D:\\Giochi\\PoB 2', 'D:\\Giochi\\PoB 2'])
})
it('knows when a version came out', () => { expect(released('VERSION[0.28.1][2026/12/24]\n\n--- x')).toBe('2026-12-24T00:00:00Z'); expect(released('?')).toBeNull() })
