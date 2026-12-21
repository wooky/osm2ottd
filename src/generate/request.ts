/**
 * What the frontend hands to the conversion step. This is the boundary between the two:
 * the converter should need nothing from the frontend beyond this object.
 */
import type { Orientation } from '../geo/orientation'
import { normalizeLongitudes, type Bounds } from '../geo/mercator'
import { FEATURES, type FeatureId } from '../state/features'
import type { Climate } from '../state/climate'
import type { MapSize } from '../state/mapSize'
import type { SelectionSnapshot } from '../state/url'

export interface GenerateRequest {
  version: 1
  /**
   * The selected area in degrees. West is in [-180, 180); east may exceed 180 when the box
   * crosses the antimeridian.
   */
  bounds: Bounds
  /**
   * The box is a rectangle in Web Mercator, and the map's tiles are evenly spaced in that
   * projection (not in latitude). Tile (x, y) covers the x-th of `width` equal Mercator columns
   * from the west and the y-th of `height` equal Mercator rows from the north.
   */
  projection: 'EPSG:3857'
  map: { width: MapSize; height: MapSize }
  /** Enabled features only, each with its sub-options. Terrain is always generated. */
  features: Partial<Record<FeatureId, Record<string, boolean>>>
  /**
   * Decide sea and land from OSM coastlines (slower, needs the Overpass API) instead of from
   * elevation alone.
   */
  accurateCoastlines: boolean
  /** The year a scenario starts in (OpenTTD's `starting_year`). Only the scenario uses it. */
  startYear: number
  /**
   * How the box lies on OpenTTD's axes, in quarter turns (see `geo/orientation.ts`). Every
   * output follows it.
   */
  orientation: Orientation
  /** The scenario's climate (docs/climate/spec.md). Only the scenario uses it. */
  climate: Climate
  /** Sub-arctic snow coverage in percent. Only the scenario uses it, and only in sub-arctic. */
  snowCoverage: number
}

/** Why a request can't be made yet, or null if it can. */
export function requestProblem(s: SelectionSnapshot): string | null {
  if (!s.bounds) return 'Place the selection box on the map first.'
  return null
}

/** Build the request for a selection. Throws if `requestProblem` reports a problem. */
export function buildGenerateRequest(s: SelectionSnapshot): GenerateRequest {
  const problem = requestProblem(s)
  if (problem || !s.bounds) throw new Error(problem ?? 'Invalid selection.')

  const features: GenerateRequest['features'] = {}
  for (const f of FEATURES) {
    const setting = s.features[f.id]
    if (f.supported && setting.enabled) features[f.id] = { ...setting.options }
  }

  return {
    version: 1,
    bounds: normalizeLongitudes(s.bounds),
    projection: 'EPSG:3857',
    map: { width: s.width, height: s.height },
    features,
    accurateCoastlines: s.accurateCoastlines,
    startYear: s.startYear,
    orientation: s.orientation,
    climate: s.climate,
    snowCoverage: s.snowCoverage,
  }
}
