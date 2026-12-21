/**
 * OpenTTD's climates and the sub-arctic snow coverage (docs/climate/spec.md, "Input"). Only the
 * scenario uses them. The names are OpenTTD's own (`LandscapeType`); the snow coverage is its
 * `game_creation.snow_coverage` setting, with the same default and steps.
 */

export const CLIMATES = ['temperate', 'arctic', 'tropic', 'toyland'] as const
export type Climate = (typeof CLIMATES)[number]
export const DEFAULT_CLIMATE: Climate = 'temperate'

export const CLIMATE_LABELS: Readonly<Record<Climate, string>> = {
  temperate: 'Temperate',
  arctic: 'Sub-arctic',
  tropic: 'Sub-tropical',
  toyland: 'Toyland',
}

/**
 * The climates the scenario can build so far. The others are listed as "coming soon" and can't
 * be chosen, from the menu or a URL (docs/climate/plan.md, Phase 7 turns them on).
 */
const AVAILABLE: ReadonlySet<Climate> = new Set(['temperate'])

export function isClimate(value: unknown): value is Climate {
  return CLIMATES.includes(value as Climate)
}

export function isAvailableClimate(value: unknown): value is Climate {
  return isClimate(value) && AVAILABLE.has(value)
}

/** Share of the land above the snow line, in percent: 0 to 100 in steps of 10. */
export const SNOW_COVERAGES = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const
export const DEFAULT_SNOW_COVERAGE = 40

export function isSnowCoverage(n: unknown): n is number {
  return SNOW_COVERAGES.includes(n as (typeof SNOW_COVERAGES)[number])
}
