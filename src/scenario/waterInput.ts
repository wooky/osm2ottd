/**
 * OSM water onto the scenario's tiles (docs/scenario/spec.md, "Water", "Sources"): lake and wide
 * river areas to the tiles whose centres they cover, and river and canal ways, joined where they
 * meet end to end, to 4-connected paths of tiles. Cells of a large box are added one after
 * another; the same area or way coming in two cells is added once. Every water area is downloaded,
 * whatever the map size, and only those at least a tile across are drawn.
 */
import {
  areaLines,
  fillArea,
  geometryLines,
  lineCells,
  type OverpassAreaElement,
  type OverpassPoint,
} from '../geo/raster'
import { elementBounds } from '../cache/clip'
import { latToY, lngToX, type Bounds } from '../geo/mercator'
import type { MapGrid } from '../heightmap/tiles'
import { cellTile, innerCell } from './cells'
import { NOT_LAKE_WATER } from './tuning'
import type { WaterInput } from './water'

/** A river or canal way as Overpass `out body geom` returns it. */
export interface OverpassWaterWay {
  type: string
  id: number
  nodes?: number[]
  tags?: Record<string, string>
  geometry?: OverpassPoint[]
}

const NOT_LAKE = new Set<string>(NOT_LAKE_WATER)

/** Whether a bounding box is at least one tile across on its narrow side. */
export function atLeastATile(b: Bounds, grid: MapGrid): boolean {
  let dx = lngToX(b.east) - lngToX(b.west)
  if (dx < 0) dx += 1 // across the antimeridian
  const dy = latToY(b.south) - latToY(b.north)
  return dx >= grid.tileWidth && dy >= grid.tileHeight
}

/** Whether an area is a lake: `natural=water`, unless its `water=*` says otherwise. */
export function isLake(tags: Record<string, string> | undefined): boolean {
  return tags?.natural === 'water' && !NOT_LAKE.has(tags.water ?? '')
}

/** Whether an area is a wide river: `natural=water` + `water=river`, or `waterway=riverbank`. */
export function isRiverArea(tags: Record<string, string> | undefined): boolean {
  return (tags?.natural === 'water' && tags.water === 'river') || tags?.waterway === 'riverbank'
}

/**
 * Whether a way is a river line: `waterway=river` or `waterway=canal` above ground. Culverts,
 * tunnels (hydropower tunnels run for kilometres through mountains) and covered stretches are
 * left out; the river breaks there and goes on after them.
 */
export function isRiverLine(tags: Record<string, string> | undefined): boolean {
  if (tags?.waterway !== 'river' && tags?.waterway !== 'canal') return false
  return (tags.tunnel === undefined || tags.tunnel === 'no') && tags.covered !== 'yes'
}

export class WaterCollector {
  readonly lake: Uint8Array
  readonly riverArea: Uint8Array
  private readonly areas = new Set<string>()
  private readonly ways = new Map<number, OverpassWaterWay>()

  constructor(private readonly grid: MapGrid) {
    this.lake = new Uint8Array(grid.width * grid.height)
    this.riverArea = new Uint8Array(grid.width * grid.height)
  }

  /** Map index of grid cell `cell` (`row * width + col`). */
  private tile(cell: number): number {
    const { width } = this.grid
    return cellTile(this.grid, cell % width, Math.floor(cell / width))
  }

  addAreas(elements: readonly OverpassAreaElement[]): void {
    for (const e of elements) {
      const key = `${e.type}/${e.id}`
      if (this.areas.has(key)) continue
      const out = isRiverArea(e.tags) ? this.riverArea : isLake(e.tags) ? this.lake : null
      if (!out) continue
      this.areas.add(key)
      const bounds = elementBounds(e)
      if (!bounds || !atLeastATile(bounds, this.grid)) continue
      const area = areaLines(e, this.grid)
      if (area.length) fillArea(area, this.grid, (cell) => (out[this.tile(cell)] = 1))
    }
  }

  addLines(ways: readonly OverpassWaterWay[]): void {
    for (const w of ways) if (w.type === 'way' && isRiverLine(w.tags)) this.ways.set(w.id, w)
  }

  /** The lines joined into chains, each as its tile paths inside the playable map. */
  lines(): number[][] {
    const paths: number[][] = []
    for (const chain of joinWays([...this.ways.values()])) {
      const points = chain.flatMap((w) => w.geometry ?? [])
      for (const line of geometryLines(points, this.grid)) {
        let path: number[] = []
        for (const [c, r] of lineCells(line, this.grid)) {
          if (innerCell(this.grid, c, r)) {
            path.push(cellTile(this.grid, c, r))
          } else if (path.length) {
            paths.push(path)
            path = []
          }
        }
        if (path.length) paths.push(path)
      }
    }
    return paths
  }

  input(): WaterInput {
    return { lake: this.lake, riverArea: this.riverArea, lines: this.lines() }
  }
}

/**
 * Ways joined into chains in their own direction: a way continues into the next where exactly one
 * way ends and exactly one starts at the same node. At a confluence or a split each way is a
 * chain of its own. Ways without node ids stay alone. Deterministic: chains start from the
 * lowest way id.
 */
export function joinWays(ways: OverpassWaterWay[]): OverpassWaterWay[][] {
  const sorted = [...ways].sort((a, b) => a.id - b.id)
  const starts = new Map<number, OverpassWaterWay[]>()
  const ends = new Map<number, OverpassWaterWay[]>()
  const add = (m: Map<number, OverpassWaterWay[]>, node: number, w: OverpassWaterWay) => {
    const list = m.get(node)
    if (list) list.push(w)
    else m.set(node, [w])
  }
  for (const w of sorted) {
    if (!w.nodes?.length) continue
    add(starts, w.nodes[0], w)
    add(ends, w.nodes[w.nodes.length - 1], w)
  }
  const joint = (node: number) => starts.get(node)?.length === 1 && ends.get(node)?.length === 1
  const next = (w: OverpassWaterWay) => {
    const last = w.nodes?.[w.nodes.length - 1]
    return last !== undefined && joint(last) ? starts.get(last)![0] : undefined
  }
  const hasPrevious = (w: OverpassWaterWay) => {
    const first = w.nodes?.[0]
    return first !== undefined && joint(first)
  }
  const used = new Set<number>()
  const chains: OverpassWaterWay[][] = []
  const follow = (w: OverpassWaterWay) => {
    const chain: OverpassWaterWay[] = []
    for (let at: OverpassWaterWay | undefined = w; at && !used.has(at.id); at = next(at)) {
      used.add(at.id)
      chain.push(at)
    }
    chains.push(chain)
  }
  for (const w of sorted) if (!used.has(w.id) && !hasPrevious(w)) follow(w)
  // What is left are rings, such as a canal round a town.
  for (const w of sorted) if (!used.has(w.id)) follow(w)
  return chains
}
