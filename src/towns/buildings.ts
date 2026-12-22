/**
 * OSM buildings to per-tile counts: what kind of building each is, how tall, and the counters
 * that add them up tile by tile (docs/towns/spec.md, "Town tiles").
 *
 * Buildings arrive as Overpass CSV, piece by piece; each piece is parsed line by line into the
 * counters and dropped, so memory depends on the map size, not on how many buildings there are.
 */
import type { MapGrid } from '../heightmap/tiles'
import { gridPoint, tileIndexAt } from './grid'
import { MID_LEVELS, MID_METRES, TALL_LEVELS, TALL_METRES } from './tuning'

export type BuildingKind = 'town' | 'not-town' | 'industry' | 'untyped'
export type HeightClass = 'tall' | 'mid' | 'low' | 'unknown'

const TOWN = new Set([
  'house',
  'detached',
  'semidetached_house',
  'terrace',
  'bungalow',
  'residential',
  'apartments',
  'dormitory',
  'commercial',
  'retail',
  'supermarket',
  'office',
  'hotel',
  'school',
  'kindergarten',
  'college',
  'university',
  'hospital',
  'civic',
  'public',
  'government',
  'townhall',
  'train_station',
  'church',
  'chapel',
  'cathedral',
  'mosque',
  'temple',
  'synagogue',
  'shrine',
])

const NOT_TOWN = new Set([
  'garage',
  'garages',
  'carport',
  'shed',
  'hut',
  'cabin',
  'roof',
  'outbuilding',
  'allotment_house',
  'boathouse',
  'houseboat',
  'static_caravan',
  'farm_auxiliary',
  'barn',
  'stable',
  'cowshed',
  'greenhouse',
  'farm',
  'construction',
  'ruins',
  'wall',
  'bunker',
  'container',
  'tent',
  'toilets',
  'transformer_tower',
])

const INDUSTRY = new Set([
  'industrial',
  'warehouse',
  'manufacture',
  'service',
  'hangar',
  'depot',
  'storage_tank',
  'silo',
])

/** Town building types that are usually mid-rise when they carry no height tags. */
const USUALLY_MID = new Set([
  'apartments',
  'dormitory',
  'terrace',
  'commercial',
  'retail',
  'office',
  'hotel',
])

/** The kind of a `building=*` value: `yes` and any value not listed are untyped. */
export function buildingKind(value: string): BuildingKind {
  if (TOWN.has(value)) return 'town'
  if (NOT_TOWN.has(value)) return 'not-town'
  if (INDUSTRY.has(value)) return 'industry'
  return 'untyped'
}

/** A non-negative number, optionally followed by `m` for heights; anything else is missing. */
function tagNumber(value: string | undefined, unit: boolean): number | undefined {
  if (!value) return undefined
  const match = (unit ? /^\s*(\d+(?:\.\d+)?)\s*m?\s*$/ : /^\s*(\d+(?:\.\d+)?)\s*$/).exec(value)
  return match ? Number(match[1]) : undefined
}

/**
 * How tall a building is, from `building:levels`, else `height`, else (for buildings with
 * neither) the types that are usually mid-rise. Invalid numbers count as missing tags.
 */
export function heightClass(
  levels: string | undefined,
  height: string | undefined,
  value: string,
): HeightClass {
  const l = tagNumber(levels, false)
  if (l !== undefined) return l >= TALL_LEVELS ? 'tall' : l >= MID_LEVELS ? 'mid' : 'low'
  const h = tagNumber(height, true)
  if (h !== undefined) return h >= TALL_METRES ? 'tall' : h >= MID_METRES ? 'mid' : 'low'
  return USUALLY_MID.has(value) ? 'mid' : 'unknown'
}

const MAX_COUNT = 0xffff

/**
 * Per map tile (index `row * width + col`), five saturating counters:
 *
 * - `town`: town buildings, plus untyped buildings tagged mid-rise or tall (a building of three
 *   or more storeys is almost always housing, shops or offices);
 * - `other`: not-town and industry buildings (both only lower a tile's town share);
 * - `untyped`: the other untyped buildings;
 * - `tall`, `mid`: how many of the `town` buildings are tall, and mid-rise.
 *
 * So every `town` building has a known height class or a town type: it is a "known-height" town
 * building in the spec's sense.
 */
/** A query piece in degrees, longitudes in [-180, 180]. */
export interface PieceBounds {
  south: number
  west: number
  north: number
  east: number
}

export class TileCounts {
  readonly town: Uint16Array
  readonly other: Uint16Array
  readonly untyped: Uint16Array
  readonly tall: Uint16Array
  readonly mid: Uint16Array

  constructor(readonly grid: MapGrid) {
    const n = grid.width * grid.height
    this.town = new Uint16Array(n)
    this.other = new Uint16Array(n)
    this.untyped = new Uint16Array(n)
    this.tall = new Uint16Array(n)
    this.mid = new Uint16Array(n)
  }

  /** Count one building in tile `index`. */
  add(index: number, kind: BuildingKind, height: HeightClass) {
    if (kind === 'not-town' || kind === 'industry') return bump(this.other, index)
    if (kind === 'untyped' && height !== 'tall' && height !== 'mid')
      return bump(this.untyped, index)
    bump(this.town, index)
    if (height === 'tall') bump(this.tall, index)
    else if (height === 'mid') bump(this.mid, index)
  }

  /**
   * Count one piece of Overpass CSV: tab-separated latitude, longitude, `building`,
   * `building:levels` and `height`, one building per line, no header. Lines without a valid
   * position, and buildings outside the box, are skipped. Returns how many buildings were counted.
   *
   * With `piece` (a cell), only buildings whose centre lies in it count (latitude in
   * [south, north), longitude in [west, east), as cells hold their south and west edges):
   * Overpass returns every building that touches a cell, so one across a cell border arrives
   * twice, and this counts it once.
   */
  addCsv(text: string, piece?: PieceBounds): number {
    let counted = 0
    let start = 0
    while (start < text.length) {
      let end = text.indexOf('\n', start)
      if (end < 0) end = text.length
      const line = text.slice(start, text.charCodeAt(end - 1) === 13 ? end - 1 : end)
      start = end + 1
      const f = line.split('\t')
      if (f.length < 3) continue
      const lat = parseFloat(f[0])
      const lon = parseFloat(f[1])
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) continue
      if (
        piece &&
        (lat < piece.south || lat >= piece.north || lon < piece.west || lon >= piece.east)
      )
        continue
      const index = tileIndexAt(this.grid, gridPoint(this.grid, lat, lon))
      if (index < 0) continue
      const value = f[2].trim()
      this.add(index, buildingKind(value), heightClass(f[3], f[4], value))
      counted++
    }
    return counted
  }
}

function bump(counter: Uint16Array, index: number) {
  if (counter[index] < MAX_COUNT) counter[index]++
}
