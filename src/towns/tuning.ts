/**
 * Every constant that decides which tiles are town tiles and how big towns are, in one place so
 * they can be tuned together (docs/towns/spec.md, "Town tiles"; plan Phase 9). All are starting
 * values.
 */

/** `building:levels` from which a building is tall. */
export const TALL_LEVELS = 6
/** `building:levels` from which a building is mid-rise (below TALL_LEVELS). */
export const MID_LEVELS = 3
/** `height` in metres from which a building is tall. */
export const TALL_METRES = 18
/** `height` in metres from which a building is mid-rise (below TALL_METRES). */
export const MID_METRES = 9

/**
 * Tiles smaller than this, in metres, are measured over a neighbourhood about this wide, so a
 * tile smaller than the gaps between buildings still sees the town around it.
 */
export const SAMPLE_METRES = 100
/** Below this many typed buildings, a tile's untyped buildings use the box-wide town share. */
export const MIN_TYPED_PER_TILE = 5
/** Town buildings per hectare from which a tile is a town tile. */
export const TOWN_BUILDINGS_PER_HECTARE = 4
/** Share of a tile's known-height town buildings that are tall from which it is a centre tile. */
export const CENTRE_TALL_SHARE = 0.15
/** Share of a tile's known-height town buildings that are mid-rise or tall for flats. */
export const FLATS_MID_SHARE = 0.3
/**
 * Town buildings per hectare from which a tile is flats when its buildings' heights are mostly
 * unknown (see FLATS_DENSITY_MAX_KNOWN_SHARE).
 */
export const FLATS_BUILDINGS_PER_HECTARE = 40
/**
 * The density rule for flats applies only while known-height buildings are less than this share
 * of a tile's town buildings. Where types and heights are known, they decide: terraced houses
 * mapped one per dwelling pass 40 per hectare but are still houses.
 */
export const FLATS_DENSITY_MAX_KNOWN_SHARE = 0.5

/** Population per house tile, for houses, flats and centre tiles. */
export const POPULATION_HOUSES = 18
export const POPULATION_FLATS = 70
export const POPULATION_CENTRE = 150
/** The share of a town's tiles OpenTTD fills with houses rather than roads. */
export const HOUSE_SHARE = 0.6

/**
 * A place whose own tile isn't a town tile joins the cluster of the nearest town tile within this
 * many metres (its `place` node is often on a road, a square or a park beside its town).
 */
export const SNAP_METRES = 1000
/**
 * A cluster of town tiles without a place of its own goes to the nearest place within this many
 * metres of it (from the place's tile to the cluster's nearest tile); otherwise it is left out.
 * 3 km is what 20 tiles were at 256 tiles of about 150 m, where the rule was first tuned.
 */
export const ORPHAN_CLUSTER_METRES = 3000
