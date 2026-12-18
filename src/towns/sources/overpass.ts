/**
 * Town data from the Overpass API: places, building and land-use counts per piece, and the
 * buildings or land use themselves (docs/towns/spec.md, "Data sources").
 *
 * Queries run one at a time, like coastlines. Buildings and land use come piece by piece, and each
 * piece is handed to the caller as soon as it arrives and kept nowhere, so the caller can add it
 * to its tile counts and let it go before the next piece downloads.
 */
import { fromMercator } from '../../geo/mercator'
import { FetchError, type FetchDeps, type RetryInfo } from '../../heightmap/fetch'
import {
  bbox,
  overpassJson,
  overpassRequest,
  splitBounds,
  type OverpassRequestOptions,
  type QueryBox,
} from '../../heightmap/sources/overpass'
import type { MapGrid } from '../../heightmap/tiles'
import type { OverpassLandUse } from '../landuse'
import type { OverpassPlaces } from '../places'

export const TOWN_ATTRIBUTION =
  'Town data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright), via the Overpass API.'
export const TOWN_BUSY_MESSAGE =
  'The OpenStreetMap town data server is busy right now. Try again in a moment.'
const SOURCE = 'Town data'

/** Largest piece, in degrees on each side. */
export const PIECE_DEGREES = 0.5
/** A piece with more buildings than this is split into four and counted again. */
export const MAX_PIECE_BUILDINGS = 1_000_000
/** Pieces are never split smaller than this, in degrees, however many buildings they hold. */
export const MIN_PIECE_DEGREES = 0.01
/**
 * Pieces counted per request. One request with 40 counts took 67 s for the Netherlands box
 * (December 2026); a count over the whole box ran out of server memory.
 */
export const COUNT_BATCH = 40
/** Download size per building as CSV (measured: 29.3 bytes over 1,175,003 buildings). */
export const BYTES_PER_BUILDING = 30
/** Download size per land-use area with its outline (measured: 11,578 areas in 18.5 MB). */
export const BYTES_PER_LAND_USE_AREA = 1600
/**
 * Boxes of at most this many pieces ask for places and counts in one request. Overpass makes
 * each request wait for a slot when it is busy, and for a small box that wait, not the data, is
 * most of the time. Larger boxes keep them apart, so neither runs into the query's time limit.
 */
export const SURVEY_MAX_PIECES = 4
/** Above this download size the player is asked first. */
export const CONFIRM_ABOVE_MB = 100
/**
 * A building piece whose CSV has fewer lines than its count, by more than this share (and more
 * than 10 lines), is taken as cut off by the server. The data can change a little between the
 * count and the download.
 */
export const INCOMPLETE_SHARE = 0.02

const PLACE_TYPES = (villages: boolean) => (villages ? 'city|town|village' : 'city|town')
const BUILDINGS = 'way["building"]'
const LAND_USE = 'wr["landuse"~"^(residential|commercial|retail)$"]'

export function placesQuery(boxes: readonly QueryBox[], includeVillages: boolean): string {
  const place = `nwr["place"~"^(${PLACE_TYPES(includeVillages)})$"]`
  return `[out:json][timeout:180];(${boxes.map((b) => `${place}${bbox(b)};`).join('')});out tags center;`
}

const counts = (pieces: readonly QueryBox[]) =>
  pieces.map((p) => `${BUILDINGS}${bbox(p)};out count;${LAND_USE}${bbox(p)};out count;`).join('')

/** One request with a building count and a land-use count per piece, in piece order. */
export function countQuery(pieces: readonly QueryBox[]): string {
  return `[out:json][timeout:180];${counts(pieces)}`
}

/** The places query and the counts in one request: places first, then the counts. */
export function surveyQuery(
  boxes: readonly QueryBox[],
  includeVillages: boolean,
  pieces: readonly QueryBox[],
): string {
  return placesQuery(boxes, includeVillages) + counts(pieces)
}

export function buildingsQuery(piece: QueryBox): string {
  return (
    '[out:csv(::lat,::lon,building,"building:levels",height;false;"\\t")][timeout:180];' +
    `${BUILDINGS}${bbox(piece)};out center;`
  )
}

export function landUseQuery(piece: QueryBox): string {
  return `[out:json][timeout:180];${LAND_USE}${bbox(piece)};out geom;`
}

/** The box's query pieces: at most 0.5° on each side, split at 180°. */
export function townPieces(grid: MapGrid): QueryBox[] {
  return splitBounds(fromMercator(grid.rect), PIECE_DEGREES)
}

/** The box as one query box per world copy (split at 180° only), for the places query. */
function placeBoxes(grid: MapGrid): QueryBox[] {
  return splitBounds(fromMercator(grid.rect), 360)
}

/** A piece with its counts. */
export interface CountedPiece extends QueryBox {
  buildings: number
  landUse: number
}

export interface TownEstimate {
  /** The pieces that have buildings, to download for buildings. */
  buildingPieces: CountedPiece[]
  /** The pieces that have land-use areas, to download for land use. */
  landUsePieces: CountedPiece[]
  buildings: number
  landUseAreas: number
  buildingMegabytes: number
  landUseMegabytes: number
}

export function needsConfirmation(estimate: TownEstimate): boolean {
  return estimate.buildingMegabytes > CONFIRM_ABOVE_MB
}

/** A piece's four quarters, north to south then west to east. */
export function quarters(p: QueryBox): QueryBox[] {
  const midLat = (p.south + p.north) / 2
  const midLon = (p.west + p.east) / 2
  return [
    { south: midLat, west: p.west, north: p.north, east: midLon },
    { south: midLat, west: midLon, north: p.north, east: p.east },
    { south: p.south, west: p.west, north: midLat, east: midLon },
    { south: p.south, west: midLon, north: midLat, east: p.east },
  ]
}

export interface PieceProgress {
  onPiece?: (done: number, total: number) => void
  signal?: AbortSignal
}

export interface TownSource {
  readonly attribution: string
  /** The box's cities and towns, and villages if asked for, with tags and centres. */
  places(grid: MapGrid, includeVillages: boolean, signal?: AbortSignal): Promise<OverpassPlaces>
  /**
   * Count buildings and land-use areas in `pieces`, splitting any piece with over 1 million
   * buildings into four and counting again, until none has.
   */
  count(pieces: readonly QueryBox[], opts?: PieceProgress): Promise<TownEstimate>
  /**
   * The places, and the counts for `pieces` unless there are no places: in one request for a box
   * of up to `SURVEY_MAX_PIECES` pieces, otherwise as `places` and then `count`.
   */
  survey(
    grid: MapGrid,
    includeVillages: boolean,
    pieces: readonly QueryBox[],
    opts?: PieceProgress,
  ): Promise<{ places: OverpassPlaces; estimate: TownEstimate | null }>
  /** Download the pieces' buildings one piece at a time, handing over each piece's CSV. */
  fetchBuildings(
    pieces: readonly CountedPiece[],
    onData: (csv: string, piece: CountedPiece) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** Download the pieces' land-use areas one piece at a time, handing over each answer. */
  fetchLandUse(
    pieces: readonly CountedPiece[],
    onData: (json: OverpassLandUse, piece: CountedPiece) => void,
    opts?: PieceProgress,
  ): Promise<void>
}

interface CountResponse {
  remark?: string
  elements?: { type: string; tags?: Record<string, string> }[]
}

export function createTownSource(
  opts: { deps?: FetchDeps; url?: string; onRetry?: (info: RetryInfo) => void } = {},
): TownSource {
  const request = (signal?: AbortSignal): OverpassRequestOptions => ({
    ...opts,
    source: SOURCE,
    busyMessage: TOWN_BUSY_MESSAGE,
    signal,
  })
  const invalid = (what: string) => new FetchError(`${SOURCE}: ${what}`, 'invalid', SOURCE)

  /** The pieces with their counts, from the `count` elements of an answer, in piece order. */
  function readCounts(pieces: readonly QueryBox[], json: CountResponse): CountedPiece[] {
    const counts = (json.elements ?? []).filter((e) => e.type === 'count')
    if (counts.length !== pieces.length * 2) throw invalid("the server's counts could not be read.")
    return pieces.map((p, i) => {
      const [b, l] = [counts[2 * i].tags, counts[2 * i + 1].tags]
      const buildings = Number(b?.ways)
      const landUse = Number(l?.ways ?? 0) + Number(l?.relations ?? 0)
      if (!Number.isFinite(buildings) || !Number.isFinite(landUse))
        throw invalid("the server's counts could not be read.")
      return { ...p, buildings, landUse }
    })
  }

  async function countBatch(pieces: readonly QueryBox[], signal?: AbortSignal) {
    return readCounts(
      pieces,
      await overpassJson<CountResponse>(countQuery(pieces), request(signal)),
    )
  }

  /**
   * Count `pieces`, splitting dense ones, as `count` does. `first` holds counts already made for
   * the first pieces.
   */
  async function countAll(
    pieces: readonly QueryBox[],
    { onPiece, signal }: PieceProgress = {},
    first: readonly CountedPiece[] = [],
  ): Promise<TownEstimate> {
    const counted: CountedPiece[] = []
    let todo = [...pieces]
    // Pieces counted so far, of all known pieces; a split adds its quarters to the total.
    let done = 0
    let total = todo.length
    let ready = [...first]
    while (todo.length) {
      const next: QueryBox[] = []
      for (let i = 0; i < todo.length;) {
        const batch = ready.length
          ? ready
          : await countBatch(todo.slice(i, i + COUNT_BATCH), signal)
        ready = []
        for (const p of batch) {
          if (p.buildings > MAX_PIECE_BUILDINGS && p.north - p.south > MIN_PIECE_DEGREES) {
            next.push(...quarters(p))
            total += 4
          } else counted.push(p)
        }
        i += batch.length
        done += batch.length
        onPiece?.(done, total)
      }
      todo = next
    }
    // Quarters are counted after their neighbours; put the pieces back in map order.
    counted.sort((a, b) => b.north - a.north || a.west - b.west)
    const buildingPieces = counted.filter((p) => p.buildings > 0)
    const landUsePieces = counted.filter((p) => p.landUse > 0)
    const buildings = buildingPieces.reduce((a, p) => a + p.buildings, 0)
    const landUseAreas = landUsePieces.reduce((a, p) => a + p.landUse, 0)
    return {
      buildingPieces,
      landUsePieces,
      buildings,
      landUseAreas,
      buildingMegabytes: (buildings * BYTES_PER_BUILDING) / 1e6,
      landUseMegabytes: (landUseAreas * BYTES_PER_LAND_USE_AREA) / 1e6,
    }
  }

  const places = (grid: MapGrid, includeVillages: boolean, signal?: AbortSignal) =>
    overpassJson<OverpassPlaces & { remark?: string }>(
      placesQuery(placeBoxes(grid), includeVillages),
      request(signal),
    ).then((json) => ({ elements: json.elements ?? [] }))

  return {
    attribution: TOWN_ATTRIBUTION,

    places,

    count: (pieces, opts) => countAll(pieces, opts),

    async survey(grid, includeVillages, pieces, opts = {}) {
      if (pieces.length > SURVEY_MAX_PIECES) {
        const found = await places(grid, includeVillages, opts.signal)
        if (found.elements.length === 0) return { places: found, estimate: null }
        return { places: found, estimate: await countAll(pieces, opts) }
      }
      const json = await overpassJson<OverpassPlaces & { remark?: string }>(
        surveyQuery(placeBoxes(grid), includeVillages, pieces),
        request(opts.signal),
      )
      const found = { elements: (json.elements ?? []).filter((e) => e.type !== 'count') }
      return { places: found, estimate: await countAll(pieces, opts, readCounts(pieces, json)) }
    },

    async fetchBuildings(pieces, onData, { onPiece, signal } = {}) {
      for (let i = 0; i < pieces.length; i++) {
        const piece = pieces[i]
        const res = await overpassRequest(buildingsQuery(piece), request(signal))
        let csv: string
        try {
          csv = await res.text()
        } catch {
          if (signal?.aborted) throw new FetchError('The run was cancelled.', 'aborted', SOURCE)
          throw invalid("the server's answer could not be read.")
        }
        // CSV answers carry no remark, so a piece the server cut off shows only as missing lines.
        const lines = countLines(csv)
        const missing = piece.buildings - lines
        if (missing > 10 && missing > INCOMPLETE_SHARE * piece.buildings) {
          throw invalid(
            `the server sent ${lines} of about ${piece.buildings} buildings in a piece; it may have given up on it.`,
          )
        }
        onData(csv, piece)
        onPiece?.(i + 1, pieces.length)
      }
    },

    async fetchLandUse(pieces, onData, { onPiece, signal } = {}) {
      for (let i = 0; i < pieces.length; i++) {
        const json = await overpassJson<OverpassLandUse & { remark?: string }>(
          landUseQuery(pieces[i]),
          request(signal),
        )
        onData({ elements: json.elements ?? [] }, pieces[i])
        onPiece?.(i + 1, pieces.length)
      }
    },
  }
}

/** Non-empty lines in `text`. */
function countLines(text: string): number {
  let n = 0
  let start = 0
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end < 0) end = text.length
    if (end > start && !(end === start + 1 && text.charCodeAt(start) === 13)) n++
    start = end + 1
  }
  return n
}
