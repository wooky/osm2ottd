/**
 * The selection as URL query parameters, so a selection can be bookmarked or shared.
 *
 *   box=west,south,east,north   degrees, 5 decimals (~1 m); west normalized to [-180, 180),
 *                               so a box across the antimeridian has east > 180
 *   size=512x256                map width × height in tiles
 *   features=towns,roads,water  enabled features (empty value = none)
 *   detail=towns.includeVillages  sub-options that are on (empty value = none)
 *   coastlines=accurate         OSM coastlines for sea and land (`fast`: elevation only)
 *   year=1950                   the year a scenario starts in
 *   turn=1                      the map's orientation: quarter turns of OpenTTD's axes (1–3;
 *                               left out at 0)
 *   climate=arctic              the scenario's climate (left out for temperate)
 *   snow=40                     sub-arctic snow coverage in percent (left out at 40)
 *
 * Decoding is forgiving: each parameter that is missing or invalid is simply left out, and
 * the app falls back to its defaults for that part.
 */
import { MAX_LAT, normalizeLongitudes, type Bounds } from '../geo/mercator'
import { defaultFeatures, featureDef, FEATURES, type FeatureSettings } from './features'
import { isMapSize, type MapSize } from './mapSize'
import { isStartYear } from './startYear'
import { isOrientation, type Orientation } from '../geo/orientation'
import {
  DEFAULT_CLIMATE,
  DEFAULT_SNOW_COVERAGE,
  isClimate,
  isSnowCoverage,
  type Climate,
} from './climate'

export interface SelectionSnapshot {
  bounds: Bounds | null
  width: MapSize
  height: MapSize
  features: FeatureSettings
  /** Decide sea and land from OSM coastlines (slower) instead of elevation alone. */
  accurateCoastlines: boolean
  /** The year a scenario starts in. */
  startYear: number
  /** How the box lies on OpenTTD's axes (see `geo/orientation.ts`). */
  orientation: Orientation
  /** The scenario's climate. */
  climate: Climate
  /** Sub-arctic snow coverage in percent. */
  snowCoverage: number
}

export type RestoredSelection = Partial<
  Pick<
    SelectionSnapshot,
    | 'width'
    | 'height'
    | 'features'
    | 'accurateCoastlines'
    | 'startYear'
    | 'orientation'
    | 'climate'
    | 'snowCoverage'
  >
> & {
  bounds?: Bounds
}

const PARAMS = [
  'box',
  'size',
  'features',
  'detail',
  'coastlines',
  'ottd',
  'year',
  'turn',
  'climate',
  'snow',
] as const
const DECIMALS = 5

const round = (n: number) => Number(n.toFixed(DECIMALS))

/** Write the selection into `params`, replacing only this app's parameters. */
export function encodeSelection(s: SelectionSnapshot, params = new URLSearchParams()) {
  for (const p of PARAMS) params.delete(p)

  if (s.bounds) {
    const b = normalizeLongitudes(s.bounds)
    params.set('box', [b.west, b.south, b.east, b.north].map(round).join(','))
  }
  params.set('size', `${s.width}x${s.height}`)

  const enabled = FEATURES.filter((f) => s.features[f.id].enabled).map((f) => f.id)
  params.set('features', enabled.join(','))

  const detail = FEATURES.flatMap((f) =>
    f.options.filter((o) => s.features[f.id].options[o.id]).map((o) => `${f.id}.${o.id}`),
  )
  params.set('detail', detail.join(','))
  params.set('coastlines', s.accurateCoastlines ? 'accurate' : 'fast')
  params.set('year', String(s.startYear))
  if (s.orientation !== 0) params.set('turn', String(s.orientation))
  if (s.climate !== DEFAULT_CLIMATE) params.set('climate', s.climate)
  if (s.snowCoverage !== DEFAULT_SNOW_COVERAGE) params.set('snow', String(s.snowCoverage))
  return params
}

export function decodeClimate(value: string | null): Climate | undefined {
  return isClimate(value) ? value : undefined
}

export function decodeSnowCoverage(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return isSnowCoverage(n) ? n : undefined
}

export function decodeOrientation(value: string | null): Orientation | undefined {
  if (value === null || !/^\d$/.test(value)) return undefined
  const n = Number(value)
  return isOrientation(n) ? n : undefined
}

export function decodeStartYear(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return isStartYear(n) ? n : undefined
}

export function decodeCoastlines(value: string | null): boolean | undefined {
  if (value === 'accurate') return true
  if (value === 'fast') return false
  return undefined
}

export function decodeBox(value: string | null): Bounds | undefined {
  if (value === null) return undefined
  const parts = value.split(',')
  if (parts.length !== 4 || parts.some((p) => p.trim() === '')) return undefined
  const [west, south, east, north] = parts.map(Number)
  if (![west, south, east, north].every(Number.isFinite)) return undefined
  const clampLat = (lat: number) => Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))
  const b = { west, east, south: clampLat(south), north: clampLat(north) }
  if (!(b.north > b.south) || !(b.east > b.west) || b.east - b.west > 360) return undefined
  return normalizeLongitudes(b)
}

export function decodeSize(value: string | null): { width: MapSize; height: MapSize } | undefined {
  const match = value?.match(/^(\d+)x(\d+)$/)
  if (!match) return undefined
  const [width, height] = [Number(match[1]), Number(match[2])]
  return isMapSize(width) && isMapSize(height) ? { width, height } : undefined
}

function list(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

export function decodeFeatures(
  featuresValue: string | null,
  detailValue: string | null,
): FeatureSettings | undefined {
  if (featuresValue === null && detailValue === null) return undefined
  const features = defaultFeatures()

  if (featuresValue !== null) {
    const enabled = new Set(list(featuresValue))
    for (const f of FEATURES) {
      features[f.id].enabled = featureDef(f.id).supported && enabled.has(f.id)
    }
  }
  if (detailValue !== null) {
    const on = new Set(list(detailValue))
    for (const f of FEATURES) {
      for (const o of f.options) features[f.id].options[o.id] = on.has(`${f.id}.${o.id}`)
    }
  }
  return features
}

/** Read whatever valid selection parts `params` contains. */
export function decodeSelection(params: URLSearchParams): RestoredSelection {
  const restored: RestoredSelection = {}
  const bounds = decodeBox(params.get('box'))
  if (bounds) restored.bounds = bounds
  const size = decodeSize(params.get('size'))
  if (size) Object.assign(restored, size)
  const features = decodeFeatures(params.get('features'), params.get('detail'))
  if (features) restored.features = features
  const coastlines = decodeCoastlines(params.get('coastlines'))
  if (coastlines !== undefined) restored.accurateCoastlines = coastlines
  const startYear = decodeStartYear(params.get('year'))
  if (startYear !== undefined) restored.startYear = startYear
  const orientation = decodeOrientation(params.get('turn'))
  if (orientation !== undefined) restored.orientation = orientation
  const climate = decodeClimate(params.get('climate'))
  if (climate !== undefined) restored.climate = climate
  const snowCoverage = decodeSnowCoverage(params.get('snow'))
  if (snowCoverage !== undefined) restored.snowCoverage = snowCoverage
  return restored
}
