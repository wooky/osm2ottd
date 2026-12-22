/// <reference types="node" />
/**
 * Sample regions for tuning (docs/towns/plan.md, Phase 9). Not part of the app or of `npm test`:
 * run with `npm run samples` (optionally `SAMPLES=nl,alps` and `SIZES=256,1024`).
 *
 * For each region and map size it runs the real heightmap and town pipelines from Node and
 * writes the heightmap, the town file, and a report to
 * `.samples/out/<region>/`. Every download is cached in `.samples/cache/`, so reruns after
 * changing a constant in `src/towns/tuning.ts` cost the data servers nothing.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { it } from 'vitest'
import type { GenerateRequest } from '../generate/request'
import { generateHeightmap } from '../heightmap/pipeline'
import { createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { mapGrid, type MapGrid } from '../heightmap/tiles'
import type { MapSize } from '../state/mapSize'
import { TileCounts } from '../towns/buildings'
import { findTowns, generateTowns, type TownProgress, type TownsResult } from '../towns/pipeline'
import { chooseTowns, clusterReach, clusters, placeCluster } from '../towns/choose'
import { parsePlaces } from '../towns/places'
import { cellBounds } from '../cache/cells'
import { createTownSource } from '../towns/sources/overpass'
import { CENTRE, classifyTiles, FLATS, HOUSES } from '../towns/tiles'
import { generateScenario } from '../scenario/pipeline'
import { readSavegame } from '../scenario/savegame/reader'
import { concatParts } from '../scenario/savegame/writer'
import { createScenarioSource } from '../scenario/sources/overpass'
import {
  cachedDeps,
  decodePng,
  diskAridity,
  REGIONS,
  regionBounds,
  ROOT,
  SIZES,
  type Region,
} from './sampleData'

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** Times each stage of a town run from its progress reports. */
function stageTimer() {
  const times = new Map<string, number>()
  let stage = ''
  let since = performance.now()
  return {
    onProgress: (p: TownProgress) => {
      if (p.stage === stage) return
      const now = performance.now()
      if (stage) times.set(stage, (times.get(stage) ?? 0) + now - since)
      stage = p.stage
      since = now
    },
    finish: () => {
      if (stage) times.set(stage, (times.get(stage) ?? 0) + performance.now() - since)
      return [...times].map(([s, ms]) => `${s} ${seconds(ms)}`).join(', ')
    },
  }
}

/** Building and tile statistics for the box, from the (cached) building downloads. */
async function buildingStats(grid: MapGrid) {
  const source = createTownSource({ deps: cachedDeps })
  const estimate = await source.count(grid)
  const counts = new TileCounts(grid)
  await source.fetchBuildings(estimate, (csv, cell) => counts.addCsv(csv, cellBounds(cell)))
  const sum = (a: Uint16Array) => a.reduce((s, v) => s + v, 0)
  const [town, other, untyped, tall, mid] = [
    counts.town,
    counts.other,
    counts.untyped,
    counts.tall,
    counts.mid,
  ].map(sum)
  const tiles = classifyTiles(counts)
  const byDensity = [0, 0, 0, 0]
  for (const d of tiles) byDensity[d]++
  return { estimate, buildings: town + other + untyped, town, other, untyped, tall, mid, byDensity }
}

/** How many towns aim at a sea tile, and how many have no land within OpenTTD's 16-tile search. */
function waterCheck(result: TownsResult, grey: Uint8Array, size: number) {
  let onWater = 0
  let noLand = 0
  for (const t of result.towns) {
    if (grey[t.row * size + t.col] !== 0) continue
    onWater++
    let land = false
    for (let dy = -16; dy <= 16 && !land; dy++)
      for (let dx = -16; dx <= 16 && !land; dx++) {
        const [c, r] = [t.col + dx, t.row + dy]
        if (c >= 12 && r >= 12 && c < size - 12 && r < size - 12 && grey[r * size + c] !== 0)
          land = true
      }
    if (!land) noLand++
  }
  return { onWater, noLand }
}

const pct = (n: number, total: number) => `${((100 * n) / Math.max(1, total)).toFixed(1)}%`

/**
 * How the town tiles are shared out (docs/towns/plan.md, Phase 10): the share with a town under
 * the tuned distances and under the old rule (no snapping, orphans within 20 tiles), and the
 * places whose node isn't on a town tile, with whether they snap.
 */
async function ownership(request: GenerateRequest): Promise<string[]> {
  const grid = mapGrid(request)
  const source = createTownSource({ deps: cachedDeps })
  const found = await findTowns(request, { source, chooseLarge: async () => 'buildings' })
  const tiles = found.tiles
  if (!tiles) return []
  const places = parsePlaces(await source.places(grid), grid, {
    includeVillages: false,
    englishNames: false,
  })
  const townTiles = tiles.reduce((a, t) => a + (t ? 1 : 0), 0)
  const owned = (owners?: Int32Array) => owners?.reduce((a, o) => a + (o >= 0 ? 1 : 0), 0) ?? 0
  const old = chooseTowns(places, tiles, grid, { snap: 0, orphan: 20 })
  const reach = clusterReach(grid)
  const { labels, count } = clusters(tiles, grid.width, grid.height)
  const off = places.filter((p) => !tiles[p.row * grid.width + p.col])
  const snapped = off.filter((p) =>
    placeCluster(labels, grid.width, grid.height, p.col, p.row, reach.snap),
  )
  const top = (towns: { name: string; population: number }[]) =>
    towns
      .slice(0, 6)
      .map((t) => `${t.name} ${t.population}`)
      .join(', ')
  return [
    `Town tiles: ${townTiles} in ${count} clusters; with a town ${pct(owned(found.owners), townTiles)} ` +
      `(snap ${reach.snap} tiles, orphans within ${reach.orphan}); under the old rule ${pct(owned(old.owners), townTiles)}. ` +
      `Places off town land: ${off.length} of ${places.length}, ${snapped.length} snapped` +
      `${
        off.length > snapped.length
          ? ` (not: ${off
              .filter((p) => !snapped.includes(p))
              .map((p) => p.name)
              .join(', ')})`
          : ''
      }.`,
    `Largest: ${top(found.towns)}; under the old rule: ${top(old.towns)}.`,
  ]
}

async function runRegion(region: Region, sizes: MapSize[]) {
  const out = `${ROOT}out/${region.id}/`
  mkdirSync(out, { recursive: true })
  const bounds = regionBounds(region)
  const report: string[] = [
    `# ${region.name}`,
    '',
    `Box: ${region.km} km, ${JSON.stringify(bounds)}`,
    '',
  ]

  for (const size of sizes) {
    const base: GenerateRequest = {
      version: 1,
      bounds,
      projection: 'EPSG:3857',
      map: { width: size, height: size },
      features: { towns: { includeVillages: false, englishNames: false } },
      accurateCoastlines: false,
      startYear: 1950,
      orientation: 0,
      climate: 'temperate',
      snowCoverage: 40,
    }
    const grid = mapGrid(base)
    report.push(`## ${size} × ${size} (${Math.round((region.km * 1000) / size)} m per tile)`, '')

    {
      const request = base
      let t = performance.now()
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
      const hmTime = performance.now() - t
      writeFileSync(`${out}${hm.fileName}`, hm.png)
      const grey = decodePng(hm.png).rgba.filter((_, i) => i % 4 === 0)

      t = performance.now()
      const timer = stageTimer()
      const towns = await generateTowns(request, {
        source: createTownSource({ deps: cachedDeps }),
        chooseLarge: async (e) => {
          report.push(
            `Large: ${e.buildings} buildings, ${e.buildingMegabytes.toFixed(0)} MB; downloading anyway.`,
          )
          return 'buildings'
        },
        onProgress: timer.onProgress,
      })
      const townTime = performance.now() - t
      writeFileSync(`${out}${towns.fileName}`, towns.json)
      const again = await generateTowns(request, {
        source: createTownSource({ deps: cachedDeps }),
        chooseLarge: async () => 'buildings',
      })
      const water = waterCheck(towns, grey, size)
      report.push(
        `Highest peak ${hm.highestPeak}; heightmap ${seconds(hmTime)}; towns ${seconds(townTime)} (${timer.finish()}); ` +
          `identical on rerun: ${again.json === towns.json ? 'yes' : 'NO'}; ${towns.towns.length} towns, ${towns.dropped} dropped; ` +
          `aimed at sea: ${water.onWater}, no land within 16 tiles: ${water.noLand}`,
      )
      report.push('', ...(await ownership(request)))
      {
        report.push('', '| Town | Population | City |', '|---|---:|---|')
        for (const town of towns.towns.slice(0, 15))
          report.push(`| ${town.name} | ${town.population} | ${town.city ? 'yes' : ''} |`)
        report.push('')
      }
    }

    // The scenario, with every feature on.
    {
      const request: GenerateRequest = {
        ...base,
        features: {
          ...base.features,
          roads: { includeSecondary: false },
          water: {},
          forests: {},
        },
      }
      const t = performance.now()
      const r = await generateScenario(request, {
        elevation: createTerrariumSource({
          deps: cachedDeps,
          cache: null, // tiles stay in the URL cache
          decodePng: async (blob) => decodePng(new Uint8Array(await blob.arrayBuffer())).rgba,
        }),
        coastline: createOverpassSource({ deps: cachedDeps }),
        towns: createTownSource({ deps: cachedDeps }),
        data: createScenarioSource({ deps: cachedDeps }),
        aridity: diskAridity(),
        confirmCoastline: async () => true,
        chooseLarge: async (e) => {
          report.push(
            `Scenario: ${e.totalMegabytes.toFixed(0)} MB to download; downloading anyway.`,
          )
          return 'buildings'
        },
      })
      const file = concatParts(r.parts)
      readSavegame(file)
      writeFileSync(`${out}${r.fileName}`, file)
      const st = r.stats
      report.push(
        `Scenario: ${(file.length / 1024).toFixed(0)} KB in ${seconds(performance.now() - t)}; ` +
          `${r.towns.length} towns, ${st.houses} houses; ${st.lakes} lakes, ${st.rivers} rivers; ` +
          `${st.roadTiles} road tiles, ${st.bridges} bridges, ${st.tunnels} tunnels, ${st.detours} detours, ` +
          `${st.unconnected} unconnected; ${st.treeTiles} tree tiles. Largest: ` +
          r.towns
            .slice(0, 5)
            .map((x) => `${x.name} ${x.population}`)
            .join(', '),
      )
    }

    const s = await buildingStats(grid)
    const townTiles = s.byDensity[HOUSES] + s.byDensity[FLATS] + s.byDensity[CENTRE]
    report.push(
      '',
      `Buildings: ${s.buildings} (count said ${s.estimate.buildings}); typed town ${pct(s.town, s.buildings)}, ` +
        `not town or industry ${pct(s.other, s.buildings)}, untyped ${pct(s.untyped, s.buildings)}; ` +
        `tall ${pct(s.tall, s.town)} and mid-rise ${pct(s.mid, s.town)} of town buildings.`,
      `Town tiles: ${pct(townTiles, size * size)} of the map; houses ${pct(s.byDensity[HOUSES], townTiles)}, ` +
        `flats ${pct(s.byDensity[FLATS], townTiles)}, centre ${pct(s.byDensity[CENTRE], townTiles)}.`,
      '',
    )
    console.log(`${region.id} ${size} done`)
  }
  writeFileSync(`${out}report.md`, report.join('\n'))
  return report.join('\n')
}

it('samples', { timeout: 6 * 60 * 60 * 1000 }, async () => {
  const ids = process.env.SAMPLES?.split(',')
  const sizes = (process.env.SIZES?.split(',').map(Number) as MapSize[] | undefined) ?? SIZES
  const reports: string[] = []
  for (const region of REGIONS.filter((r) => !ids || ids.includes(r.id))) {
    // Overpass is often at capacity; what downloaded is cached, so a retry resumes where it failed.
    for (let attempt = 1; ; attempt++) {
      try {
        reports.push(await runRegion(region, sizes))
        break
      } catch (e) {
        if (attempt === 3) throw e
        console.log(`${region.id} failed (${e instanceof Error ? e.message : e}); retrying in 60 s`)
        await new Promise((resolve) => setTimeout(resolve, 60_000))
      }
    }
  }
  writeFileSync(`${ROOT}out/report.md`, reports.join('\n\n'))
})
