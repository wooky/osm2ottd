/**
 * Town data from the Overpass API: places, building and land-use counts, and the buildings or
 * land use themselves (docs/towns/spec.md, "Data sources"), on the fixed world cells of the
 * download cache (docs/caching/spec.md).
 *
 * Every download asks for the cells covering the box, and the cache answers those it has. The
 * survey counts only the cells still to download. Buildings and land use are handed to the
 * caller cell by cell and kept nowhere, so the caller can add each to its tile counts and let it
 * go before the next arrives.
 */
import { fetchCells } from '../../cache/cellFetch'
import type { Cell } from '../../cache/cells'
import { boxCells, csvHeader, JSON_HEADER, type CellDownload } from '../../cache/downloads'
import { storeOf } from '../../cache/store'
import { surveyCells } from '../../cache/survey'
import { COARSEST_LEVELS } from '../../cache/tuning'
import { fromMercator } from '../../geo/mercator'
import {
  bbox,
  type OverpassRequestOptions,
  type OverpassSourceOptions,
} from '../../heightmap/sources/overpass'
import type { MapGrid } from '../../heightmap/tiles'
import type { OverpassLandUse, OverpassLandUseElement } from '../landuse'
import type { OverpassPlaceElement, OverpassPlaces } from '../places'

export const TOWN_ATTRIBUTION =
  'Town data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright), via the Overpass API.'
export const TOWN_BUSY_MESSAGE =
  'The OpenStreetMap town data server is busy right now. Try again in a moment.'
const SOURCE = 'Town data'

/** A building cell with more buildings than this is downloaded as its four children. */
export const MAX_CELL_BUILDINGS = 1_000_000
/** Pieces counted per request by the scenario's survey, which still uses pieces. */
export const COUNT_BATCH = 40
/** Download size per building as CSV (measured: 29.3 bytes over 1,175,003 buildings). */
export const BYTES_PER_BUILDING = 30
/** Download size per land-use area with its outline (measured: 11,578 areas in 18.5 MB). */
export const BYTES_PER_LAND_USE_AREA = 1600
/** Above this download size the player is asked first. */
export const CONFIRM_ABOVE_MB = 100

/** Cities, towns and villages; villages are dropped later when not wanted. */
export const PLACES: CellDownload = {
  name: 'places',
  kind: 'places.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `nwr["place"~"^(city|town|village)$"]${bbox(b)};`,
  output: 'out tags center;',
  coarsest: COARSEST_LEVELS.places,
}

/** Every building's centre, type, levels and height, as CSV. */
export const BUILDINGS: CellDownload = {
  name: 'buildings',
  kind: 'buildings.1',
  format: 'csv',
  header: csvHeader(['::lat', '::lon', 'building', '"building:levels"', 'height']),
  statements: (b) => `way["building"]${bbox(b)};`,
  output: 'out center;',
  coarsest: COARSEST_LEVELS.buildings,
}

/** Residential, commercial and retail areas with their outlines. */
export const LAND_USE: CellDownload = {
  name: 'landUse',
  kind: 'landUse.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `wr["landuse"~"^(residential|commercial|retail)$"]${bbox(b)};`,
  output: 'out geom;',
  coarsest: COARSEST_LEVELS.landUse,
}

/** The box (longitudes unwrapped) that the town downloads cover. */
export const townArea = (grid: MapGrid) => fromMercator(grid.rect)

export interface TownEstimate {
  /** The cells to fetch for buildings: cached, or to download with buildings in them. */
  buildingCells: Cell[]
  /** The cells to fetch for land use. */
  landUseCells: Cell[]
  /** The counts of the cells to download, by cell name. */
  buildingCounts: ReadonlyMap<string, number>
  landUseCounts: ReadonlyMap<string, number>
  /** Buildings and land-use areas to download (the cached ones aren't counted). */
  buildings: number
  landUseAreas: number
  buildingMegabytes: number
  landUseMegabytes: number
  /** What the cache already holds of each. */
  buildingCachedMegabytes: number
  landUseCachedMegabytes: number
}

export function needsConfirmation(estimate: TownEstimate): boolean {
  return estimate.buildingMegabytes > CONFIRM_ABOVE_MB
}

export interface CellProgress {
  /** After each request, with the requests done and all of them known so far. */
  onPiece?: (done: number, total: number) => void
  signal?: AbortSignal
}

export interface TownSource {
  readonly attribution: string
  /** The box's cities, towns and villages, each once, with tags and centres. */
  places(grid: MapGrid, signal?: AbortSignal): Promise<OverpassPlaces>
  /** Which building and land-use cells to fetch, and how much of them is to download. */
  count(grid: MapGrid, opts?: CellProgress): Promise<TownEstimate>
  /** The estimate's building cells, handing over each cell's CSV with the cell it is for. */
  fetchBuildings(
    estimate: TownEstimate,
    onData: (csv: string, cell: Cell) => void,
    opts?: CellProgress,
  ): Promise<void>
  /** The estimate's land-use cells, handing over each cell's answer. */
  fetchLandUse(
    estimate: TownEstimate,
    onData: (json: OverpassLandUse, cell: Cell) => void,
    opts?: CellProgress,
  ): Promise<void>
}

const mb = (bytes: number) => bytes / 1e6

export function createTownSource(opts: OverpassSourceOptions = {}): TownSource {
  const store = storeOf(opts.cache)
  const request = (signal?: AbortSignal): OverpassRequestOptions => ({
    ...opts,
    source: SOURCE,
    busyMessage: TOWN_BUSY_MESSAGE,
    signal,
  })

  async function places(grid: MapGrid, signal?: AbortSignal): Promise<OverpassPlaces> {
    // A place in more than one cell's answer is kept once.
    const byId = new Map<string, OverpassPlaceElement>()
    await fetchCells(PLACES, boxCells(PLACES, townArea(grid)), {
      store,
      request: request(signal),
      onCell: ({ text }) => {
        for (const e of (JSON.parse(text) as OverpassPlaces).elements) {
          const key = `${e.type}/${e.id}`
          if (!byId.has(key)) byId.set(key, e)
        }
      },
    })
    return { elements: [...byId.values()] }
  }

  async function count(grid: MapGrid, { onPiece, signal }: CellProgress = {}) {
    const area = townArea(grid)
    const [buildings, landUse] = await surveyCells(
      [
        { download: BUILDINGS, cells: boxCells(BUILDINGS, area), maxCount: MAX_CELL_BUILDINGS },
        { download: LAND_USE, cells: boxCells(LAND_USE, area) },
      ],
      { store, request: request(signal), onProgress: onPiece },
    )
    return {
      buildingCells: buildings.cells,
      landUseCells: landUse.cells,
      buildingCounts: buildings.counts,
      landUseCounts: landUse.counts,
      buildings: buildings.count,
      landUseAreas: landUse.count,
      buildingMegabytes: mb(buildings.count * BYTES_PER_BUILDING),
      landUseMegabytes: mb(landUse.count * BYTES_PER_LAND_USE_AREA),
      buildingCachedMegabytes: mb(buildings.cachedBytes),
      landUseCachedMegabytes: mb(landUse.cachedBytes),
    }
  }

  /** Estimated bytes by cell name, for batching. */
  const estimates = (counts: ReadonlyMap<string, number>, bytesEach: number) =>
    new Map([...counts].map(([name, n]) => [name, n * bytesEach]))

  return {
    attribution: TOWN_ATTRIBUTION,
    places,
    count,

    async fetchBuildings(estimate, onData, { onPiece, signal } = {}) {
      await fetchCells(BUILDINGS, estimate.buildingCells, {
        store,
        request: request(signal),
        estimates: estimates(estimate.buildingCounts, BYTES_PER_BUILDING),
        onCell: ({ text, cell }) => onData(text, cell),
        onBatch: onPiece,
      })
    },

    async fetchLandUse(estimate, onData, { onPiece, signal } = {}) {
      await fetchCells(LAND_USE, estimate.landUseCells, {
        store,
        request: request(signal),
        estimates: estimates(estimate.landUseCounts, BYTES_PER_LAND_USE_AREA),
        onCell: ({ text, cell }) =>
          onData(
            { elements: (JSON.parse(text) as { elements: OverpassLandUseElement[] }).elements },
            cell,
          ),
        onBatch: onPiece,
      })
    },
  }
}
