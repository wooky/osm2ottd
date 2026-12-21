import { describe, expect, it } from 'vitest'
import { project } from '../geo/mercator'
import { mapGrid, type MapGrid } from '../heightmap/tiles'
import { TileCounts, type BuildingKind, type HeightClass } from './buildings'
import { hectaresPerRow } from './grid'
import utrechtCentre from './fixtures/utrecht-centre.tsv?raw'
import { CENTRE, classifyTiles, FLATS, HOUSES, NOT_TOWN, populationOf, sampleRadius } from './tiles'

const CIRCUMFERENCE = 40_075_016.686

/** A grid of `width` × 1 tiles of `metres` square, on the equator. */
function equatorGrid(width: number, metres: number): MapGrid {
  const size = metres / CIRCUMFERENCE
  return {
    rect: { left: 0.5, top: 0.5 - size / 2, right: 0.5 + width * size, bottom: 0.5 + size / 2 },
    width,
    height: 1,
    tileWidth: size,
    tileHeight: size,
    orientation: 0,
  }
}

type Spec = [count: number, kind: BuildingKind, height?: HeightClass]

/**
 * Classify tiles each filled with the given buildings, on tiles of just under 1 ha unless set, so
 * counts at a threshold pass it whatever the rounding.
 */
function classify(tiles: Spec[][], metres = 99.9): number[] {
  const counts = new TileCounts(equatorGrid(tiles.length, metres))
  tiles.forEach((specs, i) => {
    for (const [n, kind, height = 'unknown'] of specs)
      for (let k = 0; k < n; k++) counts.add(i, kind, height)
  })
  return Array.from(classifyTiles(counts))
}

describe('hectaresPerRow', () => {
  it('measures tiles on the ground, smaller towards the poles', () => {
    expect(hectaresPerRow(equatorGrid(1, 100))[0]).toBeCloseTo(1, 6)
    expect(hectaresPerRow(equatorGrid(1, 200))[0]).toBeCloseTo(4, 6)
    const north = equatorGrid(1, 100)
    const y = project({ lat: 60, lng: 0 }).y
    north.rect = { ...north.rect, top: y - north.tileHeight / 2, bottom: y + north.tileHeight / 2 }
    expect(hectaresPerRow(north)[0]).toBeCloseTo(0.25, 4)
  })
})

describe('classifyTiles', () => {
  it('makes a tile of houses a town tile, and a tile of sheds not', () => {
    expect(classify([[[20, 'town']], [[30, 'not-town']], [[30, 'industry']], []])).toEqual([
      HOUSES,
      NOT_TOWN,
      NOT_TOWN,
      NOT_TOWN,
    ])
  })

  it('counts untyped buildings at the tile’s town share', () => {
    expect(
      classify([
        // Among typed farm buildings: not a town.
        [
          [10, 'not-town'],
          [30, 'untyped'],
        ],
        // Among typed houses: a town.
        [
          [6, 'town'],
          [30, 'untyped'],
        ],
        // Half and half: 3 + 0.5 × 2 = 4 town buildings per hectare, just enough.
        [
          [3, 'town'],
          [3, 'not-town'],
          [2, 'untyped'],
        ],
      ]),
    ).toEqual([NOT_TOWN, HOUSES, HOUSES])
  })

  it('uses the box-wide share for tiles with fewer than 5 typed buildings', () => {
    const tiles: Spec[][] = [
      [
        [10, 'town'],
        [30, 'not-town'],
      ],
      [
        [2, 'town'],
        [8, 'untyped'],
      ],
    ]
    // Box share 12 / 42: 2 + 8 × 0.29 = 4.3 per hectare.
    expect(classify(tiles)[1]).toBe(HOUSES)
    tiles[0][1][0] = 40
    // Box share 12 / 52: 2 + 8 × 0.23 = 3.8.
    expect(classify(tiles)[1]).toBe(NOT_TOWN)
  })

  it('counts every building when nothing in the box is typed', () => {
    expect(classify([[[10, 'untyped']], [[3, 'untyped']], [[50, 'untyped']]])).toEqual([
      HOUSES,
      NOT_TOWN,
      FLATS,
    ])
  })

  it('needs 4 town buildings per hectare, on small and large tiles', () => {
    expect(classify([[[4, 'town']], [[3, 'town']]])).toEqual([HOUSES, NOT_TOWN])
    // 254 m tiles are 6.45 ha: 26 buildings pass, 25 don't.
    expect(classify([[[26, 'town']], [[25, 'town']]], 254)).toEqual([HOUSES, NOT_TOWN])
    // 80 m tiles are 0.64 ha: 3 buildings pass, 2 don't.
    expect(classify([[[3, 'town']], [[2, 'town']]], 80)).toEqual([HOUSES, NOT_TOWN])
  })

  it('makes a centre where at least 15% of the known-height town buildings are tall', () => {
    expect(
      classify([
        [
          [20, 'town'],
          [4, 'town', 'tall'],
        ],
        [
          [20, 'town'],
          [3, 'town', 'tall'],
        ],
        // Tall untyped buildings count; untyped ones without heights don't vote.
        [
          [10, 'town'],
          [2, 'untyped', 'tall'],
          [100, 'untyped'],
        ],
      ]),
    ).toEqual([CENTRE, HOUSES, CENTRE])
  })

  it('makes flats where at least 30% are mid-rise or tall', () => {
    expect(
      classify([
        [
          [20, 'town'],
          [9, 'town', 'mid'],
        ],
        [
          [20, 'town'],
          [8, 'town', 'mid'],
        ],
        [
          [17, 'town'],
          [6, 'town', 'mid'],
          [3, 'town', 'tall'],
        ],
      ]),
    ).toEqual([FLATS, HOUSES, FLATS])
  })

  it('makes flats at 40 per hectare only when heights are mostly unknown', () => {
    expect(
      classify([
        [[40, 'untyped']],
        [[39, 'untyped']],
        // Terraced houses mapped one per dwelling: known types, so they stay houses.
        [[60, 'town']],
        [
          [20, 'town'],
          [30, 'untyped'],
        ],
        [
          [25, 'town'],
          [25, 'untyped'],
        ],
      ]),
    ).toEqual([FLATS, HOUSES, HOUSES, FLATS, HOUSES])
  })

  it('classifies central Utrecht: the old town as flats or centre, the terraced edge as houses', () => {
    const bounds = { west: 5.1, east: 5.13, north: 52.1, south: 52.08 }
    const base = mapGrid({ bounds, map: { width: 64, height: 64 } })
    // About 100 m tiles, as on a 512-tile map of a 50 km box.
    const [width, height] = [20, 22]
    const grid: MapGrid = {
      ...base,
      width,
      height,
      tileWidth: (base.rect.right - base.rect.left) / width,
      tileHeight: (base.rect.bottom - base.rect.top) / height,
    }
    const counts = new TileCounts(grid)
    expect(counts.addCsv(utrechtCentre)).toBe(13_197)
    const tiles = classifyTiles(counts)

    const dom = project({ lat: 52.0907, lng: 5.1214 })
    const old: number[] = []
    const west: number[] = []
    for (let row = 0; row < height; row++)
      for (let col = 0; col < width; col++) {
        const d = tiles[row * width + col]
        if (d === NOT_TOWN) continue
        const dx = (base.rect.left + (col + 0.5) * grid.tileWidth - dom.x) / grid.tileWidth
        const dy = (base.rect.top + (row + 0.5) * grid.tileHeight - dom.y) / grid.tileHeight
        if (Math.hypot(dx, dy) <= 5) old.push(d)
        if (col < 3) west.push(d)
      }
    // Within about 500 m of the Dom tower.
    expect(old.length).toBeGreaterThan(50)
    expect(old.filter((d) => d === FLATS || d === CENTRE).length / old.length).toBeGreaterThan(0.8)
    // The 19th-century terraced streets along the west edge.
    expect(west.filter((d) => d === HOUSES).length / west.length).toBeGreaterThan(0.5)
    // The office towers by the station.
    expect(tiles.includes(CENTRE)).toBe(true)
  })
})

describe('populationOf', () => {
  it('adds up the tiles’ populations, times the share of house tiles', () => {
    const tiles = [
      ...Array<number>(80).fill(HOUSES),
      ...Array<number>(30).fill(FLATS),
      ...Array<number>(10).fill(CENTRE),
    ]
    expect(populationOf(tiles)).toBe(3024)
    expect(populationOf([])).toBe(0)
  })
})

/** A square grid of `size` × `size` tiles of `metres`, on the equator. */
function squareGrid(size: number, metres: number): MapGrid {
  const side = metres / CIRCUMFERENCE
  return {
    rect: { left: 0.5, top: 0.5, right: 0.5 + size * side, bottom: 0.5 + size * side },
    width: size,
    height: size,
    tileWidth: side,
    tileHeight: side,
    orientation: 0,
  }
}

describe('small tiles', () => {
  it('are measured over a neighbourhood about 100 m across', () => {
    expect([156, 117, 99.9, 70, 39, 29, 20, 15].map((m) => sampleRadius(squareGrid(8, m)))).toEqual(
      [0, 0, 0, 0, 1, 1, 2, 3],
    )
  })

  it('keep a town continuous where its buildings stand apart', () => {
    // 20 m tiles, a house on every 2nd tile each way: 6.25 per hectare, but 3 tiles in 4 have none.
    const grid = squareGrid(30, 20)
    const counts = new TileCounts(grid)
    for (let row = 0; row < 30; row += 2)
      for (let col = 0; col < 30; col += 2) counts.add(row * 30 + col, 'town', 'unknown')
    const tiles = classifyTiles(counts)
    // Every tile at least one neighbourhood in from the edge is a houses tile, with a house or not.
    for (let row = 3; row < 27; row++)
      for (let col = 3; col < 27; col++) expect(tiles[row * 30 + col]).toBe(HOUSES)
  })

  it('do not turn a lone untyped building into a town tile of flats', () => {
    // On a 15 m tile one building alone would be 44 per hectare.
    const counts = new TileCounts(squareGrid(20, 15))
    counts.add(10 * 20 + 10, 'untyped', 'unknown')
    expect(Array.from(classifyTiles(counts)).every((d) => d === NOT_TOWN)).toBe(true)
  })

  it('give the same classes as large tiles over the same buildings', () => {
    // A 100 m tile of 20 untyped buildings and 10 typed houses, against the same buildings
    // spread over a 5 × 5 block of 20 m tiles.
    const large = new TileCounts(squareGrid(1, 100))
    const small = new TileCounts(squareGrid(5, 20))
    for (let n = 0; n < 20; n++) {
      large.add(0, 'untyped', 'unknown')
      small.add(n % 25, 'untyped', 'unknown')
    }
    for (let n = 0; n < 10; n++) {
      large.add(0, 'town', 'unknown')
      small.add((n * 7) % 25, 'town', 'unknown')
    }
    expect(classifyTiles(large)[0]).toBe(HOUSES)
    expect(classifyTiles(small)[2 * 5 + 2]).toBe(HOUSES)
    // 40 on the hectare are flats both ways, as their heights are unknown.
    for (let n = 0; n < 10; n++) {
      large.add(0, 'untyped', 'unknown')
      small.add((n * 3) % 25, 'untyped', 'unknown')
    }
    expect(classifyTiles(large)[0]).toBe(FLATS)
    expect(classifyTiles(small)[2 * 5 + 2]).toBe(FLATS)
  })
})
