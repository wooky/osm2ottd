/**
 * The fixed world grid of cells that every Overpass download is cut into (docs/caching/spec.md,
 * "Cells"). A cell of level k is 2^-k degrees on each side and lines up with whole multiples of
 * its size; each cell holds exactly its four cells of the next level, so the cells form a
 * quadtree under the 1° cells of level 0.
 *
 * A cell holds its south and west edges but not its north and east ones, so every point is in
 * exactly one cell of a level. Longitudes are wrapped to [-180, 180) for cells.
 */
import { MAX_LAT, type Bounds } from '../geo/mercator'
import { CELL_BOX_SHARE, FINEST_BOX_LEVEL } from './tuning'

/** Cell (i, j) of `level` runs from latitude i·2^-level and longitude j·2^-level. */
export interface Cell {
  level: number
  i: number
  j: number
}

/** A cell's side in degrees. */
export const cellSize = (level: number) => 2 ** -level

/** A cell's edges in degrees. */
export function cellBounds(cell: Cell): Bounds {
  const s = cellSize(cell.level)
  return { south: cell.i * s, north: (cell.i + 1) * s, west: cell.j * s, east: (cell.j + 1) * s }
}

/** A longitude wrapped to [-180, 180). */
export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180
}

/** The cell of `level` holding a point. */
export function cellAt(level: number, lat: number, lon: number): Cell {
  const n = 2 ** level
  return { level, i: Math.floor(lat * n), j: Math.floor(wrapLon(lon) * n) }
}

/**
 * A cell's name: its level-0 cell's south-west corner in whole degrees, a slash, then one digit
 * per level below (0 north-west, 1 north-east, 2 south-west, 3 south-east), e.g. `52,5/0312`. A
 * cell's name is a prefix of the names of the cells inside it, and of no others.
 */
export function cellName(cell: Cell): string {
  let digits = ''
  for (let k = 1; k <= cell.level; k++) {
    const shift = cell.level - k
    const north = (cell.i >> shift) & 1
    const east = (cell.j >> shift) & 1
    digits += String((north ? 0 : 2) + east)
  }
  return `${cell.i >> cell.level},${cell.j >> cell.level}/${digits}`
}

const NAME = /^(-?\d+),(-?\d+)\/([0-3]*)$/

/** The cell a name stands for; throws on a malformed name. */
export function parseCellName(name: string): Cell {
  const m = NAME.exec(name)
  if (!m) throw new Error(`Not a cell name: ${name}`)
  let i = Number(m[1])
  let j = Number(m[2])
  for (const d of m[3]) {
    const q = Number(d)
    i = 2 * i + (q < 2 ? 1 : 0)
    j = 2 * j + (q & 1)
  }
  return { level: m[3].length, i, j }
}

/** The cell of the level above holding `cell`; null for a level-0 cell. */
export function parent(cell: Cell): Cell | null {
  if (cell.level === 0) return null
  return { level: cell.level - 1, i: cell.i >> 1, j: cell.j >> 1 }
}

/** A cell's four cells of the next level: north-west, north-east, south-west, south-east. */
export function children(cell: Cell): Cell[] {
  const level = cell.level + 1
  const i = 2 * cell.i
  const j = 2 * cell.j
  return [
    { level, i: i + 1, j },
    { level, i: i + 1, j: j + 1 },
    { level, i, j },
    { level, i, j: j + 1 },
  ]
}

/**
 * The level of a run's cells for `box` (longitudes unwrapped): the coarsest whose side is at most
 * `CELL_BOX_SHARE` of the box's shorter side in degrees, but no coarser than `coarsest` and no
 * finer than `FINEST_BOX_LEVEL`.
 */
export function cellLevel(box: Bounds, coarsest: number): number {
  const side = Math.min(box.north - box.south, box.east - box.west) * CELL_BOX_SHARE
  let level = coarsest
  while (level < FINEST_BOX_LEVEL && cellSize(level) > side) level++
  return level
}

/**
 * Longitude ranges within [-180, 180], one per world copy that unwrapped bounds touch: a box
 * across the antimeridian gives two.
 */
export function worldRanges(bounds: Bounds): [number, number][] {
  const ranges: [number, number][] = []
  const firstCopy = Math.floor((bounds.west + 180) / 360)
  const lastCopy = Math.floor((bounds.east + 180) / 360 - 1e-12)
  for (let k = firstCopy; k <= lastCopy; k++) {
    const west = Math.max(bounds.west, -180 + 360 * k) - 360 * k
    const east = Math.min(bounds.east, 180 + 360 * k) - 360 * k
    if (east > west) ranges.push([west, east])
  }
  return ranges
}

/**
 * The cells of `level` that cover `bounds` (longitudes unwrapped, edges included, latitudes
 * clamped to the Mercator limit), in name order, each once.
 */
export function cellsCovering(bounds: Bounds, level: number): Cell[] {
  const n = 2 ** level
  const south = Math.max(bounds.south, -MAX_LAT)
  const north = Math.min(bounds.north, MAX_LAT)
  if (north < south) return []
  const lastJ = 180 * n - 1
  const byName = new Map<string, Cell>()
  for (let i = Math.floor(south * n); i <= Math.floor(north * n); i++) {
    for (const [west, east] of worldRanges(bounds)) {
      const toJ = Math.min(Math.floor(east * n), lastJ)
      for (let j = Math.floor(west * n); j <= toJ; j++) {
        const cell = { level, i, j }
        byName.set(cellName(cell), cell)
      }
    }
  }
  return [...byName.keys()].sort(compareNames).map((name) => byName.get(name)!)
}

/** Name order: plain code-unit order, the same as IndexedDB's for string keys. */
export function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
