/**
 * Height mapping: elevations to grey values, and the recommended "Highest peak" setting.
 *
 * OpenTTD turns grey 0 into sea and grey g ≥ 1 into height 1 + (g − 1) × H / 255, where H is the
 * Highest peak chosen at import. So grey values only shape the terrain; H decides how tall (and
 * so how steep) it is in-game. See docs/heightmap/spec.md, "Height mapping".
 */
import type { HeightmapRotation } from '../state/openttd'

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
/**
 * Most vertical exaggeration over true scale. Only gentle terrain reaches it; in hills and
 * mountains `MAX_TRIMMED_SHARE` decides first.
 */
export const EXAGGERATION = 2
/**
 * Most of the land OpenTTD may lower when it fixes slopes, at the recommended Highest peak. Above
 * about this, its slope fixing draws straight ramps and streaks over steep terrain (Phase 9).
 */
export const MAX_TRIMMED_SHARE = 0.1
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
 * Highest peak at most `EXAGGERATION` times true scale: the land's relief in height levels
 * (2 × relief / metres per tile) times `EXAGGERATION`, rounded and clamped to [H_MIN, H_MAX].
 */
export function scaleLimit(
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

/** OpenTTD's map size in tiles along X and Y for a `width × height` image in `rotation`. */
export function mapDimensions(
  width: number,
  height: number,
  rotation: HeightmapRotation,
): { sizeX: number; sizeY: number } {
  return rotation === 'clockwise'
    ? { sizeX: height, sizeY: width }
    : { sizeX: width, sizeY: height }
}

/**
 * Tile heights as OpenTTD 15.3 imports the image (`GreyscaleToMapHeights`), stored as
 * `tiles[y * sizeX + x]` (see `mapDimensions`):
 * - counter clockwise: pixel (c, r) becomes tile (width − 1 − c, r);
 * - clockwise: pixel (c, r) becomes tile (r, c).
 *
 * Grey 0 is height 0 (sea); grey g ≥ 1 is 1 + (g − 1) × peak / 255, rounded down.
 */
export function importHeights(
  grey: ArrayLike<number>,
  width: number,
  height: number,
  peak: number,
  rotation: HeightmapRotation = 'counter-clockwise',
  out: Uint8Array = new Uint8Array(width * height),
): Uint8Array {
  const level = new Uint8Array(256)
  for (let g = 1; g < 256; g++) level[g] = 1 + Math.floor(((g - 1) * peak) / 255)
  for (let r = 0; r < height; r++) {
    const row = r * width
    if (rotation === 'clockwise') {
      // Tile (r, c) with sizeX = height.
      for (let c = 0; c < width; c++) out[c * height + r] = level[grey[row + c]]
    } else {
      for (let x = 0; x < width; x++) out[row + x] = level[grey[row + width - 1 - x]]
    }
  }
  return out
}

/**
 * OpenTTD 15.3's `FixSlopes`, in place on a `sizeX × sizeY` map: two scans that lower any tile
 * standing 2 or more levels above the lower of its two already-scanned neighbours to 1 above it.
 */
export function fixSlopes(tiles: Uint8Array, sizeX: number, sizeY: number): void {
  for (let y = 0; y < sizeY; y++) {
    for (let x = 0; x < sizeX; x++) {
      let low = 255
      if (x > 0) low = tiles[y * sizeX + x - 1]
      if (y > 0) low = Math.min(low, tiles[(y - 1) * sizeX + x])
      if (tiles[y * sizeX + x] >= low + 2) tiles[y * sizeX + x] = low + 1
    }
  }
  for (let y = sizeY - 1; y >= 0; y--) {
    for (let x = sizeX - 1; x >= 0; x--) {
      let low = 255
      if (x < sizeX - 1) low = tiles[y * sizeX + x + 1]
      if (y < sizeY - 1) low = Math.min(low, tiles[(y + 1) * sizeX + x])
      if (tiles[y * sizeX + x] >= low + 2) tiles[y * sizeX + x] = low + 1
    }
  }
}

/**
 * Share of land tiles that OpenTTD's slope fixing lowers when the image is imported at `peak`
 * in `rotation`.
 */
export function trimmedShare(
  grey: ArrayLike<number>,
  width: number,
  height: number,
  peak: number,
  rotation: HeightmapRotation = 'counter-clockwise',
  scratch = { wanted: new Uint8Array(width * height), fixed: new Uint8Array(width * height) },
): number {
  const { wanted, fixed } = scratch
  importHeights(grey, width, height, peak, rotation, wanted)
  fixed.set(wanted)
  const { sizeX, sizeY } = mapDimensions(width, height, rotation)
  fixSlopes(fixed, sizeX, sizeY)
  let land = 0
  let lowered = 0
  for (let k = 0; k < wanted.length; k++) {
    if (!wanted[k]) continue
    land++
    if (fixed[k] < wanted[k]) lowered++
  }
  return land ? lowered / land : 0
}

/**
 * Recommended Highest peak: the highest value, up to `scaleLimit`, at which OpenTTD's slope fixing
 * lowers at most `MAX_TRIMMED_SHARE` of the land, and never below H_MIN. Found by bisection,
 * simulating the import, in the rotation the player will load it with, at each step.
 */
export function recommendedHeight(input: {
  elevations: ArrayLike<number>
  sea: ArrayLike<number>
  grey: ArrayLike<number>
  width: number
  height: number
  metresPerTile: number
  rotation?: HeightmapRotation
}): number {
  const { grey, width, height, rotation = 'counter-clockwise' } = input
  if (grey.length !== width * height) {
    throw new Error(`${grey.length} grey values for ${width}×${height} tiles`)
  }
  const scratch = { wanted: new Uint8Array(grey.length), fixed: new Uint8Array(grey.length) }
  const ok = (peak: number) =>
    trimmedShare(grey, width, height, peak, rotation, scratch) <= MAX_TRIMMED_SHARE
  let hi = scaleLimit(input.elevations, input.sea, input.metresPerTile)
  if (hi <= H_MIN || ok(hi)) return hi
  // Invariant: lo passes (or is the floor), hi fails.
  let lo = H_MIN
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (ok(mid)) lo = mid
    else hi = mid
  }
  return lo
}
