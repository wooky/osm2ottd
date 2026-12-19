/// <reference types="node" />
/**
 * Sample regions for tuning (docs/towns/plan.md, Phase 9). Not part of the app or of `npm test`:
 * run with `npm run samples` (optionally `SAMPLES=nl,alps` and `SIZES=256,1024`).
 *
 * For each region and map size it runs the real heightmap and town pipelines from Node and
 * writes the heightmap, the town files for OpenTTD 15 and 16, and a report to
 * `.samples/out/<region>/`. Every download is cached in `.samples/cache/`, so reruns after
 * changing a constant in `src/towns/tuning.ts` cost the data servers nothing.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { unzlibSync } from 'fflate'
import { it } from 'vitest'
import { fromMercator, latToY, lngToX } from '../geo/mercator'
import type { GenerateRequest } from '../generate/request'
import { defaultFetchDeps, type FetchDeps } from '../heightmap/fetch'
import { generateHeightmap } from '../heightmap/pipeline'
import { createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { mapGrid, type MapGrid } from '../heightmap/tiles'
import type { MapSize } from '../state/mapSize'
import { TileCounts } from '../towns/buildings'
import { generateTowns, type TownProgress, type TownsResult } from '../towns/pipeline'
import { createTownSource, townPieces } from '../towns/sources/overpass'
import { CENTRE, classifyTiles, FLATS, HOUSES } from '../towns/tiles'

interface Region {
  id: string
  name: string
  lat: number
  lon: number
  /** Side of the square box, in km. */
  km: number
}

const REGIONS: Region[] = [
  {
    id: 'nl',
    name: 'Utrecht and Amersfoort (dense, typed buildings, polders)',
    lat: 52.13,
    lon: 5.25,
    km: 40,
  },
  { id: 'cluj', name: 'Cluj-Napoca (mostly untyped buildings)', lat: 46.77, lon: 23.6, km: 30 },
  { id: 'alps', name: 'Innsbruck (towns in an Alpine valley)', lat: 47.27, lon: 11.4, km: 40 },
  { id: 'hk', name: 'Hong Kong (high-rise)', lat: 22.33, lon: 114.17, km: 30 },
]
const SIZES: MapSize[] = [256, 1024, 2048]

const ROOT = new URL('../../.samples/', import.meta.url).pathname
const CACHE = `${ROOT}cache/`
/** Overpass rejects Node's default User-Agent. */
const USER_AGENT = 'osm2ottd-samples/0.1 (development tool)'

/** Fetch that answers from the cache, or fetches and stores successful answers. */
const cachedDeps: FetchDeps = {
  ...defaultFetchDeps,
  fetch: async (input, init) => {
    const url = String(input)
    const key = createHash('sha1')
      .update(url)
      .update(String(init?.body ?? ''))
      .digest('hex')
    const file = `${CACHE}${key}`
    if (existsSync(file)) return new Response(readFileSync(file))
    const res = await fetch(url, {
      ...init,
      headers: { ...(init?.headers as Record<string, string>), 'User-Agent': USER_AGENT },
    })
    if (!res.ok) return res
    const bytes = new Uint8Array(await res.arrayBuffer())
    mkdirSync(CACHE, { recursive: true })
    writeFileSync(file, bytes)
    return new Response(bytes, { status: res.status, headers: res.headers })
  },
}

/** Decodes an 8-bit, non-interlaced PNG (grey, RGB or RGBA) to RGBA. */
function decodePng(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let colorType = 0
  const idat: Uint8Array[] = []
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      if (data[8] !== 8 || data[12] !== 0) throw new Error('Only 8-bit, non-interlaced PNGs')
      colorType = data[9]
    } else if (type === 'IDAT') idat.push(data)
    at += 12 + length
  }
  const channels = { 0: 1, 2: 3, 6: 4 }[colorType]
  if (!channels) throw new Error(`PNG colour type ${colorType} not supported`)
  const joined = new Uint8Array(idat.reduce((a, d) => a + d.length, 0))
  idat.reduce((at, d) => (joined.set(d, at), at + d.length), 0)
  const raw = unzlibSync(joined)
  const stride = width * channels
  const pixels = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[y * stride + x - channels] : 0
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0
      let predicted = 0
      if (filter === 1) predicted = a
      else if (filter === 2) predicted = b
      else if (filter === 3) predicted = (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      pixels[y * stride + x] = (line[x] + predicted) & 0xff
    }
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    for (let k = 0; k < 3; k++) rgba[i * 4 + k] = pixels[i * channels + (channels === 1 ? 0 : k)]
    rgba[i * 4 + 3] = channels === 4 ? pixels[i * channels + 3] : 255
  }
  return { width, height, rgba }
}

/** A square box of `km` around the centre, square in Mercator so square maps have square tiles. */
function regionBounds(r: Region) {
  const side = (r.km * 1000) / (40_075_016.686 * Math.cos((r.lat * Math.PI) / 180))
  const x = lngToX(r.lon)
  const y = latToY(r.lat)
  return fromMercator({
    left: x - side / 2,
    right: x + side / 2,
    top: y - side / 2,
    bottom: y + side / 2,
  })
}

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
  const estimate = await source.count(townPieces(grid))
  const counts = new TileCounts(grid)
  await source.fetchBuildings(estimate.buildingPieces, (csv, piece) => counts.addCsv(csv, piece))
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
      openttd: 15,
      startYear: 1950,
    }
    const grid = mapGrid(base)
    report.push(`## ${size} × ${size} (${Math.round((region.km * 1000) / size)} m per tile)`, '')

    for (const openttd of [15, 16] as const) {
      const request = { ...base, openttd }
      let t = performance.now()
      const hm = await generateHeightmap(request, {
        elevation: createTerrariumSource({
          deps: cachedDeps,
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
        `OpenTTD ${openttd}: highest peak ${hm.highestPeak}; heightmap ${seconds(hmTime)}; towns ${seconds(townTime)} (${timer.finish()}); ` +
          `identical on rerun: ${again.json === towns.json ? 'yes' : 'NO'}; ${towns.towns.length} towns, ${towns.dropped} dropped; ` +
          `aimed at sea: ${water.onWater}, no land within 16 tiles: ${water.noLand}`,
      )
      if (openttd === 15) {
        report.push('', '| Town | Population | City |', '|---|---:|---|')
        for (const town of towns.towns.slice(0, 15))
          report.push(`| ${town.name} | ${town.population} | ${town.city ? 'yes' : ''} |`)
        report.push('')
      }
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
