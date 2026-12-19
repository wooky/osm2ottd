/**
 * Land use to town tiles, the lighter alternative to buildings for large boxes
 * (docs/towns/spec.md, "Land use"): a tile whose centre lies inside a `residential` area is a
 * houses tile, inside `commercial` or `retail` a flats tile. Areas are filled as `geo/raster.ts`
 * does, with the even-odd rule over all of an area's member ways.
 */
import { areaLines, fillArea, type OverpassAreaElement } from '../geo/raster'
import type { MapGrid } from '../heightmap/tiles'
import { FLATS, HOUSES, type TileDensity } from './tiles'

export type OverpassLandUseElement = OverpassAreaElement

export interface OverpassLandUse {
  elements: OverpassLandUseElement[]
}

/** The tile density a `landuse=*` value stands for, or undefined if it isn't one of ours. */
export function landUseDensity(value: string | undefined): TileDensity | undefined {
  if (value === 'residential') return HOUSES
  if (value === 'commercial' || value === 'retail') return FLATS
  return undefined
}

/**
 * The town tiles from one Overpass land-use response, added to `out` (one byte per tile, as
 * `classifyTiles` returns). Pieces of a large box can be added one after another into the same
 * array; an area that comes in two pieces is filled twice, to the same result. Where areas
 * overlap, flats win over houses.
 */
export function landUseTiles(
  json: OverpassLandUse,
  grid: MapGrid,
  out: Uint8Array = new Uint8Array(grid.width * grid.height),
): Uint8Array {
  for (const e of json.elements) {
    const density = landUseDensity(e.tags?.landuse)
    if (density === undefined) continue
    const area = areaLines(e, grid)
    if (area.length)
      fillArea(area, grid, (i) => {
        if (out[i] < density) out[i] = density
      })
  }
  return out
}
