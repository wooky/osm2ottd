/**
 * Checks `src/scenario/industryTypes.ts` and `src/scenario/cargo.ts` against OpenTTD's own tables
 * (docs/industries/plan.md, Phase 1): parses `_origin_industry_specs`, the tile layouts and
 * `_origin_industry_tile_specs` in `table/build_industry.h`, and `_default_climate_cargo` in
 * `table/cargo_const.h`, and fails on any difference.
 *
 * Run with `npm run industries`. The checkout is `~/OpenTTD` (tag 15.0) unless `OPENTTD_SRC`
 * points at another `src/` directory.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Climate } from '../state/climate'
import { CLIMATE_CARGO } from '../scenario/cargo'
import {
  INDUSTRY_GFX_COUNT,
  INDUSTRY_TYPES,
  refusedSlopes,
  type CargoRef,
  type IndustryType,
  type LayoutTile,
} from '../scenario/industryTypes'

const SRC = process.env.OPENTTD_SRC ?? join(homedir(), 'OpenTTD', 'src')
const read = (file: string) => readFileSync(join(SRC, file), 'utf8')

const CLIMATES: Record<string, Climate> = {
  Temperate: 'temperate',
  Arctic: 'arctic',
  Tropic: 'tropic',
  Toyland: 'toyland',
}
const MIXED: Record<string, readonly string[]> = {
  MCT_LIVESTOCK_FRUIT: ['CT_LIVESTOCK', 'CT_FRUIT'],
  MCT_GRAIN_WHEAT_MAIZE: ['CT_GRAIN', 'CT_WHEAT', 'CT_MAIZE'],
  MCT_VALUABLES_GOLD_DIAMONDS: ['CT_VALUABLES', 'CT_GOLD', 'CT_DIAMONDS'],
}
const SLOPES: Record<string, number> = { SLOPE_STEEP: 0x10, SLOPE_E: 0x04, SLOPE_S: 0x02 }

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

/** Every `NAME(…)` call in `text`, with its arguments, matching parentheses. */
function calls(text: string, name: string): string[][] {
  const out: string[][] = []
  for (let at = text.indexOf(`${name}(`); at >= 0; at = text.indexOf(`${name}(`, at + 1)) {
    if (/\w/.test(text[at - 1] ?? '')) continue
    let depth = 0
    for (let j = at + name.length; j < text.length; j++) {
      if (text[j] === '(') depth++
      else if (text[j] === ')' && --depth === 0) {
        out.push(splitArgs(text.slice(at + name.length + 1, j)))
        break
      }
    }
  }
  return out
}

/** Cargo labels by constant name (`cargo_type.h`), e.g. `CT_COAL` → `COAL`. */
function labels(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of read('cargo_type.h').matchAll(/CargoLabel (CT_\w+)\{'(....)'\}/g)) {
    out[m[1]] = m[2]
  }
  return out
}

function openttdTypes(): IndustryType[] {
  const text = read('table/build_industry.h')
  const label = labels()
  const cargo = (c: string): CargoRef => (MIXED[c] ? MIXED[c].map((l) => label[l]) : label[c])
  const layouts = new Map<string, LayoutTile[]>()
  for (const m of text.matchAll(/static const IndustryTileLayout (\w+) \{([\s\S]*?)\};/g)) {
    layouts.set(
      m[1],
      calls(m[2], 'MK').map(([x, y, gfx]) => [Number(x), Number(y), Number(gfx)] as const),
    )
  }
  const lists = new Map<string, string[]>()
  for (const m of text.matchAll(
    /static const std::vector<IndustryTileLayout> (\w+) \{([\s\S]*?)\};/g,
  )) {
    lists.set(m[1], m[2].match(/\w+/g) ?? [])
  }
  const specs = text.slice(text.indexOf('_origin_industry_specs[NEW_INDUSTRYOFFSET]'))
  return calls(specs.slice(0, specs.indexOf('\n};')), 'MI').map((a, id) => ({
    id,
    name: a[31].replace('STR_INDUSTRY_NAME_', '').toLowerCase(),
    climates: [...a[29].matchAll(/LandscapeType::(\w+)/g)].map((m) => CLIMATES[m[1]]),
    check: a[16].replace('CHECK_', '').toLowerCase() as IndustryType['check'],
    behaviours: [...a[30].matchAll(/IndustryBehaviour::(\w+)/g)].map((m) => m[1]),
    produced: [
      [a[17], a[18]],
      [a[19], a[20]],
    ]
      .filter(([c]) => c !== 'CT_INVALID')
      .map(([c, rate]) => ({ cargo: cargo(c), rate: Number(rate) })),
    accepted: [a[22], a[24], a[26]].filter((c) => c !== 'CT_INVALID').map(cargo),
    layouts: lists.get(a[0])!.map((name) => layouts.get(name)!),
  }))
}

it('matches OpenTTD’s table/build_industry.h', () => {
  const theirs = openttdTypes()
  expect(theirs).toHaveLength(37)
  expect(INDUSTRY_TYPES).toEqual(theirs)

  const specs = read('table/build_industry.h')
  const tiles = specs.slice(specs.indexOf('_origin_industry_tile_specs[NEW_INDUSTRYTILEOFFSET]'))
  const slopes = calls(tiles.slice(0, tiles.indexOf('\n};')), 'MT').map((a) => SLOPES[a[6]])
  expect(slopes).toHaveLength(INDUSTRY_GFX_COUNT)
  expect(slopes.map((_, gfx) => refusedSlopes(gfx))).toEqual(slopes)
  console.log(`${theirs.length} industry types and ${slopes.length} tile graphics match`)
})

it('matches OpenTTD’s table/cargo_const.h', () => {
  const text = read('table/cargo_const.h')
  const label = labels()
  // The default cargo specs (`_default_cargo`), in order: a slot given as a number is an index into them.
  const specs = text.slice(text.indexOf('_default_cargo[] = {'))
  const original = calls(specs.slice(0, specs.indexOf('\n};')), 'MK')
    .map((a) => a[1])
    .filter((l) => l.startsWith('CT_'))
  const table = text.slice(text.indexOf('_default_climate_cargo['))
  const rows = [...table.slice(0, table.indexOf('\n};')).matchAll(/\{([^{}]*)\}/g)].map((m) =>
    m[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (/^\d+$/.test(s) ? original[Number(s)] : s))
      .map((s) => (s === 'CT_INVALID' ? null : label[s])),
  )
  expect(rows).toEqual([
    CLIMATE_CARGO.temperate,
    CLIMATE_CARGO.arctic,
    CLIMATE_CARGO.tropic,
    CLIMATE_CARGO.toyland,
  ])
})
