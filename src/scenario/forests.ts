/**
 * Forests (docs/scenario/spec.md, "Forests"): `landuse=forest` and `natural=wood` areas onto the
 * map as tree tiles. The areas are filled into a mask piece by piece as they download (a tile
 * whose centre lies inside one, so forests smaller than a tile mostly disappear); planting comes
 * last, on the tiles nothing else took.
 */
import { areaLines, fillArea, type OverpassAreaElement } from '../geo/raster'
import type { MapGrid } from '../heightmap/tiles'
import { cellTile, innerCell } from './cells'
import { Salt, tileHash } from './hash'
import { ScenarioMap, TileClass } from './map'
import { setTrees, TEMPERATE_TREE_TYPES } from './tiles'
import { FOREST_TREES_MAX, FOREST_TREES_MIN } from './tuning'

export function isForest(tags: Record<string, string> | undefined): boolean {
  return tags?.landuse === 'forest' || tags?.natural === 'wood'
}

export class ForestCollector {
  /** Per map tile, 1 where a forest covers its centre. */
  readonly mask: Uint8Array
  private readonly seen = new Set<string>()
  private count = 0

  constructor(private readonly grid: MapGrid) {
    this.mask = new Uint8Array(grid.width * grid.height)
  }

  /** Forest areas, once each: an area that comes in two pieces is filled once. */
  addAreas(elements: readonly OverpassAreaElement[]): void {
    const { width } = this.grid
    for (const e of elements) {
      const key = `${e.type}/${e.id}`
      if (this.seen.has(key) || !isForest(e.tags)) continue
      this.seen.add(key)
      this.count++
      const area = areaLines(e, this.grid)
      if (!area.length) continue
      fillArea(area, this.grid, (cell) => {
        const col = cell % width
        const row = (cell - col) / width
        if (innerCell(this.grid, col, row)) this.mask[cellTile(this.grid, col, row)] = 1
      })
    }
  }

  /** Forest areas added so far. */
  get size(): number {
    return this.count
  }
}

export interface ForestStats {
  /** Tiles planted, and forest tiles left as they were because something else is there. */
  treeTiles: number
  taken: number
}

/**
 * Trees on every forest tile that is still plain grass and not under a bridge: 2 to 4 fully
 * grown trees of one temperate type, both from the tile's hash.
 */
export function plantForests(map: ScenarioMap, mask: Uint8Array): ForestStats {
  const stats: ForestStats = { treeTiles: 0, taken: 0 }
  const counts = FOREST_TREES_MAX - FOREST_TREES_MIN + 1
  for (let i = 0; i < map.size; i++) {
    if (!mask[i]) continue
    if (map.tileClass(i) !== TileClass.clear || map.type[i] & 0x0c) {
      stats.taken++
      continue
    }
    const h = tileHash(i, Salt.trees)
    setTrees(map, i, {
      type: h % TEMPERATE_TREE_TYPES,
      count: FOREST_TREES_MIN + (Math.floor(h / TEMPERATE_TREE_TYPES) % counts),
    })
    stats.treeTiles++
  }
  return stats
}
