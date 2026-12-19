/**
 * OSM geometry onto the map's grid of cells: areas to the cells whose centres they cover, and
 * lines to 4-connected paths of cells. Used by the town JSON step's land use and by the
 * scenario's water, roads and forests.
 *
 * Geometry comes from Overpass `out geom`: ways with their points, and multipolygon relations with
 * their member ways' points. Inside-tests use the even-odd rule over all of an area's segments,
 * so a multipolygon's outer and inner rings work without assembling them, whichever way they are
 * split over member ways.
 */
import type { MapGrid } from '../heightmap/tiles'
import { latToY, lngToX } from './mercator'

/** A point of an Overpass geometry; `null` where Overpass left a gap. */
export type OverpassPoint = { lat: number; lon: number } | null

/** The parts of an Overpass area element that `out geom` returns. */
export interface OverpassAreaElement {
  type: string
  id: number
  tags?: Record<string, string>
  geometry?: OverpassPoint[]
  members?: {
    type: string
    role?: string
    geometry?: OverpassPoint[]
  }[]
}

/** A polyline in normalized Web Mercator space. */
export type Line = { x: number; y: number }[]

/**
 * A way's points in the grid's Mercator space, split where Overpass left a gap (`null`).
 * Longitudes are unwrapped point to point, so a way across the antimeridian stays in one piece,
 * then shifted by whole turns to lie nearest the box.
 */
export function geometryLines(geometry: OverpassPoint[] | undefined, grid: MapGrid): Line[] {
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
export function areaLines(e: OverpassAreaElement, grid: MapGrid): Line[] {
  if (e.type === 'way') {
    return geometryLines(e.geometry, grid).map((l) => {
      const [first, last] = [l[0], l[l.length - 1]]
      return first.x === last.x && first.y === last.y ? l : [...l, first]
    })
  }
  if (e.type === 'relation' && e.tags?.type === 'multipolygon') {
    return (e.members ?? [])
      .filter((m) => m.type === 'way')
      .flatMap((m) => geometryLines(m.geometry, grid))
  }
  return []
}

/**
 * Calls `fill(cell)` (`row * width + col`) for every cell whose centre lies inside the area.
 * For each row of cell centres, the area's segments are crossed with the row's line and the
 * stretches between pairs of crossings are filled (even-odd rule). A cell may be filled more than
 * once if the area's rings overlap themselves.
 */
export function fillArea(area: Line[], grid: MapGrid, fill: (cell: number) => void): void {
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
      for (let col = from; col <= to; col++) fill(row * width + col)
    }
  }
}

/** Crossings closer than this, in units of a segment's length, count as one: a corner. */
const TIE = 1e-9

/** A cell as (column, row); either may lie outside the grid. */
export type Cell = readonly [col: number, row: number]

/**
 * The cells a polyline passes through, in its direction, as a 4-connected path: consecutive cells
 * share a side, so where the line crosses a corner (or steps diagonally) the path takes two
 * cells, always the one along the column first. Cells outside the grid are included, so the
 * caller decides how to cut the path at the edge. Consecutive repeats are dropped.
 */
export function lineCells(line: Line, grid: MapGrid): Cell[] {
  const { rect, tileWidth, tileHeight } = grid
  const out: Cell[] = []
  const push = (c: number, r: number) => {
    const last = out[out.length - 1]
    if (!last || last[0] !== c || last[1] !== r) out.push([c, r])
  }
  for (let i = 0; i < line.length; i++) {
    const u1 = (line[i].x - rect.left) / tileWidth
    const v1 = (line[i].y - rect.top) / tileHeight
    if (i === 0) {
      push(Math.floor(u1), Math.floor(v1))
      continue
    }
    const u0 = (line[i - 1].x - rect.left) / tileWidth
    const v0 = (line[i - 1].y - rect.top) / tileHeight
    // Amanatides and Woo's grid walk from the cell of (u0, v0) to the cell of (u1, v1).
    let c = Math.floor(u0)
    let r = Math.floor(v0)
    const c1 = Math.floor(u1)
    const r1 = Math.floor(v1)
    const du = u1 - u0
    const dv = v1 - v0
    const stepC = du > 0 ? 1 : -1
    const stepR = dv > 0 ? 1 : -1
    const tDeltaC = du !== 0 ? Math.abs(1 / du) : Infinity
    const tDeltaR = dv !== 0 ? Math.abs(1 / dv) : Infinity
    let tMaxC = du !== 0 ? (du > 0 ? c + 1 - u0 : u0 - c) * tDeltaC : Infinity
    let tMaxR = dv !== 0 ? (dv > 0 ? r + 1 - v0 : v0 - r) * tDeltaR : Infinity
    push(c, r)
    // Bounded by the number of cell sides between the ends.
    for (let n = Math.abs(c1 - c) + Math.abs(r1 - r); n > 0; n--) {
      // Ties (a corner) go along the column first; the tolerance keeps rounding from deciding.
      if (tMaxC <= tMaxR + TIE) {
        c += stepC
        tMaxC += tDeltaC
      } else {
        r += stepR
        tMaxR += tDeltaR
      }
      push(c, r)
    }
  }
  return out
}
