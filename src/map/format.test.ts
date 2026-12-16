import { describe, expect, it } from 'vitest'
import { formatDistance, formatSize } from './format'

describe('formatDistance', () => {
  it.each([
    [12.4, '12 m'],
    [999.4, '999 m'],
    [999.6, '1.0 km'],
    [4_260, '4.3 km'],
    [9_960, '10 km'],
    [41_300, '41 km'],
    [1_234_567, '1,235 km'],
  ])('formats %s m as %s', (m, text) => {
    expect(formatDistance(m)).toBe(text)
  })
})

describe('formatSize', () => {
  it('shows width, height and tile size', () => {
    expect(formatSize({ widthM: 41_300, heightM: 20_400, metresPerTile: 160.2 })).toBe(
      '≈ 41 km × 20 km · 160 m per tile',
    )
  })
})
