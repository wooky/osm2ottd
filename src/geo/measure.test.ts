import { describe, expect, it } from 'vitest'
import { realWorldSize } from './measure'

describe('realWorldSize', () => {
  it('measures a 1° × 1° box at the equator as about 111 km each way', () => {
    const s = realWorldSize({ north: 0.5, south: -0.5, east: 0.5, west: -0.5 }, 256, 256)
    expect(s.widthM / 1000).toBeCloseTo(111.2, 0)
    expect(s.heightM / 1000).toBeCloseTo(111.2, 0)
    expect(s.metresPerTile).toBeCloseTo(111_195 / 256, -1)
  })

  it('halves the east–west width at 60° latitude', () => {
    const s = realWorldSize({ north: 60.5, south: 59.5, east: 1, west: 0 }, 64, 64)
    expect(s.widthM / s.heightM).toBeCloseTo(0.5, 2)
  })

  it('accounts for non-square maps', () => {
    const s = realWorldSize({ north: 0.5, south: -0.5, east: 1, west: -1 }, 512, 256)
    expect(s.metresPerTile).toBeCloseTo(s.widthM / 512, -1)
    expect(s.metresPerTile).toBeCloseTo(s.heightM / 256, -1)
  })

  it('handles boxes across the antimeridian', () => {
    const s = realWorldSize({ north: 0.5, south: -0.5, east: 180.5, west: 179.5 }, 64, 64)
    expect(s.widthM / 1000).toBeCloseTo(111.2, 0)
  })
})
