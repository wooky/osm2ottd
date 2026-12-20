/// <reference types="node" />
/**
 * Sample scenarios (docs/scenario/plan.md, from Phase 4). Not part of the app or of `npm test`:
 * run with `npm run scenarios` (optionally `SAMPLES=nl,alps` and `SIZES=256,1024`).
 *
 * For each sample region and map size it runs the heightmap pipeline from Node, as the scenario
 * does (counter clockwise, so as for OpenTTD 16), builds what the scenario has built so far and
 * writes `.samples/scenarios/<region>/<size>.scn` with a report. So far that is the terrain
 * (heights, sea and shore), lakes and rivers, main roads, and the void edges. Downloads are cached in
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
          : cls === TileClass.road
            ? 255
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
        features: {},
        accurateCoastlines: false,
        openttd: 16, // counter clockwise, as the scenario is built
        startYear: 1950,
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

      const tr = performance.now()
      const roads = new RoadCollector(grid)
      await retry('roads', () =>
        createScenarioSource({ deps: cachedDeps }).fetchRoads(scenarioPieces(grid), false, (w) =>
          roads.addWays(w),
        ),
      )
      const plan = planRoads(map, roads.lines())
      const crossings = roadCrossings(plan.lines).length
      const net = buildRoadNetwork(map, plan.lines, { towns: [], startYear: 1950 })
      const placed = net.stats
      const roadTime = performance.now() - tr
      setVoidEdges(map)
      expect(map.heightsValid()).toBe(true)
      for (let i = 0; i < map.size; i++) {
        if (map.tileClass(i) === TileClass.water && map.m1[i] >> 5 === 2) {
          expect(waterSlope(map.slope(i % map.sizeX, Math.floor(i / map.sizeX)).slope)).toBe(true)
        }
      }

      const file = concatParts(
        writeSavegame(scenarioChunks(map, { startYear: 1950, towns: [], seed: 1 })),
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
          `${water.lakes} lakes (${water.lakeTiles} tiles), ${water.rivers} rivers (${water.riverTiles} tiles), ` +
          `${water.shortRivers} short rivers left out; lowered ${pct(lowered, map.size)} of corners, ` +
          `at most by ${deepest} (${deepPlace.lat.toFixed(4)}, ${deepPlace.lng.toFixed(4)}); ${(waterTime / 1000).toFixed(1)} s`,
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
