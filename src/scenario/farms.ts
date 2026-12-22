/**
 * Farms, plantations and their fields (docs/industries/spec.md, "Farms"; plan, Phase 5): farms
 * spread evenly over the real farmland, and the farmland round each farm turned into its fields.
 */
import type { Climate } from '../state/climate'
import { DEFAULT_SNOW_LINE_HEIGHT } from './climate'
import { Salt, tileHash } from './hash'
import { placeIndustry, type Industry } from './industries'
import { SITE_INDUSTRIES, SPREAD_KINDS, type SpreadKind } from './industryInput'
import { INDUSTRY_TYPES, industryType } from './industryTypes'
import { TileClass, type ScenarioMap } from './map'
import { setField, type Fences } from './tiles'
import { FARM_SPACING, FIELD_FENCE, FIELD_REACH, FIELD_TILES, FIELD_TILES_ARCTIC } from './tuning'
import { TropicZone, tropicZone } from './zones'

export interface PlaceFarmsOptions {
  climate: Climate
  /** The sub-arctic snow line height; null elsewhere. */
  snowLine: number | null
  /** Each town's centre tile, by town index. */
  towns: readonly number[]
  /** The request's hash, which offsets the grid of farm spots. */
  seed: number
  /** Counts for the samples' report, as for `placeSites`. */
  stats?: { levelRefused: number }
}

/** The grid's offset from the map's corner, from the request's hash. */
export function farmGridOffset(seed: number): { x: number; y: number } {
  const h = tileHash(seed >>> 0, Salt.farms)
  return { x: h % FARM_SPACING, y: (h >>> 16) % FARM_SPACING }
}

/**
 * Places the climate's farms (and sub-tropical fruit and rubber plantations) on their masks
 * (`IndustryCollector.masks`, 1 per map tile of the land use), appending them to `industries`:
 * at each point of a square grid `FARM_SPACING` apart (offset by `seed`) with land use within a
 * quarter of the spacing, the industry goes as close to the point as it fits with all its tiles
 * on that land use (`placeIndustry`). None without towns. Returns how many were placed.
 */
export function placeFarms(
  map: ScenarioMap,
  masks: Readonly<Record<SpreadKind, Uint8Array>>,
  industries: Industry[],
  { climate, snowLine, towns, seed, stats }: PlaceFarmsOptions,
): number {
  if (!towns.length) return 0
  const centres = new Set(towns)
  const reach = FARM_SPACING >> 2
  const offset = farmGridOffset(seed)
  const before = industries.length
  for (const kind of SPREAD_KINDS) {
    const name = SITE_INDUSTRIES[kind][climate]
    if (!name) continue
    const type = industryType(name)
    const mask = masks[kind]
    const near = (px: number, py: number) => {
      for (let y = Math.max(1, py - reach); y <= Math.min(map.maxY - 1, py + reach); y++) {
        for (let x = Math.max(1, px - reach); x <= Math.min(map.maxX - 1, px + reach); x++) {
          if (mask[map.index(x, y)]) return true
        }
      }
      return false
    }
    for (let py = offset.y; py < map.sizeY; py += FARM_SPACING) {
      for (let px = offset.x; px < map.sizeX; px += FARM_SPACING) {
        if (!near(px, py)) continue
        placeIndustry(map, type, map.index(px, py), reach, industries, {
          climate,
          snowLine,
          towns,
          centres,
          stats,
          tileOk: (i) => mask[i] === 1,
        })
      }
    }
  }
  return industries.length - before
}

/** Neighbours by side, as `TileOffsByDiagDir`: north-east −x, south-east +y, south-west +x, north-west −y. */
const SIDES = [
  ['ne', -1, 0],
  ['se', 0, 1],
  ['sw', 1, 0],
  ['nw', 0, -1],
] as const

/**
 * Turns farmland into fields (`PlantFarmField`): every farmland tile (`mask`) still clear land
 * with no bridge above, within `FIELD_REACH` tiles of a farm's middle on either axis, becomes a
 * field of the nearest farm (by straight distance, the lower id on a tie); not where OpenTTD
 * plants none (sub-arctic tiles whose lowest corner is less than 2 below the snow line, the
 * sub-tropical desert). Fields are the blocks of a grid `FIELD_TILES` across (`FIELD_TILES_ARCTIC`
 * in sub-arctic), each with one crop from its hash; a field is fenced where it faces a tile that
 * isn't a field, and between two fields on its north-east and north-west sides only, so no edge
 * is fenced twice. Plantations get none. Returns the number of field tiles.
 */
export function plantFields(
  map: ScenarioMap,
  industries: readonly Industry[],
  mask: Uint8Array,
  climate: Climate,
  snowLine: number | null,
): number {
  const snow = snowLine ?? DEFAULT_SNOW_LINE_HEIGHT
  const owner = new Int32Array(map.size).fill(-1)
  const best = new Float64Array(map.size).fill(Infinity)
  const ok = (x: number, y: number, i: number) => {
    if (!mask[i] || map.tileClass(i) !== TileClass.clear || map.type[i] & 0x0c) return false
    if (climate === 'arctic' && map.slope(x, y).z + 2 >= snow) return false
    if (climate === 'tropic' && tropicZone(map, i) === TropicZone.desert) return false
    return true
  }
  industries.forEach((ind, id) => {
    if (!INDUSTRY_TYPES[ind.type].behaviours.includes('PlantFields')) return
    const cx = map.x(ind.tile) + (ind.w >> 1)
    const cy = map.y(ind.tile) + (ind.h >> 1)
    for (
      let y = Math.max(1, cy - FIELD_REACH);
      y <= Math.min(map.maxY - 1, cy + FIELD_REACH);
      y++
    ) {
      for (
        let x = Math.max(1, cx - FIELD_REACH);
        x <= Math.min(map.maxX - 1, cx + FIELD_REACH);
        x++
      ) {
        const i = map.index(x, y)
        const d = (x - cx) ** 2 + (y - cy) ** 2
        if (d < best[i] && ok(x, y, i)) {
          best[i] = d
          owner[i] = id
        }
      }
    }
  })

  const side = climate === 'arctic' ? FIELD_TILES_ARCTIC : FIELD_TILES
  const block = (x: number, y: number) => map.index(x - (x % side), y - (y % side))
  let fields = 0
  for (let y = 1; y < map.maxY; y++) {
    for (let x = 1; x < map.maxX; x++) {
      const i = map.index(x, y)
      if (owner[i] < 0) continue
      const own = block(x, y)
      const fences: Fences = {}
      for (const [name, dx, dy] of SIDES) {
        const j = map.index(x + dx, y + dy)
        const field = owner[j] >= 0
        const samePatch = field && owner[j] === owner[i] && block(x + dx, y + dy) === own
        if (!field || (!samePatch && (name === 'ne' || name === 'nw'))) fences[name] = FIELD_FENCE
      }
      const type = (((tileHash(own, Salt.fields) >>> 8) & 0xff) * 9) >> 8
      setField(map, i, { industry: owner[i], type, fences })
      fields++
    }
  }
  return fields
}
