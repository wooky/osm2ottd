/**
 * The scenario's size check (docs/scenario/spec.md, "User interface", "Large downloads"): every
 * download the request needs, estimated from counts before any of it starts, and one question
 * for all of it when the total is large.
 *
 * Sizes per element are Overpass JSON as served (pretty-printed) for whole cells, measured by
 * `npm run cachecheck` on the five sample regions at 1024 tiles (caching plan, Phase 8, December
 * 2026): all the bytes downloaded over all the elements counted, so a few huge areas (Cluj's
 * forests and farmland) don't sway them. An element in two cells is counted, and downloaded, twice.
 */
import { CONFIRM_ABOVE_MB, type TownEstimate } from '../towns/sources/overpass'
import { noCounts, type ScenarioCounts, type ScenarioDownload } from './sources/overpass'

/** A road with its nodes and geometry (`out body geom`): 46.3 MB over the regions' roads. */
export const BYTES_PER_ROAD = 1000
/**
 * A water element with its geometry: river lines, lakes and the many small ponds, downloaded
 * whatever the map size. Measured 2,600 bytes (131 MB); Utrecht's polder water 2,500, Cluj's few
 * large areas 8,900.
 */
export const BYTES_PER_WATER_ELEMENT = 2600
/** A forest area with its geometry: 2,000 bytes (157 MB); Cluj's few huge ones 25,000. */
export const BYTES_PER_FOREST = 2000
/**
 * A desert, bare rock, scree, mangrove or swamp area with its geometry: 3,800 bytes (39 MB),
 * from 1,500 around Hong Kong to 5,500 around Las Vegas.
 */
export const BYTES_PER_ZONE_AREA = 3800
/**
 * A green area (farmland, grass, park, grassland) with its geometry, downloaded where the box
 * touches a dry region: 1,784 bytes over Las Vegas's 10,656 areas (19 MB; climate plan, Phase 12),
 * most of them small lawns, pitches and gardens.
 */
export const BYTES_PER_GREEN_AREA = 1800
/**
 * An industries element: mostly farmland and meadow areas with their geometry, besides works,
 * mines and points: 2,200 bytes (117 MB), from 760 around Hong Kong to 22,000 around Cluj,
 * whose farmland is a few huge areas.
 */
export const BYTES_PER_INDUSTRY_ELEMENT = 2200

export interface ScenarioEstimate {
  /** The town download's estimate, when towns are on and the box has places. */
  towns: TownEstimate | null
  roadsMegabytes: number
  waterMegabytes: number
  forestsMegabytes: number
  /** The desert and rainforest areas (sub-tropical). */
  zonesMegabytes: number
  /** The green areas (where the box touches a dry region). */
  greenMegabytes: number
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
  const greenMegabytes = mb(counts.green * BYTES_PER_GREEN_AREA)
  const industriesMegabytes = mb(counts.industries * BYTES_PER_INDUSTRY_ELEMENT)
  return {
    towns,
    roadsMegabytes,
    waterMegabytes,
    forestsMegabytes,
    zonesMegabytes,
    greenMegabytes,
    industriesMegabytes,
    totalMegabytes:
      roadsMegabytes +
      waterMegabytes +
      forestsMegabytes +
      zonesMegabytes +
      greenMegabytes +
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
      green: mb(cachedBytes.green),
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
