import { describe, expect, it } from 'vitest'
import type { Climate } from '../state/climate'
import { HISTORY_RECORDS, initialProductionRate, scenarioChunks, type TownInput } from './chunks'
import { cargoSlot, INVALID_CARGO } from './cargo'
import {
  buildIndustry,
  layoutExtent,
  industryMiddle,
  layoutTiles,
  levelPlatform,
  nearestTown,
  placeSites,
  type Industry,
  type PlaceSitesOptions,
} from './industries'
import type { Site, SiteKind } from './industryInput'
import { industryType, INDUSTRY_TYPES } from './industryTypes'
import { ScenarioMap, Slope, TileClass } from './map'
import { chunk, readSavegame, type ReadRecord } from './savegame/reader'
import { concatParts, writeSavegame } from './savegame/writer'
import { seaAndShore } from './terrain'
import {
  Owner,
  RoadBits,
  setField,
  setIndustryTile,
  setRiver,
  setRoad,
  setSea,
  setVoidEdges,
} from './tiles'
import { INDUSTRY_SPACING_TILES } from './tuning'
import { TropicZone } from './zones'

function flatMap(height = 3, size = 64): ScenarioMap {
  const map = new ScenarioMap(size, size)
  map.height.fill(height)
  setVoidEdges(map)
  return map
}

describe('industry tiles', () => {
  it('writes a tile as map generation leaves it, one step from finished', () => {
    const map = flatMap()
    const i = map.index(10, 10)
    map.type[i] |= 2 // rainforest zone, kept
    setIndustryTile(map, i, { industry: 300, gfx: 0x1a3, randomBits: 0x1ab })
    expect(map.tileClass(i)).toBe(TileClass.industry)
    expect(map.type[i] & 3).toBe(2)
    expect(map.m1[i] & 0x80).toBe(0) // not completed
    expect((map.m1[i] >> 5) & 3).toBe(3) // land
    expect((map.m1[i] >> 2) & 3).toBe(3) // construction counter
    expect(map.m1[i] & 3).toBe(2) // construction stage
    expect(map.m2[i]).toBe(300)
    expect(map.m3[i]).toBe(0xab)
    expect(map.m5[i] | ((map.m6[i] >> 2) << 8)).toBe(0x1a3)
    expect([map.m4[i], map.m7[i], map.m8[i]]).toEqual([0, 0, 0])
    setIndustryTile(map, i, { industry: 0, gfx: 24, randomBits: 0, water: true })
    expect((map.m1[i] >> 5) & 3).toBe(0) // sea
    expect(() => setIndustryTile(map, i, { industry: 0, gfx: 512, randomBits: 0 })).toThrow()
  })

  it('writes a field with its farm, type and fences', () => {
    const map = flatMap()
    const i = map.index(10, 10)
    setField(map, i, { industry: 7, type: 5, fences: { ne: 3, se: 4, sw: 5, nw: 6 } })
    expect(map.tileClass(i)).toBe(TileClass.clear)
    expect(map.m1[i]).toBe(Owner.none)
    expect(map.m2[i]).toBe(7)
    expect(map.m3[i] & 0xf).toBe(5)
    expect(map.m3[i] >> 5).toBe(3)
    expect((map.m4[i] >> 2) & 7).toBe(4)
    expect(map.m4[i] >> 5).toBe(5)
    expect((map.m6[i] >> 2) & 7).toBe(6)
    expect((map.m5[i] >> 2) & 7).toBe(3) // fields
    expect(map.m5[i] & 3).toBe(3)
    expect(() => setField(map, i, { industry: 0, type: 9 })).toThrow()
  })
})

describe('levelPlatform', () => {
  const coalMine = industryType('coal_mine').layouts[0] // 3 × 3

  it('levels the industry and a one-tile margin to the first tile’s height', () => {
    const map = flatMap(3)
    map.height[map.index(20, 20)] = 4 // a bump under the industry
    map.height[map.index(23, 22)] = 2 // a dip in the margin's far corner
    expect(levelPlatform(map, coalMine, map.index(20, 21))).toBe(true)
    const { maxX, maxY } = layoutExtent(coalMine)
    for (let y = 21 - 1; y <= 21 + maxY + 1; y++) {
      for (let x = 20 - 1; x <= 20 + maxX + 1; x++) {
        expect(map.slope(x, y), `${x},${y}`).toEqual({ slope: Slope.flat, z: 3 })
      }
    }
    expect(map.heightsValid()).toBe(true)
  })

  it('levels to the first tile’s north corner, up or down', () => {
    const map = flatMap(3)
    map.height[map.index(30, 30)] = 4
    expect(levelPlatform(map, coalMine, map.index(30, 30))).toBe(true)
    expect(map.slope(31, 31)).toEqual({ slope: Slope.flat, z: 4 })
    expect(map.heightsValid()).toBe(true)
  })

  it('refuses where a corner that changes touches a road, changing nothing', () => {
    const map = flatMap(3)
    map.height[map.index(21, 21)] = 4
    setRoad(map, map.index(20, 20), { bits: RoadBits.all, owner: Owner.none, town: 0 })
    const before = map.height.slice()
    expect(levelPlatform(map, coalMine, map.index(20, 20))).toBe(false)
    expect(map.height).toEqual(before)
  })

  it('allows a road beside the platform where nothing changes', () => {
    const map = flatMap(3)
    setRoad(map, map.index(17, 20), { bits: RoadBits.all, owner: Owner.none, town: 0 })
    expect(levelPlatform(map, coalMine, map.index(20, 20))).toBe(true)
  })

  it('refuses when the land just outside is more than 1 from the level', () => {
    const map = flatMap(3)
    for (let y = 0; y < 64; y++) for (let x = 25; x < 64; x++) map.height[map.index(x, y)] = 5
    for (let y = 0; y < 64; y++) map.height[map.index(24, y)] = 4
    expect(levelPlatform(map, coalMine, map.index(20, 20))).toBe(false)
  })

  it('refuses near the map edges', () => {
    const map = flatMap(3)
    expect(levelPlatform(map, coalMine, map.index(2, 20))).toBe(false)
    expect(levelPlatform(map, coalMine, map.index(3, 20))).toBe(true)
    // The area (first tile − 1 to first tile + max + 2) must stay short of the last column.
    expect(levelPlatform(map, coalMine, map.index(63 - 5, 20))).toBe(false)
    expect(levelPlatform(map, coalMine, map.index(63 - 6, 20))).toBe(true)
  })
})

describe('buildIndustry', () => {
  it('writes the layout’s tiles and their bounding box', () => {
    const map = flatMap()
    const type = industryType('power_station')
    const ind = buildIndustry(map, 4, {
      type: type.id,
      layout: 1,
      origin: map.index(20, 20),
      town: 0,
    })
    const layout = type.layouts[1]
    for (const [dx, dy, gfx] of layout) {
      const i = map.index(20 + dx, 20 + dy)
      expect(map.tileClass(i)).toBe(TileClass.industry)
      expect(map.m2[i]).toBe(4)
      expect(map.m5[i]).toBe(gfx)
    }
    expect(map.tileClass(map.index(20, 20))).toBe(TileClass.clear) // layout 1 has no (0, 0) tile
    expect([ind.w, ind.h]).toEqual([3, 3])
    expect(ind.tile).toBe(map.index(20, 20))
    expect(() =>
      buildIndustry(map, 5, { type: type.id, layout: 9, origin: map.index(30, 30), town: 0 }),
    ).toThrow()
  })

  it('puts an oil rig on the sea, skipping its water checks', () => {
    const map = new ScenarioMap(64, 64)
    setVoidEdges(map)
    seaAndShore(map)
    const rig = industryType('oil_rig')
    const ind = buildIndustry(map, 0, {
      type: rig.id,
      layout: 0,
      origin: map.index(30, 30),
      town: 0,
    })
    let tiles = 0
    for (let i = 0; i < map.size; i++) {
      if (map.tileClass(i) !== TileClass.industry) continue
      tiles++
      expect((map.m1[i] >> 5) & 3).toBe(0)
    }
    expect(tiles).toBe(6)
    expect([ind.w, ind.h]).toEqual([2, 3])
  })
})

describe('industry records', () => {
  const towns: TownInput[] = [
    { name: 'Testville', xy: 0, city: false, houses: 0, hasChurch: false, hasStadium: false },
    { name: 'Second', xy: 0, city: false, houses: 0, hasChurch: false, hasStadium: false },
  ]

  function build(climate: Climate, names: string[]) {
    const map = flatMap(3, 128)
    towns[0].xy = map.index(10, 10)
    towns[1].xy = map.index(100, 100)
    const industries: Industry[] = names.map((name, k) =>
      buildIndustry(map, k, {
        type: industryType(name).id,
        layout: 0,
        origin: map.index(10 + 12 * (k % 8), 20 + 12 * Math.floor(k / 8)),
        town: k % 2,
      }),
    )
    const options = { startYear: 1950, climate, towns, industries, seed: 1 }
    const save = readSavegame(concatParts(writeSavegame(scenarioChunks(map, options))))
    return { map, industries, save, records: chunk(save, 'INDY', 'table').records }
  }

  it('writes each industry as map generation sets it', () => {
    const { industries, records } = build('temperate', ['coal_mine', 'power_station'])
    expect(records).toHaveLength(2)
    const [mine, station] = records
    expect(mine['location.tile']).toBe(industries[0].tile)
    expect([mine['location.w'], mine['location.h']]).toEqual([industries[0].w, industries[0].h])
    expect(mine.town).toBe(1) // index + 1
    expect(station.town).toBe(2)
    expect(mine.type).toBe(0)
    expect(mine.selected_layout).toBe(1)
    expect(mine.prod_level).toBe(16)
    expect([mine.owner, mine.founder]).toEqual([0x10, 0x10])
    expect([mine.exclusive_supplier, mine.exclusive_consumer]).toEqual([0xff, 0xff])
    expect(mine.construction_type).toBe(2)
    expect(mine.last_prod_year).toBe(1950)
    expect(mine.construction_date).toBe(712223) // 1 January 1950
    expect(mine.valid_history).toBe(2n)
    expect([mine.neutral_station, mine.psa, mine.text]).toEqual([0, 0, ''])
    expect(mine.counter).toBeLessThan(4096)
    expect(mine.random_colour).toBeLessThan(16)
  })

  it('produces and accepts the climate’s cargo slots, with randomised rates', () => {
    const { records } = build('temperate', ['coal_mine', 'power_station', 'farm', 'factory'])
    const produced = (r: ReadRecord) => r.produced as ReadRecord[]
    const accepted = (r: ReadRecord) => r.accepted as ReadRecord[]
    const [mine, station, farm, factory] = records
    expect(produced(mine).map((p) => p.cargo)).toEqual([1]) // coal
    expect(accepted(mine)).toEqual([])
    expect(produced(station)).toEqual([])
    expect(accepted(station).map((a) => a.cargo)).toEqual([1])
    expect(produced(farm).map((p) => p.cargo)).toEqual([6, 4]) // grain, livestock
    expect(accepted(factory).map((a) => a.cargo)).toEqual([4, 6, 9]) // livestock, grain, steel
    for (const p of [...produced(mine), ...produced(farm)]) {
      const rate = p.rate as number
      expect(rate).toBeGreaterThanOrEqual(5) // 10 × 0.5
      expect(rate).toBeLessThanOrEqual(22) // 15 × 1.5
      const history = p.history as ReadRecord[]
      expect(history).toHaveLength(HISTORY_RECORDS)
      expect(history[1].production).toBe(rate * 8)
      expect(history.filter((h) => h.production !== 0)).toHaveLength(rate ? 1 : 0)
    }
    for (const a of accepted(factory)) {
      expect(a).toEqual({
        cargo: a.cargo,
        waiting: 0,
        last_accepted: 0,
        accumulated_waiting: 0,
        history: [],
      })
    }
  })

  it('resolves cargo for the climate', () => {
    const { records } = build('arctic', ['farm', 'food_processing_plant'])
    const farm = records[0].produced as ReadRecord[]
    expect(farm.map((p) => p.cargo)).toEqual([6, 4]) // wheat, livestock
    const tropic = build('tropic', ['farm_2', 'factory_2', 'water_tower']).records
    expect((tropic[0].produced as ReadRecord[]).map((p) => p.cargo)).toEqual([6]) // maize
    expect((tropic[1].accepted as ReadRecord[]).map((a) => a.cargo)).toEqual([1, 8, 7])
    expect((tropic[2].accepted as ReadRecord[]).map((a) => a.cargo)).toEqual([9]) // water
  })

  it('writes the builder as OpenTTD leaves it after generating a map', () => {
    const { save } = build('temperate', ['coal_mine', 'power_station', 'sawmill'])
    expect(chunk(save, 'IBLD', 'table').records).toEqual([{ wanted_inds: 3 * 65536 }])
    const rows = chunk(save, 'ITBL', 'table').records
    expect(rows).toHaveLength(240)
    expect(new Set(rows.map((r) => JSON.stringify(r)))).toEqual(
      new Set([
        JSON.stringify({
          probability: 0,
          min_number: 0,
          target_count: 0,
          max_wait: 1,
          wait_count: 0,
        }),
      ]),
    )
  })

  it('writes every base type in each of its climates', () => {
    for (const climate of ['temperate', 'arctic', 'tropic', 'toyland'] as const) {
      const names = INDUSTRY_TYPES.filter(
        (t) => t.climates.includes(climate) && t.name !== 'oil_rig',
      ).map((t) => t.name)
      const { records } = build(climate, names)
      for (const r of records) {
        for (const p of r.produced as ReadRecord[]) expect(p.cargo).not.toBe(INVALID_CARGO)
        for (const a of r.accepted as ReadRecord[]) expect(a.cargo).not.toBe(INVALID_CARGO)
      }
    }
  })

  it('leaves the file unchanged without industries', () => {
    const map = flatMap()
    const options = { startYear: 1950, climate: 'temperate' as const, towns: [], seed: 1 }
    const without = concatParts(writeSavegame(scenarioChunks(map, options)))
    const empty = concatParts(writeSavegame(scenarioChunks(map, { ...options, industries: [] })))
    expect(empty).toEqual(without)
    const tags = readSavegame(without).chunks.map((c) => c.tag)
    for (const tag of ['INDY', 'IBLD', 'ITBL']) expect(tags).not.toContain(tag)
  })
})

describe('initialProductionRate', () => {
  it('scales the rate by 0.5 to 1.5, as the smooth economy does', () => {
    expect(initialProductionRate(10, 0)).toBe(5)
    expect(initialProductionRate(10, 128)).toBe(10)
    expect(initialProductionRate(10, 255)).toBe(14)
    expect(initialProductionRate(200, 255)).toBe(255)
    expect(initialProductionRate(0, 99)).toBe(0)
    expect(cargoSlot('temperate', 'COAL')).toBe(1)
  })
})

describe('placeSites', () => {
  const site = (kind: SiteKind, x: number, y: number, id = 1, tiles: number[] = []): Site => ({
    kind,
    id: `way/${id}`,
    centre: y * 64 + x,
    tiles,
    points: 0,
  })
  const options = (patch: Partial<PlaceSitesOptions> = {}): PlaceSitesOptions => ({
    climate: 'temperate',
    snowLine: null,
    towns: [map().index(5, 5)],
    ...patch,
  })
  const map = () => flatMap()
  const place = (m: ScenarioMap, sites: Site[], patch: Partial<PlaceSitesOptions> = {}) => {
    const industries: Industry[] = []
    const dropped = placeSites(m, sites, industries, options(patch))
    return { industries, dropped }
  }
  const tilesOf = (m: ScenarioMap, id: number) =>
    Array.from({ length: m.size }, (_, i) => i).filter(
      (i) => m.tileClass(i) === TileClass.industry && m.m2[i] === id,
    )
  const name = (ind: Industry) => INDUSTRY_TYPES[ind.type].name

  it('builds a coal mine in temperate, and drops the same site in sub-tropical', () => {
    const m = map()
    const { industries, dropped } = place(m, [site('coal', 30, 30)])
    expect(industries.map(name)).toEqual(['coal_mine'])
    const [mine] = industries
    // The 4 × 4 layout's middle on the centre, its first tile 1 up and left.
    expect([m.x(mine.tile), m.y(mine.tile)]).toEqual([29, 29])
    expect(tilesOf(m, 0)).toHaveLength(
      layoutTiles(industryType('coal_mine').layouts[mine.layout]).length,
    )
    expect(dropped).toEqual({ climate: 0, notAllowed: 0, tooClose: 0, noRoom: 0, noTown: 0 })

    const tropic = place(map(), [site('coal', 30, 30)], { climate: 'tropic' })
    expect(tropic.industries).toEqual([])
    expect(tropic.dropped.climate).toBe(1)
  })

  it('keeps a sub-arctic forest 2 above the snow line', () => {
    const below = place(map(), [site('forest', 30, 30)], { climate: 'arctic', snowLine: 2 })
    expect(below.industries).toEqual([])
    expect(below.dropped.notAllowed).toBe(1)
    const above = place(map(), [site('forest', 30, 30)], { climate: 'arctic', snowLine: 1 })
    expect(above.industries.map(name)).toEqual(['forest'])
  })

  it('puts a water supply only in the desert and a lumber mill only in the rainforest', () => {
    const zoned = (zone: number) => {
      const m = map()
      for (let i = 0; i < m.size; i++) m.type[i] |= zone
      return m
    }
    const sites = [site('water_works', 20, 20, 1), site('sawmill', 40, 40, 2)]
    const normal = place(zoned(TropicZone.normal), sites, { climate: 'tropic' })
    expect(normal.industries).toEqual([])
    expect(normal.dropped.notAllowed).toBe(2)
    const desert = place(zoned(TropicZone.desert), sites, { climate: 'tropic' })
    expect(desert.industries.map(name)).toEqual(['water_supply'])
    const rainforest = place(zoned(TropicZone.rainforest), sites, { climate: 'tropic' })
    expect(rainforest.industries.map(name)).toEqual(['lumber_mill'])
  })

  it('moves an industry off a river beside its site’s centre', () => {
    const m = map()
    for (let y = 1; y < 63; y++) for (let x = 30; x <= 31; x++) setRiver(m, m.index(x, y), 0)
    const { industries } = place(m, [site('coal', 30, 30)])
    expect(industries).toHaveLength(1)
    const tiles = tilesOf(m, 0)
    expect(tiles.every((i) => m.x(i) < 30 || m.x(i) > 31)).toBe(true)
    const xs = tiles.map((i) => m.x(i))
    expect(Math.min(...xs) > 31 || Math.max(...xs) < 30).toBe(true)
    expect(Math.min(...tiles.map((i) => Math.abs(m.x(i) - 30)))).toBeLessThanOrEqual(3)
  })

  it('places the larger of two overlapping sites first, on the centre', () => {
    const m = map()
    const small = site('factory', 30, 30, 1)
    const large = site('steelworks', 30, 30, 2, [m.index(30, 30), m.index(31, 30)])
    const { industries } = place(m, [small, large])
    expect(industries.map(name)).toEqual(['steel_mill', 'factory'])
    const { maxX, maxY } = layoutExtent(industryType('steel_mill').layouts[industries[0].layout])
    expect(industries[0].tile).toBe(m.index(30 - (maxX >> 1), 30 - (maxY >> 1)))
  })

  it('spreads industries of a type at least 14 tiles apart, the largest site first', () => {
    const m = map()
    // An industrial estate: ten works side by side, the last one largest.
    const estate = Array.from({ length: 10 }, (_, k) =>
      site('factory', 20 + 2 * k, 30, k + 1, k === 9 ? [m.index(38, 30), m.index(39, 30)] : []),
    )
    const { industries, dropped } = place(m, [...estate, site('steelworks', 24, 36, 20)])
    expect(industries.map(name)).toEqual(['factory', 'factory', 'steel_mill'])
    // The largest first, then the first works far enough from it; the steel mill is another type.
    const [first, second] = industries.map((f) => industryMiddle(m, f))
    expect(first[0]).toBe(38)
    expect(
      Math.max(Math.abs(first[0] - second[0]), Math.abs(first[1] - second[1])),
    ).toBeGreaterThanOrEqual(INDUSTRY_SPACING_TILES)
    expect(dropped.tooClose).toBe(8)
  })

  it('keeps a site whose centre is far enough from moving closer', () => {
    const m = map()
    const { industries } = place(m, [site('coal', 20, 30, 1), site('coal', 34, 30, 2)])
    expect(industries).toHaveLength(2)
    // Land at the second site's centre taken: it may only move away, not towards the first.
    const blocked = map()
    for (let y = 1; y < 63; y++)
      for (let x = 33; x <= 36; x++) setRiver(blocked, blocked.index(x, y), 0)
    const moved = place(blocked, [site('coal', 20, 30, 1), site('coal', 34, 30, 2)])
    expect(moved.industries).toHaveLength(2)
    const [a, b] = moved.industries.map((f) => industryMiddle(blocked, f))
    expect(Math.abs(a[0] - b[0])).toBeGreaterThanOrEqual(INDUSTRY_SPACING_TILES)
  })

  it('names the nearest town, and builds nothing without towns', () => {
    const m = map()
    const towns = [m.index(5, 5), m.index(50, 50), m.index(40, 20)]
    expect(nearestTown(m, m.index(38, 30), towns)).toBe(2)
    const { industries } = place(m, [site('coal', 45, 45)], { towns })
    expect(industries[0].town).toBe(1)
    const none = place(map(), [site('coal', 45, 45), site('forest', 20, 20, 2)], { towns: [] })
    expect(none.industries).toEqual([])
    expect(none.dropped.noTown).toBe(2)
  })

  it('stays off a town centre, and drops a site with no room', () => {
    const m = map()
    const towns = [m.index(30, 30)]
    const { industries } = place(m, [site('coal', 30, 30)], { towns })
    expect(tilesOf(m, 0)).not.toContain(m.index(30, 30))
    expect(industries).toHaveLength(1)
    const full = map()
    for (let i = 0; i < full.size; i++)
      if (full.tileClass(i) === TileClass.clear) setRiver(full, i, 0)
    expect(place(full, [site('coal', 30, 30)]).dropped.noRoom).toBe(1)
  })

  it('puts an oil rig on open sea, not on land', () => {
    const m = flatMap(0)
    for (let i = 0; i < m.size; i++) if (m.tileClass(i) !== TileClass.void) setSea(m, i)
    const { industries } = place(m, [site('offshore_platform', 30, 30)])
    expect(industries.map(name)).toEqual(['oil_rig'])
    expect(tilesOf(m, 0)).toHaveLength(6)
    expect(place(map(), [site('offshore_platform', 30, 30)]).dropped.noRoom).toBe(1)
  })

  it('leaves farmland, orchards and plantations to the farms', () => {
    const { industries, dropped } = place(map(), [site('farmland', 30, 30)])
    expect(industries).toEqual([])
    expect(dropped).toEqual({ climate: 0, notAllowed: 0, tooClose: 0, noRoom: 0, noTown: 0 })
  })
})
