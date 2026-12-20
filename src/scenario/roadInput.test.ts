import { describe, expect, it } from 'vitest'
import { xToLng, yToLat } from '../geo/mercator'
import { mapGrid } from '../heightmap/tiles'
import { RoadCollector, roadRank, wayLines, type OverpassRoadWay } from './roadInput'

const grid = mapGrid({
  bounds: { west: 5, east: 5.5, north: 52.3, south: 52 },
  map: { width: 64, height: 64 },
})
const at = (u: number, v: number) => ({
  lat: yToLat(grid.rect.top + v * grid.tileHeight),
  lon: xToLng(grid.rect.left + u * grid.tileWidth),
})
/** The tile of grid cell (col, row): mirrored, as OpenTTD imports counter clockwise. */
const tile = (col: number, row: number) => row * 64 + (63 - col)

function way(
  id: number,
  points: [number, number][],
  tags: Record<string, string> = { highway: 'primary' },
): OverpassRoadWay {
  return {
    type: 'way',
    id,
    nodes: points.map((_, k) => id * 100 + k),
    tags,
    geometry: points.map(([u, v]) => at(u, v)),
  }
}

describe('roadRank', () => {
  it('ranks classes, links just below their class', () => {
    expect(roadRank('motorway')).toBeGreaterThan(roadRank('motorway_link')!)
    expect(roadRank('motorway_link')).toBeGreaterThan(roadRank('trunk')!)
    expect(roadRank('primary')).toBeGreaterThan(roadRank('residential')!)
    expect(roadRank('footway')).toBeUndefined()
    expect(roadRank(undefined)).toBeUndefined()
  })
})

describe('wayLines', () => {
  it('draws a way as a path of tiles with its nodes on their tiles', () => {
    const [l] = wayLines(
      way(1, [
        [10.5, 5.5],
        [13.5, 5.5],
        [13.5, 7.5],
      ]),
      grid,
    )
    expect(l.tiles).toEqual([
      tile(10, 5),
      tile(11, 5),
      tile(12, 5),
      tile(13, 5),
      tile(13, 6),
      tile(13, 7),
    ])
    expect(l.nodes.get(tile(10, 5))).toEqual([100])
    expect(l.nodes.get(tile(13, 5))).toEqual([101])
    expect(l.nodes.get(tile(13, 7))).toEqual([102])
    expect(l).toMatchObject({ way: 1, link: false, oneway: false, bridge: false, layer: 0 })
  })

  it('reads the tags the build uses', () => {
    const [l] = wayLines(
      way(
        2,
        [
          [10.5, 5.5],
          [12.5, 5.5],
        ],
        {
          highway: 'trunk_link',
          oneway: 'yes',
          ref: 'N1',
          name: 'Long Road',
          bridge: 'viaduct',
          layer: '2',
        },
      ),
      grid,
    )
    expect(l).toMatchObject({
      link: true,
      oneway: true,
      key: 'N1',
      bridge: true,
      tunnel: false,
      layer: 2,
    })
  })

  it('turns a reversed one-way round', () => {
    const [l] = wayLines(
      way(
        3,
        [
          [10.5, 5.5],
          [12.5, 5.5],
        ],
        { highway: 'primary', oneway: '-1' },
      ),
      grid,
    )
    expect(l.tiles).toEqual([tile(12, 5), tile(11, 5), tile(10, 5)])
  })

  it('cuts a way at the void ring into separate lines', () => {
    const lines = wayLines(
      way(4, [
        [3.5, 2.5],
        [3.5, -3],
        [5.5, -3],
        [5.5, 2.5],
      ]),
      grid,
    )
    expect(lines.map((l) => l.tiles)).toEqual([
      [tile(3, 2), tile(3, 1)],
      [tile(5, 1), tile(5, 2)],
    ])
  })
})

describe('RoadCollector', () => {
  it('keeps each road way once and ignores the rest', () => {
    const roads = new RoadCollector(grid)
    const a = way(5, [
      [10.5, 5.5],
      [12.5, 5.5],
    ])
    roads.addWays([
      a,
      way(
        6,
        [
          [1.5, 1.5],
          [2.5, 1.5],
        ],
        { highway: 'footway' },
      ),
    ])
    roads.addWays([a])
    expect(roads.size).toBe(1)
    expect(roads.lines()).toHaveLength(1)
  })

  it('draws a town street only inside its town’s tiles, unless it also came in whole', () => {
    const roads = new RoadCollector(grid)
    const street = way(
      7,
      [
        [10.5, 5.5],
        [20.5, 5.5],
      ],
      { highway: 'residential' },
    )
    const inTown = (t: number) => t !== tile(15, 5)
    roads.addWays([street], inTown)
    const lines = roads.lines()
    expect(lines.map((l) => l.tiles.length)).toEqual([5, 5]) // cut at column 15
    expect(lines[0].tiles[4]).toBe(tile(14, 5))
    roads.addWays([street]) // the same way, now as a main road: whole
    roads.addWays([street], inTown) // and stays whole
    expect(roads.lines().map((l) => l.tiles.length)).toEqual([11])
  })
})
