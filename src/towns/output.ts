/**
 * The town file: OpenTTD's town data JSON (docs/towns/spec.md, "Output").
 */
import { cellToTile, orientedSize } from '../geo/orientation'
import { heightmapFileName } from '../heightmap/pipeline'
import type { MapGrid } from '../heightmap/tiles'
import type { Town } from './choose'

/**
 * The `x` and `y` that make OpenTTD found a town on heightmap pixel (`col`, `row`). The heightmap
 * is loaded counter clockwise, turned for the grid's orientation, so the town is aimed at the tile
 * the orientation puts the cell on (`geo/orientation.ts`); OpenTTD finds tile
 * ((1 − y) × MaxX, x × MaxY), rounding down, on its `sizeX × sizeY` map. The half-tile offsets aim
 * at the middle of the tile.
 */
export function townCoordinates(
  col: number,
  row: number,
  grid: Pick<MapGrid, 'width' | 'height'> & Partial<Pick<MapGrid, 'orientation'>>,
): { x: number; y: number } {
  const q = grid.orientation ?? 0
  const tile = cellToTile(col, row, grid.width, grid.height, q)
  const { sizeX, sizeY } = orientedSize(grid.width, grid.height, q)
  return { x: (tile.y + 0.5) / (sizeY - 1), y: (sizeX - 1.5 - tile.x) / (sizeX - 1) }
}

/**
 * The file's text: a JSON array, one town per line, with the fields in a fixed order and `x` and
 * `y` written with 6 decimals, so the same towns always give the same bytes.
 */
export function townsJson(towns: readonly Town[], grid: Pick<MapGrid, 'width' | 'height'>): string {
  if (towns.length === 0) return '[]\n'
  const lines = towns.map((t) => {
    const { x, y } = townCoordinates(t.col, t.row, grid)
    return (
      `  {"name": ${JSON.stringify(t.name)}, "population": ${t.population}, ` +
      `"city": ${t.city}, "x": ${x.toFixed(6)}, "y": ${y.toFixed(6)}, ` +
      `"osm": ${JSON.stringify(t.osm)}}`
    )
  })
  return `[\n${lines.join(',\n')}\n]\n`
}

/** The heightmap's name with a suffix: `osm2ottd-<w>x<h>-<lat>_<lng>-towns.json`. */
export function townsFileName(grid: MapGrid): string {
  return heightmapFileName(grid).replace(/\.png$/, '-towns.json')
}
