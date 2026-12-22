/**
 * Choosing towns: which places become towns, how big, in what order and where
 * (docs/towns/spec.md, "Choosing towns").
 *
 * Town tiles that touch form clusters. Each cluster's tiles go to the nearest place inside it (a
 * place beside its town joins the nearest town tile's cluster within 1 km); a cluster without a
 * place goes to the nearest place within 3 km, or to nobody. A place's
 * target population comes from its tiles. Places are then ordered largest first, kept only if 20
 * tiles from every town kept before them, and the populations of dropped places go to the
 * nearest kept town. Without town tiles (places only) every population is 0.
 */
import type { MapGrid } from '../heightmap/tiles'
import { comparePlaces, uniqueNames, type Place } from './places'
import { NOT_TOWN, POPULATION_PER_TILE } from './tiles'
import { metresToTiles } from './grid'
import { HOUSE_SHARE, ORPHAN_CLUSTER_METRES, SNAP_METRES } from './tuning'

/** OpenTTD refuses to found a town this close to the map edge (`TownCanBePlacedHere`). */
export const EDGE_TILES = 12
/** OpenTTD refuses to found a town closer than this (Manhattan) to another town. */
export const SPACING_TILES = 20

export interface Town {
  /** Unique among the towns, at most 31 code points. */
  name: string
  population: number
  city: boolean
  /** The heightmap pixel the town is aimed at, at least 12 tiles from every edge. */
  col: number
  row: number
  /** The OSM element, as `node/123`. */
  osm: string
}

export interface ChosenTowns {
  /** In founding order: largest first. */
  towns: Town[]
  /** Places left out because they were too close to a larger town. */
  dropped: number
  /**
   * Per grid cell, the index in `towns` of the town whose land it is, or -1: a cell goes to the
   * place its population counts for, and a dropped place's cells to the town that took its
   * population. Undefined without town tiles (places only).
   */
  owners?: Int32Array
}

/** How far, in tiles, a place joins a nearby cluster, and an orphan cluster joins a place. */
export interface ClusterReach {
  snap: number
  orphan: number
}

/** The tuned distances (`SNAP_METRES`, `ORPHAN_CLUSTER_METRES`) in the grid's tiles. */
export function clusterReach(grid: MapGrid): ClusterReach {
  return {
    snap: metresToTiles(grid, SNAP_METRES),
    orphan: metresToTiles(grid, ORPHAN_CLUSTER_METRES),
  }
}

/**
 * The towns made from `places` and the town tiles (`tiles`, one density per tile, as from
 * `classifyTiles` or `landUseTiles`; undefined for places only). `reach` is for comparisons in
 * the sample tools; the tuned distances otherwise.
 */
export function chooseTowns(
  places: readonly Place[],
  tiles: Uint8Array | undefined,
  grid: MapGrid,
  reach: ClusterReach = clusterReach(grid),
): ChosenTowns {
  // Every tie-break below is the place's rank in this order, ending in the OSM id.
  const sorted = [...places].sort(comparePlaces)
  const owned = tiles ? tilePopulations(sorted, tiles, grid, reach) : undefined
  const raw = owned?.raw ?? new Float64Array(sorted.length)

  const order = sorted.map((_, i) => i).sort((a, b) => raw[b] - raw[a] || a - b)
  const cols = sorted.map((p) => clamp(p.col, EDGE_TILES, grid.width - 1 - EDGE_TILES))
  const rows = sorted.map((p) => clamp(p.row, EDGE_TILES, grid.height - 1 - EDGE_TILES))

  // Spacing, with a hash of SPACING_TILES-sized cells: any kept town closer than SPACING_TILES
  // lies in the same cell or a neighbouring one.
  const cells = new Map<number, number[]>()
  const cellKey = (cx: number, cy: number) => cy * 65_536 + cx
  const near = (i: number): number[] => {
    const cx = Math.floor(cols[i] / SPACING_TILES)
    const cy = Math.floor(rows[i] / SPACING_TILES)
    const out: number[] = []
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) out.push(...(cells.get(cellKey(cx + dx, cy + dy)) ?? []))
    return out
  }
  const manhattan = (a: number, b: number) =>
    Math.abs(cols[a] - cols[b]) + Math.abs(rows[a] - rows[b])

  const kept: number[] = []
  const keptRank = new Map<number, number>()
  const dropped: number[] = []
  for (const i of order) {
    if (near(i).some((k) => manhattan(i, k) < SPACING_TILES)) {
      dropped.push(i)
      continue
    }
    const key = cellKey(Math.floor(cols[i] / SPACING_TILES), Math.floor(rows[i] / SPACING_TILES))
    cells.set(key, [...(cells.get(key) ?? []), i])
    keptRank.set(i, kept.length)
    kept.push(i)
  }

  // A dropped place's land is growing into its nearest kept town anyway. Ties go to the town
  // founded first.
  const total = Float64Array.from(raw)
  const takenBy = new Int32Array(sorted.length).fill(-1)
  for (const i of dropped) {
    let best = -1
    for (const k of near(i)) {
      if (
        best < 0 ||
        manhattan(i, k) < manhattan(i, best) ||
        (manhattan(i, k) === manhattan(i, best) && keptRank.get(k)! < keptRank.get(best)!)
      )
        best = k
    }
    total[best] += raw[i]
    takenBy[i] = best
  }
  kept.sort((a, b) => total[b] - total[a] || a - b)

  const names = uniqueNames(kept.map((i) => sorted[i]))
  const towns = kept.map((i, n) => {
    const p = sorted[i]
    return {
      name: names[n],
      population: Math.round(total[i] * HOUSE_SHARE),
      city: p.type === 'city',
      col: cols[i],
      row: rows[i],
      osm: `${p.osmType}/${p.osmId}`,
    }
  })
  let owners: Int32Array | undefined
  if (owned) {
    const townOf = new Int32Array(sorted.length).fill(-1)
    kept.forEach((i, n) => (townOf[i] = n))
    for (const i of dropped) townOf[i] = townOf[takenBy[i]]
    owners = owned.owner.map((p) => (p < 0 ? -1 : townOf[p]))
  }
  return { towns, dropped: dropped.length, owners }
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max)
}

/**
 * The cluster label a place belongs to: its own tile's, or, when that isn't a town tile, that of
 * the nearest town tile within `reach` tiles (between tile centres, ties to the lower tile
 * index); 0 for none.
 */
export function placeCluster(
  labels: Int32Array,
  width: number,
  height: number,
  col: number,
  row: number,
  reach: number,
): number {
  const own = labels[row * width + col]
  if (own) return own
  let best = -1
  let bestD = Infinity
  for (let k = 1; k <= reach && k * k <= bestD; k++) {
    // The ring of tiles k away along either axis.
    for (let y = row - k; y <= row + k; y++) {
      if (y < 0 || y >= height) continue
      const step = y === row - k || y === row + k ? 1 : 2 * k
      for (let x = col - k; x <= col + k; x += step) {
        if (x < 0 || x >= width) continue
        const i = y * width + x
        if (!labels[i]) continue
        const d = (x - col) ** 2 + (y - row) ** 2
        if (d > reach * reach) continue
        if (d < bestD || (d === bestD && i < best)) [best, bestD] = [i, d]
      }
    }
  }
  return best < 0 ? 0 : labels[best]
}

/**
 * Each place's population before the house share: the sum of its tiles' populations per house
 * tile, and each tile's place (or -1). A tile goes to the nearest place in its cluster, measured
 * between tile centres.
 * `places` must be in tie-break order.
 */
function tilePopulations(
  places: readonly Place[],
  tiles: Uint8Array,
  grid: MapGrid,
  { snap, orphan }: ClusterReach,
): { raw: Float64Array; owner: Int32Array } {
  const { width, height } = grid
  const { labels, count } = clusters(tiles, width, height)

  // Places by cluster, in tie-break order: a place's own tile's cluster, or the nearest town
  // tile's within the snap distance.
  const members: number[][] = []
  places.forEach((p, i) => {
    const label = placeCluster(labels, width, height, p.col, p.row, snap)
    if (label) (members[label] ??= []).push(i)
  })
  // Distances run between tile centres, so they are exact and ties are real ties.
  const px = Float64Array.from(places, (p) => p.col + 0.5)
  const py = Float64Array.from(places, (p) => p.row + 0.5)
  const indexes: (NearestPlace | undefined)[] = members.map(
    (ids) => ids && new NearestPlace(ids, px, py),
  )

  // Clusters without a place: the nearest place within the orphan distance of any of their
  // tiles, from the place's tile, through one index of every place. Earlier places win ties.
  const orphanOwner = new Int32Array(count + 1).fill(-1)
  const orphanDist = new Float64Array(count + 1).fill(Infinity)
  const everyPlace = new NearestPlace(
    places.map((_, i) => i),
    px,
    py,
  )
  for (let row = 0, i = 0; row < height; row++) {
    for (let col = 0; col < width; col++, i++) {
      const label = labels[i]
      if (!label || members[label]) continue
      const { id, d } = everyPlace.within(col + 0.5, row + 0.5, orphan)
      if (id < 0) continue
      if (d < orphanDist[label] || (d === orphanDist[label] && id < orphanOwner[label])) {
        orphanDist[label] = d
        orphanOwner[label] = id
      }
    }
  }

  const raw = new Float64Array(places.length)
  const owners = new Int32Array(tiles.length).fill(-1)
  for (let row = 0, i = 0; row < height; row++) {
    for (let col = 0; col < width; col++, i++) {
      const label = labels[i]
      if (!label) continue
      const index = indexes[label]
      const owner = index ? index.nearest(col + 0.5, row + 0.5) : orphanOwner[label]
      if (owner >= 0) raw[owner] += POPULATION_PER_TILE[tiles[i]]
      owners[i] = owner
    }
  }
  return { raw, owner: owners }
}

/**
 * Clusters of town tiles that touch, diagonally included: a label per tile (0 for none, else
 * 1 to `count`).
 */
export function clusters(
  tiles: Uint8Array,
  width: number,
  height: number,
): { labels: Int32Array; count: number } {
  const labels = new Int32Array(tiles.length)
  let count = 0
  const stack: number[] = []
  for (let start = 0; start < tiles.length; start++) {
    if (tiles[start] === NOT_TOWN || labels[start]) continue
    labels[start] = ++count
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()!
      const col = i % width
      const row = (i - col) / width
      for (let y = Math.max(0, row - 1); y <= Math.min(height - 1, row + 1); y++) {
        for (let x = Math.max(0, col - 1); x <= Math.min(width - 1, col + 1); x++) {
          const j = y * width + x
          if (tiles[j] !== NOT_TOWN && !labels[j]) {
            labels[j] = count
            stack.push(j)
          }
        }
      }
    }
  }
  return { labels, count }
}

/** Below this many places, a nearest-place search just tries them all. */
const BRUTE_FORCE_PLACES = 16
/** Bucket side, in tiles, of the nearest-place index. */
const BUCKET_TILES = 16

/**
 * The nearest of a cluster's places to a tile centre, in tile units. Ties go to the lower id
 * (the earlier place in tie-break order). Many places are bucketed and searched ring by ring.
 */
class NearestPlace {
  private readonly buckets = new Map<number, number[]>()
  private minX = Infinity
  private maxX = -Infinity
  private minY = Infinity
  private maxY = -Infinity

  constructor(
    private readonly ids: readonly number[],
    private readonly px: Float64Array,
    private readonly py: Float64Array,
  ) {
    if (ids.length <= BRUTE_FORCE_PLACES) return
    for (const id of ids) {
      const bx = Math.floor(px[id] / BUCKET_TILES)
      const by = Math.floor(py[id] / BUCKET_TILES)
      const key = by * 65_536 + bx
      const bucket = this.buckets.get(key)
      if (bucket) bucket.push(id)
      else this.buckets.set(key, [id])
      this.minX = Math.min(this.minX, bx)
      this.maxX = Math.max(this.maxX, bx)
      this.minY = Math.min(this.minY, by)
      this.maxY = Math.max(this.maxY, by)
    }
  }

  nearest(x: number, y: number): number {
    return this.within(x, y, Infinity).id
  }

  /**
   * The nearest place within `limit` tiles (inclusive) and its squared distance, or id -1. The
   * search stops once the rings left are all farther than the limit.
   */
  within(x: number, y: number, limit: number): { id: number; d: number } {
    const found = this.search(x, y, limit)
    return found.id >= 0 && found.d <= limit * limit ? found : { id: -1, d: Infinity }
  }

  private search(x: number, y: number, limit: number): { id: number; d: number } {
    if (this.buckets.size === 0) return this.closest(this.ids, x, y, -1, Infinity)
    const bx = Math.floor(x / BUCKET_TILES)
    const by = Math.floor(y / BUCKET_TILES)
    let best = { id: -1, d: Infinity }
    for (let k = 0; ; k++) {
      for (let cy = by - k; cy <= by + k; cy++) {
        if (cy < this.minY || cy > this.maxY) continue
        // Only the ring's edge: whole rows at the top and bottom, two buckets in between.
        const step = cy === by - k || cy === by + k ? 1 : 2 * k
        for (let cx = bx - k; cx <= bx + k; cx += step) {
          if (cx < this.minX || cx > this.maxX) continue
          const bucket = this.buckets.get(cy * 65_536 + cx)
          if (bucket) best = this.closest(bucket, x, y, best.id, best.d)
        }
      }
      // Places in farther rings are more than k buckets away.
      const bound = k * BUCKET_TILES
      if (best.id >= 0 && best.d <= bound * bound) return best
      if (bound > limit) return best
      if (bx - k <= this.minX && bx + k >= this.maxX && by - k <= this.minY && by + k >= this.maxY)
        return best
    }
  }

  private closest(ids: readonly number[], x: number, y: number, best: number, bestD: number) {
    for (const id of ids) {
      const d = (this.px[id] - x) ** 2 + (this.py[id] - y) ** 2
      if (d < bestD || (d === bestD && id < best)) {
        best = id
        bestD = d
      }
    }
    return { id: best, d: bestD }
  }
}
