/**
 * Town industries (docs/industries/spec.md, "Town industries"; plan, Phase 6): each town's one
 * industry of its climate, placed after the houses on the tiles nearest its centre that the type
 * allows, replacing the houses there.
 */
import type { Climate } from '../state/climate'
import { HOUSE_TYPES, type HouseType } from './houses'
import {
  buildIndustry,
  climateAllows,
  layoutTiles,
  levelPlatform,
  nearestTown,
  type Industry,
} from './industries'
import {
  industryType,
  isSlopeRefused,
  refusedSlopes,
  type IndustryType,
  type LayoutTile,
} from './industryTypes'
import { TileClass, type ScenarioMap } from './map'
import { setGrass } from './tiles'
import type { TownHouses } from './towns'

/** `OnlyNearTown`: the toy shop's first tile at most this far from the town's centre. */
export const NEAR_TOWN_TILES = 9
/** `Town1200More`: the temperate bank's smallest town. */
export const BANK_MIN_POPULATION = 1200

/** The climate's town industry. */
export function townIndustryType(climate: Climate): IndustryType {
  switch (climate) {
    case 'temperate':
      return industryType('bank')
    case 'arctic':
      return industryType('bank_tropic_arctic')
    case 'tropic':
      return industryType('water_tower')
    case 'toyland':
      return industryType('toy_shop')
  }
}

const BY_ID = new Map(HOUSE_TYPES.map((h) => [h.id, h]))

/** Each tile of a house as `placeHouse` lays it out: offsets and the id added. */
const PARTS: Record<HouseType['size'], readonly (readonly [number, number])[]> = {
  '1x1': [[0, 0]],
  '2x1': [
    [0, 0],
    [1, 0],
  ],
  '1x2': [
    [0, 0],
    [0, 1],
  ],
  '2x2': [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ],
}

/** The house a house tile belongs to, and its north tile: the tile's id less its part number. */
export function houseAt(
  map: ScenarioMap,
  i: number,
): { house: HouseType; x: number; y: number } | null {
  const id = map.m8[i] & 0xfff
  for (let part = 0; part < 4; part++) {
    const house = BY_ID.get(id - part)
    if (!house) continue
    const offset = PARTS[house.size][part]
    if (!offset) continue
    return { house, x: map.x(i) - offset[0], y: map.y(i) - offset[1] }
  }
  return null
}

/**
 * Clears the whole house standing on house tile `i` to grass, as clearing any of its tiles does
 * in OpenTTD, taking it off its town's counts.
 */
function removeHouse(map: ScenarioMap, i: number, houses: TownHouses[]): void {
  const town = map.m2[i]
  const found = houseAt(map, i)
  if (!found) {
    setGrass(map, i)
    return
  }
  const { house, x, y } = found
  for (const [dx, dy] of PARTS[house.size]) setGrass(map, map.index(x + dx, y + dy))
  const counts = houses[town]
  if (!counts) return
  counts.houses--
  counts.population -= house.population
  if (house.church) counts.hasChurch = false
  if (house.stadium) counts.hasStadium = false
}

const isHouse = (map: ScenarioMap, i: number) => map.tileClass(i) === TileClass.house

/** Whether a layout tile may stand on tile `i`'s slope. */
function slopeOk(map: ScenarioMap, i: number, gfx: number): boolean {
  return !isSlopeRefused(map.slope(map.x(i), map.y(i)).slope, refusedSlopes(gfx))
}

export interface TownIndustryOptions {
  climate: Climate
  snowLine: number | null
  /** Each town's centre tile, by town index. */
  towns: readonly number[]
}

/**
 * Places each qualifying town's industry, appending to `industries` and taking the houses it
 * replaces off `houses` (by town index). Temperate banks in towns of `BANK_MIN_POPULATION` or
 * more, sub-arctic and sub-tropical banks in every town, both on two house tiles of the town (the
 * bank tiles' own slopes allowed); a sub-tropical water tower on a flat house tile of the town in
 * the desert; a toy shop with its first tile within `NEAR_TOWN_TILES` of the centre, on house
 * tiles or free land, flat (levelled where it stands on free land only). Each at the positions
 * nearest the centre first. Returns how many were placed.
 */
export function placeTownIndustries(
  map: ScenarioMap,
  industries: Industry[],
  houses: TownHouses[],
  { climate, snowLine, towns }: TownIndustryOptions,
): number {
  const type = townIndustryType(climate)
  const [layout] = type.layouts
  const tiles = layoutTiles(layout)
  const onlyInTown =
    type.behaviours.includes('OnlyInTown') || type.behaviours.includes('Town1200More')
  const centres = new Set(towns)
  const before = industries.length

  // Each town's house tiles, for the industries that stand only on them.
  const townHouses: number[][] = towns.map(() => [])
  if (onlyInTown) {
    for (let i = 0; i < map.size; i++) {
      if (isHouse(map, i) && townHouses[map.m2[i]]) townHouses[map.m2[i]].push(i)
    }
  }

  towns.forEach((centre, k) => {
    if (type.behaviours.includes('Town1200More') && houses[k].population < BANK_MIN_POPULATION) {
      return
    }
    const cx = map.x(centre)
    const cy = map.y(centre)
    const byDistance = (a: number, b: number) =>
      (map.x(a) - cx) ** 2 + (map.y(a) - cy) ** 2 - ((map.x(b) - cx) ** 2 + (map.y(b) - cy) ** 2) ||
      a - b
    let origins: number[]
    if (onlyInTown) {
      origins = [...townHouses[k]].sort(byDistance)
    } else {
      origins = []
      for (let y = cy - NEAR_TOWN_TILES; y <= cy + NEAR_TOWN_TILES; y++) {
        for (let x = cx - NEAR_TOWN_TILES; x <= cx + NEAR_TOWN_TILES; x++) {
          if (x >= 0 && y >= 0 && x <= map.maxX && y <= map.maxY) origins.push(map.index(x, y))
        }
      }
      origins.sort(byDistance)
    }
    for (const origin of origins) {
      if (tilesFree(map, tiles, origin, k, onlyInTown, centres)) {
        if (!climateAllows(map, type, origin, climate, snowLine)) continue
        const onFreeLand = !tiles.some(([dx, dy]) =>
          isHouse(map, map.index(map.x(origin) + dx, map.y(origin) + dy)),
        )
        const flat = tiles.every(([dx, dy, gfx]) =>
          slopeOk(map, map.index(map.x(origin) + dx, map.y(origin) + dy), gfx),
        )
        if (!flat && !(onFreeLand && levelPlatform(map, layout, origin))) continue
        for (const [dx, dy] of tiles) {
          const i = map.index(map.x(origin) + dx, map.y(origin) + dy)
          if (isHouse(map, i)) removeHouse(map, i, houses)
        }
        const town = nearestTown(map, origin, towns)
        industries.push(
          buildIndustry(map, industries.length, { type: type.id, layout: 0, origin, town }),
        )
        return
      }
    }
  })
  return industries.length - before
}

/** Whether every layout tile at `origin` is one the type may take, inside the inner tiles. */
function tilesFree(
  map: ScenarioMap,
  tiles: readonly LayoutTile[],
  origin: number,
  town: number,
  onlyInTown: boolean,
  centres: ReadonlySet<number>,
): boolean {
  const x0 = map.x(origin)
  const y0 = map.y(origin)
  return tiles.every(([dx, dy]) => {
    const x = x0 + dx
    const y = y0 + dy
    if (!map.isInner(x, y)) return false
    const i = map.index(x, y)
    if (map.type[i] & 0x0c || centres.has(i)) return false
    if (onlyInTown) return isHouse(map, i) && map.m2[i] === town
    const cls = map.tileClass(i)
    return cls === TileClass.house || cls === TileClass.clear || cls === TileClass.trees
  })
}
