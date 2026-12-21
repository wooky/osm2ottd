import { describe, expect, it } from 'vitest'
import { writeSnow } from './ground'
import { ScenarioMap, TileClass } from './map'
import {
  DiagDir,
  Owner,
  RoadBits,
  setGrass,
  setHouseTile,
  setRoad,
  setRoadBridgeHead,
  setRoadTunnel,
  setSea,
  setTrees,
} from './tiles'

const LINE = 5

/** A 64 × 64 map at height 0; `at` raises tile (x, y)'s four corners to `z`, `north` its N corner. */
function setup() {
  const map = new ScenarioMap(64, 64)
  const at = (x: number, y: number, z: number, north = z) => {
    for (const c of map.corners(x, y)) map.height[c] = z
    map.height[map.index(x, y)] = north
    return map.index(x, y)
  }
  return { map, at }
}

const snowDensity = (map: ScenarioMap, i: number) => (map.m3[i] & 0x10 ? map.m5[i] & 0x03 : null)
const treeGround = (map: ScenarioMap, i: number) => [(map.m2[i] >> 6) & 7, (map.m2[i] >> 4) & 3]
const onSnow = (map: ScenarioMap, i: number) => (map.m7[i] & 0x20) !== 0

describe('writeSnow', () => {
  it('covers clear land from one level below the snow line, denser higher up', () => {
    const { map, at } = setup()
    const tiles = [3, 4, 5, 6, 7, 9].map((z, k) => {
      const i = at(3 * k + 2, 2, z)
      setGrass(map, i)
      return i
    })
    const stats = writeSnow(map, LINE)
    // k = z − 5 + 1: −1 (none), 0, 1, 2, 3, 5 (density at most 3).
    expect(tiles.map((i) => snowDensity(map, i))).toEqual([null, 0, 1, 2, 3, 3])
    // The ground under the snow stays grass.
    expect(tiles.map((i) => (map.m5[i] >> 2) & 7)).toEqual([0, 0, 0, 0, 0, 0])
    expect(stats.snowyGround).toBe(5)
  })

  it('puts trees on snow, and on snow over rough land', () => {
    const { map, at } = setup()
    const low = at(2, 5, 3)
    const edge = at(5, 5, 4)
    const high = at(8, 5, 8)
    const rough = at(11, 5, 6)
    for (const i of [low, edge, high, rough]) setTrees(map, i, { type: 3, count: 2 })
    map.m2[rough] = (map.m2[rough] & ~0x1c0) | (1 << 6) // TREE_GROUND_ROUGH
    writeSnow(map, LINE)
    expect(treeGround(map, low)).toEqual([0, 3]) // grass, untouched
    expect(treeGround(map, edge)).toEqual([2, 0])
    expect(treeGround(map, high)).toEqual([2, 3])
    expect(treeGround(map, rough)).toEqual([4, 2])
    // The trees themselves are kept.
    expect([map.m3[high], map.m5[high]]).toEqual([3, (1 << 6) | 3])
  })

  it('marks roads on snow by the height of their surface', () => {
    const { map, at } = setup()
    const road = (i: number, bits: number) => {
      setRoad(map, i, { bits, owner: Owner.none, town: 0xffff })
      return i
    }
    const flatAtLine = road(at(2, 8, 5), RoadBits.X)
    const flatAbove = road(at(5, 8, 6), RoadBits.X)
    // The north corner raised to 6 on land at 5: a straight X road up the slope stands at 5;
    // a single NE piece sits on a levelled foundation, at 6.
    const upSlope = road(at(8, 8, 5, 6), RoadBits.X)
    const levelled = road(at(11, 8, 5, 6), RoadBits.NE)
    writeSnow(map, LINE)
    expect([flatAtLine, flatAbove, upSlope, levelled].map((i) => onSnow(map, i))).toEqual([
      false,
      true,
      false,
      true,
    ])
    // Only the snow bit is added.
    expect(map.m7[flatAbove]).toBe(0x20)
    expect(map.m1[flatAbove]).toBe(Owner.none)
  })

  it('marks a bridge end by its highest corner and a tunnel entrance by its lowest', () => {
    const { map, at } = setup()
    const bridge = at(2, 11, 5, 6)
    const tunnel = at(5, 11, 5, 6)
    setRoadBridgeHead(map, bridge, { owner: Owner.town, bridgeType: 0, dir: DiagDir.SW })
    setRoadTunnel(map, tunnel, { owner: Owner.town, dir: DiagDir.NE })
    writeSnow(map, LINE)
    expect(onSnow(map, bridge)).toBe(true)
    expect(onSnow(map, tunnel)).toBe(false)
    expect(map.m7[bridge] & 0x1f).toBe(Owner.town)
  })

  it('leaves houses, water and land below the line alone', () => {
    const { map, at } = setup()
    const house = at(2, 14, 9)
    setHouseTile(map, house, { id: 45, town: 0, randomBits: 7 })
    const sea = at(5, 14, 0)
    setSea(map, sea)
    const before = [map.m2, map.m3, map.m5, map.m7].map((a) => a.slice())
    writeSnow(map, LINE)
    expect(map.tileClass(house)).toBe(TileClass.house)
    expect([map.m2, map.m3, map.m5, map.m7]).toEqual(before)
  })
})
