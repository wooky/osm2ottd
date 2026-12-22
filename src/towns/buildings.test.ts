import { describe, expect, it } from 'vitest'
import type { MapGrid } from '../heightmap/tiles'
import { mapGrid } from '../heightmap/tiles'
import { buildingKind, heightClass, TileCounts } from './buildings'

describe('buildingKind', () => {
  it('sorts building values into the spec’s kinds', () => {
    for (const v of [
      'house',
      'terrace',
      'apartments',
      'retail',
      'school',
      'church',
      'train_station',
    ])
      expect(buildingKind(v)).toBe('town')
    for (const v of ['garage', 'shed', 'barn', 'greenhouse', 'houseboat', 'ruins', 'roof'])
      expect(buildingKind(v)).toBe('not-town')
    for (const v of ['industrial', 'warehouse', 'hangar', 'silo'])
      expect(buildingKind(v)).toBe('industry')
    for (const v of ['yes', 'no', 'House', 'castle', '']) expect(buildingKind(v)).toBe('untyped')
  })
})

describe('heightClass', () => {
  it('uses building:levels first', () => {
    expect(heightClass('6', undefined, 'yes')).toBe('tall')
    expect(heightClass('5', '30', 'yes')).toBe('mid')
    expect(heightClass('3', undefined, 'house')).toBe('mid')
    expect(heightClass('2', '30', 'apartments')).toBe('low')
    expect(heightClass('0', undefined, 'yes')).toBe('low')
    expect(heightClass(' 7.5 ', undefined, 'yes')).toBe('tall')
  })

  it('then height in metres', () => {
    expect(heightClass(undefined, '18', 'yes')).toBe('tall')
    expect(heightClass('', '17.9', 'yes')).toBe('mid')
    expect(heightClass(undefined, '9 m', 'yes')).toBe('mid')
    expect(heightClass(undefined, '8.9m', 'apartments')).toBe('low')
  })

  it('treats invalid numbers as missing tags', () => {
    expect(heightClass('3;4', '20', 'yes')).toBe('tall')
    expect(heightClass('-1', '12 ft', 'house')).toBe('unknown')
    expect(heightClass('many', 'tall', 'yes')).toBe('unknown')
  })

  it('then the types that are usually mid-rise', () => {
    for (const v of [
      'apartments',
      'dormitory',
      'terrace',
      'commercial',
      'retail',
      'office',
      'hotel',
    ])
      expect(heightClass(undefined, undefined, v)).toBe('mid')
    for (const v of ['house', 'yes', 'school'])
      expect(heightClass(undefined, undefined, v)).toBe('unknown')
  })
})

const grid: MapGrid = mapGrid({
  bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
  map: { width: 64, height: 64 },
})

describe('TileCounts', () => {
  it('counts each kind in its counter', () => {
    const c = new TileCounts(grid)
    c.add(3, 'town', 'unknown')
    c.add(3, 'town', 'tall')
    c.add(3, 'town', 'mid')
    c.add(3, 'not-town', 'tall')
    c.add(3, 'industry', 'unknown')
    c.add(3, 'untyped', 'unknown')
    c.add(3, 'untyped', 'low')
    // An untyped building of three or more storeys counts as a town building.
    c.add(3, 'untyped', 'mid')
    expect([c.town[3], c.other[3], c.untyped[3], c.tall[3], c.mid[3]]).toEqual([4, 2, 2, 1, 2])
    expect(c.town[4]).toBe(0)
  })

  it('saturates at 65,535', () => {
    const c = new TileCounts(grid)
    for (let i = 0; i < 70_000; i++) c.add(0, 'town', 'tall')
    expect(c.town[0]).toBe(65_535)
    expect(c.tall[0]).toBe(65_535)
  })

  it('parses CSV lines into the tile holding each point', () => {
    const c = new TileCounts(grid)
    const csv = [
      '52.49\t5.01\thouse\t\t',
      '52.49\t5.01\tapartments\t\t',
      '52.49\t5.01\tyes\t8\t',
      '51.51\t5.99\tshed\t\t\r',
      '52.49\t5.01\tyes',
    ].join('\n')
    expect(c.addCsv(csv)).toBe(5)
    expect([c.town[0], c.mid[0], c.tall[0], c.untyped[0]]).toEqual([3, 1, 1, 1])
    expect(c.other[64 * 64 - 1]).toBe(1)
  })

  it('skips malformed lines and buildings outside the box', () => {
    const c = new TileCounts(grid)
    const csv = [
      '',
      'garbage',
      '52.49\t5.01',
      'abc\t5.01\thouse',
      '\t5.01\thouse',
      '52.49\t\thouse',
      '95\t5.01\thouse',
      '52.6\t5.5\thouse',
      '52\t6.01\thouse',
      '52\t4.99\thouse',
      '52\t5.5\thouse\tx\ty\textra',
      '',
    ].join('\n')
    expect(c.addCsv(csv)).toBe(1)
    expect(c.town.reduce((a, b) => a + b, 0)).toBe(1)
  })

  it('counts in a box across the antimeridian', () => {
    const fiji = mapGrid({
      bounds: { west: 178, east: 182, north: -15, south: -19 },
      map: { width: 64, height: 64 },
    })
    const c = new TileCounts(fiji)
    expect(c.addCsv('-17\t179.01\thouse\n-17\t-178.99\thouse\n-17\t-177.9\thouse')).toBe(2)
    const cols = [...c.town.keys()].filter((i) => c.town[i]).map((i) => i % 64)
    expect(cols).toEqual([16, 48])
  })

  it('counts only the buildings centred in the cell, when given one', () => {
    const grid = mapGrid({
      bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
      map: { width: 64, height: 64 },
    })
    const north = { south: 52, west: 5, north: 52.5, east: 6 }
    const south = { south: 51.5, west: 5, north: 52, east: 6 }
    // A building on the border comes in both cells' answers, and counts in the northern one,
    // as a cell holds its south edge.
    const csv = '52\t5.5\thouse\n52.1\t5.5\thouse\n51.9\t5.5\thouse'
    const c = new TileCounts(grid)
    expect(c.addCsv(csv, north)).toBe(2)
    expect(c.addCsv(csv, south)).toBe(1)
    expect(c.town.reduce((a, b) => a + b, 0)).toBe(3)
  })
})
