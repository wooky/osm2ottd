/// <reference types="node" />
/**
 * Sample scenarios (docs/scenario/plan.md, from Phase 4). Not part of the app or of `npm test`:
 * run with `npm run scenarios` (optionally `SAMPLES=nl,alps`, `SIZES=256,1024` and
 * `CLIMATES=temperate,arctic`, all four by default).
 *
 * For each sample region and map size it runs the heightmap pipeline from Node, as the scenario
 * does (counter clockwise, as OpenTTD imports it), builds what the scenario has built so far and
 * writes `.samples/scenarios/<region>/<size>.scn` with a report. So far that is the terrain
 * (heights, sea and shore), lakes and rivers, towns with their streets and houses, main roads,
 * forests, industries (docs/industries/plan.md, Phase 8) and the void edges, once for each climate
 * (`<size>-<climate>.scn`, nothing added for temperate), with each climate's snow, desert,
 * rainforest, houses, trees and industries. Downloads are cached in `.samples/cache/`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { GenerateRequest } from '../generate/request'
import { generateHeightmap } from '../heightmap/pipeline'
import { createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { unpairedBridgeHeads } from '../scenario/bridges'
import { heightLimit, scenarioChunks } from '../scenario/chunks'
import { ScenarioMap, TileClass } from '../scenario/map'
import { readSavegame } from '../scenario/savegame/reader'
import { concatParts, writeSavegame } from '../scenario/savegame/writer'
import { createScenarioSource, GREEN, INDUSTRIES } from '../scenario/sources/overpass'
import { seaAndShore, terrainMap } from '../scenario/terrain'
import { setVoidEdges } from '../scenario/tiles'
import { RoadCollector } from '../scenario/roadInput'
import { buildRoadNetwork } from '../scenario/crossings'
import { roadCrossings, planRoads } from '../scenario/roads'
import { buildWater, waterSlope } from '../scenario/water'
import {
  buildHouses,
  placeTownCentres,
  streetBoxes,
  streetClasses,
  tileMetres,
  townArea,
  townInputs,
} from '../scenario/towns'
import { ForestCollector, plantForests } from '../scenario/forests'
import { findTowns } from '../towns/pipeline'
import { createTownSource } from '../towns/sources/overpass'
import { isLake, isRiverArea, isRiverLine, WaterCollector } from '../scenario/waterInput'
import { mapGrid, tileCenter } from '../heightmap/tiles'
import type { OverpassAreaElement } from '../geo/raster'
import { DEFAULT_SNOW_LINE_HEIGHT } from '../scenario/climate'
import { writeDesert, writeSnow } from '../scenario/ground'
import { houseSetAt } from '../scenario/houses'
import { snowLine } from '../scenario/snowLine'
import {
  fillDry,
  greenArea,
  TropicZone,
  tropicZone,
  writeZones,
  ZoneBit,
  ZoneCollector,
} from '../scenario/zones'
import { dryShare, dryTiles, touchesDry } from '../scenario/aridity'
import { BYTES_PER_GREEN_AREA } from '../scenario/size'
import { isForest } from '../scenario/forests'
import { CLIMATE_LABELS, CLIMATES, isClimate, type Climate } from '../state/climate'
import { zlibSync } from 'fflate'
import { unproject } from '../geo/mercator'
import type { MapSize } from '../state/mapSize'
import {
  cachedCellBytes,
  cachedDeps,
  decodePng,
  diskAridity,
  REGIONS,
  regionBounds,
  ROOT,
  SIZES,
} from './sampleData'
import { placeFarms, plantFields } from '../scenario/farms'
import { noDrops, placeSites, type Industry } from '../scenario/industries'
import {
  climateSiteKinds,
  IndustryCollector,
  SITE_INDUSTRIES,
  type SiteKind,
} from '../scenario/industryInput'
import { INDUSTRY_TYPES } from '../scenario/industryTypes'
import { BYTES_PER_INDUSTRY_ELEMENT } from '../scenario/size'
import { placeTownIndustries } from '../scenario/townIndustries'
import { droppedLine, industriesLine } from '../generate/industrySummary'

const OUT = `${ROOT}scenarios/`

/**
 * Runs a download, trying again a minute later when it fails (Overpass is often at capacity).
 * What already downloaded is cached, so a retry resumes where it stopped.
 */
async function retry<T>(what: string, run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (e) {
      if (attempt === 5) throw e
      console.log(`${what} failed (${e instanceof Error ? e.message : e}); retrying in 60 s`)
      await new Promise((resolve) => setTimeout(resolve, 60_000))
    }
  }
}
/** What an industry is, for the preview's colours. */
const enum IndustryKind {
  site = 1,
  farm = 2,
  town = 3,
}

/**
 * A picture of the map, north up as on the world map (pixel (c, r) is tile (W − 1 − c, r)): water
 * blue, roads red, houses black, forest green (darker in the rainforest), snow white, desert
 * yellow (lighter where it is a dry region's open land rather than mapped desert), site industries magenta, farms orange with their fields light orange, town industries
 * cyan, other land grey by height.
 */
function preview(
  map: ScenarioMap,
  industryKinds: readonly IndustryKind[] = [],
  zoneMask?: Uint8Array,
): Uint8Array {
  const top = Math.max(1, map.maxHeight())
  const rgb = new Uint8Array(map.size * 3)
  for (let r = 0; r < map.sizeY; r++) {
    for (let c = 0; c < map.sizeX; c++) {
      const i = map.index(map.sizeX - 1 - c, r)
      const cls = map.tileClass(i)
      const grey = 90 + Math.round((map.height[i] / top) * 110)
      const treeGround = (map.m2[i] >> 6) & 7
      const industry = cls === TileClass.industry ? industryKinds[map.m2[i]] : 0
      const field = cls === TileClass.clear && ((map.m5[i] >> 2) & 7) === 3
      const colour = industry
        ? industry === IndustryKind.site
          ? [200, 40, 200]
          : industry === IndustryKind.farm
            ? [230, 130, 20]
            : [30, 200, 220]
        : field
          ? [240, 200, 140]
          : cls === TileClass.water
            ? [40, 60, 110]
            : cls === TileClass.road || cls === TileClass.tunnelBridge
              ? [200, 40, 40]
              : cls === TileClass.house
                ? [0, 0, 0]
                : cls === TileClass.trees
                  ? treeGround === 2 || treeGround === 4
                    ? [170, 200, 170]
                    : tropicZone(map, i) === TropicZone.rainforest
                      ? [20, 70, 30]
                      : [50, 110, 50]
                  : cls === TileClass.clear && map.m3[i] & 0x10
                    ? [245, 245, 255]
                    : cls === TileClass.clear && ((map.m5[i] >> 2) & 7) === 5
                      ? zoneMask && !(zoneMask[i] & ZoneBit.desert)
                        ? [240, 225, 170] // the dry fill, lighter than mapped desert
                        : [230, 200, 110]
                      : [grey, grey, grey]
      rgb.set(colour, (r * map.sizeX + c) * 3)
    }
  }
  return encodeRgbPng(rgb, map.sizeX, map.sizeY)
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

/** An 8-bit RGB PNG, unfiltered: only for the previews. */
function encodeRgbPng(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    for (let k = 0; k < 4; k++) out[4 + k] = type.charCodeAt(k)
    out.set(data, 8)
    let crc = 0xffffffff
    for (let k = 4; k < 8 + data.length; k++) crc = CRC_TABLE[(crc ^ out[k]) & 0xff] ^ (crc >>> 8)
    view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0)
    return out
  }
  const ihdr = new Uint8Array(13)
  new DataView(ihdr.buffer).setUint32(0, width)
  new DataView(ihdr.buffer).setUint32(4, height)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const raw = new Uint8Array(height * (width * 3 + 1))
  for (let y = 0; y < height; y++) {
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1)
  }
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]
  return concatParts(parts)
}

/** OpenTTD's default snow coverage, which the samples use. */
const SNOW_COVERAGE = 40

/** Where a tropic zone comes from, for the report. */
const ZONE_SOURCES = [
  'sand',
  'rock',
  'broadleaved forest',
  'mixed forest',
  'untyped forest',
  'wetland',
] as const
type ZoneSource = (typeof ZONE_SOURCES)[number]

function zoneSource(tags: Record<string, string> | undefined): ZoneSource | undefined {
  if (!tags) return undefined
  if (isForest(tags)) {
    if (tags.leaf_type === 'broadleaved') return 'broadleaved forest'
    if (tags.leaf_type === 'mixed') return 'mixed forest'
    if (tags.leaf_type === undefined) return 'untyped forest'
    return undefined // needle-leaved and others stay normal
  }
  if (tags.wetland === 'mangrove' || tags.wetland === 'swamp') return 'wetland'
  if (tags.natural === 'bare_rock' || tags.natural === 'scree') return 'rock'
  if (tags.landcover === 'bare_ground') return 'rock'
  if (['desert', 'sand', 'dune'].includes(tags.natural) || tags.landcover === 'sand') return 'sand'
  return undefined
}

function cloneMap(map: ScenarioMap): ScenarioMap {
  const copy = new ScenarioMap(map.sizeX, map.sizeY)
  for (const k of ['type', 'height', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'] as const) {
    copy[k].set(map[k])
  }
  return copy
}

const pct = (n: number, total: number) => `${((100 * n) / Math.max(1, total)).toFixed(1)}%`

it('sample scenarios', { timeout: 3 * 60 * 60 * 1000 }, async () => {
  const ids = process.env.SAMPLES?.split(',')
  const climates: Climate[] = process.env.CLIMATES?.split(',').filter(isClimate) ?? [...CLIMATES]
  const sizes = (process.env.SIZES?.split(',').map(Number) as MapSize[] | undefined) ?? SIZES
  const report: string[] = ['# Sample scenarios', '']
  for (const region of REGIONS.filter((r) => !ids || ids.includes(r.id))) {
    const out = `${OUT}${region.id}/`
    mkdirSync(out, { recursive: true })
    report.push(`## ${region.name}`, '')
    for (const size of sizes) {
      const request: GenerateRequest = {
        version: 1,
        bounds: regionBounds(region),
        projection: 'EPSG:3857',
        map: { width: size, height: size },
        features: { towns: { includeVillages: false, englishNames: false } },
        accurateCoastlines: false,
        startYear: 1950,
        orientation: 0,
        climate: 'temperate',
        snowCoverage: 40,
      }
      const hm = await generateHeightmap(request, {
        elevation: createTerrariumSource({
          deps: cachedDeps,
          cache: null, // tiles stay in the URL cache
          decodePng: async (blob) => decodePng(new Uint8Array(await blob.arrayBuffer())).rgba,
        }),
        coastline: createOverpassSource({ deps: cachedDeps }),
        confirmLarge: async () => true,
        appVersion: 'samples',
      })
      const grey = decodePng(hm.png).rgba.filter((_, i) => i % 4 === 0)

      const map = terrainMap(grey, hm.width, hm.height, hm.highestPeak)
      seaAndShore(map)

      const grid = mapGrid(request)
      const aridity = await diskAridity().load()
      const dry = touchesDry(aridity, request.bounds)
      // One survey for every download; the cells come from the disk cache after the first run.
      const source = createScenarioSource({ deps: cachedDeps })
      const survey = await retry('survey', () =>
        source.count(grid, {
          roads: { includeSecondary: false },
          water: true,
          forests: true,
          zones: true,
          green: dry,
          industries: true,
        }),
      )
      const collector = new WaterCollector(grid)
      const tw = performance.now()
      const waterAreas = new Set<string>()
      const riverWays = new Set<number>()
      await retry('water', () =>
        source.fetchWater(survey, {
          areas: (e) => {
            for (const a of e) {
              if (isLake(a.tags) || isRiverArea(a.tags)) waterAreas.add(`${a.type}/${a.id}`)
            }
            collector.addAreas(e)
          },
          lines: (w) => {
            for (const l of w) if (l.type === 'way' && isRiverLine(l.tags)) riverWays.add(l.id)
            collector.addLines(w)
          },
        }),
      )
      const counts = { areas: waterAreas.size, lines: riverWays.size }
      const before = map.height.slice()
      const water = buildWater(map, collector.input())
      let lowered = 0
      let deepest = 0
      let deepestAt = 0
      for (let i = 0; i < map.size; i++) {
        const d = before[i] - map.height[i]
        if (d > 0) lowered++
        if (d > deepest) [deepest, deepestAt] = [d, i]
      }
      // The deepest corner's place, for looking it up: tile (x, y) is grid cell (W − 1 − x, y).
      const deepPlace = unproject(
        tileCenter(
          grid,
          map.sizeX - 1 - (deepestAt % map.sizeX),
          Math.floor(deepestAt / map.sizeX),
        ),
      )
      const waterTime = performance.now() - tw

      const tt = performance.now()
      const found = await retry('towns', () =>
        findTowns(request, {
          source: createTownSource({ deps: cachedDeps }),
          chooseLarge: async () => 'buildings',
        }),
      )
      const area = townArea(map, grid, found)
      const townTime = performance.now() - tt

      const tr = performance.now()
      const roads = new RoadCollector(grid)
      await retry('roads', () => source.fetchRoads(survey, (w) => roads.addWays(w)))
      const mainWays = roads.size
      const metres = tileMetres(grid)
      const classes = streetClasses(metres)
      const boxes = streetBoxes(map, grid, area)
      await retry('streets', () =>
        source.fetchStreets(grid, boxes, classes, (w) =>
          roads.addWays(w, (t) => area.streets[t] > 0),
        ),
      )
      const plan = planRoads(map, roads.lines())
      const crossings = roadCrossings(plan.lines).length
      const net = buildRoadNetwork(map, plan.lines, {
        towns: area.centres.map((xy) => ({ xy })),
        townTiles: area.streets,
        startYear: 1950,
      })
      const placed = net.stats
      const roadTime = performance.now() - tr

      const centres = placeTownCentres(map, area)
      // Nothing after the roads and town centres changes a height, so every climate starts from
      // this map.
      const base = cloneMap(map)

      const tf = performance.now()
      const forests = new ForestCollector(grid)
      const zones = new ZoneCollector(grid)
      const zoneSources = new Map(ZONE_SOURCES.map((k) => [k, new ZoneCollector(grid)]))
      const addZones = (a: readonly OverpassAreaElement[]) => {
        zones.addAreas(a)
        for (const e of a) {
          const source = zoneSource(e.tags)
          if (source) zoneSources.get(source)!.addAreas([e])
        }
      }
      await retry('forests', () =>
        source.fetchForests(survey, (a) => {
          forests.addAreas(a)
          if (climates.includes('tropic')) addZones(a)
        }),
      )
      if (climates.includes('tropic')) {
        await retry('zones', () => source.fetchZones(survey, addZones))
      }
      // Green land where the box touches a dry region, with what each area costs to download.
      const green = {
        areas: new Set<string>(),
        byTag: new Map<string, number>(),
        tiles: new Map<string, ZoneCollector>(),
        line: '',
      }
      if (dry) {
        await retry('green', () =>
          source.fetchGreen(survey, (a) => {
            zones.addAreas(a)
            for (const e of a) {
              const key = `${e.type}/${e.id}`
              if (green.areas.has(key) || !greenArea(e.tags)) continue
              green.areas.add(key)
              const t = e.tags ?? {}
              const tag = t.landuse
                ? `landuse=${t.landuse}`
                : t.leisure
                  ? `leisure=${t.leisure}`
                  : `natural=${t.natural}`
              green.byTag.set(tag, (green.byTag.get(tag) ?? 0) + 1)
              if (!green.tiles.has(tag)) green.tiles.set(tag, new ZoneCollector(grid))
              green.tiles.get(tag)!.addAreas([e])
            }
          }),
        )
        const cells = survey.parts.green?.[0].result.cells ?? []
        const served = await cachedCellBytes(GREEN.kind, cells)
        const n = green.areas.size
        green.line =
          `${n} areas, ${(served / 1e6).toFixed(1)} MB served in ${cells.length} cells, ` +
          `${((n * BYTES_PER_GREEN_AREA) / 1e6).toFixed(1)} MB guessed ` +
          `(${n ? Math.round(served / n) : 0} bytes each); ` +
          [...green.byTag]
            .sort(([, a], [, b]) => b - a)
            .slice(0, 10)
            .map(([k, v]) => `${k} ${v}`)
            .join(', ') +
          '; tiles under each: ' +
          [...green.tiles]
            .map(([k, c]) => [k, c.mask.reduce((a, b) => a + (b ? 1 : 0), 0)] as const)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 10)
            .map(([k, v]) => `${k} ${v}`)
            .join(', ')
      }
      const dryMask = dry ? dryTiles(aridity, grid) : null
      const forestTime = performance.now() - tf

      // Industrial sites per climate (toyland has none), with the forests where the climate has
      // forest industries; their count and the size check's guess against the bytes served.
      // Collected inside the climate loop, one climate at a time, to keep memory down.
      let industryTime = 0
      const collectIndustries = async (climate: Climate) => {
        if (!climateSiteKinds(climate).length) return { collector: undefined, download: '' }
        const ti = performance.now()
        const collector = new IndustryCollector(grid)
        // Every climate's sites come in one download; the collector keeps them all, and
        // `placeSites` drops the kinds this climate lacks.
        const elements = new Set<string>()
        await retry('industries', () =>
          source.fetchIndustries(survey, (e) => {
            for (const x of e) elements.add(`${x.type}/${x.id}`)
            collector.addElements(e)
          }),
        )
        if (SITE_INDUSTRIES.forest[climate]) {
          await retry('forests', () => source.fetchForests(survey, (a) => collector.addElements(a)))
        }
        const cells = survey.parts.industries?.[0].result.cells ?? []
        const served = await cachedCellBytes(INDUSTRIES.kind, cells)
        const n = elements.size
        industryTime += performance.now() - ti
        return {
          collector,
          download:
            `${n} elements of every climate, ${(served / 1e6).toFixed(1)} MB served in ` +
            `${cells.length} cells, ${((n * BYTES_PER_INDUSTRY_ELEMENT) / 1e6).toFixed(1)} MB ` +
            `guessed (${n ? Math.round(served / n) : 0} bytes each)`,
        }
      }

      let townTiles = 0
      let townRoads = 0
      for (let i = 0; i < map.size; i++) {
        if (area.town[i]) townTiles++
        if (area.town[i] && map.tileClass(i) === TileClass.road) townRoads++
      }
      let sea = 0
      let shore = 0
      for (let i = 0; i < map.size; i++) {
        if (map.tileClass(i) !== TileClass.water || map.m1[i] >> 5 !== 0) continue // sea class only
        if (map.m5[i] === 0x10) shore++
        else sea++
      }
      const inner = (map.sizeX - 2) * (map.sizeY - 2)
      report.push(
        `- ${size}: highest peak ${hm.highestPeak}, highest height ${map.maxHeight()}, ` +
          `height limit ${heightLimit(map.maxHeight())}; sea ${pct(sea, inner)}, shore ${shore} tiles`,
        `  - water: ${counts.areas} areas (all downloaded, those a tile across drawn), ${counts.lines} river ways; ` +
          `${water.lakes} lakes (${water.lakeTiles} tiles, ${water.lakesTrimmed} trimmed), ${water.rivers} rivers (${water.riverTiles} tiles), ` +
          `${water.shortRivers} short rivers left out; lowered ${pct(lowered, map.size)} of corners, ` +
          `at most by ${deepest} (${deepPlace.lat.toFixed(4)}, ${deepPlace.lng.toFixed(4)}); ${(waterTime / 1000).toFixed(1)} s`,
        `  - towns: ${found.towns.length} (${found.dropped} places dropped, sized from ${found.sizing}); ` +
          `${townTiles} town tiles (${pct(townRoads, townTiles)} road); centres moved ${centres.moved}, ` +
          `roads added ${centres.roadsAdded}; ${(townTime / 1000).toFixed(1)} s`,
        `  - streets: ${metres.toFixed(0)} m tiles, classes ${classes.join(', ')}; ${boxes.length} town boxes, ` +
          `${roads.size - mainWays} more ways`,
        `  - forests: ${forests.size} areas; ${(forestTime / 1000).toFixed(1)} s with the zones`,
        ...(dry ? [`  - green land (the box touches a dry region): ${green.line}`] : []),
        `  - roads: ${roads.size} ways, ${plan.lines.length} lines; ${placed.roadTiles} road tiles, ` +
          `${crossings} crossings without a junction (${placed.roadBridges} bridged, ${placed.joinedCrossings} joined), ` +
          `${placed.bridges} bridges, ${placed.tunnels} tunnels, ${placed.detours} detours (${placed.detourTiles} net tiles), ${placed.endsCut} ends cut, ` +
          `${placed.unconnected} unconnected, ` +
          `${placed.levelled} levelled, ${placed.unfit} unfit; dual-carriageway halves dropped ${plan.stats.dualHalves} ` +
          `(${plan.stats.reconnected} junctions moved), dead slip roads ${plan.stats.deadLinks}, ` +
          `parallel stretches moved ${plan.stats.parallelMoved} and dropped ${plan.stats.parallelDropped}; ` +
          `${(roadTime / 1000).toFixed(1)} s`,
      )

      let temperatePopulation: number | null = null
      for (const climate of climates) {
        const tc = performance.now()
        const m = cloneMap(base)
        const snow = climate === 'arctic' ? snowLine(m, SNOW_COVERAGE) : null
        const zoneMask = climate === 'tropic' ? zones.mask.slice() : null
        if (zoneMask && dryMask) fillDry(m, zoneMask, dryMask)
        const zoneStats = zoneMask ? writeZones(m, zoneMask) : null
        // Industries as the pipeline builds them: sites, farms, houses, town industries, forests
        // and fields.
        const industries: Industry[] = []
        const kinds: IndustryKind[] = []
        const mark = (kind: IndustryKind) => {
          while (kinds.length < industries.length) kinds.push(kind)
        }
        const level = { levelRefused: 0 }
        const { collector, download } = await collectIndustries(climate)
        const sites = collector?.sites() ?? []
        const dropped = collector
          ? placeSites(m, sites, industries, {
              climate,
              snowLine: snow,
              towns: area.centres,
              stats: level,
            })
          : noDrops()
        mark(IndustryKind.site)
        if (collector) {
          placeFarms(m, collector.masks, industries, {
            climate,
            snowLine: snow,
            towns: area.centres,
            seed: 1,
            stats: level,
          })
        }
        mark(IndustryKind.farm)
        let levelled = 0
        for (let i = 0; i < m.size; i++) if (m.height[i] !== base.height[i]) levelled++
        const houses = buildHouses(m, area, 1950, (maxZ) =>
          houseSetAt(climate, maxZ, snow ?? DEFAULT_SNOW_LINE_HEIGHT),
        )
        const townIndustries = placeTownIndustries(m, industries, houses, {
          climate,
          snowLine: snow,
          towns: area.centres,
        })
        mark(IndustryKind.town)
        const towns = townInputs(found.towns, area, houses)
        const planted = plantForests(m, forests.mask, climate)
        const fieldTiles = collector
          ? plantFields(m, industries, collector.masks.farmland, climate, snow)
          : 0
        setVoidEdges(m)
        const snowy = snow === null ? null : writeSnow(m, snow)
        const desert = climate === 'tropic' ? writeDesert(m) : null
        expect(m.heightsValid()).toBe(true)
        expect(unpairedBridgeHeads(m), 'unpaired bridge heads').toEqual([])
        for (let i = 0; i < m.size; i++) {
          if (m.tileClass(i) === TileClass.water && m.m1[i] >> 5 === 2) {
            expect(waterSlope(m.slope(i % m.sizeX, Math.floor(i / m.sizeX)).slope)).toBe(true)
          }
        }
        const file = concatParts(
          writeSavegame(
            scenarioChunks(m, {
              startYear: 1950,
              climate,
              snowLine: snow ?? undefined,
              towns,
              industries,
              seed: 1,
            }),
          ),
        )
        readSavegame(file)
        const suffix = climate === 'temperate' ? '' : `-${climate}`
        writeFileSync(`${out}${size}${suffix}.scn`, file)
        writeFileSync(
          `${out}${size}${suffix}-preview.png`,
          preview(m, kinds, zoneMask ?? undefined),
        )

        let houseTiles = 0
        for (let i = 0; i < m.size; i++) if (m.tileClass(i) === TileClass.house) houseTiles++
        const sum = (f: (h: (typeof houses)[number]) => number) =>
          houses.reduce((a, h) => a + f(h), 0)
        const population = sum((h) => h.population)
        if (climate === 'temperate') temperatePopulation = population
        const biggest = found.towns
          .map((t, k) => ({ name: t.name, target: t.population, built: houses[k].population }))
          .sort((a, b) => b.built - a.built)
          .slice(0, 5)
          .map((t) => `${t.name} ${t.built} (JSON ${t.target})`)
          .join(', ')
        /** How many towns match, with up to eight names and their populations. */
        const townsWhere = (match: (k: number) => boolean) => {
          const ks = found.towns.map((_, k) => k).filter(match)
          const names = ks.slice(0, 8).map((k) => `${found.towns[k].name} ${houses[k].population}`)
          return ks.length ? `${ks.length} (${names.join(', ')}${ks.length > 8 ? ', …' : ''})` : '0'
        }
        const vsTemperate =
          temperatePopulation && climate !== 'temperate'
            ? ` (${pct(population, temperatePopulation)} of temperate)`
            : ''
        const lines = [
          `  - ${CLIMATE_LABELS[climate]}: ${sum((h) => h.houses)} houses on ${pct(houseTiles, townTiles)} of town tiles, ` +
            `population ${population}${vsTemperate}; ${towns.filter((t) => t.hasChurch).length} churches, ` +
            `${towns.filter((t) => t.hasStadium).length} stadiums; ${planted.treeTiles} tree tiles ` +
            `(${pct(planted.treeTiles, inner)}, ${planted.taken} taken, ${planted.desert} in the desert); ` +
            `largest: ${biggest}; ${(file.length / 1024).toFixed(0)} KB; ${((performance.now() - tc) / 1000).toFixed(1)} s`,
        ]
        if (snow !== null && snowy) {
          let land = 0
          let above = 0
          for (let i = 0; i < m.size; i++) {
            if (m.height[i] === 0) continue
            land++
            if (m.height[i] >= snow) above++
          }
          const cold = townsWhere((k) => m.height[towns[k].xy] >= snow)
          lines.push(
            `    - snow line ${snow} from ${SNOW_COVERAGE}% coverage: ${pct(above, land)} of land at or above it; ` +
              `${snowy.snowyGround} snowy ground tiles, ${snowy.snowyRoads} snowy roads; ` +
              `town centres at or above the snow line: ${cold}`,
          )
        }
        if (zoneStats && desert) {
          const bySource = ZONE_SOURCES.map((k) => {
            const mask = zoneSources.get(k)!.mask
            let n = 0
            for (let i = 0; i < m.size; i++) if (mask[i]) n++
            return `${k} ${n}`
          }).join(', ')
          const dry = townsWhere((k) => tropicZone(m, towns[k].xy) === TropicZone.desert)
          if (dryMask && zoneMask) {
            let [dryTilesN, greenKept] = [0, 0]
            for (let y = 1; y < m.maxY; y++) {
              for (let x = 1; x < m.maxX; x++) {
                const i = m.index(x, y)
                if (!dryMask[i]) continue
                dryTilesN++
                if (zoneMask[i] & ZoneBit.green && tropicZone(m, i) === TropicZone.normal)
                  greenKept++
              }
            }
            const centre = unproject(tileCenter(grid, grid.width / 2, grid.height / 2))
            lines.push(
              `    - dry region: share ${dryShare(aridity, centre.lat, centre.lng).toFixed(2)} at the centre, ` +
                `${pct(dryTilesN, inner)} of tiles dry; desert from OSM areas ` +
                `${zoneStats.desertTiles - zoneStats.dryFillTiles} tiles, from the dry fill ${zoneStats.dryFillTiles} ` +
                `(${pct(zoneStats.dryFillTiles, inner)}); green tiles kept normal ${greenKept} (${pct(greenKept, inner)})`,
            )
          }
          lines.push(
            `    - desert ${zoneStats.desertTiles} tiles (${pct(zoneStats.desertTiles, inner)}; ` +
              `${desert.desertGround} desert ground, ${desert.desertRoads} desert roads), ` +
              `rainforest ${zoneStats.rainforestTiles} tiles (${pct(zoneStats.rainforestTiles, inner)}); ` +
              `tiles under each source: ${bySource}; ` +
              `town centres in the desert: ${dry}`,
          )
        }
        {
          const byKind = new Map<SiteKind, number>()
          for (const site of sites) byKind.set(site.kind, (byKind.get(site.kind) ?? 0) + 1)
          const counts: Record<string, number> = {}
          for (const ind of industries) {
            const { name } = INDUSTRY_TYPES[ind.type]
            counts[name] = (counts[name] ?? 0) + 1
          }
          const masks = collector?.masks
          const maskTiles = (k: 'farmland' | 'orchard' | 'rubber') =>
            masks ? masks[k].reduce((a, b) => a + b, 0) : 0
          const farms = kinds.filter((k) => k === IndustryKind.farm).length
          lines.push(
            `    - industries: ${industriesLine(counts)} (${Object.entries(counts)
              .sort(([, a], [, b]) => b - a)
              .map(([k, v]) => `${k} ${v}`)
              .join(', ')})`,
            `    - sites: ${sites.length} (${[...byKind]
              .sort(([, a], [, b]) => b - a)
              .map(([k, v]) => `${k} ${v}`)
              .join(', ')}); ${droppedLine(dropped) ?? 'none left out'}` +
              `${dropped.noTown ? `, ${dropped.noTown} with no town` : ''}`,
            `    - farms ${farms} on ${maskTiles('farmland')} farmland tiles ` +
              `(${pct(maskTiles('farmland'), inner)}; orchard ${maskTiles('orchard')}, rubber ${maskTiles('rubber')}), ` +
              `${fieldTiles} field tiles; ${townIndustries} town industries for ${found.towns.length} towns; ` +
              `${levelled} corners levelled, ${level.levelRefused} positions refused by levelling`,
          )
          if (download) lines.push(`    - industries download: ${download}`)
        }
        lines.push(
          `    - industries download and sites: ${(industryTime / 1000).toFixed(1)} s so far`,
        )
        report.push(...lines)
        console.log(`${region.id} ${size} ${climate} done`)
      }
      console.log(`${region.id} ${size} done`)
    }
    report.push('')
  }
  writeFileSync(`${OUT}report.md`, report.join('\n'))
})
