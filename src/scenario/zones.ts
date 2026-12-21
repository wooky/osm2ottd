/**
 * Sub-tropical desert and rainforest (docs/climate/spec.md, "Desert and rainforest"): OSM areas
 * onto the map as tropic zones. As for forests, a tile takes an area's zone when its centre lies
 * inside the area, so areas smaller than a tile mostly disappear.
 */
import { areaLines, fillArea, type OverpassAreaElement } from '../geo/raster'
import type { MapGrid } from '../heightmap/tiles'
import { cellTile, innerCell } from './cells'
import { isForest } from './forests'
import type { ScenarioMap } from './map'

/** `TropicZone`, in the type byte's bits 0–1. */
export const TropicZone = { normal: 0, desert: 1, rainforest: 2 } as const
export type TropicZone = (typeof TropicZone)[keyof typeof TropicZone]

const DESERT_NATURAL = new Set(['desert', 'sand', 'dune', 'bare_rock', 'scree'])
const DESERT_LANDCOVER = new Set(['sand', 'bare_ground'])
const RAINFOREST_WETLAND = new Set(['mangrove', 'swamp'])

/**
 * The zone an area's tags make: barren ground is desert; forests not needle-leaved, mangroves and
 * swamps are rainforest.
 */
export function areaZone(tags: Record<string, string> | undefined): TropicZone {
  if (!tags) return TropicZone.normal
  if (isForest(tags) && tags.leaf_type !== 'needleleaved') return TropicZone.rainforest
  if (RAINFOREST_WETLAND.has(tags.wetland)) return TropicZone.rainforest
  if (DESERT_NATURAL.has(tags.natural) || DESERT_LANDCOVER.has(tags.landcover)) {
    return TropicZone.desert
  }
  return TropicZone.normal
}

/** Per map tile, bit 0 for a desert area over its centre and bit 1 for a rainforest one. */
export class ZoneCollector {
  readonly mask: Uint8Array
  private readonly seen = new Set<string>()

  constructor(private readonly grid: MapGrid) {
    this.mask = new Uint8Array(grid.width * grid.height)
  }

  /** Desert, rainforest or forest areas, each once; others are ignored. */
  addAreas(elements: readonly OverpassAreaElement[]): void {
    const { width } = this.grid
    for (const e of elements) {
      const zone = areaZone(e.tags)
      const key = `${e.type}/${e.id}`
      if (zone === TropicZone.normal || this.seen.has(key)) continue
      this.seen.add(key)
      const area = areaLines(e, this.grid)
      if (!area.length) continue
      fillArea(area, this.grid, (cell) => {
        const col = cell % width
        const row = (cell - col) / width
        if (innerCell(this.grid, col, row)) this.mask[cellTile(this.grid, col, row)] |= zone
      })
    }
  }

  /** Areas added so far. */
  get size(): number {
    return this.seen.size
  }
}

export interface ZoneStats {
  desertTiles: number
  rainforestTiles: number
}

/**
 * Each tile's zone from the masks, a rainforest area winning over a desert one. Only inner
 * tiles: OpenTTD keeps void tiles normal (`SetTropicZone`).
 */
export function writeZones(map: ScenarioMap, mask: Uint8Array): ZoneStats {
  const stats: ZoneStats = { desertTiles: 0, rainforestTiles: 0 }
  for (let y = 1; y < map.maxY; y++) {
    for (let x = 1; x < map.maxX; x++) {
      const i = map.index(x, y)
      const zone =
        mask[i] & TropicZone.rainforest
          ? TropicZone.rainforest
          : mask[i] & TropicZone.desert
            ? TropicZone.desert
            : TropicZone.normal
      map.type[i] = (map.type[i] & ~0x03) | zone
      if (zone === TropicZone.desert) stats.desertTiles++
      if (zone === TropicZone.rainforest) stats.rainforestTiles++
    }
  }
  return stats
}

export function tropicZone(map: ScenarioMap, i: number): TropicZone {
  return (map.type[i] & 0x03) as TropicZone
}
