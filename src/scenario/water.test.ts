import { describe, expect, it } from 'vitest'
import { ScenarioMap, Slope, TileClass } from './map'
import { seaAndShore } from './terrain'
import { setVoidEdges } from './tiles'
import { LAKE_MAX_CUT, MIN_RIVER_TILES } from './tuning'
import { buildWater, riverLevels, waterSlope, type WaterInput } from './water'

const SIZE = 64

/** A 64 × 64 map with corner heights from `h`, then sea and shore, and void edges. */
function terrain(h: (x: number, y: number) => number): ScenarioMap {
  const map = new ScenarioMap(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) map.height[map.index(x, y)] = h(x, y)
  expect(map.heightsValid()).toBe(true)
  seaAndShore(map)
  setVoidEdges(map)
  return map
}

function input(map: ScenarioMap, parts: Partial<WaterInput> = {}): WaterInput {
  return {
    lake: new Uint8Array(map.size),
    riverArea: new Uint8Array(map.size),
    lines: [],
    ...parts,
  }
}

function mask(map: ScenarioMap, inside: (x: number, y: number) => boolean): Uint8Array {
  const out = new Uint8Array(map.size)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) if (inside(x, y)) out[map.index(x, y)] = 1
  return out
}

/** A straight path of tiles from (x0, y0) to (x1, y1) along one axis. */
function path(map: ScenarioMap, [x0, y0]: number[], [x1, y1]: number[]): number[] {
  const out: number[] = []
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
  for (let k = 0; k <= n; k++) {
    out.push(map.index(x0 + Math.sign(x1 - x0) * k, y0 + Math.sign(y1 - y0) * k))
  }
  return out
}

const isRiver = (map: ScenarioMap, i: number) =>
  map.tileClass(i) === TileClass.water && map.m1[i] >> 5 === 2
const isSea = (map: ScenarioMap, i: number) =>
  map.tileClass(i) === TileClass.water && map.m1[i] >> 5 === 0
const slopeAt = (map: ScenarioMap, i: number) => map.slope(i % SIZE, Math.floor(i / SIZE))

/** Checks every rule the spec sets for water on the whole map. */
function expectValid(map: ScenarioMap) {
  expect(map.heightsValid()).toBe(true)
  for (let i = 0; i < map.size; i++) {
    if (isRiver(map, i)) expect(waterSlope(slopeAt(map, i).slope), `tile ${i}`).toBe(true)
    if (map.tileClass(i) === TileClass.clear) {
      const { slope, z } = slopeAt(map, i)
      expect(slope === Slope.flat && z === 0, `flat land at 0, tile ${i}`).toBe(false)
    }
  }
}

describe('lakes', () => {
  it('fills a bowl to the lowest point of its shore', () => {
    // A bowl: height 8 outside, falling to 4 at its centre (32, 32).
    const map = terrain((x, y) =>
      Math.max(4, Math.min(8, 4 + Math.max(Math.abs(x - 32), Math.abs(y - 32)) - 3)),
    )
    const lake = mask(map, (x, y) => Math.abs(x - 32) <= 5 && Math.abs(y - 32) <= 5)
    const stats = buildWater(map, input(map, { lake }))
    expect(stats).toMatchObject({ lakes: 1, lakeTiles: 121 })
    expectValid(map)
    for (let i = 0; i < map.size; i++) {
      if (!lake[i]) continue
      expect(isRiver(map, i)).toBe(true)
      // Its shore's lowest corners, on the north and west sides, are at 6.
      expect(slopeAt(map, i)).toEqual({ slope: Slope.flat, z: 6 })
    }
    // Land outside is untouched.
    expect(map.height[map.index(20, 20)]).toBe(8)
  })

  it('raises the odd corner where the elevation dips inside it', () => {
    const map = terrain((x, y) =>
      x === 30 && y === 30 ? 3 : Math.abs(x - 30) + Math.abs(y - 30) === 1 ? 4 : 5,
    )
    const lake = mask(map, (x, y) => x >= 26 && x <= 34 && y >= 26 && y <= 34)
    buildWater(map, input(map, { lake }))
    expectValid(map)
    expect(map.height[map.index(30, 30)]).toBe(5)
    for (let i = 0; i < map.size; i++)
      if (lake[i]) expect(slopeAt(map, i)).toEqual({ slope: 0, z: 5 })
  })

  it('stops a reservoir short of its dam instead of cutting it down to the valley', () => {
    // A flat reservoir at 20 above y = 40, then the valley falls away below the dam to 5. The
    // lake's outline runs a few tiles past the dam's crest, onto the slope below.
    const map = terrain((x, y) => (y <= 40 ? 20 : Math.max(5, 20 - (y - 40))))
    const lake = mask(map, (x, y) => x >= 20 && x <= 40 && y >= 20 && y <= 45)
    const stats = buildWater(map, input(map, { lake }))
    // At 20 - LAKE_MAX_CUT = 16 the most tiles stay water: rows down to 43, whose lowest corners
    // are at 16.
    expect(LAKE_MAX_CUT).toBe(4)
    expect(stats).toMatchObject({ lakes: 1, lakesTrimmed: 1, lakeTiles: 21 * 24 })
    expectValid(map)
    for (let y = 20; y <= 45; y++) {
      const i = map.index(30, y)
      if (y <= 43) expect(slopeAt(map, i)).toEqual({ slope: Slope.flat, z: 16 })
      else expect(map.tileClass(i)).toBe(TileClass.clear)
    }
    // The valley below the dam is untouched.
    expect(map.height[map.index(30, 50)]).toBe(10)
  })

  it('leaves the banks its outline takes in as land, never cutting deeper than a few levels', () => {
    // A basin at 10 for x < 30, then a hillside rising a level a tile up to 25.
    const height = (x: number) => (x < 30 ? 10 : Math.min(25, 10 + (x - 29)))
    const map = terrain((x) => height(x))
    const before = map.height.slice()
    const lake = mask(map, (x, y) => x >= 15 && x <= 40 && y >= 20 && y <= 30)
    const stats = buildWater(map, input(map, { lake }))
    expectValid(map)
    // Tiles up to x = 32 have every corner within LAKE_MAX_CUT (4) of the level, 10.
    expect(stats).toMatchObject({ lakes: 1, lakesTrimmed: 1, lakeTiles: 18 * 11 })
    expect(slopeAt(map, map.index(32, 25))).toEqual({ slope: Slope.flat, z: 10 })
    expect(map.tileClass(map.index(35, 25))).toBe(TileClass.clear)
    let deepest = 0
    for (let i = 0; i < map.size; i++) deepest = Math.max(deepest, before[i] - map.height[i])
    expect(deepest).toBe(LAKE_MAX_CUT)
  })

  it('makes a lake that comes out at 0 sea', () => {
    // A V-shaped valley down to 0 along x = 40, which stays land (no flat tile to flood from).
    const map = terrain((x) => (x === 40 ? 0 : x === 39 || x === 41 ? 1 : 2))
    expect(map.tileClass(map.index(40, 30))).toBe(TileClass.clear)
    const lake = mask(map, (x, y) => x >= 36 && x <= 44 && y >= 20 && y <= 26)
    buildWater(map, input(map, { lake }))
    expectValid(map)
    for (let i = 0; i < map.size; i++) if (lake[i]) expect(isSea(map, i)).toBe(true)
  })
})

describe('riverLevels', () => {
  it('falls only on straight tiles, never rises, never stands above the land', () => {
    const map = new ScenarioMap(SIZE, SIZE)
    // Columns of corners x = 10..18 along y = 10 and 11; tile k's lowest corner is the lower of
    // columns k and k + 1.
    const columns = [5, 5, 4, 4, 3, 3, 3, 2, 0]
    columns.forEach((h, k) => {
      map.height[map.index(10 + k, 10)] = h
      map.height[map.index(10 + k, 11)] = h
    })
    const run = path(map, [10, 10], [17, 10])
    const levels = riverLevels(map, run)
    for (let k = 0; k < run.length; k++) {
      expect(levels[k]).toBeLessThanOrEqual(slopeAt(map, run[k]).z)
      if (k > 0) {
        expect(levels[k - 1] - levels[k]).toBeGreaterThanOrEqual(0)
        expect(levels[k - 1] - levels[k]).toBeLessThanOrEqual(1)
      }
    }
    // Tile 7 (last) can't step, so tile 6 comes down to its level, and the steps move upstream.
    expect(levels).toEqual([5, 4, 4, 3, 2, 1, 0, 0])
  })
})

describe('rivers', () => {
  /** A valley along y = 30 falling to the east (+x), 1 height every 4 tiles, with a dam. */
  const valley = (x: number, y: number) =>
    2 + Math.floor((62 - x) / 4) + Math.min(3, Math.abs(y - 30)) + (x === 28 && y === 30 ? 1 : 0)

  it('runs down a valley, flat or inclined along the flow, never rising', () => {
    const map = terrain(valley)
    const line = path(map, [2, 30], [61, 30])
    const stats = buildWater(map, input(map, { lines: [line] }))
    expect(stats).toMatchObject({ rivers: 1, shortRivers: 0, riverTiles: line.length })
    expectValid(map)
    let previous = Infinity
    for (const i of line) {
      expect(isRiver(map, i)).toBe(true)
      const { slope, z } = slopeAt(map, i)
      // Flowing towards +x, an inclined tile is raised on its −x side (north and east corners).
      expect([Slope.flat, Slope.NE]).toContain(slope)
      const top = slope === Slope.flat ? z : z + 1
      expect(top).toBeLessThanOrEqual(previous)
      previous = z
    }
    // It cut through the dam.
    expect(map.height[map.index(28, 30)]).toBeLessThan(valley(28, 30))
  })

  it('steps after a bend, not on it', () => {
    // Land falling to the east; the river runs east along y = 20, then turns south at x = 32,
    // right where the land steps down.
    const map = terrain(
      (x, y) => (x <= 32 ? 6 : 5) + Math.min(2, Math.abs(y - 20) > 0 && x < 31 ? 1 : 0),
    )
    const line = [...path(map, [10, 20], [32, 20]), ...path(map, [32, 21], [32, 40])]
    buildWater(map, input(map, { lines: [line] }))
    expectValid(map)
    expect(map.slope(32, 20).slope).toBe(Slope.flat) // the bend
    for (const i of line) expect(isRiver(map, i)).toBe(true)
  })

  it('leaves out a short river, unless it touches a lake', () => {
    const map = terrain(() => 4)
    const alone = path(map, [10, 10], [10 + MIN_RIVER_TILES - 3, 10])
    const feeding = path(map, [10, 30], [10 + MIN_RIVER_TILES - 3, 30])
    const lake = mask(map, (x, y) => x >= 16 && x <= 20 && y >= 28 && y <= 32)
    const stats = buildWater(map, input(map, { lake, lines: [alone, feeding] }))
    expect(stats).toMatchObject({ rivers: 1, shortRivers: 1 })
    expect(alone.some((i) => isRiver(map, i))).toBe(false)
    expect(feeding.every((i) => isRiver(map, i))).toBe(true)
  })

  it('ends in a lake', () => {
    const map = terrain((x) => 3 + Math.floor((60 - x) / 6))
    const lake = mask(map, (x, y) => x >= 30 && x <= 40 && y >= 25 && y <= 35)
    const line = path(map, [5, 30], [50, 30])
    const stats = buildWater(map, input(map, { lake, lines: [line] }))
    expectValid(map)
    // The lake stays flat; the river's tiles after the lake are a river of their own.
    for (let i = 0; i < map.size; i++) if (lake[i]) expect(slopeAt(map, i).slope).toBe(Slope.flat)
    expect(stats.riverTiles).toBe(line.length - 11)
  })

  it('ends at the sea', () => {
    const map = terrain((x) => (x >= 50 ? 0 : Math.min(3, 50 - x)))
    const line = path(map, [5, 30], [60, 30])
    buildWater(map, input(map, { lines: [line] }))
    expectValid(map)
    expect(isSea(map, map.index(55, 30))).toBe(true)
    expect(isRiver(map, map.index(40, 30))).toBe(true)
  })

  it('lets a tributary end where it meets the river', () => {
    const map = terrain((x, y) => 3 + Math.floor((62 - x) / 8) + Math.min(2, Math.abs(y - 30) >> 2))
    const main = path(map, [2, 30], [61, 30])
    const tributary = path(map, [20, 5], [20, 40]) // crosses the main river
    const stats = buildWater(map, input(map, { lines: [tributary, main] }))
    expectValid(map)
    expect(stats.rivers).toBe(2)
    expect(isRiver(map, map.index(20, 29))).toBe(true)
  })
})

describe('wide rivers', () => {
  it('takes the level of the river line through it', () => {
    const map = terrain(
      (x, y) => 2 + Math.floor((62 - x) / 4) + Math.min(3, Math.max(0, Math.abs(y - 30) - 2)),
    )
    const line = path(map, [2, 30], [61, 30])
    const riverArea = mask(map, (x, y) => x >= 2 && x <= 61 && Math.abs(y - 30) <= 2)
    buildWater(map, input(map, { riverArea, lines: [line] }))
    expectValid(map)
    for (let i = 0; i < map.size; i++) if (riverArea[i]) expect(isRiver(map, i)).toBe(true)
  })

  it('is a lake when no river line runs through it', () => {
    const map = terrain(() => 4)
    const riverArea = mask(map, (x, y) => x >= 10 && x <= 20 && y >= 10 && y <= 12)
    const stats = buildWater(map, input(map, { riverArea }))
    expect(stats.lakes).toBe(1)
    expectValid(map)
  })
})
