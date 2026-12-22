/**
 * Constants of the download cache (docs/caching/spec.md), in one place for tuning on the samples.
 */

/** A run's cells are at most this share of the box's shorter side, in degrees. */
export const CELL_BOX_SHARE = 1 / 2

/** The finest level the box rule picks: 1/64°, about 1.7 km north to south. */
export const FINEST_BOX_LEVEL = 6

/** The finest level of all, reached only by splitting dense building cells: 1/128°. */
export const FINEST_LEVEL = 7

/** Each download's coarsest cell, as a level (a cell of level k is 2^-k degrees on each side). */
export const COARSEST_LEVELS = {
  places: 0,
  coastlines: 0,
  buildings: 1,
  landUse: 1,
  roads: 1,
  water: 1,
  forests: 1,
  zones: 1,
  industries: 1,
  streets: 4,
} as const

export type DownloadName = keyof typeof COARSEST_LEVELS
