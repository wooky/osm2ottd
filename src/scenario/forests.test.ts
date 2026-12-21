import { describe, expect, it } from 'vitest'
import { xToLng, yToLat } from '../geo/mercator'
import type { OverpassAreaElement } from '../geo/raster'
import { mapGrid } from '../heightmap/tiles'
import type { Climate } from '../state/climate'
import { ForestCollector, isForest, plantForests } from './forests'
import { TropicZone, writeZones, ZoneCollector } from './zones'
import { ScenarioMap, TileClass } from './map'
import { Owner, RoadBits, setBridgeAbove, setRiver, setRoad, setVoidEdges } from './tiles'
import { FOREST_TREES_MAX, FOREST_TREES_MIN } from './tuning'

const SIZE = 64
const grid = mapGrid({
  bounds: { west: 5, east: 5.5, north: 52.3, south: 52 },
  map: { width: SIZE, height: SIZE },
})
/** The point at grid coordinates (u, v), in cells from the top-left corner. */
const at = (u: number, v: number) => ({
  lat: yToLat(grid.rect.top + v * grid.tileHeight),
  lon: xToLng(grid.rect.left + u * grid.tileWidth),
})
const tile = (col: number, row: number) => row * SIZE + (SIZE - 1 - col)

/** A closed ring through the corners of cells [u0, u1) × [v0, v1). */
const ring = (u0: number, v0: number, u1: number, v1: number) => [
  at(u0, v0),
  at(u1, v0),
  at(u1, v1),
  at(u0, v1),
  at(u0, v0),
]

function forest(id: number, u0: number, v0: number, u1: number, v1: number): OverpassAreaElement {
  return { type: 'way', id, tags: { landuse: 'forest' }, geometry: ring(u0, v0, u1, v1) }
}

function flatMap(): ScenarioMap {
  const map = new ScenarioMap(SIZE, SIZE)
  map.height.fill(2)
  setVoidEdges(map)
  return map
}

const treesIn = (map: ScenarioMap, u0: number, v0: number, u1: number, v1: number) => {
  let n = 0
  for (let v = v0; v < v1; v++) {
    for (let u = u0; u < u1; u++) if (map.tileClass(tile(u, v)) === TileClass.trees) n++
  }
  return n
}

describe('forests', () => {
  it('knows forest tags', () => {
    expect(isForest({ landuse: 'forest' })).toBe(true)
    expect(isForest({ natural: 'wood' })).toBe(true)
    expect(isForest({ landuse: 'meadow' })).toBe(false)
    expect(isForest(undefined)).toBe(false)
  })

  it('plants 2 to 4 grown trees of temperate types on each tile of the forest', () => {
    const map = flatMap()
    const forests = new ForestCollector(grid)
    forests.addAreas([forest(1, 10, 10, 30, 30)])
    expect(plantForests(map, forests.mask)).toEqual({ treeTiles: 400, taken: 0, desert: 0 })
    expect(treesIn(map, 0, 0, SIZE, SIZE)).toBe(400)
    const counts = new Set<number>()
    const types = new Set<number>()
    for (let v = 10; v < 30; v++) {
      for (let u = 10; u < 30; u++) {
        const i = tile(u, v)
        counts.add((map.m5[i] >> 6) + 1)
        types.add(map.m3[i])
        expect(map.m5[i] & 7).toBe(3) // grown
      }
    }
    expect([...counts].sort()).toEqual([FOREST_TREES_MIN, 3, FOREST_TREES_MAX])
    expect(types.size).toBe(12)
  })

  it('leaves a road and a river across the forest as they are', () => {
    const map = flatMap()
    for (let u = 5; u < 40; u++) {
      setRoad(map, tile(u, 15), { bits: RoadBits.X, owner: Owner.none, town: 0 })
      setRiver(map, tile(u, 20), 0)
    }
    const forests = new ForestCollector(grid)
    forests.addAreas([forest(1, 10, 10, 30, 30)])
    expect(plantForests(map, forests.mask)).toEqual({ treeTiles: 360, taken: 40, desert: 0 })
    expect(map.tileClass(tile(12, 15))).toBe(TileClass.road)
    expect(map.tileClass(tile(12, 20))).toBe(TileClass.water)
    expect(treesIn(map, 10, 16, 30, 20)).toBe(80)
  })

  it('puts no trees under a bridge', () => {
    const map = flatMap()
    for (let v = 12; v < 18; v++) setBridgeAbove(map, tile(20, v), 0)
    const forests = new ForestCollector(grid)
    forests.addAreas([forest(1, 10, 10, 30, 30)])
    plantForests(map, forests.mask)
    expect(map.tileClass(tile(20, 14))).toBe(TileClass.clear)
    expect(map.tileClass(tile(21, 14))).toBe(TileClass.trees)
  })

  it('drops a forest smaller than a tile that covers no tile centre', () => {
    const map = flatMap()
    const forests = new ForestCollector(grid)
    forests.addAreas([forest(1, 20.1, 20.1, 20.4, 20.4)])
    expect(plantForests(map, forests.mask).treeTiles).toBe(0)
  })

  it('cuts clearings out of a multipolygon, fills it once, and stays inside the void ring', () => {
    const map = flatMap()
    const forests = new ForestCollector(grid)
    const relation: OverpassAreaElement = {
      type: 'relation',
      id: 9,
      tags: { type: 'multipolygon', natural: 'wood' },
      members: [
        { type: 'way', role: 'outer', geometry: ring(-5, -5, 20, 20) },
        { type: 'way', role: 'inner', geometry: ring(5, 5, 10, 10) },
      ],
    }
    forests.addAreas([relation])
    forests.addAreas([relation, { ...forest(2, 40, 40, 45, 45), tags: { landuse: 'meadow' } }])
    expect(forests.size).toBe(1)
    plantForests(map, forests.mask)
    expect(treesIn(map, 0, 0, SIZE, SIZE)).toBe(19 * 19 - 25)
    expect(map.tileClass(tile(7, 7))).toBe(TileClass.clear)
    expect(map.tileClass(tile(0, 3))).toBe(TileClass.void)
  })

  /** The tree types planted on a 20 × 20 forest in `climate`. */
  const typesIn = (map: ScenarioMap, u0: number, v0: number, u1: number, v1: number) => {
    const types = new Set<number>()
    for (let v = v0; v < v1; v++) {
      for (let u = u0; u < u1; u++) {
        const i = tile(u, v)
        if (map.tileClass(i) === TileClass.trees) types.add(map.m3[i])
      }
    }
    return [...types].sort((a, b) => a - b)
  }
  const range = (first: number, last: number) =>
    Array.from({ length: last - first + 1 }, (_, k) => first + k)

  it('plants each climate’s own tree types', () => {
    const expected: [Climate, number[]][] = [
      ['temperate', range(0, 11)],
      ['arctic', range(12, 19)],
      ['toyland', range(32, 40)],
    ]
    for (const [climate, types] of expected) {
      const map = flatMap()
      const forests = new ForestCollector(grid)
      forests.addAreas([forest(1, 10, 10, 30, 30)])
      expect(plantForests(map, forests.mask, climate).treeTiles).toBe(400)
      expect(typesIn(map, 0, 0, SIZE, SIZE)).toEqual(types)
    }
  })

  it('plants rainforest trees in the rainforest, sub-tropical ones elsewhere, none in the desert', () => {
    const map = flatMap()
    const broad = forest(1, 5, 5, 25, 25)
    const needles = {
      ...forest(2, 35, 5, 55, 25),
      tags: { natural: 'wood', leaf_type: 'needleleaved' },
    }
    const inSand = {
      ...forest(3, 5, 35, 25, 55),
      tags: { natural: 'wood', leaf_type: 'needleleaved' },
    }
    const sand = { ...forest(4, 0, 30, 30, 60), tags: { natural: 'sand' } }
    const forests = new ForestCollector(grid)
    forests.addAreas([broad, needles, inSand])
    const zones = new ZoneCollector(grid)
    zones.addAreas([broad, needles, inSand, sand])
    writeZones(map, zones.mask)
    expect(map.type[tile(10, 10)] & 3).toBe(TropicZone.rainforest)
    expect(map.type[tile(40, 10)] & 3).toBe(TropicZone.normal)
    expect(map.type[tile(10, 40)] & 3).toBe(TropicZone.desert)

    const stats = plantForests(map, forests.mask, 'tropic')
    expect(typesIn(map, 5, 5, 25, 25)).toEqual(range(20, 26))
    expect(typesIn(map, 35, 5, 55, 25)).toEqual(range(28, 31))
    expect(treesIn(map, 5, 35, 25, 55)).toBe(0)
    expect(stats).toEqual({ treeTiles: 800, taken: 0, desert: 400 })
  })
})
