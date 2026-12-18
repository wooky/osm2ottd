/**
 * The town file: OpenTTD's town data JSON for the chosen version (docs/towns/spec.md, "Output").
 */
import { heightmapFileName } from '../heightmap/pipeline'
import type { MapGrid } from '../heightmap/tiles'
import type { OpenTTDVersion } from '../state/openttd'
import type { Town } from './choose'

/**
 * The `x` and `y` that make OpenTTD found a town on heightmap pixel (`col`, `row`). OpenTTD
 * scales them by its largest tile coordinates and rounds down. For 16 the heightmap is loaded
 * counter clockwise and the town lands on tile (W − 1 − col, row); for 15 it is loaded clockwise
 * and lands on (row, col). The half-tile offsets aim at the middle of the tile.
 */
export function townCoordinates(
  col: number,
  row: number,
  grid: Pick<MapGrid, 'width' | 'height'>,
  version: OpenTTDVersion,
): { x: number; y: number } {
  const x = (row + 0.5) / (grid.height - 1)
  const y = (version === 16 ? col - 0.5 : col + 0.5) / (grid.width - 1)
  return { x, y }
}

/**
 * The file's text: a JSON array, one town per line, with the fields in a fixed order and `x` and
 * `y` written with 6 decimals, so the same towns always give the same bytes.
 */
export function townsJson(
  towns: readonly Town[],
  grid: Pick<MapGrid, 'width' | 'height'>,
  version: OpenTTDVersion,
): string {
  if (towns.length === 0) return '[]\n'
  const lines = towns.map((t) => {
    const { x, y } = townCoordinates(t.col, t.row, grid, version)
    return (
      `  {"name": ${JSON.stringify(t.name)}, "population": ${t.population}, ` +
      `"city": ${t.city}, "x": ${x.toFixed(6)}, "y": ${y.toFixed(6)}, ` +
      `"osm": ${JSON.stringify(t.osm)}}`
    )
  })
  return `[\n${lines.join(',\n')}\n]\n`
}

/** The heightmap's name with a suffix: `osm2ottd-<w>x<h>-<lat>_<lng>-towns-ottd<version>.json`. */
export function townsFileName(grid: MapGrid, version: OpenTTDVersion): string {
  return heightmapFileName(grid).replace(/\.png$/, `-towns-ottd${version}.json`)
}
