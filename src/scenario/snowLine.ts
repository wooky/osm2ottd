/**
 * The sub-arctic snow line (docs/climate/spec.md, "Snow line"): OpenTTD's own for a map it
 * generates (`CalculateCoverageLine` with no edge term, then `CalculateSnowLine`,
 * `landscape.cpp`), on the scenario's finished heights.
 */
import type { ScenarioMap } from './map'

/** `MAX_TILE_HEIGHT`. */
const MAX_TILE_HEIGHT = 255
/** `CalculateSnowLine`: no snow sprites on coastal tiles, so never below 2. */
export const MIN_SNOW_LINE = 2
/** `game_creation.snow_line_height`'s upper limit, `MAX_TILE_HEIGHT − 2`. */
export const MAX_SNOW_LINE = MAX_TILE_HEIGHT - 2

/**
 * The height that leaves about `coverage` percent of the land at or above it. Every tile counts by
 * its north corner's height (`TileHeight`), void edges included; land is every tile above 0. The
 * scan runs from the top down and keeps the height closest to the goal, a tie keeping the higher.
 */
export function snowLine(map: ScenarioMap, coverage: number): number {
  const histogram = new Float64Array(MAX_TILE_HEIGHT + 1)
  for (let i = 0; i < map.size; i++) histogram[map.height[i]]++
  const land = map.size - histogram[0]
  const goal = Math.floor((land * coverage) / 100)

  let bestScore = land
  let best = MAX_TILE_HEIGHT
  let tiles = 0
  for (let h = MAX_TILE_HEIGHT; h > 0; h--) {
    tiles += histogram[h]
    const score = goal - tiles
    if (Math.abs(score) < Math.abs(bestScore)) {
      bestScore = score
      best = h
    }
  }
  return Math.min(Math.max(best, MIN_SNOW_LINE), MAX_SNOW_LINE)
}
