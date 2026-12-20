import { describe, expect, it } from 'vitest'
import { mapGrid, tileCenter } from '../heightmap/tiles'
import { chooseTowns, clusters, EDGE_TILES } from './choose'
import type { Place, PlaceType } from './places'
import { CENTRE, FLATS, HOUSES, POPULATION_PER_TILE } from './tiles'
import { HOUSE_SHARE } from './tuning'

const SIZE = 128
const grid = mapGrid({
  bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
  map: { width: SIZE, height: SIZE },
})

let nextId = 1
function place(name: string, col: number, row: number, type: PlaceType = 'town'): Place {
  return {
    type,
    osmType: 'node',
    osmId: nextId++,
    name,
    col,
    row,
    point: tileCenter(grid, col, row),
  }
}

/** A tile array with the given tiles set to `density`. */
function tiles(
  cells: [col: number, row: number][],
  density = HOUSES,
  out = new Uint8Array(SIZE * SIZE),
) {
  for (const [col, row] of cells) out[row * SIZE + col] = density
  return out
}
function rect(col0: number, row0: number, col1: number, row1: number): [number, number][] {
  const out: [number, number][] = []
  for (let row = row0; row <= row1; row++)
    for (let col = col0; col <= col1; col++) out.push([col, row])
  return out
}
const pop = (houses: number) => Math.round(houses * POPULATION_PER_TILE[HOUSES] * HOUSE_SHARE)

describe('clusters', () => {
  it('joins tiles that touch, diagonally too', () => {
    const t = tiles([
      [1, 1],
      [2, 2],
      [3, 2],
      [6, 6],
      [0, 7],
    ])
    const { labels, count } = clusters(t, SIZE, SIZE)
    expect(count).toBe(3)
    const at = (c: number, r: number) => labels[r * SIZE + c]
    expect(at(1, 1)).toBe(at(2, 2))
    expect(at(2, 2)).toBe(at(3, 2))
    expect(new Set([at(1, 1), at(6, 6), at(0, 7)]).size).toBe(3)
    expect(at(0, 0)).toBe(0)
  })

  it('does not join across the row edge', () => {
    const t = tiles([
      [SIZE - 1, 10],
      [0, 11],
    ])
    expect(clusters(t, SIZE, SIZE).count).toBe(2)
  })
})

describe('chooseTowns', () => {
  it('orders places only by type, then name, all with population 0', () => {
    const places = [
      place('Bunnik', 20, 20, 'village'),
      place('Zeist', 50, 20),
      place('Amersfoort', 80, 20),
      place('Utrecht', 20, 60, 'city'),
    ]
    const { towns, dropped } = chooseTowns(places, undefined, grid)
    expect(towns.map((t) => [t.name, t.population, t.city])).toEqual([
      ['Utrecht', 0, true],
      ['Amersfoort', 0, false],
      ['Zeist', 0, false],
      ['Bunnik', 0, false],
    ])
    expect(dropped).toBe(0)
  })

  it('drops places that are too close in places only, without merging anything', () => {
    const places = [place('A', 30, 30, 'city'), place('B', 40, 30)]
    const { towns, dropped } = chooseTowns(places, undefined, grid)
    expect(towns.map((t) => [t.name, t.population])).toEqual([['A', 0]])
    expect(dropped).toBe(1)
  })

  it('splits a shared cluster between its places by distance', () => {
    const t = tiles(rect(20, 40, 69, 40))
    const places = [place('West', 25, 40), place('East', 60, 40)]
    const { towns } = chooseTowns(places, t, grid)
    // The midpoint is 42.5: West gets columns 20–42, East 43–69.
    expect(towns.map((x) => [x.name, x.population])).toEqual([
      ['East', pop(27)],
      ['West', pop(23)],
    ])
  })

  it('sums the population per house tile of each density', () => {
    const t = tiles(rect(30, 30, 39, 30))
    tiles(rect(30, 31, 34, 31), FLATS, t)
    tiles(rect(30, 32, 31, 32), CENTRE, t)
    const { towns } = chooseTowns([place('Town', 30, 30)], t, grid)
    expect(towns[0].population).toBe(Math.round((10 * 18 + 5 * 70 + 2 * 150) * HOUSE_SHARE))
  })

  it('gives a cluster without a place to the nearest place within 20 tiles, else to nobody', () => {
    const t = tiles(rect(30, 30, 31, 31))
    tiles(rect(50, 30, 51, 31), HOUSES, t) // 19 tiles from Near's tile: Near's
    tiles(rect(30, 80, 31, 81), HOUSES, t) // 21 tiles below Near: nobody's
    const near = place('Near', 31, 30)
    const other = place('Other', 100, 100)
    const { towns } = chooseTowns([near, other], t, grid)
    expect(towns.map((x) => [x.name, x.population])).toEqual([
      ['Near', pop(8)],
      ['Other', 0],
    ])
  })

  it('gives an orphan cluster to a place without town tiles, and to the nearer of two', () => {
    const t = tiles(rect(60, 60, 61, 61))
    const { towns } = chooseTowns([place('Far', 60, 75), place('Close', 60, 45)], t, grid)
    // Close's tile is 15 from row 60; Far's is 14 from row 61.
    expect(towns.map((x) => [x.name, x.population])).toEqual([
      ['Far', pop(4)],
      ['Close', 0],
    ])
  })

  it('keeps a place with no town tiles at population 0', () => {
    const t = tiles(rect(20, 20, 24, 24))
    const { towns } = chooseTowns([place('Big', 22, 22), place('Tiny', 90, 90)], t, grid)
    expect(towns.map((x) => [x.name, x.population])).toEqual([
      ['Big', pop(25)],
      ['Tiny', 0],
    ])
  })

  it('keeps towns 20 tiles apart and drops one 19 apart, merging its population', () => {
    const t = tiles(rect(20, 30, 39, 30))
    tiles(rect(20, 60, 40, 60), HOUSES, t)
    const places = [
      place('A', 20, 30, 'city'),
      place('A2', 39, 30), // 19 from A, same cluster
      place('B', 20, 60),
      place('B2', 40, 60), // 20 from B
    ]
    const { towns, dropped } = chooseTowns(places, t, grid)
    expect(dropped).toBe(1)
    expect(towns.map((x) => [x.name, x.population])).toEqual([
      ['A', pop(20)],
      ['B', pop(11)],
      ['B2', pop(10)],
    ])
  })

  it('reorders after merging: a dropped place can lift a town up the order', () => {
    const t = tiles(rect(20, 20, 30, 20)) // 11 tiles, Small's and Smaller's
    tiles(rect(70, 70, 78, 70), HOUSES, t) // 9 tiles, Mid's
    const places = [place('Small', 20, 20), place('Smaller', 30, 20), place('Mid', 74, 70)]
    const { towns } = chooseTowns(places, t, grid)
    expect(towns.map((x) => [x.name, x.population])).toEqual([
      ['Small', pop(11)],
      ['Mid', pop(9)],
    ])
  })

  it('merges a dropped place into the nearest kept town', () => {
    const places = [
      place('A', 30, 30),
      place('B', 60, 30),
      place('C', 52, 30), // 8 from B, 22 from A
    ]
    const t = tiles(rect(30, 30, 31, 30)) // A: 2
    tiles(rect(60, 30, 62, 30), HOUSES, t) // B: 3
    tiles(rect(50, 30, 53, 30), HOUSES, t) // C: 4, the largest, kept first
    const { towns } = chooseTowns(places, t, grid)
    // C is kept first; B is 8 from C and dropped into it; A is 22 from C and kept.
    expect(towns.map((x) => [x.name, x.population])).toEqual([
      ['C', pop(7)],
      ['A', pop(2)],
    ])
  })

  it('gives each tile to its town, a dropped place’s tiles to the town that took it', () => {
    const places = [place('A', 30, 30), place('B', 60, 30), place('C', 52, 30)]
    const t = tiles(rect(30, 30, 31, 30))
    tiles(rect(60, 30, 62, 30), HOUSES, t)
    tiles(rect(50, 30, 53, 30), HOUSES, t)
    tiles([[100, 100]], HOUSES, t) // no place within 20 tiles
    const { towns, owners } = chooseTowns(places, t, grid)
    expect(towns.map((x) => x.name)).toEqual(['C', 'A'])
    const at = (col: number, row: number) => owners![row * SIZE + col]
    expect([50, 53, 60, 62].map((c) => at(c, 30))).toEqual([0, 0, 0, 0])
    expect([at(30, 30), at(31, 30)]).toEqual([1, 1])
    expect([at(100, 100), at(40, 30)]).toEqual([-1, -1])
    expect(chooseTowns(places, undefined, grid).owners).toBeUndefined()
  })

  it('moves places near the edge inward, and spaces them by the moved positions', () => {
    const places = [
      place('NW', 0, 3),
      place('SE', SIZE - 1, SIZE - 2),
      place('W', 5, 30), // 18 from NW once both are moved
    ]
    const { towns } = chooseTowns(places, undefined, grid)
    expect(towns.map((t) => [t.name, t.col, t.row])).toEqual([
      ['NW', EDGE_TILES, EDGE_TILES],
      ['SE', SIZE - 1 - EDGE_TILES, SIZE - 1 - EDGE_TILES],
    ])
  })

  it('breaks population ties by type, then name, then OSM id', () => {
    const places = [
      place('Beta', 20, 20),
      place('Alpha', 50, 20),
      place('Zulu', 80, 20, 'city'),
      place('Alpha', 20, 50),
    ]
    const { towns } = chooseTowns(places, undefined, grid)
    expect(towns.map((t) => [t.name, t.osm])).toEqual([
      ['Zulu', `node/${places[2].osmId}`],
      ['Alpha', `node/${places[1].osmId}`],
      ['Alpha 2', `node/${places[3].osmId}`],
      ['Beta', `node/${places[0].osmId}`],
    ])
  })

  it('does not depend on the order of the places', () => {
    const t = tiles(rect(15, 15, 110, 110))
    const places = Array.from({ length: 30 }, (_, i) =>
      place(`P${i % 7}`, 15 + ((i * 37) % 96), 15 + ((i * 53) % 96)),
    )
    const a = chooseTowns(places, t, grid)
    const b = chooseTowns([...places].reverse(), t, grid)
    expect(b).toEqual(a)
  })

  it('assigns the tiles of a cluster with many places to the nearest, as a full search would', () => {
    // One cluster over the whole map, 25 places on a lattice (many ties) and 6 off it.
    const t = tiles(rect(0, 0, SIZE - 1, SIZE - 1))
    const places: Place[] = []
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 5; j++) places.push(place(`L${i}${j}`, 14 + 25 * i, 14 + 25 * j))
    for (let i = 0; i < 6; i++) places.push(place(`Q${i}`, 3 + 21 * i, 120 - 2 * i))
    const ranked = [...places].sort((a, b) => (a.name < b.name ? -1 : 1))

    const counts = new Map<string, number>(ranked.map((p) => [p.name, 0]))
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        let best = ranked[0]
        let bestD = Infinity
        for (const p of ranked) {
          const d = (p.col - col) ** 2 + (p.row - row) ** 2
          if (d < bestD) [best, bestD] = [p, d]
        }
        counts.set(best.name, counts.get(best.name)! + 1)
      }
    }
    // No spacing drops among the lattice; the Q places near the bottom edge may be dropped, so
    // compare only the places that are kept and nothing was merged into.
    const { towns } = chooseTowns(places, t, grid)
    for (const town of towns.filter((x) => x.name.startsWith('L') && !/^L.4$/.test(x.name)))
      expect([town.name, town.population]).toEqual([town.name, pop(counts.get(town.name)!)])
    const total = [...counts.values()].reduce((a, b) => a + b)
    expect(total).toBe(SIZE * SIZE)
  })
})
