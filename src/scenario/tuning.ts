/**
 * Every starting value the scenario build uses, in one place so they can be tuned together
 * (docs/scenario/spec.md, values marked "tuning"; plan Phase 12).
 */

/** `natural=water` areas with these `water=*` values aren't lakes (rivers are wide rivers). */
export const NOT_LAKE_WATER = ['river', 'canal', 'lagoon', 'moat'] as const
/**
 * A river or canal line shorter than this many tiles inside the box is left out, unless it
 * touches a longer river, a lake or a wide river.
 */
export const MIN_RIVER_TILES = 8

/** A one-way road is half of a dual carriageway if its other half is within this many tiles... */
export const DUAL_CARRIAGEWAY_TILES = 2
/** ...for at least this share of its tiles. */
export const DUAL_CARRIAGEWAY_SHARE = 0.8
/** How far, in tiles, a junction of a dropped half may be moved to reach the half that stays. */
export const RECONNECT_RADIUS = 4
/** Roads side by side without joining for this many tiles or more are moved apart. */
export const PARALLEL_MIN_TILES = 3
/** Most passes over the roads to move parallel stretches apart. */
export const PARALLEL_MAX_PASSES = 5
