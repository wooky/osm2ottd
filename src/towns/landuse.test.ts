import { describe, expect, it } from 'vitest'
import { mapGrid } from '../heightmap/tiles'
import { landUseDensity, landUseTiles, type OverpassLandUseElement } from './landuse'
import { FLATS, HOUSES } from './tiles'

// 10 × 10 tiles of 0.1° on the equator: column c spans lon 0.1c–0.1(c+1), row r lat 0.5 − 0.1r down.
const grid = mapGrid({
  bounds: { west: 0, east: 1, north: 0.5, south: -0.5 },
  map: { width: 64, height: 64 },
})
grid.width = grid.height = 10
grid.tileWidth = (grid.rect.right - grid.rect.left) / 10
grid.tileHeight = (grid.rect.bottom - grid.rect.top) / 10

type LonLat = [lon: number, lat: number]

/** A point at tile-grid coordinates: (col, row) is the north-west corner of that tile. */
const at = (col: number, row: number): LonLat => [0.1 * col, 0.5 - 0.1 * row]
const geometry = (points: LonLat[]) => points.map(([lon, lat]) => ({ lat, lon }))
const rect = (c0: number, r0: number, c1: number, r1: number): LonLat[] => [
  at(c0, r0),
  at(c1, r0),
  at(c1, r1),
  at(c0, r1),
  at(c0, r0),
]

let nextId = 1
function way(landuse: string, points: LonLat[]): OverpassLandUseElement {
  return { type: 'way', id: nextId++, tags: { landuse }, geometry: geometry(points) }
}
function multipolygon(landuse: string, members: [role: string, LonLat[]][]) {
  return {
    type: 'relation',
    id: nextId++,
    tags: { type: 'multipolygon', landuse },
    members: members.map(([role, points]) => ({ type: 'way', role, geometry: geometry(points) })),
  }
}

/** The tiles as text, one line per row: `.` none, `h` houses, `f` flats. */
function draw(tiles: Uint8Array, width = 10): string[] {
  const rows: string[] = []
  for (let i = 0; i < tiles.length; i += width)
    rows.push(Array.from(tiles.subarray(i, i + width), (d) => '.hfC'[d]).join(''))
  return rows
}

describe('landUseDensity', () => {
  it('maps residential to houses and commercial and retail to flats', () => {
    expect(landUseDensity('residential')).toBe(HOUSES)
    expect(landUseDensity('commercial')).toBe(FLATS)
    expect(landUseDensity('retail')).toBe(FLATS)
    expect(landUseDensity('industrial')).toBeUndefined()
    expect(landUseDensity(undefined)).toBeUndefined()
  })
})

describe('landUseTiles', () => {
  it('fills a square by tile centre', () => {
    const tiles = landUseTiles({ elements: [way('residential', rect(2, 2, 5, 4))] }, grid)
    expect(draw(tiles)).toEqual([
      '..........',
      '..........',
      '..hhh.....',
      '..hhh.....',
      '..........',
      '..........',
      '..........',
      '..........',
      '..........',
      '..........',
    ])
  })

  it('closes an unclosed way and fills a triangle by tile centres', () => {
    const tiles = landUseTiles({ elements: [way('retail', [at(0, 0), at(6, 0), at(0, 6)])] }, grid)
    expect(draw(tiles).slice(0, 7)).toEqual([
      'fffff.....',
      'ffff......',
      'fff.......',
      'ff........',
      'f.........',
      '..........',
      '..........',
    ])
  })

  it('leaves out the hole of a multipolygon', () => {
    const area = multipolygon('residential', [
      ['outer', rect(1, 1, 9, 9)],
      ['inner', rect(3, 3, 6, 6)],
    ])
    expect(draw(landUseTiles({ elements: [area] }, grid))).toEqual([
      '..........',
      '.hhhhhhhh.',
      '.hhhhhhhh.',
      '.hh...hhh.',
      '.hh...hhh.',
      '.hh...hhh.',
      '.hhhhhhhh.',
      '.hhhhhhhh.',
      '.hhhhhhhh.',
      '..........',
    ])
  })

  it('fills an outer ring split over three member ways, in any direction', () => {
    const area = multipolygon('commercial', [
      ['outer', [at(2, 1), at(8, 1), at(8, 5)]],
      ['outer', [at(2, 8), at(8, 8), at(8, 5)].reverse()],
      ['outer', [at(2, 8), at(2, 1)]],
    ])
    const tiles = landUseTiles({ elements: [area] }, grid)
    expect(draw(tiles)).toEqual([
      '..........',
      '..ffffff..',
      '..ffffff..',
      '..ffffff..',
      '..ffffff..',
      '..ffffff..',
      '..ffffff..',
      '..ffffff..',
      '..........',
      '..........',
    ])
  })

  it('lets flats win where residential and retail overlap, whatever the order', () => {
    const residential = way('residential', rect(0, 0, 6, 3))
    const retail = way('retail', rect(4, 1, 8, 2))
    const expected = ['hhhhhh....', 'hhhhffff..', 'hhhhhh....', '..........']
    expect(draw(landUseTiles({ elements: [residential, retail] }, grid)).slice(0, 4)).toEqual(
      expected,
    )
    expect(draw(landUseTiles({ elements: [retail, residential] }, grid)).slice(0, 4)).toEqual(
      expected,
    )
  })

  it('adds pieces into the same tiles, so an area in two pieces fills once', () => {
    const a = way('residential', rect(0, 0, 3, 1))
    const b = way('retail', rect(5, 0, 7, 1))
    const tiles = landUseTiles({ elements: [a] }, grid)
    landUseTiles({ elements: [a, b] }, grid, tiles)
    expect(draw(tiles)[0]).toBe('hhh..ff...')
  })

  it('fills an area larger than the box', () => {
    const tiles = landUseTiles({ elements: [way('residential', rect(-50, -50, 60, 60))] }, grid)
    expect(tiles.every((d) => d === HOUSES)).toBe(true)
  })

  it('handles a box across the antimeridian', () => {
    const fiji = mapGrid({
      bounds: { west: 179.5, east: 180.5, north: 0.5, south: -0.5 },
      map: { width: 64, height: 64 },
    })
    fiji.width = fiji.height = 10
    fiji.tileWidth = (fiji.rect.right - fiji.rect.left) / 10
    fiji.tileHeight = (fiji.rect.bottom - fiji.rect.top) / 10
    // From 179.7° east across 180° to 179.7° west (180.3° unwrapped), rows 0 and 1.
    const points: LonLat[] = [
      [179.7, 0.5],
      [-179.7, 0.5],
      [-179.7, 0.3],
      [179.7, 0.3],
    ]
    const tiles = landUseTiles({ elements: [way('residential', points)] }, fiji)
    expect(draw(tiles).slice(0, 3)).toEqual(['..hhhhhh..', '..hhhhhh..', '..........'])
  })

  it('ignores other land use, other relations and members that are not ways', () => {
    const tiles = landUseTiles(
      {
        elements: [
          way('industrial', rect(0, 0, 10, 10)),
          { type: 'way', id: 1, geometry: geometry(rect(0, 0, 10, 10)) },
          {
            ...multipolygon('residential', [['outer', rect(0, 0, 10, 10)]]),
            tags: { landuse: 'residential' },
          },
          {
            type: 'relation',
            id: 2,
            tags: { type: 'multipolygon', landuse: 'residential' },
            members: [{ type: 'node', role: '', geometry: geometry([at(1, 1)]) }],
          },
          { type: 'node', id: 3, tags: { landuse: 'residential' } },
        ],
      },
      grid,
    )
    expect(tiles.every((d) => d === 0)).toBe(true)
  })
})
