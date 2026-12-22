/**
 * The survey before a download (docs/caching/spec.md, "The survey and the size check"): for each
 * download, which of the run's cells the cache covers, and counts for the rest, so the size check
 * knows what is to download. Counts are cached per cell too, so a cell counted once isn't counted
 * again, and a run the cache fully covers makes no request at all. Several downloads' counts share
 * requests.
 */
import { FetchError } from '../heightmap/fetch'
import { overpassText, type OverpassRequestOptions } from '../heightmap/sources/overpass'
import { cellBounds, cellName, children, compareNames, type Cell } from './cells'
import { cover, entryCell } from './coverage'
import { JSON_HEADER, type CellDownload } from './downloads'
import { countKey, type DownloadCache } from './store'
import { COUNTS_PER_REQUEST, FINEST_LEVEL } from './tuning'

export interface SurveyItem {
  download: CellDownload
  /** The cells the run needs. */
  cells: readonly Cell[]
  /** A cell to download with more elements than this is replaced by its four children. */
  maxCount?: number
}

export interface SurveyResult {
  /**
   * The cells to fetch, in name order: those the cache covers (as their entries' cells) and those
   * to download with anything in them.
   */
  cells: Cell[]
  /** The count of each cell to download, by name. */
  counts: Map<string, number>
  /** Elements to download. */
  count: number
  /** Bytes the cache covers. */
  cachedBytes: number
}

export interface SurveyOptions {
  store: DownloadCache | null
  request: OverpassRequestOptions
  /** After each count request, with the requests done and those known so far. */
  onProgress?: (done: number, total: number) => void
}

interface Pending {
  item: number
  cell: Cell
}

/** One request counting each pending cell, in order. */
export function countQuery(items: readonly SurveyItem[], pending: readonly Pending[]): string {
  return (
    JSON_HEADER +
    pending
      .map((p) => `${items[p.item].download.statements(cellBounds(p.cell))}out count;`)
      .join('')
  )
}

/** The totals of an answer's `count` elements, which must be `n`. */
function readCounts(text: string, n: number, source: string): number[] {
  const invalid = () =>
    new FetchError(`${source}: the server's counts could not be read.`, 'invalid', source)
  let json: { elements?: { type: string; tags?: Record<string, string> }[]; remark?: string }
  try {
    json = JSON.parse(text)
  } catch {
    throw invalid()
  }
  if (json.remark && /error/i.test(json.remark)) {
    throw new FetchError(
      `${source}: the query was too large for the server (${json.remark.trim()}).`,
      'invalid',
      source,
    )
  }
  const totals = (json.elements ?? [])
    .filter((e) => e.type === 'count')
    .map((e) => Number(e.tags?.total))
  if (totals.length !== n || totals.some((t) => !Number.isInteger(t))) throw invalid()
  return totals
}

export async function surveyCells(
  items: readonly SurveyItem[],
  opts: SurveyOptions,
): Promise<SurveyResult[]> {
  const { store, request } = opts
  const results: SurveyResult[] = []
  let pending: Pending[] = []
  for (let i = 0; i < items.length; i++) {
    const { kind } = items[i].download
    const cov = await cover(store, kind, items[i].cells)
    results.push({
      cells: cov.cached.map((r) => entryCell(kind, r.key)),
      counts: new Map(),
      count: 0,
      cachedBytes: cov.cached.reduce((a, r) => a + r.size, 0),
    })
    pending.push(...cov.missing.map((cell) => ({ item: i, cell })))
  }

  let done = 0
  let total = 0
  while (pending.length) {
    // Counts cached from earlier runs, then the rest from the server.
    const known = new Map<Pending, number>()
    const ask: Pending[] = []
    for (const p of pending) {
      const body = await store?.get(countKey(items[p.item].download.kind, cellName(p.cell)))
      const n = typeof body === 'string' ? Number(body) : NaN
      if (Number.isInteger(n)) known.set(p, n)
      else ask.push(p)
    }
    total += Math.ceil(ask.length / COUNTS_PER_REQUEST)
    if (ask.length) opts.onProgress?.(done, total)
    for (let at = 0; at < ask.length; at += COUNTS_PER_REQUEST) {
      const batch = ask.slice(at, at + COUNTS_PER_REQUEST)
      let totals: number[] = []
      await overpassText(countQuery(items, batch), { ...request, cache: null }, (text) => {
        totals = readCounts(text, batch.length, request.source)
      })
      for (let n = 0; n < batch.length; n++) {
        const { kind } = items[batch[n].item].download
        known.set(batch[n], totals[n])
        await store?.put(countKey(kind, cellName(batch[n].cell)), kind, String(totals[n]))
      }
      opts.onProgress?.(++done, total)
    }

    const next: Pending[] = []
    for (const p of pending) {
      const n = known.get(p)!
      const { maxCount } = items[p.item]
      if (maxCount !== undefined && n > maxCount && p.cell.level < FINEST_LEVEL) {
        next.push(...children(p.cell).map((cell) => ({ item: p.item, cell })))
      } else if (n > 0) {
        const r = results[p.item]
        r.cells.push(p.cell)
        r.counts.set(cellName(p.cell), n)
        r.count += n
      }
    }
    pending = next
  }

  for (const r of results) r.cells.sort((a, b) => compareNames(cellName(a), cellName(b)))
  return results
}
