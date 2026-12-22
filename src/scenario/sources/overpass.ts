/**
 * Scenario data from the Overpass API (docs/scenario/spec.md, "Data sources"). So far: water, main
 * roads, town streets, forests, in sub-tropical the desert and rainforest areas
 * (docs/climate/spec.md, "Desert and rainforest"), and industrial sites
 * (docs/industries/spec.md, "Which industry a site becomes").
 *
 * Water comes in two steps per piece, because most water areas are far smaller than a tile: the
 * piece's river lines with their geometry and the bounding boxes of its water areas in one
 * request, then the geometry of only the areas at least a tile across, by id, in batches. Each
 * answer is handed to the caller as it arrives and kept nowhere.
 */
import { fromMercator, latToY, lngToX } from '../../geo/mercator'
import type { OverpassAreaElement } from '../../geo/raster'
import { FetchError } from '../../heightmap/fetch'
import { COUNT_BATCH } from '../../towns/sources/overpass'
import {
  bbox,
  overpassJson,
  splitBounds,
  type OverpassRequestOptions,
  type OverpassSourceOptions,
  type QueryBox,
} from '../../heightmap/sources/overpass'
import type { MapGrid } from '../../heightmap/tiles'
import type { Climate } from '../../state/climate'
import { climateSiteKinds, type IndustryElement, type SiteKind } from '../industryInput'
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
const ZONE_SOURCE = 'Desert and rainforest data'
const INDUSTRY_SOURCE = 'Industry data'
const COUNT_SOURCE = 'Map data'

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

/** What to count in each piece: the main roads' classes, water, forests. */
export interface CountKinds {
  roads?: { includeSecondary: boolean }
  water?: boolean
  forests?: boolean
  /** The desert and rainforest areas (sub-tropical). */
  zones?: boolean
  /** The industrial sites of a climate's kinds; nothing for a climate without any. */
  industries?: { climate: Climate }
}

/** The box's downloads, counted. */
export interface ScenarioCounts {
  roads: number
  waterAreas: number
  riverLines: number
  forests: number
  /** Desert, mangrove and swamp areas. */
  zones: number
  /** Industrial sites' elements, farmland included. */
  industries: number
}

/** The counts each piece gets, in order. */
function countStatements(kinds: CountKinds): ((b: string) => string)[] {
  const out: ((b: string) => string)[] = []
  if (kinds.roads) {
    const classes = mainRoadClasses(kinds.roads.includeSecondary)
    out.push((b) => `way["highway"~"^(${classes})(_link)?$"]${b};out count;`)
  }
  if (kinds.water) {
    out.push((b) => `(${WATER_AREAS.replaceAll('{bbox}', b)});out count;`)
    out.push((b) => `(${RIVER_LINES.replaceAll('{bbox}', b)});out count;`)
  }
  if (kinds.forests) out.push((b) => `${FORESTS.replaceAll('{bbox}', b)}out count;`)
  if (kinds.zones) out.push((b) => `${ZONES.replaceAll('{bbox}', b)}out count;`)
  const industries = kinds.industries && industryStatements(kinds.industries.climate)
  if (industries) out.push((b) => `(${industries.replaceAll('{bbox}', b)});out count;`)
  return out
}

/** One request counting `kinds` in each of `pieces`, piece by piece. */
export function scenarioCountQuery(pieces: readonly QueryBox[], kinds: CountKinds): string {
  const statements = countStatements(kinds)
  return (
    '[out:json][timeout:180];' +
    pieces.map((p) => statements.map((s) => s(bbox(p))).join('')).join('')
  )
}

const FORESTS = '(wr["landuse"="forest"]{bbox};wr["natural"="wood"]{bbox};);'

/**
 * A piece's forests: `landuse=forest` and `natural=wood` ways and multipolygons, with geometry
 * (`body`, so relations keep their members).
 */
export function forestsQuery(piece: QueryBox): string {
  const b = bbox(piece)
  return `[out:json][timeout:180];${FORESTS.replaceAll('{bbox}', b)}out body geom;`
}

/**
 * The desert and rainforest areas besides forests: bare ground for the desert, mangroves and
 * swamps for the rainforest (docs/climate/spec.md, "Sources").
 */
const ZONES =
  '(wr["natural"~"^(desert|sand|dune|bare_rock|scree)$"]{bbox};' +
  'wr["landcover"~"^(sand|bare_ground)$"]{bbox};' +
  'wr["wetland"~"^(mangrove|swamp)$"]{bbox};);'

/** A piece's desert, mangrove and swamp areas, with geometry. */
export function zonesQuery(piece: QueryBox): string {
  return `[out:json][timeout:180];${ZONES.replaceAll('{bbox}', bbox(piece))}out body geom;`
}

/** Mines' tags; their `resource` picks the kind. */
const MINES = ['["landuse"="quarry"]', '["man_made"~"^(mineshaft|adit)$"]', '["industrial"="mine"]']

const RESOURCES: Partial<Record<SiteKind, string[]>> = {
  coal: ['coal', 'lignite'],
  iron_ore: ['iron_ore'],
  copper: ['copper'],
  gold: ['gold'],
  diamonds: ['diamond'],
}

/** `industrial=*` values per kind (mines and oil fields have their own statements). */
const INDUSTRIAL: Partial<Record<SiteKind, string[]>> = {
  refinery: ['refinery'],
  steelworks: ['steelworks'],
  paper_mill: ['paper_mill'],
  printing_works: ['printing'],
  food_plant: ['food_industry', 'slaughterhouse', 'dairy', 'brewery'],
  sawmill: ['sawmill'],
  factory: ['factory'],
}

/** `man_made=works` `product` values per kind. */
const PRODUCTS: Partial<Record<SiteKind, string[]>> = {
  refinery: ['oil', 'fuel', 'petroleum'],
  steelworks: ['steel'],
  paper_mill: ['paper'],
  printing_works: ['printing', 'newspapers'],
  food_plant: ['food', 'dairy', 'meat', 'beer'],
}

/**
 * The statements (with `{bbox}`) for the sites of the kinds that `climate` has, but not forests,
 * which come with the forests download; empty when there are none. The statements may match more
 * than the kinds (a `resource` regex matches within values); `siteKind` sorts the answer.
 */
export function industryStatements(climate: Climate): string {
  const kinds = climateSiteKinds(climate)
  const want = (k: SiteKind) => kinds.includes(k)
  const of = (table: Partial<Record<SiteKind, string[]>>) => kinds.flatMap((k) => table[k] ?? [])
  const out: string[] = []
  const resources = of(RESOURCES)
  if (resources.length) {
    for (const tag of MINES) out.push(`nwr${tag}["resource"~"${resources.join('|')}"]{bbox};`)
  }
  if (want('power_station')) {
    out.push(
      'nwr["power"="plant"]["plant:source"~"coal|lignite|gas|oil|diesel|nuclear|biomass|biogas|waste"]{bbox};',
    )
  }
  if (want('oil_field')) {
    out.push('nwr["man_made"="petroleum_well"]{bbox};')
    out.push('nwr["industrial"~"^(wellsite|well_cluster)$"]{bbox};')
  }
  if (want('offshore_platform')) out.push('nwr["man_made"="offshore_platform"]{bbox};')
  const industrial = of(INDUSTRIAL)
  if (industrial.length) out.push(`nwr["industrial"~"^(${industrial.join('|')})$"]{bbox};`)
  // Every works is a factory where the climate has one; otherwise only those of a wanted product.
  const products = of(PRODUCTS)
  if (want('factory')) out.push('nwr["man_made"="works"]{bbox};')
  else if (products.length)
    out.push(`nwr["man_made"="works"]["product"~"${products.join('|')}"]{bbox};`)
  if (want('sawmill')) out.push('nwr["craft"="sawmill"]{bbox};')
  if (want('farmland')) out.push('wr["landuse"~"^(farmland|farmyard|meadow)$"]{bbox};')
  if (want('orchard') || want('rubber')) out.push('wr["landuse"~"^(orchard|plantation)$"]{bbox};')
  if (want('water_works')) out.push('nwr["man_made"="water_works"]{bbox};')
  return out.join('')
}

/**
 * A piece's industrial sites for `climate`: areas with geometry (`body`, so relations keep their
 * members) and points with their position; null for a climate without any.
 */
export function industriesQuery(piece: QueryBox, climate: Climate): string | null {
  const statements = industryStatements(climate)
  if (!statements) return null
  return `[out:json][timeout:180];(${statements.replaceAll('{bbox}', bbox(piece))});out body geom;`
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
  /** Count the downloads of `kinds` in `pieces`, `COUNT_BATCH` pieces a request. */
  count(
    pieces: readonly QueryBox[],
    kinds: CountKinds,
    opts?: PieceProgress,
  ): Promise<ScenarioCounts>
  /** The box's forest areas, piece by piece. */
  fetchForests(
    pieces: readonly QueryBox[],
    onAreas: (areas: OverpassAreaElement[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** The box's desert, mangrove and swamp areas, piece by piece. */
  fetchZones(
    pieces: readonly QueryBox[],
    onAreas: (areas: OverpassAreaElement[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** The box's industrial sites for `climate`, piece by piece; none for toyland. */
  fetchIndustries(
    pieces: readonly QueryBox[],
    climate: Climate,
    onElements: (elements: IndustryElement[]) => void,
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

export function createScenarioSource(opts: OverpassSourceOptions = {}): ScenarioSource {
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

    async count(pieces, kinds, { onPiece, signal } = {}) {
      const counts: ScenarioCounts = {
        roads: 0,
        waterAreas: 0,
        riverLines: 0,
        forests: 0,
        zones: 0,
        industries: 0,
      }
      const per = countStatements(kinds).length
      if (!per) return counts
      for (let at = 0; at < pieces.length; at += COUNT_BATCH) {
        const batch = pieces.slice(at, at + COUNT_BATCH)
        const json = await overpassJson<{
          elements?: { type: string; tags?: Record<string, string> }[]
          remark?: string
        }>(scenarioCountQuery(batch, kinds), request(COUNT_SOURCE, signal))
        const totals = (json.elements ?? [])
          .filter((e) => e.type === 'count')
          .map((e) => Number(e.tags?.total ?? 0))
        if (totals.length !== batch.length * per || totals.some((n) => !Number.isFinite(n))) {
          throw new FetchError(
            `${COUNT_SOURCE}: the server's counts could not be read.`,
            'invalid',
            COUNT_SOURCE,
          )
        }
        for (let p = 0; p < batch.length; p++) {
          const own = totals.slice(p * per, (p + 1) * per)
          if (kinds.roads) counts.roads += own.shift()!
          if (kinds.water) {
            counts.waterAreas += own.shift()!
            counts.riverLines += own.shift()!
          }
          if (kinds.forests) counts.forests += own.shift()!
          if (kinds.zones) counts.zones += own.shift()!
          if (own.length) counts.industries += own.shift()!
        }
        onPiece?.(Math.min(at + COUNT_BATCH, pieces.length), pieces.length)
      }
      return counts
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

    async fetchZones(pieces, onAreas, { onPiece, signal } = {}) {
      for (let p = 0; p < pieces.length; p++) {
        const json = await overpassJson<{ elements?: OverpassAreaElement[]; remark?: string }>(
          zonesQuery(pieces[p]),
          request(ZONE_SOURCE, signal),
        )
        onAreas(json.elements ?? [])
        onPiece?.(p + 1, pieces.length)
      }
    },

    async fetchIndustries(pieces, climate, onElements, { onPiece, signal } = {}) {
      for (let p = 0; p < pieces.length; p++) {
        const query = industriesQuery(pieces[p], climate)
        if (!query) break
        const json = await overpassJson<{ elements?: IndustryElement[]; remark?: string }>(
          query,
          request(INDUSTRY_SOURCE, signal),
        )
        onElements(json.elements ?? [])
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
