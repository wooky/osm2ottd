/**
 * From the grid's cells to the scenario's tiles (docs/scenario/spec.md, "The map"): grid cell
 * (column c, row r) is the tile the grid's orientation puts it on (`geo/orientation.ts`); in the
 * default orientation that is tile (width − 1 − c, r), as OpenTTD imports a heightmap counter
 * clockwise.
 */
import { cellToTile, orientedSize, tileToCell } from '../geo/orientation'
import type { MapGrid } from '../heightmap/tiles'

type Grid = Pick<MapGrid, 'width' | 'height' | 'orientation'>

/** Map index of the tile for grid cell (`col`, `row`). */
export function cellTile(grid: Grid, col: number, row: number): number {
  const { width, height, orientation } = grid
  const { x, y } = cellToTile(col, row, width, height, orientation)
  return y * orientedSize(width, height, orientation).sizeX + x
}

/** The grid cell of the tile with map index `i`. */
export function tileCell(grid: Grid, i: number): { col: number; row: number } {
  const { width, height, orientation } = grid
  const { sizeX } = orientedSize(width, height, orientation)
  const { c, r } = tileToCell(i % sizeX, Math.floor(i / sizeX), width, height, orientation)
  return { col: c, row: r }
}

/** Whether grid cell (`col`, `row`) is an inner tile, inside the void ring. */
export function innerCell(grid: MapGrid, col: number, row: number): boolean {
  return col >= 1 && row >= 1 && col <= grid.width - 2 && row <= grid.height - 2
}
