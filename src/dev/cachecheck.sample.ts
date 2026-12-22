/// <reference types="node" />
/**
 * The download cache on the sample regions (docs/caching/plan.md, Phase 8). Not part of the app
 * or of `npm test`: run with `npm run cachecheck` (optionally `SAMPLES=nl,alps`, `SIZE=1024`,
 * and `KEEP=1` to start from the stores of an earlier run instead of empty ones).
 *
 * For each region it makes scenarios with every feature on, live, into a disk store of its own
 * (`.samples/cachecheck/<region>/`), one after another so each run finds what the earlier ones
 * cached: the first run, the same box again, the box nudged by a tenth of its side east and south,
 * grown and shrunk by a fifth, the next map size, and another climate. Each row gives the
 * megabytes downloaded and read from the cache (as the app's progress counts them), the requests
 * and the time. After the first run it measures, from the cells it stored, what not narrowing the
 * downloads costs (the overhang past the box, water areas under a tile, the desert and rainforest
 * areas outside sub-tropical, other climates' industries) and how the size check's estimates
 * compare with what was downloaded. The report is `.samples/cachecheck/report.md`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { sumBytes, type StageBytes } from '../cache/progress'
import type { DownloadCache } from '../cache/store'
import { elementBounds, elementIn, pointIn, type ClipElement } from '../cache/clip'
import type { GenerateRequest } from '../generate/request'
import { fromMercator, toMercator, type Bounds } from '../geo/mercator'
import { defaultFetchDeps, type FetchDeps } from '../heightmap/fetch'
import { createOverpassSource, OVERPASS_ENDPOINTS } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import { mapGrid, type MapGrid } from '../heightmap/tiles'
import { climateSiteKinds, siteKind } from '../scenario/industryInput'
import { generateScenario } from '../scenario/pipeline'
import { createScenarioSource, scenarioArea } from '../scenario/sources/overpass'
import { atLeastATile, isLake, isRiverArea } from '../scenario/waterInput'
import type { Climate } from '../state/climate'
import type { MapSize } from '../state/mapSize'
import { createTownSource } from '../towns/sources/overpass'
import { createDiskStore } from './diskStore'
import {
  decodePng,
  diskAridity,
  REGIONS,
  regionBounds,
  ROOT,
  USER_AGENT,
  type Region,
} from './sampleData'

const OUT = `${ROOT}cachecheck/`

/** Live fetches with the samples' User-Agent, counted by server. */
function liveDeps() {
  const count = { overpass: 0, tiles: 0 }
  const deps: FetchDeps = {
    ...defaultFetchDeps,
    fetch: (input, init) => {
      const url = String(input)
      if ((OVERPASS_ENDPOINTS as readonly string[]).includes(url)) count.overpass++
      else count.tiles++
      return fetch(url, {
        ...init,
        headers: { ...(init?.headers as Record<string, string>), 'User-Agent': USER_AGENT },
      })
    },
  }
  return { deps, count }
}

interface Row {
  label: string
  downloaded: number
  cached: number
  overpass: number
  tiles: number
  seconds: number
  stages: Map<string, StageBytes>
}

async function run(label: string, request: GenerateRequest, store: DownloadCache): Promise<Row> {
  const net = liveDeps()
  const stages = new Map<string, StageBytes>()
  const onRetry = (r: { source: string; attempt: number; error: Error }) =>
    console.log(`    ${r.source}: retry ${r.attempt + 1} (${r.error.message})`)
  const sources = { deps: net.deps, cache: store, onRetry }
  const t = performance.now()
  await generateScenario(request, {
    elevation: createTerrariumSource({
      deps: net.deps,
      cache: store,
      decodePng: async (blob) => decodePng(new Uint8Array(await blob.arrayBuffer())).rgba,
    }),
    coastline: createOverpassSource(sources),
    towns: createTownSource(sources),
    data: createScenarioSource(sources),
    aridity: diskAridity(),
    confirmCoastline: async () => true,
    chooseLarge: async () => 'buildings',
    onProgress: (p) => {
      if (p.bytes) stages.set(p.stage, p.bytes)
    },
  })
  const { downloaded, cached } = sumBytes(stages.values())
  const row = {
    label,
    downloaded,
    cached,
    ...net.count,
    seconds: (performance.now() - t) / 1000,
    stages,
  }
  console.log(
    `  ${label}: ${mb(downloaded)} MB down, ${mb(cached)} MB cached, ` +
      `${row.overpass} + ${row.tiles} requests, ${Math.round(row.seconds)} s`,
  )
  return row
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(bytes < 1e7 ? 2 : 1)
const pct = (part: number, whole: number) =>
  whole > 0 ? `${((100 * part) / whole).toFixed(1)}%` : '–'

/** A box moved by a share of its side east and south, in Mercator, keeping its shape. */
function nudged(b: Bounds, share: number): Bounds {
  const r = toMercator(b)
  const dx = (r.right - r.left) * share
  const dy = (r.bottom - r.top) * share
  return fromMercator({
    left: r.left + dx,
    right: r.right + dx,
    top: r.top + dy,
    bottom: r.bottom + dy,
  })
}

/** A box scaled about its centre, in Mercator. */
function scaled(b: Bounds, factor: number): Bounds {
  const r = toMercator(b)
  const cx = (r.left + r.right) / 2
  const cy = (r.top + r.bottom) / 2
  const hw = ((r.right - r.left) / 2) * factor
  const hh = ((r.bottom - r.top) / 2) * factor
  return fromMercator({ left: cx - hw, right: cx + hw, top: cy - hh, bottom: cy + hh })
}

const homeClimate = (r: Region): Climate => (r.id === 'vegas' ? 'tropic' : 'temperate')

function requestFor(r: Region, size: MapSize): GenerateRequest {
  return {
    version: 1,
    bounds: regionBounds(r),
    projection: 'EPSG:3857',
    map: { width: size, height: size },
    features: {
      towns: { includeVillages: false, englishNames: false },
      roads: { includeSecondary: false },
      water: {},
      forests: {},
      industries: {},
    },
    accurateCoastlines: true,
    startYear: 1950,
    orientation: 0,
    climate: homeClimate(r),
    snowCoverage: 40,
  }
}

interface KindCost {
  kind: string
  cells: number
  elements: number
  bytes: number
  /** Bytes of elements that don't meet the box. */
  overhang: number
  /** Bytes a narrower download would have left out (small water, other climates' sites). */
  extra: number
}

/** What each download's stored cells hold, and what of it the map doesn't need. */
async function costs(store: DownloadCache, grid: MapGrid, climate: Climate): Promise<KindCost[]> {
  const area = scenarioArea(grid)
  const byKind = new Map<string, KindCost>()
  const kinds = climateSiteKinds(climate)
  for (const row of await store.range('cell:')) {
    const kind = row.key.split(':')[1]
    const cost = byKind.get(kind) ?? {
      kind,
      cells: 0,
      elements: 0,
      bytes: 0,
      overhang: 0,
      extra: 0,
    }
    byKind.set(kind, cost)
    cost.cells++
    cost.bytes += row.size
    const text = (await store.get(row.key)) as string
    if (kind.startsWith('buildings')) {
      for (const line of text.split('\n')) {
        if (!line) continue
        const [lat, lon] = line.split('\t').map(Number)
        cost.elements++
        if (!pointIn(area, lat, lon)) cost.overhang += line.length + 1
      }
      continue
    }
    const elements = (
      JSON.parse(text) as { elements: (ClipElement & { tags?: Record<string, string> })[] }
    ).elements
    for (const e of elements) {
      const size = JSON.stringify(e).length
      cost.elements++
      if (!elementIn(area, e)) cost.overhang += size
      if (kind.startsWith('water') && (isLake(e.tags) || isRiverArea(e.tags))) {
        const b = elementBounds(e)
        if (b && !atLeastATile(b, grid)) cost.extra += size
      }
      if (kind.startsWith('industries')) {
        const k = siteKind(e.tags)
        if (!k || !kinds.includes(k)) cost.extra += size
      }
      if (kind.startsWith('zones') && climate !== 'tropic') cost.extra += size
    }
  }
  return [...byKind.values()].sort((a, b) => b.bytes - a.bytes)
}

it('cache check', { timeout: 6 * 60 * 60 * 1000 }, async () => {
  const ids = process.env.SAMPLES?.split(',')
  const size = Number(process.env.SIZE ?? 1024) as MapSize
  const next = (size * 2) as MapSize
  const failures: string[] = []
  /** The report: every region's section so far, this run's or an earlier one's. */
  const writeReport = () => {
    const sections = REGIONS.map((r) => `${OUT}${r.id}.md`).filter((f) => existsSync(f))
    writeFileSync(
      `${OUT}report.md`,
      [
        '# Download cache check',
        '',
        'Every feature on, accurate coastlines; live servers. Megabytes are as the app counts them:',
        'answers as the server sent them, and cache entries as stored.',
        '',
        ...sections.map((f) => readFileSync(f, 'utf8')),
        ...(failures.length ? ['## Failed', '', ...failures.map((f) => `- ${f}`), ''] : []),
      ].join('\n'),
    )
  }

  for (const region of REGIONS.filter((r) => !ids || ids.includes(r.id))) {
    console.log(region.name)
    const dir = `${OUT}${region.id}/`
    if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const store = createDiskStore(dir, 'https://overpass-api.de/api/interpreter')
    const base = requestFor(region, size)
    const other: Climate = homeClimate(region) === 'tropic' ? 'temperate' : 'arctic'

    const rows: Row[] = []
    const first = await run('first run', base, store)
    rows.push(first)
    const grid = mapGrid(base)
    const kindCosts = await costs(store, grid, base.climate)
    rows.push(await run('same box', base, store))
    rows.push(
      await run(
        'nudged a tenth east and south',
        { ...base, bounds: nudged(base.bounds, 0.1) },
        store,
      ),
    )
    rows.push(await run('grown by a fifth', { ...base, bounds: scaled(base.bounds, 1.2) }, store))
    rows.push(await run('shrunk by a fifth', { ...base, bounds: scaled(base.bounds, 0.8) }, store))
    rows.push(await run(`${next} tiles`, { ...base, map: { width: next, height: next } }, store))
    rows.push(await run(`${other} climate`, { ...base, climate: other }, store))

    const report = [
      `## ${region.name}`,
      '',
      `${size} tiles, ${new Date().toISOString().slice(0, 10)}.`,
      '',
    ]
    report.push('| Run | Downloaded | From the cache | Overpass requests | Tile requests | Time |')
    report.push('|---|---:|---:|---:|---:|---:|')
    for (const r of rows) {
      report.push(
        `| ${r.label} | ${mb(r.downloaded)} MB (${pct(r.downloaded, first.downloaded)}) | ${mb(r.cached)} MB | ${r.overpass} | ${r.tiles} | ${Math.round(r.seconds)} s |`,
      )
    }
    report.push('', 'First run, by download: the size check against what came.', '')
    report.push('| Download | Estimated | Downloaded | Downloaded / estimated |')
    report.push('|---|---:|---:|---:|')
    for (const [stage, b] of first.stages) {
      const est = b.estimate === undefined ? '–' : `${mb(b.estimate)} MB`
      const ratio = b.estimate ? (b.downloaded / b.estimate).toFixed(2) : '–'
      report.push(`| ${stage} | ${est} | ${mb(b.downloaded)} MB | ${ratio} |`)
    }
    const stored = kindCosts.reduce((a, k) => a + k.bytes, 0)
    report.push('', 'First run, the cells as stored: what the map uses none of.', '')
    report.push(
      '| Kind | Cells | Elements | Stored | Bytes each | Past the box | Narrowing would drop |',
    )
    report.push('|---|---:|---:|---:|---:|---:|---:|')
    for (const k of kindCosts) {
      report.push(
        `| ${k.kind} | ${k.cells} | ${k.elements} | ${mb(k.bytes)} MB | ${k.elements ? Math.round(k.bytes / k.elements) : '–'} | ${pct(k.overhang, k.bytes)} | ${k.extra ? pct(k.extra, k.bytes) : '–'} |`,
      )
    }
    const overhang = kindCosts.reduce((a, k) => a + k.overhang, 0)
    const extra = kindCosts.reduce((a, k) => a + k.extra, 0)
    report.push(
      '',
      `In all, ${mb(stored)} MB of cells: ${pct(overhang, stored)} past the box, ${pct(extra, stored)} that narrowing by size and climate would leave out.`,
      '',
    )

    // The checks: a second run downloads nothing, a nudge much less than the first.
    const same = rows[1]
    if (same.downloaded > 0 || same.overpass > 0 || same.tiles > 0) {
      failures.push(`${region.id}: the same box downloaded ${mb(same.downloaded)} MB`)
    }
    const nudge = rows[2]
    if (nudge.downloaded > 0.6 * first.downloaded) {
      failures.push(
        `${region.id}: the nudge downloaded ${pct(nudge.downloaded, first.downloaded)} of the first run`,
      )
    }
    writeFileSync(`${OUT}${region.id}.md`, report.join('\n'))
    writeReport()
  }
  writeReport()
  expect(failures).toEqual([])
})
