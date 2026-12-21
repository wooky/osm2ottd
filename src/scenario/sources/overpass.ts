/**
 * Scenario data from the Overpass API (docs/scenario/spec.md, "Data sources"). So far: water, main
 * roads, town streets and forests.
 *
 * Water comes in two steps per piece, because most water areas are far smaller than a tile: the
 * piece's river lines with their geometry and the bounding boxes of its water areas in one
 * request, then the geometry of only the areas at least a tile across, by id, in batches. Each
 * answer is handed to the caller as it arrives and kept nowhere.
 */
import { fromMercator, latToY, lngToX } from '../../geo/mercator'
import type { OverpassAreaElement } from '../../geo/raster'
import type { FetchDeps, RetryInfo } from '../../heightmap/fetch'
import {
  bbox,
  overpassJson,
  splitBounds,
  type OverpassRequestOptions,
  type QueryBox,
} from '../../heightmap/sources/overpass'
import type { MapGrid } from '../../heightmap/tiles'
import type { OverpassRoadWay } from '../roadInput'
import { STREET_BOX_BATCH } from '../tuning'
import type { OverpassWaterWay } from '../waterInput'

export const OSM_ATTRIBUTION =
  'Map data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright), via the Overpass API.'
export const SCENARIO_BUSY_MESSAGE =
  'The OpenStreetMap data server is busy right now. Try again in a moment.'
const WATER_SOURCE = 'Water data'
const ROAD_SOURCE = 'Road data'

/** Largest piece, in degrees on each side, as for the town data. */
export const PIECE_DEGREES = 0.5
const STREET_SOURCE = 'Street data'
const FOREST_SOURCE = 'Forest data'

/** Water areas whose geometry is asked for in one request. */
export const WATER_AREA_BATCH = 500

const WATER_AREAS =
  'wr["natural"="water"]["water"!~"^(canal|lagoon|moat)$"]{bbox};wr["waterway"="riverbank"]{bbox};'
const RIVER_LINES = 'way["waterway"~"^(river|canal)$"]{bbox};'

/** The box's query pieces: at most 0.5° on each side, split at 180°. */
export function scenarioPieces(grid: MapGrid): QueryBox[] {
  return splitBounds(fromMercator(grid.rect), PIECE_DEGREES)
}

/** A piece's river lines with geometry, then its water areas' ids and bounding boxes. */
export function waterQuery(piece: QueryBox): string {
  const b = bbox(piece)
  return (
    '[out:json][timeout:180];' +
    `(${RIVER_LINES.replaceAll('{bbox}', b)});out body geom;` +
    `(${WATER_AREAS.replaceAll('{bbox}', b)});out ids bb;`
  )
}

/** The main roads' `highway=*` values, with `secondary` when asked for; `_link` roads too. */
export function mainRoadClasses(includeSecondary: boolean): string {
  return includeSecondary ? 'motorway|trunk|primary|secondary' : 'motorway|trunk|primary'
}

/**
 * A piece's forests: `landuse=forest` and `natural=wood` ways and multipolygons, with geometry
 * (`body`, so relations keep their members).
 */
export function forestsQuery(piece: QueryBox): string {
  const b = bbox(piece)
  return `[out:json][timeout:180];(wr["landuse"="forest"]${b};wr["natural"="wood"]${b};);out body geom;`
}

/** Town streets of `classes` (and their `_link` roads) in each of a batch of town boxes. */
export function streetsQuery(boxes: readonly QueryBox[], classes: readonly string[]): string {
  const way = `way["highway"~"^(${classes.join('|')})(_link)?$"]`
  return `[out:json][timeout:180];(${boxes.map((b) => `${way}${bbox(b)};`).join('')});out body geom;`
}

/** A piece's main roads with their nodes and geometry. */
export function roadsQuery(piece: QueryBox, includeSecondary: boolean): string {
  const classes = mainRoadClasses(includeSecondary)
  return `[out:json][timeout:180];way["highway"~"^(${classes})(_link)?$"]${bbox(piece)};out body geom;`
}

/**
 * The geometry of the given ways and relations. `out body geom`, not `out tags geom`: `tags`
 * leaves out a relation's members, and with them a multipolygon's whole geometry.
 */
export function waterAreasQuery(ids: readonly { type: string; id: number }[]): string {
  const of = (type: string, short: string) => {
    const list = ids.filter((e) => e.type === type).map((e) => e.id)
    return list.length ? `${short}(id:${list.join(',')});` : ''
  }
  return `[out:json][timeout:180];(${of('way', 'way')}${of('relation', 'rel')});out body geom;`
}

interface Bounds {
  minlat: number
  minlon: number
  maxlat: number
  maxlon: number
}

/** An element of the first water answer: a river way, or an area's id and bounding box. */
interface WaterElement extends OverpassWaterWay {
  bounds?: Bounds
}

/** Whether a bounding box is at least one tile across on its narrow side. */
export function atLeastATile(b: Bounds, grid: MapGrid): boolean {
  let dx = lngToX(b.maxlon) - lngToX(b.minlon)
  if (dx < 0) dx += 1 // across the antimeridian
  const dy = latToY(b.minlat) - latToY(b.maxlat)
  return dx >= grid.tileWidth && dy >= grid.tileHeight
}

export interface WaterSink {
  areas: (elements: OverpassAreaElement[]) => void
  lines: (ways: OverpassWaterWay[]) => void
}

export interface WaterCounts {
  /** Water areas found, and those large enough to download. */
  areas: number
  largeAreas: number
  lines: number
}

export interface PieceProgress {
  onPiece?: (done: number, total: number) => void
  signal?: AbortSignal
}

export interface ScenarioSource {
  readonly attribution: string
  /** The box's lakes, wide rivers and river lines, piece by piece. */
  fetchWater(
    grid: MapGrid,
    pieces: readonly QueryBox[],
    sink: WaterSink,
    opts?: PieceProgress,
  ): Promise<WaterCounts>
  /** The box's main roads, and secondary roads if asked for, piece by piece. */
  fetchRoads(
    pieces: readonly QueryBox[],
    includeSecondary: boolean,
    onWays: (ways: OverpassRoadWay[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** The box's forest areas, piece by piece. */
  fetchForests(
    pieces: readonly QueryBox[],
    onAreas: (areas: OverpassAreaElement[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** Town streets of `classes` in the towns' boxes, `STREET_BOX_BATCH` boxes a request. */
  fetchStreets(
    boxes: readonly QueryBox[],
    classes: readonly string[],
    onWays: (ways: OverpassRoadWay[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
}

export function createScenarioSource(
  opts: { deps?: FetchDeps; url?: string; onRetry?: (info: RetryInfo) => void } = {},
): ScenarioSource {
  const request = (source: string, signal?: AbortSignal): OverpassRequestOptions => ({
    ...opts,
    source,
    busyMessage: SCENARIO_BUSY_MESSAGE,
    signal,
  })

  return {
    attribution: OSM_ATTRIBUTION,

    async fetchWater(grid, pieces, sink, { onPiece, signal } = {}) {
      const counts: WaterCounts = { areas: 0, largeAreas: 0, lines: 0 }
      const seenAreas = new Set<string>()
      const seenLines = new Set<number>()
      for (let p = 0; p < pieces.length; p++) {
        const json = await overpassJson<{ elements?: WaterElement[]; remark?: string }>(
          waterQuery(pieces[p]),
          request(WATER_SOURCE, signal),
        )
        const lines: OverpassWaterWay[] = []
        const large: { type: string; id: number }[] = []
        for (const e of json.elements ?? []) {
          if (e.geometry) {
            if (seenLines.has(e.id)) continue
            seenLines.add(e.id)
            lines.push(e)
            continue
          }
          const key = `${e.type}/${e.id}`
          if (seenAreas.has(key)) continue
          seenAreas.add(key)
          counts.areas++
          if (e.bounds && atLeastATile(e.bounds, grid)) large.push({ type: e.type, id: e.id })
        }
        counts.lines += lines.length
        counts.largeAreas += large.length
        sink.lines(lines)
        for (let k = 0; k < large.length; k += WATER_AREA_BATCH) {
          const areas = await overpassJson<{ elements?: OverpassAreaElement[]; remark?: string }>(
            waterAreasQuery(large.slice(k, k + WATER_AREA_BATCH)),
            request(WATER_SOURCE, signal),
          )
          sink.areas(areas.elements ?? [])
        }
        onPiece?.(p + 1, pieces.length)
      }
      return counts
    },

    async fetchRoads(pieces, includeSecondary, onWays, { onPiece, signal } = {}) {
      for (let p = 0; p < pieces.length; p++) {
        const json = await overpassJson<{ elements?: OverpassRoadWay[]; remark?: string }>(
          roadsQuery(pieces[p], includeSecondary),
          request(ROAD_SOURCE, signal),
        )
        onWays(json.elements ?? [])
        onPiece?.(p + 1, pieces.length)
      }
    },

    async fetchForests(pieces, onAreas, { onPiece, signal } = {}) {
      for (let p = 0; p < pieces.length; p++) {
        const json = await overpassJson<{ elements?: OverpassAreaElement[]; remark?: string }>(
          forestsQuery(pieces[p]),
          request(FOREST_SOURCE, signal),
        )
        onAreas(json.elements ?? [])
        onPiece?.(p + 1, pieces.length)
      }
    },

    async fetchStreets(boxes, classes, onWays, { onPiece, signal } = {}) {
      const batches = Math.ceil(boxes.length / STREET_BOX_BATCH)
      for (let b = 0; b < batches; b++) {
        const batch = boxes.slice(b * STREET_BOX_BATCH, (b + 1) * STREET_BOX_BATCH)
        const json = await overpassJson<{ elements?: OverpassRoadWay[]; remark?: string }>(
          streetsQuery(batch, classes),
          request(STREET_SOURCE, signal),
        )
        onWays(json.elements ?? [])
        onPiece?.(b + 1, batches)
      }
    },
  }
}
