import { describe, expect, it } from 'vitest'
import { bridgeType, dirOf, fitTunnel, unpairedBridgeHeads } from './bridges'
import { buildRoadNetwork, type RoadNetwork } from './crossings'
import { findDetour } from './detours'
import { ScenarioMap, Slope, TileClass } from './map'
import type { RoadLine } from './roadInput'
import { DiagDir, placeHouse, setRiver } from './tiles'

/** A map of `w × h` with corner heights from `h`. */
function terrain(w: number, h: number, height: (x: number, y: number) => number): ScenarioMap {
  const map = new ScenarioMap(w, h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) map.height[map.index(x, y)] = height(x, y)
  expect(map.heightsValid()).toBe(true)
  return map
}

function water(map: ScenarioMap, inside: (x: number, y: number) => boolean): void {
  for (let y = 0; y < map.sizeY; y++) {
    for (let x = 0; x < map.sizeX; x++) if (inside(x, y)) setRiver(map, map.index(x, y), 0)
  }
}

function path(map: ScenarioMap, [x0, y0]: number[], [x1, y1]: number[]): number[] {
  const out: number[] = []
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
  for (let k = 0; k <= n; k++) {
    out.push(map.index(x0 + Math.sign(x1 - x0) * k, y0 + Math.sign(y1 - y0) * k))
  }
  return out
}

let nextWay = 1
function line(tiles: number[], extra: Partial<RoadLine> = {}): RoadLine {
  return {
    way: nextWay++,
    rank: 16,
    link: false,
    oneway: false,
    key: '',
    bridge: false,
    tunnel: false,
    layer: 0,
    tiles,
    nodes: new Map(),
    ...extra,
  }
}

const build = (map: ScenarioMap, lines: RoadLine[], startYear = 1950) =>
  buildRoadNetwork(map, lines, { towns: [], startYear })

/**
 * Every line is a chain of neighbouring tiles, or jumps between the ends of a bridge or tunnel,
 * and every bridge head pairs with another as OpenTTD walks to it.
 */
function expectConnected(map: ScenarioMap, net: RoadNetwork) {
  expect(unpairedBridgeHeads(map)).toEqual([])
  const jumps = new Set<string>()
  for (const b of net.bridges) jumps.add(`${b.from},${b.to}`).add(`${b.to},${b.from}`)
  for (const t of net.tunnels) jumps.add(`${t.start},${t.end}`).add(`${t.end},${t.start}`)
  for (const l of net.lines) {
    for (let k = 1; k < l.tiles.length; k++) {
      const [a, b] = [l.tiles[k - 1], l.tiles[k]]
      if (dirOf(map, a, b) === undefined)
        expect(jumps.has(`${a},${b}`), `jump ${a} → ${b}`).toBe(true)
    }
  }
}

const cls = (map: ScenarioMap, x: number, y: number) => map.tileClass(map.index(x, y))
const bridgeAbove = (map: ScenarioMap, x: number, y: number) => (map.type[map.index(x, y)] >> 2) & 3

describe('bridgeType', () => {
  it('is the fastest available in the start year for the length', () => {
    expect(bridgeType(1920, 1)).toBe(1) // concrete
    expect(bridgeType(1920, 5)).toBe(3) // concrete suspension
    expect(bridgeType(1920, 20)).toBe(0) // wooden, the only one that long
    expect(bridgeType(1950, 1)).toBe(9) // girder
    expect(bridgeType(1950, 5)).toBe(8) // cantilever
    expect(bridgeType(1950, 20)).toBe(5) // steel suspension
    expect(bridgeType(2020, 1)).toBe(9)
    expect(bridgeType(2020, 5)).toBe(12) // tubular silicon
  })
})

describe('bridges over water', () => {
  it('bridges a river between heads at the same height', () => {
    const map = terrain(64, 64, () => 2)
    water(map, (x) => x === 30)
    const net = build(map, [line(path(map, [10, 20], [50, 20]))])
    expect(net.stats).toMatchObject({ bridges: 1, unconnected: 0 })
    expect(net.bridges[0]).toMatchObject({
      from: map.index(29, 20),
      to: map.index(31, 20),
      dir: DiagDir.SW,
    })
    expect(cls(map, 29, 20)).toBe(TileClass.tunnelBridge)
    expect(cls(map, 31, 20)).toBe(TileClass.tunnelBridge)
    expect(map.m5[map.index(29, 20)] & 3).toBe(DiagDir.SW)
    expect(map.m5[map.index(31, 20)] & 3).toBe(DiagDir.NE)
    expect(bridgeAbove(map, 30, 20)).toBe(1) // along X
    expect(cls(map, 28, 20)).toBe(TileClass.road)
    expectConnected(map, net)
  })

  it('bridges a river under an OSM bridge way joining two roads', () => {
    const map = terrain(64, 64, () => 2)
    water(map, (x) => x >= 30 && x <= 32)
    const west = line(path(map, [10, 20], [30, 20]))
    const bridge = line(path(map, [32, 20], [30, 20]), { bridge: true }) // drawn the other way
    const east = line(path(map, [32, 20], [50, 20]))
    const net = build(map, [west, bridge, east])
    expect(net.stats).toMatchObject({ bridges: 1, unconnected: 0, endsCut: 0 })
    expect(net.lines).toHaveLength(1)
    const { from, to } = net.bridges[0]
    expect([from, to].sort((a, b) => a - b)).toEqual([map.index(29, 20), map.index(33, 20)])
    expectConnected(map, net)
  })

  it('keeps lines apart where a third meets them', () => {
    const map = terrain(64, 64, () => 2)
    const west = line(path(map, [10, 20], [30, 20]))
    const east = line(path(map, [30, 20], [50, 20]))
    const north = line(path(map, [30, 5], [30, 20]), { rank: 8 })
    expect(build(map, [west, east, north]).lines).toHaveLength(3)
  })

  it('reaches out to heads at the same height when the banks differ', () => {
    // High on the west (3), low on the east (2) up to x = 35, high again after it.
    const map = terrain(64, 64, (x) => (x <= 30 || x >= 35 ? 3 : 2))
    water(map, (x) => x === 30)
    const net = build(map, [line(path(map, [10, 20], [50, 20]))])
    expect(net.stats.bridges).toBe(1)
    const [b] = net.bridges
    const z = (i: number) => map.slope(i % 64, Math.floor(i / 64)).z
    expect(z(b.from)).toBe(z(b.to))
    expect(b.from % 64).toBeLessThan(30)
    expect(b.to % 64).toBeGreaterThan(30)
    expectConnected(map, net)
  })

  it('stops the road on both sides of water too wide for any bridge', () => {
    const map = terrain(128, 64, () => 2)
    water(map, (x) => x >= 30 && x <= 100)
    const net = build(map, [line(path(map, [10, 20], [120, 20]))])
    expect(net.stats).toMatchObject({ bridges: 0, unconnected: 1 })
    expect(cls(map, 29, 20)).toBe(TileClass.road)
    expect(cls(map, 101, 20)).toBe(TileClass.road)
  })

  it('goes round a lake too wide to bridge', () => {
    const map = terrain(128, 64, () => 2)
    water(map, (x, y) => x >= 30 && x <= 100 && y >= 12 && y <= 28)
    const net = build(map, [line(path(map, [10, 20], [120, 20]))])
    expect(net.stats).toMatchObject({ bridges: 0, unconnected: 0, detours: 1 })
    expect(net.stats.detourTiles).toBeGreaterThan(0)
    expectConnected(map, net)
    for (const t of net.lines[0].tiles) expect(map.tileClass(t)).toBe(TileClass.road)
  })

  it('can’t reach an island ringed by water too wide to bridge', () => {
    const map = terrain(256, 256, () => 2)
    water(
      map,
      (x, y) =>
        Math.max(Math.abs(x - 128), Math.abs(y - 128)) > 20 &&
        Math.max(Math.abs(x - 128), Math.abs(y - 128)) <= 90,
    )
    const net = build(map, [line(path(map, [10, 128], [128, 128]))])
    expect(net.stats.unconnected).toBe(1)
  })
})

describe('tunnels', () => {
  /** Height 3, with a ridge of 6 along x = 20–24 and slopes up to it from x = 17 and x = 27. */
  const ridge = (x: number) => 3 + Math.max(0, Math.min(3, x - 17, 27 - x))

  it('builds a real tunnel that fits', () => {
    const map = terrain(64, 64, (x) => ridge(x))
    expect(map.slope(17, 30)).toEqual({ slope: Slope.SW, z: 3 })
    expect(fitTunnel(map, map.index(17, 30), DiagDir.SW)).toMatchObject({ end: map.index(26, 30) })
    const before = line(path(map, [5, 30], [17, 30]))
    const tunnel = line(path(map, [17, 30], [26, 30]), { tunnel: true })
    const after = line(path(map, [26, 30], [40, 30]))
    const net = build(map, [before, tunnel, after])
    expect(net.stats.tunnels).toBe(1)
    expect(cls(map, 17, 30)).toBe(TileClass.tunnelBridge)
    expect(cls(map, 26, 30)).toBe(TileClass.tunnelBridge)
    expect(map.m5[map.index(17, 30)] & 3).toBe(DiagDir.SW)
    expect(map.m5[map.index(26, 30)] & 3).toBe(DiagDir.NE)
    expect(cls(map, 22, 30)).toBe(TileClass.clear) // the hill above stays
    expect(cls(map, 16, 30)).toBe(TileClass.road)
    expectConnected(map, net)
  })

  it('finds the portal a tile in from either end of the tunnel way', () => {
    const map = terrain(64, 64, (x) => ridge(x))
    const tunnel = line(path(map, [27, 30], [16, 30]), { tunnel: true }) // drawn west, a tile long
    const net = build(map, [tunnel])
    expect(net.stats.tunnels).toBe(1)
    expect(net.tunnels[0]).toMatchObject({ start: map.index(26, 30), end: map.index(17, 30) })
    expect(net.lines[0].tiles).toEqual([
      map.index(27, 30),
      map.index(26, 30),
      map.index(17, 30),
      map.index(16, 30),
    ])
  })

  it('goes over the hill where a tunnel doesn’t fit', () => {
    // The hill rises to a plateau, so no tile comes back down to any portal's height.
    const map = terrain(64, 64, (x) => (x <= 23 ? ridge(x) : 6))
    const net = build(map, [line(path(map, [17, 30], [30, 30]), { tunnel: true })])
    expect(net.stats.tunnels).toBe(0)
    expect(cls(map, 22, 30)).toBe(TileClass.road)
  })
})

describe('roads that cross without a junction', () => {
  it('takes the less important road over the other on a bridge', () => {
    const map = terrain(64, 64, () => 2)
    const main = line(path(map, [5, 20], [60, 20]), { rank: 16 })
    const street = line(path(map, [30, 5], [30, 40]), { rank: 8 })
    const net = build(map, [main, street])
    expect(net.stats).toMatchObject({ bridges: 1, roadBridges: 1 })
    expect(net.bridges[0]).toMatchObject({ from: map.index(30, 19), to: map.index(30, 21) })
    expect(cls(map, 30, 20)).toBe(TileClass.road)
    expect(map.m5[map.index(30, 20)] & 15).toBe(2 | 8) // the main road goes straight on below
    expect(bridgeAbove(map, 30, 20)).toBe(2) // along Y
    expectConnected(map, net)
  })

  it('joins them where they share a node', () => {
    const map = terrain(64, 64, () => 2)
    const centre = map.index(30, 20)
    const main = line(path(map, [5, 20], [60, 20]), { nodes: new Map([[centre, [1]]]) })
    const street = line(path(map, [30, 5], [30, 40]), { rank: 8, nodes: new Map([[centre, [1]]]) })
    const net = build(map, [main, street])
    expect(net.stats.bridges).toBe(0)
    expect(map.m5[centre] & 15).toBe(15)
  })

  it('joins them after all where no bridge fits', () => {
    // North of the main road the land is higher than south of it, so no two heads match.
    const map = terrain(64, 64, (_, y) => (y <= 19 ? 4 : y === 20 ? 3 : 2))
    const main = line(path(map, [2, 20], [61, 20]), { rank: 16 })
    const street = line(path(map, [30, 5], [30, 40]), { rank: 8 })
    const net = build(map, [main, street])
    expect(net.stats).toMatchObject({ bridges: 0, joinedCrossings: 1 })
    expect(map.m5[map.index(30, 20)] & 15).toBe(15)
  })
})

describe('detours over two bridges', () => {
  /**
   * Land in the north, a 2 × 2 island (19–20, 20–21) and land in the east, all else river. Only
   * column 20 can be bridged to the island (a house stands in the river in column 19), landing on
   * (20, 20); from there the road must turn and bridge east. A bridge's far head lets the road go
   * only straight on, so the cheapest way to turn is to go round the island and back onto
   * (20, 20), which would make it the head of both bridges.
   */
  function island() {
    const map = terrain(64, 64, () => 2)
    const land = (x: number, y: number) =>
      (x >= 10 && x <= 22 && y >= 5 && y <= 15) ||
      (x >= 19 && x <= 20 && y >= 20 && y <= 21) ||
      (x >= 25 && x <= 35 && y >= 18 && y <= 23)
    water(map, (x, y) => map.isInner(x, y) && !land(x, y))
    placeHouse(map, 19, 17, { id: 0, size: '1x1', town: 0, randomBits: 0 })
    return map
  }

  it('never makes one tile the head of two bridges', () => {
    const map = island()
    const world = {
      map,
      roads: new Set<number>(),
      blocked: new Set<number>(),
      bridged: new Set<number>(),
    }
    const detour = findDetour(world, map.index(20, 10), DiagDir.SE, map.index(30, 20))
    if (detour) {
      expect(new Set(detour.tiles).size).toBe(detour.tiles.length)
      const heads = detour.bridges.flatMap((b) => [b.from, b.to])
      expect(new Set(heads).size).toBe(heads.length)
    }
  })
})
