import { describe, expect, it } from 'vitest'
import { project, toMercator } from './mercator'
import { gridLines, gridStep, widthInPixels } from './grid'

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

describe('widthInPixels', () => {
  it('measures the box at a zoom level', () => {
    expect(widthInPixels({ north: 0, south: 0, east: 180, west: -180 }, 0)).toBe(256)
    expect(widthInPixels({ north: 0, south: 0, east: 45, west: 0 }, 3)).toBe(256)
  })
})

describe('gridLines', () => {
  const bounds = { north: 60, south: 40, east: 20, west: 0 }

  it('draws inner lines every step tiles on both axes', () => {
    const lines = gridLines(bounds, 256, 128, 64)
    const vertical = lines.filter(([a, b]) => a.lng === b.lng)
    const horizontal = lines.filter(([a, b]) => a.lat === b.lat)
    expect(vertical).toHaveLength(3)
    expect(horizontal).toHaveLength(1)
    vertical.forEach(([a], k) => expect(a.lng).toBeCloseTo(5 * (k + 1), 9))
    for (const [a, b] of vertical) expect([a.lat, b.lat]).toEqual([60, 40])
    for (const [a, b] of horizontal) expect([a.lng, b.lng]).toEqual([0, 20])
  })

  it('spaces horizontal lines evenly on screen, not in latitude', () => {
    const lines = gridLines(bounds, 64, 64, 16).filter(([a, b]) => a.lat === b.lat)
    const ys = lines.map(([a]) => project(a).y)
    const r = toMercator(bounds)
    const quarter = (r.bottom - r.top) / 4
    ys.forEach((y, k) => expect(y).toBeCloseTo(r.top + (k + 1) * quarter, 12))
    // The middle line sits north of the average latitude.
    expect(lines[1][0].lat).toBeGreaterThan(50)
  })

  it('draws nothing when one cell covers the whole map', () => {
    expect(gridLines(bounds, 64, 64, 64)).toEqual([])
  })

  it('skips an axis that is shorter than the step', () => {
    const lines = gridLines(bounds, 4096, 64, 128)
    expect(lines.every(([a, b]) => a.lng === b.lng)).toBe(true)
    expect(lines).toHaveLength(31)
  })
})
