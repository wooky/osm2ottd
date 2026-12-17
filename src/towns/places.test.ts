import { describe, expect, it } from 'vitest'
import { mapGrid } from '../heightmap/tiles'
import {
  chooseName,
  comparePlaces,
  fitName,
  MAX_NAME_LENGTH,
  parsePlaces,
  uniqueNames,
  type OverpassPlaceElement,
  type Place,
} from './places'

// 1° × 1° around Utrecht, 256 × 256 tiles.
const grid = mapGrid({
  bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
  map: { width: 256, height: 256 },
})
const all = { includeVillages: true, englishNames: false }

let nextId = 1
function node(tags: Record<string, string>, lat = 52, lon = 5.5): OverpassPlaceElement {
  return { type: 'node', id: nextId++, lat, lon, tags }
}
function area(
  type: 'way' | 'relation',
  tags: Record<string, string>,
  lat = 52,
  lon = 5.5,
): OverpassPlaceElement {
  return { type, id: nextId++, center: { lat, lon }, tags }
}
const length = (s: string) => Array.from(s).length

describe('parsePlaces', () => {
  it('keeps cities, towns and, when included, villages', () => {
    const elements = [
      node({ place: 'city', name: 'Utrecht' }),
      node({ place: 'town', name: 'Zeist' }),
      node({ place: 'village', name: 'Bunnik' }),
      node({ place: 'hamlet', name: 'Achterdijk' }),
      node({ place: 'suburb', name: 'Overvecht' }),
      node({ place: 'neighbourhood', name: 'Lombok' }),
      node({ name: 'No place' }),
    ]
    expect(parsePlaces({ elements }, grid, all).map((p) => [p.type, p.name])).toEqual([
      ['city', 'Utrecht'],
      ['town', 'Zeist'],
      ['village', 'Bunnik'],
    ])
    const noVillages = parsePlaces({ elements }, grid, { ...all, includeVillages: false })
    expect(noVillages.map((p) => p.name)).toEqual(['Utrecht', 'Zeist'])
  })

  it('places each on its map tile, and ways and relations at their centre', () => {
    const [nw, se, way, rel] = parsePlaces(
      {
        elements: [
          node({ place: 'town', name: 'NW' }, 52.4999, 5.0001),
          node({ place: 'town', name: 'SE' }, 51.5001, 5.9999),
          area('way', { place: 'town', name: 'Way' }, 52, 5.51),
          area('relation', { place: 'city', name: 'Rel' }, 52, 5.26),
        ],
      },
      grid,
      all,
    )
    expect([nw.col, nw.row]).toEqual([0, 0])
    expect([se.col, se.row]).toEqual([255, 255])
    expect(way).toMatchObject({ osmType: 'way', col: 130, type: 'town' })
    expect(rel).toMatchObject({ osmType: 'relation', col: 66, type: 'city' })
    expect(way.row).toBeGreaterThan(100)
    expect(way.row).toBeLessThan(156)
  })

  it('drops places outside the box, without a position or without a name', () => {
    const places = parsePlaces(
      {
        elements: [
          node({ place: 'town', name: 'West' }, 52, 4.99),
          node({ place: 'town', name: 'North' }, 52.51, 5.5),
          node({ place: 'town', name: 'East' }, 52, 6.01),
          node({ place: 'town', name: 'South' }, 51.49, 5.5),
          { type: 'way', id: 900, tags: { place: 'town', name: 'No centre' } },
          node({ place: 'town' }),
          node({ place: 'town', name: '  ' }),
          node({ place: 'town', name: 'Inside' }),
        ],
      },
      grid,
      all,
    )
    expect(places.map((p) => p.name)).toEqual(['Inside'])
  })

  it('handles a box across the antimeridian', () => {
    const fiji = mapGrid({
      bounds: { west: 178, east: 182, north: -15, south: -19 },
      map: { width: 256, height: 256 },
    })
    const places = parsePlaces(
      {
        elements: [
          node({ place: 'town', name: 'West of 180' }, -17, 179.01),
          node({ place: 'town', name: 'East of 180' }, -17, -178.99),
          node({ place: 'town', name: 'Too far east' }, -17, -177.9),
          node({ place: 'town', name: 'Too far west' }, -17, 177.9),
        ],
      },
      fiji,
      all,
    )
    expect(places.map((p) => [p.name, p.col])).toEqual([
      ['West of 180', 64],
      ['East of 180', 192],
    ])
    expect(places[1].point.x).toBeGreaterThan(1)
  })

  it('prefers a node over a nearby area with the same name and type', () => {
    const n = node({ place: 'city', name: 'Utrecht' }, 52.09, 5.12)
    const places = parsePlaces(
      {
        elements: [
          area('relation', { place: 'city', name: 'Utrecht' }, 52.08, 5.1),
          area('way', { place: 'city', name: 'Utrecht' }, 52.1, 5.13),
          n,
          // Same name, other type: a different place.
          area('relation', { place: 'town', name: 'Utrecht' }, 52.08, 5.1),
          // Same name and type but far away: a different place.
          area('way', { place: 'city', name: 'Utrecht' }, 51.6, 5.9),
          // Areas without a node are kept.
          area('way', { place: 'town', name: 'Houten' }, 52.03, 5.17),
        ],
      },
      grid,
      all,
    )
    expect(places.map((p) => [p.osmType, p.type, p.name])).toEqual([
      ['node', 'city', 'Utrecht'],
      ['way', 'city', 'Utrecht'],
      ['way', 'town', 'Houten'],
      ['relation', 'town', 'Utrecht'],
    ])
    expect(places[0].osmId).toBe(n.id)
  })

  it('gives the same result whatever order the response came in', () => {
    const elements = [
      area('relation', { place: 'town', name: 'B' }),
      node({ place: 'village', name: 'C' }, 52.2),
      area('way', { place: 'city', name: 'A' }, 51.8),
      node({ place: 'town', name: 'D' }, 52.1),
    ]
    const forward = parsePlaces({ elements }, grid, all)
    expect(parsePlaces({ elements: [...elements].reverse() }, grid, all)).toEqual(forward)
    expect(forward.map((p) => p.osmType)).toEqual(['node', 'node', 'way', 'relation'])
  })

  it('chooses and fits names per the option', () => {
    const tags = { place: 'city', name: 'Den Haag', 'name:en': 'The Hague' }
    const long = { place: 'town', name: 'Sankt Johann im Pongau bei Salzburg Land' }
    const elements = [node(tags), node(long, 51.9)]
    expect(parsePlaces({ elements }, grid, all).map((p) => p.name)).toEqual([
      'Den Haag',
      'Sankt Johann im Pongau bei',
    ])
    const english = parsePlaces({ elements }, grid, { ...all, englishNames: true })
    expect(english[0].name).toBe('The Hague')
  })
})

describe('chooseName', () => {
  const tags = {
    name: 'Москва',
    'name:en': 'Moscow',
    int_name: 'Moskva',
    'name:latin': 'Moskwa',
  }

  it('uses the native name by default', () => {
    expect(chooseName(tags, false)).toBe('Москва')
  })

  it('falls back through name:en, int_name, name:latin and name for English names', () => {
    expect(chooseName(tags, true)).toBe('Moscow')
    expect(chooseName({ ...tags, 'name:en': '' }, true)).toBe('Moskva')
    expect(chooseName({ name: 'Москва', 'name:latin': 'Moskwa' }, true)).toBe('Moskwa')
    expect(chooseName({ name: 'Москва' }, true)).toBe('Москва')
  })

  it('uses another name key when a place has no name tag, and trims', () => {
    expect(chooseName({ 'name:en': ' Moscow ' }, false)).toBe('Moscow')
    expect(chooseName({ place: 'town' }, false)).toBeUndefined()
    expect(chooseName({ place: 'town' }, true)).toBeUndefined()
  })
})

describe('fitName', () => {
  it('keeps names of up to 31 code points', () => {
    const name31 = 'A Name Of Exactly Thirty One Ch'
    expect(length(name31)).toBe(31)
    expect(fitName(name31)).toBe(name31)
    expect(fitName('  Utrecht ')).toBe('Utrecht')
  })

  it('cuts a 32-code-point name at a word boundary within the last 8', () => {
    const name32 = 'A Name Of Exactly Thirty Two Chs'
    expect(length(name32)).toBe(32)
    expect(fitName(name32)).toBe('A Name Of Exactly Thirty Two')
  })

  it('cuts where a space falls just after the limit without losing a word', () => {
    expect(fitName('Abcdefghij Abcdefghij Abcdefghi Xyz')).toBe('Abcdefghij Abcdefghij Abcdefghi')
  })

  it('cuts mid-word when no boundary is near, then drops trailing punctuation', () => {
    const name60 = 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch'.padEnd(60, 'x')
    expect(fitName(name60)).toBe(name60.slice(0, 31))
    expect(fitName('Abcdefghijklmnopqrstuvwxyz, Abcdefghij')).toBe('Abcdefghijklmnopqrstuvwxyz')
    expect(fitName('Abcdefghijklmnopqrstuvwxyzabcd-efghij')).toBe('Abcdefghijklmnopqrstuvwxyzabcd')
  })

  it('counts characters outside the Basic Multilingual Plane as one', () => {
    const wide = '𠀀'.repeat(40)
    expect(fitName(wide)).toBe('𠀀'.repeat(31))
    expect(length(fitName(wide))).toBe(31)
    const words = Array.from({ length: 8 }, () => '𠀀𠀀𠀀').join(' ')
    expect(length(words)).toBe(31)
    expect(fitName(words)).toBe(words)
    expect(fitName(`${words}𠀀`)).toBe(Array.from({ length: 7 }, () => '𠀀𠀀𠀀').join(' '))
  })

  it('takes a smaller limit', () => {
    expect(fitName('Utrecht Centraal', 10)).toBe('Utrecht')
  })
})

describe('uniqueNames', () => {
  it('numbers later duplicates in founding order', () => {
    expect(uniqueNames([{ name: 'Hengelo' }, { name: 'Hengelo' }, { name: 'Hengelo' }])).toEqual([
      'Hengelo',
      'Hengelo 2',
      'Hengelo 3',
    ])
  })

  it('skips numbers already taken by other names', () => {
    expect(uniqueNames([{ name: 'Hengelo 2' }, { name: 'Hengelo' }, { name: 'Hengelo' }])).toEqual([
      'Hengelo 2',
      'Hengelo',
      'Hengelo 3',
    ])
  })

  it('cuts a long name to keep the number within 31 code points', () => {
    const long = 'A Name Of Exactly Thirty One Ch'
    const [first, second] = uniqueNames([{ name: long }, { name: long }])
    expect(first).toBe(long)
    expect(second).toBe('A Name Of Exactly Thirty One 2')
    expect(length(second)).toBeLessThanOrEqual(MAX_NAME_LENGTH)
  })
})

describe('comparePlaces', () => {
  const place = (p: Partial<Place>): Place => ({
    type: 'town',
    osmType: 'node',
    osmId: 1,
    name: 'A',
    col: 0,
    row: 0,
    point: { x: 0, y: 0 },
    ...p,
  })

  it('orders by type, then name, then OSM type and id', () => {
    const sorted = [
      place({ type: 'village', name: 'A' }),
      place({ name: 'B' }),
      place({ name: 'A', osmType: 'way' }),
      place({ name: 'A', osmId: 2 }),
      place({ name: 'A' }),
      place({ type: 'city', name: 'Z' }),
    ].sort(comparePlaces)
    expect(sorted.map((p) => `${p.type} ${p.name} ${p.osmType} ${p.osmId}`)).toEqual([
      'city Z node 1',
      'town A node 1',
      'town A node 2',
      'town A way 1',
      'town B node 1',
      'village A node 1',
    ])
  })
})
