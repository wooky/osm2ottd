/**
 * The scenario's size check (docs/scenario/spec.md, "User interface", "Large downloads"): every
 * download the request needs, estimated from counts before any of it starts, and one question
 * for all of it when the total is large.
 *
 * Sizes per element are Overpass JSON as served (pretty-printed), from the spec's measurements on
 * the Utrecht box and the samples' downloads (December 2026).
 */
import { CONFIRM_ABOVE_MB, type TownEstimate } from '../towns/sources/overpass'
import { noCounts, type ScenarioCounts, type ScenarioDownload } from './sources/overpass'

/** A main road with its nodes and geometry (`out body geom`). */
export const BYTES_PER_ROAD = 930
/**
 * A water element with its geometry: river lines (measured 1,200 bytes), areas large enough to
 * show (3,300) and the many small ponds, now downloaded whatever the map size. Not yet measured
 * for the mix (caching plan, Phase 8).
 */
export const BYTES_PER_WATER_ELEMENT = 1500
/** A forest area with its geometry (`out body geom`). */
export const BYTES_PER_FOREST = 1700
/** A desert, mangrove or swamp area with its geometry: not measured, taken as a forest's. */
export const BYTES_PER_ZONE_AREA = BYTES_PER_FOREST
/**
 * An industries element: mostly farmland and meadow areas with their geometry, besides works,
 * mines and points. Measured on the samples (industries plan, Phase 8): 670 to 980 bytes around
 * Hong Kong and Las Vegas, 1,700 around Utrecht, 2,800 around Innsbruck and 23,000 around Cluj,
 * whose farmland is a few huge areas; 2,000 keeps the common case a little over.
 */
export const BYTES_PER_INDUSTRY_ELEMENT = 2000

export interface ScenarioEstimate {
  /** The town download's estimate, when towns are on and the box has places. */
  towns: TownEstimate | null
  roadsMegabytes: number
  waterMegabytes: number
  forestsMegabytes: number
  /** The desert and rainforest areas (sub-tropical). */
  zonesMegabytes: number
  /** The industrial sites and farmland. */
  industriesMegabytes: number
  /** Everything to download, with the towns sized from buildings. */
  totalMegabytes: number
  /** What the cache already holds of everything, towns included. */
  cachedMegabytes: number
  /** What the cache holds of each download besides the towns'. */
  cachedByDownload: Record<ScenarioDownload, number>
}

/**
 * The size check from the counts of what is to download, the bytes already cached (by download)
 * and the town estimate.
 */
export function scenarioEstimate(
  counts: ScenarioCounts,
  towns: TownEstimate | null,
  cachedBytes: ScenarioCounts = noCounts(),
): ScenarioEstimate {
  const mb = (bytes: number) => bytes / 1e6
  const roadsMegabytes = mb(counts.roads * BYTES_PER_ROAD)
  const waterMegabytes = mb(counts.water * BYTES_PER_WATER_ELEMENT)
  const forestsMegabytes = mb(counts.forests * BYTES_PER_FOREST)
  const zonesMegabytes = mb(counts.zones * BYTES_PER_ZONE_AREA)
  const industriesMegabytes = mb(counts.industries * BYTES_PER_INDUSTRY_ELEMENT)
  return {
    towns,
    roadsMegabytes,
    waterMegabytes,
    forestsMegabytes,
    zonesMegabytes,
    industriesMegabytes,
    totalMegabytes:
      roadsMegabytes +
      waterMegabytes +
      forestsMegabytes +
      zonesMegabytes +
      industriesMegabytes +
      (towns?.buildingMegabytes ?? 0),
    cachedMegabytes:
      mb(Object.values(cachedBytes).reduce((a, b) => a + b, 0)) +
      (towns?.buildingCachedMegabytes ?? 0),
    cachedByDownload: {
      roads: mb(cachedBytes.roads),
      water: mb(cachedBytes.water),
      forests: mb(cachedBytes.forests),
      zones: mb(cachedBytes.zones),
      industries: mb(cachedBytes.industries),
    },
  }
}

/** Whether to ask the player before downloading: over 100 MB in all. */
export function needsQuestion(estimate: ScenarioEstimate): boolean {
  return estimate.totalMegabytes > CONFIRM_ABOVE_MB
}

/** Whether to offer the town JSON's lighter choices: the buildings are most of the download. */
export function offersLighterTowns(estimate: ScenarioEstimate): boolean {
  return (estimate.towns?.buildingMegabytes ?? 0) > estimate.totalMegabytes / 2
}
