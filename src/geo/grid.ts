import { toMercator, xToLng, yToLat, type Bounds, type LatLng } from './mercator'

/** Grid lines closer together than this on screen are replaced by a coarser step. */
export const MIN_GRID_SPACING_PX = 8

/**
 * The smallest power-of-two tile step whose grid lines are at least `minSpacingPx` apart.
 *
 * `tilesAcross` is the map size along one axis (a power of two), `pixelsAcross` the box's
 * on-screen size along the same axis. Returns `tilesAcross` when even one cell is too small,
 * which means no inner lines are drawn.
 */
export function gridStep(
  tilesAcross: number,
  pixelsAcross: number,
  minSpacingPx = MIN_GRID_SPACING_PX,
): number {
  const pxPerTile = pixelsAcross / tilesAcross
  let step = 1
  while (step < tilesAcross && step * pxPerTile < minSpacingPx) step *= 2
  return step
}

/** On-screen width of the box in pixels at a Leaflet/Web Mercator zoom level. */
export function widthInPixels(bounds: Bounds, zoom: number): number {
  return ((bounds.east - bounds.west) / 360) * 256 * 2 ** zoom
}

/**
 * Inner grid lines every `step` tiles, as two-point segments. The box edges are not included.
 * Lines are evenly spaced in Mercator space, so they are evenly spaced on screen even though
 * the horizontal lines are not evenly spaced in latitude.
 */
export function gridLines(
  bounds: Bounds,
  tilesWide: number,
  tilesHigh: number,
  step: number,
): LatLng[][] {
  const r = toMercator(bounds)
  const tileW = (r.right - r.left) / tilesWide
  const tileH = (r.bottom - r.top) / tilesHigh
  const lines: LatLng[][] = []
  for (let i = step; i < tilesWide; i += step) {
    const lng = xToLng(r.left + i * tileW)
    lines.push([
      { lat: bounds.north, lng },
      { lat: bounds.south, lng },
    ])
  }
  for (let j = step; j < tilesHigh; j += step) {
    const lat = yToLat(r.top + j * tileH)
    lines.push([
      { lat, lng: bounds.west },
      { lat, lng: bounds.east },
    ])
  }
  return lines
}
