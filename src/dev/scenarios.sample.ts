/// <reference types="node" />
/**
 * Sample scenarios (docs/scenario/plan.md, from Phase 4). Not part of the app or of `npm test`:
 * run with `npm run scenarios` (optionally `SAMPLES=nl,alps` and `SIZES=256,1024`).
 *
 * For each sample region and map size it runs the heightmap pipeline from Node, as the scenario
 * does (counter clockwise, so as for OpenTTD 16), builds what the scenario has built so far and
 * writes `.samples/scenarios/<region>/<size>-terrain.scn` with a report. So far that is the
 * terrain: heights, sea and shore, and the void edges. Downloads are cached in `.samples/cache/`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { GenerateRequest } from '../generate/request'
import { generateHeightmap } from '../heightmap/pipeline'
import { createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { heightLimit, scenarioChunks } from '../scenario/chunks'
import { TileClass } from '../scenario/map'
import { readSavegame } from '../scenario/savegame/reader'
import { concatParts, writeSavegame } from '../scenario/savegame/writer'
import { seaAndShore, terrainMap } from '../scenario/terrain'
import { setVoidEdges } from '../scenario/tiles'
import type { MapSize } from '../state/mapSize'
import { cachedDeps, decodePng, REGIONS, regionBounds, ROOT, SIZES } from './sampleData'

const OUT = `${ROOT}scenarios/`
const pct = (n: number, total: number) => `${((100 * n) / Math.max(1, total)).toFixed(1)}%`

it('sample scenarios', { timeout: 60 * 60 * 1000 }, async () => {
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
      setVoidEdges(map)
      expect(map.heightsValid()).toBe(true)

      const file = concatParts(
        writeSavegame(scenarioChunks(map, { startYear: 1950, towns: [], seed: 1 })),
      )
      readSavegame(file)
      const name = `${size}-terrain.scn`
      writeFileSync(`${out}${name}`, file)

      let sea = 0
      let shore = 0
      for (let i = 0; i < map.size; i++) {
        if (map.tileClass(i) !== TileClass.water) continue
        if (map.m5[i] === 0x10) shore++
        else sea++
      }
      const inner = (map.sizeX - 2) * (map.sizeY - 2)
      report.push(
        `- ${name}: highest peak ${hm.highestPeak}, highest height ${map.maxHeight()}, ` +
          `height limit ${heightLimit(map.maxHeight())}; sea ${pct(sea, inner)}, shore ${shore} tiles; ` +
          `${(file.length / 1024).toFixed(0)} KB; ${((performance.now() - t) / 1000).toFixed(1)} s`,
      )
      console.log(`${region.id} ${size} done`)
    }
    report.push('')
  }
  writeFileSync(`${OUT}report.md`, report.join('\n'))
})
