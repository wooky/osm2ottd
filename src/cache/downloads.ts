/**
 * What a cell download is (docs/caching/spec.md, "Downloads"): one query per cell, the same text
 * for that cell in every run, under a kind name that carries a version. A change to a query bumps
 * its version, so only that download's entries stop being used. The downloads themselves are
 * defined next to their sources.
 */
import type { Bounds } from '../geo/mercator'
import { bbox } from '../heightmap/sources/overpass'
import { cellLevel, cellsCovering, type Cell } from './cells'
import type { DownloadName } from './tuning'

export interface CellDownload {
  /** The name in `COARSEST_LEVELS`. */
  name: DownloadName
  /** The cache's kind: the name and a version, e.g. `buildings.1`. */
  kind: string
  /** JSON answers split at `count` elements; CSV answers at `::count` rows. */
  format: 'json' | 'csv'
  /** The request's settings, e.g. `[out:json][timeout:180];`. A CSV header ends in `::count`. */
  header: string
  /** A cell's statements, ending with the set to output (Overpass's default set). */
  statements(cell: Bounds): string
  /** The output of a cell's set, e.g. `out center;`; `out count;` follows it. */
  output: string
  /** The coarsest cell level, from `COARSEST_LEVELS`. */
  coarsest: number
}

export const JSON_HEADER = '[out:json][timeout:180];'

/**
 * A CSV header for `columns` (as Overpass writes them, e.g. `::lat` or `"building:levels"`), with
 * the `::count` column last: an element's row leaves it empty, and the row of an `out count` has
 * only it.
 */
export function csvHeader(columns: readonly string[]): string {
  return `[out:csv(${[...columns, '::count'].join(',')};false;"\\t")][timeout:180];`
}

/** A cell's bounds as an Overpass bounding box. */
export const cellBox = (cell: Bounds) => bbox(cell)

/** The cells of `download` a run needs for `area` (longitudes unwrapped), at the run's level. */
export function boxCells(download: CellDownload, area: Bounds): Cell[] {
  return cellsCovering(area, cellLevel(area, download.coarsest))
}
