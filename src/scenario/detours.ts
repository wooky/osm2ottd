/**
 * Detours (docs/scenario/spec.md, "Detours"): the cheapest path for a road from a good tile before
 * a problem to the first good tile after it, over tiles a road can use, with straight bridges as
 * single moves. A* over (tile, direction of travel), so a bridge can require a straight approach
 * and a straight exit. No length limit, only a bound on the search's work.
 */
import { canPassUnder, dirOf, headSlopeFits, MAX_BRIDGE_MIDDLE, stepOf } from './bridges'
import { ScenarioMap, Slope, TileClass } from './map'
import { DiagDir } from './tiles'
import {
  DETOUR_BRIDGE_BASE,
  DETOUR_BRIDGE_PER_TILE,
  DETOUR_OFF_ROUTE,
  DETOUR_ON_ROAD,
  DETOUR_SLOPE,
  DETOUR_STEP,
  DETOUR_TURN,
  MAX_DETOUR_STATES,
} from './tuning'

/** What the search sees of the roads planned so far. */
export interface DetourWorld {
  map: ScenarioMap
  /** Tiles that carry a road already (these can be walked on, but can't be a bridge head). */
  roads: { has(tile: number): boolean }
  /** Tiles a road can't use at all: bridge heads, tunnel ends, tiles that couldn't be levelled. */
  blocked: Set<number>
  /** Tiles under a planned bridge (no second bridge may cross them, no head on them). */
  bridged: Set<number>
  /** Extra cost for stepping on some tiles, such as a crossing to join only if nothing is better. */
  penalty?: Map<number, number>
  /**
   * Whether a tile may become a bridge head that isn't flat or inclined the right way, by being
   * levelled. Defaults to never.
   */
  canLevel?: (tile: number) => boolean
}

export interface PlannedBridge {
  /** The head the road reaches first, the other head, and the direction from `from` to `to`. */
  from: number
  to: number
  dir: DiagDir
}

export interface Detour {
  /** From `from` to `to`; a bridge's two heads follow each other without the tiles between. */
  tiles: number[]
  bridges: PlannedBridge[]
}

/** Whether a road can use tile `i` on the ground: an inner tile of grass or trees, not blocked. */
export function walkable(world: DetourWorld, i: number): boolean {
  const { map } = world
  if (world.blocked.has(i)) return false
  if (!map.isInner(i % map.sizeX, Math.floor(i / map.sizeX))) return false
  // Planned roads aren't on the map yet: they lie on grass or trees like any other usable tile.
  const cls = map.tileClass(i)
  return cls === TileClass.clear || cls === TileClass.trees
}

/** A min-heap of numbers keyed by priority. */
class Heap {
  private keys: number[] = []
  private prio: number[] = []
  get size() {
    return this.keys.length
  }
  push(key: number, p: number) {
    const { keys, prio } = this
    keys.push(key)
    prio.push(p)
    let i = keys.length - 1
    while (i > 0) {
      const up = (i - 1) >> 1
      if (prio[up] <= prio[i]) break
      ;[keys[up], keys[i]] = [keys[i], keys[up]]
      ;[prio[up], prio[i]] = [prio[i], prio[up]]
      i = up
    }
  }
  pop(): number {
    const { keys, prio } = this
    const top = keys[0]
    const lastK = keys.pop()!
    const lastP = prio.pop()!
    if (keys.length) {
      keys[0] = lastK
      prio[0] = lastP
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < keys.length && prio[l] < prio[m]) m = l
        if (r < keys.length && prio[r] < prio[m]) m = r
        if (m === i) break
        ;[keys[m], keys[i]] = [keys[i], keys[m]]
        ;[prio[m], prio[i]] = [prio[i], prio[m]]
        i = m
      }
    }
    return top
  }
}

/** No direction yet (the start, when the road's way in isn't known). */
const NONE = 4

/**
 * The cheapest detour from `from` (reached going `fromDir`) to `to`, or null if there is none
 * within `MAX_DETOUR_STATES` steps of the search. Costs (`tuning.ts`): each tile, less on an
 * existing road, more on a slope, more for a turn and the further it strays from the straight
 * line between the ends; a bridge costs a base plus a cost per tile.
 */
export function findDetour(
  world: DetourWorld,
  from: number,
  fromDir: DiagDir | undefined,
  to: number,
): Detour | null {
  const { map } = world
  const W = map.sizeX
  const [ax, ay] = [from % W, Math.floor(from / W)]
  const [bx, by] = [to % W, Math.floor(to / W)]
  const len2 = (bx - ax) ** 2 + (by - ay) ** 2
  /** Distance from tile `i` to the straight segment between the ends. */
  const offRoute = (i: number) => {
    const [x, y] = [i % W, Math.floor(i / W)]
    const t = len2
      ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2))
      : 0
    return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))
  }
  const h = (i: number) =>
    DETOUR_ON_ROAD * (Math.abs((i % W) - bx) + Math.abs(Math.floor(i / W) - by))
  const stepCost = (i: number, turn: boolean) =>
    (world.roads.has(i) ? DETOUR_ON_ROAD : DETOUR_STEP) +
    (map.slope(i % W, Math.floor(i / W)).slope === Slope.flat ? 0 : DETOUR_SLOPE) +
    (turn ? DETOUR_TURN : 0) +
    DETOUR_OFF_ROUTE * offRoute(i) +
    (world.penalty?.get(i) ?? 0)

  // A state is a tile, the direction it was entered in (NONE at the start) and whether it is a
  // bridge's far head, from which the road must go straight on.
  const key = (tile: number, dir: number, straight: boolean) =>
    (tile * 5 + dir) * 2 + (straight ? 1 : 0)
  const tileOf = (k: number) => Math.floor(k / 10)
  const dirOfKey = (k: number) => Math.floor(k / 2) % 5
  const straightOf = (k: number) => k % 2 === 1

  const cost = new Map<number, number>()
  const parent = new Map<number, number>()
  const heap = new Heap()
  const start = key(from, fromDir ?? NONE, false)
  cost.set(start, 0)
  parent.set(start, -1)
  heap.push(start, h(from))

  const relax = (k: number, next: number, c: number) => {
    if (c < (cost.get(next) ?? Infinity)) {
      cost.set(next, c)
      parent.set(next, k)
      heap.push(next, c + h(tileOf(next)))
    }
  }

  let expanded = 0
  while (heap.size) {
    const k = heap.pop()
    const tile = tileOf(k)
    const g = cost.get(k)!
    if (tile === to) {
      // The search is over tiles and directions, so a path may come back to a tile, going round
      // to turn where a bridge lands. A road can't cross itself there, and the tile could become
      // the head of two bridges, which OpenTTD can't load: look on for another way in.
      const found = reconstruct(map, parent, k, tileOf)
      if (new Set(found.tiles).size === found.tiles.length) return found
      continue
    }
    if (++expanded > MAX_DETOUR_STATES) return null
    const dir = dirOfKey(k)
    const dirs: DiagDir[] = straightOf(k)
      ? [dir as DiagDir]
      : [DiagDir.NE, DiagDir.SE, DiagDir.SW, DiagDir.NW]
    for (const d of dirs) {
      if (dir !== NONE && d === (dir + 2) % 4) continue // no turning back
      const n = tile + stepOf(map, d)
      if (n < 0 || n >= map.size || dirOf(map, tile, n) === undefined) continue
      if (walkable(world, n)) relax(k, key(n, d, false), g + stepCost(n, dir !== NONE && d !== dir))
    }
    // A bridge from here, straight on, where the next tile can't simply be walked on or is a road.
    if (dir !== NONE && !straightOf(k) && canBeHead(world, tile, dir as DiagDir)) {
      const next = tile + stepOf(map, dir as DiagDir)
      if (!walkable(world, next) || world.roads.has(next) || world.penalty?.has(next)) {
        for (const far of bridgeEnds(world, tile, dir as DiagDir)) {
          const middle = Math.abs(far - tile) / Math.abs(stepOf(map, dir as DiagDir)) - 1
          const c = g + DETOUR_BRIDGE_BASE + DETOUR_BRIDGE_PER_TILE * (middle + 1)
          relax(k, key(far, dir, true), c)
        }
      }
    }
  }
  return null
}

/** Whether `tile`, reached going `dir`, can be a bridge head for a bridge going on that way. */
function canBeHead(world: DetourWorld, tile: number, dir: DiagDir): boolean {
  if (world.roads.has(tile) || world.bridged.has(tile) || !walkable(world, tile)) return false
  const { slope } = world.map.slope(tile % world.map.sizeX, Math.floor(tile / world.map.sizeX))
  return headSlopeFits(slope, dir) || (world.canLevel?.(tile) ?? false)
}

/** The far heads a bridge from `head` going `dir` can land on, nearest first. */
function bridgeEnds(world: DetourWorld, head: number, dir: DiagDir): number[] {
  const { map } = world
  const step = stepOf(map, dir)
  const z = map.slope(head % map.sizeX, Math.floor(head / map.sizeX)).z
  const out: number[] = []
  let t = head
  for (let k = 0; k <= MAX_BRIDGE_MIDDLE; k++) {
    t += step
    if (t < 0 || t >= map.size || !map.isInner(t % map.sizeX, Math.floor(t / map.sizeX))) break
    if (
      k > 0 &&
      map.slope(t % map.sizeX, Math.floor(t / map.sizeX)).z === z &&
      canBeHead(world, t, ((dir + 2) % 4) as DiagDir)
    ) {
      out.push(t)
    }
    // Every tile before the far head is a middle tile and must let the bridge pass.
    if (world.blocked.has(t) || world.bridged.has(t) || !canPassUnder(map, t, z)) break
  }
  return out
}

function reconstruct(
  map: ScenarioMap,
  parent: Map<number, number>,
  end: number,
  tileOf: (k: number) => number,
): Detour {
  const tiles: number[] = []
  for (let k = end; k !== -1; k = parent.get(k)!) tiles.push(tileOf(k))
  tiles.reverse()
  const bridges: PlannedBridge[] = []
  for (let i = 1; i < tiles.length; i++) {
    if (dirOf(map, tiles[i - 1], tiles[i]) !== undefined) continue
    const d = tiles[i] - tiles[i - 1]
    const unit = Math.abs(d) < map.sizeX ? Math.sign(d) : Math.sign(d) * map.sizeX
    bridges.push({
      from: tiles[i - 1],
      to: tiles[i],
      dir: dirOf(map, tiles[i - 1], tiles[i - 1] + unit)!,
    })
  }
  return { tiles, bridges }
}
