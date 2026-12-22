import { describe, expect, it } from 'vitest'
import { farmGridOffset, placeFarms, plantFields, type PlaceFarmsOptions } from './farms'
import { layoutTiles, type Industry } from './industries'
import type { SpreadKind } from './industryInput'
import { INDUSTRY_TYPES } from './industryTypes'
import { ScenarioMap, TileClass } from './map'
import { setVoidEdges } from './tiles'
import { FARM_SPACING, FIELD_FENCE, FIELD_REACH } from './tuning'
import { TropicZone } from './zones'

const SIZE = 128

function flatMap(height = 3): ScenarioMap {
  const map = new ScenarioMap(SIZE, SIZE)
  map.height.fill(height)
  setVoidEdges(map)
  return map
}

function masks(rects: Partial<Record<SpreadKind, number[][]>>) {
  const out = {
    farmland: new Uint8Array(SIZE * SIZE),
    orchard: new Uint8Array(SIZE * SIZE),
    rubber: new Uint8Array(SIZE * SIZE),
  }
  for (const [kind, list] of Object.entries(rects) as [SpreadKind, number[][]][]) {
    for (const [x0, y0, x1, y1] of list) {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out[kind][y * SIZE + x] = 1
    }
  }
  return out
}

const options = (patch: Partial<PlaceFarmsOptions> = {}): PlaceFarmsOptions => ({
  climate: 'temperate',
  snowLine: null,
  towns: [5 * SIZE + 5],
  seed: 12345,
  ...patch,
})
const name = (ind: Industry) => INDUSTRY_TYPES[ind.type].name
const middle = (map: ScenarioMap, ind: Industry) => [
  map.x(ind.tile) + (ind.w >> 1),
  map.y(ind.tile) + (ind.h >> 1),
]
const tilesOf = (map: ScenarioMap, ind: Industry) => {
  const [x0, y0] = [map.x(ind.tile), map.y(ind.tile)]
  const layout = INDUSTRY_TYPES[ind.type].layouts[ind.layout]
  return layoutTiles(layout).map(([dx, dy]) => map.index(x0 + dx, y0 + dy))
}

describe('placeFarms', () => {
  it('spreads farms about 32 tiles apart over a large field, on the farmland', () => {
    const map = flatMap()
    const m = masks({ farmland: [[14, 14, 114, 114]] })
    const industries: Industry[] = []
    const placed = placeFarms(map, m, industries, options())
    expect(placed).toBe(industries.length)
    // A grid point every 32 tiles: 3 or 4 on each axis within 100 tiles, each with a farm.
    expect(industries.length).toBeGreaterThanOrEqual(9)
    expect(industries.length).toBeLessThanOrEqual(16)
    expect(industries.every((f) => name(f) === 'farm')).toBe(true)
    for (const f of industries) {
      expect(tilesOf(map, f).every((i) => m.farmland[i] === 1)).toBe(true)
    }
    for (const a of industries) {
      const [ax, ay] = middle(map, a)
      const distances = industries
        .filter((b) => b !== a)
        .map((b) => {
          const [bx, by] = middle(map, b)
          return Math.max(Math.abs(ax - bx), Math.abs(ay - by))
        })
      expect(Math.min(...distances)).toBeGreaterThanOrEqual(FARM_SPACING / 2)
      expect(Math.min(...distances)).toBeLessThanOrEqual(FARM_SPACING + FARM_SPACING / 2)
    }
  })

  it('offsets the grid by the seed', () => {
    expect(farmGridOffset(1)).not.toEqual(farmGridOffset(2))
    const { x, y } = farmGridOffset(7)
    expect(x >= 0 && x < FARM_SPACING && y >= 0 && y < FARM_SPACING).toBe(true)
  })

  it('puts no farm on a patch smaller than a farm, or without towns', () => {
    const small: Industry[] = []
    const grid = farmGridOffset(12345)
    const [px, py] = [grid.x + FARM_SPACING, grid.y + FARM_SPACING]
    placeFarms(flatMap(), masks({ farmland: [[px, py, px + 2, py + 2]] }), small, options())
    expect(small).toEqual([])
    const none: Industry[] = []
    placeFarms(flatMap(), masks({ farmland: [[14, 14, 114, 114]] }), none, options({ towns: [] }))
    expect(none).toEqual([])
  })

  it('keeps sub-arctic farms and fields below the snow line', () => {
    // Height 2 in the west, rising one a tile to 10 from x = 48 to 56.
    const map = new ScenarioMap(SIZE, SIZE)
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) map.height[map.index(x, y)] = Math.min(10, Math.max(2, x - 46))
    }
    setVoidEdges(map)
    const m = masks({ farmland: [[4, 4, 124, 124]] })
    const industries: Industry[] = []
    placeFarms(map, m, industries, options({ climate: 'arctic', snowLine: 6 }))
    expect(industries.length).toBeGreaterThan(0)
    for (const f of industries)
      expect(map.slope(map.x(f.tile), map.y(f.tile)).z + 2).toBeLessThan(6)
    expect(plantFields(map, industries, m.farmland, 'arctic', 6)).toBeGreaterThan(0)
    for (let i = 0; i < map.size; i++) {
      if (map.tileClass(i) === TileClass.clear && ((map.m5[i] >> 2) & 7) === 3) {
        expect(map.slope(map.x(i), map.y(i)).z + 2).toBeLessThan(6)
      }
    }
  })

  it('puts sub-tropical farms outside the desert, and orchards as fruit plantations', () => {
    const map = flatMap()
    for (let i = 0; i < map.size; i++) if (map.x(i) < 64) map.type[i] |= TropicZone.desert
    const m = masks({ farmland: [[4, 4, 124, 60]], orchard: [[4, 64, 124, 124]] })
    const industries: Industry[] = []
    placeFarms(map, m, industries, options({ climate: 'tropic' }))
    const farms = industries.filter((f) => name(f) === 'farm_2')
    const orchards = industries.filter((f) => name(f) === 'fruit_plantation')
    expect(farms.length).toBeGreaterThan(0)
    expect(orchards.length).toBeGreaterThan(0)
    expect(industries.length).toBe(farms.length + orchards.length)
    for (const f of industries) {
      if (name(f) === 'farm_2') expect(map.x(f.tile)).toBeGreaterThanOrEqual(64)
    }
    plantFields(map, industries, m.farmland, 'tropic', null)
    for (let i = 0; i < map.size; i++) {
      const field = map.tileClass(i) === TileClass.clear && ((map.m5[i] >> 2) & 7) === 3
      if (field) {
        expect(map.x(i)).toBeGreaterThanOrEqual(64)
        expect(name(industries[map.m2[i]])).toBe('farm_2')
      }
    }
  })
})

describe('plantFields', () => {
  it('turns farmland near farms into fields of the nearest, fenced at the outer edges', () => {
    const map = flatMap()
    const m = masks({ farmland: [[10, 10, 118, 40]] })
    const industries: Industry[] = []
    placeFarms(map, m, industries, options())
    expect(industries.length).toBeGreaterThan(1)
    const count = plantFields(map, industries, m.farmland, 'temperate', null)
    let seen = 0
    const isField = (i: number) =>
      map.tileClass(i) === TileClass.clear && ((map.m5[i] >> 2) & 7) === 3
    for (let i = 0; i < map.size; i++) {
      if (!isField(i)) continue
      seen++
      expect(m.farmland[i]).toBe(1)
      const [x, y] = [map.x(i), map.y(i)]
      const d = (f: Industry) => {
        const [fx, fy] = middle(map, f)
        return {
          cheb: Math.max(Math.abs(x - fx), Math.abs(y - fy)),
          d2: (x - fx) ** 2 + (y - fy) ** 2,
        }
      }
      const own = industries[map.m2[i]]
      expect(d(own).cheb).toBeLessThanOrEqual(FIELD_REACH)
      for (const f of industries) {
        if (d(f).cheb <= FIELD_REACH) expect(d(own).d2).toBeLessThanOrEqual(d(f).d2)
      }
      // Fences: on every side facing a tile that isn't a field.
      const fence = {
        ne: map.m3[i] >> 5,
        se: (map.m4[i] >> 2) & 7,
        sw: map.m4[i] >> 5,
        nw: (map.m6[i] >> 2) & 7,
      }
      const neighbours = {
        ne: map.index(x - 1, y),
        se: map.index(x, y + 1),
        sw: map.index(x + 1, y),
        nw: map.index(x, y - 1),
      }
      for (const side of ['ne', 'se', 'sw', 'nw'] as const) {
        if (!isField(neighbours[side])) expect(fence[side]).toBe(FIELD_FENCE)
        // Between fields, only north-east and north-west sides carry one.
        if (isField(neighbours[side]) && (side === 'se' || side === 'sw')) {
          expect(fence[side]).toBe(0)
        }
      }
    }
    expect(seen).toBe(count)
    expect(count).toBeGreaterThan(500)
    // Farmland beyond every farm's reach stays grass.
    for (let i = 0; i < map.size; i++) {
      if (m.farmland[i] && map.tileClass(i) === TileClass.clear && !isField(i)) {
        const [x, y] = [map.x(i), map.y(i)]
        expect(
          industries.every((f) => {
            const [fx, fy] = middle(map, f)
            return Math.max(Math.abs(x - fx), Math.abs(y - fy)) > FIELD_REACH
          }),
        ).toBe(true)
      }
    }
  })

  it('gives plantations no fields', () => {
    const map = flatMap()
    const m = masks({ orchard: [[10, 10, 118, 118]] })
    const industries: Industry[] = []
    placeFarms(map, m, industries, options({ climate: 'tropic' }))
    expect(industries.length).toBeGreaterThan(0)
    expect(plantFields(map, industries, m.orchard, 'tropic', null)).toBe(0)
  })
})
