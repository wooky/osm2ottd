import { describe, expect, it } from 'vitest'
import {
  EXAGGERATION,
  fixSlopes,
  H_MAX,
  H_MIN,
  importHeights,
  landRange,
  mapDimensions,
  MAX_TRIMMED_SHARE,
  recommendedHeight,
  scaleLimit,
  seaFromElevation,
  toGrey,
  trimmedShare,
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

describe('scaleLimit', () => {
  it('is true-scale levels times the exaggeration', () => {
    // 1,000 m of relief on 100 m tiles: 20 levels at true scale.
    expect(scaleLimit([0, 1000], land(2), 100)).toBe(20 * EXAGGERATION)
  })

  it('never goes below the minimum for flat land', () => {
    // A polder landscape: 10 m of relief on 160 m tiles.
    expect(scaleLimit([-5, 5], land(2), 160)).toBe(H_MIN)
    expect(scaleLimit([3, 3], land(2), 160)).toBe(H_MIN)
  })

  it('is capped at OpenTTD’s limit', () => {
    expect(scaleLimit([0, 8000], land(2), 30)).toBe(H_MAX)
  })

  it('ignores the sea’s depth', () => {
    expect(scaleLimit([-4000, 0, 1000], [1, 0, 0], 100)).toBe(20 * EXAGGERATION)
  })

  it('falls back to the minimum when there is no land', () => {
    expect(scaleLimit([-100], [1], 100)).toBe(H_MIN)
  })

  it('rejects an invalid tile size', () => {
    expect(() => scaleLimit([0], land(1), 0)).toThrow(/Invalid tile size/)
  })
})

describe('importHeights', () => {
  it('rotates counter clockwise and scales grey like OpenTTD', () => {
    // Pixels [0, 1, 255] in one row become tiles [255, 1, 0] reversed: x = width − 1 − column.
    expect([...importHeights([0, 1, 255], 3, 1, 30)]).toEqual([30, 1, 0])
    // 1 + (128 − 1) × 30 / 255 = 15.9, rounded down.
    expect([...importHeights([128, 0, 0, 128], 2, 2, 30)]).toEqual([0, 15, 15, 0])
  })
})

describe('importHeights, clockwise', () => {
  it('puts pixel (c, r) on tile (r, c), with the map height × width', () => {
    expect(mapDimensions(3, 1, 'clockwise')).toEqual({ sizeX: 1, sizeY: 3 })
    expect(mapDimensions(3, 1, 'counter-clockwise')).toEqual({ sizeX: 3, sizeY: 1 })
    expect([...importHeights([0, 1, 255], 3, 1, 30, 'clockwise')]).toEqual([0, 1, 30])
    // Pixels (0,0) = 128, (1,0) = 0, (0,1) = 0, (1,1) = 200 on a 2 × 2 map.
    expect([...importHeights([128, 0, 0, 200], 2, 2, 30, 'clockwise')]).toEqual([15, 0, 0, 24])
  })

  it('is the counter-clockwise import of the image turned to match', () => {
    // Clockwise tile (r, c) is counter-clockwise tile (W' − 1 − c', r') of an image W' = height
    // wide, so pixel (c, r) moves to (c', r') = (height − 1 − r, c).
    const [w, h] = [5, 3]
    let seed = 7
    const grey = Uint8Array.from({ length: w * h }, () => {
      seed = (seed * 75 + 74) % 65537
      return seed % 256
    })
    const turned = new Uint8Array(w * h)
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) turned[c * h + (h - 1 - r)] = grey[r * w + c]
    }
    expect([...importHeights(grey, w, h, 80, 'clockwise')]).toEqual([
      ...importHeights(turned, h, w, 80, 'counter-clockwise'),
    ])
    expect(trimmedShare(grey, w, h, 200, 'clockwise')).toBe(
      trimmedShare(turned, h, w, 200, 'counter-clockwise'),
    )
  })
})

describe('fixSlopes', () => {
  it('lowers a spike to one above its neighbours', () => {
    const t = Uint8Array.from([0, 5, 0])
    fixSlopes(t, 3, 1)
    expect([...t]).toEqual([0, 1, 0])
  })

  it('turns a cliff into a ramp, scanning back from the far side', () => {
    const t = Uint8Array.from([5, 5, 0])
    fixSlopes(t, 3, 1)
    expect([...t]).toEqual([2, 1, 0])
  })

  it('leaves slopes of one level per tile alone', () => {
    const t = Uint8Array.from([0, 1, 2, 1, 2, 3])
    fixSlopes(t, 3, 2)
    expect([...t]).toEqual([0, 1, 2, 1, 2, 3])
  })
})

describe('trimmedShare', () => {
  it('counts the land tiles slope fixing lowers', () => {
    // One spike among four land tiles; the sea tile is not counted.
    expect(trimmedShare([0, 1, 255, 1, 1], 5, 1, 30)).toBe(1 / 4)
    expect(trimmedShare([1, 2, 3, 4], 4, 1, 255)).toBe(0)
    expect(trimmedShare([0, 0], 2, 1, 255)).toBe(0)
  })
})

describe('recommendedHeight', () => {
  const size = 64
  /** A ramp rising 8 grey values per column, with elevations of 10 m per grey value. */
  const ramp = Uint8Array.from({ length: size * size }, (_, k) => 1 + Math.min(254, (k % size) * 8))
  const input = (grey: Uint8Array, metresPerTile: number) => ({
    elevations: Float32Array.from(grey, (g) => g * 10),
    sea: new Uint8Array(grey.length),
    grey,
    width: size,
    height: size,
    metresPerTile,
  })

  it('stops where slope fixing would lower more than the allowed share of land', () => {
    const peak = recommendedHeight(input(ramp, 100))
    expect(peak).toBeLessThan(
      scaleLimit(
        input(ramp, 100).elevations,
        ramp.map(() => 0),
        100,
      ),
    )
    expect(trimmedShare(ramp, size, size, peak)).toBeLessThanOrEqual(MAX_TRIMMED_SHARE)
    expect(trimmedShare(ramp, size, size, peak + 1)).toBeGreaterThan(MAX_TRIMMED_SHARE)
  })

  it('keeps to the scale limit on gentle terrain', () => {
    // 2,540 m of relief on 4 km tiles: 1.27 levels at true scale, so the minimum.
    expect(recommendedHeight(input(ramp, 4000))).toBe(H_MIN)
  })

  it('never goes below the minimum, even on terrain too steep for it', () => {
    const cliff = Uint8Array.from({ length: size * size }, (_, k) => (k % size < 32 ? 1 : 255))
    expect(trimmedShare(cliff, size, size, H_MIN)).toBeGreaterThan(MAX_TRIMMED_SHARE)
    expect(recommendedHeight(input(cliff, 10))).toBe(H_MIN)
  })

  it('simulates the rotation the map will be loaded with', () => {
    // Loading clockwise is loading the turned image counter clockwise (see importHeights).
    const turned = new Uint8Array(size * size)
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) turned[c * size + (size - 1 - r)] = ramp[r * size + c]
    }
    const cw = recommendedHeight({ ...input(ramp, 100), rotation: 'clockwise' })
    expect(cw).toBe(recommendedHeight(input(turned, 100)))
    expect(cw).toBeGreaterThan(H_MIN)
    expect(trimmedShare(ramp, size, size, cw, 'clockwise')).toBeLessThanOrEqual(MAX_TRIMMED_SHARE)
    expect(trimmedShare(ramp, size, size, cw + 1, 'clockwise')).toBeGreaterThan(MAX_TRIMMED_SHARE)
  })

  it('rejects grey values that do not match the map size', () => {
    expect(() => recommendedHeight({ ...input(ramp, 100), width: 32 })).toThrow(/grey values/)
  })
})
