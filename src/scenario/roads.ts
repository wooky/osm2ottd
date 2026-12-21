/**
 * Roads on the map (docs/scenario/spec.md, "Roads"). `planRoads` turns the road lines into the
 * lines to build: one half of each dual carriageway dropped and its junctions moved, slip roads
 * that lead nowhere dropped, parallel roads moved apart. `placeRoads` writes them onto the map:
 * each tile gets the pieces towards its neighbours on every line through it, fitted to its slope.
 *
 * Phase 7 adds bridges, tunnels and detours; until then a road stops at water, and roads that
 * cross without a shared node are joined where they cross (the plan lists those crossings).
 */
import { ScenarioMap, Slope, TileClass } from './map'
import type { RoadLine } from './roadInput'
import { INVALID_TOWN, Owner, RoadBits, Roadside, setRoad } from './tiles'
import {
  DUAL_CARRIAGEWAY_SHARE,
  DUAL_CARRIAGEWAY_TILES,
  PARALLEL_MAX_PASSES,
  PARALLEL_MIN_TILES,
  RECONNECT_RADIUS,
} from './tuning'

// ---------------------------------------------------------------------------------------------
// Slopes

/** `_invalid_tileh_slopes_road[0]`: pieces that can't share a levelled foundation on a slope. */
const NOT_LEVELLED: readonly number[] = [
  0, // flat
  RoadBits.NE | RoadBits.SE, // W
  RoadBits.NE | RoadBits.NW, // S
  RoadBits.NE, // SW
  RoadBits.NW | RoadBits.SW, // E
  0, // EW
  RoadBits.NW, // SE
  0, // WSE
  RoadBits.SE | RoadBits.SW, // N
  RoadBits.SE, // NW
  0, // NS
  0, // ENW
  RoadBits.SW, // NE
  0, // SEN
  0, // NWS
]

/** `_invalid_tileh_slopes_road[1]`: straight roads that can't go up or along a slope. */
const NOT_STRAIGHT: readonly number[] = [
  0, // flat
  0, // W, foundation
  0, // S, foundation
  RoadBits.Y, // SW
  0, // E, foundation
  RoadBits.all, // EW
  RoadBits.X, // SE
  RoadBits.all, // WSE
  0, // N, foundation
  RoadBits.X, // NW
  RoadBits.all, // NS
  RoadBits.all, // ENW
  RoadBits.Y, // NE
  RoadBits.all, // SEN
  RoadBits.all, // NWS
]

/** A steep slope's highest corner raised alone (`SlopeWithOneCornerRaised(GetHighestSlopeCorner)`). */
function steepAsOneCorner(slope: number): number {
  switch (slope & ~Slope.steep) {
    case Slope.N | Slope.W | Slope.E:
      return Slope.N
    case Slope.W | Slope.S | Slope.N:
      return Slope.W
    case Slope.S | Slope.E | Slope.W:
      return Slope.S
    default:
      return Slope.E // E | N | S
  }
}

/**
 * Whether OpenTTD accepts road `bits` on a tile with `slope`, with build on slopes on (as
 * `CheckRoadSlope` in `road_cmd.cpp` does when the pieces are built together): any pieces on flat
 * land; pieces a levelled foundation can carry; or a straight road up or along the slope.
 */
export function roadFitsSlope(slope: number, bits: number): boolean {
  if (slope === Slope.flat) return true
  const s = slope & Slope.steep ? steepAsOneCorner(slope) : slope
  if ((NOT_LEVELLED[s] & bits) === 0) return true
  return (bits === RoadBits.X || bits === RoadBits.Y) && (NOT_STRAIGHT[s] & bits) === 0
}

/**
 * Whether road `bits` on a tile with `slope` stand on a flat surface: flat land, or a levelled
 * foundation (`GetRoadFoundation` gives `FOUNDATION_LEVELED`, so `GetFoundationSlope` is flat).
 * A straight road up a slope or on an inclined foundation isn't.
 */
export function roadOnFlatSurface(slope: number, bits: number): boolean {
  if (slope === Slope.flat) return true
  const s = slope & Slope.steep ? steepAsOneCorner(slope) : slope
  return (NOT_LEVELLED[s] & bits) === 0
}

/** The other end's piece of a single piece (`MirrorRoadBits`). */
function mirror(bits: number): number {
  return ((bits << 2) | (bits >> 2)) & RoadBits.all
}

// ---------------------------------------------------------------------------------------------
// Tiles and pieces

/** The piece of `from` that points at its neighbour `to`, or 0 if they don't share a side. */
export function pieceTowards(map: ScenarioMap, from: number, to: number): number {
  const d = to - from
  if (d === 1) return RoadBits.SW
  if (d === -1) return RoadBits.NE
  if (d === map.sizeX) return RoadBits.SE
  if (d === -map.sizeX) return RoadBits.NW
  return 0
}

/** The road pieces each line puts on each of its tiles, ORed together, by tile. */
export function linePieces(map: ScenarioMap, lines: readonly RoadLine[]): Map<number, number> {
  const bits = new Map<number, number>()
  for (const { tiles } of lines) {
    for (let k = 0; k < tiles.length; k++) {
      let b = 0
      if (k > 0) b |= pieceTowards(map, tiles[k], tiles[k - 1])
      if (k + 1 < tiles.length) b |= pieceTowards(map, tiles[k], tiles[k + 1])
      bits.set(tiles[k], (bits.get(tiles[k]) ?? 0) | b)
    }
  }
  return bits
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

/** Whether a road can go on tile `i` as the map stands: an inner tile of grass (or trees). */
function buildable(map: ScenarioMap, i: number): boolean {
  const cls = map.tileClass(i)
  return (
    (cls === TileClass.clear || cls === TileClass.trees || cls === TileClass.road) &&
    map.isInner(i % map.sizeX, Math.floor(i / map.sizeX))
  )
}

/** Which lines pass each tile. */
function tileIndex(lines: readonly RoadLine[]): Map<number, RoadLine[]> {
  const index = new Map<number, RoadLine[]>()
  for (const line of lines) {
    for (const t of new Set(line.tiles)) {
      const at = index.get(t)
      if (at) at.push(line)
      else index.set(t, [line])
    }
  }
  return index
}

function sharesNode(a: RoadLine, b: RoadLine): boolean {
  for (const nodes of a.nodes.values()) {
    for (const n of nodes) for (const other of b.nodes.values()) if (other.includes(n)) return true
  }
  return false
}

/** More important first: by rank, then the longer line, then the lower way id. */
function moreImportant(a: RoadLine, b: RoadLine): number {
  return b.rank - a.rank || b.tiles.length - a.tiles.length || a.way - b.way
}

// ---------------------------------------------------------------------------------------------
// Planning

export interface RoadPlanStats {
  /** Lines dropped as the second half of a dual carriageway. */
  dualHalves: number
  /** Connections added to move a dropped half's junctions onto the half that stays. */
  reconnected: number
  /** Slip roads dropped because they led nowhere. */
  deadLinks: number
  /** Stretches of parallel road moved one tile out, or dropped onto the road beside them. */
  parallelMoved: number
  parallelDropped: number
}

export interface RoadPlan {
  lines: RoadLine[]
  stats: RoadPlanStats
}

export function planRoads(map: ScenarioMap, input: readonly RoadLine[]): RoadPlan {
  const stats: RoadPlanStats = {
    dualHalves: 0,
    reconnected: 0,
    deadLinks: 0,
    parallelMoved: 0,
    parallelDropped: 0,
  }
  let lines = input.map((l) => ({ ...l, tiles: [...l.tiles] }))
  lines = dropDualHalves(map, lines, stats)
  lines = dropDeadLinks(map, lines, stats)
  lines = separateParallel(map, lines, stats)
  return { lines, stats }
}

/**
 * The halves of dual carriageways: one-way lines with the same `key`, joined end to start at a
 * node, are one carriageway, named by its lowest way id. A one-way line is a half if most of its
 * tiles (`DUAL_CARRIAGEWAY_SHARE`) have, within `DUAL_CARRIAGEWAY_TILES`, a tile of another
 * carriageway with the same key, running either way: a motorway with local lanes beside its main
 * ones has four carriageways, two each way. Of the halves, the carriageway with the lowest id
 * stays. The dropped halves' junctions are moved onto the half that stays.
 */
function dropDualHalves(map: ScenarioMap, lines: RoadLine[], stats: RoadPlanStats): RoadLine[] {
  const candidates = lines.filter((l) => l.oneway && !l.link && l.key)
  if (!candidates.length) return lines

  // Carriageways: union-find over lines joined end to start.
  const parent = new Map<RoadLine, RoadLine>(candidates.map((l) => [l, l]))
  const find = (l: RoadLine): RoadLine => {
    let r = l
    while (parent.get(r) !== r) r = parent.get(r)!
    parent.set(l, r)
    return r
  }
  const firstNode = (l: RoadLine) => l.nodes.get(l.tiles[0])?.[0]
  const lastNode = (l: RoadLine) => {
    const at = l.nodes.get(l.tiles[l.tiles.length - 1])
    return at?.[at.length - 1]
  }
  const byFirst = new Map<string, RoadLine[]>()
  for (const l of candidates) {
    const n = firstNode(l)
    if (n === undefined) continue
    const k = `${l.key}\n${n}`
    byFirst.set(k, [...(byFirst.get(k) ?? []), l])
  }
  for (const l of candidates) {
    const n = lastNode(l)
    if (n === undefined) continue
    for (const m of byFirst.get(`${l.key}\n${n}`) ?? []) {
      const [a, b] = [find(l), find(m)]
      if (a !== b) parent.set(a.way > b.way ? a : b, a.way > b.way ? b : a)
    }
  }
  const carriageway = (l: RoadLine) => find(l).way

  // Which candidates pass each tile.
  const W = map.sizeX
  const along = new Map<number, { line: RoadLine }[]>()
  for (const l of candidates) {
    for (const t of l.tiles) along.set(t, [...(along.get(t) ?? []), { line: l }])
  }

  const R = DUAL_CARRIAGEWAY_TILES
  const dropped = new Set<RoadLine>()
  for (const l of candidates) {
    const own = carriageway(l)
    let paired = 0
    let lowerOther = Infinity
    for (let k = 0; k < l.tiles.length; k++) {
      const t = l.tiles[k]
      const x = t % W
      const y = Math.floor(t / W)
      let found = false
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx > map.maxX || ny > map.maxY) continue
          for (const e of along.get(ny * W + nx) ?? []) {
            if (e.line.key !== l.key || carriageway(e.line) === own) continue
            found = true
            lowerOther = Math.min(lowerOther, carriageway(e.line))
          }
        }
      }
      if (found) paired++
    }
    if (paired >= DUAL_CARRIAGEWAY_SHARE * l.tiles.length && lowerOther < own) {
      dropped.add(l)
    }
  }
  if (!dropped.size) return lines
  stats.dualHalves = dropped.size

  const kept = lines.filter((l) => !dropped.has(l))
  const keptTiles = new Set<number>()
  for (const l of kept) for (const t of l.tiles) keptTiles.add(t)

  // Junctions with a dropped half: a kept line's end that met it (a shared node, or the end on
  // its tiles) is joined to the nearest tile of the half that stays.
  const droppedNodes = new Set<number>()
  const droppedTiles = new Set<number>()
  for (const l of dropped) {
    for (const nodes of l.nodes.values()) for (const n of nodes) droppedNodes.add(n)
    for (const t of l.tiles) droppedTiles.add(t)
  }
  const stayingTiles = new Set<number>()
  for (const l of kept) if (l.oneway && l.key) for (const t of l.tiles) stayingTiles.add(t)
  const connectors: RoadLine[] = []
  for (const l of kept) {
    for (const end of [0, l.tiles.length - 1]) {
      const t = l.tiles[end]
      const metDropped =
        droppedTiles.has(t) || (l.nodes.get(t) ?? []).some((n) => droppedNodes.has(n))
      if (!metDropped) continue
      // Already on or next to a road of another line: nothing to do.
      const own = new Set(l.tiles)
      if (sideNeighbours(map, t).some((n) => keptTiles.has(n) && !own.has(n))) continue
      const path = pathToNearest(map, t, (n) => stayingTiles.has(n) && !own.has(n))
      if (!path) continue
      connectors.push({ ...l, way: l.way, tiles: path, nodes: new Map(), oneway: false, key: '' })
      stats.reconnected++
    }
  }
  return [...kept, ...connectors]
}

/**
 * The shortest 4-connected path from `from` to the nearest tile that passes `target`, within
 * `RECONNECT_RADIUS` steps, over tiles a road can use; null if there is none.
 */
function pathToNearest(
  map: ScenarioMap,
  from: number,
  target: (i: number) => boolean,
): number[] | null {
  const previous = new Map<number, number>([[from, -1]])
  let frontier = [from]
  for (let step = 0; step < RECONNECT_RADIUS && frontier.length; step++) {
    const next: number[] = []
    for (const t of frontier) {
      for (const n of sideNeighbours(map, t)) {
        if (previous.has(n)) continue
        if (!buildable(map, n)) continue
        previous.set(n, t)
        if (target(n)) {
          const path = [n]
          for (let at = t; at !== -1; at = previous.get(at)!) path.push(at)
          return path.reverse()
        }
        next.push(n)
      }
    }
    frontier = next
  }
  return null
}

/** Whether an inner tile is next to the void ring, where lines are cut at the map's edge. */
function atEdge(map: ScenarioMap, i: number): boolean {
  const x = i % map.sizeX
  const y = Math.floor(i / map.sizeX)
  return x <= 1 || y <= 1 || x >= map.maxX - 1 || y >= map.maxY - 1
}

/** Drops slip roads with an end that touches no other road, until none is left. */
function dropDeadLinks(map: ScenarioMap, lines: RoadLine[], stats: RoadPlanStats): RoadLine[] {
  let current = lines
  for (;;) {
    const index = tileIndex(current)
    // An end touches a road if another line is on or beside its tile, or the map's edge cut it.
    const touches = (l: RoadLine, t: number) =>
      atEdge(map, t) ||
      [t, ...sideNeighbours(map, t)].some((n) => (index.get(n) ?? []).some((m) => m !== l))
    const dead = current.filter(
      (l) => l.link && !(touches(l, l.tiles[0]) && touches(l, l.tiles[l.tiles.length - 1])),
    )
    if (!dead.length) return current
    stats.deadLinks += dead.length
    const drop = new Set(dead)
    current = current.filter((l) => !drop.has(l))
  }
}

/**
 * Parallel roads: where a line runs straight beside another line it doesn't join, on the
 * neighbouring tiles, for `PARALLEL_MIN_TILES` or more, the less important of the two moves that
 * stretch one tile further out, or, where it can't, leaves the stretch and joins the other road
 * at both ends of it instead.
 */
function separateParallel(map: ScenarioMap, lines: RoadLine[], stats: RoadPlanStats): RoadLine[] {
  const out = new Set(lines)
  // Each pass handles one stretch per line, least important line first; a line can run beside
  // others more than once, so passes repeat until nothing changes.
  for (let pass = 0; pass < PARALLEL_MAX_PASSES; pass++) {
    let changed = false
    let index = tileIndex([...out])
    for (const line of [...out].sort(moreImportant).reverse()) {
      if (!out.has(line)) continue
      const run = findParallelRun(map, line, index)
      if (!run) continue
      const { from, to, side, other } = run
      if (moreImportant(line, other) < 0) continue // the other road is the one to move
      const tiles = line.tiles
      const moved = tiles.slice(from, to + 1).map((t) => t - side)
      const free = moved.every((t) => buildable(map, t) && !index.has(t))
      out.delete(line)
      if (free) {
        out.add({ ...line, tiles: [...tiles.slice(0, from + 1), ...moved, ...tiles.slice(to)] })
        stats.parallelMoved++
      } else {
        out.add({ ...line, tiles: [...tiles.slice(0, from + 1), tiles[from] + side] })
        out.add({ ...line, tiles: [tiles[to] + side, ...tiles.slice(to)] })
        stats.parallelDropped++
      }
      index = tileIndex([...out])
      changed = true
    }
    if (!changed) break
  }
  return [...out]
}

/**
 * The first stretch of `line` that runs straight beside another line on one side, at least
 * `PARALLEL_MIN_TILES` long, where the two don't join: the stretch's first and last index on
 * the line, the offset from a tile of the stretch to the other road, and that road.
 */
function findParallelRun(
  map: ScenarioMap,
  line: RoadLine,
  index: Map<number, RoadLine[]>,
): { from: number; to: number; side: number; other: RoadLine } | null {
  const { tiles } = line
  const own = new Set(tiles)
  let start = -1
  let side = 0
  let other: RoadLine | null = null
  const close = (end: number) => {
    if (other && start >= 0 && end - start + 1 >= PARALLEL_MIN_TILES) {
      return { from: start, to: end, side, other }
    }
    return null
  }
  for (let k = 1; k + 1 < tiles.length; k++) {
    const step = tiles[k + 1] - tiles[k]
    const straight = tiles[k] - tiles[k - 1] === step
    // Beside means across the direction of travel: ±W when moving along x, ±1 along y.
    const across = Math.abs(step) === 1 ? [map.sizeX, -map.sizeX] : [1, -1]
    let match: { side: number; other: RoadLine } | null = null
    if (straight) {
      for (const s of across) {
        const n = tiles[k] + s
        if (own.has(n)) continue
        for (const m of index.get(n) ?? []) {
          if (m === line || sharesNode(m, line)) continue
          const i = m.tiles.indexOf(n)
          const runsAlong =
            (i > 0 && Math.abs(m.tiles[i] - m.tiles[i - 1]) === Math.abs(step)) ||
            (i + 1 < m.tiles.length && Math.abs(m.tiles[i + 1] - m.tiles[i]) === Math.abs(step))
          if (runsAlong) {
            match = { side: s, other: m }
            break
          }
        }
        if (match) break
      }
    }
    if (match && start >= 0 && match.side === side && match.other === other) continue
    const done = close(k - 1)
    if (done) return done
    start = match ? k : -1
    side = match?.side ?? 0
    other = match?.other ?? null
  }
  return close(tiles.length - 2)
}

// ---------------------------------------------------------------------------------------------
// Placing

/** A town the roads can belong to. */
export interface RoadTown {
  /** Map index of the town's centre tile. */
  xy: number
}

export interface PlaceRoadsOptions {
  towns: readonly RoadTown[]
  /** Per tile, the index of the town whose tile it is plus 1, or 0. */
  townTiles?: Uint16Array
}

export interface RoadStats {
  roadTiles: number
  /** Tiles where roads cross without a shared node (Phase 7 bridges them). */
  crossings: number
  /** Road tiles left out because they are on water (Phase 7 bridges or detours them). */
  onWater: number
  /** Tiles levelled to take their pieces, and tiles that couldn't be (left as they were). */
  levelled: number
  unfit: number
}

/** The nearest town by Manhattan distance, the lower index winning ties, or `INVALID_TOWN`. */
export function nearestTown(map: ScenarioMap, i: number, towns: readonly RoadTown[]): number {
  let best = INVALID_TOWN
  let bestDistance = Infinity
  const x = i % map.sizeX
  const y = Math.floor(i / map.sizeX)
  towns.forEach((t, k) => {
    const d = Math.abs((t.xy % map.sizeX) - x) + Math.abs(Math.floor(t.xy / map.sizeX) - y)
    if (d < bestDistance) [best, bestDistance] = [k, d]
  })
  return best
}

/** Crossings: tiles that two lines pass without a node of both there and without either ending. */
export function roadCrossings(lines: readonly RoadLine[]): number[] {
  const out: number[] = []
  for (const [t, at] of tileIndex(lines)) {
    if (at.length < 2) continue
    const through = at.filter((l) => l.tiles[0] !== t && l.tiles[l.tiles.length - 1] !== t)
    if (through.length < 2) continue
    const nodes = through.map((l) => new Set(l.nodes.get(t) ?? []))
    const joined = nodes.some((a, i) =>
      nodes.some((b, j) => j !== i && [...a].some((n) => b.has(n))),
    )
    if (!joined) out.push(t)
  }
  return out.sort((a, b) => a - b)
}

/** The roads' pieces per tile after fitting them to their slopes. */
export interface FittedRoads {
  /** Road pieces by tile, for the tiles that can take them. */
  roads: Map<number, number>
  /** Road tiles whose slope doesn't take their pieces and that couldn't be levelled. */
  unfit: Set<number>
  levelled: number
  /** Road tiles left out because they are on water. */
  onWater: number
}

/**
 * Fits the lines' roads to the land: every tile a road can use gets its pieces (a dead end on a
 * slope is made straight where only that fits), and a tile whose slope doesn't take its pieces is
 * levelled if that changes no water, house or `protect`ed tile. Tiles in `skip` (bridge heads and
 * tunnel ends) get no road pieces. Changes heights only.
 */
export function fitRoads(
  map: ScenarioMap,
  lines: readonly RoadLine[],
  skip: ReadonlySet<number> = new Set(),
  protect: ReadonlySet<number> = skip,
): FittedRoads {
  const fitted: FittedRoads = { roads: new Map(), unfit: new Set(), levelled: 0, onWater: 0 }
  const { roads, unfit } = fitted
  for (const [t, bits] of linePieces(map, lines)) {
    if (!bits || skip.has(t)) continue
    if (buildable(map, t)) roads.set(t, bits)
    else if (map.tileClass(t) === TileClass.water) fitted.onWater++
  }

  // Levelling a tile can change its neighbours' slopes, so they are checked again.
  const queue = [...roads.keys()].sort((a, b) => a - b)
  const queued = new Set(queue)
  for (let q = 0; q < queue.length; q++) {
    const t = queue[q]
    queued.delete(t)
    const bits = roads.get(t)!
    const { slope, z } = map.slope(t % map.sizeX, Math.floor(t / map.sizeX))
    if (roadFitsSlope(slope, bits)) {
      unfit.delete(t)
      continue
    }
    if (isSinglePiece(bits) && roadFitsSlope(slope, bits | mirror(bits))) {
      roads.set(t, bits | mirror(bits))
      continue
    }
    const corners = map.corners(t % map.sizeX, Math.floor(t / map.sizeX))
    const changes = map.lowerCornersDryRun(corners, z)
    if (!levellingIsSafe(map, t, changes, roads, protect)) {
      unfit.add(t)
      continue
    }
    map.lowerCorners(corners, z)
    fitted.levelled++
    unfit.delete(t)
    for (const c of changes) {
      for (const n of tilesAroundCorner(map, c)) {
        if (n !== t && roads.has(n) && !queued.has(n)) {
          queued.add(n)
          queue.push(n)
        }
      }
    }
  }
  return fitted
}

/** The owner, town and verge of a road (or bridge or tunnel) on tile `t`, as the spec says. */
export function roadOwner(
  map: ScenarioMap,
  t: number,
  options: PlaceRoadsOptions,
): { owner: Owner; town: number; roadside: Roadside } {
  const town = options.townTiles?.[t] ?? 0
  return {
    owner: town ? Owner.town : Owner.none,
    town: town ? town - 1 : nearestTown(map, t, options.towns),
    roadside: town ? Roadside.paved : Roadside.grass,
  }
}

/** Writes the fitted roads (all but the unfit tiles) onto the map. Returns the road tiles. */
export function writeRoads(
  map: ScenarioMap,
  fitted: FittedRoads,
  options: PlaceRoadsOptions,
): number {
  let written = 0
  for (const [t, bits] of fitted.roads) {
    if (fitted.unfit.has(t)) continue
    setRoad(map, t, { bits, ...roadOwner(map, t, options) })
    written++
  }
  return written
}

/** Fits and writes the lines' roads, with no bridges, tunnels or detours. */
export function placeRoads(
  map: ScenarioMap,
  lines: readonly RoadLine[],
  options: PlaceRoadsOptions,
): RoadStats {
  const fitted = fitRoads(map, lines)
  return {
    roadTiles: writeRoads(map, fitted, options),
    crossings: roadCrossings(lines).length,
    onWater: fitted.onWater,
    levelled: fitted.levelled,
    unfit: fitted.unfit.size,
  }
}

function isSinglePiece(bits: number): boolean {
  return (
    bits === RoadBits.NW || bits === RoadBits.SW || bits === RoadBits.SE || bits === RoadBits.NE
  )
}

/** The tiles whose corner `c` is. */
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
    if (x + dx >= 0 && y + dy >= 0) out.push(map.index(x + dx, y + dy))
  }
  return out
}

/**
 * Levelling may lower corners of grass, trees and road tiles only: never of water, houses, void,
 * bridges and tunnels, or the `protect`ed tiles (planned bridge heads and tunnel ends).
 */
function levellingIsSafe(
  map: ScenarioMap,
  tile: number,
  changes: readonly number[],
  roads: Map<number, number>,
  protect: ReadonlySet<number>,
): boolean {
  for (const c of changes) {
    for (const n of tilesAroundCorner(map, c)) {
      if (protect.has(n)) return false
      if (n === tile || roads.has(n)) continue
      const cls = map.tileClass(n)
      if (cls !== TileClass.clear && cls !== TileClass.trees) return false
    }
  }
  return true
}
