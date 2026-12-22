import { describe, expect, it } from 'vitest'
import { xToLng, yToLat } from '../geo/mercator'
import { mapGrid } from '../heightmap/tiles'
import {
  atLeastATile,
  isLake,
  isRiverArea,
  isRiverLine,
  joinWays,
  WaterCollector,
  type OverpassWaterWay,
} from './waterInput'

const grid = mapGrid({
  bounds: { west: 5, east: 5.5, north: 52.3, south: 52 },
  map: { width: 64, height: 64 },
})
/** The point at grid coordinates (u, v), in cells from the top-left corner. */
const at = (u: number, v: number) => ({
  lat: yToLat(grid.rect.top + v * grid.tileHeight),
  lon: xToLng(grid.rect.left + u * grid.tileWidth),
})
const tile = (col: number, row: number) => row * 64 + (63 - col)

function way(id: number, nodes: number[], points: [number, number][] = []): OverpassWaterWay {
  return {
    type: 'way',
    id,
    nodes,
    tags: { waterway: 'river' },
    geometry: points.map(([u, v]) => at(u, v)),
  }
}

describe('water tags', () => {
  it('tells lakes, wide rivers and river lines apart', () => {
    expect(isLake({ natural: 'water' })).toBe(true)
    expect(isLake({ natural: 'water', water: 'reservoir' })).toBe(true)
    expect(isLake({ natural: 'water', water: 'canal' })).toBe(false)
    expect(isLake({ natural: 'water', water: 'river' })).toBe(false)
    expect(isRiverArea({ natural: 'water', water: 'river' })).toBe(true)
    expect(isRiverArea({ waterway: 'riverbank' })).toBe(true)
    expect(isRiverLine({ waterway: 'canal' })).toBe(true)
    expect(isRiverLine({ waterway: 'stream' })).toBe(false)
    expect(isRiverLine({ waterway: 'canal', tunnel: 'yes' })).toBe(false)
    expect(isRiverLine({ waterway: 'river', tunnel: 'culvert' })).toBe(false)
    expect(isRiverLine({ waterway: 'river', tunnel: 'no' })).toBe(true)
    expect(isRiverLine({ waterway: 'river', covered: 'yes' })).toBe(false)
  })
})

describe('joinWays', () => {
  const ids = (chains: OverpassWaterWay[][]) => chains.map((c) => c.map((w) => w.id))

  it('joins ways end to end in their direction', () => {
    expect(ids(joinWays([way(3, [3, 4]), way(1, [1, 2]), way(2, [2, 3])]))).toEqual([[1, 2, 3]])
  })

  it('stops at a confluence', () => {
    // 1 and 2 both flow into node 5, where 3 starts.
    expect(ids(joinWays([way(1, [1, 5]), way(2, [2, 5]), way(3, [5, 6])]))).toEqual([[1], [2], [3]])
  })

  it('keeps a ring, starting at its lowest id', () => {
    expect(ids(joinWays([way(2, [2, 1]), way(1, [1, 2])]))).toEqual([[1, 2]])
  })
})

describe('WaterCollector', () => {
  it('turns a river into a path of tiles, mirrored into OpenTTD’s orientation', () => {
    const water = new WaterCollector(grid)
    water.addLines([
      way(
        1,
        [1, 2],
        [
          [2.5, 10.5],
          [6.5, 10.5],
        ],
      ),
      way(
        2,
        [2, 3],
        [
          [6.5, 10.5],
          [6.5, 12.5],
        ],
      ),
    ])
    expect(water.lines()).toEqual([
      [tile(2, 10), tile(3, 10), tile(4, 10), tile(5, 10), tile(6, 10), tile(6, 11), tile(6, 12)],
    ])
  })

  it('cuts lines at the void ring', () => {
    const water = new WaterCollector(grid)
    water.addLines([
      way(
        1,
        [1, 2],
        [
          [-3.5, 5.5],
          [3.5, 5.5],
        ],
      ),
    ])
    expect(water.lines()).toEqual([[tile(1, 5), tile(2, 5), tile(3, 5)]])
  })

  it('fills lakes and wide rivers, each area once', () => {
    const water = new WaterCollector(grid)
    const ring = (u0: number, v0: number, u1: number, v1: number) =>
      [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
        [u0, v0],
      ].map(([u, v]) => at(u, v))
    const lake = { type: 'way', id: 7, tags: { natural: 'water' }, geometry: ring(10, 10, 12, 12) }
    water.addAreas([lake, lake])
    water.addAreas([
      { type: 'way', id: 8, tags: { waterway: 'riverbank' }, geometry: ring(20, 20, 22, 21.2) },
    ])
    water.addAreas([
      {
        type: 'way',
        id: 9,
        tags: { natural: 'water', water: 'canal' },
        geometry: ring(30, 30, 32, 32),
      },
    ])
    expect(water.lake.reduce((a, v) => a + v, 0)).toBe(4)
    expect(water.lake[tile(10, 10)]).toBe(1)
    expect(water.riverArea[tile(20, 20)]).toBe(1)
    expect(water.lake[tile(30, 30)]).toBe(0)
  })

  it('keeps only areas at least a tile across', () => {
    const box = (w: number, h: number) => {
      const nw = at(0, 0)
      const se = at(w, h)
      return { west: nw.lon, north: nw.lat, east: se.lon, south: se.lat }
    }
    expect(atLeastATile(box(1.2, 3), grid)).toBe(true)
    expect(atLeastATile(box(0.8, 3), grid)).toBe(false)
    expect(atLeastATile(box(3, 0.5), grid)).toBe(false)

    const water = new WaterCollector(grid)
    const pond = [at(40, 40), at(40.5, 40), at(40.5, 42), at(40, 42), at(40, 40)]
    water.addAreas([{ type: 'way', id: 1, tags: { natural: 'water' }, geometry: pond }])
    expect(water.lake.reduce((a, v) => a + v, 0)).toBe(0)
  })
})
