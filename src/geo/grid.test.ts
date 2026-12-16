import { describe, expect, it } from 'vitest'
import { gridStep } from './grid'

describe('gridStep', () => {
  it('draws every tile when tiles are far enough apart', () => {
    expect(gridStep(64, 64 * 8)).toBe(1)
    expect(gridStep(64, 64 * 20)).toBe(1)
  })

  it('doubles the step until lines are far enough apart', () => {
    expect(gridStep(256, 256 * 4)).toBe(2)
    expect(gridStep(4096, 800)).toBe(64) // 800 / 4096 px per tile × 64 = 12.5 px
    expect(gridStep(4096, 400)).toBe(128)
  })

  it('returns the whole map when even one cell is too small', () => {
    expect(gridStep(64, 4)).toBe(64)
    expect(gridStep(64, 0)).toBe(64)
  })

  it('accepts a custom minimum spacing', () => {
    expect(gridStep(256, 256, 4)).toBe(4)
  })
})
