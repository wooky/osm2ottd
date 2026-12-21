import { describe, expect, it } from 'vitest'
import { xToLng, yToLat } from '../geo/mercator'
import type { OverpassAreaElement } from '../geo/raster'
import { mapGrid } from '../heightmap/tiles'
import { ScenarioMap } from './map'
import { setVoidEdges } from './tiles'
import { areaZone, TropicZone, tropicZone, writeZones, ZoneCollector } from './zones'

const SIZE = 64
const grid = mapGrid({
  bounds: { west: 5, east: 5.5, north: 52.3, south: 52 },
  map: { width: SIZE, height: SIZE },
})
const at = (u: number, v: number) => ({
  lat: yToLat(grid.rect.top + v * grid.tileHeight),
  lon: xToLng(grid.rect.left + u * grid.tileWidth),
})
const tile = (col: number, row: number) => row * SIZE + (SIZE - 1 - col)
const ring = (u0: number, v0: number, u1: number, v1: number) => [
  at(u0, v0),
  at(u1, v0),
  at(u1, v1),
  at(u0, v1),
  at(u0, v0),
]
const area = (
  id: number,
  tags: Record<string, string>,
  [u0, v0, u1, v1]: number[],
): OverpassAreaElement => ({ type: 'way', id, tags, geometry: ring(u0, v0, u1, v1) })

function zonesOf(collector: ZoneCollector): ScenarioMap {
  const map = new ScenarioMap(SIZE, SIZE)
  map.height.fill(2)
  writeZones(map, collector.mask)
  setVoidEdges(map)
  return map
}

describe('areaZone', () => {
  it('makes barren ground desert', () => {
    for (const natural of ['desert', 'sand', 'dune', 'bare_rock', 'scree']) {
      expect(areaZone({ natural })).toBe(TropicZone.desert)
    }
    expect(areaZone({ landcover: 'sand' })).toBe(TropicZone.desert)
    expect(areaZone({ landcover: 'bare_ground' })).toBe(TropicZone.desert)
  })

  it('makes forests rainforest unless needle-leaved, and mangroves and swamps', () => {
    expect(areaZone({ landuse: 'forest' })).toBe(TropicZone.rainforest)
    expect(areaZone({ natural: 'wood', leaf_type: 'broadleaved' })).toBe(TropicZone.rainforest)
    expect(areaZone({ natural: 'wood', leaf_type: 'mixed' })).toBe(TropicZone.rainforest)
    expect(areaZone({ natural: 'wood', leaf_type: 'needleleaved' })).toBe(TropicZone.normal)
    expect(areaZone({ natural: 'wetland', wetland: 'mangrove' })).toBe(TropicZone.rainforest)
    expect(areaZone({ natural: 'wetland', wetland: 'swamp' })).toBe(TropicZone.rainforest)
  })

  it('leaves everything else normal', () => {
    const others: Record<string, string>[] = [
      { natural: 'beach' },
      { natural: 'scrub' },
      { natural: 'wetland', wetland: 'marsh' },
      { landcover: 'grass' },
      { landuse: 'meadow' },
    ]
    for (const tags of others) expect(areaZone(tags)).toBe(TropicZone.normal)
    expect(areaZone(undefined)).toBe(TropicZone.normal)
  })
})

describe('ZoneCollector and writeZones', () => {
  it('fills each area once, rainforest winning where both cover a tile', () => {
    const zones = new ZoneCollector(grid)
    const sand = area(1, { natural: 'sand' }, [5, 5, 25, 25])
    zones.addAreas([sand, area(2, { landuse: 'forest' }, [15, 15, 35, 35])])
    zones.addAreas([sand, area(3, { landuse: 'meadow' }, [40, 40, 50, 50])])
    expect(zones.size).toBe(2)
    const map = new ScenarioMap(SIZE, SIZE)
    const stats = writeZones(map, zones.mask)
    expect(tropicZone(map, tile(10, 10))).toBe(TropicZone.desert)
    expect(tropicZone(map, tile(20, 20))).toBe(TropicZone.rainforest)
    expect(tropicZone(map, tile(30, 30))).toBe(TropicZone.rainforest)
    expect(tropicZone(map, tile(45, 45))).toBe(TropicZone.normal)
    expect(stats).toEqual({ desertTiles: 20 * 20 - 10 * 10, rainforestTiles: 20 * 20 })
  })

  it('cuts holes out of a multipolygon and keeps the void ring normal', () => {
    const zones = new ZoneCollector(grid)
    zones.addAreas([
      {
        type: 'relation',
        id: 9,
        tags: { type: 'multipolygon', natural: 'bare_rock' },
        members: [
          { type: 'way', role: 'outer', geometry: ring(-5, -5, 20, 20) },
          { type: 'way', role: 'inner', geometry: ring(5, 5, 10, 10) },
        ],
      },
    ])
    const map = zonesOf(zones)
    expect(tropicZone(map, tile(3, 3))).toBe(TropicZone.desert)
    expect(tropicZone(map, tile(7, 7))).toBe(TropicZone.normal)
    expect(tropicZone(map, tile(0, 3))).toBe(TropicZone.normal) // void
  })

  it('keeps the tile class and bridge bits of the type byte', () => {
    const map = new ScenarioMap(SIZE, SIZE)
    const i = tile(10, 10)
    map.type[i] = (2 << 4) | (1 << 2)
    const mask = new Uint8Array(map.size)
    mask[i] = TropicZone.desert
    writeZones(map, mask)
    expect(map.type[i]).toBe((2 << 4) | (1 << 2) | TropicZone.desert)
  })
})
