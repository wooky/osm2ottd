import { describe, expect, it } from 'vitest'
import {
  EXAGGERATION,
  H_MAX,
  H_MIN,
  landRange,
  recommendedHeight,
  seaFromElevation,
  toGrey,
} from './heights'

const land = (n: number) => new Uint8Array(n)

describe('toGrey', () => {
  it('maps the lowest land to 1 and the highest to 255', () => {
    expect([...toGrey([-10, 117, 244], land(3))]).toEqual([1, 128, 255])
  })

  it('writes sea as 0 and leaves its depth out of the land range', () => {
    const grey = toGrey([-4000, 10, 20, -3], [1, 0, 0, 1])
    expect([...grey]).toEqual([0, 1, 255, 0])
  })

  it('keeps land below sea level as land', () => {
    expect([...toGrey([-7, -5, 3], land(3))]).toEqual([1, 52, 255])
  })

  it('rounds half up', () => {
    // Range 0–254: grey = 1 + elevation, so 0.5 rounds to 2 and 1.49 to 2.
    expect([...toGrey([0, 254, 0.5, 1.49, 252.5], land(5))]).toEqual([1, 255, 2, 2, 254])
  })

  it('gives land of a single elevation grey 1', () => {
    expect([...toGrey([12, 12, 12], [0, 0, 1])]).toEqual([1, 1, 0])
  })

  it('gives all 0 when there is no land', () => {
    expect([...toGrey([-10, -20], [1, 1])]).toEqual([0, 0])
  })

  it('never gives higher ground a lower grey', () => {
    // A deterministic pseudo-random spread of elevations.
    const elevations = Array.from({ length: 2000 }, (_, i) => Math.sin(i * 12.9898) * 4375.5)
    const grey = toGrey(elevations, land(elevations.length))
    const order = elevations.map((_, i) => i).sort((a, b) => elevations[a] - elevations[b])
    for (let i = 1; i < order.length; i++) {
      expect(grey[order[i]]).toBeGreaterThanOrEqual(grey[order[i - 1]])
    }
    expect(Math.min(...grey)).toBe(1)
    expect(Math.max(...grey)).toBe(255)
  })

  it('rejects mismatched lengths', () => {
    expect(() => toGrey([1, 2], [0])).toThrow(/2 elevations but 1/)
  })
})

describe('seaFromElevation', () => {
  it('makes sea of everything at or below 0 m', () => {
    expect([...seaFromElevation([-5, 0, 0.01, 300, -0.5])]).toEqual([1, 1, 0, 0, 1])
  })
})

describe('landRange', () => {
  it('ignores sea tiles', () => {
    expect(landRange([-50, 3, 7, 900], [1, 0, 0, 1])).toEqual({ min: 3, max: 7 })
    expect(landRange([1], [1])).toBeNull()
  })
})

describe('recommendedHeight', () => {
  it('is true-scale levels times the exaggeration', () => {
    // 1,000 m of relief on 100 m tiles: 20 levels at true scale.
    expect(recommendedHeight([0, 1000], land(2), 100)).toBe(20 * EXAGGERATION)
  })

  it('never goes below the minimum for flat land', () => {
    // A polder landscape: 10 m of relief on 160 m tiles.
    expect(recommendedHeight([-5, 5], land(2), 160)).toBe(H_MIN)
    expect(recommendedHeight([3, 3], land(2), 160)).toBe(H_MIN)
  })

  it('is capped at OpenTTD’s limit', () => {
    expect(recommendedHeight([0, 8000], land(2), 30)).toBe(H_MAX)
  })

  it('ignores the sea’s depth', () => {
    expect(recommendedHeight([-4000, 0, 1000], [1, 0, 0], 100)).toBe(20 * EXAGGERATION)
  })

  it('falls back to the minimum when there is no land', () => {
    expect(recommendedHeight([-100], [1], 100)).toBe(H_MIN)
  })

  it('rejects an invalid tile size', () => {
    expect(() => recommendedHeight([0], land(1), 0)).toThrow(/Invalid tile size/)
  })
})
