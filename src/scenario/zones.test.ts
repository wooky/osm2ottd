import { describe, expect, it } from 'vitest'
import { xToLng, yToLat } from '../geo/mercator'
import type { OverpassAreaElement } from '../geo/raster'
import { mapGrid } from '../heightmap/tiles'
import { ScenarioMap } from './map'
import { setRiver, setSea, setShore, setVoidEdges } from './tiles'
import {
  areaZone,
  fillDry,
  greenArea,
  TropicZone,
  tropicZone,
  writeZones,
  ZoneBit,
  ZoneCollector,
} from './zones'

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
    zones.addAreas([area(4, { building: 'yes' }, [50, 5, 55, 10])])
    expect(zones.size).toBe(3) // the meadow is green, the building nothing
    expect(zones.mask[tile(45, 45)]).toBe(ZoneBit.green)
    const map = new ScenarioMap(SIZE, SIZE)
    const stats = writeZones(map, zones.mask)
    expect(tropicZone(map, tile(10, 10))).toBe(TropicZone.desert)
    expect(tropicZone(map, tile(20, 20))).toBe(TropicZone.rainforest)
    expect(tropicZone(map, tile(30, 30))).toBe(TropicZone.rainforest)
    expect(tropicZone(map, tile(45, 45))).toBe(TropicZone.normal)
    expect(stats).toEqual({
      desertTiles: 20 * 20 - 10 * 10,
      rainforestTiles: 20 * 20,
      dryFillTiles: 0,
    })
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

describe('greenArea', () => {
  it('takes farmland, grass and parks, wild green land and needle-leaved forests', () => {
    const green: Record<string, string>[] = [
      ...[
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
      ].map((landuse) => ({ landuse })),
      ...['park', 'garden', 'golf_course', 'pitch'].map((leisure) => ({ leisure })),
      { natural: 'grassland' },
      { natural: 'wetland', wetland: 'marsh' },
      { natural: 'wood', leaf_type: 'needleleaved' },
    ]
    for (const tags of green) expect(greenArea(tags), JSON.stringify(tags)).toBe(true)
  })

  it('leaves out scrub, the zones’ own areas and everything else', () => {
    const others: Record<string, string>[] = [
      { natural: 'scrub' },
      { natural: 'heath' },
      { natural: 'sand' },
      { natural: 'wetland', wetland: 'mangrove' },
      { natural: 'wetland', wetland: 'swamp' },
      { landuse: 'forest' },
      { landuse: 'residential' },
      { leisure: 'playground' },
    ]
    for (const tags of others) expect(greenArea(tags), JSON.stringify(tags)).toBe(false)
    expect(greenArea(undefined)).toBe(false)
  })
})

describe('fillDry', () => {
  /** The map, with the zones' areas added and the dry fill over `dry` (by grid cell). */
  function filled(areas: OverpassAreaElement[], dry: (col: number, row: number) => boolean) {
    const zones = new ZoneCollector(grid)
    zones.addAreas(areas)
    const map = new ScenarioMap(SIZE, SIZE)
    map.height.fill(2)
    setVoidEdges(map)
    setSea(map, tile(60, 60))
    setShore(map, tile(60, 59))
    setRiver(map, tile(60, 30), 0)
    const mask = new Uint8Array(map.size)
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) mask[tile(c, r)] = +dry(c, r)
    const marked = fillDry(map, zones.mask, mask)
    return { map, marked, stats: writeZones(map, zones.mask) }
  }

  it('makes open land in a dry region desert, keeping green land and the zones', () => {
    const { map, marked, stats } = filled(
      [
        area(1, { leisure: 'park' }, [5, 5, 15, 15]),
        area(2, { natural: 'sand' }, [8, 8, 10, 10]),
        area(3, { landuse: 'forest' }, [40, 40, 50, 50]),
        area(4, { natural: 'wood', leaf_type: 'needleleaved' }, [20, 40, 30, 50]),
        area(5, { natural: 'scrub' }, [20, 5, 30, 15]),
      ],
      () => true,
    )
    expect(tropicZone(map, tile(6, 6))).toBe(TropicZone.normal) // the park
    expect(tropicZone(map, tile(9, 9))).toBe(TropicZone.desert) // sand in the park
    expect(tropicZone(map, tile(45, 45))).toBe(TropicZone.rainforest)
    expect(tropicZone(map, tile(25, 45))).toBe(TropicZone.normal) // needle-leaved forest
    expect(tropicZone(map, tile(25, 10))).toBe(TropicZone.desert) // scrub
    expect(tropicZone(map, tile(35, 30))).toBe(TropicZone.desert) // unmapped
    expect(tropicZone(map, tile(60, 30))).toBe(TropicZone.desert) // a river
    expect(tropicZone(map, tile(60, 60))).toBe(TropicZone.normal) // the sea
    expect(tropicZone(map, tile(60, 59))).toBe(TropicZone.normal) // the shore
    expect(tropicZone(map, tile(0, 30))).toBe(TropicZone.normal) // void
    const inner = (SIZE - 2) * (SIZE - 2)
    const kept = 10 * 10 + 10 * 10 + 10 * 10 + 2 // the park, both forests, the sea and shore
    expect(marked).toBe(inner - kept)
    expect(stats).toEqual({
      desertTiles: inner - kept + 2 * 2,
      rainforestTiles: 100,
      dryFillTiles: marked,
    })
  })

  it('fills only the dry tiles, and nothing outside a dry region', () => {
    const half = filled([], (col) => col < 32)
    expect(tropicZone(half.map, tile(10, 30))).toBe(TropicZone.desert)
    expect(tropicZone(half.map, tile(40, 30))).toBe(TropicZone.normal)
    expect(half.marked).toBe(31 * (SIZE - 2))
    const none = filled([area(1, { natural: 'sand' }, [5, 5, 15, 15])], () => false)
    expect(none.marked).toBe(0)
    expect(none.stats).toEqual({ desertTiles: 100, rainforestTiles: 0, dryFillTiles: 0 })
  })
})
