/**
 * Height mapping: elevations to grey values, and the recommended "Highest peak" setting.
 *
 * OpenTTD turns grey 0 into sea and grey g ≥ 1 into height 1 + (g − 1) × H / 255, where H is the
 * Highest peak chosen at import. So grey values only shape the terrain; H decides how tall (and
 * so how steep) it is in-game. See docs/heightmap/spec.md, "Height mapping".
 */

/** Grey value for sea. */
export const SEA_GREY = 0
/** Grey values for the lowest and highest land. */
export const LAND_GREY_MIN = 1
export const LAND_GREY_MAX = 255

/**
 * Without coastlines, a map tile is sea when its elevation is at or below this (metres). Fast, but
 * land below sea level (polders, the Dead Sea shore) becomes sea too.
 */
export const SEA_LEVEL_M = 0

/** Sea flags from elevation alone: 1 where the elevation is at or below `SEA_LEVEL_M`. */
export function seaFromElevation(elevations: ArrayLike<number>): Uint8Array {
  const sea = new Uint8Array(elevations.length)
  for (let k = 0; k < elevations.length; k++) sea[k] = elevations[k] <= SEA_LEVEL_M ? 1 : 0
  return sea
}

/** Lowest recommended Highest peak, so flat regions don't come out as one plane. */
export const H_MIN = 16
/** OpenTTD's limit for Highest peak. */
export const H_MAX = 255
/** Vertical exaggeration over true scale. Tuned in Phase 9. */
export const EXAGGERATION = 2
/** An OpenTTD height level is half a tile's width. */
const LEVELS_PER_TILE_WIDTH = 2

function checkLengths(elevations: ArrayLike<number>, sea: ArrayLike<number>) {
  if (elevations.length !== sea.length) {
    throw new Error(`${elevations.length} elevations but ${sea.length} sea flags`)
  }
}

/** Lowest and highest elevation among land tiles (`sea[k] === 0`), or null if there is no land. */
export function landRange(
  elevations: ArrayLike<number>,
  sea: ArrayLike<number>,
): { min: number; max: number } | null {
  checkLengths(elevations, sea)
  let min = Infinity
  let max = -Infinity
  for (let k = 0; k < elevations.length; k++) {
    if (sea[k]) continue
    const e = elevations[k]
    if (e < min) min = e
    if (e > max) max = e
  }
  return min === Infinity ? null : { min, max }
}

/**
 * Grey value per map tile: 0 for sea; land maps linearly from its lowest elevation (1) to its
 * highest (255), rounded half up. Land of a single elevation is all 1.
 */
export function toGrey(elevations: ArrayLike<number>, sea: ArrayLike<number>): Uint8Array {
  const range = landRange(elevations, sea)
  const out = new Uint8Array(elevations.length) // sea stays SEA_GREY
  if (!range) return out
  const span = range.max - range.min
  const steps = LAND_GREY_MAX - LAND_GREY_MIN
  for (let k = 0; k < elevations.length; k++) {
    if (sea[k]) continue
    out[k] =
      span > 0
        ? LAND_GREY_MIN + Math.floor(((elevations[k] - range.min) * steps) / span + 0.5)
        : LAND_GREY_MIN
  }
  return out
}

/**
 * Recommended Highest peak: the land's relief at true scale in height levels
 * (2 × relief / metres per tile), times `EXAGGERATION`, rounded and clamped to [H_MIN, H_MAX].
 */
export function recommendedHeight(
  elevations: ArrayLike<number>,
  sea: ArrayLike<number>,
  metresPerTile: number,
): number {
  if (!(metresPerTile > 0)) throw new Error(`Invalid tile size: ${metresPerTile} m`)
  const range = landRange(elevations, sea)
  if (!range) return H_MIN
  const levels = (LEVELS_PER_TILE_WIDTH * (range.max - range.min)) / metresPerTile
  return Math.min(H_MAX, Math.max(H_MIN, Math.round(levels * EXAGGERATION)))
}
