import { describe, expect, it } from 'vitest'
import { fixSlopes, importHeights } from '../heightmap/heights'
import { ScenarioMap, Slope, TileClass } from './map'
import { seaAndShore, terrainMap } from './terrain'
import { setVoidEdges } from './tiles'

/** A deterministic pseudo-random generator (mulberry32). */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A `width × height` grey image of smooth hills with sea where they dip below a level, like the
 * heightmap step's output.
 */
function hillyGrey(width: number, height: number, seed: number): Uint8Array {
  const next = random(seed)
  const waves = Array.from({ length: 4 }, () => ({
    fx: (next() * 6 * Math.PI) / width,
    fy: (next() * 6 * Math.PI) / height,
    phase: next() * 2 * Math.PI,
  }))
  const grey = new Uint8Array(width * height)
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      let v = 0
      for (const w of waves) v += Math.sin(c * w.fx + r * w.fy + w.phase)
      grey[r * width + c] = v < -0.5 ? 0 : Math.min(255, 1 + Math.floor((v + 0.5) * 60))
    }
  }
  return grey
}

const ONE_CORNER = new Set<number>([Slope.N, Slope.E, Slope.S, Slope.W])

describe('terrainMap', () => {
  it('imports the image as OpenTTD does, counter clockwise', () => {
    for (const [width, height] of [
      [64, 64],
      [128, 64],
      [64, 256],
    ]) {
      const grey = hillyGrey(width, height, width + height)
      const expected = importHeights(grey, width, height, 120, 'counter-clockwise')
      fixSlopes(expected, width, height)
      const map = terrainMap(grey, width, height, 120)
      expect([map.sizeX, map.sizeY]).toEqual([width, height])
      expect(map.height).toEqual(expected)
      expect(map.heightsValid()).toBe(true)
    }
  })

  it("puts the image's north-east corner at tile (0, 0)", () => {
    const grey = new Uint8Array(64 * 64).fill(1)
    grey[63] = 2 // column 63, row 0: the north-east pixel
    grey[64 * 63] = 2 // column 0, row 63: the south-west pixel
    const map = terrainMap(grey, 64, 64, 255)
    expect(map.height[map.index(0, 0)]).toBe(2)
    expect(map.height[map.index(63, 63)]).toBe(2)
    expect(map.height[map.index(63, 0)]).toBe(1)
    expect(map.height[map.index(0, 63)]).toBe(1)
  })

  it('keeps the edge rows and columns at their pixels’ heights', () => {
    const map = terrainMap(new Uint8Array(64 * 64).fill(255), 64, 64, 40)
    expect(map.height[map.index(0, 0)]).toBe(40)
    expect(map.height[map.index(63, 63)]).toBe(40)
  })

  it('rejects an image of the wrong size', () => {
    expect(() => terrainMap(new Uint8Array(10), 64, 64, 40)).toThrow()
  })
})

describe('terrain with sea and shore', () => {
  it('follows the spec on every tile at height 0', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const map = terrainMap(hillyGrey(128, 128, seed), 128, 128, 60)
      seaAndShore(map)
      setVoidEdges(map)
      let sea = 0
      for (let y = 1; y < map.maxY; y++) {
        for (let x = 1; x < map.maxX; x++) {
          const i = map.index(x, y)
          const { slope, z } = map.slope(x, y)
          const cls = map.tileClass(i)
          if (z > 0) {
            expect(cls).toBe(TileClass.clear)
            continue
          }
          if (slope === Slope.flat) {
            // No flat land at 0: it would flood.
            expect(cls).toBe(TileClass.water)
            expect(map.m5[i]).toBe(0)
            sea++
          } else if (ONE_CORNER.has(slope)) {
            expect([cls, map.m5[i]]).toEqual([TileClass.water, 0x10])
          } else if (cls === TileClass.water) {
            expect(map.m5[i]).toBe(0x10)
            expect([Slope.EW, Slope.NS]).not.toContain(slope)
          }
        }
      }
      expect(sea).toBeGreaterThan(0)
    }
  })

  it('treats the edge ring as void before it is made void', () => {
    // A slope at 0 against the column x = 0, which is still grass.
    const map = new ScenarioMap(64, 64)
    map.height.fill(1)
    for (let y = 18; y <= 22; y++) {
      map.height[map.index(0, y)] = 0
      map.height[map.index(1, y)] = 0
    }
    seaAndShore(map)
    expect(map.tileClass(map.index(1, 20))).toBe(TileClass.water)
    expect(map.tileClass(map.index(0, 20))).toBe(TileClass.clear) // the ring itself is left alone
  })
})

/** A 64 × 64 map at height 1 with the given corners at 0, edges void. */
function mapWithLowCorners(low: (x: number, y: number) => boolean): ScenarioMap {
  const map = new ScenarioMap(64, 64)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) map.height[map.index(x, y)] = low(x, y) ? 0 : 1
  }
  setVoidEdges(map)
  return map
}

const kind = (map: ScenarioMap, x: number, y: number) => {
  const i = map.index(x, y)
  const cls = map.tileClass(i)
  if (cls === TileClass.water) return map.m5[i] === 0x10 ? 'shore' : 'sea'
  return cls === TileClass.clear ? 'land' : String(cls)
}

describe('seaAndShore', () => {
  it('turns a basin at 0 into sea, ringed by shore', () => {
    // Corners 10–20 at 0: tiles 10–19 flat at 0, tiles 9 and 20 sloping down into them.
    const map = mapWithLowCorners((x, y) => x >= 10 && x <= 20 && y >= 10 && y <= 20)
    seaAndShore(map)
    expect(kind(map, 15, 15)).toBe('sea')
    expect(kind(map, 10, 10)).toBe('sea')
    expect(kind(map, 9, 15)).toBe('shore') // inclined, raised on its −x side, next to flat sea
    expect(kind(map, 20, 15)).toBe('shore')
    expect(kind(map, 9, 9)).toBe('shore') // three corners raised, next to sea diagonally
    expect(kind(map, 8, 15)).toBe('land') // height 1
  })

  it('makes a tile with one raised corner shore', () => {
    // Corners (30..31, 30..31) at 0 except (30, 30): tile (30, 30) has only its north corner up.
    const map = mapWithLowCorners(
      (x, y) => x >= 30 && x <= 31 && y >= 30 && y <= 31 && !(x === 30 && y === 30),
    )
    seaAndShore(map)
    expect(map.slope(30, 30).slope).toBe(8)
    expect(kind(map, 30, 30)).toBe('shore')
  })

  it('leaves saddles at 0 as land, since they can never flood', () => {
    // Tile (40, 40): north and south corners at 0, east and west at 1.
    const map = mapWithLowCorners((x, y) => (x === 40 && y === 40) || (x === 41 && y === 41))
    seaAndShore(map)
    expect(map.slope(40, 40)).toEqual({ slope: 4 | 1, z: 0 })
    expect(kind(map, 40, 40)).toBe('land')
  })

  it('treats void edges as flooding neighbours', () => {
    // A slope at 0 against the void column x = 0: tile (1, 20) is inclined, low on its −x side.
    const map = mapWithLowCorners((x, y) => x <= 1 && y >= 18 && y <= 22)
    seaAndShore(map)
    expect(kind(map, 1, 20)).toBe('shore')
  })
})
