/**
 * What each climate means in OpenTTD's savegame (docs/climate/spec.md, "Output").
 */
import type { Climate } from '../state/climate'

/** `game_creation.landscape` (`LandscapeType`). */
export const LANDSCAPE: Readonly<Record<Climate, number>> = {
  temperate: 0,
  arctic: 1,
  tropic: 2,
  toyland: 3,
}

/** `game_creation.snow_line_height`'s default (`DEF_SNOWLINE_HEIGHT`), for climates without snow. */
export const DEFAULT_SNOW_LINE_HEIGHT = 10
