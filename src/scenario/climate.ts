/**
 * What each climate means in OpenTTD's savegame (docs/climate/spec.md, "Output").
 */
import type { Climate } from '../state/climate'
import { TropicZone } from './zones'

/** `game_creation.landscape` (`LandscapeType`). */
export const LANDSCAPE: Readonly<Record<Climate, number>> = {
  temperate: 0,
  arctic: 1,
  tropic: 2,
  toyland: 3,
}

/** `game_creation.snow_line_height`'s default (`DEF_SNOWLINE_HEIGHT`), for climates without snow. */
export const DEFAULT_SNOW_LINE_HEIGHT = 10

/** A range of tree types: `count` types from `first`. */
export interface TreeRange {
  first: number
  count: number
}

/**
 * The trees a forest tile gets in `climate` and, in sub-tropical, its `zone` (`tree_map.h`,
 * `GetRandomTreeType`): temperate 0–11, sub-arctic 12–19, rainforest 20–26, sub-tropical 28–31,
 * toyland 32–40. None in the desert: cacti (27) aren't planted, and any other tree would only
 * die and regrow there.
 */
export function treeRange(
  climate: Climate,
  zone: TropicZone = TropicZone.normal,
): TreeRange | null {
  switch (climate) {
    case 'temperate':
      return { first: 0x00, count: 12 }
    case 'arctic':
      return { first: 0x0c, count: 8 }
    case 'toyland':
      return { first: 0x20, count: 9 }
    case 'tropic':
      if (zone === TropicZone.rainforest) return { first: 0x14, count: 7 }
      if (zone === TropicZone.normal) return { first: 0x1c, count: 4 }
      return null
  }
}
