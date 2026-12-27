import { describe, expect, it } from 'vitest'
import type { EngineUpdate } from '../shared/types.ts'
import { explain } from '../server/enginefail.ts'
import { stage } from '../src/ui/engine.ts'

describe('what went wrong while installing Path of Building', () => {
  const fail = (stderr: string, more = {}) => explain({ message: `Command failed: git clone\n${stderr}`, stderr, ...more })
  it('names the program that is missing', () => {
    expect(explain({ code: 'ENOENT', path: 'git', message: 'spawn git ENOENT' })).toContain('Serve Git')
    expect(explain({ code: 'ENOENT', path: 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe', message: 'spawn csc.exe ENOENT' })).toContain('.NET Framework')
  })
  it('tells the network from the disk', () => {
    expect(fail("fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com")).toContain('GitHub non risponde')
    expect(fail('error: RPC failed; curl 28 Operation too slow. Less than 1000 bytes/sec transferred the last 120 seconds')).toContain('GitHub non risponde')
    expect(fail('fatal: write error: No space left on device')).toContain('disco è pieno')
  })
  it('repeats the last line of anything else', () => expect(fail('warning: x\nfatal: strange thing\n')).toBe('fatal: strange thing'))
})

describe('how far the download is', () => {
  const u = (more: Partial<EngineUpdate>): EngineUpdate => ({ queue: ['poe2', 'poe1'], mb: 0, copying: false, errors: {}, ...more })
  it('says nothing about a game nobody is waiting for', () => expect(stage(u({ queue: ['poe1'] }), 'poe2', true)).toBeNull())
  it('fills up the first time and never goes past the end', () => {
    expect(stage(u({}), 'poe2', true)!.part).toBeUndefined()
    expect(stage(u({ mb: 10 }), 'poe2', true)).toMatchObject({ part: .5 })
    expect(stage(u({ mb: 40 }), 'poe2', true)).toMatchObject({ part: 1 })
    expect(stage(u({ mb: 3 }), 'poe2', false)!.part).toBeUndefined()
  })
  it('says when the files come from this computer', () => expect(stage(u({ copying: true }), 'poe2', true)!.text).toContain('hai già'))
  it('lets the second game wait', () => expect(stage(u({ mb: 10 }), 'poe1', true)!.text).toContain('In coda'))
})
