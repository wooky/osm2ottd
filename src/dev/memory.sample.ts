/// <reference types="node" />
/**
 * Memory at the largest map size (docs/scenario/plan.md, Phase 10): the whole scenario pipeline
 * at 4096 × 4096 with made-up data (rolling hills, a grid of main roads, a river, forest bands
 * and a town), measuring the process's memory at every progress step. Run with
 * `npx vitest run --config vitest.samples.config.ts src/dev/memory.sample.ts`; writes
 * `.samples/memory.md`.
 *
 * Node's `rss` is the whole process, so it overstates what a browser tab would hold for the same
 * work by Node's own size (about 50 MB here); `arrayBuffers` is what the typed arrays take.
 */
import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { GenerateRequest } from '../generate/request'
import { UNITS_PER_METRE } from '../heightmap/resample'
import type { CoastlineSource } from '../heightmap/sources/overpass'
import type { ElevationSource } from '../heightmap/sources/terrarium'
import { SOURCE_TILE_SIZE, sourcePixelSize } from '../heightmap/tiles'
import { generateScenario } from '../scenario/pipeline'
import type { ScenarioSource } from '../scenario/sources/overpass'
import type { TownSource } from '../towns/sources/overpass'
import { diskAridity, ROOT } from './sampleData'

const SIZE = 4096
const request: GenerateRequest = {
  version: 1,
  bounds: { west: 10, east: 12, north: 47.6, south: 46.25 },
  projection: 'EPSG:3857',
  map: { width: SIZE, height: SIZE },
  features: { towns: {}, roads: {}, water: {}, forests: {} },
  accurateCoastlines: false,
  startYear: 1950,
  orientation: 0,
  climate: 'temperate',
  snowCoverage: 40,
}

/** Hills up to 1,500 m, in Mercator coordinates. */
const hills = (x: number, y: number) =>
  800 + 400 * Math.sin(x * 9000) * Math.cos(y * 7000) + 300 * Math.sin((x + y) * 31000)

const elevation: ElevationSource = {
  maxZoom: 15,
  attribution: 'Elevation: made up',
  async fetchTiles(tiles, onTile) {
    for (const t of tiles) {
      const p = sourcePixelSize(t.z)
      const e = new Int32Array(SOURCE_TILE_SIZE * SOURCE_TILE_SIZE)
      for (let j = 0; j < SOURCE_TILE_SIZE; j++) {
        for (let i = 0; i < SOURCE_TILE_SIZE; i++) {
          const x = (t.column * SOURCE_TILE_SIZE + i + 0.5) * p
          const y = (t.y * SOURCE_TILE_SIZE + j + 0.5) * p
          e[j * SOURCE_TILE_SIZE + i] = Math.round(hills(x, y) * UNITS_PER_METRE)
        }
      }
      onTile(t, e)
    }
  },
}

const coastline: CoastlineSource = {
  attribution: '',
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

const line = (lon0: number, lat0: number, lon1: number, lat1: number, n = 400) =>
  Array.from({ length: n + 1 }, (_, k) => ({
    lat: lat0 + ((lat1 - lat0) * k) / n,
    lon: lon0 + ((lon1 - lon0) * k) / n,
  }))

const towns: TownSource = {
  attribution: 'Towns: made up',
  places: async () => ({
    elements: [{ type: 'node', id: 1, lat: 47, lon: 11, tags: { place: 'city', name: 'Town' } }],
  }),
  count: async () => ({
    buildingCells: [{ level: 0, i: 46, j: 10 }],
    landUseCells: [],
    buildingCounts: new Map(),
    landUseCounts: new Map(),
    buildings: 200_000,
    landUseAreas: 0,
    buildingMegabytes: 6,
    landUseMegabytes: 0,
    buildingCachedMegabytes: 0,
    landUseCachedMegabytes: 0,
  }),
  // A town of 200,000 buildings in a 0.2° square.
  async fetchBuildings(estimate, onData) {
    const rows: string[] = []
    for (let k = 0; k < 200_000; k++) {
      rows.push(
        `${46.9 + ((k * 7919) % 1000) / 5000}\t${10.9 + ((k * 104729) % 1000) / 5000}\thouse\t\t`,
      )
    }
    onData(rows.join('\n'), estimate.buildingCells[0])
  },
  fetchLandUse: async () => {},
}

const data: ScenarioSource = {
  attribution: 'Map data: made up',
  count: async () => ({
    counts: { roads: 100, water: 1, forests: 100, zones: 0, green: 0, industries: 0 },
    cachedBytes: { roads: 0, water: 0, forests: 0, zones: 0, green: 0, industries: 0 },
    parts: {},
  }),
  async fetchZones() {},
  async fetchGreen() {},
  async fetchIndustries() {},
  async fetchRoads(_survey, onWays) {
    const ways = []
    for (let k = 0; k < 20; k++) {
      const lat = 46.3 + k * 0.065
      const lon = 10.05 + k * 0.095
      ways.push({
        type: 'way',
        id: 1 + k,
        tags: { highway: 'primary' },
        geometry: line(10, lat, 12, lat),
      })
      ways.push({
        type: 'way',
        id: 101 + k,
        tags: { highway: 'primary' },
        geometry: line(lon, 46.25, lon, 47.6),
      })
    }
    onWays(ways)
  },
  async fetchWater(_survey, sink) {
    sink.lines([
      {
        type: 'way',
        id: 500,
        nodes: [1, 2],
        tags: { waterway: 'river' },
        geometry: line(10, 46.33, 12, 47.55),
      },
    ])
  },
  async fetchForests(_survey, onAreas) {
    const areas = []
    for (let k = 0; k < 100; k++) {
      const lat = 46.3 + (k % 10) * 0.13
      const lon = 10.05 + Math.floor(k / 10) * 0.19
      areas.push({
        type: 'way',
        id: 1000 + k,
        tags: { landuse: 'forest' },
        geometry: [
          { lat, lon },
          { lat, lon: lon + 0.12 },
          { lat: lat + 0.08, lon: lon + 0.12 },
          { lat: lat + 0.08, lon },
          { lat, lon },
        ],
      })
    }
    onAreas(areas)
  },
  fetchStreets: async () => {},
}

const mb = (n: number) => `${Math.round(n / 1e6)} MB`

it('a 4096 × 4096 scenario', { timeout: 60 * 60 * 1000 }, async () => {
  const rows: string[] = ['| Stage | rss | heap | array buffers |', '|---|---:|---:|---:|']
  let peak = { rss: 0, heapUsed: 0, arrayBuffers: 0, stage: '' }
  let last = ''
  const t = performance.now()
  const r = await generateScenario(request, {
    elevation,
    coastline,
    towns,
    data,
    aridity: diskAridity(),
    confirmCoastline: async () => true,
    chooseLarge: async () => 'buildings',
    onProgress: (p) => {
      const m = process.memoryUsage()
      if (m.rss > peak.rss) peak = { ...m, stage: p.stage }
      if (p.stage !== last) {
        rows.push(`| ${p.stage} | ${mb(m.rss)} | ${mb(m.heapUsed)} | ${mb(m.arrayBuffers)} |`)
        last = p.stage
      }
    },
  })
  const bytes = r.parts.reduce((n, p) => n + p.length, 0)
  const m = process.memoryUsage()
  rows.push(`| done | ${mb(m.rss)} | ${mb(m.heapUsed)} | ${mb(m.arrayBuffers)} |`)
  writeFileSync(
    `${ROOT}memory.md`,
    [
      `# Memory at ${SIZE} × ${SIZE}`,
      '',
      `${((performance.now() - t) / 1000).toFixed(0)} s; file ${mb(bytes)}; ` +
        `${r.towns.length} towns, ${r.stats.houses} houses, ${r.stats.roadTiles} road tiles, ` +
        `${r.stats.treeTiles} tree tiles. Peak rss ${mb(peak.rss)} (heap ${mb(peak.heapUsed)}, ` +
        `array buffers ${mb(peak.arrayBuffers)}) at ${peak.stage}.`,
      '',
      ...rows,
      '',
    ].join('\n'),
  )
  expect(r.towns).toHaveLength(1)
})
