/**
 * Cell downloads through the cache (docs/caching/spec.md, "Several cells per request"): the cells
 * the cache covers are read from it, and the rest are asked for in batches, each cell's output
 * followed by an `out count`. An answer is split at those counts, each cell checked against its
 * count and stored on its own, so a later run reuses any cell it needs.
 *
 * A consumer gets every cell's text the same way, read or downloaded: JSON as
 * `{"elements":[…]}`, CSV as the cell's rows, each ending in a newline.
 */
import { FetchError } from '../heightmap/fetch'
import { overpassText, type OverpassRequestOptions } from '../heightmap/sources/overpass'
import { cellBounds, cellName, compareNames, type Cell } from './cells'
import { cover, entryCell } from './coverage'
import type { CellDownload } from './downloads'
import { bodySize, cellKey, type DownloadCache } from './store'
import { BATCH_MEGABYTES, CELL_BATCH } from './tuning'

/**
 * Batches of cells in name order: up to `CELL_BATCH` cells and `BATCH_MEGABYTES` of estimated
 * answer (from `estimates`, bytes by cell name; a cell without one counts as nothing). A cell
 * larger than the limit goes alone.
 */
export function cellBatches(
  cells: readonly Cell[],
  estimates: ReadonlyMap<string, number> = new Map(),
): Cell[][] {
  const sorted = [...cells].sort((a, b) => compareNames(cellName(a), cellName(b)))
  const limit = BATCH_MEGABYTES * 1e6
  const batches: Cell[][] = []
  let batch: Cell[] = []
  let bytes = 0
  for (const c of sorted) {
    const size = estimates.get(cellName(c)) ?? 0
    if (batch.length && (batch.length >= CELL_BATCH || bytes + size > limit)) {
      batches.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(c)
    bytes += size
  }
  if (batch.length) batches.push(batch)
  return batches
}

/** One request for `cells`: the header, then each cell's statements, output and `out count`. */
export function batchQuery(download: CellDownload, cells: readonly Cell[]): string {
  return (
    download.header +
    cells.map((c) => `${download.statements(cellBounds(c))}${download.output}out count;`).join('')
  )
}

/** One cell's part of an answer: its text, as stored, and how many elements it holds. */
export interface CellPart {
  text: string
  elements: number
  /** The total its `out count` gave. */
  total: number
}

interface JsonElement {
  type: string
  tags?: Record<string, string>
}

/**
 * Split an answer into its cells' parts at the `out count` markers. Throws a FetchError
 * ('invalid') for an answer that can't be read or has an error remark.
 */
export function splitAnswer(format: 'json' | 'csv', text: string, source: string): CellPart[] {
  const invalid = (why: string) =>
    new FetchError(`${source}: the server's answer ${why}.`, 'invalid', source)
  const parts: CellPart[] = []

  if (format === 'csv') {
    if (/^\s*</.test(text)) throw invalid('could not be read')
    let rows: string[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      const fields = line.split('\t')
      const last = fields[fields.length - 1]
      // An element's row leaves the `::count` column empty; a count row has only it.
      if (last === '') {
        rows.push(line)
        continue
      }
      const total = Number(last)
      if (!Number.isInteger(total) || fields.slice(0, -1).some((f) => f !== '')) {
        throw invalid('could not be read')
      }
      parts.push({ text: rows.map((r) => `${r}\n`).join(''), elements: rows.length, total })
      rows = []
    }
    if (rows.length) throw invalid('was cut off')
    return parts
  }

  let json: { elements?: JsonElement[]; remark?: string }
  try {
    json = JSON.parse(text)
  } catch {
    throw invalid('could not be read')
  }
  if (json.remark && /error/i.test(json.remark)) {
    throw new FetchError(
      `${source}: the query was too large for the server (${json.remark.trim()}).`,
      'invalid',
      source,
    )
  }
  let elements: JsonElement[] = []
  for (const e of json.elements ?? []) {
    if (e.type !== 'count') {
      elements.push(e)
      continue
    }
    const total = Number(e.tags?.total)
    if (!Number.isInteger(total)) throw invalid('could not be read')
    parts.push({ text: JSON.stringify({ elements }), elements: elements.length, total })
    elements = []
  }
  if (elements.length) throw invalid('was cut off')
  return parts
}

/** Split a batch's answer and check each cell against its count. */
function checkedParts(download: CellDownload, cells: number, text: string, source: string) {
  const parts = splitAnswer(download.format, text, source)
  const bad = parts.length !== cells || parts.some((p) => p.elements !== p.total)
  if (bad) {
    throw new FetchError(`${source}: the server's answer was incomplete.`, 'invalid', source)
  }
  return parts
}

/** A cell's text handed to the consumer. */
export interface CellText {
  /** The cell the text is for: a needed cell, a larger one holding it, or one inside it. */
  cell: Cell
  text: string
  cached: boolean
}

export interface FetchCellsOptions {
  /** Where cells are kept; none with null. */
  store: DownloadCache | null
  /** Passed to each request; the requests themselves aren't cached by their text. */
  request: OverpassRequestOptions
  /** Estimated answer bytes by cell name, for batching. */
  estimates?: ReadonlyMap<string, number>
  /** Each cell's text: the cached ones first, then the downloaded ones, each in name order. */
  onCell: (cell: CellText) => void
  /** After each request, with the requests done and all of them. */
  onBatch?: (done: number, total: number) => void
  /**
   * Bytes as they are handed on: each cached cell's stored size, and each request's answer as the
   * server sent it (what the size check estimates), after its cells.
   */
  onBytes?: (bytes: number, cached: boolean) => void
}

export interface FetchCellsStats {
  cachedBytes: number
  downloadedBytes: number
  requests: number
}

/** Hand on every needed cell's text, from the cache where it covers them, else downloaded. */
export async function fetchCells(
  download: CellDownload,
  cells: readonly Cell[],
  opts: FetchCellsOptions,
): Promise<FetchCellsStats> {
  const { store, request } = opts
  const stats: FetchCellsStats = { cachedBytes: 0, downloadedBytes: 0, requests: 0 }
  const { cached, missing } = await cover(store, download.kind, cells)

  for (const row of cached) {
    const cell = entryCell(download.kind, row.key)
    const body = await store!.get(row.key)
    if (typeof body !== 'string') {
      // Gone since it was looked up (cleared, or evicted by another tab): download it.
      missing.push(cell)
      continue
    }
    stats.cachedBytes += row.size
    opts.onCell({ cell, text: body, cached: true })
    opts.onBytes?.(row.size, true)
  }

  const batches = cellBatches(missing, opts.estimates)
  opts.onBatch?.(0, batches.length)
  for (const batch of batches) {
    let parts: CellPart[] = []
    const text = await overpassText(
      batchQuery(download, batch),
      { ...request, cache: null },
      (t) => {
        parts = checkedParts(download, batch.length, t, request.source)
      },
    )
    stats.requests++
    stats.downloadedBytes += bodySize(text)
    for (let n = 0; n < batch.length; n++) {
      await store?.put(cellKey(download.kind, cellName(batch[n])), download.kind, parts[n].text)
      opts.onCell({ cell: batch[n], text: parts[n].text, cached: false })
    }
    opts.onBytes?.(bodySize(text), false)
    opts.onBatch?.(stats.requests, batches.length)
  }
  return stats
}
