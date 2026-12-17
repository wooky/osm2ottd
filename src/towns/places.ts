/**
 * OSM places to settlements: which places become towns, where they are on the map, and their
 * names as OpenTTD will show them (see docs/towns/spec.md, "Places").
 */
import { latToY, lngToX, type Point } from '../geo/mercator'
import type { MapGrid } from '../heightmap/tiles'

export type PlaceType = 'city' | 'town' | 'village'
export type OsmType = 'node' | 'way' | 'relation'

/** OpenTTD's limit on a town name, in Unicode code points (`MAX_LENGTH_TOWN_NAME_CHARS` − 1). */
export const MAX_NAME_LENGTH = 31
/** A long name is cut at a word boundary only if one is within this many code points of the cut. */
export const WORD_BOUNDARY_WINDOW = 8
/**
 * A node and an area with the same name and type are taken for the same place when their
 * centres are within this many metres. Farther apart, they are two places that share a name.
 */
export const SAME_PLACE_METRES = 20_000

export interface Place {
  type: PlaceType
  osmType: OsmType
  osmId: number
  /** The name as OpenTTD will show it: chosen per the names option and fitted to 31 code points. */
  name: string
  /** The map tile the place is on; col 0 is west, row 0 is north. */
  col: number
  row: number
  /** The place's position in normalized Mercator space, unwrapped like the grid's rect. */
  point: Point
}

export interface PlaceOptions {
  includeVillages: boolean
  englishNames: boolean
}

/** The parts of an Overpass element that `out tags center` returns. */
export interface OverpassPlaceElement {
  type: string
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  tags?: Record<string, string>
}

export interface OverpassPlaces {
  elements: OverpassPlaceElement[]
}

const TYPE_RANK: Record<PlaceType, number> = { city: 0, town: 1, village: 2 }
const OSM_TYPE_RANK: Record<OsmType, number> = { node: 0, way: 1, relation: 2 }
const ENGLISH_KEYS = ['name:en', 'int_name', 'name:latin', 'name'] as const

/**
 * The name to show for a place's tags, or undefined if it has none. Native names use `name`;
 * English names prefer `name:en`, then `int_name`, then `name:latin`, then `name`. A place
 * tagged only with one of those other keys keeps it as its native name too, rather than being
 * dropped as nameless.
 */
export function chooseName(tags: Record<string, string>, english: boolean): string | undefined {
  const keys = english ? ENGLISH_KEYS : (['name', ...ENGLISH_KEYS.slice(0, 3)] as const)
  for (const key of keys) {
    const value = tags[key]?.trim()
    if (value) return value
  }
  return undefined
}

const TRAILING = /[\s\p{P}]+$/u

/**
 * `name` fitted to `max` code points (31 by default, as OpenTTD counts them). A longer name is cut
 * at a word boundary if one falls within the last 8 code points kept, and loses any trailing
 * spaces and punctuation.
 */
export function fitName(name: string, max = MAX_NAME_LENGTH): string {
  const chars = Array.from(name.trim())
  if (chars.length <= max) return chars.join('')
  let end = max
  for (let i = max; i >= max - WORD_BOUNDARY_WINDOW && i > 0; i--) {
    if (/\s/u.test(chars[i])) {
      end = i
      break
    }
  }
  const cut = chars.slice(0, end).join('').replace(TRAILING, '')
  return cut || chars.slice(0, max).join('').trim()
}

/**
 * Names made unique in the given (founding) order: a name already used gets ` 2`, ` 3` and so on,
 * with the name cut further when needed to stay within 31 code points.
 */
export function uniqueNames(towns: readonly { name: string }[]): string[] {
  const used = new Set<string>()
  return towns.map(({ name }) => {
    let result = name
    for (let n = 2; used.has(result); n++) {
      const suffix = ` ${n}`
      result = fitName(name, MAX_NAME_LENGTH - suffix.length) + suffix
    }
    used.add(result)
    return result
  })
}

function placeType(tags: Record<string, string>, includeVillages: boolean): PlaceType | undefined {
  const place = tags.place
  if (place === 'city' || place === 'town') return place
  if (place === 'village' && includeVillages) return place
  return undefined
}

function isOsmType(t: string): t is OsmType {
  return t === 'node' || t === 'way' || t === 'relation'
}

/** Great-circle distance in metres. */
function metresBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6_371_008 * Math.asin(Math.min(1, Math.sqrt(h)))
}

function compareIds(a: Place, b: Place): number {
  return OSM_TYPE_RANK[a.osmType] - OSM_TYPE_RANK[b.osmType] || a.osmId - b.osmId
}

/**
 * The settlements in an Overpass `place` response that fall inside the grid's box: cities,
 * towns and, if included, villages, each with a name. Ways and relations are placed at their
 * centre. A node and an area of the same type and name within 20 km are one place, and the node
 * wins. The result is sorted by OSM type and id, whatever order the response came in.
 */
export function parsePlaces(json: OverpassPlaces, grid: MapGrid, options: PlaceOptions): Place[] {
  const { rect } = grid
  const found: Place[] = []
  const where = new Map<Place, { lat: number; lon: number }>()
  for (const e of json.elements) {
    if (!isOsmType(e.type) || !e.tags) continue
    const type = placeType(e.tags, options.includeVillages)
    if (!type) continue
    const at = e.type === 'node' ? { lat: e.lat, lon: e.lon } : e.center
    if (at?.lat === undefined || at.lon === undefined) continue
    const chosen = chooseName(e.tags, options.englishNames)
    if (!chosen) continue
    // Overpass gives longitudes in [-180, 180]; the grid's may run past 180 (antimeridian).
    const lngX = lngToX(at.lon)
    const x = lngX - Math.floor(lngX - rect.left)
    const y = latToY(at.lat)
    if (x >= rect.right || y < rect.top || y >= rect.bottom) continue
    const col = Math.min(grid.width - 1, Math.floor((x - rect.left) / grid.tileWidth))
    const row = Math.min(grid.height - 1, Math.floor((y - rect.top) / grid.tileHeight))
    found.push({
      type,
      osmType: e.type,
      osmId: e.id,
      name: fitName(chosen),
      col,
      row,
      point: { x, y },
    })
    where.set(found[found.length - 1], { lat: at.lat, lon: at.lon })
  }

  const nodes = new Map<string, Place[]>()
  for (const p of found) {
    if (p.osmType !== 'node') continue
    const key = `${p.type}\u0000${p.name}`
    nodes.set(key, [...(nodes.get(key) ?? []), p])
  }
  const kept = found.filter(
    (p) =>
      p.osmType === 'node' ||
      !nodes
        .get(`${p.type}\u0000${p.name}`)
        ?.some((n) => metresBetween(where.get(n)!, where.get(p)!) <= SAME_PLACE_METRES),
  )

  return kept.sort(compareIds)
}

/** Founding-order tie-break for places of equal population: type, then name, then OSM id. */
export function comparePlaces(a: Place, b: Place): number {
  return (
    TYPE_RANK[a.type] - TYPE_RANK[b.type] ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
    compareIds(a, b)
  )
}
