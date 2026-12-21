/**
 * Checks `src/scenario/houses.ts` against OpenTTD's own house table (docs/climate/plan.md,
 * Phase 2): parses `_original_house_specs` in `table/town_land.h` from an OpenTTD checkout and
 * fails on any difference in a field the scenario uses.
 *
 * Run with `npm run houses`. The checkout is `~/OpenTTD` (tag 15.0) unless `OPENTTD_SRC` points
 * at another `src/` directory.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { HOUSE_TYPES, MAX_YEAR, type HouseSet, type HouseType } from '../scenario/houses'

const SRC = process.env.OPENTTD_SRC ?? join(homedir(), 'OpenTTD', 'src')

const ZONES = ['TownEdge', 'TownOutskirt', 'TownOuterSuburb', 'TownInnerSuburb', 'TownCentre']
const SETS: Record<string, HouseSet> = {
  ClimateTemperate: 'temperate',
  ClimateSubarcticBelowSnow: 'arcticBelow',
  ClimateSubarcticAboveSnow: 'arcticAbove',
  ClimateSubtropic: 'tropic',
  ClimateToyland: 'toyland',
}
const SET_ORDER = Object.values(SETS)

/** Split a macro's arguments at top-level commas. */
function splitArgs(args: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < args.length; i++) {
    const c = args[i]
    if (c === '(' || c === '{') depth++
    else if (c === ')' || c === '}') depth--
    else if (c === ',' && depth === 0) {
      out.push(args.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(args.slice(start).trim())
  return out
}

const year = (s: string) =>
  s.includes('MAX_YEAR') ? MAX_YEAR : s.includes('MIN_YEAR') ? 0 : Number(s)

/** Every house in OpenTTD's table that a town can build: it has a size and a climate. */
function openttdHouses(): HouseType[] {
  const text = readFileSync(join(SRC, 'table', 'town_land.h'), 'utf8')
  const body = text.slice(text.indexOf('_original_house_specs[] = {'))
  const houses: HouseType[] = []
  for (const m of body.matchAll(/MS\(([\s\S]*?)\)\s*,\s*\/\/\s*([0-9A-Fa-f]+)/g)) {
    const a = splitArgs(m[1])
    const flags = a[10]
    const zones = a[11]
    const size = flags.match(/Size(1x1|2x1|1x2|2x2)/)?.[1] as HouseType['size'] | undefined
    const climates = [...zones.matchAll(/HouseZone::(Climate\w+)/g)].map((z) => SETS[z[1]])
    if (!size || climates.length === 0) continue
    const house: HouseType = {
      id: parseInt(m[2], 16),
      name: a[4].replace('STR_TOWN_BUILDING_NAME_', '').toLowerCase(),
      minYear: year(a[0]),
      maxYear: year(a[1]),
      population: Number(a[2]),
      size,
      zones: [...zones.matchAll(/HouseZone::(Town\w+)/g)].map((z) => ZONES.indexOf(z[1])).sort(),
      sets: climates.sort((x, y) => SET_ORDER.indexOf(x) - SET_ORDER.indexOf(y)),
    }
    if (flags.includes('IsChurch')) house.church = true
    if (flags.includes('IsStadium')) house.stadium = true
    houses.push(house)
  }
  return houses
}

it('matches OpenTTD’s table/town_land.h', () => {
  const theirs = openttdHouses()
  expect(theirs.length).toBeGreaterThan(90)
  expect(HOUSE_TYPES).toEqual(theirs)
  console.log(`${theirs.length} houses match ${join(SRC, 'table', 'town_land.h')}`)
})
