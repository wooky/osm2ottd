import { describe, expect, it } from 'vitest'
import { mapGrid } from '../heightmap/tiles'
import type { Town } from '../towns/choose'
import { CENTRE, FLATS, HOUSES } from '../towns/tiles'
import { cellTile } from './cells'
import { HOUSE_TYPES, houseSetAt } from './houses'
import { ScenarioMap, TileClass } from './map'
import { Owner, RoadBits, setRiver, setRoad } from './tiles'
import {
  buildHouses,
  GROW_TOWN_TILES,
  placeTownCentres,
  streetBoxes,
  streetClasses,
  tileMetres,
  townArea,
  townInputs,
  type TownArea,
} from './towns'

const SIZE = 64
const grid = mapGrid({
  bounds: { west: 5, east: 5.2, north: 52.1, south: 52 },
  map: { width: SIZE, height: SIZE },
})

function terrain(height: (x: number, y: number) => number = () => 2): ScenarioMap {
  const map = new ScenarioMap(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) map.height[map.index(x, y)] = height(x, y)
  expect(map.heightsValid()).toBe(true)
  return map
}

function town(name: string, col: number, row: number, city = false): Town {
  return { name, population: 0, city, col, row, osm: `node/${name.length}` }
}

/** Town land: rectangles of cells (inclusive) for each town, with a density. */
function land(
  towns: Town[],
  rects: [town: number, col0: number, row0: number, col1: number, row1: number, density?: number][],
) {
  const tiles = new Uint8Array(SIZE * SIZE)
  const owners = new Int32Array(SIZE * SIZE).fill(-1)
  for (const [k, c0, r0, c1, r1, density = HOUSES] of rects) {
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        tiles[r * SIZE + c] = density
        owners[r * SIZE + c] = k
      }
    }
  }
  return { towns, tiles, owners }
}

/** Every multi-tile house is whole, with its tiles at the same highest corner. */
function expectValidHouses(map: ScenarioMap) {
  const types = new Map(HOUSE_TYPES.map((h) => [h.id, h]))
  const covered = new Set<number>()
  const maxZ = (x: number, y: number) => Math.max(...map.corners(x, y).map((c) => map.height[c]))
  for (let i = 0; i < map.size; i++) {
    if (map.tileClass(i) !== TileClass.house) continue
    const id = map.m8[i] & 0xfff
    const type = types.get(id)
    if (!type || type.size === '1x1') continue
    const [x, y] = [map.x(i), map.y(i)]
    // As MakeTownHouse numbers them: +y first, then +x, then the far corner.
    const parts =
      type.size === '1x2'
        ? [[0, 1, 1]]
        : type.size === '2x1'
          ? [[1, 0, 1]]
          : [
              [0, 1, 1],
              [1, 0, 2],
              [1, 1, 3],
            ]
    for (const [dx, dy, offset] of parts) {
      const j = map.index(x + dx, y + dy)
      expect(map.tileClass(j)).toBe(TileClass.house)
      expect(map.m8[j] & 0xfff).toBe(id + offset)
      expect(map.m2[j]).toBe(map.m2[i])
      expect(maxZ(x + dx, y + dy)).toBe(maxZ(x, y))
      covered.add(j)
    }
  }
  for (let i = 0; i < map.size; i++) {
    if (map.tileClass(i) === TileClass.house && !types.has(map.m8[i] & 0xfff)) {
      expect(covered.has(i)).toBe(true)
    }
  }
}

const tileAt = (col: number, row: number) => cellTile(grid, col, row)

describe('street classes', () => {
  it('uses main roads on 200 m tiles, secondary from 160 m, tertiary from 100 m, all from 35 m', () => {
    expect(streetClasses(200)).toEqual(['motorway', 'trunk', 'primary'])
    expect(streetClasses(156)).toEqual(['motorway', 'trunk', 'primary', 'secondary'])
    expect(streetClasses(60)).toEqual(['motorway', 'trunk', 'primary', 'secondary', 'tertiary'])
    expect(streetClasses(39)).toEqual(['motorway', 'trunk', 'primary', 'secondary', 'tertiary'])
    expect(streetClasses(20)).toEqual([
      'motorway',
      'trunk',
      'primary',
      'secondary',
      'tertiary',
      'unclassified',
      'residential',
      'living_street',
    ])
  })

  it('measures a 40 km box at 256 tiles as 156 m tiles', () => {
    const half = 40_000 / 40_075_017 / 2 // of the world, at the equator
    const g = mapGrid({
      bounds: { west: -180 * 2 * half, east: 180 * 2 * half, north: 0.18, south: -0.18 },
      map: { width: 256, height: 256 },
    })
    expect(tileMetres(g)).toBeCloseTo(156.25, 0)
  })
})

describe('townArea', () => {
  it('puts each town’s cells on its tiles and its streets 2 tiles beyond', () => {
    const map = terrain()
    const area = townArea(map, grid, land([town('A', 20, 20)], [[0, 20, 20, 22, 21, FLATS]]))
    expect(area.town[tileAt(20, 20)]).toBe(1)
    expect(area.density[tileAt(22, 21)]).toBe(FLATS)
    expect(area.town[tileAt(23, 21)]).toBe(0)
    expect(area.streets[tileAt(24, 23)]).toBe(1) // 2 out diagonally
    expect(area.streets[tileAt(25, 21)]).toBe(0)
    expect(area.centres).toEqual([tileAt(20, 20)])
  })

  it('leaves the edge cells out', () => {
    const map = terrain()
    const area = townArea(map, grid, land([town('A', 1, 1)], [[0, 0, 0, 2, 2]]))
    expect(area.town[tileAt(0, 0)]).toBe(0)
    expect(area.town[tileAt(1, 1)]).toBe(1)
  })

  it('downloads streets in each town’s box', () => {
    const map = terrain()
    const area = townArea(
      map,
      grid,
      land(
        [town('A', 20, 20), town('B', 40, 40)],
        [
          [0, 20, 20, 22, 21],
          [1, 40, 40, 40, 40],
        ],
      ),
    )
    const boxes = streetBoxes(map, grid, area)
    expect(boxes).toHaveLength(2)
    // A spans cells 18–24 across: 7 of 64 cells of a 0.2° box.
    expect(boxes[0].east - boxes[0].west).toBeCloseTo((7 / 64) * 0.2, 6)
    expect(boxes[0].west).toBeCloseTo(5 + (18 / 64) * 0.2, 6)
  })
})

describe('placeTownCentres', () => {
  const one = (map: ScenarioMap) =>
    townArea(map, grid, land([town('A', 30, 30)], [[0, 25, 25, 35, 35]]))

  it('lists the 13 tiles GrowTown looks at', () => {
    expect(GROW_TOWN_TILES).toHaveLength(13)
    expect(new Set(GROW_TOWN_TILES.map(([x, y]) => `${x},${y}`)).size).toBe(13)
    expect(GROW_TOWN_TILES.every(([x, y]) => Math.abs(x) + Math.abs(y) <= 2)).toBe(true)
  })

  it('keeps a centre with a road two tiles away', () => {
    const map = terrain()
    const area = one(map)
    const [x, y] = [map.x(area.centres[0]), map.y(area.centres[0])]
    setRoad(map, map.index(x + 2, y), { bits: RoadBits.X, owner: Owner.none, town: 0 })
    expect(placeTownCentres(map, area)).toEqual({ moved: 0, roadsAdded: 0 })
    expect(area.centres[0]).toBe(tileAt(30, 30))
  })

  it('moves the centre to the town’s nearest road', () => {
    const map = terrain()
    const area = one(map)
    const [x, y] = [map.x(area.centres[0]), map.y(area.centres[0])]
    setRoad(map, map.index(x + 4, y), { bits: RoadBits.X, owner: Owner.none, town: 0 })
    setRoad(map, map.index(x - 5, y), { bits: RoadBits.X, owner: Owner.none, town: 0 })
    expect(placeTownCentres(map, area)).toEqual({ moved: 1, roadsAdded: 0 })
    expect(area.centres[0]).toBe(map.index(x + 4, y))
  })

  it('gives a town with no roads one at its centre', () => {
    const map = terrain()
    const area = one(map)
    expect(placeTownCentres(map, area)).toEqual({ moved: 0, roadsAdded: 1 })
    const c = area.centres[0]
    expect(c).toBe(tileAt(30, 30))
    expect(map.tileClass(c)).toBe(TileClass.road)
    expect(map.m1[c]).toBe(Owner.town)
    expect(map.m2[c]).toBe(0)
  })

  it('puts the road beside a centre on water', () => {
    const map = terrain()
    const area = one(map)
    setRiver(map, area.centres[0], 0)
    expect(placeTownCentres(map, area).roadsAdded).toBe(1)
    expect(area.centres[0]).not.toBe(tileAt(30, 30))
    expect(map.tileClass(area.centres[0])).toBe(TileClass.road)
  })
})

describe('buildHouses', () => {
  it('fills every free town tile, with one church and one stadium per town', () => {
    const map = terrain()
    const towns = [town('A', 15, 20), town('B', 45, 20)]
    const area = townArea(
      map,
      grid,
      land(towns, [
        [0, 5, 10, 25, 30],
        [1, 35, 10, 55, 30, CENTRE],
      ]),
    )
    // A road along row 20 through town A.
    for (let col = 5; col <= 25; col++) {
      setRoad(map, tileAt(col, 20), { bits: RoadBits.X, owner: Owner.town, town: 0 })
    }
    const houses = buildHouses(map, area, 1990)
    for (let i = 0; i < map.size; i++) {
      if (!area.town[i]) expect(map.tileClass(i)).not.toBe(TileClass.house)
      else if (map.tileClass(i) !== TileClass.road) expect(map.tileClass(i)).toBe(TileClass.house)
    }
    expect(map.tileClass(tileAt(10, 20))).toBe(TileClass.road)
    const count = (k: number, pred: (id: number) => boolean) => {
      let n = 0
      for (let i = 0; i < map.size; i++) {
        if (map.tileClass(i) === TileClass.house && map.m2[i] === k && pred(map.m8[i] & 0xfff)) n++
      }
      return n
    }
    expect(count(0, (id) => id === 3)).toBe(1) // A's church
    expect(count(0, (id) => id === 20 || id === 32)).toBe(1) // A's stadium's north tile
    expect(houses[0]).toMatchObject({ hasChurch: true, hasStadium: true })
    expect(houses[1]).toMatchObject({ hasChurch: false, hasStadium: false }) // none in the centre
    expect(houses[0].population).toBeGreaterThan(0)
    expectValidHouses(map)
  })

  it('puts large houses on uneven ground only where their highest corners agree', () => {
    // Terraces: even columns flat, odd ones sloped, so some neighbours share a highest corner.
    const map = terrain((x) => Math.floor(x / 2))
    const area = townArea(map, grid, land([town('A', 30, 30)], [[0, 10, 10, 50, 50, FLATS]]))
    buildHouses(map, area, 1990)
    expectValidHouses(map)
    let large = 0
    for (let i = 0; i < map.size; i++) {
      const id = map.m8[i] & 0xfff
      if (map.tileClass(i) === TileClass.house && (id === 40 || id === 20 || id === 32)) large++
    }
    expect(large).toBeGreaterThan(0)
  })

  it('leaves steep tiles and tiles under a bridge empty, and keeps to the year', () => {
    const map = terrain((x, y) => Math.max(2, 4 - Math.abs(x - 30) - Math.abs(y - 30)))
    // Tile (29, 29)'s south corner is the peak, two above its north corner: a steep slope.
    const area = townArea(map, grid, land([town('A', 30, 30)], [[0, 20, 20, 40, 40]]))
    const bridged = tileAt(25, 25)
    map.type[bridged] |= 1 << 2
    buildHouses(map, area, 1920)
    expect(map.slope(29, 29).slope & 0x10).toBeTruthy()
    expect(map.tileClass(map.index(29, 29))).toBe(TileClass.clear)
    expect(map.tileClass(bridged)).toBe(TileClass.clear)
    for (let i = 0; i < map.size; i++) {
      if (map.tileClass(i) === TileClass.house) {
        expect([3, 6, 20, 21, 22, 23, 24]).toContain(map.m8[i] & 0xfff)
      }
    }
  })

  it('builds sub-arctic houses above the snow line from the above-snow set', () => {
    // A ramp rising one level every two rows: 9 at row 15, 17 from row 31.
    const map = terrain((_, y) => 2 + Math.floor(Math.min(y, 31) / 2))
    const area = townArea(
      map,
      grid,
      land(
        [town('A', 30, 30)],
        [
          [0, 12, 15, 30, 45],
          [0, 22, 25, 30, 35, CENTRE],
        ],
      ),
    )
    const line = 13
    buildHouses(map, area, 1990, (maxZ) => houseSetAt('arctic', maxZ, line))
    const types = new Map(HOUSE_TYPES.map((h) => [h.id, h]))
    const maxZ = (i: number) =>
      Math.max(...map.corners(map.x(i), map.y(i)).map((c) => map.height[c]))
    let [above, below] = [0, 0]
    for (let i = 0; i < map.size; i++) {
      if (map.tileClass(i) !== TileClass.house) continue
      const id = map.m8[i] & 0xfff
      const own =
        types.get(id) ?? [1, 2, 3].map((d) => types.get(id - d)).find((h) => h && h.size !== '1x1')!
      if (maxZ(i) > line) {
        expect(own.sets).toContain('arcticAbove')
        above++
      } else {
        expect(own.sets).toContain('arcticBelow')
        below++
      }
    }
    expect(above).toBeGreaterThan(10)
    expect(below).toBeGreaterThan(10)
    expectValidHouses(map)
  })

  it('builds from the climate’s own houses', () => {
    const types = new Map(HOUSE_TYPES.map((h) => [h.id, h]))
    for (const set of ['toyland', 'tropic', 'arcticBelow'] as const) {
      const map = terrain(() => 2)
      const area = townArea(
        map,
        grid,
        land(
          [town('A', 30, 30)],
          [
            [0, 15, 15, 45, 45],
            [0, 25, 25, 35, 35, CENTRE],
          ],
        ),
      )
      const houses = buildHouses(map, area, 1990, set)
      expect(houses[0].houses).toBeGreaterThan(50)
      for (let i = 0; i < map.size; i++) {
        if (map.tileClass(i) !== TileClass.house) continue
        const id = map.m8[i] & 0xfff
        // A large house's other tiles follow its id; find the house it belongs to.
        const base = [0, 1, 2, 3].map((d) => types.get(id - d)).find((h) => h && h.size !== '1x1')
        expect((types.get(id) ?? base)!.sets).toContain(set)
      }
      expectValidHouses(map)
    }
  })
})

describe('townInputs', () => {
  it('records each town’s centre, city flag and houses', () => {
    const map = terrain()
    const area: TownArea = townArea(map, grid, land([town('A', 30, 30, true)], []))
    const inputs = townInputs([town('A', 30, 30, true)], area, [
      { houses: 12, population: 300, hasChurch: true, hasStadium: false },
    ])
    expect(inputs).toEqual([
      { name: 'A', xy: tileAt(30, 30), city: true, houses: 12, hasChurch: true, hasStadium: false },
    ])
  })
})
