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
