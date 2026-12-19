import { describe, expect, it } from 'vitest'
import { ScenarioMap, Slope } from './map'

/** A deterministic pseudo-random generator (mulberry32). */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A 64 × 64 map with valid random hills between 0 and about 20. */
function hills(seed: number): ScenarioMap {
  const map = new ScenarioMap(64, 64)
  const next = random(seed)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const left = x > 0 ? map.height[map.index(x - 1, y)] : 10
      const up = y > 0 ? map.height[map.index(x, y - 1)] : left
      const lo = Math.max(left, up) - 1
      const hi = Math.min(left, up) + 1
      map.height[map.index(x, y)] = Math.max(0, lo + Math.floor(next() * (hi - lo + 1)))
    }
  }
  return map
}

/** The highest valid heights at or below `heights` with `fixed` corners at most `h`, by relaxing. */
function bruteLower(map: ScenarioMap, fixed: number[], h: number): Uint8Array {
  const out = map.height.slice()
  for (const c of fixed) out[c] = Math.min(out[c], h)
  for (let changed = true; changed;) {
    changed = false
    for (let i = 0; i < map.size; i++) {
      const x = i % map.sizeX
      const around = [
        x > 0 ? i - 1 : -1,
        x < map.maxX ? i + 1 : -1,
        i - map.sizeX,
        i + map.sizeX,
      ].filter((n) => n >= 0 && n < map.size)
      for (const n of around) {
        if (out[i] > out[n] + 1) {
          out[i] = out[n] + 1
          changed = true
        }
      }
    }
  }
  return out
}

describe('ScenarioMap', () => {
  it('reads slopes from the four corners', () => {
    const map = new ScenarioMap(64, 64)
    map.height.fill(2)
    const [n, w, e] = map.corners(10, 10)
    map.height[n] = 3
    expect(map.slope(10, 10)).toEqual({ slope: Slope.N, z: 2 })
    map.height[w] = 3
    expect(map.slope(10, 10)).toEqual({ slope: Slope.NW, z: 2 })
    map.height[e] = 1
    expect(map.slope(10, 10)).toEqual({ slope: Slope.steep | Slope.N | Slope.W | Slope.S, z: 1 })
  })

  it('clamps corners on the last row and column', () => {
    const map = new ScenarioMap(64, 64)
    expect(map.corners(63, 63)).toEqual([
      map.index(63, 63),
      map.index(63, 63),
      map.index(63, 63),
      map.index(63, 63),
    ])
  })

  describe('lowerCorners', () => {
    it('digs a pit with every step at most 1', () => {
      const map = new ScenarioMap(64, 64)
      map.height.fill(8)
      const changed = map.lowerCorners(map.corners(30, 30), 2)
      expect(map.heightsValid()).toBe(true)
      expect(map.slope(30, 30)).toEqual({ slope: Slope.flat, z: 2 })
      // A cone: 1 higher for each step away, untouched from 6 steps away.
      expect(map.height[map.index(29, 30)]).toBe(3)
      expect(map.height[map.index(26, 30)]).toBe(6)
      expect(map.height[map.index(24, 30)]).toBe(8)
      expect(new Set(changed).size).toBe(changed.length)
      expect(changed.length).toBe(map.height.filter((h) => h < 8).length)
    })

    it('lowers no more than it has to, on random hills', () => {
      for (let seed = 1; seed <= 20; seed++) {
        const map = hills(seed)
        expect(map.heightsValid()).toBe(true)
        const next = random(seed * 7)
        const x = 1 + Math.floor(next() * 60)
        const y = 1 + Math.floor(next() * 60)
        const corners = [...map.corners(x, y), ...map.corners(x + 1, y)]
        const h = Math.floor(next() * 4)
        const expected = bruteLower(map, corners, h)
        const before = map.height.slice()
        const changed = map.lowerCorners(corners, h)
        expect(map.height).toEqual(expected)
        expect(map.heightsValid()).toBe(true)
        const lowered = new Set<number>()
        for (let i = 0; i < map.size; i++) if (map.height[i] !== before[i]) lowered.add(i)
        expect(new Set(changed)).toEqual(lowered)
      }
    })

    it('leaves lower corners alone', () => {
      const map = new ScenarioMap(64, 64)
      map.height.fill(1)
      expect(map.lowerCorners(map.corners(5, 5), 3)).toEqual([])
    })
  })
})
