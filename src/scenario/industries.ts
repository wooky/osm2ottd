/**
 * Industries on the map (docs/industries/spec.md): writing an industry's tiles, and levelling the
 * land under it as OpenTTD does when it builds one (docs/industries/plan.md, Phase 2).
 */
import { Salt, tileHash } from './hash'
import { INDUSTRY_TYPES, WATER_CHECK_GFX, type LayoutTile } from './industryTypes'
import { TileClass, type ScenarioMap } from './map'
import { setIndustryTile } from './tiles'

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
