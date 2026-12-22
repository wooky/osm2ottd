/**
 * Road bridges and tunnels as OpenTTD 15.3 allows them (`tunnelbridge_cmd.cpp`,
 * `table/bridge_land.h`; docs/scenario/spec.md, "Bridges and tunnels").
 *
 * A bridge runs straight along X or Y from one head to the other over at least one middle tile.
 * Each head is flat or inclined down towards the bridge (otherwise it is levelled first), and both
 * stand at the same height `z` (their lowest corner); the deck is at `z + 1`. Every middle tile's
 * highest corner is at most `z`, and its lowest more than `z − 12` (`max_bridge_height`).
 *
 * A tunnel starts on a tile inclined up in the tunnel's direction and runs straight until the first
 * tile at the same height, which must be inclined the other way; the tiles in between are higher.
 */
import { ScenarioMap, Slope, TileClass } from './map'
import { DiagDir } from './tiles'

/** `max_bridge_length` and `max_tunnel_length` (the default settings). */
export const MAX_BRIDGE_MIDDLE = 64
export const MAX_TUNNEL_MIDDLE = 64
/** `max_bridge_height`: how far below the deck the ground may be. */
export const MAX_BRIDGE_HEIGHT = 12

/** `_orig_bridge`: year available, middle tiles allowed, top speed. Index is the bridge type. */
export const BRIDGE_TYPES: readonly { year: number; min: number; max: number; speed: number }[] = [
  { year: 0, min: 0, max: 0xffff, speed: 32 }, // wooden
  { year: 0, min: 0, max: 2, speed: 48 }, // concrete
  { year: 1930, min: 0, max: 5, speed: 64 }, // girder, steel
  { year: 0, min: 2, max: 10, speed: 80 }, // suspension, concrete
  { year: 1930, min: 3, max: 0xffff, speed: 96 }, // suspension, steel
  { year: 1930, min: 3, max: 0xffff, speed: 112 }, // suspension, steel (yellow)
  { year: 1930, min: 3, max: 7, speed: 160 }, // cantilever, steel
  { year: 1930, min: 3, max: 8, speed: 208 }, // cantilever, steel (brown)
  { year: 1930, min: 3, max: 9, speed: 240 }, // cantilever, steel (red)
  { year: 1930, min: 0, max: 2, speed: 256 }, // girder, steel
  { year: 1995, min: 2, max: 0xffff, speed: 320 }, // tubular, steel
  { year: 2005, min: 2, max: 0xffff, speed: 512 }, // tubular, steel (yellow)
  { year: 2010, min: 2, max: 0xffff, speed: 608 }, // tubular, silicon
]

/** The fastest bridge type available in `year` for `middle` tiles (the wooden one always is). */
export function bridgeType(year: number, middle: number): number {
  let best = 0
  BRIDGE_TYPES.forEach((b, k) => {
    if (
      b.year <= year &&
      middle >= b.min &&
      middle <= b.max &&
      b.speed > BRIDGE_TYPES[best].speed
    ) {
      best = k
    }
  })
  return best
}

/** The map index offset of one step in each direction. */
export function stepOf(map: ScenarioMap, dir: DiagDir): number {
  return [-1, map.sizeX, 1, -map.sizeX][dir] // NE, SE, SW, NW
}

/** The direction of the step from `from` to its neighbour `to`, or undefined. */
export function dirOf(map: ScenarioMap, from: number, to: number): DiagDir | undefined {
  const d = to - from
  if (d === -1) return DiagDir.NE
  if (d === map.sizeX) return DiagDir.SE
  if (d === 1) return DiagDir.SW
  if (d === -map.sizeX) return DiagDir.NW
  return undefined
}

export function reverse(dir: DiagDir): DiagDir {
  return ((dir + 2) % 4) as DiagDir
}

/** The inclined slope that rises in each direction: walking that way goes uphill. */
const RISING: Record<DiagDir, number> = {
  [DiagDir.NE]: Slope.NE,
  [DiagDir.SE]: Slope.SE,
  [DiagDir.SW]: Slope.SW,
  [DiagDir.NW]: Slope.NW,
}

function tileSlope(map: ScenarioMap, i: number) {
  return map.slope(i % map.sizeX, Math.floor(i / map.sizeX))
}

function tileMaxZ(map: ScenarioMap, i: number): number {
  const [n, w, e, s] = map.corners(i % map.sizeX, Math.floor(i / map.sizeX))
  return Math.max(map.height[n], map.height[w], map.height[e], map.height[s])
}

/**
 * Whether a head's slope is one a bridge in direction `dir` (from this head towards the other)
 * takes without levelling: flat, or inclined down towards the bridge, which is rising the other way.
 */
export function headSlopeFits(slope: number, dir: DiagDir): boolean {
  return slope === Slope.flat || slope === RISING[reverse(dir)]
}

/** Whether a bridge with its deck one above `z` may pass over tile `i`. */
export function canPassUnder(map: ScenarioMap, i: number, z: number): boolean {
  const cls = map.tileClass(i)
  if (cls === TileClass.house || cls === TileClass.void || cls === TileClass.tunnelBridge) {
    return false
  }
  if (map.type[i] & 0x0c) return false // a bridge above already
  if (!map.isInner(i % map.sizeX, Math.floor(i / map.sizeX))) return false
  return tileMaxZ(map, i) <= z && tileSlope(map, i).z > z - MAX_BRIDGE_HEIGHT
}

/** Where a road tunnel from `start` fits, as `CmdBuildTunnel` finds its other end. */
export interface TunnelFit {
  start: number
  end: number
  dir: DiagDir
  z: number
}

/**
 * The tunnel that starts at `start` going `dir`, if one fits: `start` inclined up in `dir`, the
 * tiles after it higher, ending at the first tile at `start`'s height, which is inclined up the
 * other way, within `MAX_TUNNEL_MIDDLE` tiles, neither end on water.
 */
export function fitTunnel(map: ScenarioMap, start: number, dir: DiagDir): TunnelFit | null {
  const { slope, z } = tileSlope(map, start)
  if (slope !== RISING[dir] || map.tileClass(start) === TileClass.water) return null
  const step = stepOf(map, dir)
  let t = start
  for (let k = 0; k <= MAX_TUNNEL_MIDDLE; k++) {
    t += step
    const x = t % map.sizeX
    const y = Math.floor(t / map.sizeX)
    // The void ring stops the walk before a step along x could wrap to the next row.
    if (t < 0 || t >= map.size || !map.isInner(x, y)) return null
    const here = map.slope(x, y)
    if (here.z === z) {
      if (here.slope !== RISING[reverse(dir)] || map.tileClass(t) === TileClass.water) return null
      return k === 0 ? null : { start, end: t, dir, z }
    }
    if (here.z < z) return null // the ground dips below the tunnel: it would come out in the air
  }
  return null
}

/**
 * Bridge heads that OpenTTD's `GetBridgeEnd` can't pair: it walks from a head in the head's
 * direction until it meets a head facing back, with no bound, so a head without one (for
 * example a tile made the head of two bridges) runs it off the map and the game crashes while
 * loading. Every head should pair; the scenario checks this on what it builds.
 */
export function unpairedBridgeHeads(map: ScenarioMap): number[] {
  const isHead = (i: number) =>
    map.tileClass(i) === TileClass.tunnelBridge && (map.m5[i] & 0x80) !== 0
  const unpaired: number[] = []
  for (let i = 0; i < map.size; i++) {
    if (!isHead(i)) continue
    const dir = (map.m5[i] & 3) as DiagDir
    const back = reverse(dir)
    const step = stepOf(map, dir)
    let x = map.x(i)
    let y = map.y(i)
    let j = i
    let paired = false
    for (;;) {
      x += [-1, 0, 1, 0][dir]
      y += [0, 1, 0, -1][dir]
      if (x < 0 || y < 0 || x >= map.sizeX || y >= map.sizeY) break
      j += step
      if (isHead(j) && (map.m5[j] & 3) === back) {
        paired = true
        break
      }
    }
    if (!paired) unpaired.push(i)
  }
  return unpaired
}
