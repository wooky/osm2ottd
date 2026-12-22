/**
 * Which downloaded elements a run keeps (docs/caching/spec.md, "Clipping to the box"). Cells
 * overhang the box and an element can come in more than one cell, so the run keeps an element
 * by where it is, never by which cell it came in: the same elements whatever was cached.
 *
 * Areas are `Bounds` with longitudes unwrapped like the box's (`west < east`, either may be beyond
 * ±180); OSM positions are within [-180, 180], so they are tried in each world copy.
 */
import type { Bounds } from '../geo/mercator'
import type { OverpassAreaElement, OverpassPoint } from '../geo/raster'
import { cellBounds, wrapLon, type Cell } from './cells'

/** The world copies a longitude is tried in. */
const SHIFTS = [0, 360, -360]

/** Whether a point lies in `area`, edges included. */
export function pointIn(area: Bounds, lat: number, lon: number): boolean {
  if (lat < area.south || lat > area.north) return false
  return SHIFTS.some((s) => lon + s >= area.west && lon + s <= area.east)
}

/** Whether two bounds meet, edges included; `b`'s longitudes are within [-180, 180]. */
export function boundsMeet(area: Bounds, b: Bounds): boolean {
  if (b.north < area.south || b.south > area.north) return false
  return SHIFTS.some((s) => b.east + s >= area.west && b.west + s <= area.east)
}

/** An element as Overpass gives it: with geometry, or a node's position, or a centre. */
export interface ClipElement extends OverpassAreaElement {
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
}

/** The bounds of an element's own geometry and its members', or null if it has none. */
export function elementBounds(e: ClipElement): Bounds | null {
  let south = Infinity
  let north = -Infinity
  let west = Infinity
  let east = -Infinity
  const add = (p: OverpassPoint) => {
    if (!p) return
    south = Math.min(south, p.lat)
    north = Math.max(north, p.lat)
    west = Math.min(west, p.lon)
    east = Math.max(east, p.lon)
  }
  e.geometry?.forEach(add)
  for (const m of e.members ?? []) m.geometry?.forEach(add)
  return south <= north ? { south, north, west, east } : null
}

/**
 * Whether the run keeps an element for `area`: a way or relation with geometry when its bounds
 * meet the area; otherwise a node or a centre when it lies in the area. An element with neither
 * is dropped.
 */
export function elementIn(area: Bounds, e: ClipElement): boolean {
  const b = elementBounds(e)
  if (b) return boundsMeet(area, b)
  const p = e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : e.center
  return p ? pointIn(area, p.lat, p.lon) : false
}

/**
 * Whether a CSV row's centre lies in the cell it came in, without the cell's north and east
 * edges, so a building in two cells' answers is counted once.
 */
export function rowInCell(cell: Cell, lat: number, lon: number): boolean {
  const b = cellBounds(cell)
  const x = wrapLon(lon)
  return lat >= b.south && lat < b.north && x >= b.west && x < b.east
}
