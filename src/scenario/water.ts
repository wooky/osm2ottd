/**
 * Lakes and rivers (docs/scenario/spec.md, "Water"), built on the finished terrain after sea and
 * shore. Everything here works in tiles; `waterInput.ts` turns OSM's areas and lines into the
 * tile masks and paths `buildWater` takes.
 *
 * All water this step makes is river-class (it neither floods nor is flooded), except a lake
 * whose level comes out at 0, which is sea. Heights are only ever lowered, apart from the corners
 * inside a lake or a wide river where the elevation data dips below the water's level, which are
 * raised to it. Every water tile ends flat or inclined (one side up), as OpenTTD draws water.
 */
import { tileHash, Salt } from './hash'
import { ScenarioMap, Slope, TileClass } from './map'
import { seaAndShore } from './terrain'
import { setRiver, setSea } from './tiles'
import { LAKE_MAX_CUT, MIN_RIVER_TILES } from './tuning'

export interface WaterInput {
  /** Per tile (map index), non-zero where a lake covers the tile's centre. */
  lake: Uint8Array
  /** Per tile, non-zero where a wide river's area covers the tile's centre. */
  riverArea: Uint8Array
  /**
   * River and canal lines, each a path of map indices in the direction of flow, where consecutive
   * tiles share a side. Only inner tiles.
   */
  lines: number[][]
}

export interface WaterStats {
  /** Lakes built, counting those that came out as sea. */
  lakes: number
  lakeTiles: number
  /**
   * Lakes that lost tiles to land: banks too high above them, or a shore too far below them (a
   * dam, a pond on a slope), counted whether or not anything was left of them.
   */
  lakesTrimmed: number
  /** River lines kept, and those left out for being short. */
  rivers: number
  shortRivers: number
  /** Tiles of river lines and wide rivers. */
  riverTiles: number
}

/** What each tile is to this step. */
const NONE = 0
const LAKE = 1
const LINE = 2
const AREA = 3
const LAKE_SEA = 4

const INCLINED = new Set<number>([Slope.NE, Slope.SE, Slope.SW, Slope.NW])

/** Whether water can lie on a tile with this slope: flat, or inclined along one side. */
export function waterSlope(slope: number): boolean {
  return slope === Slope.flat || INCLINED.has(slope)
}

export function buildWater(map: ScenarioMap, input: WaterInput): WaterStats {
  const { sizeX: W, size } = map
  const kind = new Uint8Array(size)
  const free = (i: number) =>
    map.tileClass(i) === TileClass.clear && map.isInner(i % W, Math.floor(i / W))

  // Wide river areas win over lakes; land tiles only.
  for (let i = 0; i < size; i++) {
    if (!free(i)) continue
    if (input.riverArea[i]) kind[i] = AREA
    else if (input.lake[i]) kind[i] = LAKE
  }

  const { kept, short } = filterShortLines(map, input.lines, kind)
  areasWithoutLinesAreLakes(map, kind, kept)

  const stats: WaterStats = {
    lakes: 0,
    lakeTiles: 0,
    lakesTrimmed: 0,
    rivers: kept.length,
    shortRivers: short,
    riverTiles: 0,
  }
  buildLakes(map, kind, stats)

  // Longest first, so tributaries end where they reach the river they flow into.
  const order = kept.map((_, k) => k).sort((a, b) => kept[b].length - kept[a].length || a - b)
  for (const k of order) {
    for (const run of freeRuns(kept[k], (i) => free(i) && kind[i] !== LAKE && kind[i] !== LINE)) {
      buildRun(map, run)
      for (const i of run) kind[i] = LINE
    }
  }

  buildAreas(map, kind)
  fixWaterSlopes(map, kind)

  for (let i = 0; i < size; i++) {
    const k = kind[i]
    if (k === NONE) continue
    if (k === LAKE_SEA) setSea(map, i)
    else setRiver(map, i, tileHash(i, Salt.water))
    if (k === LINE || k === AREA) stats.riverTiles++
  }
  // A lake at 0 or a lowered tile may leave land flat at 0, which would flood.
  seaAndShore(map)
  return stats
}

/** The tiles that share a side with tile `i`. */
function sideNeighbours(map: ScenarioMap, i: number): number[] {
  const x = i % map.sizeX
  const out: number[] = []
  if (x > 0) out.push(i - 1)
  if (x < map.maxX) out.push(i + 1)
  if (i >= map.sizeX) out.push(i - map.sizeX)
  if (i + map.sizeX < map.size) out.push(i + map.sizeX)
  return out
}

/**
 * Lines of at least `MIN_RIVER_TILES` tiles, and shorter ones that touch one of those, a lake or a
 * wide river.
 */
function filterShortLines(
  map: ScenarioMap,
  lines: number[][],
  kind: Uint8Array,
): { kept: number[][]; short: number } {
  const longTiles = new Set<number>()
  for (const line of lines)
    if (line.length >= MIN_RIVER_TILES) for (const i of line) longTiles.add(i)
  const kept: number[][] = []
  let short = 0
  for (const line of lines) {
    if (line.length === 0) continue
    const touches =
      line.length >= MIN_RIVER_TILES ||
      line.some((i) =>
        [i, ...sideNeighbours(map, i)].some(
          (n) => kind[n] !== NONE || (longTiles.has(n) && !line.includes(n)),
        ),
      )
    if (touches) kept.push(line)
    else short++
  }
  return { kept, short }
}

/** Wide river areas that no river line runs through are lakes. */
function areasWithoutLinesAreLakes(map: ScenarioMap, kind: Uint8Array, lines: number[][]): void {
  const onLine = new Uint8Array(map.size)
  for (const line of lines) for (const i of line) onLine[i] = 1
  const seen = new Uint8Array(map.size)
  for (let start = 0; start < map.size; start++) {
    if (kind[start] !== AREA || seen[start]) continue
    const group = [start]
    seen[start] = 1
    let hasLine = false
    for (let k = 0; k < group.length; k++) {
      const i = group[k]
      if (onLine[i]) hasLine = true
      for (const n of sideNeighbours(map, i)) {
        if (seen[n] || !(kind[n] === AREA || onLine[n])) continue
        seen[n] = 1
        group.push(n)
      }
    }
    if (!hasLine) for (const i of group) if (kind[i] === AREA) kind[i] = LAKE
  }
}

/** The tiles around corner `c`: the tiles whose corner it is. */
function tilesAroundCorner(map: ScenarioMap, c: number): number[] {
  const x = c % map.sizeX
  const y = Math.floor(c / map.sizeX)
  const out: number[] = []
  for (const [dx, dy] of [
    [-1, -1],
    [0, -1],
    [-1, 0],
    [0, 0],
  ]) {
    const tx = x + dx
    const ty = y + dy
    if (tx >= 0 && ty >= 0 && tx <= map.maxX && ty <= map.maxY) out.push(map.index(tx, ty))
  }
  return out
}

function tileCorners(map: ScenarioMap, i: number): number[] {
  return map.corners(i % map.sizeX, Math.floor(i / map.sizeX))
}

/**
 * Each connected group of lake tiles becomes flat at one level, the one that keeps the most of its
 * tiles as water (the higher of equals), where at a level:
 * - a tile with a corner more than `LAKE_MAX_CUT` above it is land: a bank or island the outline
 *   takes in, which would otherwise be cut deep into the land;
 * - so is every tile at a shore corner below it, outward until the shore is high enough: a
 *   reservoir stops short of its dam instead of being cut down to the valley below it, and a pond
 *   on a slope shrinks or goes.
 *
 * In a bowl that is the lowest height on the shore, as before; in a reservoir, about its surface.
 * The shore and the land around are lowered to the level; corners inside the lake are set to it,
 * which raises any where the elevation data dips. A lake at 0 is sea.
 */
function buildLakes(map: ScenarioMap, kind: Uint8Array, stats: WaterStats): void {
  const seen = new Uint8Array(map.size)
  for (let start = 0; start < map.size; start++) {
    if (kind[start] !== LAKE || seen[start]) continue
    const group = [start]
    seen[start] = 1
    for (let k = 0; k < group.length; k++) {
      for (const n of sideNeighbours(map, group[k])) {
        if (kind[n] === LAKE && !seen[n]) {
          seen[n] = 1
          group.push(n)
        }
      }
    }
    let low = 255
    let high = 0
    for (const i of group) {
      for (const c of tileCorners(map, i)) {
        low = Math.min(low, map.height[c])
        high = Math.max(high, map.height[c])
      }
    }
    let level = low
    let kept = new Set<number>()
    for (let l = high; l >= low; l--) {
      const k = lakeAtLevel(map, group, l)
      if (k.size > kept.size) [level, kept] = [l, k]
    }
    if (kept.size < group.length) {
      stats.lakesTrimmed++
      for (const i of group) if (!kept.has(i)) kind[i] = NONE
      if (!kept.size) continue
    }
    const { shore, inside } = lakeCorners(map, [...kept])
    map.lowerCorners(shore, level)
    for (const c of inside) map.height[c] = level
    stats.lakes++
    stats.lakeTiles += kept.size
    if (level === 0) for (const i of kept) kind[i] = LAKE_SEA
  }
}

/** The tiles of `group` that stay water if the lake is at `level` (see `buildLakes`). */
function lakeAtLevel(map: ScenarioMap, group: readonly number[], level: number): Set<number> {
  const kept = new Set(
    group.filter((i) => tileCorners(map, i).every((c) => map.height[c] <= level + LAKE_MAX_CUT)),
  )
  // Outward from shore corners below the level: each tile at such a corner goes, which makes its
  // other low corners shore too.
  const queue: number[] = []
  for (const i of kept) {
    for (const c of tileCorners(map, i)) {
      if (map.height[c] < level && tilesAroundCorner(map, c).some((t) => !kept.has(t))) {
        queue.push(i)
        break
      }
    }
  }
  while (queue.length) {
    const i = queue.pop()!
    if (!kept.delete(i)) continue
    for (const c of tileCorners(map, i)) {
      if (map.height[c] < level) for (const t of tilesAroundCorner(map, c)) queue.push(t)
    }
  }
  return kept
}

/** A lake's corners: on its shore (shared with other tiles) and inside it. */
function lakeCorners(map: ScenarioMap, tiles: readonly number[]) {
  const inGroup = new Set(tiles)
  const corners = new Set<number>()
  for (const i of tiles) for (const c of tileCorners(map, i)) corners.add(c)
  const shore: number[] = []
  const inside: number[] = []
  for (const c of corners) {
    if (tilesAroundCorner(map, c).every((t) => inGroup.has(t))) inside.push(c)
    else shore.push(c)
  }
  return { shore, inside }
}

/** The stretches of `path` whose tiles pass `ok`, in order. */
function freeRuns(path: number[], ok: (i: number) => boolean): number[][] {
  const runs: number[][] = []
  let run: number[] = []
  for (const i of path) {
    if (ok(i)) run.push(i)
    else if (run.length) {
      runs.push(run)
      run = []
    }
  }
  if (run.length) runs.push(run)
  return runs
}

/**
 * Levels along one stretch of river, from its source down: the highest levels that never rise,
 * never stand above the land (so the land is only lowered), and fall by 1 only on a tile that is
 * straight between the tiles before and after it, which becomes an inclined river tile.
 * `levels[k]` is tile k's level on its downstream side; its upstream side is `levels[k − 1]`.
 */
export function riverLevels(map: ScenarioMap, run: number[]): number[] {
  const n = run.length
  const z = run.map((i) => map.slope(i % map.sizeX, Math.floor(i / map.sizeX)).z)
  const canStep = run.map((i, k) => k > 0 && k < n - 1 && run[k] - run[k - 1] === run[k + 1] - i)
  const levels = new Array<number>(n)
  levels[0] = z[0]
  for (let k = 1; k < n; k++) levels[k] = Math.min(z[k], levels[k - 1])
  for (let k = n - 1; k > 0; k--) {
    levels[k - 1] = Math.min(levels[k - 1], levels[k] + (canStep[k] ? 1 : 0))
  }
  return levels
}

/** Lowers a stretch of river's tiles to its levels. */
function buildRun(map: ScenarioMap, run: number[]): void {
  const levels = riverLevels(map, run)
  for (let k = 0; k < run.length; k++) {
    const previous = k > 0 ? new Set(tileCorners(map, run[k - 1])) : new Set<number>()
    for (const c of tileCorners(map, run[k])) {
      map.lowerCorners([c], previous.has(c) ? levels[k - 1] : levels[k])
    }
  }
}

/**
 * Wide rivers: each corner of an area tile takes the height of the nearest corner of a river line
 * (the lower one where two are as near), counted in steps along the corners of river tiles.
 * Corners inside the river are set to it; corners on its bank are only lowered.
 */
function buildAreas(map: ScenarioMap, kind: Uint8Array): void {
  const W = map.sizeX
  const NOT_SET = -1
  const dist = new Int32Array(map.size).fill(NOT_SET)
  const value = new Uint8Array(map.size)
  const domain = new Uint8Array(map.size)
  const queue: number[] = []
  for (let i = 0; i < map.size; i++) {
    if (kind[i] !== AREA && kind[i] !== LINE) continue
    for (const c of tileCorners(map, i)) {
      domain[c] = 1
      if (kind[i] === LINE && dist[c] === NOT_SET) {
        dist[c] = 0
        value[c] = map.height[c]
        queue.push(c)
      }
    }
  }
  if (!queue.length) return
  for (let k = 0; k < queue.length; k++) {
    const c = queue[k]
    const x = c % W
    const around = [x > 0 ? c - 1 : -1, x < map.maxX ? c + 1 : -1, c - W, c + W]
    for (const n of around) {
      if (n < 0 || n >= map.size || !domain[n]) continue
      if (dist[n] === NOT_SET) {
        dist[n] = dist[c] + 1
        value[n] = value[c]
        queue.push(n)
      } else if (dist[n] === dist[c] + 1 && value[c] < value[n]) {
        value[n] = value[c]
      }
    }
  }
  const touched: number[] = []
  for (const c of queue) {
    if (dist[c] === 0) continue
    const inside = tilesAroundCorner(map, c).every((t) => kind[t] === AREA || kind[t] === LINE)
    if (inside ? map.height[c] !== value[c] : map.height[c] > value[c]) {
      map.height[c] = value[c]
      touched.push(c)
    }
  }
  map.settle(touched)
}

/**
 * Lowers every water tile of this step that isn't flat or inclined to its lowest corner, and
 * checks again the water tiles around whatever that lowered, until none is left.
 */
function fixWaterSlopes(map: ScenarioMap, kind: Uint8Array): void {
  const queued = new Uint8Array(map.size)
  const queue: number[] = []
  for (let i = 0; i < map.size; i++) {
    if (kind[i] !== NONE) {
      queue.push(i)
      queued[i] = 1
    }
  }
  while (queue.length) {
    const i = queue.pop()!
    queued[i] = 0
    const { slope, z } = map.slope(i % map.sizeX, Math.floor(i / map.sizeX))
    if (waterSlope(slope)) continue
    for (const c of map.lowerCorners(tileCorners(map, i), z)) {
      for (const t of tilesAroundCorner(map, c)) {
        if (kind[t] !== NONE && !queued[t]) {
          queued[t] = 1
          queue.push(t)
        }
      }
    }
  }
}
