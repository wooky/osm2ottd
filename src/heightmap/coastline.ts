/**
 * Sea/land classification from OSM coastlines.
 *
 * OSM draws every `natural=coastline` way with land on its left and sea on its right. A point's
 * side can therefore be read from the nearest place a coastline crosses the line through it, so
 * ocean polygons never need to be assembled. See docs/heightmap/spec.md, "Classifying from
 * coastlines".
 *
 * Coordinates here are map-tile coordinates: u grows east and v grows south, one unit per map
 * tile, with tile (col, row) centered at (col + 0.5, row + 0.5).
 */
import { lngToX, latToY, type LatLng } from '../geo/mercator'
import type { MapGrid } from './tiles'

/** A point in map-tile coordinates. */
export interface TilePoint {
  u: number
  v: number
}

export type Side = 'sea' | 'land'

/**
 * Project a coastline way into map-tile coordinates. Each point is shifted by a whole turn of
 * longitude if that brings it nearer the box, so ways line up with a box across the antimeridian.
 * (OSM splits coastline ways at 180°, so no segment is broken by this.)
 */
export function wayToTileCoords(grid: MapGrid, way: readonly LatLng[]): TilePoint[] {
  const center = (grid.rect.left + grid.rect.right) / 2
  return way.map(({ lat, lng }) => {
    let x = lngToX(lng)
    if (Math.abs(x + 1 - center) < Math.abs(x - center)) x += 1
    else if (Math.abs(x - 1 - center) < Math.abs(x - center)) x -= 1
    return {
      u: (x - grid.rect.left) / grid.tileWidth,
      v: (latToY(lat) - grid.rect.top) / grid.tileHeight,
    }
  })
}

/** Crossings of one row or column line: positions along it and what lies past each one. */
class Line {
  readonly positions: number[] = []
  /** Whether the sea lies on the far side (east for a row, south for a column). */
  readonly farIsSea: boolean[] = []
  private sorted = true

  add(position: number, farIsSea: boolean) {
    this.positions.push(position)
    this.farIsSea.push(farIsSea)
    this.sorted = false
  }

  /** Sort by position (sea first on ties), so the result doesn't depend on insertion order. */
  sort() {
    if (this.sorted) return
    const order = this.positions.map((_, i) => i)
    order.sort(
      (a, b) =>
        this.positions[a] - this.positions[b] ||
        Number(this.farIsSea[b]) - Number(this.farIsSea[a]),
    )
    const positions = order.map((i) => this.positions[i])
    const farIsSea = order.map((i) => this.farIsSea[i])
    for (let i = 0; i < order.length; i++) {
      this.positions[i] = positions[i]
      this.farIsSea[i] = farIsSea[i]
    }
    this.sorted = true
  }

  get length() {
    return this.positions.length
  }
}

/**
 * Where coastlines cross the lines through the map's tile centers. Keeps only the crossings, not
 * the segments, so each downloaded piece of coastline can be added and then dropped.
 */
export class CrossingIndex {
  readonly rows: Line[]
  readonly columns: Line[]

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.rows = Array.from({ length: height }, () => new Line())
    this.columns = Array.from({ length: width }, () => new Line())
  }

  /** Add one coastline way, in map-tile coordinates and in OSM order. */
  addWay(way: readonly TilePoint[]) {
    for (let i = 1; i < way.length; i++) this.addSegment(way[i - 1], way[i])
  }

  private addSegment(a: TilePoint, b: TilePoint) {
    // Row lines v = r + 0.5, crossed with a half-open rule so a vertex on a line counts once and a
    // segment lying along a line doesn't count.
    const firstRow = Math.max(0, Math.ceil(Math.min(a.v, b.v) - 0.5))
    const lastRow = Math.min(this.height - 1, Math.floor(Math.max(a.v, b.v) - 0.5))
    for (let r = firstRow; r <= lastRow; r++) {
      const v = r + 0.5
      if (a.v <= v === b.v <= v) continue
      const u = a.u + ((v - a.v) * (b.u - a.u)) / (b.v - a.v)
      // Heading north (v decreasing): land on the left = west, so the sea is east.
      this.rows[r].add(u, b.v < a.v)
    }
    const firstCol = Math.max(0, Math.ceil(Math.min(a.u, b.u) - 0.5))
    const lastCol = Math.min(this.width - 1, Math.floor(Math.max(a.u, b.u) - 0.5))
    for (let c = firstCol; c <= lastCol; c++) {
      const u = c + 0.5
      if (a.u <= u === b.u <= u) continue
      const v = a.v + ((u - a.u) * (b.v - a.v)) / (b.u - a.u)
      // Heading east: land on the left = north, so the sea is south.
      this.columns[c].add(v, b.u > a.u)
    }
  }

  /** True if no coastline crosses any row or column line. */
  get empty(): boolean {
    return this.rows.every((l) => l.length === 0) && this.columns.every((l) => l.length === 0)
  }
}

/** The side of each point along a line, from its crossings; null where the line has none. */
function classifyLine(line: Line, count: number): boolean[] | null {
  if (line.length === 0) return null
  line.sort()
  const out: boolean[] = []
  let next = 0 // index of the first crossing beyond the current point
  for (let i = 0; i < count; i++) {
    const at = i + 0.5
    while (next < line.length && line.positions[next] <= at) next++
    out.push(next > 0 ? line.farIsSea[next - 1] : !line.farIsSea[0])
  }
  return out
}

/**
 * Classify every map tile as sea (1) or land (0), row-major. Returns null if no coastline crosses
 * any row or column, in which case the whole box is one side (see `resolveUniformSide`).
 */
export function seaMask(index: CrossingIndex): Uint8Array | null {
  const { width, height } = index
  const sea = new Uint8Array(width * height)
  const known = new Uint8Array(width * height)

  // 1. Along rows.
  for (let r = 0; r < height; r++) {
    const sides = classifyLine(index.rows[r], width)
    if (!sides) continue
    for (let c = 0; c < width; c++) {
      sea[r * width + c] = sides[c] ? 1 : 0
      known[r * width + c] = 1
    }
  }
  // 2. Rows without crossings, along columns.
  for (let c = 0; c < width; c++) {
    const sides = classifyLine(index.columns[c], height)
    if (!sides) continue
    for (let r = 0; r < height; r++) {
      const k = r * width + c
      if (known[k]) continue
      sea[k] = sides[r] ? 1 : 0
      known[k] = 1
    }
  }
  // 3. A line without crossings is uniform: take any classified tile in the row, else the column.
  const rowValue = new Int8Array(height).fill(-1)
  const colValue = new Int8Array(width).fill(-1)
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const k = r * width + c
      if (!known[k]) continue
      if (rowValue[r] < 0) rowValue[r] = sea[k]
      if (colValue[c] < 0) colValue[c] = sea[k]
    }
  }
  let anyKnown = false
  for (let k = 0; k < known.length; k++) {
    if (known[k]) {
      anyKnown = true
      continue
    }
    const c = k % width
    const r = (k - c) / width
    const value = rowValue[r] >= 0 ? rowValue[r] : colValue[c]
    if (value < 0) continue
    sea[k] = value
    known[k] = 1
  }
  if (!anyKnown) return null
  // After step 3 every tile is known: a tile left over would need a row and a column without
  // crossings and no classified tile in either, which only happens when nothing is classified.
  return sea
}

/** z-component of a × b, in y-down coordinates: negative when b turns left from a. */
function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx
}

/** Side of `p` relative to the infinite line through segment a → b. Land on the left. */
function sideOfSegment(a: TilePoint, b: TilePoint, p: TilePoint): Side {
  return cross(b.u - a.u, b.v - a.v, p.u - a.u, p.v - a.v) < 0 ? 'land' : 'sea'
}

/**
 * The side of `p` relative to the nearest coastline segment among `ways` (each in OSM order).
 * When the nearest point is a vertex joining two segments, the turn there decides: after a left
 * turn the land is the region left of both segments, after a right turn left of either.
 * Returns null if there are no segments.
 */
export function sideOfNearest(ways: readonly (readonly TilePoint[])[], p: TilePoint): Side | null {
  let best = Infinity
  let bestSide: Side | null = null
  let bestVertex: TilePoint | null = null
  for (const way of ways) {
    for (let i = 1; i < way.length; i++) {
      const a = way[i - 1]
      const b = way[i]
      const du = b.u - a.u
      const dv = b.v - a.v
      const len2 = du * du + dv * dv
      const t = len2 === 0 ? 0 : ((p.u - a.u) * du + (p.v - a.v) * dv) / len2
      const tc = Math.max(0, Math.min(1, t))
      const d = Math.hypot(p.u - (a.u + tc * du), p.v - (a.v + tc * dv))
      if (d < best) {
        best = d
        bestSide = sideOfSegment(a, b, p)
        bestVertex = tc === 0 ? a : tc === 1 ? b : null
      }
    }
  }
  if (!bestVertex) return bestSide

  // Nearest to a vertex: find the segments entering and leaving it, in any way.
  const v = bestVertex
  const same = (q: TilePoint) => q.u === v.u && q.v === v.v
  let incoming: [TilePoint, TilePoint] | null = null
  let outgoing: [TilePoint, TilePoint] | null = null
  for (const way of ways) {
    for (let i = 1; i < way.length; i++) {
      if (!incoming && same(way[i]) && !same(way[i - 1])) incoming = [way[i - 1], way[i]]
      if (!outgoing && same(way[i - 1]) && !same(way[i])) outgoing = [way[i - 1], way[i]]
    }
  }
  if (!incoming || !outgoing) return bestSide
  const s1 = sideOfSegment(incoming[0], incoming[1], p)
  const s2 = sideOfSegment(outgoing[0], outgoing[1], p)
  if (s1 === s2) return s1
  const turn = cross(
    incoming[1].u - incoming[0].u,
    incoming[1].v - incoming[0].v,
    outgoing[1].u - outgoing[0].u,
    outgoing[1].v - outgoing[0].v,
  )
  // Left turn: land only if left of both; right turn: land if left of either.
  return turn < 0 ? 'sea' : 'land'
}

/** Radii (metres) searched for a nearest coastline when none crosses the box. */
export const NEAREST_COASTLINE_RADII_M = [20_000, 200_000] as const

/** Below this elevation at the center, a box with no coastline anywhere near is open ocean. */
export const OPEN_OCEAN_DEPTH_M = -200

/**
 * The side of a box that no coastline crosses (spec step 4): land if the mean elevation is above
 * 0 m; otherwise the side of the nearest coastline within 20 km, then 200 km; otherwise sea if the
 * center is deeper than −200 m. `nearestCoastline(radius)` returns the coastline ways within
 * `radius` metres of the box center, in map-tile coordinates.
 */
export async function resolveUniformSide(opts: {
  meanElevation: number
  centerElevation: number
  center: TilePoint
  nearestCoastline: (radiusM: number) => Promise<TilePoint[][]>
}): Promise<Side> {
  if (opts.meanElevation > 0) return 'land'
  for (const radius of NEAREST_COASTLINE_RADII_M) {
    const side = sideOfNearest(await opts.nearestCoastline(radius), opts.center)
    if (side) return side
  }
  return opts.centerElevation < OPEN_OCEAN_DEPTH_M ? 'sea' : 'land'
}
