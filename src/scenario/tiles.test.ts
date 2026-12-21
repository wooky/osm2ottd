import { describe, expect, it } from 'vitest'
import { isMapSize, ScenarioMap, Slope } from './map'
import {
  Axis,
  DiagDir,
  Owner,
  placeHouse,
  RoadBits,
  Roadside,
  setBridgeAbove,
  setGrass,
  setHouseTile,
  setRiver,
  setRoad,
  setRoadBridgeHead,
  setRoadTunnel,
  setSea,
  setShore,
  setTrees,
  setVoid,
  setVoidEdges,
} from './tiles'

/** A tile's bytes as [type, m1, m2, m3, m4, m5, m6, m7, m8], in hex. */
function bytes(map: ScenarioMap, i: number): string[] {
  return [
    map.type[i],
    map.m1[i],
    map.m2[i],
    map.m3[i],
    map.m4[i],
    map.m5[i],
    map.m6[i],
    map.m7[i],
    map.m8[i],
  ].map((v) => v.toString(16))
}

describe('ScenarioMap', () => {
  it('accepts OpenTTD map sizes only', () => {
    expect([64, 128, 4096].every(isMapSize)).toBe(true)
    expect([32, 96, 8192, 63.5].some(isMapSize)).toBe(false)
    expect(() => new ScenarioMap(64, 100)).toThrow()
  })

  it('starts as full grass at height 0 and indexes tiles as y * sizeX + x', () => {
    const map = new ScenarioMap(128, 64)
    expect(map.index(3, 2)).toBe(259)
    expect([map.x(259), map.y(259)]).toEqual([3, 2])
    expect(bytes(map, 0)).toEqual(['0', '10', '0', '0', '0', '3', '0', '0', '0'])
  })

  it('works out slopes from the four corners, the north one being the tile own height', () => {
    const map = new ScenarioMap(64, 64)
    const set = (x: number, y: number, h: number) => (map.height[map.index(x, y)] = h)
    // Tile (10, 10): N = (10,10), W = (11,10), E = (10,11), S = (11,11).
    set(10, 10, 1)
    expect(map.slope(10, 10)).toEqual({ slope: Slope.N, z: 0 })
    set(11, 10, 1)
    expect(map.slope(10, 10)).toEqual({ slope: Slope.NW, z: 0 })
    set(10, 11, 1)
    set(11, 11, 1)
    expect(map.slope(10, 10)).toEqual({ slope: Slope.flat, z: 1 })
    set(10, 10, 3)
    set(11, 10, 2)
    set(10, 11, 2)
    expect(map.slope(10, 10)).toEqual({ slope: Slope.N | Slope.W | Slope.E | Slope.steep, z: 1 })
    expect(map.heightsValid()).toBe(false) // (10, 10) at 3 next to (9, 10) at 0
  })

  it('clamps corners at the far edges', () => {
    const map = new ScenarioMap(64, 64)
    map.height[map.index(63, 63)] = 1
    expect(map.slope(63, 63)).toEqual({ slope: Slope.flat, z: 1 })
  })
})

describe('tile kinds', () => {
  const map = new ScenarioMap(64, 64)
  const at = (x: number, y: number) => map.index(x, y)

  it('writes each kind as OpenTTD 15.3 makes it', () => {
    setTrees(map, at(1, 1), { type: 5, count: 4 })
    expect(bytes(map, at(1, 1))).toEqual(['40', '70', '30', '5', '0', 'c3', '0', '0', '0'])

    setSea(map, at(2, 1))
    expect(bytes(map, at(2, 1))).toEqual(['60', '11', '0', '0', '0', '0', '0', '0', '0'])

    setShore(map, at(3, 1))
    expect(bytes(map, at(3, 1))).toEqual(['60', '11', '0', '0', '0', '10', '0', '0', '0'])

    setRiver(map, at(4, 1), 0x1ab)
    expect(bytes(map, at(4, 1))).toEqual(['60', '51', '0', '0', 'ab', '0', '0', '0', '0'])

    setRoad(map, at(5, 1), {
      bits: RoadBits.X,
      owner: Owner.town,
      town: 3,
      roadside: Roadside.paved,
    })
    expect(bytes(map, at(5, 1))).toEqual(['20', 'f', '3', 'f0', '0', 'a', '10', '0', 'fc0'])

    setRoad(map, at(6, 1), { bits: RoadBits.NW, owner: Owner.none, town: 0xffff })
    expect(bytes(map, at(6, 1))).toEqual(['20', '10', 'ffff', 'f0', '0', '1', '0', '0', 'fc0'])

    setHouseTile(map, at(7, 1), { id: 26, town: 1, randomBits: 0x5a })
    expect(bytes(map, at(7, 1))).toEqual(['30', '5a', '1', '80', '0', '0', '0', '0', '1a'])

    setRoadBridgeHead(map, at(8, 1), { owner: Owner.none, bridgeType: 9, dir: DiagDir.SE })
    expect(bytes(map, at(8, 1))).toEqual(['90', '10', '0', 'f0', '0', '85', '24', '10', 'fc0'])

    setRoadBridgeHead(map, at(9, 1), { owner: Owner.town, bridgeType: 9, dir: DiagDir.NW })
    expect(bytes(map, at(9, 1))).toEqual(['90', 'f', '0', '0', '0', '87', '24', 'f', 'fc0'])

    setRoadTunnel(map, at(10, 1), { owner: Owner.none, dir: DiagDir.NE })
    expect(bytes(map, at(10, 1))).toEqual(['90', '10', '0', 'f0', '0', '4', '0', '10', 'fc0'])

    setGrass(map, at(1, 1))
    expect(bytes(map, at(1, 1))).toEqual(['0', '10', '0', '0', '0', '3', '0', '0', '0'])
  })

  it('keeps the bridge-above bits and the height when a tile changes kind', () => {
    const i = at(20, 20)
    map.height[i] = 4
    setBridgeAbove(map, i, Axis.Y)
    setRiver(map, i, 0)
    expect(map.type[i]).toBe(0x68)
    setBridgeAbove(map, i, Axis.X)
    expect(map.type[i]).toBe(0x6c)
    setVoid(map, i)
    expect(bytes(map, i)).toEqual(['70', '0', '0', '0', '0', '0', '0', '0', '0'])
    expect(map.height[i]).toBe(4)
  })

  it('numbers multi-tile houses as MakeTownHouse does', () => {
    placeHouse(map, 30, 30, { id: 20, size: '2x2', town: 0, randomBits: 1 })
    expect([at(30, 30), at(30, 31), at(31, 30), at(31, 31)].map((i) => map.m8[i])).toEqual([
      20, 21, 22, 23,
    ])
    placeHouse(map, 40, 30, { id: 7, size: '1x2', town: 0, randomBits: 1 })
    expect([map.m8[at(40, 30)], map.m8[at(40, 31)]]).toEqual([7, 8])
    placeHouse(map, 50, 30, { id: 100, size: '2x1', town: 0, randomBits: 1 })
    expect([map.m8[at(50, 30)], map.m8[at(51, 30)]]).toEqual([100, 101])
  })

  it('rejects values OpenTTD has no room for', () => {
    expect(() => setTrees(map, 0, { type: 41, count: 1 })).toThrow()
    expect(() => setTrees(map, 0, { type: 1.5, count: 1 })).toThrow()
    expect(() => setTrees(map, 0, { type: 40, count: 1 })).not.toThrow()
    expect(() => setTrees(map, 0, { type: 0, count: 5 })).toThrow()
    expect(() => setRoad(map, 0, { bits: 0, owner: Owner.none, town: 0 })).toThrow()
    expect(() => setRoadBridgeHead(map, 0, { owner: Owner.none, bridgeType: 13, dir: 0 })).toThrow()
  })

  it('makes every edge row and column void', () => {
    const m = new ScenarioMap(64, 128)
    setVoidEdges(m)
    let voids = 0
    for (let i = 0; i < m.size; i++) if (m.tileClass(i) === 7) voids++
    expect(voids).toBe(2 * 64 + 2 * 128 - 4)
    expect(m.isInner(1, 1) && m.isInner(62, 126)).toBe(true)
    expect(m.isInner(0, 5) || m.isInner(63, 5) || m.isInner(5, 127)).toBe(false)
  })
})
