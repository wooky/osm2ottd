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
import { createTownSource, type TownSource } from '../towns/sources/overpass'
import { createMemoryStore, type DownloadCache } from '../cache/store'
import { fakeOverpass, type FakeBuilding, type FakeWorld } from '../test/fakeOverpass'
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
import {
  createScenarioSource,
  noCounts,
  type ScenarioCounts,
  type PieceProgress,
  type ScenarioSource,
} from './sources/overpass'
import type { OverpassWaterWay } from './waterInput'
import type { OverpassAreaElement } from '../geo/raster'
import { latToY, lngToX } from '../geo/mercator'
import { encodeGreyscalePng } from '../heightmap/png'
import { ARIDITY_ATTRIBUTION } from './aridity'
import { cellTile } from './cells'
import { createAriditySource } from './sources/aridity'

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
    count: vi.fn<ScenarioSource['count']>(async (_grid, _wants, o) => {
      o?.onPiece?.(1, 1)
      return {
        counts: { roads: 1, water: 2, forests: 1, zones: 1, green: 0, industries: 0, ...counts },
        cachedBytes: noCounts(),
        parts: {},
      }
    }),
    fetchRoads: vi.fn<ScenarioSource['fetchRoads']>(async (_survey, onWays, o) => {
      onWays([road])
      o?.onPiece?.(1, 1)
    }),
    fetchWater: vi.fn<ScenarioSource['fetchWater']>(async (_survey, sink, o) => {
      sink.lines([river])
      sink.areas([])
      o?.onPiece?.(1, 1)
    }),
    fetchForests: vi.fn<ScenarioSource['fetchForests']>(async (_survey, onAreas, o) => {
      onAreas([forest])
      o?.onPiece?.(1, 1)
    }),
    fetchZones: vi.fn<ScenarioSource['fetchZones']>(async (_survey, onAreas, o) => {
      onAreas([sand])
      o?.onPiece?.(1, 1)
    }),
    fetchGreen: vi.fn<ScenarioSource['fetchGreen']>(async (_survey, _on, o) => {
      o?.onPiece?.(1, 1)
    }),
    fetchIndustries: vi.fn<ScenarioSource['fetchIndustries']>(async (_survey, _on, o) => {
      o?.onPiece?.(1, 1)
    }),
    fetchStreets: vi.fn<ScenarioSource['fetchStreets']>(
      async (_grid, _boxes, _classes, onWays, o) => {
        onWays([])
        o?.onPiece?.(1, 1)
      },
    ),
  } satisfies ScenarioSource
}

/**
 * A dry-region grid of 45° cells: every cell at `share` (0–255), or only `cell` (row, column) at
 * it with the rest at 0.
 */
function aridSource(share: number, cell?: [row: number, col: number]) {
  const shares = new Uint8Array(8 * 4).fill(cell ? 0 : share)
  if (cell) shares[cell[0] * 8 + cell[1]] = share
  const png = encodeGreyscalePng(shares, 8, 4)
  return createAriditySource({ read: async () => png })
}

/** The map tile (default orientation) whose centre is nearest a place in `everything`'s box. */
function tileAt(lat: number, lon: number): number {
  const g = mapGrid(everything)
  const col = Math.floor((lngToX(lon) - g.rect.left) / g.tileWidth)
  const row = Math.floor((latToY(lat) - g.rect.top) / g.tileHeight)
  return cellTile(g, col, row)
}

function deps<P extends Partial<ScenarioDeps> = Record<never, never>>(patch?: P) {
  const progress: ScenarioProgress[] = []
  const base = {
    elevation,
    coastline,
    towns: townSource(),
    data: dataSource(),
    aridity: aridSource(0),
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
      'zones',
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
      dryFillTiles: 0,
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
        zones: true,
        green: false,
        industries: false,
      })
      // Every scenario downloads the zones; only sub-tropical uses them.
      expect(d.data.fetchZones).toHaveBeenCalledTimes(1)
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

  describe('dry regions', () => {
    // A park north-west of Utrecht; the sand lies east of the town's centre.
    const park = {
      type: 'way',
      id: 500,
      tags: { leisure: 'park' },
      geometry: [
        { lat: 52.4, lon: 5.3 },
        { lat: 52.4, lon: 5.5 },
        { lat: 52.3, lon: 5.5 },
        { lat: 52.3, lon: 5.3 },
        { lat: 52.4, lon: 5.3 },
      ],
    }
    const dry = (climate: GenerateRequest['climate']) => {
      const d = deps({ aridity: aridSource(255) })
      d.deps.data.fetchGreen.mockImplementation(async (_survey, onAreas, o) => {
        onAreas([park])
        o?.onPiece?.(1, 1)
      })
      return { ...d, request: { ...everything, climate } }
    }

    it('makes open land desert in a dry region, keeping green land, towns included', async () => {
      const { deps: d, progress, request } = dry('tropic')
      const r = await generateScenario(request, d)
      expect(d.data.count.mock.calls[0][1]).toMatchObject({ green: true })
      expect(d.data.fetchGreen).toHaveBeenCalledTimes(1)
      const stages = progress.map((p) => p.stage)
      expect(stages.indexOf('green')).toBeGreaterThan(stages.indexOf('zones'))
      expect(r.attribution).toContain(ARIDITY_ATTRIBUTION)

      const save = read(r.parts)
      const type = chunk(save, 'MAPT', 'riff').data
      const m5 = chunk(save, 'MAP5', 'riff').data
      const zone = (i: number) => type[i] & 0x03
      expect(zone(tileAt(52.35, 5.4))).toBe(0) // the park
      expect(zone(tileAt(51.7, 5.4))).toBe(1) // open land
      expect(zone(tileAt(52.3, 5.8))).toBe(2) // the forest, rainforest
      // The town's houses west of the sand are desert too, on the dry fill.
      let [desertHouses, desertGround, clear] = [0, 0, 0]
      for (let i = 0; i < type.length; i++) {
        const cls = type[i] >> 4
        if (cls === TileClass.house && zone(i) === 1) desertHouses++
        if (cls === TileClass.clear) {
          clear++
          if (((m5[i] >> 2) & 7) === 5) desertGround++
        }
      }
      expect(desertHouses).toBeGreaterThan(0)
      expect(desertGround).toBeGreaterThan(clear / 2)
      expect(r.stats.dryFillTiles).toBeGreaterThan(0)
      expect(r.stats.desertTiles).toBeGreaterThan(r.stats.dryFillTiles)
      // The town's centre is in the desert, so its food and water goals apply.
      const [town] = chunk(save, 'CITY', 'table').records
      expect(zone(town.xy as number)).toBe(1)
    })

    it('downloads the green land in other climates too, but writes no zones', async () => {
      const { deps: d, request } = dry('temperate')
      const r = await generateScenario(request, d)
      expect(d.data.fetchGreen).toHaveBeenCalledTimes(1)
      expect(r.stats).toMatchObject({ desertTiles: 0, rainforestTiles: 0, dryFillTiles: 0 })
      expect(r.attribution).not.toContain(ARIDITY_ATTRIBUTION)
    })

    it('changes nothing for a box away from every dry region', async () => {
      const request = { ...everything, climate: 'tropic' as const }
      const far = deps({ aridity: aridSource(255, [3, 0]) })
      const none = deps()
      const a = await generateScenario(request, far.deps)
      const b = await generateScenario(request, none.deps)
      expect(far.deps.data.count.mock.calls[0][1]).toMatchObject({ green: false })
      expect(far.deps.data.fetchGreen).not.toHaveBeenCalled()
      expect(far.progress.map((p) => p.stage)).not.toContain('green')
      expect(a.stats.dryFillTiles).toBe(0)
      expect(a.attribution).not.toContain(ARIDITY_ATTRIBUTION)
      expect(concatParts(a.parts)).toEqual(concatParts(b.parts))
    })

    it('fails like a download when the grid can’t be loaded', async () => {
      const aridity = createAriditySource({
        read: async () => {
          throw new FetchError('Climate zones: no answer', 'network', 'Climate zones')
        },
      })
      const { deps: d } = deps({ aridity })
      await expect(generateScenario(everything, d)).rejects.toMatchObject({ kind: 'network' })
    })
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
      data.fetchIndustries.mockImplementation(async (_survey, onElements, o) => {
        onElements(sites)
        o?.onPiece?.(1, 1)
      })
      return deps({ data, elevation: tilted })
    }

    it('places the sites’ industries on level land, before the houses and trees', async () => {
      const { deps: d, progress } = withSites()
      const r = await generateScenario(
        { ...everything, features: { ...everything.features, industries: {} } },
        d,
      )
      expect(d.data.count.mock.calls[0][1]).toMatchObject({ forests: true, industries: true })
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
      data.fetchIndustries.mockImplementation(async (_survey, onElements, o) => {
        onElements([farmland])
        o?.onPiece?.(1, 1)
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
    expect(d.data.fetchStreets.mock.calls[0][2]).toEqual(['motorway', 'trunk', 'primary'])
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
      data: dataSource({ forests: 100_000 }), // 200 MB
      chooseLarge: vi.fn<ScenarioDeps['chooseLarge']>(async () => 'places'),
    })
    const r = await generateScenario(everything, d)
    expect(d.chooseLarge).toHaveBeenCalledTimes(1)
    const [estimate] = d.chooseLarge.mock.calls[0]
    expect(estimate.forestsMegabytes).toBeCloseTo(200)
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

describe('generateScenario with the download cache', () => {
  /** About 5.5 km square around 52° N 5.5° E, away from the cell edges. */
  const small: GenerateRequest = {
    ...everything,
    bounds: { west: 5.4605, east: 5.5405, south: 51.9805, north: 52.0295 },
    features: { ...everything.features, industries: {} },
  }
  const ring = (lat: number, lon: number, d: number) => [
    { lat, lon },
    { lat, lon: lon + d },
    { lat: lat + d, lon: lon + d },
    { lat: lat + d, lon },
    { lat, lon },
  ]
  let next = 1000
  const road = (
    id: number,
    highway: string,
    lat0: number,
    lon0: number,
    lat1: number,
    lon1: number,
  ) => {
    const geometry = line(lon0, lat0, lon1, lat1, 20)
    return { type: 'way', id, tags: { highway }, nodes: geometry.map(() => next++), geometry }
  }
  const buildings: FakeBuilding[] = []
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 40; j++) {
      buildings.push({ lat: 51.99 + i * 0.0005, lon: 5.49 + j * 0.0005, building: 'house' })
    }
  }
  const world: FakeWorld = {
    places: [utrecht],
    buildings,
    landUse: [
      { type: 'way', id: 50, tags: { landuse: 'residential' }, geometry: ring(51.99, 5.49, 0.02) },
    ],
    roads: [
      road(1, 'primary', 52.005, 5.461, 52.005, 5.54),
      road(2, 'secondary', 51.981, 5.5, 52.029, 5.5),
      road(3, 'tertiary', 51.995, 5.49, 51.995, 5.51),
      road(4, 'residential', 52.0, 5.495, 52.0, 5.505),
    ],
    water: [
      { ...road(10, 'x', 51.981, 5.47, 52.029, 5.47), tags: { waterway: 'river' } },
      { type: 'way', id: 11, tags: { natural: 'water' }, geometry: ring(52.015, 5.52, 0.008) },
    ],
    forests: [
      { type: 'way', id: 20, tags: { landuse: 'forest' }, geometry: ring(51.982, 5.52, 0.01) },
    ],
    zones: [
      { type: 'way', id: 30, tags: { natural: 'sand' }, geometry: ring(52.02, 5.462, 0.006) },
    ],
    industries: [
      { type: 'way', id: 40, tags: { man_made: 'works' }, geometry: ring(51.983, 5.462, 0.004) },
    ],
  }
  const run = async (req: GenerateRequest, cache: DownloadCache) => {
    const server = fakeOverpass(world)
    const o = { deps: server.deps, cache }
    const { deps: d } = deps({
      towns: createTownSource(o),
      data: createScenarioSource(o),
    })
    const result = await generateScenario(req, d)
    return { file: concatParts(result.parts), result, queries: server.queries }
  }

  it('writes the same file from an empty and a filled cache, and downloads nothing again', async () => {
    const empty = await run(small, createMemoryStore())
    expect(empty.result.towns).toHaveLength(1)
    expect(empty.result.stats.roadTiles).toBeGreaterThan(0)
    expect(empty.queries.length).toBeGreaterThan(0)

    const cache = createMemoryStore()
    // Coarser cells from a larger box around it.
    await run({ ...small, bounds: { west: 5.3, east: 5.7, south: 51.88, north: 52.125 } }, cache)
    const filled = await run(small, cache)
    expect(filled.file).toEqual(empty.file)
    expect(filled.queries.length).toBeLessThan(empty.queries.length)

    const again = await run(small, cache)
    expect(again.queries).toEqual([])
    expect(again.file).toEqual(empty.file)
  })

  it('writes the same file whatever order the cells and their elements arrive in', async () => {
    /** Hands each download over only at its end, its batches and their elements reordered. */
    const reorder = <T>(batches: T[][], how: 'reverse' | 'shuffle'): T[][] => {
      const flip = <U>(xs: U[]) => {
        if (how === 'reverse') return [...xs].reverse()
        // A fixed shuffle: odd places first, then even.
        return [...xs.filter((_, k) => k % 2), ...xs.filter((_, k) => k % 2 === 0)]
      }
      return flip(batches).map(flip)
    }
    const reordered = (source: ScenarioSource, how: 'reverse' | 'shuffle'): ScenarioSource => {
      const buffered =
        <A extends unknown[], T>(
          fetch: (...args: [...A, (xs: T[]) => void, PieceProgress?]) => Promise<void>,
        ) =>
        async (...args: [...A, (xs: T[]) => void, PieceProgress?]) => {
          const n = args.length - 2
          const on = args[n] as (xs: T[]) => void
          const got: T[][] = []
          const copy = [...args] as typeof args
          copy[n] = (xs: T[]) => got.push(xs)
          await fetch(...copy)
          for (const xs of reorder(got, how)) on(xs)
        }
      return {
        ...source,
        count: source.count,
        fetchRoads: buffered(source.fetchRoads),
        fetchForests: buffered(source.fetchForests),
        fetchZones: buffered(source.fetchZones),
        fetchIndustries: buffered(source.fetchIndustries),
        fetchStreets: buffered(source.fetchStreets),
        async fetchWater(survey, sink, o) {
          const lines: OverpassWaterWay[][] = []
          const areas: OverpassAreaElement[][] = []
          await source.fetchWater(
            survey,
            { lines: (x) => lines.push(x), areas: (x) => areas.push(x) },
            o,
          )
          for (const xs of reorder(lines, how)) sink.lines(xs)
          for (const xs of reorder(areas, how)) sink.areas(xs)
        },
      }
    }
    const runOrdered = async (how?: 'reverse' | 'shuffle') => {
      const server = fakeOverpass(world)
      const o = { deps: server.deps, cache: null }
      const data = createScenarioSource(o)
      const { deps: d } = deps({
        towns: createTownSource(o),
        data: how ? reordered(data, how) : data,
      })
      return concatParts((await generateScenario(small, d)).parts)
    }
    const inOrder = await runOrdered()
    expect(await runOrdered('reverse')).toEqual(inOrder)
    expect(await runOrdered('shuffle')).toEqual(inOrder)
  })

  it('asks for nothing when only the climate, start year, rotation or snow change', async () => {
    const cache = createMemoryStore()
    await run(small, cache)
    for (const changed of [
      { climate: 'arctic' as const, snowCoverage: 70 },
      { climate: 'tropic' as const },
      { climate: 'toyland' as const },
      { startYear: 1990 },
      { orientation: 1 as const },
    ]) {
      const { queries } = await run({ ...small, ...changed }, cache)
      expect(queries).toEqual([])
    }
  })

  it('asks only for the extra street layer on a finer map', async () => {
    const cache = createMemoryStore()
    await run(small, cache)
    const finer = await run({ ...small, map: { width: 256, height: 256 } }, cache)
    expect(finer.queries).toHaveLength(1)
    expect(finer.queries[0]).toContain('"^(unclassified|residential|living_street)(_link)?$"')
  })

  it('asks only for a feature’s cells when it is turned on', async () => {
    const cache = createMemoryStore()
    await run({ ...small, features: { ...small.features, industries: undefined } }, cache)
    const { queries } = await run(small, cache)
    expect(queries.length).toBeGreaterThan(0)
    for (const q of queries) expect(q).toContain('"petroleum_well"')
  })
})
