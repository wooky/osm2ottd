import { describe, expect, it } from 'vitest'
import { ScenarioMap, Slope, TileClass } from './map'
import type { RoadLine } from './roadInput'
import {
  linePieces,
  nearestTown,
  placeRoads,
  planRoads,
  roadCrossings,
  roadFitsSlope,
} from './roads'
import { INVALID_TOWN, Owner, RoadBits, Roadside, setRiver } from './tiles'

const SIZE = 64
const { NW, SW, SE, NE, X, Y } = RoadBits

function flatMap(height = 2): ScenarioMap {
  const map = new ScenarioMap(SIZE, SIZE)
  map.height.fill(height)
  return map
}

/** A straight path of tiles from (x0, y0) to (x1, y1) along one axis. */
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

const roadAt = (map: ScenarioMap, x: number, y: number) => {
  const i = map.index(x, y)
  return map.tileClass(i) === TileClass.road ? map.m5[i] & 15 : 0
}
const has = (lines: RoadLine[], map: ScenarioMap, x: number, y: number) =>
  lines.some((l) => l.tiles.includes(map.index(x, y)))

describe('roadFitsSlope', () => {
  it('takes any pieces on flat land', () => {
    for (let bits = 1; bits <= 15; bits++) expect(roadFitsSlope(Slope.flat, bits)).toBe(true)
  })

  it('takes only the two pieces by the raised corner on a one-corner slope, or a straight', () => {
    // The west corner lies between the north-west and south-west sides.
    expect(roadFitsSlope(Slope.W, NW)).toBe(true)
    expect(roadFitsSlope(Slope.W, SW)).toBe(true)
    expect(roadFitsSlope(Slope.W, NW | SW)).toBe(true)
    expect(roadFitsSlope(Slope.W, NE)).toBe(false)
    expect(roadFitsSlope(Slope.W, NW | NE)).toBe(false)
    expect(roadFitsSlope(Slope.W, X)).toBe(true)
    expect(roadFitsSlope(Slope.W, Y)).toBe(true)
    expect(roadFitsSlope(Slope.W, 15)).toBe(false)
  })

  it('takes a straight road up an incline or across it, and a turn on its high side', () => {
    // SLOPE_NE: the north and east corners up, so the road climbs towards −x (NE).
    expect(roadFitsSlope(Slope.NE, X)).toBe(true) // up the slope
    expect(roadFitsSlope(Slope.NE, Y)).toBe(true) // across it, levelled
    expect(roadFitsSlope(Slope.NE, NE | NW)).toBe(true)
    expect(roadFitsSlope(Slope.NE, SW | NW)).toBe(false)
    expect(roadFitsSlope(Slope.NE, SW)).toBe(false) // a dead end on the low side
    expect(roadFitsSlope(Slope.NE, 15)).toBe(false)
  })

  it('takes nothing that isn’t levelled on the saddles and three-corner slopes but a levelled road', () => {
    expect(roadFitsSlope(Slope.EW, 15)).toBe(true) // levelled whole
    expect(roadFitsSlope(Slope.N | Slope.E | Slope.W, 15)).toBe(true)
  })

  it('treats a steep slope as its highest corner raised', () => {
    const steepN = Slope.steep | Slope.N | Slope.E | Slope.W
    expect(roadFitsSlope(steepN, NE | NW)).toBe(true)
    expect(roadFitsSlope(steepN, SE)).toBe(false)
    expect(roadFitsSlope(steepN, X)).toBe(true)
  })
})

describe('junctions and crossings', () => {
  it('joins two ways that share a node, and lists those that cross without one', () => {
    const map = flatMap()
    const centre = map.index(20, 20)
    const a = line(path(map, [10, 20], [30, 20]), { nodes: new Map([[centre, [7]]]) })
    const b = line(path(map, [20, 10], [20, 30]), { nodes: new Map([[centre, [7]]]) })
    expect(roadCrossings([a, b])).toEqual([])
    expect(linePieces(map, [a, b]).get(centre)).toBe(15)
    const c = line(path(map, [20, 10], [20, 30]))
    expect(roadCrossings([a, c])).toEqual([centre])
  })

  it('joins a way that ends on another’s tile', () => {
    const map = flatMap()
    const a = line(path(map, [10, 20], [30, 20]))
    const b = line(path(map, [20, 10], [20, 20]))
    expect(roadCrossings([a, b])).toEqual([])
    placeRoads(map, planRoads(map, [a, b]).lines, { towns: [] })
    expect(roadAt(map, 20, 20)).toBe(X | NW)
  })
})

describe('dual carriageways', () => {
  it('keeps one half of a motorway and moves the slip roads onto it', () => {
    const map = flatMap()
    const motorway = { oneway: true, key: 'A1', rank: 20 }
    // Eastbound (+x) on y = 20, way 100; westbound on y = 22, way 200.
    const east = line(path(map, [5, 20], [50, 20]), { ...motorway, way: 100 })
    const westTiles = path(map, [50, 22], [5, 22])
    const offRamp = map.index(30, 22)
    const west = line(westTiles, { ...motorway, way: 200, nodes: new Map([[offRamp, [9]]]) })
    // A slip road from the westbound half at x = 30 south to y = 35, where it meets a road.
    const slip = line(path(map, [30, 22], [30, 35]), {
      way: 300,
      link: true,
      rank: 19,
      oneway: true,
      nodes: new Map([[offRamp, [9]]]),
    })
    const local = line(path(map, [20, 35], [40, 35]), { way: 400, rank: 8 })
    // A slip road that leads nowhere.
    const lost = line(path(map, [45, 30], [45, 33]), { way: 500, link: true, rank: 19 })
    const { lines, stats } = planRoads(map, [east, west, slip, local, lost])
    expect(stats).toMatchObject({ dualHalves: 1, reconnected: 1, deadLinks: 1 })
    expect(has(lines, map, 10, 22)).toBe(false)
    expect(has(lines, map, 10, 20)).toBe(true)
    expect(has(lines, map, 30, 21)).toBe(true) // the slip road reaches the eastbound half
    expect(has(lines, map, 45, 31)).toBe(false)
    placeRoads(map, lines, { towns: [] })
    expect(roadAt(map, 30, 20)).toBe(X | SE)
  })

  it('keeps one of four carriageways: main and local lanes each way', () => {
    const map = flatMap()
    const motorway = { oneway: true, key: 'A27', rank: 20 }
    const ways = [
      line(path(map, [5, 20], [50, 20]), { ...motorway, way: 101 }), // main, eastbound
      line(path(map, [5, 21], [50, 21]), { ...motorway, way: 102 }), // local, eastbound
      line(path(map, [50, 23], [5, 23]), { ...motorway, way: 103 }), // main, westbound
      line(path(map, [50, 24], [5, 24]), { ...motorway, way: 104 }), // local, westbound
    ]
    const { lines, stats } = planRoads(map, ways)
    expect(stats.dualHalves).toBe(3)
    expect(lines.map((l) => l.way)).toEqual([101])
  })

  it('keeps both halves of one-way roads with different refs', () => {
    const map = flatMap()
    const a = line(path(map, [5, 20], [50, 20]), { oneway: true, key: 'A1' })
    const b = line(path(map, [50, 22], [5, 22]), { oneway: true, key: 'A2' })
    expect(planRoads(map, [a, b]).stats.dualHalves).toBe(0)
  })
})

describe('parallel roads', () => {
  it('moves the less important of two streets one tile apart', () => {
    const map = flatMap()
    const street = line(path(map, [10, 30], [30, 30]), { rank: 8 })
    const main = line(path(map, [10, 31], [30, 31]), { rank: 16 })
    const { lines, stats } = planRoads(map, [street, main])
    expect(stats.parallelMoved).toBe(1)
    expect(has(lines, map, 20, 30)).toBe(false)
    expect(has(lines, map, 20, 29)).toBe(true)
    expect(has(lines, map, 20, 31)).toBe(true)
  })

  it('drops the stretch onto the other road where it can’t move', () => {
    const map = flatMap()
    for (let x = 0; x < SIZE; x++) setRiver(map, map.index(x, 29), 0)
    const street = line(path(map, [10, 30], [30, 30]), { rank: 8 })
    const main = line(path(map, [10, 31], [30, 31]), { rank: 16 })
    const { lines, stats } = planRoads(map, [street, main])
    expect(stats.parallelDropped).toBe(1)
    expect(has(lines, map, 20, 30)).toBe(false)
    placeRoads(map, lines, { towns: [] })
    expect(roadAt(map, 11, 30)).toBe(NE | SE) // joins the main road below
    expect(roadAt(map, 11, 31)).toBe(X | NW)
  })
})

describe('placeRoads', () => {
  it('levels a turn on the low side of an incline', () => {
    const map = flatMap(2)
    // Tile (20, 20) inclined: its north and east corners at 3.
    map.height[map.index(20, 20)] = 3
    map.height[map.index(20, 21)] = 3
    expect(map.slope(20, 20).slope).toBe(Slope.NE)
    // From +x (the low side) onto the tile, turning south: pieces SW and SE.
    const a = line([...path(map, [30, 20], [20, 20]), ...path(map, [20, 21], [20, 30])])
    const stats = placeRoads(map, [a], { towns: [] })
    expect(stats.levelled).toBe(1)
    expect(map.slope(20, 20).slope).toBe(Slope.flat)
    expect(map.heightsValid()).toBe(true)
  })

  it('straightens a dead end on the low side of an incline instead of levelling', () => {
    const map = flatMap(2)
    map.height[map.index(20, 20)] = 3
    map.height[map.index(20, 21)] = 3
    const a = line(path(map, [30, 20], [20, 20])) // ends on (20, 20) coming from +x
    const stats = placeRoads(map, [a], { towns: [] })
    expect(stats.levelled).toBe(0)
    expect(roadAt(map, 20, 20)).toBe(X)
  })

  it('leaves a tile that can only be levelled by changing water', () => {
    const map = flatMap(2)
    map.height[map.index(20, 20)] = 3
    map.height[map.index(20, 21)] = 3
    setRiver(map, map.index(19, 20), 0) // shares the raised corners
    const a = line([...path(map, [21, 25], [21, 20]), map.index(20, 20), map.index(20, 19)])
    const stats = placeRoads(map, [a], { towns: [] })
    expect(stats.unfit).toBe(1)
    expect(roadAt(map, 20, 20)).toBe(0)
  })

  it('stops at water', () => {
    const map = flatMap()
    for (let y = 0; y < SIZE; y++) setRiver(map, map.index(25, y), 0)
    const stats = placeRoads(map, [line(path(map, [10, 20], [40, 20]))], { towns: [] })
    expect(stats.onWater).toBe(1)
    expect(roadAt(map, 24, 20)).toBe(X)
    expect(map.tileClass(map.index(25, 20))).toBe(TileClass.water)
  })

  it('gives roads in a town to the town and the rest to nobody, with the nearest town', () => {
    const map = flatMap()
    const towns = [{ xy: map.index(10, 20) }, { xy: map.index(40, 20) }]
    const townTiles = new Uint16Array(map.size)
    for (let x = 8; x <= 14; x++) townTiles[map.index(x, 20)] = 1
    placeRoads(map, [line(path(map, [5, 20], [45, 20]))], { towns, townTiles })
    const at = (x: number) => {
      const i = map.index(x, 20)
      return { owner: map.m1[i] & 0x1f, town: map.m2[i], side: (map.m6[i] >> 3) & 7 }
    }
    expect(at(10)).toEqual({ owner: Owner.town, town: 0, side: Roadside.paved })
    expect(at(14)).toEqual({ owner: Owner.town, town: 0, side: Roadside.paved })
    expect(at(15)).toEqual({ owner: Owner.none, town: 0, side: Roadside.grass })
    expect(at(25)).toEqual({ owner: Owner.none, town: 0, side: Roadside.grass }) // a tie
    expect(at(26)).toEqual({ owner: Owner.none, town: 1, side: Roadside.grass })
    expect(nearestTown(map, map.index(30, 30), [])).toBe(INVALID_TOWN)
  })
})
