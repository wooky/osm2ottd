/**
 * Industries on the map (docs/industries/spec.md): writing an industry's tiles, levelling the
 * land under it as OpenTTD does when it builds one (docs/industries/plan.md, Phase 2), and placing
 * the real sites' industries (Phase 4).
 */
import type { Climate } from '../state/climate'
import { DEFAULT_SNOW_LINE_HEIGHT } from './climate'
import { Salt, tileHash } from './hash'
import { compareOsmIds, SITE_INDUSTRIES, SPREAD_KINDS, type Site } from './industryInput'
import {
  INDUSTRY_TYPES,
  industryType,
  WATER_CHECK_GFX,
  type IndustryType,
  type LayoutTile,
} from './industryTypes'
import { TileClass, type ScenarioMap } from './map'
import { setIndustryTile, WATER_CLASS_SEA } from './tiles'
import { INDUSTRY_SPACING_TILES, SITE_SEARCH_TILES } from './tuning'
import { TropicZone, tropicZone } from './zones'

/** An industry on the map, as the `INDY` record needs it. */
export interface Industry {
  /** The industry type's id (`IndustryType`). */
  type: number
  /** The layout's index in the type's layouts. */
  layout: number
  /** The layout's first tile (`location.tile`). */
  tile: number
  /** The width and height of its tiles, from the first tile (`location.w`, `location.h`). */
  w: number
  h: number
  /** The index of its town. */
  town: number
  /** The industry's own hash, for the record's random fields. */
  seed: number
}

/** `construction.industry_platform`'s default: the levelled margin round an industry. */
export const INDUSTRY_PLATFORM = 1

/** A layout's real tiles, without the oil rig's water checks. */
export function layoutTiles(layout: readonly LayoutTile[]): LayoutTile[] {
  return layout.filter(([, , gfx]) => gfx !== WATER_CHECK_GFX)
}

/** The largest x and y offsets of a layout's tiles (`max_x`, `max_y`). */
export function layoutExtent(layout: readonly LayoutTile[]): { maxX: number; maxY: number } {
  let maxX = 0
  let maxY = 0
  for (const [x, y] of layoutTiles(layout)) {
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return { maxX, maxY }
}

const clearOrTrees = (map: ScenarioMap, x: number, y: number) => {
  const cls = map.tileClass(map.index(x, y))
  return cls === TileClass.clear || cls === TileClass.trees
}

/**
 * `CheckCanTerraformSurroundingTiles`: whether the corner at (x, y) may change to `height`. The
 * four tiles sharing it must be clear land or trees; at the first level, a tile whose own height
 * isn't `height` has the tiles north-west of it checked too, which may differ from `height` by at
 * most 1.
 */
function canTerraformAround(
  map: ScenarioMap,
  x: number,
  y: number,
  height: number,
  internal: number,
): boolean {
  if (x === 0 || y === 0 || map.tileClass(map.index(x, y)) === TileClass.void) return false
  for (let ty = y - 1; ty <= y; ty++) {
    for (let tx = x - 1; tx <= x; tx++) {
      const h = map.height[map.index(tx, ty)]
      if (!clearOrTrees(map, tx, ty)) return false
      if (internal !== 0 && Math.abs(h - height) > 1) return false
      if (internal === 0 && h !== height) {
        if (
          tx === 0 ||
          ty === 0 ||
          !canTerraformAround(map, tx - 1, ty - 1, height, internal + 1)
        ) {
          return false
        }
      }
    }
  }
  return true
}

/**
 * Levels the land under an industry with its first tile at `origin`, as OpenTTD does for the
 * industries it builds (`CheckIfCanLevelIndustryPlatform` with a platform of 1): every corner of
 * the layout's tiles and of a one-tile margin round them goes to the height of the first tile's
 * north corner. Refused, changing nothing, when the area comes within 2 tiles of the north edges
 * or 1 of the south ones, when a corner that would change touches anything but clear land or
 * trees, or when a corner just outside the area is more than 1 from the level, so that the
 * terraforming would spread further. Returns whether the land was levelled.
 */
export function levelPlatform(
  map: ScenarioMap,
  layout: readonly LayoutTile[],
  origin: number,
): boolean {
  const { maxX, maxY } = layoutExtent(layout)
  const x0 = map.x(origin)
  const y0 = map.y(origin)
  const p = INDUSTRY_PLATFORM
  if (x0 <= p + 1 || y0 <= p + 1) return false
  const ax = x0 - p
  const ay = y0 - p
  const w = maxX + 2 + 2 * p
  const h = maxY + 2 + 2 * p
  if (ax + w >= map.maxX || ay + h >= map.maxY) return false
  const level = map.height[origin]

  for (let y = ay; y < ay + h; y++) {
    for (let x = ax; x < ax + w; x++) {
      if (map.height[map.index(x, y)] !== level && !canTerraformAround(map, x, y, level, 0)) {
        return false
      }
    }
  }

  // Corners just outside the area must already be within 1 of the level: moving them would
  // need terraforming beyond the platform, which OpenTTD refuses for an industry.
  for (let y = ay - 1; y <= ay + h; y++) {
    for (let x = ax - 1; x <= ax + w; x++) {
      const inside = x >= ax && x < ax + w && y >= ay && y < ay + h
      if (inside || x < 0 || y < 0 || x > map.maxX || y > map.maxY) continue
      if (Math.abs(map.height[map.index(x, y)] - level) > 1) return false
    }
  }
  for (let y = ay; y < ay + h; y++) {
    for (let x = ax; x < ax + w; x++) map.height[map.index(x, y)] = level
  }
  return true
}

/**
 * Writes industry `id`'s tiles: `type`'s layout `layout` with its first tile at `origin`, in the
 * state OpenTTD's map generation leaves them. The land must be ready (levelled, cleared). Returns
 * the industry for its record.
 */
export function buildIndustry(
  map: ScenarioMap,
  id: number,
  placement: { type: number; layout: number; origin: number; town: number },
): Industry {
  const type = INDUSTRY_TYPES[placement.type]
  const layout = type.layouts[placement.layout]
  if (!layout) throw new RangeError(`No layout ${placement.layout} for ${type.name}`)
  const x0 = map.x(placement.origin)
  const y0 = map.y(placement.origin)
  const water = type.behaviours.includes('BuiltOnWater')
  // The location always includes the first tile, as `TileArea(tile, 1, 1)` starts it.
  let w = 1
  let h = 1
  for (const [dx, dy, gfx] of layoutTiles(layout)) {
    const i = map.index(x0 + dx, y0 + dy)
    setIndustryTile(map, i, {
      industry: id,
      gfx,
      randomBits: tileHash(i, Salt.industryBits),
      water,
    })
    w = Math.max(w, dx + 1)
    h = Math.max(h, dy + 1)
  }
  return {
    type: placement.type,
    layout: placement.layout,
    tile: placement.origin,
    w,
    h,
    town: placement.town,
    seed: tileHash(placement.origin, Salt.industry),
  }
}

/** Why a site got no industry (docs/industries/plan.md, Phase 4). */
export type SiteDrop = 'climate' | 'notAllowed' | 'tooClose' | 'noRoom' | 'noTown'

/** No sites dropped yet. */
export function noDrops(): Record<SiteDrop, number> {
  return { climate: 0, notAllowed: 0, tooClose: 0, noRoom: 0, noTown: 0 }
}

/** An industry's middle tile, the point spacing is measured from. */
export function industryMiddle(map: ScenarioMap, ind: Industry): [x: number, y: number] {
  // As the search places a layout's middle: half its largest offset, rounded down.
  return [map.x(ind.tile) + ((ind.w - 1) >> 1), map.y(ind.tile) + ((ind.h - 1) >> 1)]
}

export interface PlaceSitesOptions {
  climate: Climate
  /** The sub-arctic snow line height; null elsewhere. */
  snowLine: number | null
  /** Each town's centre tile, by town index. */
  towns: readonly number[]
  /** Counts for the samples' report: positions whose tiles fit but whose land couldn't be levelled. */
  stats?: { levelRefused: number }
}

/**
 * The type's climate rule on its first tile, as `CheckNewIndustry_*` checks it before the land is
 * levelled: a sub-arctic forest at least 2 above the snow line and a farm more than 2 below it;
 * plantations (and the sub-tropical farm and factory) outside the desert; a water supply in it;
 * a lumber mill in the rainforest. Map-edge and spacing rules aren't checked (spec, "Choices").
 */
export function climateAllows(
  map: ScenarioMap,
  type: IndustryType,
  origin: number,
  climate: Climate,
  snowLine: number | null,
): boolean {
  const { z } = map.slope(map.x(origin), map.y(origin))
  const snow = snowLine ?? DEFAULT_SNOW_LINE_HEIGHT
  switch (type.check) {
    case 'forest':
      return climate !== 'arctic' || z >= snow + 2
    case 'farm':
      return climate !== 'arctic' || z + 2 < snow
    case 'plantation':
      return tropicZone(map, origin) !== TropicZone.desert
    case 'water':
      return tropicZone(map, origin) === TropicZone.desert
    case 'lumbermill':
      return tropicZone(map, origin) === TropicZone.rainforest
    default:
      return true
  }
}

/** Whether a land industry may take tile `i`: clear land or trees, no bridge above, no centre. */
function landFree(map: ScenarioMap, i: number, centres: ReadonlySet<number>): boolean {
  const cls = map.tileClass(i)
  return (
    (cls === TileClass.clear || cls === TileClass.trees) && !(map.type[i] & 0x0c) && !centres.has(i)
  )
}

/** Whether tile `i` is flat open sea at height 0 with no bridge above, for an oil rig. */
function seaFree(map: ScenarioMap, i: number): boolean {
  if (map.tileClass(i) !== TileClass.water || map.type[i] & 0x0c) return false
  if (((map.m1[i] >> 5) & 3) !== WATER_CLASS_SEA || map.m5[i] !== 0) return false
  const { slope, z } = map.slope(map.x(i), map.y(i))
  return slope === 0 && z === 0
}

/** The town nearest tile `i` by Manhattan distance to its centre, the first on a tie. */
export function nearestTown(map: ScenarioMap, i: number, towns: readonly number[]): number {
  let best = -1
  let bestDistance = Infinity
  towns.forEach((xy, k) => {
    const d = Math.abs(map.x(xy) - map.x(i)) + Math.abs(map.y(xy) - map.y(i))
    if (d < bestDistance) {
      best = k
      bestDistance = d
    }
  })
  return best
}

const spirals = new Map<number, readonly (readonly [number, number])[]>()

/** Offsets up to `radius` tiles away on either axis, nearest first, in a fixed order. */
function spiral(radius: number): readonly (readonly [number, number])[] {
  let out = spirals.get(radius)
  if (!out) {
    const list: [number, number][] = []
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) list.push([dx, dy])
    }
    list.sort(([ax, ay], [bx, by]) => ax * ax + ay * ay - (bx * bx + by * by) || ay - by || ax - bx)
    out = list
    spirals.set(radius, out)
  }
  return out
}

export interface PlaceIndustryOptions extends PlaceSitesOptions {
  /** The town centres' tiles, which no industry takes. */
  centres: ReadonlySet<number>
  /** A further rule every tile of the layout must pass (a farm's tiles on farmland). */
  tileOk?: (i: number) => boolean
  /** A rule for the layout's middle tile at each position (spacing from other industries). */
  middleOk?: (x: number, y: number) => boolean
}

/**
 * Builds one industry of `type` as close to tile `centre` as it fits (docs/industries/spec.md,
 * "Placing a site's industry"), appending it to `industries`: the layout's middle at positions
 * spiralling out from the centre up to `reach` tiles away on either axis, trying each layout;
 * its tiles free (clear land or trees with no bridge above and not a town centre, or for an oil
 * rig flat sea at height 0) with every entry and a one-tile margin inside the inner tiles, the
 * climate rule on the first tile, and the land levelled. `notAllowed` when some position had
 * free tiles but none passed the climate rule, otherwise `noRoom`.
 */
export function placeIndustry(
  map: ScenarioMap,
  type: IndustryType,
  centre: number,
  reach: number,
  industries: Industry[],
  { climate, snowLine, towns, centres, tileOk, middleOk, stats }: PlaceIndustryOptions,
): 'placed' | 'notAllowed' | 'noRoom' {
  const water = type.behaviours.includes('BuiltOnWater')
  const cx = map.x(centre)
  const cy = map.y(centre)
  let free = false
  let allowed = false
  for (const [dx, dy] of spiral(reach)) {
    if (middleOk && !middleOk(cx + dx, cy + dy)) continue
    for (let l = 0; l < type.layouts.length; l++) {
      const layout = type.layouts[l]
      const { maxX, maxY } = layoutExtent(layout)
      const x0 = cx + dx - (maxX >> 1)
      const y0 = cy + dy - (maxY >> 1)
      // Every entry (an oil rig's water checks too) and a one-tile margin within the inner tiles.
      const outside = layout.some(
        ([tx, ty]) =>
          x0 + tx < 2 || y0 + ty < 2 || x0 + tx + 2 > map.maxX || y0 + ty + 2 > map.maxY,
      )
      if (outside) continue
      const fits = layout.every(([tx, ty]) => {
        const i = map.index(x0 + tx, y0 + ty)
        return (water ? seaFree(map, i) : landFree(map, i, centres)) && (!tileOk || tileOk(i))
      })
      if (!fits) continue
      free = true
      const origin = map.index(x0, y0)
      if (!climateAllows(map, type, origin, climate, snowLine)) continue
      allowed = true
      if (!water && !levelPlatform(map, layout, origin)) {
        if (stats) stats.levelRefused++
        continue
      }
      const town = nearestTown(map, origin, towns)
      industries.push(
        buildIndustry(map, industries.length, { type: type.id, layout: l, origin, town }),
      )
      return 'placed'
    }
  }
  return free && !allowed ? 'notAllowed' : 'noRoom'
}

/**
 * Places an industry for each site (docs/industries/spec.md, "Placing a site's industry"),
 * appending them to `industries`, whose length is the next industry's id. Largest sites first (by
 * area, then OSM id). Each goes as close to its site's centre as it fits (`placeIndustry`), up
 * to the site's own reach or `SITE_SEARCH_TILES`, whichever is larger, and its middle at least
 * `INDUSTRY_SPACING_TILES` from every industry of its type (a site whose own centre is closer is
 * dropped as `tooClose`: of a cluster of works, the largest becomes the factory). Spread kinds
 * (farmland, orchards, rubber) are left to the farms. Returns the sites dropped, by reason.
 */
export function placeSites(
  map: ScenarioMap,
  sites: readonly Site[],
  industries: Industry[],
  { climate, snowLine, towns, stats }: PlaceSitesOptions,
): Record<SiteDrop, number> {
  const dropped = noDrops()
  const centres = new Set(towns)
  // Middles of the industries of each type so far, for the spacing.
  const middles = new Map<number, [number, number][]>()
  for (const ind of industries) {
    const list = middles.get(ind.type) ?? []
    list.push(industryMiddle(map, ind))
    middles.set(ind.type, list)
  }
  const farEnough = (type: number, x: number, y: number) =>
    (middles.get(type) ?? []).every(
      ([mx, my]) => Math.max(Math.abs(mx - x), Math.abs(my - y)) >= INDUSTRY_SPACING_TILES,
    )
  const order = sites
    .filter((s) => !(SPREAD_KINDS as readonly string[]).includes(s.kind))
    .sort((a, b) => b.tiles.length - a.tiles.length || compareOsmIds(a.id, b.id))
  for (const site of order) {
    const name = SITE_INDUSTRIES[site.kind][climate]
    if (!name) {
      dropped.climate++
      continue
    }
    if (!towns.length) {
      dropped.noTown++
      continue
    }
    const cx = map.x(site.centre)
    const cy = map.y(site.centre)
    let reach = SITE_SEARCH_TILES
    for (const t of site.tiles) {
      reach = Math.max(reach, Math.abs(map.x(t) - cx), Math.abs(map.y(t) - cy))
    }
    const type = industryType(name)
    if (!farEnough(type.id, cx, cy)) {
      dropped.tooClose++
      continue
    }
    const result = placeIndustry(map, type, site.centre, reach, industries, {
      climate,
      snowLine,
      towns,
      centres,
      stats,
      middleOk: (x, y) => farEnough(type.id, x, y),
    })
    if (result !== 'placed') {
      dropped[result]++
      continue
    }
    const list = middles.get(type.id) ?? []
    list.push(industryMiddle(map, industries[industries.length - 1]))
    middles.set(type.id, list)
  }
  return dropped
}
