import { DEFAULT_START_YEAR, isStartYear } from './startYear'
import {
  DEFAULT_CLIMATE,
  DEFAULT_SNOW_COVERAGE,
  isAvailableClimate,
  isSnowCoverage,
  type Climate,
} from './climate'
import { DEFAULT_ORIENTATION, rotated, type Orientation } from '../geo/orientation'
import { createContext } from 'svelte'
import { realWorldSize } from '../geo/measure'
import type { Bounds, LatLng } from '../geo/mercator'
import {
  centerOn,
  DEFAULT_MIN_WIDTH,
  initialBounds,
  resizeKeepingAspect,
  setDimensions,
  type Handle,
} from '../geo/selection'
import { defaultFeatures, featureDef, type FeatureId, type FeatureSettings } from './features'
import { DEFAULT_MAP_SIZE, type MapSize } from './mapSize'
import type { RestoredSelection, SelectionSnapshot } from './url'

export interface DisplayOptions {
  grid: boolean
}

/**
 * The single source of truth for what the user has selected. The map overlay and the
 * configuration bar both read from it and change it only through these methods.
 */
export class Selection {
  /** Null until the map reports its viewport and `initialize` places the box. */
  bounds = $state<Bounds | null>(null)
  width = $state<MapSize>(DEFAULT_MAP_SIZE)
  height = $state<MapSize>(DEFAULT_MAP_SIZE)
  features = $state<FeatureSettings>(defaultFeatures())
  display = $state<DisplayOptions>({ grid: true })
  /** Decide sea and land from OSM coastlines: slower, but right for polders and low coasts. */
  accurateCoastlines = $state(false)
  /** The year a scenario starts in. */
  startYear = $state(DEFAULT_START_YEAR)
  /** How the box lies on OpenTTD's axes: quarter turns (see `geo/orientation.ts`). */
  orientation = $state<Orientation>(DEFAULT_ORIENTATION)
  /** The scenario's climate. */
  climate = $state<Climate>(DEFAULT_CLIMATE)
  /** Sub-arctic snow coverage in percent, kept whatever the climate. */
  snowCoverage = $state(DEFAULT_SNOW_COVERAGE)

  /** Box width / height, equal to tiles wide / tiles high. */
  aspect = $derived(this.width / this.height)
  size = $derived(this.bounds ? realWorldSize(this.bounds, this.width, this.height) : null)

  /** Plain copy of what the URL stores. Reading it tracks every part it copies. */
  get snapshot(): SelectionSnapshot {
    return $state.snapshot({
      bounds: this.bounds,
      width: this.width,
      height: this.height,
      features: this.features,
      accurateCoastlines: this.accurateCoastlines,
      startYear: this.startYear,
      orientation: this.orientation,
      climate: this.climate,
      snowCoverage: this.snowCoverage,
    })
  }

  /**
   * Apply a selection read from the URL. A restored box is reshaped to the map's aspect
   * (keeping its center and area), since a hand-edited URL may not match exactly.
   */
  restore(r: RestoredSelection): void {
    if (r.width && r.height) {
      this.width = r.width
      this.height = r.height
    }
    if (r.features) this.features = r.features
    if (r.accurateCoastlines !== undefined) this.accurateCoastlines = r.accurateCoastlines
    if (r.startYear !== undefined) this.startYear = r.startYear
    if (r.orientation !== undefined) this.orientation = r.orientation
    if (r.climate !== undefined) this.setClimate(r.climate)
    if (r.snowCoverage !== undefined) this.setSnowCoverage(r.snowCoverage)
    if (r.bounds) this.bounds = setDimensions(r.bounds, this.width, this.height)
  }

  /** Place the box in the middle of `view`, unless it has already been placed. */
  initialize(view: Bounds): void {
    if (!this.bounds) this.placeIn(view)
  }

  /** Place the box in the middle of `view`, replacing its current position and size. */
  placeIn(view: Bounds): void {
    this.bounds = initialBounds(view, this.aspect)
  }

  moveTo(center: LatLng): void {
    if (this.bounds) this.bounds = centerOn(this.bounds, center)
  }

  resize(handle: Handle, drag: LatLng, minWidth = DEFAULT_MIN_WIDTH): void {
    if (this.bounds) {
      this.bounds = resizeKeepingAspect(this.bounds, handle, drag, this.aspect, minWidth)
    }
  }

  setDimensions(width: MapSize, height: MapSize): void {
    this.width = width
    this.height = height
    if (this.bounds) this.bounds = setDimensions(this.bounds, width, height)
  }

  /** Turn a feature on or off. Features the converter doesn't support stay off. */
  toggleFeature(id: FeatureId): void {
    if (featureDef(id).supported) this.features[id].enabled = !this.features[id].enabled
  }

  setFeatureOption(id: FeatureId, option: string, value: boolean): void {
    this.features[id].options[option] = value
  }

  /** Turn OpenTTD's axes a further 90° clockwise on the map. */
  rotate(): void {
    this.orientation = rotated(this.orientation)
  }

  /** Years outside OpenTTD's range are ignored. */
  setStartYear(year: number): void {
    if (isStartYear(year)) this.startYear = year
  }

  /** Climates the scenario can't build yet are ignored. */
  setClimate(climate: Climate): void {
    if (isAvailableClimate(climate)) this.climate = climate
  }

  /** Values other than 0 to 100 in steps of 10 are ignored. */
  setSnowCoverage(percent: number): void {
    if (isSnowCoverage(percent)) this.snowCoverage = percent
  }

  setAccurateCoastlines(on: boolean): void {
    this.accurateCoastlines = on
  }

  setGrid(on: boolean): void {
    this.display.grid = on
  }
}

export const [getSelection, setSelection] = createContext<Selection>()
