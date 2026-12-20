/**
 * Bridges, tunnels and detours (docs/scenario/spec.md, "Bridges and tunnels", "Detours"): from the
 * planned road lines to the roads on the map.
 *
 * 1. Real tunnels (`tunnel=*` ways) where OpenTTD can build them; otherwise the road goes over.
 * 2. Roads that cross at right angles without a shared node: the one OSM puts on a bridge (or the
 *    higher `layer`, or else the less important road) is to go over the other.
 * 3. Each line's problem stretches (water, a crossing to go over, a tile that couldn't be levelled)
 *    are rerouted by `findDetour` between good tiles on either side, which takes bridges where
 *    they fit. A crossing with no bridge is joined after all; anything else with no path cuts the
 *    road there, and is counted.
 * 4. The roads are fitted to their slopes; tiles that can't be levelled are detoured round in the
 *    next round, for a few rounds.
 */
import {
  bridgeType,
  dirOf,
  fitTunnel,
  headSlopeFits,
  reverse,
  stepOf,
  type TunnelFit,
} from './bridges'
import { findDetour, walkable, type DetourWorld, type PlannedBridge } from './detours'
import { ScenarioMap, TileClass } from './map'
import type { RoadLine } from './roadInput'
import { fitRoads, roadOwner, writeRoads, type FittedRoads, type PlaceRoadsOptions } from './roads'
import { Axis, DiagDir, setBridgeAbove, setRoadBridgeHead, setRoadTunnel } from './tiles'
import { DETOUR_JOIN_CROSSING, DETOUR_MARGIN, DETOUR_ROUNDS, TUNNEL_PORTAL_TILES } from './tuning'

export interface NetworkOptions extends PlaceRoadsOptions {
  startYear: number
}

export interface BuiltBridge extends PlannedBridge {
  type: number
}

export interface NetworkStats {
  roadTiles: number
  levelled: number
  /** Road tiles that couldn't be fitted even after the detour rounds (left out). */
  unfit: number
  bridges: number
  /** Of those, bridges over another road. */
  roadBridges: number
  tunnels: number
  /** Stretches rerouted, and the tiles the reroutes added over the stretches they replaced. */
  detours: number
  detourTiles: number
  /** Lines shortened because they ended on a problem (on water, say) with nothing beyond. */
  endsCut: number
  /** Crossings without a junction that were joined because no bridge fitted. */
  joinedCrossings: number
  /** Problem stretches with no way round: the road stops there. */
  unconnected: number
}

export interface RoadNetwork {
  lines: RoadLine[]
  bridges: BuiltBridge[]
  tunnels: TunnelFit[]
  stats: NetworkStats
}

/** How many lines use each tile: the roads the detour search may walk on. */
class RoadCount {
  private count = new Map<number, number>()
  has(t: number): boolean {
    return this.count.has(t)
  }
  add(tiles: readonly number[]): void {
    for (const t of tiles) this.count.set(t, (this.count.get(t) ?? 0) + 1)
  }
  remove(tiles: readonly number[]): void {
    for (const t of tiles) {
      const n = (this.count.get(t) ?? 0) - 1
      if (n > 0) this.count.set(t, n)
      else this.count.delete(t)
    }
  }
}

/** More important first: by rank, then the longer line, then the lower way id. */
function moreImportant(a: RoadLine, b: RoadLine): number {
  return b.rank - a.rank || b.tiles.length - a.tiles.length || a.way - b.way
}

/** The axis a line runs along through its tile `k`, if it goes straight through it. */
function axisAt(map: ScenarioMap, line: RoadLine, k: number): Axis | undefined {
  const { tiles } = line
  if (k === 0 || k === tiles.length - 1) return undefined
  const a = dirOf(map, tiles[k - 1], tiles[k])
  const b = dirOf(map, tiles[k], tiles[k + 1])
  if (a === undefined || a !== b) return undefined
  return a === DiagDir.NE || a === DiagDir.SW ? Axis.X : Axis.Y
}

/** Whether the line's tiles `k` and `k + 1` are the two ends of a bridge or tunnel. */
function jumpsAfter(map: ScenarioMap, tiles: readonly number[], k: number): boolean {
  return k + 1 < tiles.length && dirOf(map, tiles[k], tiles[k + 1]) === undefined
}

export function buildRoadNetwork(
  map: ScenarioMap,
  input: readonly RoadLine[],
  options: NetworkOptions,
): RoadNetwork {
  const stats: NetworkStats = {
    roadTiles: 0,
    levelled: 0,
    unfit: 0,
    bridges: 0,
    roadBridges: 0,
    tunnels: 0,
    detours: 0,
    detourTiles: 0,
    endsCut: 0,
    joinedCrossings: 0,
    unconnected: 0,
  }
  const input0 = input.map((l) => ({ ...l, tiles: [...l.tiles] })).sort(moreImportant)
  const tunnels = buildTunnels(map, input0)
  stats.tunnels = tunnels.length

  const crossBad = crossingsToBridge(map, input0)
  const lines = chainLines(input0, crossBad)

  const structures = new Set<number>()
  for (const t of tunnels) structures.add(t.start).add(t.end)
  const roads = new RoadCount()
  const world: DetourWorld = {
    map,
    roads,
    blocked: new Set(structures),
    bridged: new Set(),
    penalty: new Map(),
  }
  for (const l of lines) roads.add(l.tiles)
  world.canLevel = (t) => canLevelHead(map, t, world)

  const bridges: PlannedBridge[] = []
  const bridgeOverRoad = new Set<PlannedBridge>()

  let fitted: FittedRoads | null = null
  for (let round = 0; round < DETOUR_ROUNDS; round++) {
    for (let li = 0; li < lines.length; li++) {
      rerouteLine(map, lines, li, world, roads, crossBad, bridges, bridgeOverRoad, stats)
    }
    const protect = new Set(structures)
    for (const b of bridges) protect.add(b.from).add(b.to)
    fitted = fitRoads(map, lines, protect, protect)
    stats.levelled += fitted.levelled
    if (!fitted.unfit.size || round === DETOUR_ROUNDS - 1) break
    for (const t of fitted.unfit) world.blocked.add(t)
  }

  // Write: roads, then bridges and tunnels over them.
  stats.roadTiles = writeRoads(map, fitted!, options)
  stats.unfit = fitted!.unfit.size
  const built: BuiltBridge[] = []
  for (const b of bridges) {
    const step = stepOf(map, b.dir)
    const middle = Math.abs(b.to - b.from) / Math.abs(step) - 1
    const type = bridgeType(options.startYear, middle)
    for (const [head, dir] of [
      [b.from, b.dir],
      [b.to, reverse(b.dir)],
    ] as const) {
      setRoadBridgeHead(map, head, {
        owner: roadOwner(map, head, options).owner,
        bridgeType: type,
        dir,
      })
    }
    const axis = b.dir === DiagDir.NE || b.dir === DiagDir.SW ? Axis.X : Axis.Y
    for (let t = b.from + step; t !== b.to; t += step) setBridgeAbove(map, t, axis)
    built.push({ ...b, type })
  }
  stats.bridges = built.length
  stats.roadBridges = bridgeOverRoad.size
  for (const t of tunnels) {
    const owner = roadOwner(map, t.start, options).owner
    setRoadTunnel(map, t.start, { owner, dir: t.dir })
    setRoadTunnel(map, t.end, { owner, dir: reverse(t.dir) })
  }
  return { lines, bridges: built, tunnels, stats }
}

/**
 * Real tunnels: a `tunnel=*` line where OpenTTD can build one. The entrance may be any of the
 * line's first `TUNNEL_PORTAL_TILES` tiles going its way, or of its last ones going back, since a
 * portal rarely falls exactly on the way's first tile; the other end must be on the line too, with
 * the road going straight into and out of the tunnel. The line then jumps from one end to the
 * other. Tunnels at the same height can't cross, and other lines may only meet the ends from
 * outside.
 */
function buildTunnels(map: ScenarioMap, lines: RoadLine[]): TunnelFit[] {
  const out: TunnelFit[] = []
  const under = new Map<number, number>() // tunnel tiles below ground, by tile: their height
  const ends = new Set<number>()
  const outside = (line: RoadLine, end: number, away: number) =>
    lines.every((l) => {
      if (l === line) return true
      const k = l.tiles.indexOf(end)
      if (k < 0) return true
      const neighbours = [l.tiles[k - 1], l.tiles[k + 1]].filter((n) => n !== undefined)
      return neighbours.every((n) => n === end + away)
    })

  /** The tunnel entered at index `k` going towards index `k + toward` (±1), if it fits. */
  const tryAt = (line: RoadLine, k: number, toward: 1 | -1): boolean => {
    const { tiles } = line
    const dir = dirOf(map, tiles[k], tiles[k + toward])
    if (dir === undefined) return false
    const fit = fitTunnel(map, tiles[k], dir)
    if (!fit) return false
    const step = stepOf(map, dir)
    // The far end on the line beyond the entrance, the road straight into and out of the tunnel.
    let m = -1
    for (let j = k + toward; j >= 0 && j < tiles.length; j += toward) {
      if (tiles[j] === fit.end) m = j
    }
    if (m < 0) return false
    const before = tiles[k - toward]
    const after = tiles[m + toward]
    if (before !== undefined && before !== fit.start - step) return false
    if (after !== undefined && after !== fit.end + step) return false
    if (ends.has(fit.start) || ends.has(fit.end)) return false
    for (let t = fit.start + step; t !== fit.end; t += step)
      if (under.get(t) === fit.z) return false
    if (!outside(line, fit.start, -step) || !outside(line, fit.end, step)) return false
    for (let t = fit.start + step; t !== fit.end; t += step) under.set(t, fit.z)
    ends.add(fit.start).add(fit.end)
    const [lo, hi] = toward === 1 ? [k, m] : [m, k]
    line.tiles = [...tiles.slice(0, lo + 1), ...tiles.slice(hi)]
    out.push(fit)
    return true
  }

  for (const line of lines) {
    const n = line.tiles.length
    if (!line.tunnel || n < 3) continue
    for (let k = 0; k < Math.min(TUNNEL_PORTAL_TILES, n - 1); k++) {
      if (tryAt(line, k, 1) || tryAt(line, n - 1 - k, -1)) break
    }
  }
  return out
}

/**
 * Crossings to go over: for each tile two lines pass straight through at right angles without a
 * shared node there, the tile is a problem for the line that should go over (the one OSM marks as
 * a bridge, else the one with the higher `layer`, else the less important one), with the line it
 * crosses.
 */
function crossingsToBridge(
  map: ScenarioMap,
  lines: readonly RoadLine[],
): Map<RoadLine, Map<number, RoadLine>> {
  const at = new Map<number, { line: RoadLine; k: number }[]>()
  for (const line of lines) {
    line.tiles.forEach((t, k) => {
      const list = at.get(t)
      if (list) list.push({ line, k })
      else at.set(t, [{ line, k }])
    })
  }
  const out = new Map<RoadLine, Map<number, RoadLine>>()
  for (const [t, here] of at) {
    if (here.length < 2) continue
    for (let a = 0; a < here.length; a++) {
      for (let b = a + 1; b < here.length; b++) {
        const [p, q] = [here[a], here[b]]
        if (p.line === q.line) continue
        const ap = axisAt(map, p.line, p.k)
        const aq = axisAt(map, q.line, q.k)
        if (ap === undefined || aq === undefined || ap === aq) continue
        const np = p.line.nodes.get(t) ?? []
        const nq = new Set(q.line.nodes.get(t) ?? [])
        if (np.some((n) => nq.has(n))) continue
        const [over, under] = goesOver(p.line, q.line) ? [p.line, q.line] : [q.line, p.line]
        const crossed = out.get(over)
        if (crossed) crossed.set(t, under)
        else out.set(over, new Map([[t, under]]))
      }
    }
  }
  return out
}

/**
 * Joins lines that meet end to end where no other line touches the tile, such as a road and the
 * OSM bridge way that carries it on over a river, so that a problem there lies inside one line and
 * gets bridged or detoured rather than cutting both lines back to the bank. The crossings found
 * before are moved over to the joined lines.
 */
function chainLines(
  lines: readonly RoadLine[],
  crossBad: Map<RoadLine, Map<number, RoadLine>>,
): RoadLine[] {
  const linesAt = new Map<number, number>()
  const endsAt = new Map<number, RoadLine[]>()
  for (const line of lines) {
    for (const t of new Set(line.tiles)) linesAt.set(t, (linesAt.get(t) ?? 0) + 1)
    const [first, last] = [line.tiles[0], line.tiles[line.tiles.length - 1]]
    if (line.tiles.length < 2 || first === last) continue
    for (const t of [first, last]) {
      const here = endsAt.get(t)
      if (here) here.push(line)
      else endsAt.set(t, [line])
    }
  }
  const into = new Map<RoadLine, RoadLine>()
  const current = (l: RoadLine): RoadLine => {
    let c = l
    while (into.has(c)) c = into.get(c)!
    return c
  }
  const reversed = (l: RoadLine): RoadLine | undefined =>
    l.oneway ? undefined : { ...l, tiles: [...l.tiles].reverse() }
  for (const [t, here] of endsAt) {
    if (here.length !== 2 || linesAt.get(t) !== 2) continue
    let a: RoadLine | undefined = current(here[0])
    let b: RoadLine | undefined = current(here[1])
    if (a === b) continue
    const [ra, rb] = [a, b]
    if (a.tiles[a.tiles.length - 1] !== t) a = reversed(a)
    if (b && b.tiles[0] !== t) b = reversed(b)
    if (!a || !b || a.tiles[a.tiles.length - 1] !== t || b.tiles[0] !== t) continue
    const main = moreImportant(a, b) <= 0 ? a : b
    const joined: RoadLine = {
      ...main,
      bridge: a.bridge && b.bridge,
      tunnel: a.tunnel && b.tunnel,
      tiles: [...a.tiles, ...b.tiles.slice(1)],
      nodes: new Map([...a.nodes, ...b.nodes]),
    }
    joined.nodes.set(t, [...new Set([...(a.nodes.get(t) ?? []), ...(b.nodes.get(t) ?? [])])])
    const crossed = new Map([...(crossBad.get(ra) ?? []), ...(crossBad.get(rb) ?? [])])
    crossBad.delete(ra)
    crossBad.delete(rb)
    if (crossed.size) crossBad.set(joined, crossed)
    into.set(ra, joined).set(rb, joined)
  }
  for (const crossed of crossBad.values()) {
    for (const [t, under] of crossed) crossed.set(t, current(under))
  }
  return lines
    .filter((l) => !into.has(l))
    .concat([...new Set([...into.keys()].map(current))])
    .sort(moreImportant)
}

function goesOver(a: RoadLine, b: RoadLine): boolean {
  if (a.bridge !== b.bridge) return a.bridge
  if (a.layer !== b.layer) return a.layer > b.layer
  return moreImportant(a, b) > 0
}

/** Whether a tile could be levelled for a bridge head without touching anything but grass. */
function canLevelHead(map: ScenarioMap, t: number, world: DetourWorld): boolean {
  const corners = map.corners(t % map.sizeX, Math.floor(t / map.sizeX))
  const { z } = map.slope(t % map.sizeX, Math.floor(t / map.sizeX))
  for (const c of map.lowerCornersDryRun(corners, z)) {
    const x = c % map.sizeX
    const y = Math.floor(c / map.sizeX)
    for (const [dx, dy] of [
      [-1, -1],
      [0, -1],
      [-1, 0],
      [0, 0],
    ]) {
      const n = map.index(Math.max(0, x + dx), Math.max(0, y + dy))
      if (n === t) continue
      const cls = map.tileClass(n)
      if (world.roads.has(n) || world.blocked.has(n) || world.bridged.has(n)) return false
      if (cls !== TileClass.clear && cls !== TileClass.trees) return false
    }
  }
  return true
}

/** The problem stretches of a line, as index ranges, with close ones merged. */
function problemRuns(
  map: ScenarioMap,
  line: RoadLine,
  world: DetourWorld,
  crossings: ReadonlyMap<number, RoadLine> | undefined,
): { from: number; to: number; crossingsOnly: boolean }[] {
  const runs: { from: number; to: number; crossingsOnly: boolean }[] = []
  line.tiles.forEach((t, k) => {
    // The line's own bridge heads and tunnel ends are fine, though no other road may use them.
    if (jumpsAfter(map, line.tiles, k) || (k > 0 && jumpsAfter(map, line.tiles, k - 1))) return
    const crossing = crossings?.has(t) ?? false
    if (!crossing && walkable(world, t)) return
    const last = runs[runs.length - 1]
    if (last && k - last.to <= 2 * DETOUR_MARGIN + 1 && !jumpBetween(map, line.tiles, last.to, k)) {
      last.to = k
      last.crossingsOnly &&= crossing
    } else {
      runs.push({ from: k, to: k, crossingsOnly: crossing })
    }
  })
  return runs
}

function jumpBetween(map: ScenarioMap, tiles: readonly number[], a: number, b: number): boolean {
  for (let k = a; k < b; k++) if (jumpsAfter(map, tiles, k)) return true
  return false
}

/** Reroutes each problem stretch of `lines[li]`, last first, splitting the line where it can't. */
function rerouteLine(
  map: ScenarioMap,
  lines: RoadLine[],
  li: number,
  world: DetourWorld,
  roads: RoadCount,
  crossBad: Map<RoadLine, Map<number, RoadLine>>,
  bridges: PlannedBridge[],
  overRoad: Set<PlannedBridge>,
  stats: NetworkStats,
): void {
  const line = lines[li]
  const crossings = crossBad.get(line)
  const runs = problemRuns(map, line, world, crossings)
  for (let r = runs.length - 1; r >= 0; r--) {
    const { from, to, crossingsOnly } = runs[r]
    const tiles = line.tiles
    // The good tiles to detour between: up to DETOUR_MARGIN either side, not past a jump.
    let s = from - 1
    while (s > 0 && from - 1 - s < DETOUR_MARGIN && !jumpsAfter(map, tiles, s - 1)) s--
    let e = to + 1
    while (e < tiles.length - 1 && e - to - 1 < DETOUR_MARGIN && !jumpsAfter(map, tiles, e)) e++
    if (s < 0 || e >= tiles.length) {
      // The problem is at an end of the line: it just stops before it.
      if (crossingsOnly) continue
      stats.endsCut++
      roads.remove(tiles)
      line.tiles = s < 0 ? tiles.slice(to + 1) : tiles.slice(0, from)
      roads.add(line.tiles)
      continue
    }
    const released = tiles.slice(s + 1, e)
    roads.remove(released)
    // Joining the road it should cross costs extra anywhere along that road, not only at the
    // crossing, so the detour doesn't simply join it a tile further on.
    for (let k = from; k <= to; k++) {
      const under = crossings?.get(tiles[k])
      if (under) for (const t of under.tiles) world.penalty!.set(t, DETOUR_JOIN_CROSSING)
    }
    const fromDir = s > 0 ? dirOf(map, tiles[s - 1], tiles[s]) : undefined
    const detour = findDetour(world, tiles[s], fromDir, tiles[e])
    world.penalty!.clear()
    if (detour) {
      const middle = detour.tiles.slice(1, -1)
      line.tiles = [...tiles.slice(0, s + 1), ...middle, ...tiles.slice(e)]
      roads.add(middle)
      stats.detours++
      stats.detourTiles += middle.length - released.length
      for (const b of detour.bridges) {
        bridges.push(b)
        world.blocked.add(b.from).add(b.to)
        // A head that isn't flat or inclined towards the bridge is levelled now (the search only
        // picks such a head where that touches nothing but grass), so later fitting sees it.
        for (const [head, dir] of [
          [b.from, b.dir],
          [b.to, reverse(b.dir)],
        ] as const) {
          const [x, y] = [head % map.sizeX, Math.floor(head / map.sizeX)]
          const { slope, z } = map.slope(x, y)
          if (!headSlopeFits(slope, dir)) map.lowerCorners(map.corners(x, y), z)
        }
        const step = stepOf(map, b.dir)
        let overARoad = false
        for (let t = b.from + step; t !== b.to; t += step) {
          world.bridged.add(t)
          if (roads.has(t)) overARoad = true
        }
        if (overARoad) overRoad.add(b)
      }
      if (crossingsOnly && !detour.bridges.length) stats.joinedCrossings++
      continue
    }
    if (crossingsOnly) {
      // No way over: the roads join where they cross.
      roads.add(released)
      stats.joinedCrossings++
      continue
    }
    // No way round: the road stops on both sides of the problem.
    stats.unconnected++
    line.tiles = tiles.slice(0, from)
    roads.add(tiles.slice(s + 1, from))
    const rest = { ...line, tiles: tiles.slice(to + 1) }
    roads.add(tiles.slice(to + 1, e))
    if (rest.tiles.length) lines.push(rest)
  }
}
