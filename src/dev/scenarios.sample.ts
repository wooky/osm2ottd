/// <reference types="node" />
/**
 * Sample scenarios (docs/scenario/plan.md, from Phase 4). Not part of the app or of `npm test`:
 * run with `npm run scenarios` (optionally `SAMPLES=nl,alps` and `SIZES=256,1024`).
 *
 * For each sample region and map size it runs the heightmap pipeline from Node, as the scenario
 * does (counter clockwise, as OpenTTD imports it), builds what the scenario has built so far and
 * writes `.samples/scenarios/<region>/<size>.scn` with a report. So far that is the terrain
 * (heights, sea and shore), lakes and rivers, towns with their streets and houses, main roads,
 * forests, and the void edges. Downloads are cached in
 * `.samples/cache/`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { GenerateRequest } from '../generate/request'
import { generateHeightmap } from '../heightmap/pipeline'
import { createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { heightLimit, scenarioChunks } from '../scenario/chunks'
import { ScenarioMap, TileClass } from '../scenario/map'
import { encodeGreyscalePng } from '../heightmap/png'
import { readSavegame } from '../scenario/savegame/reader'
import { concatParts, writeSavegame } from '../scenario/savegame/writer'
import { createScenarioSource, scenarioPieces } from '../scenario/sources/overpass'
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
import { WaterCollector } from '../scenario/waterInput'
import { mapGrid, tileCenter } from '../heightmap/tiles'
import { unproject } from '../geo/mercator'
import type { MapSize } from '../state/mapSize'
import { cachedDeps, decodePng, REGIONS, regionBounds, ROOT, SIZES } from './sampleData'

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
/**
 * A greyscale picture of the map, north up as on the world map (pixel (c, r) is tile
 * (W − 1 − c, r)): water dark, roads white, land shaded by height.
 */
function preview(map: ScenarioMap): Uint8Array {
  const top = Math.max(1, map.maxHeight())
  const pixels = new Uint8Array(map.size)
  for (let r = 0; r < map.sizeY; r++) {
    for (let c = 0; c < map.sizeX; c++) {
      const i = map.index(map.sizeX - 1 - c, r)
      const cls = map.tileClass(i)
      pixels[r * map.sizeX + c] =
        cls === TileClass.water
          ? 30
          : cls === TileClass.road || cls === TileClass.tunnelBridge
            ? 255
            : cls === TileClass.house
              ? 0
              : cls === TileClass.trees
                ? 60
                : 90 + Math.round((map.height[i] / top) * 110)
    }
  }
  return encodeGreyscalePng(pixels, map.sizeX, map.sizeY)
}

const pct = (n: number, total: number) => `${((100 * n) / Math.max(1, total)).toFixed(1)}%`

it('sample scenarios', { timeout: 3 * 60 * 60 * 1000 }, async () => {
  const ids = process.env.SAMPLES?.split(',')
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
      const t = performance.now()
      const hm = await generateHeightmap(request, {
        elevation: createTerrariumSource({
          deps: cachedDeps,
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
      const collector = new WaterCollector(grid)
      const tw = performance.now()
      const counts = await retry('water', () =>
        createScenarioSource({ deps: cachedDeps }).fetchWater(grid, scenarioPieces(grid), {
          areas: (e) => collector.addAreas(e),
          lines: (w) => collector.addLines(w),
        }),
      )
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
      await retry('roads', () =>
        createScenarioSource({ deps: cachedDeps }).fetchRoads(scenarioPieces(grid), false, (w) =>
          roads.addWays(w),
        ),
      )
      const mainWays = roads.size
      const metres = tileMetres(grid)
      const classes = streetClasses(metres)
      const boxes = streetBoxes(map, grid, area)
      await retry('streets', () =>
        createScenarioSource({ deps: cachedDeps }).fetchStreets(boxes, classes, (w) =>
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

      const th = performance.now()
      const centres = placeTownCentres(map, area)
      const houses = buildHouses(map, area, 1950)
      const towns = townInputs(found.towns, area, houses)
      const houseTime = performance.now() - th

      const tf = performance.now()
      const forests = new ForestCollector(grid)
      await retry('forests', () =>
        createScenarioSource({ deps: cachedDeps }).fetchForests(scenarioPieces(grid), (a) =>
          forests.addAreas(a),
        ),
      )
      const planted = plantForests(map, forests.mask)
      const forestTime = performance.now() - tf
      let townTiles = 0
      let houseTiles = 0
      let townRoads = 0
      for (let i = 0; i < map.size; i++) {
        if (area.town[i]) townTiles++
        if (map.tileClass(i) === TileClass.house) houseTiles++
        if (area.town[i] && map.tileClass(i) === TileClass.road) townRoads++
      }
      const sum = (f: (h: (typeof houses)[number]) => number) =>
        houses.reduce((a, h) => a + f(h), 0)
      const biggest = found.towns
        .map((t, k) => ({ name: t.name, target: t.population, built: houses[k].population }))
        .sort((a, b) => b.built - a.built)
        .slice(0, 5)
        .map((t) => `${t.name} ${t.built} (JSON ${t.target})`)
        .join(', ')
      setVoidEdges(map)
      expect(map.heightsValid()).toBe(true)
      for (let i = 0; i < map.size; i++) {
        if (map.tileClass(i) === TileClass.water && map.m1[i] >> 5 === 2) {
          expect(waterSlope(map.slope(i % map.sizeX, Math.floor(i / map.sizeX)).slope)).toBe(true)
        }
      }

      const file = concatParts(
        writeSavegame(
          scenarioChunks(map, { startYear: 1950, climate: 'temperate', towns, seed: 1 }),
        ),
      )
      readSavegame(file)
      const name = `${size}.scn`
      writeFileSync(`${out}${name}`, file)
      writeFileSync(`${out}${size}-preview.png`, preview(map))

      let sea = 0
      let shore = 0
      for (let i = 0; i < map.size; i++) {
        if (map.tileClass(i) !== TileClass.water || map.m1[i] >> 5 !== 0) continue // sea class only
        if (map.m5[i] === 0x10) shore++
        else sea++
      }
      const inner = (map.sizeX - 2) * (map.sizeY - 2)
      report.push(
        `- ${name}: highest peak ${hm.highestPeak}, highest height ${map.maxHeight()}, ` +
          `height limit ${heightLimit(map.maxHeight())}; sea ${pct(sea, inner)}, shore ${shore} tiles; ` +
          `${(file.length / 1024).toFixed(0)} KB; ${((performance.now() - t) / 1000).toFixed(1)} s`,
        `  - water: ${counts.areas} areas, ${counts.largeAreas} downloaded, ${counts.lines} river ways; ` +
          `${water.lakes} lakes (${water.lakeTiles} tiles, ${water.lakesTrimmed} trimmed), ${water.rivers} rivers (${water.riverTiles} tiles), ` +
          `${water.shortRivers} short rivers left out; lowered ${pct(lowered, map.size)} of corners, ` +
          `at most by ${deepest} (${deepPlace.lat.toFixed(4)}, ${deepPlace.lng.toFixed(4)}); ${(waterTime / 1000).toFixed(1)} s`,
        `  - towns: ${found.towns.length} (${found.dropped} places dropped, sized from ${found.sizing}); ` +
          `${townTiles} town tiles (${pct(townRoads, townTiles)} road, ${pct(houseTiles, townTiles)} house), ` +
          `${sum((h) => h.houses)} houses, ` +
          `population ${sum((h) => h.population)}; ${towns.filter((t) => t.hasChurch).length} churches, ` +
          `${towns.filter((t) => t.hasStadium).length} stadiums; centres moved ${centres.moved}, ` +
          `roads added ${centres.roadsAdded}; largest: ${biggest}; ` +
          `${(townTime / 1000).toFixed(1)} s + houses ${(houseTime / 1000).toFixed(1)} s`,
        `  - streets: ${metres.toFixed(0)} m tiles, classes ${classes.join(', ')}; ${boxes.length} town boxes, ` +
          `${roads.size - mainWays} more ways`,
        `  - forests: ${forests.size} areas; ${planted.treeTiles} tree tiles (${pct(planted.treeTiles, inner)}), ` +
          `${planted.taken} forest tiles already taken; ${(forestTime / 1000).toFixed(1)} s`,
        `  - roads: ${roads.size} ways, ${plan.lines.length} lines; ${placed.roadTiles} road tiles, ` +
          `${crossings} crossings without a junction (${placed.roadBridges} bridged, ${placed.joinedCrossings} joined), ` +
          `${placed.bridges} bridges, ${placed.tunnels} tunnels, ${placed.detours} detours (${placed.detourTiles} net tiles), ${placed.endsCut} ends cut, ` +
          `${placed.unconnected} unconnected, ` +
          `${placed.levelled} levelled, ${placed.unfit} unfit; dual-carriageway halves dropped ${plan.stats.dualHalves} ` +
          `(${plan.stats.reconnected} junctions moved), dead slip roads ${plan.stats.deadLinks}, ` +
          `parallel stretches moved ${plan.stats.parallelMoved} and dropped ${plan.stats.parallelDropped}; ` +
          `${(roadTime / 1000).toFixed(1)} s`,
      )
      console.log(`${region.id} ${size} done`)
    }
    report.push('')
  }
  writeFileSync(`${OUT}report.md`, report.join('\n'))
})
