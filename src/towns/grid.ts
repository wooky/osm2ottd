/**
 * Where OSM points fall on the map's tile grid, and how big a tile is on the ground.
 */
import { latToY, lngToX, yToLat, type Point } from '../geo/mercator'
import type { MapGrid } from '../heightmap/tiles'

/** The Earth's equatorial circumference in metres, as Web Mercator uses it. */
const CIRCUMFERENCE = 40_075_016.686

/**
 * The point at (`lat`, `lon`) in the grid's normalized Mercator space. Overpass gives longitudes
 * in [-180, 180]; the grid's may run past 180 (a box across the antimeridian), so the point is
 * shifted by whole turns to lie in [left, left + 1).
 */
export function gridPoint(grid: MapGrid, lat: number, lon: number): Point {
  const x = lngToX(lon)
  return { x: x - Math.floor(x - grid.rect.left), y: latToY(lat) }
}

/** The index (`row * width + col`) of the tile holding `point`, or -1 outside the box. */
export function tileIndexAt(grid: MapGrid, { x, y }: Point): number {
  const { rect } = grid
  if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return -1
  const col = Math.min(grid.width - 1, Math.floor((x - rect.left) / grid.tileWidth))
  const row = Math.min(grid.height - 1, Math.floor((y - rect.top) / grid.tileHeight))
  return row * grid.width + col
}

/** The side of a tile on the ground, in metres, at the box's middle row. */
export function tileSideMetres(grid: MapGrid): number {
  return Math.sqrt(hectaresPerRow(grid)[Math.floor(grid.height / 2)] * 10_000)
}

/** A distance on the ground in whole tiles of the grid, at least 1. */
export function metresToTiles(grid: MapGrid, metres: number): number {
  return Math.max(1, Math.round(metres / tileSideMetres(grid)))
}

/**
 * The ground area of one tile in each row, in hectares. Web Mercator stretches both directions by
 * 1 / cos(latitude), so tiles shrink towards the poles; the latitude of the row's centre is used.
 */
export function hectaresPerRow(grid: MapGrid): Float64Array {
  const out = new Float64Array(grid.height)
  const square = grid.tileWidth * grid.tileHeight * CIRCUMFERENCE * CIRCUMFERENCE
  for (let row = 0; row < grid.height; row++) {
    const lat = yToLat(grid.rect.top + (row + 0.5) * grid.tileHeight)
    out[row] = (square * Math.cos((lat * Math.PI) / 180) ** 2) / 10_000
  }
  return out
}
