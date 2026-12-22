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
/**
 * Lake tiles with a corner more than this above the lake's level are land (banks, islands), so a
 * lake never cuts deeper into the land around it.
 */
export const LAKE_MAX_CUT = 4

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

/** Detour costs, per tile: an ordinary tile, and a tile that already has a road. */
export const DETOUR_STEP = 1
export const DETOUR_ON_ROAD = 0.5
/** Extra for a tile that isn't flat, and for a turn. */
export const DETOUR_SLOPE = 0.5
export const DETOUR_TURN = 0.2
/** Extra per tile for each tile of distance from the straight line between the detour's ends. */
export const DETOUR_OFF_ROUTE = 0.2
/** A bridge costs this, plus this per tile it spans (its far head included). */
export const DETOUR_BRIDGE_BASE = 3
export const DETOUR_BRIDGE_PER_TILE = 1.5
/** Joining a crossing, where a bridge over the other road would be better, costs this extra. */
export const DETOUR_JOIN_CROSSING = 15
/** The most search states one detour may look at before it gives up (no path is counted). */
export const MAX_DETOUR_STATES = 300_000
/** Good tiles kept before and after a problem, so a bridge can start and end straight. */
export const DETOUR_MARGIN = 2
/** Rounds of fitting the roads to their slopes and detouring round what wouldn't fit. */
export const DETOUR_ROUNDS = 3
/** How many tiles from either end of a `tunnel=*` way its portal is looked for. */
export const TUNNEL_PORTAL_TILES = 3

/** Town streets beyond the town's own tiles: how far they are downloaded and built. */
export const STREET_MARGIN = 2
/**
 * Each street class is used from this tile side down, in metres at the box's middle row; main
 * roads are always used (docs/scenario/spec.md, "Town streets").
 */
export const SECONDARY_STREET_METRES = 160
export const TERTIARY_STREET_METRES = 100
export const MINOR_STREET_METRES = 35
/**
 * A town street cell's answer, guessed for batching (street cells aren't counted): a dense 1/16°
 * cell of minor streets is a few megabytes.
 */
export const STREET_CELL_BYTES = 4e6

/** Fully grown trees on each forest tile: from the tile's hash, at least and at most. */
export const FOREST_TREES_MIN = 2
export const FOREST_TREES_MAX = 4

/**
 * Industries (docs/industries/spec.md, "Choices this spec makes"): points of the same kind (oil
 * wells, mine shafts) closer than this make one site together.
 */
export const SITE_JOIN_METRES = 1000
/**
 * How far from a site's centre its industry may go, in tiles, when the site itself is smaller
 * (docs/industries/spec.md, "Placing a site's industry").
 */
export const SITE_SEARCH_TILES = 8
/**
 * The smallest forest that becomes a forest industry, in hectares of its tiles, after joining the
 * forest areas that touch: 100 ha gives 13 to 29 forests in each 40 km sample region where forests
 * are common, against 34,401 forest areas around Utrecht (docs/industries/plan.md, Phase 8).
 */
export const FOREST_SITE_MIN_HECTARES = 100
/**
 * Industries of the same type from sites stand at least this many tiles apart on either axis,
 * middle to middle: OpenTTD's own distance for industries that are "too close" (14,
 * `CheckIfFarEnoughFromConflictingIndustry`). Real sites cluster (an industrial estate of ten
 * works), which on the map made rows of factories side by side.
 */
export const INDUSTRY_SPACING_TILES = 14
/**
 * Farms and plantations (docs/industries/spec.md, "Farms"): candidate spots on a square grid this
 * many tiles apart, the distance at which neighbouring farms' fields don't overlap.
 */
export const FARM_SPACING = 32
/** How far a farm's fields reach from its middle, in tiles on either axis (OpenTTD's ±16). */
export const FIELD_REACH = 16
/**
 * The side of a field, in tiles: fields are the blocks of a square grid this size, one crop each,
 * about OpenTTD's 4 to 7 tiles (8 to 11 in sub-arctic).
 */
export const FIELD_TILES = 6
export const FIELD_TILES_ARCTIC = 10
/** `SetupFarmFieldFence`'s fence for sub-arctic and sub-tropical fields, used everywhere. */
export const FIELD_FENCE = 3

/**
 * A tile is in a dry region when the desert-climate share at its centre is at least this
 * (docs/climate/spec.md, "Dry regions").
 */
export const DRY_SHARE = 0.5
