/**
 * The year a scenario starts in. OpenTTD's own default and limits (CalendarTime::DEF_START_YEAR,
 * MIN_YEAR and MAX_YEAR in its timer_game_common.h) apply, since the year goes into the
 * scenario as its `starting_year`. Only the scenario uses it.
 */

export const DEFAULT_START_YEAR = 1950
export const MIN_START_YEAR = 0
export const MAX_START_YEAR = 5_000_000

export function isStartYear(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) >= MIN_START_YEAR && (n as number) <= MAX_START_YEAR
}
