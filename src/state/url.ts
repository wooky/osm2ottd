/**
 * The selection as URL query parameters, so a selection can be bookmarked or shared.
 *
 *   box=west,south,east,north   degrees, 5 decimals (~1 m); west normalized to [-180, 180),
 *                               so a box across the antimeridian has east > 180
 *   size=512x256                map width × height in tiles
 *   features=towns,roads,water  enabled features (empty value = none)
 *   detail=towns.includeVillages  sub-options that are on (empty value = none)
 *   coastlines=accurate         OSM coastlines for sea and land (`fast`: elevation only)
 *   ottd=15                     the OpenTTD version the files are made for (15 or 16)
 *   year=1950                   the year a scenario starts in
 *
 * Decoding is forgiving: each parameter that is missing or invalid is simply left out, and
 * the app falls back to its defaults for that part.
 */
import { MAX_LAT, normalizeLongitudes, type Bounds } from '../geo/mercator'
import { defaultFeatures, featureDef, FEATURES, type FeatureSettings } from './features'
import { isMapSize, type MapSize } from './mapSize'
import { isOpenTTDVersion, type OpenTTDVersion } from './openttd'
import { isStartYear } from './startYear'

export interface SelectionSnapshot {
  bounds: Bounds | null
  width: MapSize
  height: MapSize
  features: FeatureSettings
  /** Decide sea and land from OSM coastlines (slower) instead of elevation alone. */
  accurateCoastlines: boolean
  /** The OpenTTD version the files are made for. */
  openttd: OpenTTDVersion
  /** The year a scenario starts in. */
  startYear: number
}

export type RestoredSelection = Partial<
  Pick<
    SelectionSnapshot,
    'width' | 'height' | 'features' | 'accurateCoastlines' | 'openttd' | 'startYear'
  >
> & {
  bounds?: Bounds
}

const PARAMS = ['box', 'size', 'features', 'detail', 'coastlines', 'ottd', 'year'] as const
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
  params.set('ottd', String(s.openttd))
  params.set('year', String(s.startYear))
  return params
}

export function decodeOpenTTD(value: string | null): OpenTTDVersion | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return isOpenTTDVersion(n) ? n : undefined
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
  const openttd = decodeOpenTTD(params.get('ottd'))
  if (openttd !== undefined) restored.openttd = openttd
  const startYear = decodeStartYear(params.get('year'))
  if (startYear !== undefined) restored.startYear = startYear
  return restored
}
