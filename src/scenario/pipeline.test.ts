import { describe, expect, it, vi } from 'vitest'
import { HOUSE_TYPES, type HouseSet } from './houses'
import { layoutTiles } from './industries'
import type { IndustryElement } from './industryInput'
import { INDUSTRY_TYPES } from './industryTypes'
import { ScenarioMap, TileClass } from './map'
import type { GenerateRequest } from '../generate/request'
import { FetchError } from '../heightmap/fetch'
import type { CoastlineSource } from '../heightmap/sources/overpass'
import type { ElevationSource } from '../heightmap/sources/terrarium'
import { UNITS_PER_METRE } from '../heightmap/resample'
import { mapGrid, SOURCE_TILE_SIZE } from '../heightmap/tiles'
import type { OverpassPlaceElement } from '../towns/places'
import type { Cell } from '../cache/cells'
import type { TownSource } from '../towns/sources/overpass'
import {
  generateScenario,
  requestSeed,
  scenarioFileName,
  type ScenarioDeps,
  type ScenarioProgress,
  type ScenarioStage,
} from './pipeline'
import { chunk, readSavegame } from './savegame/reader'
import { concatParts } from './savegame/writer'
import type { ScenarioCounts, ScenarioSource } from './sources/overpass'

const everything: GenerateRequest = {
  version: 1,
  bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
  projection: 'EPSG:3857',
  map: { width: 64, height: 64 },
  features: {
    towns: { includeVillages: false, englishNames: false },
    roads: { includeSecondary: false },
    water: {},
    forests: {},
  },
  accurateCoastlines: false,
  startYear: 1950,
  orientation: 0,
  climate: 'temperate',
  snowCoverage: 40,
}
const withFeatures = (features: GenerateRequest['features']): GenerateRequest => ({
  ...everything,
  features,
})

/** Flat land at 20 m everywhere. */
const elevation: ElevationSource = {
  maxZoom: 15,
  attribution: 'Elevation: test',
  async fetchTiles(tiles, onTile) {
    for (const t of tiles) {
      onTile(t, new Int32Array(SOURCE_TILE_SIZE * SOURCE_TILE_SIZE).fill(20 * UNITS_PER_METRE))
    }
  },
}

/** Land rising gently to the east and, less, to the south: 20 m to about 160 m over the box. */
const tilted: ElevationSource = {
  ...elevation,
  async fetchTiles(tiles, onTile) {
    for (const t of tiles) {
      const out = new Int32Array(SOURCE_TILE_SIZE * SOURCE_TILE_SIZE)
      const n = SOURCE_TILE_SIZE * 2 ** t.z
      for (let py = 0; py < SOURCE_TILE_SIZE; py++) {
        for (let px = 0; px < SOURCE_TILE_SIZE; px++) {
          const u = (t.x * SOURCE_TILE_SIZE + px) / n - 5 / 360 // from the box's west edge
          const v = (t.y * SOURCE_TILE_SIZE + py) / n
          out[py * SOURCE_TILE_SIZE + px] = Math.round(
            (20 + 30_000 * u + 10_000 * v) * UNITS_PER_METRE,
          )
        }
      }
      onTile(t, out)
    }
  },
}

const coastline: CoastlineSource = {
  attribution: 'Coastline: test',
  estimate: async () => ({
    ways: 0,
    megabytes: 0,
    seconds: 0,
    cachedMegabytes: 0,
    cells: [],
    counts: new Map(),
  }),
  fetchCoastlines: async () => {},
  nearest: async () => [],
}

const utrecht: OverpassPlaceElement = {
  type: 'node',
  id: 1,
  lat: 52.0,
  lon: 5.5,
  tags: { place: 'city', name: 'Utrecht' },
}

/** 9,000 houses in about 0.04° around Utrecht. */
const csv = Array.from({ length: 9000 }, (_, i) => {
  const lat = 52 + ((i % 97) / 97 - 0.5) * 0.04
  const lon = 5.5 + ((i % 89) / 89 - 0.5) * 0.04
  return `${lat}\t${lon}\thouse\t\t`
}).join('\n')

/** The 1° cells on either side of 52° N, which share the houses between them. */
const cells: Cell[] = [
  { level: 0, i: 51, j: 5 },
  { level: 0, i: 52, j: 5 },
]

function townSource(places: OverpassPlaceElement[] = [utrecht], buildingMegabytes = 0.27) {
  return {
    attribution: 'Town data: test',
    places: vi.fn<TownSource['places']>(async () => ({ elements: places })),
    count: vi.fn<TownSource['count']>(async () => ({
      buildingCells: cells,
      landUseCells: [],
      buildingCounts: new Map(),
      landUseCounts: new Map(),
      buildings: 9000,
      landUseAreas: 0,
      buildingMegabytes,
      landUseMegabytes: 0,
      buildingCachedMegabytes: 0,
      landUseCachedMegabytes: 0,
    })),
    fetchBuildings: vi.fn<TownSource['fetchBuildings']>(async (estimate, onData, o) => {
      for (const c of estimate.buildingCells) onData(csv, c)
      o?.onPiece?.(1, 1)
    }),
    fetchLandUse: vi.fn<TownSource['fetchLandUse']>(async (_estimate, _onData, o) => {
      o?.onPiece?.(1, 1)
    }),
  } satisfies TownSource
}

const line = (lon0: number, lat0: number, lon1: number, lat1: number, n = 40) =>
  Array.from({ length: n + 1 }, (_, k) => ({
    lat: lat0 + ((lat1 - lat0) * k) / n,
    lon: lon0 + ((lon1 - lon0) * k) / n,
  }))

function dataSource(counts: Partial<ScenarioCounts> = {}) {
  const road = {
    type: 'way',
    id: 100,
    nodes: Array.from({ length: 41 }, (_, k) => 1000 + k),
    tags: { highway: 'primary' },
    geometry: line(5.1, 52.0, 5.9, 52.0),
  }
  const river = {
    type: 'way',
    id: 200,
    nodes: Array.from({ length: 41 }, (_, k) => 2000 + k),
    tags: { waterway: 'river' },
    geometry: line(5.25, 52.45, 5.25, 51.55),
  }
  const forest = {
    type: 'way',
    id: 300,
    tags: { landuse: 'forest' },
    geometry: [
      { lat: 52.4, lon: 5.7 },
      { lat: 52.4, lon: 5.9 },
      { lat: 52.25, lon: 5.9 },
      { lat: 52.25, lon: 5.7 },
      { lat: 52.4, lon: 5.7 },
    ],
  }
  // Sand across the road's eastern part.
  const sand = {
    type: 'way',
    id: 400,
    tags: { natural: 'sand' },
    geometry: [
      { lat: 52.1, lon: 5.5 },
      { lat: 52.1, lon: 5.8 },
      { lat: 51.9, lon: 5.8 },
      { lat: 51.9, lon: 5.5 },
      { lat: 52.1, lon: 5.5 },
    ],
  }
  return {
    attribution: 'Map data: test',
    count: vi.fn<ScenarioSource['count']>(async (_pieces, _kinds, o) => {
      o?.onPiece?.(1, 1)
      return {
        roads: 1,
        waterAreas: 0,
        riverLines: 1,
        forests: 1,
        zones: 1,
        industries: 0,
        ...counts,
      }
    }),
    fetchRoads: vi.fn<ScenarioSource['fetchRoads']>(async (pieces, _secondary, onWays, o) => {
      onWays([road])
      o?.onPiece?.(pieces.length, pieces.length)
    }),
    fetchWater: vi.fn<ScenarioSource['fetchWater']>(async (_grid, pieces, sink, o) => {
      sink.lines([river])
      sink.areas([])
      o?.onPiece?.(pieces.length, pieces.length)
      return { areas: 0, largeAreas: 0, lines: 1 }
    }),
    fetchForests: vi.fn<ScenarioSource['fetchForests']>(async (pieces, onAreas, o) => {
      onAreas([forest])
      o?.onPiece?.(pieces.length, pieces.length)
    }),
    fetchZones: vi.fn<ScenarioSource['fetchZones']>(async (pieces, onAreas, o) => {
      onAreas([sand])
      o?.onPiece?.(pieces.length, pieces.length)
    }),
    fetchIndustries: vi.fn<ScenarioSource['fetchIndustries']>(async (pieces, _climate, _on, o) => {
      o?.onPiece?.(pieces.length, pieces.length)
    }),
    fetchStreets: vi.fn<ScenarioSource['fetchStreets']>(async (_boxes, _classes, onWays, o) => {
      onWays([])
      o?.onPiece?.(1, 1)
    }),
  } satisfies ScenarioSource
}

function deps<P extends Partial<ScenarioDeps> = Record<never, never>>(patch?: P) {
  const progress: ScenarioProgress[] = []
  const base = {
    elevation,
    coastline,
    towns: townSource(),
    data: dataSource(),
    confirmCoastline: vi.fn(async () => true),
    chooseLarge: vi.fn<ScenarioDeps['chooseLarge']>(async () => 'buildings'),
    onProgress: (p: ScenarioProgress) => progress.push(p),
  }
  const d = { ...base, ...patch } as Omit<typeof base, keyof P> & P
  return { deps: d, progress }
}

const read = (parts: Uint8Array[]) => readSavegame(concatParts(parts))
const tileClasses = (parts: Uint8Array[]) => {
  const t = chunk(read(parts), 'MAPT', 'riff').data
  const counts = new Map<number, number>()
  for (const v of t) counts.set(v >> 4, (counts.get(v >> 4) ?? 0) + 1)
  return counts
}

describe('climate', () => {
  it('writes the climate into the settings and the file name, on the same land', async () => {
    const temperate = await generateScenario(everything, deps().deps)
    const arctic = await generateScenario({ ...everything, climate: 'arctic' }, deps().deps)
    expect(arctic.fileName).toBe('osm2ottd-64x64-52.003_5.500-arctic.scn')
    const settings = (parts: Uint8Array[]) => chunk(read(parts), 'PATS', 'table').records[0]
    expect(settings(temperate.parts)['game_creation.landscape']).toBe(0)
    expect(settings(arctic.parts)['game_creation.landscape']).toBe(1)
    expect(settings(temperate.parts)['game_creation.snow_line_height']).toBe(10)
    expect(temperate.stats.snowLine).toBeNull()
    expect(arctic.stats.snowLine).toEqual(expect.any(Number))
    expect(settings(arctic.parts)['game_creation.snow_line_height']).toBe(arctic.stats.snowLine)
    expect(chunk(read(arctic.parts), 'MAPH', 'riff').data).toEqual(
      chunk(read(temperate.parts), 'MAPH', 'riff').data,
    )
  })

  it('puts the snow line where the snow coverage asks, with the houses to match', async () => {
    const ids = (set: HouseSet) =>
      new Set(HOUSE_TYPES.filter((h) => h.sets.includes(set)).map((h) => h.id))
    const above = ids('arcticAbove')
    const below = ids('arcticBelow')
    const houseIds = (parts: Uint8Array[]) => {
      const save = read(parts)
      const type = chunk(save, 'MAPT', 'riff').data
      const m8 = chunk(save, 'MAP8', 'riff').data
      const out: number[] = []
      for (let i = 0; i < type.length; i++) {
        if (type[i] >> 4 === TileClass.house) out.push(((m8[2 * i] << 8) | m8[2 * i + 1]) & 0xfff)
      }
      return out
    }
    const none = await generateScenario(
      { ...everything, climate: 'arctic', snowCoverage: 0 },
      deps().deps,
    )
    expect(none.stats.snowLine).toBe(253)
    expect(houseIds(none.parts).some((id) => above.has(id))).toBe(false)
    expect(houseIds(none.parts).some((id) => below.has(id))).toBe(true)

    const all = await generateScenario(
      { ...everything, climate: 'arctic', snowCoverage: 100 },
      deps().deps,
    )
    expect(all.stats.snowLine).toBe(2)
    expect(none.stats.snowTiles).toBe(0)
    // At 100% the line is 2, and every clear tile whose lowest corner is 1 or more is snowy; a
    // north corner at 3 or more puts the lowest at 1 or more even on a steep slope.
    const save = read(all.parts)
    const type = chunk(save, 'MAPT', 'riff').data
    const height = chunk(save, 'MAPH', 'riff').data
    const m3 = chunk(save, 'M3LO', 'riff').data
    let bare = 0
    for (let i = 0; i < type.length; i++) {
      if (type[i] >> 4 === TileClass.clear && height[i] >= 3 && !(m3[i] & 0x10)) bare++
    }
    expect(all.stats.snowTiles).toBeGreaterThan(0)
    expect(bare).toBe(0)
    // Every house stands on land at height 1 or more, so its highest corner is above 2 or not.
    expect(houseIds(all.parts).length).toBeGreaterThan(0)
  })

  it('plants the climate’s trees, and none in the desert', async () => {
    const types = async (climate: 'temperate' | 'arctic' | 'tropic' | 'toyland') => {
      const r = await generateScenario({ ...everything, climate }, deps().deps)
      const save = read(r.parts)
      const type = chunk(save, 'MAPT', 'riff').data
      const m3 = chunk(save, 'M3LO', 'riff').data
      const out = new Set<number>()
      for (let i = 0; i < type.length; i++) {
        if (type[i] >> 4 !== TileClass.trees) continue
        expect(type[i] & 0x03).not.toBe(1) // not in the desert zone
        out.add(m3[i])
      }
      expect(out.size).toBeGreaterThan(0)
      return [...out]
    }
    expect((await types('temperate')).every((t) => t <= 11)).toBe(true)
    expect((await types('arctic')).every((t) => t >= 12 && t <= 19)).toBe(true)
    expect((await types('tropic')).every((t) => t >= 20 && t <= 31 && t !== 27)).toBe(true)
    expect((await types('toyland')).every((t) => t >= 32 && t <= 40)).toBe(true)
  })

  it('gives the towns their climate’s growth goals', async () => {
    const goals = async (climate: 'temperate' | 'arctic' | 'tropic') =>
      chunk(
        read((await generateScenario({ ...everything, climate }, deps().deps)).parts),
        'CITY',
        'table',
      ).records[0].goal
    expect(await goals('temperate')).toEqual([0, 0, 0, 0, 0, 0])
    expect(await goals('arctic')).toEqual([0, 0, 0, 0, 0, 0xfffffffe])
    expect(await goals('tropic')).toEqual([0, 0, 0, 0, 0xffffffff, 0xffffffff])
  })

  it('builds towns from the climate’s houses', async () => {
    const sets = new Map(HOUSE_TYPES.map((h) => [h.id, h.sets]))
    for (const climate of ['temperate', 'arctic', 'tropic', 'toyland'] as const) {
      const r = await generateScenario({ ...everything, climate }, deps().deps)
      const save = read(r.parts)
      const type = chunk(save, 'MAPT', 'riff').data
      const m8 = chunk(save, 'MAP8', 'riff').data
      let houses = 0
      for (let i = 0; i < type.length; i++) {
        if (type[i] >> 4 !== TileClass.house) continue
        const id = ((m8[2 * i] << 8) | m8[2 * i + 1]) & 0xfff
        // The other tiles of a large house aren't in the table; their base is a few ids back.
        const own = [0, 1, 2, 3].map((d) => sets.get(id - d)).find(Boolean)!
        const allowed: Record<typeof climate, HouseSet[]> = {
          temperate: ['temperate'],
          arctic: ['arcticBelow', 'arcticAbove'],
          tropic: ['tropic'],
          toyland: ['toyland'],
        }
        expect(own.some((s) => allowed[climate].includes(s))).toBe(true)
        houses++
      }
      expect(houses).toBeGreaterThan(0)
    }
  })
})

describe('scenarioFileName', () => {
  const grid = mapGrid(everything)
  it('adds the climate unless it is temperate', () => {
    expect(scenarioFileName(grid)).toBe('osm2ottd-64x64-52.003_5.500.scn')
    expect(scenarioFileName(grid, 'temperate')).toBe('osm2ottd-64x64-52.003_5.500.scn')
    expect(scenarioFileName(grid, 'arctic')).toBe('osm2ottd-64x64-52.003_5.500-arctic.scn')
    expect(scenarioFileName(grid, 'tropic')).toBe('osm2ottd-64x64-52.003_5.500-tropic.scn')
    expect(scenarioFileName(mapGrid({ ...everything, orientation: 1 }), 'toyland')).toBe(
      'osm2ottd-64x64-52.003_5.500-turn1-toyland.scn',
    )
  })
})

describe('generateScenario', () => {
  it('builds every feature into one file', async () => {
    const { deps: d, progress } = deps()
    const r = await generateScenario(everything, d)
    expect(r.kind).toBe('scenario')
    expect(r.fileName).toBe('osm2ottd-64x64-52.003_5.500.scn')
    expect([r.width, r.height]).toEqual([64, 64])
    expect(r.towns.map((t) => [t.name, t.city])).toEqual([['Utrecht', true]])
    expect(r.towns[0].houses).toBeGreaterThan(0)
    expect(r.stats).toMatchObject({ rivers: 1, tunnels: 0, unconnected: 0 })
    expect(r.stats.roadTiles).toBeGreaterThan(40)
    expect(r.stats.bridges).toBe(1) // the road over the river
    expect(r.stats.treeTiles).toBeGreaterThan(0)
    expect(r.sizing).toBe('buildings')
    expect(r.attribution).toEqual(['Elevation: test', 'Town data: test', 'Map data: test'])
    expect(d.chooseLarge).not.toHaveBeenCalled()
    // On ~1 km tiles town streets are main roads only, which Major roads already downloaded.
    expect(d.data.fetchStreets).not.toHaveBeenCalled()

    const save = read(r.parts)
    expect(chunk(save, 'MAPS', 'table').records).toEqual([{ dim_x: 64, dim_y: 64 }])
    const [town] = chunk(save, 'CITY', 'table').records
    expect(town).toMatchObject({ name: 'Utrecht', larger_town: 1 })
    expect(chunk(save, 'PATS', 'table').records[0]['game_creation.starting_year']).toBe(1950)
    const classes = tileClasses(r.parts)
    for (const cls of [0, 2, 3, 4, 6, 9]) expect(classes.get(cls)).toBeGreaterThan(0) // clear, road, house, trees, water, bridge
    expect(classes.get(7)).toBe(64 * 4 - 4) // the void ring

    const stages = [...new Set(progress.map((p) => p.stage))]
    expect(stages).toEqual([
      'elevation',
      'classify',
      'heights',
      'places',
      'count',
      'buildings',
      'towns',
      'roads',
      'water',
      'forests',
      'build',
      'write',
    ])
  })

  it('turns the map for the orientation', async () => {
    const heights = async (orientation: GenerateRequest['orientation']) => {
      const d = deps().deps
      const r = await generateScenario(
        { ...withFeatures({}), orientation },
        { ...d, elevation: tilted },
      )
      return { r, h: chunk(read(r.parts), 'MAPH', 'riff').data }
    }
    const a = await heights(0)
    const b = await heights(2)
    expect(b.r.fileName).toBe('osm2ottd-64x64-52.003_5.500-turn2.scn')
    expect(new Set(a.h).size).toBeGreaterThan(2) // not flat, so the turn shows
    // Half a turn: tile (x, y) is the default's tile (63 − x, 63 − y).
    for (let y = 1; y < 63; y++) {
      for (let x = 1; x < 63; x++) expect(b.h[y * 64 + x]).toBe(a.h[(63 - y) * 64 + (63 - x)])
    }
  })

  it('makes land and sea alone with every feature off', async () => {
    const { deps: d } = deps()
    const r = await generateScenario(withFeatures({}), d)
    expect(r.towns).toEqual([])
    expect(r.sizing).toBeNull()
    expect(r.stats).toEqual({
      lakes: 0,
      rivers: 0,
      roadTiles: 0,
      bridges: 0,
      tunnels: 0,
      detours: 0,
      unconnected: 0,
      houses: 0,
      treeTiles: 0,
      snowLine: null,
      snowTiles: 0,
      desertTiles: 0,
      rainforestTiles: 0,
      industries: {},
      sitesDropped: { climate: 0, notAllowed: 0, tooClose: 0, noRoom: 0, noTown: 0 },
      fieldTiles: 0,
    })
    expect(r.attribution).toEqual(['Elevation: test'])
    for (const f of ['fetchRoads', 'fetchWater', 'fetchForests', 'fetchStreets'] as const) {
      expect(d.data[f]).not.toHaveBeenCalled()
    }
    expect(d.towns.count).not.toHaveBeenCalled()
    expect(chunk(read(r.parts), 'CITY', 'table').records).toEqual([])
    expect([...tileClasses(r.parts).keys()].sort()).toEqual([0, 7])
  })

  it('downloads each feature only when it is on', async () => {
    for (const [feature, fetch] of [
      ['roads', 'fetchRoads'],
      ['water', 'fetchWater'],
      ['forests', 'fetchForests'],
    ] as const) {
      const { deps: d } = deps()
      await generateScenario(withFeatures({ [feature]: {} }), d)
      for (const f of ['fetchRoads', 'fetchWater', 'fetchForests'] as const) {
        expect(d.data[f]).toHaveBeenCalledTimes(f === fetch ? 1 : 0)
      }
      expect(d.data.count.mock.calls[0][1]).toEqual({
        roads: feature === 'roads' ? { includeSecondary: false } : undefined,
        water: feature === 'water',
        forests: feature === 'forests',
        zones: false,
      })
      expect(d.data.fetchZones).not.toHaveBeenCalled()
    }
  })

  it('downloads forests and desert areas for sub-tropical, even with Forests off', async () => {
    const { deps: d, progress } = deps()
    const r = await generateScenario({ ...withFeatures({ roads: {} }), climate: 'tropic' }, d)
    expect(d.data.count.mock.calls[0][1]).toMatchObject({ forests: true, zones: true })
    expect(d.data.fetchForests).toHaveBeenCalledTimes(1)
    expect(d.data.fetchZones).toHaveBeenCalledTimes(1)
    expect(progress.map((p) => p.stage)).toContain('zones')
    // The forest is rainforest, but Forests is off, so no trees.
    expect(r.stats.treeTiles).toBe(0)
    expect(r.stats.rainforestTiles).toBeGreaterThan(0)
    expect(r.stats.desertTiles).toBeGreaterThan(0)

    const save = read(r.parts)
    const type = chunk(save, 'MAPT', 'riff').data
    const m5 = chunk(save, 'MAP5', 'riff').data
    const m7 = chunk(save, 'MAP7', 'riff').data
    let [desertGround, desertRoads, roads] = [0, 0, 0]
    for (let i = 0; i < type.length; i++) {
      const zone = type[i] & 0x03
      const cls = type[i] >> 4
      if (cls === TileClass.void) expect(zone).toBe(0)
      if (cls === TileClass.clear) {
        // Desert ground exactly on the desert zone's clear land.
        expect(((m5[i] >> 2) & 7) === 5).toBe(zone === 1)
        if (zone === 1) desertGround++
      }
      if (cls === TileClass.road) {
        roads++
        expect((m7[i] & 0x20) !== 0).toBe(zone === 1)
        if (zone === 1) desertRoads++
      }
    }
    expect(desertGround).toBeGreaterThan(0)
    expect(desertRoads).toBeGreaterThan(0)
    expect(desertRoads).toBeLessThan(roads)
  })

  describe('industries', () => {
    const box = (id: number, tags: Record<string, string>, lat: number, lon: number) => ({
      type: 'way',
      id,
      tags,
      geometry: [
        { lat, lon },
        { lat, lon: lon + 0.03 },
        { lat: lat - 0.02, lon: lon + 0.03 },
        { lat: lat - 0.02, lon },
        { lat, lon },
      ],
    })
    const sites: IndustryElement[] = [
      box(1, { landuse: 'quarry', resource: 'coal' }, 52.3, 5.2),
      box(2, { man_made: 'works' }, 51.75, 5.25),
      { type: 'node', id: 3, lat: 51.7, lon: 5.8, tags: { man_made: 'petroleum_well' } },
      { type: 'node', id: 4, lat: 51.705, lon: 5.805, tags: { man_made: 'petroleum_well' } },
      box(5, { industrial: 'paper_mill' }, 52.2, 5.6), // none in temperate
    ]
    const withSites = () => {
      const data = dataSource()
      data.fetchIndustries.mockImplementation(async (pieces, _climate, onElements, o) => {
        onElements(sites)
        o?.onPiece?.(pieces.length, pieces.length)
      })
      return deps({ data, elevation: tilted })
    }

    it('places the sites’ industries on level land, before the houses and trees', async () => {
      const { deps: d, progress } = withSites()
      const r = await generateScenario(
        { ...everything, features: { ...everything.features, industries: {} } },
        d,
      )
      expect(d.data.count.mock.calls[0][1]).toMatchObject({
        industries: { climate: 'temperate' },
      })
      expect(d.data.fetchIndustries).toHaveBeenCalledTimes(1)
      expect(progress.map((p) => p.stage)).toContain('industries')
      // The forest area is a forest site too.
      expect(r.stats.industries).toEqual({ coal_mine: 1, factory: 1, oil_wells: 1, forest: 1 })
      expect(r.stats.sitesDropped).toEqual({
        climate: 1,
        notAllowed: 0,
        tooClose: 0,
        noRoom: 0,
        noTown: 0,
      })
      expect(r.stats.houses).toBeGreaterThan(0)
      expect(r.stats.treeTiles).toBeGreaterThan(0)

      const save = read(r.parts)
      const records = chunk(save, 'INDY', 'table').records
      expect(records).toHaveLength(4)
      // Every industry's tiles are still its own: houses and trees went round them.
      const type = chunk(save, 'MAPT', 'riff').data
      const tiles = type.filter((t) => t >> 4 === TileClass.industry).length
      const expected = records.reduce(
        (n, rec) =>
          n +
          layoutTiles(
            INDUSTRY_TYPES[rec.type as number].layouts[(rec.selected_layout as number) - 1],
          ).length,
        0,
      )
      expect(tiles).toBe(expected)
      const map = new ScenarioMap(64, 64)
      map.height.set(chunk(save, 'MAPH', 'riff').data)
      expect(map.heightsValid()).toBe(true)
    })

    it('downloads the forests for forest industries with Forests off, planting no trees', async () => {
      const { deps: d } = withSites()
      const r = await generateScenario(withFeatures({ towns: {}, industries: {} }), d)
      expect(d.data.fetchForests).toHaveBeenCalledTimes(1)
      expect(r.stats.treeTiles).toBe(0)
      expect(r.stats.industries.forest).toBe(1)
    })

    it('spreads farms over farmland and gives them fields', async () => {
      const data = dataSource()
      const farmland = {
        type: 'way',
        id: 9,
        tags: { landuse: 'farmland' },
        geometry: [
          { lat: 52.45, lon: 5.05 },
          { lat: 52.45, lon: 5.95 },
          { lat: 51.55, lon: 5.95 },
          { lat: 51.55, lon: 5.05 },
          { lat: 52.45, lon: 5.05 },
        ],
      }
      data.fetchIndustries.mockImplementation(async (pieces, _climate, onElements, o) => {
        onElements([farmland])
        o?.onPiece?.(pieces.length, pieces.length)
      })
      const r = await generateScenario(
        withFeatures({ towns: {}, industries: {} }),
        deps({ data }).deps,
      )
      // A farm about every 32 tiles of the 64-tile map.
      expect(r.stats.industries.farm).toBeGreaterThanOrEqual(2)
      expect(r.stats.fieldTiles).toBeGreaterThan(100)
      expect(r.stats.houses).toBeGreaterThan(0)
    })

    it('gives a town its industry, replacing a house', async () => {
      // Sub-tropical: the sand area covers part of the town, so it gets a water tower.
      const request = { ...withFeatures({ towns: {} }), climate: 'tropic' as const }
      const without = await generateScenario(request, deps().deps)
      const r = await generateScenario(
        { ...request, features: { towns: {}, industries: {} } },
        deps().deps,
      )
      expect(r.stats.industries).toEqual({ water_tower: 1 })
      expect(r.stats.houses).toBe(without.stats.houses - 1)
      expect(r.towns[0].houses).toBe(without.towns[0].houses - 1)
    })

    it('builds none without towns', async () => {
      const { deps: d } = withSites()
      const r = await generateScenario(withFeatures({ industries: {} }), d)
      expect(r.stats.industries).toEqual({})
      expect(r.stats.sitesDropped.noTown).toBe(4)
      expect(() => chunk(read(r.parts), 'INDY', 'table')).toThrow()
    })
  })

  it('downloads the main roads in towns as streets when Major roads is off', async () => {
    const { deps: d } = deps()
    const r = await generateScenario(withFeatures({ towns: {} }), d)
    expect(d.data.fetchStreets).toHaveBeenCalledTimes(1)
    expect(d.data.fetchStreets.mock.calls[0][1]).toEqual(['motorway', 'trunk', 'primary'])
    expect(r.towns).toHaveLength(1)
  })

  it('makes a scenario without towns when the box has no places', async () => {
    const { deps: d } = deps({ towns: townSource([]) })
    const r = await generateScenario(everything, d)
    expect(r.towns).toEqual([])
    expect(d.data.count).toHaveBeenCalledTimes(1) // the size check runs anyway
    expect(chunk(read(r.parts), 'CITY', 'table').records).toEqual([])
    expect(r.stats.roadTiles).toBeGreaterThan(0)
  })

  it('asks once about large downloads, and sizes the towns as answered', async () => {
    const { deps: d } = deps({
      data: dataSource({ forests: 100_000 }), // 170 MB
      chooseLarge: vi.fn<ScenarioDeps['chooseLarge']>(async () => 'places'),
    })
    const r = await generateScenario(everything, d)
    expect(d.chooseLarge).toHaveBeenCalledTimes(1)
    const [estimate] = d.chooseLarge.mock.calls[0]
    expect(estimate.forestsMegabytes).toBeCloseTo(170)
    expect(estimate.towns?.buildingMegabytes).toBe(0.27)
    expect(d.towns.fetchBuildings).not.toHaveBeenCalled()
    expect(r.sizing).toBe('places')
    expect(r.towns.map((t) => t.name)).toEqual(['Utrecht'])
  })

  it('asks about large downloads without towns too, and cancels when told', async () => {
    const { deps: d } = deps({
      data: dataSource({ roads: 200_000 }),
      chooseLarge: vi.fn<ScenarioDeps['chooseLarge']>(async () => null),
    })
    const run = generateScenario(withFeatures({ roads: {} }), d)
    await expect(run).rejects.toMatchObject({ kind: 'aborted' })
    expect(d.data.fetchRoads).not.toHaveBeenCalled()
  })

  const stages: ScenarioStage[] = [
    'elevation',
    'places',
    'count',
    'buildings',
    'roads',
    'water',
    'forests',
    'build',
    'write',
  ]
  for (const stage of stages) {
    it(`stops when cancelled during ${stage}`, async () => {
      const controller = new AbortController()
      const { deps: d } = deps({
        signal: controller.signal,
        onProgress: (p: ScenarioProgress) => {
          if (p.stage === stage) controller.abort()
        },
      })
      const error = await generateScenario(everything, d).catch((e: unknown) => e)
      if (stage === 'write') {
        // Writing finishes in one go once started.
        expect(error).toMatchObject({ kind: 'scenario' })
      } else {
        expect(error).toBeInstanceOf(FetchError)
        expect(error).toMatchObject({ kind: 'aborted' })
      }
    })
  }

  it('writes the same bytes for the same request, and seeds differently for another', async () => {
    const a = await generateScenario(everything, deps().deps)
    const b = await generateScenario(everything, deps().deps)
    expect(concatParts(a.parts)).toEqual(concatParts(b.parts))
    expect(requestSeed(everything)).not.toBe(requestSeed({ ...everything, startYear: 1951 }))
  })
})
