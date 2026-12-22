/**
 * Asks a live Overpass server for two small cells in one request, in CSV and in JSON, through
 * `fetchCells` (docs/caching/plan.md, Phase 3), and prints how each answer split. Nothing is
 * cached: the cells go to a memory store.
 *
 * Run with `npm run cellcheck`.
 */
import { expect, it } from 'vitest'
import { cellAt, cellName } from '../cache/cells'
import { fetchCells } from '../cache/cellFetch'
import { csvHeader, JSON_HEADER, type CellDownload } from '../cache/downloads'
import { createMemoryStore } from '../cache/store'
import { bbox } from '../heightmap/sources/overpass'
import { cachedDeps } from './sampleData'

/** Two neighbouring cells of 1/128° in Utrecht's centre. */
const CELLS = [cellAt(7, 52.09, 5.12), cellAt(7, 52.09, 5.128)]

const csv: CellDownload = {
  name: 'buildings',
  kind: 'check.1',
  format: 'csv',
  header: csvHeader(['::lat', '::lon', 'building']),
  statements: (b) => `way["building"]${bbox(b)};`,
  output: 'out center;',
  coarsest: 1,
}

const json: CellDownload = {
  name: 'landUse',
  kind: 'checkjson.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `wr["landuse"]${bbox(b)};`,
  output: 'out geom;',
  coarsest: 1,
}

it('splits a live CSV and JSON answer by cell', { timeout: 600_000 }, async () => {
  for (const download of [csv, json]) {
    const lines: string[] = []
    const stats = await fetchCells(download, CELLS, {
      store: createMemoryStore(),
      request: {
        source: 'Cell check',
        busyMessage: 'The Overpass servers are busy.',
        deps: cachedDeps,
        cache: null,
        onRetry: (r) => console.log(`retry ${r.attempt}/${r.attempts}: ${r.error.message}`),
      },
      onCell: ({ cell, text }) => {
        const n =
          download.format === 'csv'
            ? text.split('\n').filter(Boolean).length
            : JSON.parse(text).elements.length
        lines.push(`${cellName(cell)}: ${n} elements, first ${JSON.stringify(text.slice(0, 60))}`)
      },
    })
    console.log(`${download.format}: ${stats.requests} request, ${stats.downloadedBytes} bytes`)
    for (const l of lines) console.log(`  ${l}`)
    expect(stats.requests).toBe(1)
    expect(lines).toHaveLength(2)
  }
})
