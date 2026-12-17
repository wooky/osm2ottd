/**
 * Land use to town tiles, the lighter alternative to buildings for large boxes
 * (docs/towns/spec.md, "Land use"): a tile whose centre lies inside a `residential` area is a
 * houses tile, inside `commercial` or `retail` a flats tile.
 *
 * Areas come from Overpass `out geom`: ways with their points, and multipolygon relations with
 * their member ways' points. Inside-tests use the even-odd rule over all of an area's segments,
 * so a multipolygon's outer and inner rings work without assembling them, whichever way they are
 * split over member ways.
 */
import { latToY, lngToX } from '../geo/mercator'
import type { MapGrid } from '../heightmap/tiles'
import { FLATS, HOUSES, type TileDensity } from './tiles'

/** The parts of an Overpass element that `out geom` returns. */
export interface OverpassLandUseElement {
  type: string
  id: number
  tags?: Record<string, string>
  geometry?: ({ lat: number; lon: number } | null)[]
  members?: {
    type: string
    role?: string
    geometry?: ({ lat: number; lon: number } | null)[]
  }[]
}

export interface OverpassLandUse {
  elements: OverpassLandUseElement[]
}

/** The tile density a `landuse=*` value stands for, or undefined if it isn't one of ours. */
export function landUseDensity(value: string | undefined): TileDensity | undefined {
  if (value === 'residential') return HOUSES
  if (value === 'commercial' || value === 'retail') return FLATS
  return undefined
}

type Line = { x: number; y: number }[]

/**
 * A member way's points in the grid's Mercator space, split where Overpass left a gap (`null`).
 * Longitudes are unwrapped point to point, so a way across the antimeridian stays in one piece,
 * then shifted by whole turns to lie nearest the box.
 */
function lines(
  geometry: ({ lat: number; lon: number } | null)[] | undefined,
  grid: MapGrid,
): Line[] {
  const out: Line[] = []
  let line: Line = []
  for (const p of geometry ?? []) {
    if (!p) {
      if (line.length > 1) out.push(line)
      line = []
      continue
    }
    let x = lngToX(p.lon)
    const prev = line[line.length - 1]
    if (prev) x -= Math.round(x - prev.x)
    line.push({ x, y: latToY(p.lat) })
  }
  if (line.length > 1) out.push(line)
  const middle = (grid.rect.left + grid.rect.right) / 2
  for (const l of out) {
    const shift = Math.round(middle - l[0].x)
    if (shift) for (const p of l) p.x += shift
  }
  return out
}

/** The lines of an area: a way's own points, closed; a multipolygon's member ways. */
function areaLines(e: OverpassLandUseElement, grid: MapGrid): Line[] {
  if (e.type === 'way') {
    return lines(e.geometry, grid).map((l) => {
      const [first, last] = [l[0], l[l.length - 1]]
      return first.x === last.x && first.y === last.y ? l : [...l, first]
    })
  }
  if (e.type === 'relation' && e.tags?.type === 'multipolygon') {
    return (e.members ?? []).filter((m) => m.type === 'way').flatMap((m) => lines(m.geometry, grid))
  }
  return []
}

/**
 * Fill one area into `out` with `density`, keeping the larger value where tiles are already set.
 * For each row of tile centres, the area's segments are crossed with the row's line and the
 * stretches between pairs of crossings are filled (even-odd rule).
 */
function fillArea(out: Uint8Array, area: Line[], density: TileDensity, grid: MapGrid) {
  const { rect, width, height, tileWidth, tileHeight } = grid
  const crossings = new Map<number, number[]>()
  for (const line of area) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]
      const b = line[i]
      if (a.y === b.y) continue
      const [lo, hi] = a.y < b.y ? [a, b] : [b, a]
      // Rows whose centre y lies in [lo.y, hi.y): each vertex counts once between its segments.
      const first = Math.max(0, Math.ceil((lo.y - rect.top) / tileHeight - 0.5))
      const last = Math.min(height - 1, Math.ceil((hi.y - rect.top) / tileHeight - 0.5) - 1)
      for (let row = first; row <= last; row++) {
        const y = rect.top + (row + 0.5) * tileHeight
        const x = lo.x + ((y - lo.y) / (hi.y - lo.y)) * (hi.x - lo.x)
        const xs = crossings.get(row)
        if (xs) xs.push(x)
        else crossings.set(row, [x])
      }
    }
  }
  for (const [row, xs] of crossings) {
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      // Columns whose centre x lies in [xs[k], xs[k + 1]).
      const from = Math.max(0, Math.ceil((xs[k] - rect.left) / tileWidth - 0.5))
      const to = Math.min(width - 1, Math.ceil((xs[k + 1] - rect.left) / tileWidth - 0.5) - 1)
      for (let col = from; col <= to; col++) {
        const i = row * width + col
        if (out[i] < density) out[i] = density
      }
    }
  }
}

/**
 * The town tiles from one Overpass land-use response, added to `out` (one byte per tile, as
 * `classifyTiles` returns). Pieces of a large box can be added one after another into the same
 * array; an area that comes in two pieces is filled twice, to the same result. Where areas
 * overlap, flats win over houses.
 */
export function landUseTiles(
  json: OverpassLandUse,
  grid: MapGrid,
  out: Uint8Array = new Uint8Array(grid.width * grid.height),
): Uint8Array {
  for (const e of json.elements) {
    const density = landUseDensity(e.tags?.landuse)
    if (density === undefined) continue
    const area = areaLines(e, grid)
    if (area.length) fillArea(out, area, density, grid)
  }
  return out
}
