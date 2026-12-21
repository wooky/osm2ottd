/**
 * Map-tile and source-tile geometry for the heightmap pipeline.
 *
 * Everything here is in normalized Web Mercator space (see `geo/mercator.ts`): the map's tiles
 * are equal steps in that space, and so are the pixels of Web Mercator source tiles such as
 * Terrarium. Longitudes stay unwrapped, so a box across the antimeridian has `right > 1`; source
 * tile columns are wrapped back into the world only when a tile is named for download.
 */
import type { Orientation } from '../geo/orientation'
import { toMercator, type MercatorRect, type Point } from '../geo/mercator'
import type { GenerateRequest } from '../generate/request'

/** Pixels along one side of a source tile. */
export const SOURCE_TILE_SIZE = 256

/** The map's tile grid laid over the box. */
export interface MapGrid {
  rect: MercatorRect
  width: number
  height: number
  /** How the grid lies on OpenTTD's axes (see `geo/orientation.ts`). */
  orientation: Orientation
  /** Size of one map tile in normalized Mercator units. */
  tileWidth: number
  tileHeight: number
}

export function mapGrid(
  request: Pick<GenerateRequest, 'bounds' | 'map'> & Partial<Pick<GenerateRequest, 'orientation'>>,
): MapGrid {
  const rect = toMercator(request.bounds)
  const { width, height } = request.map
  return {
    rect,
    width,
    height,
    orientation: request.orientation ?? 0,
    tileWidth: (rect.right - rect.left) / width,
    tileHeight: (rect.bottom - rect.top) / height,
  }
}

/** The Mercator point at the center of map tile (`col`, `row`); col 0 is west, row 0 is north. */
export function tileCenter(grid: MapGrid, col: number, row: number): Point {
  return {
    x: grid.rect.left + (col + 0.5) * grid.tileWidth,
    y: grid.rect.top + (row + 0.5) * grid.tileHeight,
  }
}

/** Size of one source-tile pixel at `zoom`, in normalized Mercator units. */
export function sourcePixelSize(zoom: number): number {
  return 1 / (SOURCE_TILE_SIZE * 2 ** zoom)
}

/**
 * The lowest zoom whose pixels are no larger than one map tile, capped at `maxZoom`.
 * Uses the smaller side of a map tile, so neither direction is undersampled.
 */
export function elevationZoom(grid: MapGrid, maxZoom: number): number {
  const tile = Math.min(grid.tileWidth, grid.tileHeight)
  // A tiny tolerance keeps an exact power-of-two match from tipping to the next zoom.
  const limit = tile * (1 + 1e-9)
  let zoom = 0
  while (zoom < maxZoom && sourcePixelSize(zoom) > limit) zoom++
  return zoom
}

/** A source tile to download. */
export interface SourceTile {
  z: number
  /** Column wrapped into [0, 2^z), for the download URL. */
  x: number
  y: number
  /**
   * Unwrapped column, for placing the tile: its west edge is at Mercator x = column / 2^z,
   * which may be ≥ 1 for a box across the antimeridian.
   */
  column: number
}

/**
 * The source tiles at `zoom` that cover `rect`, grown by `marginPx` source pixels on every side
 * (bilinear sampling near the box edge needs the next pixel out). Rows are clamped to the world;
 * columns wrap. Ordered north to south, then west to east, so callers get a stable order.
 */
export function coveringTiles(rect: MercatorRect, zoom: number, marginPx = 0): SourceTile[] {
  const n = 2 ** zoom
  const margin = marginPx * sourcePixelSize(zoom)
  // Shrink the far edges by a hair, so a box ending exactly on a tile edge doesn't pull in
  // the next tile.
  const eps = 1e-12
  const firstCol = Math.floor((rect.left - margin) * n)
  const lastCol = Math.floor((rect.right + margin - eps) * n)
  const firstRow = Math.max(0, Math.floor((rect.top - margin) * n))
  const lastRow = Math.min(n - 1, Math.floor((rect.bottom + margin - eps) * n))

  const tiles: SourceTile[] = []
  for (let y = firstRow; y <= lastRow; y++) {
    for (let column = firstCol; column <= lastCol; column++) {
      tiles.push({ z: zoom, x: ((column % n) + n) % n, y, column })
    }
  }
  return tiles
}

/** Shorthand for the box's grid and covering tiles at the elevation zoom. */
export function planElevationTiles(
  request: Pick<GenerateRequest, 'bounds' | 'map'>,
  maxZoom: number,
): { grid: MapGrid; zoom: number; tiles: SourceTile[] } {
  const grid = mapGrid(request)
  const zoom = elevationZoom(grid, maxZoom)
  // At the zoom cap, pixels are larger than tiles and are sampled bilinearly: keep one pixel
  // of margin so tile centers near the box edge have neighbours on both sides.
  const marginPx = sourcePixelSize(zoom) > Math.min(grid.tileWidth, grid.tileHeight) ? 1 : 0
  return { grid, zoom, tiles: coveringTiles(grid.rect, zoom, marginPx) }
}
