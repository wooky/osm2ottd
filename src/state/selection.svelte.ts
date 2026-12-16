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

  /** Box width / height, equal to tiles wide / tiles high. */
  aspect = $derived(this.width / this.height)
  size = $derived(this.bounds ? realWorldSize(this.bounds, this.width, this.height) : null)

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

  setGrid(on: boolean): void {
    this.display.grid = on
  }
}

export const [getSelection, setSelection] = createContext<Selection>()
