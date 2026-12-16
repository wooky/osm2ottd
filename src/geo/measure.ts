import type { Bounds } from './mercator'

/** Mean Earth radius in metres. */
const EARTH_RADIUS = 6_371_008.8
const DEG = Math.PI / 180

export interface RealWorldSize {
  /** East–west extent along the box's middle latitude, in metres. */
  widthM: number
  /** North–south extent, in metres. */
  heightM: number
  /** Side of one OpenTTD tile in metres (geometric mean of the two axes). */
  metresPerTile: number
}

/**
 * Approximate ground size of the box and of one tile. East–west distance shrinks with latitude,
 * so it is measured at the middle latitude; over very tall boxes this is an average, not exact.
 */
export function realWorldSize(bounds: Bounds, tilesWide: number, tilesHigh: number): RealWorldSize {
  const midLat = ((bounds.north + bounds.south) / 2) * DEG
  const widthM = EARTH_RADIUS * Math.cos(midLat) * (bounds.east - bounds.west) * DEG
  const heightM = EARTH_RADIUS * (bounds.north - bounds.south) * DEG
  const metresPerTile = Math.sqrt((widthM / tilesWide) * (heightM / tilesHigh))
  return { widthM, heightM, metresPerTile }
}
