/**
 * Dry regions (docs/climate/spec.md, "Dry regions"): where the real climate is a desert, open land
 * that OSM doesn't map as green is desert too. The climate comes from the Köppen–Geiger map for
 * 1991–2020 (Beck et al. 2023, CC BY 4.0), reduced by `npm run aridity` to a grid of 0.1° cells
 * holding the share of each cell's land that is a desert climate (`BWh` or `BWk`).
 */
import { decodePngPixels } from '../heightmap/png'
import type { MapGrid } from '../heightmap/tiles'
import type { Bounds } from '../geo/mercator'
import { yToLat, xToLng } from '../geo/mercator'
import { cellTile } from './cells'
import { DRY_SHARE } from './tuning'

export const ARIDITY_ATTRIBUTION = 'Climate zones: Beck et al. 2023, CC BY 4.0'

/**
 * Cells of equal size in degrees, row 0 along the north pole, column 0 from 180° W; each holds
 * the share 0–255. Sea cells hold their neighbouring land's share, so coasts keep it.
 */
export interface AridityGrid {
  width: number
  height: number
  share: Uint8Array
}

/** The grid from its grey PNG. */
export function decodeAridity(png: Uint8Array): AridityGrid {
  const { width, height, channels, pixels } = decodePngPixels(png)
  if (channels !== 1) throw new Error('The aridity grid must be a grey PNG')
  if (width !== 2 * height) throw new Error(`The aridity grid must span 360° × 180°`)
  return { width, height, share: pixels }
}

/** Column and row of a place, in cells, measured from cell centres (fractional). */
function cellAt(grid: AridityGrid, lat: number, lon: number): { fc: number; fr: number } {
  return {
    fc: ((lon + 180) / 360) * grid.width - 0.5,
    fr: ((90 - lat) / 180) * grid.height - 0.5,
  }
}

const wrap = (c: number, n: number) => ((c % n) + n) % n
const clamp = (r: number, n: number) => Math.max(0, Math.min(n - 1, r))

/**
 * The desert-climate share (0–1) at a place, between the four nearest cell centres. Longitudes
 * wrap round the antimeridian; beyond the first and last rows' centres the rows hold.
 */
export function dryShare(grid: AridityGrid, lat: number, lon: number): number {
  const { width, height, share } = grid
  const { fc, fr } = cellAt(grid, lat, lon)
  const c0 = Math.floor(fc)
  const r0 = Math.floor(fr)
  const tx = fc - c0
  const ty = fr - r0
  const [ca, cb] = [wrap(c0, width), wrap(c0 + 1, width)]
  const [ra, rb] = [clamp(r0, height), clamp(r0 + 1, height)]
  const top = share[ra * width + ca] * (1 - tx) + share[ra * width + cb] * tx
  const bottom = share[rb * width + ca] * (1 - tx) + share[rb * width + cb] * tx
  return (top * (1 - ty) + bottom * ty) / 255
}

/**
 * The map's dry tiles: 1 where the share at the tile's centre is at least `DRY_SHARE`, by map
 * index, turned with the grid's orientation like every other mask.
 */
export function dryTiles(grid: AridityGrid, map: MapGrid): Uint8Array {
  const { rect, width, height, tileWidth, tileHeight } = map
  const mask = new Uint8Array(width * height)
  const lats = Array.from({ length: height }, (_, r) => yToLat(rect.top + (r + 0.5) * tileHeight))
  const lons = Array.from({ length: width }, (_, c) => xToLng(rect.left + (c + 0.5) * tileWidth))
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      if (dryShare(grid, lats[r], lons[c]) >= DRY_SHARE) mask[cellTile(map, c, r)] = 1
    }
  }
  return mask
}

/**
 * Whether any place in the box can have a share above 0: some cell the box's places interpolate
 * from holds one. This decides whether the green areas are downloaded.
 */
export function touchesDry(grid: AridityGrid, box: Bounds): boolean {
  const { width, height, share } = grid
  const nw = cellAt(grid, box.north, box.west)
  const se = cellAt(grid, box.south, box.east)
  const [r0, r1] = [clamp(Math.floor(nw.fr), height), clamp(Math.floor(se.fr) + 1, height)]
  const [c0, c1] = [Math.floor(nw.fc), Math.floor(se.fc) + 1]
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= Math.min(c1, c0 + width - 1); c++) {
      if (share[r * width + wrap(c, width)] > 0) return true
    }
  }
  return false
}
