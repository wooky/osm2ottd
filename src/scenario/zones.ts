/**
 * Sub-tropical desert and rainforest (docs/climate/spec.md, "Desert and rainforest"): OSM areas
 * onto the map as tropic zones. As for forests, a tile takes an area's zone when its centre lies
 * inside the area, so areas smaller than a tile mostly disappear. In a dry region ("Dry
 * regions"), the land no area gives a zone and no green area covers is desert too.
 */
import { areaLines, fillArea, type OverpassAreaElement } from '../geo/raster'
import type { MapGrid } from '../heightmap/tiles'
import { cellTile, innerCell } from './cells'
import { isForest } from './forests'
import { TileClass, type ScenarioMap } from './map'
import { WATER_CLASS_SEA } from './tiles'

/** `TropicZone`, in the type byte's bits 0–1. */
export const TropicZone = { normal: 0, desert: 1, rainforest: 2 } as const
export type TropicZone = (typeof TropicZone)[keyof typeof TropicZone]

/**
 * The bits of a zone mask, per map tile: an area's desert or rainforest (the zones' own values), a
 * green area over the tile, and desert from the dry fill.
 */
export const ZoneBit = { desert: 1, rainforest: 2, green: 4, dryFill: 8 } as const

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

const GREEN_LANDUSE = new Set([
  'farmland',
  'farmyard',
  'meadow',
  'orchard',
  'vineyard',
  'plantation',
  'grass',
  'village_green',
  'recreation_ground',
  'allotments',
  'cemetery',
])
const GREEN_LEISURE = new Set(['park', 'garden', 'golf_course', 'pitch'])
const GREEN_NATURAL = new Set(['grassland', 'wetland'])

/**
 * Whether an area is green land, which keeps a tile in a dry region out of the desert: farmland,
 * grass and parks, wild green land, and the forests that aren't rainforest (needle-leaved ones).
 * Mangroves and swamps are rainforest; scrub and heath are the desert's own shrubland, as around
 * Las Vegas (docs/climate/spec.md, "Dry regions").
 */
export function greenArea(tags: Record<string, string> | undefined): boolean {
  if (!tags || areaZone(tags) !== TropicZone.normal) return false
  return (
    isForest(tags) ||
    GREEN_LANDUSE.has(tags.landuse) ||
    GREEN_LEISURE.has(tags.leisure) ||
    GREEN_NATURAL.has(tags.natural)
  )
}

/**
 * Per map tile, the `ZoneBit`s of the areas over its centre: desert, rainforest and green. The
 * dry fill adds its own bit later (`fillDry`).
 */
export class ZoneCollector {
  readonly mask: Uint8Array
  private readonly seen = new Set<string>()

  constructor(private readonly grid: MapGrid) {
    this.mask = new Uint8Array(grid.width * grid.height)
  }

  /** Desert, rainforest and green areas, each once; others are ignored. */
  addAreas(elements: readonly OverpassAreaElement[]): void {
    const { width } = this.grid
    for (const e of elements) {
      const zone = areaZone(e.tags)
      const bit = zone !== TropicZone.normal ? zone : greenArea(e.tags) ? ZoneBit.green : 0
      const key = `${e.type}/${e.id}`
      if (!bit || this.seen.has(key)) continue
      this.seen.add(key)
      const area = areaLines(e, this.grid)
      if (!area.length) continue
      fillArea(area, this.grid, (cell) => {
        const col = cell % width
        const row = (cell - col) / width
        if (innerCell(this.grid, col, row)) this.mask[cellTile(this.grid, col, row)] |= bit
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
  /** Of the desert tiles, those from the dry fill. */
  dryFillTiles: number
}

/**
 * The dry fill (docs/climate/spec.md, "Dry regions"): every inner tile in a dry region (`dry`, by
 * map index, from `dryTiles`) that no desert, rainforest or green area covers is desert, towns,
 * roads, lakes and rivers included; only the sea is left out. Marks `ZoneBit.dryFill` in `mask`
 * and returns how many tiles it marked.
 */
export function fillDry(map: ScenarioMap, mask: Uint8Array, dry: Uint8Array): number {
  const covered = ZoneBit.desert | ZoneBit.rainforest | ZoneBit.green
  let filled = 0
  for (let y = 1; y < map.maxY; y++) {
    for (let x = 1; x < map.maxX; x++) {
      const i = map.index(x, y)
      if (!dry[i] || mask[i] & covered) continue
      const sea =
        map.tileClass(i) === TileClass.water && ((map.m1[i] >> 5) & 0x03) === WATER_CLASS_SEA
      if (sea) continue
      mask[i] |= ZoneBit.dryFill
      filled++
    }
  }
  return filled
}

/**
 * Each tile's zone from the mask, a rainforest area winning over a desert one, and the dry fill
 * desert too. Only inner tiles: OpenTTD keeps void tiles normal (`SetTropicZone`).
 */
export function writeZones(map: ScenarioMap, mask: Uint8Array): ZoneStats {
  const stats: ZoneStats = { desertTiles: 0, rainforestTiles: 0, dryFillTiles: 0 }
  for (let y = 1; y < map.maxY; y++) {
    for (let x = 1; x < map.maxX; x++) {
      const i = map.index(x, y)
      const zone =
        mask[i] & ZoneBit.rainforest
          ? TropicZone.rainforest
          : mask[i] & (ZoneBit.desert | ZoneBit.dryFill)
            ? TropicZone.desert
            : TropicZone.normal
      map.type[i] = (map.type[i] & ~0x03) | zone
      if (zone === TropicZone.desert) stats.desertTiles++
      if (zone === TropicZone.desert && !(mask[i] & ZoneBit.desert)) stats.dryFillTiles++
      if (zone === TropicZone.rainforest) stats.rainforestTiles++
    }
  }
  return stats
}

export function tropicZone(map: ScenarioMap, i: number): TropicZone {
  return (map.type[i] & 0x03) as TropicZone
}
