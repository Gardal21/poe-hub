import { expect, it } from 'vitest'
import { later } from '../server/engine.ts'

it('tells a later version of Path of Building from the same one and from an earlier one', () => {
  expect(later('0.28.1', '0.27.0')).toBe(true)
  expect(later('2.10.0', '2.9.3')).toBe(true)
  expect(later('0.28.1', '0.28.1')).toBe(false)
  expect(later('0.27.0', '0.28.1')).toBe(false)
})
