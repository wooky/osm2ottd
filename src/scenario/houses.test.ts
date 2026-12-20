import { describe, expect, it } from 'vitest'
import { CENTRE, FLATS, HOUSES } from '../towns/tiles'
import { DENSITY_ZONE, HOUSE_TYPES, houseCandidates, MAX_YEAR } from './houses'

const ids = (zone: number, year: number) => houseCandidates(zone, year).map((h) => h.id)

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

  it('has only temperate houses, the other tiles of large houses left out', () => {
    expect(HOUSE_TYPES).toHaveLength(31)
    expect(HOUSE_TYPES.map((h) => h.id)).not.toContain(21) // the stadium's second tile
    expect(HOUSE_TYPES.map((h) => h.id)).not.toContain(44) // sub-arctic flats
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
