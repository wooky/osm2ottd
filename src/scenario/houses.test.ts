import { describe, expect, it } from 'vitest'
import { CENTRE, FLATS, HOUSES } from '../towns/tiles'
import {
  DENSITY_ZONE,
  HOUSE_SETS,
  HOUSE_TYPES,
  houseCandidates,
  houseSetAt,
  MAX_YEAR,
  type HouseSet,
} from './houses'

const ids = (zone: number, year: number, set: HouseSet = 'temperate') =>
  houseCandidates(zone, year, set).map((h) => h.id)

const TILES = { '1x1': 1, '1x2': 2, '2x1': 2, '2x2': 4 } as const

/** Average people per tile of a zone's candidates, as the climate spec's table gives it. */
const perTile = (zone: number, year: number, set: HouseSet) => {
  const houses = houseCandidates(zone, year, set)
  const sum = houses.reduce((n, h) => n + h.population / TILES[h.size], 0)
  return Math.round(sum / houses.length)
}

describe('the house table', () => {
  it('matches rows of OpenTTD 15.3’s table/town_land.h', () => {
    const row = (id: number) => HOUSE_TYPES.find((h) => h.id === id)
    // MS(1963, MAX_YEAR, 187, …) Size1x1, {Temperate, TownCentre} // 00
    expect(row(0)).toMatchObject({ minYear: 1963, maxYear: MAX_YEAR, population: 187, size: '1x1' })
    expect(row(0)!.zones).toEqual([4])
    // MS(0, MAX_YEAR, 5, …) {IsChurch, Size1x1}, {Temperate, InnerSuburb, OuterSuburb, Outskirt, Edge} // 03
    expect(row(3)).toMatchObject({ population: 5, church: true, zones: [0, 1, 2, 3] })
    // MS(1959, MAX_YEAR, 140, …) Size1x2, {Temperate, TownCentre, TownOuterSuburb} // 07
    expect(row(7)).toMatchObject({ minYear: 1959, size: '1x2', zones: [2, 4] })
    // MS(0, MAX_YEAR, 65, …) {IsStadium, Size2x2}, {Temperate, InnerSuburb, …, Edge} // 20
    expect(row(20)).toMatchObject({ population: 65, size: '2x2', stadium: true })
    // MS(0, 1951, 15, …) Size1x1, {Temperate, TownOutskirt, TownEdge} // 24
    expect(row(24)).toMatchObject({ minYear: 0, maxYear: 1951, population: 15, zones: [0, 1] })
    // MS(1930, 1960, 95, …) // 14–16, three variants of shops and offices
    expect([14, 15, 16].map((id) => row(id)!.maxYear)).toEqual([1960, 1960, 1960])
  })

  it('has every climate’s houses, the other tiles of large houses left out', () => {
    expect(HOUSE_TYPES).toHaveLength(94)
    const count = (set: HouseSet) => HOUSE_TYPES.filter((h) => h.sets.includes(set)).length
    // 23 sub-tropical in OpenTTD's count, with house 88, the second tile of 87.
    expect(HOUSE_SETS.map(count)).toEqual([31, 22, 17, 22, 18])
    const ids = HOUSE_TYPES.map((h) => h.id)
    for (const other of [8, 21, 22, 23, 75, 77, 88, 100]) expect(ids).not.toContain(other)
    expect(ids).toContain(44) // sub-arctic flats
    // MS(1975, MAX_YEAR, 220, …) {Size1x1}, {SubarcticBelowSnow, Temperate, Subtropic, Centre} // 04
    expect(HOUSE_TYPES.find((h) => h.id === 4)!.sets).toEqual([
      'temperate',
      'arcticBelow',
      'tropic',
    ])
    // MS(1967, MAX_YEAR, 250, …) Size2x1, {SubarcticAboveSnow, …} // 76
    expect(HOUSE_TYPES.find((h) => h.id === 76)).toMatchObject({
      minYear: 1967,
      population: 250,
      size: '2x1',
      sets: ['arcticAbove'],
    })
    // Toyland's igloo, only at the town's edge.
    expect(HOUSE_TYPES.find((h) => h.id === 102)).toMatchObject({ zones: [0], sets: ['toyland'] })
  })

  it('has one church per set, and stadiums only in temperate and sub-arctic below the snow', () => {
    const churches = (set: HouseSet) =>
      HOUSE_TYPES.filter((h) => h.church && h.sets.includes(set)).map((h) => h.id)
    const stadiums = (set: HouseSet) =>
      HOUSE_TYPES.filter((h) => h.stadium && h.sets.includes(set)).map((h) => h.id)
    expect(HOUSE_SETS.map(churches)).toEqual([[3], [60], [61], [83], [91]])
    expect(HOUSE_SETS.map(stadiums)).toEqual([[20, 32], [32], [], [32], []])
  })

  it('takes sub-arctic houses from above the snow line only where the highest corner is above it', () => {
    expect(houseSetAt('temperate', 20, 5)).toBe('temperate')
    expect(houseSetAt('tropic', 20, 5)).toBe('tropic')
    expect(houseSetAt('toyland', 20, 5)).toBe('toyland')
    expect(houseSetAt('arctic', 5, 5)).toBe('arcticBelow')
    expect(houseSetAt('arctic', 6, 5)).toBe('arcticAbove')
  })

  it('stands each density for the zone in the spec', () => {
    expect([DENSITY_ZONE[HOUSES], DENSITY_ZONE[FLATS], DENSITY_ZONE[CENTRE]]).toEqual([1, 3, 4])
  })
})

describe('houseCandidates', () => {
  it('in 1920', () => {
    expect(ids(1, 1920)).toEqual([3, 6, 20, 24])
    expect(ids(3, 1920)).toEqual([3, 6, 20, 29, 31])
    expect(ids(4, 1920)).toEqual([29, 31])
  })

  it('in 1950, as the spec lists them', () => {
    // Town houses, old houses, houses (and a church and a stadium).
    expect(ids(1, 1950)).toEqual([3, 6, 20, 24, 26])
    // Town houses, houses, flats, shops and offices, theatre, cinema, statue, park.
    expect(ids(3, 1950)).toEqual([3, 6, 9, 12, 14, 15, 16, 20, 26, 27, 29, 31, 39])
    // Flats, shops and offices, theatre, cinema, statue, fountain.
    expect(ids(4, 1950)).toEqual([9, 10, 14, 15, 16, 27, 29, 31, 39])
  })

  it('in 1990', () => {
    expect(ids(1, 1990)).toEqual([2, 3, 6, 20, 26, 32, 40])
    expect(ids(3, 1990)).toEqual([1, 2, 3, 6, 9, 12, 13, 20, 26, 27, 28, 31, 32, 39, 40])
    expect(ids(4, 1990)).toEqual([0, 1, 4, 7, 9, 10, 13, 17, 18, 19, 27, 28, 30, 31, 39, 40])
  })
})

describe('people per tile, as in the climate spec', () => {
  const zones = [1, 3, 4] // houses, flats, centre
  it('in 1950', () => {
    const row = (set: HouseSet) => zones.map((z) => perTile(z, 1950, set))
    expect(row('temperate')).toEqual([16, 48, 62])
    expect(row('arcticBelow')).toEqual([16, 36, 39])
    expect(row('arcticAbove')).toEqual([16, 43, 65])
    expect(row('tropic')).toEqual([15, 25, 24])
    expect(row('toyland')).toEqual([17, 40, 48])
  })

  it('in 1990', () => {
    const row = (set: HouseSet) => zones.map((z) => perTile(z, 1990, set))
    expect(row('temperate')).toEqual([24, 49, 95])
    expect(row('arcticBelow')).toEqual([16, 88, 112])
    expect(row('tropic')).toEqual([15, 67, 89])
  })

  it('counts the house types as the spec does', () => {
    const counts = (year: number, set: HouseSet) =>
      zones.map((z) => houseCandidates(z, year, set).length)
    expect(counts(1950, 'temperate')).toEqual([5, 13, 9])
    expect(counts(1950, 'arcticBelow')).toEqual([6, 6, 5])
    expect(counts(1950, 'arcticAbove')).toEqual([6, 5, 3])
    expect(counts(1950, 'tropic')).toEqual([5, 8, 8])
    expect(counts(1950, 'toyland')).toEqual([10, 15, 11])
  })
})
