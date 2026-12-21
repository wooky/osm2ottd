import { describe, expect, it } from 'vitest'
import { CLIMATES, type Climate } from '../state/climate'
import {
  dateAtStartOfYear,
  heightLimit,
  initialGrowCounter,
  initialGrowthRate,
  scenarioChunks,
  type TownInput,
  townGoals,
} from './chunks'
import { ScenarioMap } from './map'
import { chunk, readSavegame } from './savegame/reader'
import { concatParts, writeSavegame } from './savegame/writer'
import { Owner, RoadBits, setHouseTile, setRoad, setVoidEdges } from './tiles'

function daysBetween(a: number, b: number): number {
  const d = (y: number) => {
    const date = new Date(0)
    date.setUTCFullYear(y, 0, 1)
    return date.getTime()
  }
  return Math.round((d(b) - d(a)) / 86400000)
}

describe('dateAtStartOfYear', () => {
  it('counts days from 1 January of year 0, which is a leap year', () => {
    expect(dateAtStartOfYear(0)).toBe(0)
    expect(dateAtStartOfYear(1)).toBe(366)
    // OpenTTD's DAYS_TILL_ORIGINAL_BASE_YEAR, 1 January 1920.
    expect(dateAtStartOfYear(1920)).toBe(701265)
  })

  it('agrees with the Gregorian calendar between any two years', () => {
    for (const [a, b] of [
      [1920, 1950],
      [1950, 2000],
      [1600, 2100],
      [1, 5000],
    ]) {
      expect(dateAtStartOfYear(b) - dateAtStartOfYear(a), `${a}–${b}`).toBe(daysBetween(a, b))
    }
  })
})

describe('town values', () => {
  it('starts growth as a newly founded town, by size and city', () => {
    expect(initialGrowthRate(100, false)).toBe(3779) // 160 / 3 = 53 → 54 × 70 − 1
    expect(initialGrowthRate(100, true)).toBe(1889)
    expect(initialGrowthRate(0, false)).toBe(11269)
    expect(initialGrowCounter(0, 3779)).toBe(0)
    expect(initialGrowCounter(69, 3779)).toBe(15)
    expect(initialGrowCounter(70, 3779)).toBe(0)
  })

  it('leaves room above the highest point, as OpenTTD generates maps', () => {
    expect(heightLimit(0)).toBe(30)
    expect(heightLimit(40)).toBe(55)
    expect(heightLimit(250)).toBe(255)
  })
})

describe('scenarioChunks', () => {
  const map = new ScenarioMap(64, 128)
  for (let i = 0; i < map.size; i++) map.height[i] = 1
  setVoidEdges(map)
  setRoad(map, map.index(10, 10), { bits: RoadBits.all, owner: Owner.town, town: 0 })
  setHouseTile(map, map.index(11, 10), { id: 26, town: 0, randomBits: 0x12 })
  const towns: TownInput[] = [
    {
      name: 'Testville',
      xy: map.index(10, 10),
      city: false,
      houses: 1,
      hasChurch: false,
      hasStadium: false,
    },
    {
      name: 'Groß Stadt',
      xy: map.index(40, 90),
      city: true,
      houses: 0,
      hasChurch: true,
      hasStadium: true,
    },
  ]
  const write = () =>
    concatParts(
      writeSavegame(
        scenarioChunks(map, { startYear: 1950, climate: 'temperate', towns, seed: 42 }),
      ),
    )
  const save = readSavegame(write())

  it('writes the chunks in OpenTTD order', () => {
    expect(save.chunks.map((c) => c.tag)).toEqual([
      'MAPS',
      'MAPT',
      'MAPH',
      'MAPO',
      'MAP2',
      'M3LO',
      'M3HI',
      'MAP5',
      'MAPE',
      'MAP7',
      'MAP8',
      'DATE',
      'VIEW',
      'PATS',
      'CITY',
      'GSDT',
      'NGRF',
    ])
  })

  it('writes the map size and every array, 16-bit ones big-endian', () => {
    expect(chunk(save, 'MAPS', 'table').records).toEqual([{ dim_x: 64, dim_y: 128 }])
    expect(chunk(save, 'MAPT', 'riff').data).toEqual(map.type)
    expect(chunk(save, 'MAPH', 'riff').data).toEqual(map.height)
    expect(chunk(save, 'MAP5', 'riff').data).toEqual(map.m5)
    const m2 = chunk(save, 'MAP2', 'riff').data
    expect(m2).toHaveLength(map.size * 2)
    const road = map.index(10, 10) * 2
    expect([m2[road], m2[road + 1]]).toEqual([0, 0])
    const m8 = chunk(save, 'MAP8', 'riff').data
    expect([m8[road], m8[road + 1]]).toEqual([0x0f, 0xc0]) // no tram: 63 << 6
    const house = map.index(11, 10) * 2
    expect([m8[house], m8[house + 1]]).toEqual([0, 26])
  })

  it('starts on 1 January of the start year, in both calendars', () => {
    const [date] = chunk(save, 'DATE', 'table').records
    expect(date.date).toBe(dateAtStartOfYear(1950))
    expect(date.economy_date).toBe(date.date)
    expect(date.cur_tileloop_tile).toBe(1)
    expect(date.competitors_interval_fired).toBe(1)
    expect(date.next_disaster_start).toBeGreaterThanOrEqual(730)
  })

  it('sets only the settings the map depends on', () => {
    expect(chunk(save, 'PATS', 'table').records).toEqual([
      {
        'game_creation.landscape': 0,
        'game_creation.snow_line_height': 10,
        'game_creation.starting_year': 1950,
        'construction.map_height_limit': 30,
        'construction.freeform_edges': 1,
        'economy.timekeeping_units': 0,
      },
    ])
  })

  it('writes the climate as OpenTTD numbers it', () => {
    const landscape = (climate: Climate) =>
      chunk(
        readSavegame(
          concatParts(
            writeSavegame(scenarioChunks(map, { startYear: 1950, climate, towns, seed: 42 })),
          ),
        ),
        'PATS',
        'table',
      ).records[0]['game_creation.landscape']
    expect(CLIMATES.map(landscape)).toEqual([0, 1, 2, 3])
  })

  it('writes the snow line it is given, and the default otherwise', () => {
    const pats = (options: { climate: Climate; snowLine?: number }) =>
      chunk(
        readSavegame(
          concatParts(
            writeSavegame(scenarioChunks(map, { startYear: 1950, towns, seed: 42, ...options })),
          ),
        ),
        'PATS',
        'table',
      ).records[0]['game_creation.snow_line_height']
    expect(pats({ climate: 'arctic', snowLine: 7 })).toBe(7)
    expect(pats({ climate: 'temperate' })).toBe(10)
  })

  it('sets the growth goals DoCreateTown sets for each climate', () => {
    expect(townGoals('temperate')).toEqual([0, 0, 0, 0, 0, 0])
    expect(townGoals('toyland')).toEqual([0, 0, 0, 0, 0, 0])
    expect(townGoals('arctic')).toEqual([0, 0, 0, 0, 0, 0xfffffffe])
    expect(townGoals('tropic')).toEqual([0, 0, 0, 0, 0xffffffff, 0xffffffff])
  })

  it('writes town records as founding sets them', () => {
    const records = chunk(save, 'CITY', 'table').records
    expect(records).toHaveLength(2)
    const [a, b] = records
    expect(a.name).toBe('Testville')
    expect(a.xy).toBe(map.index(10, 10))
    expect(a.townnamegrfid).toBe(0)
    expect(a.townnametype).toBe(0x20c0)
    expect(a.ratings).toEqual(new Array(15).fill(500))
    expect(a.unwanted).toEqual(new Array(15).fill(0))
    expect(a.goal).toEqual(new Array(6).fill(0))
    expect(a.exclusivity).toBe(0xff)
    expect(a.time_until_rebuild).toBe(10)
    expect(a.larger_town).toBe(0)
    expect(a.layout).toBe(0)
    expect(a.flags).toBe(0)
    expect(a.supplied).toEqual([])
    expect(a.received).toHaveLength(6)
    expect(b.name).toBe('Groß Stadt')
    expect(b.larger_town).toBe(1)
    expect(b.flags).toBe(0b110)
  })

  it('writes empty GameScript and NewGRF lists', () => {
    expect(chunk(save, 'GSDT', 'table').records).toEqual([])
    expect(chunk(save, 'NGRF', 'table').records).toEqual([])
    expect(chunk(save, 'NGRF', 'table').header.map((f) => f.name)).toContain('ident.md5sum')
  })

  it('gives the same file every time', () => {
    expect(write()).toEqual(write())
  })
})
