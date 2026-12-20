/**
 * OSM roads onto the scenario's tiles (docs/scenario/spec.md, "Roads", "Drawing roads on the
 * grid"): each way becomes one or more lines, 4-connected paths of tiles along its course, cut at
 * the void ring, with the OSM nodes that fall on each tile so junctions can be found. Pieces of a
 * large box are added one after another; a way that comes in two pieces is added once.
 */
import { geometryLines, lineCells, type OverpassPoint } from '../geo/raster'
import type { MapGrid } from '../heightmap/tiles'
import { cellTile, innerCell } from './cells'

/** A road way as Overpass `out body geom` returns it: one point per node. */
export interface OverpassRoadWay {
  type: string
  id: number
  nodes?: number[]
  tags?: Record<string, string>
  geometry?: OverpassPoint[]
}

/**
 * How important each `highway=*` class is, highest first; a `_link` road ranks just below its
 * class. Town streets rank below every main road.
 */
const CLASS_RANK: Record<string, number> = {
  motorway: 20,
  trunk: 18,
  primary: 16,
  secondary: 14,
  tertiary: 12,
  unclassified: 10,
  residential: 8,
  living_street: 6,
}

/** The rank of a `highway=*` value, or undefined if it isn't a road the scenario builds. */
export function roadRank(highway: string | undefined): number | undefined {
  if (!highway) return undefined
  const link = highway.endsWith('_link')
  const rank = CLASS_RANK[link ? highway.slice(0, -5) : highway]
  return rank === undefined ? undefined : rank - (link ? 1 : 0)
}

export interface RoadLine {
  /** The OSM way it comes from. */
  way: number
  rank: number
  link: boolean
  oneway: boolean
  /** `ref`, or `name` when there is no `ref`: what pairs a dual carriageway's halves. */
  key: string
  bridge: boolean
  tunnel: boolean
  layer: number
  /** Map indices in the way's direction; consecutive tiles share a side. */
  tiles: number[]
  /** The OSM nodes on each tile, for the tiles that have any. */
  nodes: Map<number, number[]>
}

const yes = (v: string | undefined) => v !== undefined && v !== 'no'

/**
 * The road lines of a way: its path of tiles, cut into one line per stretch inside the map, and
 * inside the tiles `keep` accepts when it is given (a town street stops at its town's area).
 */
export function wayLines(
  way: OverpassRoadWay,
  grid: MapGrid,
  keep?: (tile: number) => boolean,
): RoadLine[] {
  const tags = way.tags ?? {}
  const rank = roadRank(tags.highway)
  const points = way.geometry ?? []
  if (rank === undefined || points.length < 2) return []
  const base = {
    way: way.id,
    rank,
    link: tags.highway.endsWith('_link'),
    oneway: tags.oneway === 'yes' || tags.oneway === '1' || tags.oneway === '-1',
    key: tags.ref ?? tags.name ?? '',
    bridge: yes(tags.bridge),
    tunnel: yes(tags.tunnel),
    layer: Number.parseInt(tags.layer ?? '0', 10) || 0,
  }
  const { width } = grid
  const lines: RoadLine[] = []
  let line: RoadLine | null = null
  const end = () => {
    if (line && line.tiles.length) lines.push(line)
    line = null
  }
  const visit = (c: number, r: number, node?: number) => {
    if (!innerCell(grid, c, r)) return end()
    const tile = cellTile(width, c, r)
    if (keep && !keep(tile)) return end()
    line ??= { ...base, tiles: [], nodes: new Map() }
    if (line.tiles[line.tiles.length - 1] !== tile) line.tiles.push(tile)
    if (node !== undefined) {
      const at = line.nodes.get(tile)
      if (at) at.push(node)
      else line.nodes.set(tile, [node])
    }
  }
  // Segment by segment, so each node's tile is known. A gap in the geometry (`null`) ends a line.
  for (let k = 0; k < points.length; k++) {
    const p = points[k]
    const q = points[k + 1]
    if (!p) {
      end()
      continue
    }
    const node = way.nodes?.[k]
    if (!q) {
      const [only] = geometryLines([p, p], grid)
      const [cell] = only ? lineCells(only, grid) : []
      if (cell) visit(cell[0], cell[1], node)
      continue
    }
    const [segment] = geometryLines([p, q], grid)
    const cells = segment ? lineCells(segment, grid) : []
    cells.forEach(([c, r], j) => visit(c, r, j === 0 ? node : undefined))
  }
  end()
  // A reversed one-way way (`oneway=-1`) is drawn the same; direction only matters for pairing.
  if (way.tags?.oneway === '-1') for (const l of lines) l.tiles.reverse()
  return lines
}

export class RoadCollector {
  private readonly ways = new Map<number, OverpassRoadWay>()
  /** The ways drawn only inside some tiles (town streets), and which. */
  private readonly kept = new Map<number, (tile: number) => boolean>()

  constructor(private readonly grid: MapGrid) {}

  /**
   * Adds ways, drawn whole, or only inside the tiles `keep` accepts. A way added whole stays
   * whole.
   */
  addWays(ways: readonly OverpassRoadWay[], keep?: (tile: number) => boolean): void {
    for (const w of ways) {
      if (w.type !== 'way' || roadRank(w.tags?.highway) === undefined) continue
      const known = this.ways.has(w.id)
      if (known && !this.kept.has(w.id)) continue
      this.ways.set(w.id, w)
      if (keep) this.kept.set(w.id, keep)
      else this.kept.delete(w.id)
    }
  }

  get size(): number {
    return this.ways.size
  }

  /** Every way's lines, by way id. */
  lines(): RoadLine[] {
    return [...this.ways.values()]
      .sort((a, b) => a.id - b.id)
      .flatMap((w) => wayLines(w, this.grid, this.kept.get(w.id)))
  }
}
