/**
 * The scenario's size check (docs/scenario/spec.md, "User interface", "Large downloads"): every
 * download the request needs, estimated from counts before any of it starts, and one question
 * for all of it when the total is large.
 *
 * Sizes per element are Overpass JSON as served (pretty-printed), from the spec's measurements on
 * the Utrecht box and the samples' downloads (December 2026).
 */
import { CONFIRM_ABOVE_MB, type TownEstimate } from '../towns/sources/overpass'
import type { ScenarioCounts } from './sources/overpass'

/** A main road with its nodes and geometry (`out body geom`). */
export const BYTES_PER_ROAD = 930
/** A water area's id and bounding box (`out ids bb`). */
export const BYTES_PER_WATER_BOX = 160
/** A river or canal line with its geometry. */
export const BYTES_PER_RIVER_LINE = 1200
/** A water area large enough to show, with its geometry (`out body geom`). */
export const BYTES_PER_WATER_AREA = 3300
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

/**
 * The share of water areas at least a tile across, whose geometry is downloaded: 18% on 156 m
 * tiles and 75% on 20 m tiles around Utrecht, in between linearly.
 */
export function largeWaterShare(tileMetres: number): number {
  const t = (156 - tileMetres) / (156 - 20)
  return Math.min(0.75, Math.max(0.18, 0.18 + t * (0.75 - 0.18)))
}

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
  /** Everything, with the towns sized from buildings. */
  totalMegabytes: number
}

export function scenarioEstimate(
  counts: ScenarioCounts,
  towns: TownEstimate | null,
  tileMetres: number,
): ScenarioEstimate {
  const mb = (bytes: number) => bytes / 1e6
  const roadsMegabytes = mb(counts.roads * BYTES_PER_ROAD)
  const waterMegabytes = mb(
    counts.waterAreas * BYTES_PER_WATER_BOX +
      counts.waterAreas * largeWaterShare(tileMetres) * BYTES_PER_WATER_AREA +
      counts.riverLines * BYTES_PER_RIVER_LINE,
  )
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
