/**
 * OpenTTD's temperate base-set houses and which of them a town tile gets
 * (docs/scenario/spec.md, "Houses").
 *
 * The table is OpenTTD 15.3's `_original_house_specs` (`table/town_land.h`), the houses available
 * in the temperate climate: id, years, population, size, zones (`HouseZone::TownEdge` 0 to
 * `TownCentre` 4) and the church and stadium flags. A multi-tile house's other tiles are the ids
 * after its own, as `MakeTownHouse` numbers them. Every base-set house has the same probability.
 */
import { CENTRE, FLATS, HOUSES, type TileDensity } from '../towns/tiles'
import type { HouseSize } from './tiles'

/** `CalendarTime::MAX_YEAR`. */
export const MAX_YEAR = 5_000_000

export interface HouseType {
  id: number
  /** From the building name string, `STR_TOWN_BUILDING_NAME_…`, for reading the table. */
  name: string
  minYear: number
  maxYear: number
  population: number
  size: HouseSize
  /** OpenTTD's town zones it may be built in: 0 edge, 1 outskirts, 2 outer and 3 inner suburb, 4 centre. */
  zones: readonly number[]
  church?: true
  stadium?: true
}

export const HOUSE_TYPES: readonly HouseType[] = [
  {
    id: 0,
    name: 'tall_office_block_1',
    minYear: 1963,
    maxYear: MAX_YEAR,
    population: 187,
    size: '1x1',
    zones: [4],
  },
  {
    id: 1,
    name: 'office_block_1',
    minYear: 1957,
    maxYear: MAX_YEAR,
    population: 85,
    size: '1x1',
    zones: [3, 4],
  },
  {
    id: 2,
    name: 'small_block_of_flats_1',
    minYear: 1968,
    maxYear: MAX_YEAR,
    population: 40,
    size: '1x1',
    zones: [1, 2, 3],
  },
  {
    id: 3,
    name: 'church_1',
    minYear: 0,
    maxYear: MAX_YEAR,
    population: 5,
    size: '1x1',
    zones: [0, 1, 2, 3],
    church: true,
  },
  {
    id: 4,
    name: 'large_office_block_1',
    minYear: 1975,
    maxYear: MAX_YEAR,
    population: 220,
    size: '1x1',
    zones: [4],
  },
  {
    id: 6,
    name: 'town_houses_1',
    minYear: 0,
    maxYear: MAX_YEAR,
    population: 30,
    size: '1x1',
    zones: [0, 1, 2, 3],
  },
  {
    id: 7,
    name: 'hotel_1',
    minYear: 1959,
    maxYear: MAX_YEAR,
    population: 140,
    size: '1x2',
    zones: [2, 4],
  },
  {
    id: 9,
    name: 'statue_1',
    minYear: 1945,
    maxYear: MAX_YEAR,
    population: 0,
    size: '1x1',
    zones: [3, 4],
  },
  {
    id: 10,
    name: 'fountain_1',
    minYear: 1945,
    maxYear: MAX_YEAR,
    population: 0,
    size: '1x1',
    zones: [4],
  },
  { id: 11, name: 'park_1', minYear: 0, maxYear: MAX_YEAR, population: 0, size: '1x1', zones: [2] },
  {
    id: 12,
    name: 'park_1',
    minYear: 1935,
    maxYear: MAX_YEAR,
    population: 0,
    size: '1x1',
    zones: [3],
  },
  {
    id: 13,
    name: 'office_block_2',
    minYear: 1951,
    maxYear: MAX_YEAR,
    population: 150,
    size: '1x1',
    zones: [3, 4],
  },
  {
    id: 14,
    name: 'shops_and_offices_1',
    minYear: 1930,
    maxYear: 1960,
    population: 95,
    size: '1x1',
    zones: [2, 3, 4],
  },
  {
    id: 15,
    name: 'shops_and_offices_1',
    minYear: 1930,
    maxYear: 1960,
    population: 95,
    size: '1x1',
    zones: [2, 3, 4],
  },
  {
    id: 16,
    name: 'shops_and_offices_1',
    minYear: 1930,
    maxYear: 1960,
    population: 95,
    size: '1x1',
    zones: [2, 3, 4],
  },
  {
    id: 17,
    name: 'modern_office_building_1',
    minYear: 1977,
    maxYear: MAX_YEAR,
    population: 130,
    size: '1x1',
    zones: [4],
  },
  {
    id: 18,
    name: 'warehouse_1',
    minYear: 1983,
    maxYear: MAX_YEAR,
    population: 6,
    size: '1x1',
    zones: [4],
  },
  {
    id: 19,
    name: 'office_block_3',
    minYear: 1985,
    maxYear: MAX_YEAR,
    population: 110,
    size: '1x1',
    zones: [4],
  },
  {
    id: 20,
    name: 'stadium_1',
    minYear: 0,
    maxYear: MAX_YEAR,
    population: 65,
    size: '2x2',
    zones: [0, 1, 2, 3],
    stadium: true,
  },
  {
    id: 24,
    name: 'old_houses_1',
    minYear: 0,
    maxYear: 1951,
    population: 15,
    size: '1x1',
    zones: [0, 1],
  },
  {
    id: 25,
    name: 'cottages_1',
    minYear: 0,
    maxYear: 1952,
    population: 12,
    size: '1x1',
    zones: [0],
  },
  {
    id: 26,
    name: 'houses_1',
    minYear: 1931,
    maxYear: MAX_YEAR,
    population: 13,
    size: '1x1',
    zones: [0, 1, 2, 3],
  },
  {
    id: 27,
    name: 'flats_1',
    minYear: 1935,
    maxYear: MAX_YEAR,
    population: 100,
    size: '1x1',
    zones: [2, 3, 4],
  },
  {
    id: 28,
    name: 'tall_office_block_2',
    minYear: 1963,
    maxYear: MAX_YEAR,
    population: 170,
    size: '1x1',
    zones: [2, 3, 4],
  },
  {
    id: 29,
    name: 'shops_and_offices_2',
    minYear: 0,
    maxYear: 1955,
    population: 100,
    size: '1x1',
    zones: [2, 3, 4],
  },
  {
    id: 30,
    name: 'shops_and_offices_3',
    minYear: 1973,
    maxYear: MAX_YEAR,
    population: 180,
    size: '1x1',
    zones: [2, 4],
  },
  {
    id: 31,
    name: 'theater_1',
    minYear: 0,
    maxYear: MAX_YEAR,
    population: 35,
    size: '1x1',
    zones: [3, 4],
  },
  {
    id: 32,
    name: 'stadium_2',
    minYear: 1958,
    maxYear: MAX_YEAR,
    population: 65,
    size: '2x2',
    zones: [0, 1, 2, 3],
    stadium: true,
  },
  {
    id: 36,
    name: 'offices_1',
    minYear: 2000,
    maxYear: MAX_YEAR,
    population: 140,
    size: '1x1',
    zones: [3, 4],
  },
  {
    id: 39,
    name: 'cinema_1',
    minYear: 1945,
    maxYear: MAX_YEAR,
    population: 35,
    size: '1x1',
    zones: [2, 3, 4],
  },
  {
    id: 40,
    name: 'shopping_mall_1',
    minYear: 1983,
    maxYear: MAX_YEAR,
    population: 180,
    size: '2x2',
    zones: [1, 2, 3, 4],
  },
]

/** The OpenTTD zone each town tile density stands for. */
export const DENSITY_ZONE: Readonly<Record<Exclude<TileDensity, 0>, number>> = {
  [HOUSES]: 1,
  [FLATS]: 3,
  [CENTRE]: 4,
}

/** The houses OpenTTD could build in `zone` in `year` (`TryBuildTownHouse`), in table order. */
export function houseCandidates(zone: number, year: number): HouseType[] {
  return HOUSE_TYPES.filter((h) => h.zones.includes(zone) && h.minYear <= year && year <= h.maxYear)
}
