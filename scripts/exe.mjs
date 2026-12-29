// Makes "PoE Hub.exe" on this computer from windows/PoEHub.cs, with the compiler that is part of Windows. Nothing to
// download, and Git never has to replace a program that is running. Without it the hub still opens with start.cmd.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const at = (...p) => path.resolve(import.meta.dirname, '..', ...p), exe = at('PoE Hub.exe')
const time = f => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0
const sources = ['PoEHub.cs', 'app.manifest', 'hub.ico'].map(f => at('windows', f))
const csc = ['Framework64', 'Framework'].map(d => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', d, 'v4.0.30319', 'csc.exe')).find(f => fs.existsSync(f))

if (process.platform === 'win32' && time(exe) < Math.max(...sources.map(time))) try {
  if (!csc) throw new Error('csc.exe?')
  const [made, old] = [at('data', 'new.exe'), at('data', 'old.exe')]
  fs.mkdirSync(at('data'), { recursive: true })
  execFileSync(csc, ['/nologo', '/target:winexe', '/optimize', '/codepage:65001', `/win32icon:${sources[2]}`, `/win32manifest:${sources[1]}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', `/out:${made}`, sources[0]], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  // Windows lets a running program be moved, not overwritten
  fs.rmSync(old, { force: true })
  if (fs.existsSync(exe)) fs.renameSync(exe, old)
  fs.renameSync(made, exe)
} catch (e) { console.log(`PoE Hub.exe: ${e.stdout?.trim() || e.message}`) }
