import { describe, expect, it } from 'vitest'
import { HOUSE_TYPES, type HouseType } from './houses'
import type { Industry } from './industries'
import { INDUSTRY_TYPES, isSlopeRefused, SLOPE_E, SLOPE_S, SLOPE_STEEP } from './industryTypes'
import { ScenarioMap, Slope, TileClass } from './map'
import { placeHouse, setVoidEdges } from './tiles'
import type { TownHouses } from './towns'
import {
  houseAt,
  NEAR_TOWN_TILES,
  placeTownIndustries,
  type TownIndustryOptions,
} from './townIndustries'
import { TropicZone } from './zones'

const SIZE = 64
const CENTRE = 32 * SIZE + 32
const one = HOUSE_TYPES.find((h) => h.size === '1x1' && !h.church && !h.stadium)!
const big = HOUSE_TYPES.find((h) => h.size === '2x2' && !h.church && !h.stadium)!

function flatMap(): ScenarioMap {
  const map = new ScenarioMap(SIZE, SIZE)
  map.height.fill(3)
  setVoidEdges(map)
  return map
}

/** Houses of town 0 on the given tiles, with their counts. */
function build(
  map: ScenarioMap,
  spots: [number, number, HouseType][],
  population?: number,
): TownHouses[] {
  const counts: TownHouses = { houses: 0, population: 0, hasChurch: false, hasStadium: false }
  for (const [x, y, house] of spots) {
    placeHouse(map, x, y, { id: house.id, size: house.size, town: 0, randomBits: 0 })
    counts.houses++
    counts.population += house.population
  }
  if (population !== undefined) counts.population = population
  return [counts]
}

/** 1 × 1 houses on a block of tiles. */
const block = (x0: number, y0: number, x1: number, y1: number): [number, number, HouseType][] => {
  const out: [number, number, HouseType][] = []
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push([x, y, one])
  return out
}

const options = (patch: Partial<TownIndustryOptions> = {}): TownIndustryOptions => ({
  climate: 'temperate',
  snowLine: null,
  towns: [CENTRE],
  ...patch,
})
const name = (ind: Industry) => INDUSTRY_TYPES[ind.type].name
const industryTiles = (map: ScenarioMap) =>
  Array.from({ length: map.size }, (_, i) => i).filter(
    (i) => map.tileClass(i) === TileClass.industry,
  )

describe('isSlopeRefused', () => {
  it('lets a bank tile lean only towards its own side', () => {
    expect(isSlopeRefused(Slope.flat, SLOPE_STEEP)).toBe(false)
    expect(isSlopeRefused(Slope.N, SLOPE_STEEP)).toBe(true)
    expect(isSlopeRefused(Slope.SW, SLOPE_E)).toBe(false)
    expect(isSlopeRefused(Slope.NE, SLOPE_E)).toBe(true)
    expect(isSlopeRefused(Slope.NE, SLOPE_S)).toBe(false)
    expect(isSlopeRefused(Slope.SW, SLOPE_S)).toBe(true)
    expect(isSlopeRefused(Slope.SW | Slope.steep, SLOPE_E)).toBe(true)
  })
})

describe('houseAt', () => {
  it('finds a multi-tile house’s north tile from any of its tiles', () => {
    const map = flatMap()
    placeHouse(map, 10, 10, { id: big.id, size: big.size, town: 0, randomBits: 0 })
    for (const [x, y] of [
      [10, 10],
      [11, 10],
      [10, 11],
      [11, 11],
    ]) {
      expect(houseAt(map, map.index(x, y))).toEqual({ house: big, x: 10, y: 10 })
    }
  })

  it('never mistakes a later tile of a house for a house of its own', () => {
    for (const h of HOUSE_TYPES) {
      const parts = { '1x1': 1, '2x1': 2, '1x2': 2, '2x2': 4 }[h.size]
      for (let p = 1; p < parts; p++) {
        expect(HOUSE_TYPES.some((o) => o.id === h.id + p)).toBe(false)
      }
    }
  })
})

describe('placeTownIndustries', () => {
  it('gives a temperate town a bank from 1,200 people', () => {
    const small = flatMap()
    const industries: Industry[] = []
    placeTownIndustries(small, industries, build(small, block(28, 28, 37, 37), 1000), options())
    expect(industries).toEqual([])

    const large = flatMap()
    const houses = build(large, block(28, 28, 37, 37), 1500)
    placeTownIndustries(large, industries, houses, options())
    expect(industries.map(name)).toEqual(['bank'])
    // On two of the town's houses beside the centre, which are gone from its counts.
    const tiles = industryTiles(large)
    expect(tiles).toHaveLength(2)
    expect(
      tiles.every((i) => Math.abs(large.x(i) - 32) <= 1 && Math.abs(large.y(i) - 32) <= 1),
    ).toBe(true)
    expect(tiles).not.toContain(CENTRE)
    expect(houses[0].houses).toBe(81 - 2)
    expect(houses[0].population).toBe(1500 - 2 * one.population)
  })

  it('puts banks on house tiles only, and on slopes their tiles accept', () => {
    const map = flatMap()
    // Free land round the centre; houses from 5 tiles away.
    const houses = build(map, block(37, 28, 42, 37))
    const industries: Industry[] = []
    placeTownIndustries(map, industries, houses, options({ climate: 'arctic' }))
    expect(industries.map(name)).toEqual(['bank_tropic_arctic'])
    expect(industryTiles(map).every((i) => map.x(i) >= 37)).toBe(true)

    // The only houses: a pair on a ridge. Raised on their shared edge, the west tile slopes up
    // to the south-west and the east one to the north-east, as the bank's tiles allow.
    const ridge = (raise: number) => {
      const m = flatMap()
      m.height[m.index(raise, 32)] = 4
      m.height[m.index(raise, 33)] = 4
      const pair = build(m, block(39, 32, 41, 33))
      const out: Industry[] = []
      placeTownIndustries(m, out, pair, options({ climate: 'arctic' }))
      return { m, out, pair }
    }
    const ok = ridge(40)
    expect(ok.m.slope(39, 32).slope).toBe(Slope.SW)
    expect(ok.m.slope(40, 32).slope).toBe(Slope.NE)
    expect(ok.out).toHaveLength(1)
    expect(ok.pair[0].houses).toBe(0)
    // Raised on the west edge instead: the west tile slopes to the north-east, which tile 89
    // refuses.
    const refused = ridge(39)
    expect(refused.m.slope(39, 32).slope).toBe(Slope.NE)
    expect(refused.out).toEqual([])
    expect(refused.pair[0].houses).toBe(2)
  })

  it('removes the whole house a town industry stands on', () => {
    const map = flatMap()
    const houses = build(map, [[32, 31, big]])
    const industries: Industry[] = []
    placeTownIndustries(map, industries, houses, options({ climate: 'arctic' }))
    expect(industries).toHaveLength(1)
    expect(houses[0]).toMatchObject({ houses: 0, population: 0 })
    // The bank takes two of the house's tiles; the other two are grass.
    expect(industryTiles(map)).toHaveLength(2)
    let grass = 0
    for (const [x, y] of [
      [32, 31],
      [33, 31],
      [32, 32],
      [33, 32],
    ]) {
      const cls = map.tileClass(map.index(x, y))
      expect(cls === TileClass.industry || cls === TileClass.clear).toBe(true)
      if (cls === TileClass.clear) grass++
    }
    expect(grass).toBe(2)
  })

  it('builds a sub-tropical water tower only on a house in the desert', () => {
    const map = flatMap()
    const houses = build(map, block(28, 28, 37, 37))
    const industries: Industry[] = []
    placeTownIndustries(map, industries, houses, options({ climate: 'tropic' }))
    expect(industries).toEqual([])
    for (let i = 0; i < map.size; i++) if (map.x(i) >= 35) map.type[i] |= TropicZone.desert
    placeTownIndustries(map, industries, houses, options({ climate: 'tropic' }))
    expect(industries.map(name)).toEqual(['water_tower'])
    const [tile] = industryTiles(map)
    expect(map.x(tile)).toBe(35)
    expect(houses[0].houses).toBe(80)
  })

  it('builds a toy shop within 9 tiles of the centre, on free land too', () => {
    const map = flatMap()
    const industries: Industry[] = []
    const houses = build(map, [])
    placeTownIndustries(map, industries, houses, options({ climate: 'toyland' }))
    expect(industries.map(name)).toEqual(['toy_shop'])
    const [shop] = industries
    expect(Math.abs(map.x(shop.tile) - 32)).toBeLessThanOrEqual(NEAR_TOWN_TILES)
    expect(Math.abs(map.y(shop.tile) - 32)).toBeLessThanOrEqual(NEAR_TOWN_TILES)
    expect(industryTiles(map)).toHaveLength(4)
    expect(industryTiles(map)).not.toContain(CENTRE)

    // Nothing free near the centre: none.
    const far = flatMap()
    for (let i = 0; i < far.size; i++) if (far.tileClass(i) === TileClass.clear) far.type[i] |= 0x04
    const none: Industry[] = []
    placeTownIndustries(far, none, build(far, []), options({ climate: 'toyland' }))
    expect(none).toEqual([])
  })
})
