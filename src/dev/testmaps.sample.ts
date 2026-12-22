/**
 * Writes the hand-made scenario test maps (docs/scenario/plan.md, Phase 2) to
 * `.samples/scenarios/`, for loading in OpenTTD (Phase 3):
 *
 *   1-flat.scn      64 × 64 grass at height 1, no towns (Play Scenario should refuse it)
 *   2-town.scn      one town on a crossroads, with houses of each size and a church
 *   3-features.scn  sea and shore around an island, a lake, a river with a step, a road
 *                   bridge over the river, a road tunnel through a ridge, roads on slopes,
 *                   a forest and a small town
 *   4-industries.scn one of each temperate industry beside a town, some levelled on a slope,
 *                   and an oil rig on the sea
 *
 * Run with `npm run testmaps`. Each map's layout is described below, with the tiles to look at.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { scenarioChunks, type TownInput } from '../scenario/chunks'
import { buildIndustry, levelPlatform, type Industry } from '../scenario/industries'
import { climateIndustries } from '../scenario/industryTypes'
import { ScenarioMap, Slope } from '../scenario/map'
import { readSavegame } from '../scenario/savegame/reader'
import { concatParts, writeSavegame } from '../scenario/savegame/writer'
import { seaAndShore } from '../scenario/terrain'
import {
  Axis,
  DiagDir,
  Owner,
  placeHouse,
  RoadBits,
  Roadside,
  setBridgeAbove,
  setRiver,
  setRoad,
  setRoadBridgeHead,
  setRoadTunnel,
  setTrees,
  setVoidEdges,
  type HouseSize,
} from '../scenario/tiles'

const OUT = join(process.cwd(), '.samples', 'scenarios')
const START_YEAR = 1950
const SEED = 1

/** A deterministic hash of a tile, for tree and river variety. */
function hash(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

function save(
  name: string,
  map: ScenarioMap,
  towns: TownInput[],
  industries: Industry[] = [],
): void {
  expect(map.heightsValid(), `${name}: heights`).toBe(true)
  const file = concatParts(
    writeSavegame(
      scenarioChunks(map, {
        startYear: START_YEAR,
        climate: 'temperate',
        towns,
        industries,
        seed: SEED,
      }),
    ),
  )
  readSavegame(file) // reads back without errors
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, name), file)
}

/** A straight road from (x0, y0) to (x1, y1) along one axis, with dead ends at both ends. */
function straightRoad(
  map: ScenarioMap,
  from: [number, number],
  to: [number, number],
  road: { owner: Owner; town: number; roadside: Roadside },
  open: { start?: boolean; end?: boolean } = {},
): void {
  const [x0, y0] = from
  const [x1, y1] = to
  const alongX = y0 === y1
  const n = alongX ? x1 - x0 : y1 - y0
  // Towards higher x is SW, lower x NE; higher y SE, lower y NW.
  const [back, fwd] = alongX ? [RoadBits.NE, RoadBits.SW] : [RoadBits.NW, RoadBits.SE]
  for (let k = 0; k <= n; k++) {
    let bits = 0
    if (k > 0 || open.start) bits |= back
    if (k < n || open.end) bits |= fwd
    const i = alongX ? map.index(x0 + k, y0) : map.index(x0, y0 + k)
    setRoad(map, i, { ...road, bits: bits | (map.tileClass(i) === 2 ? map.m5[i] & 15 : 0) })
  }
}

function house(map: ScenarioMap, x: number, y: number, id: number, size: HouseSize = '1x1'): void {
  placeHouse(map, x, y, { id, size, town: 0, randomBits: hash(map.index(x, y)) & 0xff })
}

it('1-flat: grass at height 1, no towns', () => {
  const map = new ScenarioMap(64, 64)
  map.height.fill(1)
  setVoidEdges(map)
  save('1-flat.scn', map, [])
})

it('2-town: a crossroads town with houses of every size', () => {
  const map = new ScenarioMap(64, 64)
  map.height.fill(1)
  setVoidEdges(map)
  const road = { owner: Owner.town, town: 0, roadside: Roadside.paved }
  straightRoad(map, [22, 32], [42, 32], road)
  straightRoad(map, [32, 22], [32, 42], road)
  // Houses beside the roads (ids from table/town_land.h).
  house(map, 31, 31, 3) // church
  house(map, 30, 31, 6) // town houses
  house(map, 29, 31, 6)
  house(map, 28, 31, 6)
  house(map, 30, 33, 26) // houses
  house(map, 29, 33, 26)
  house(map, 33, 30, 27) // flats
  house(map, 33, 29, 27)
  house(map, 31, 28, 24) // old houses
  house(map, 31, 27, 24)
  house(map, 33, 34, 14) // shops and offices
  house(map, 33, 35, 15)
  house(map, 33, 36, 16)
  house(map, 31, 35, 31) // theatre
  house(map, 31, 36, 39) // cinema
  house(map, 31, 33, 9) // statue
  house(map, 34, 28, 20, '2x2') // stadium: (34..35, 28..29)
  house(map, 28, 33, 7, '1x2') // hotel: (28, 33..34)
  save('2-town.scn', map, [
    {
      name: 'Crossroads',
      xy: map.index(32, 32),
      city: false,
      houses: 18,
      hasChurch: true,
      hasStadium: true,
    },
  ])
})

/**
 * 3-features, by area (x, y are OpenTTD tile coordinates; the land is at height 3):
 *   - sea: corners 3–14 at 0, with an island tile at (8, 8) at height 1, shore all round;
 *   - lake: tiles (20–24, 5–9), flat river water at height 2;
 *   - river: tiles (20–44, 30), flowing towards +x at height 2, stepping down to 1 on the
 *     inclined tile (30, 30);
 *   - bridge: a road along x = 38 from the town (y 16–28) over the river on a girder bridge
 *     (heads at y 29 and 31) and on to y 40;
 *   - ridge: height 6 at x 20–24, y 40–56; a road along y = 48 goes through it in a tunnel
 *     (ends at x 17 and 26), a road along y = 44 climbs over it, and one along y = 38
 *     (x 20–24) runs across its sloping north end on foundations;
 *   - forest: tiles (41–55, 41–55);
 *   - town: Testville around (38, 20).
 */
it('3-features: water, a bridge, a tunnel, slopes, trees and a town', () => {
  const map = new ScenarioMap(64, 64)
  const BASE = 3
  const lowPins: [number, number, number][] = []
  for (let y = 3; y <= 14; y++) {
    for (let x = 3; x <= 14; x++) {
      lowPins.push([x, y, x >= 8 && x <= 9 && y >= 8 && y <= 9 ? 1 : 0])
    }
  }
  for (let y = 5; y <= 10; y++) for (let x = 20; x <= 25; x++) lowPins.push([x, y, 2])
  for (let x = 20; x <= 45; x++) {
    for (const y of [30, 31]) lowPins.push([x, y, x <= 30 ? 2 : 1])
  }
  const cheb = (ax: number, ay: number, bx: number, by: number) =>
    Math.max(Math.abs(ax - bx), Math.abs(ay - by))
  const ridge = (x: number, y: number) => 6 - Math.max(0, 20 - x, x - 24, 40 - y, y - 56)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      let h = BASE
      for (const [px, py, v] of lowPins) h = Math.min(h, v + cheb(x, y, px, py))
      map.height[map.index(x, y)] = Math.max(h, ridge(x, y))
    }
  }
  setVoidEdges(map)
  seaAndShore(map)

  // Lake and river.
  for (let y = 5; y <= 9; y++) {
    for (let x = 20; x <= 24; x++) {
      expect(map.slope(x, y)).toEqual({ slope: Slope.flat, z: 2 })
      setRiver(map, map.index(x, y), hash(map.index(x, y)))
    }
  }
  for (let x = 20; x <= 44; x++) {
    const { slope } = map.slope(x, 30)
    expect([Slope.flat, Slope.NE]).toContain(slope)
    setRiver(map, map.index(x, 30), hash(map.index(x, 30)))
  }
  expect(map.slope(30, 30)).toEqual({ slope: Slope.NE, z: 1 })

  // The town's road and the bridge.
  const townRoad = { owner: Owner.town, town: 0, roadside: Roadside.paved }
  const openRoad = { owner: Owner.none, town: 0, roadside: Roadside.grass }
  straightRoad(map, [38, 16], [38, 24], townRoad, { end: true })
  straightRoad(map, [38, 25], [38, 28], openRoad, { start: true, end: true })
  expect(map.slope(38, 29)).toEqual({ slope: Slope.NW, z: 1 })
  expect(map.slope(38, 31)).toEqual({ slope: Slope.SE, z: 1 })
  const GIRDER = 9
  setRoadBridgeHead(map, map.index(38, 29), {
    owner: Owner.none,
    bridgeType: GIRDER,
    dir: DiagDir.SE,
  })
  setRoadBridgeHead(map, map.index(38, 31), {
    owner: Owner.none,
    bridgeType: GIRDER,
    dir: DiagDir.NW,
  })
  setBridgeAbove(map, map.index(38, 30), Axis.Y)
  straightRoad(map, [38, 32], [38, 40], openRoad, { start: true })

  // The tunnel through the ridge.
  expect(map.slope(17, 48)).toEqual({ slope: Slope.SW, z: 3 })
  expect(map.slope(26, 48)).toEqual({ slope: Slope.NE, z: 3 })
  for (let x = 18; x <= 25; x++) expect(map.slope(x, 48).z).toBeGreaterThan(3)
  straightRoad(map, [10, 48], [16, 48], openRoad, { end: true })
  setRoadTunnel(map, map.index(17, 48), { owner: Owner.none, dir: DiagDir.SW })
  setRoadTunnel(map, map.index(26, 48), { owner: Owner.none, dir: DiagDir.NE })
  straightRoad(map, [27, 48], [35, 48], openRoad, { start: true })

  // Roads on slopes: over the ridge, and across its north end.
  straightRoad(map, [12, 44], [32, 44], openRoad)
  for (let x = 20; x <= 24; x++) expect(map.slope(x, 38).slope).toBe(Slope.SE)
  straightRoad(map, [20, 38], [24, 38], openRoad)

  // Forest.
  for (let y = 41; y <= 55; y++) {
    for (let x = 41; x <= 55; x++) {
      const h = hash(map.index(x, y))
      setTrees(map, map.index(x, y), { type: h % 12, count: 2 + ((h >>> 8) % 3) })
    }
  }

  // Town houses beside its road.
  house(map, 37, 18, 6)
  house(map, 39, 18, 26)
  house(map, 37, 19, 24)
  house(map, 39, 19, 6)
  house(map, 37, 21, 26)
  house(map, 39, 21, 27)
  house(map, 37, 22, 3)
  house(map, 39, 22, 14)

  save('3-features.scn', map, [
    {
      name: 'Testville',
      xy: map.index(38, 20),
      city: false,
      houses: 8,
      hasChurch: true,
      hasStadium: false,
    },
  ])
})

/**
 * 4-industries, 128 × 128 (x, y are OpenTTD tile coordinates; the land is at height 3):
 *   - town: Industria at (64, 64) with a crossroads (x 54–74, y 54–74) and the bank at (60–61, 66);
 *   - industries: the other temperate types on a grid, 14 tiles apart, from (12, 12) along x
 *     then y, each named in the console; the row at y = 40 stands on a hill (up to height 7,
 *     round (45, 44)), levelled under each industry;
 *   - sea: x and y ≥ 99 (corners at 0), with the oil rig at (110, 110).
 */
it('4-industries: every temperate industry, levelled where needed', () => {
  const map = new ScenarioMap(128, 128)
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      // Sea beyond x and y = 99, rising 1 per tile to the land; a hill round (45, 44).
      const seaCap = Math.max(0, 99 - Math.min(x, y))
      const hill = Math.max(0, 4 - Math.floor(Math.max(Math.abs(x - 45), Math.abs(y - 44)) / 4))
      map.height[map.index(x, y)] = Math.min(seaCap, 3 + hill)
    }
  }
  setVoidEdges(map)
  seaAndShore(map)

  const road = { owner: Owner.town, town: 0, roadside: Roadside.paved }
  straightRoad(map, [54, 64], [74, 64], road)
  straightRoad(map, [64, 54], [64, 74], road)

  const industries: Industry[] = []
  const add = (name: string, x: number, y: number) => {
    const type = climateIndustries('temperate').find((t) => t.name === name)!
    const origin = map.index(x, y)
    if (name !== 'bank' && name !== 'oil_rig') {
      const before = map.height.slice()
      expect(levelPlatform(map, type.layouts[0], origin), `${name} levelled`).toBe(true)
      const moved = map.height.filter((h, i) => h !== before[i]).length
      if (moved) console.log(`4-industries: ${name} levelled ${moved} corners`)
    }
    industries.push(
      buildIndustry(map, industries.length, { type: type.id, layout: 0, origin, town: 0 }),
    )
    console.log(`4-industries: ${name} at (${x}, ${y})`)
  }
  const grid = climateIndustries('temperate')
    .map((t) => t.name)
    .filter((n) => n !== 'bank' && n !== 'oil_rig')
  grid.forEach((name, k) => add(name, 12 + 14 * (k % 6), 12 + 28 * Math.floor(k / 6)))
  add('bank', 60, 66)
  add('oil_rig', 110, 110)

  save(
    '4-industries.scn',
    map,
    [
      {
        name: 'Industria',
        xy: map.index(64, 64),
        city: false,
        houses: 0,
        hasChurch: false,
        hasStadium: false,
      },
    ],
    industries,
  )
})
