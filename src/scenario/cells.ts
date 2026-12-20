/**
 * From the grid's cells to the scenario's tiles (docs/scenario/spec.md, "The map"): grid cell
 * (column c, row r) is tile (width − 1 − c, r), as OpenTTD imports a heightmap counter clockwise.
 */
import type { MapGrid } from '../heightmap/tiles'

/** Map index of the tile for grid cell (`col`, `row`). */
export function cellTile(width: number, col: number, row: number): number {
  return row * width + (width - 1 - col)
}

/** Whether grid cell (`col`, `row`) is an inner tile, inside the void ring. */
export function innerCell(grid: MapGrid, col: number, row: number): boolean {
  return col >= 1 && row >= 1 && col <= grid.width - 2 && row <= grid.height - 2
}
