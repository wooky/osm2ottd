import { describe, expect, it } from 'vitest'
import { xToLng, yToLat } from '../geo/mercator'
import { mapGrid } from '../heightmap/tiles'
import { cellTile } from './cells'
import {
  climateSiteKinds,
  IndustryCollector,
  type IndustryElement,
  SITE_INDUSTRIES,
  SITE_KINDS,
  siteKind,
} from './industryInput'
import { industryType } from './industryTypes'
import { tileMetres } from './towns'
import { FOREST_SITE_MIN_HECTARES, SITE_JOIN_METRES } from './tuning'

const SIZE = 256
const grid = mapGrid({
  bounds: { west: 5, east: 5.5, north: 52.3, south: 52 },
  map: { width: SIZE, height: SIZE },
})
/** Tiles per kilometre on this grid. */
const perKm = 1000 / tileMetres(grid)
const at = (u: number, v: number) => ({
  lat: yToLat(grid.rect.top + v * grid.tileHeight),
  lon: xToLng(grid.rect.left + u * grid.tileWidth),
})
const area = (
  id: number,
  tags: Record<string, string>,
  [u0, v0, u1, v1]: number[],
): IndustryElement => ({
  type: 'way',
  id,
  tags,
  geometry: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1), at(u0, v0)],
})
const node = (id: number, tags: Record<string, string>, u: number, v: number): IndustryElement => ({
  type: 'node',
  id,
  tags,
  ...at(u, v),
})
const WELL = { man_made: 'petroleum_well' }

describe('siteKind', () => {
  it('reads every row of the table', () => {
    const rows: [Record<string, string>, string][] = [
      [{ landuse: 'quarry', resource: 'coal' }, 'coal'],
      [{ man_made: 'mineshaft', resource: 'lignite' }, 'coal'],
      [{ man_made: 'adit', resource: 'iron_ore' }, 'iron_ore'],
      [{ industrial: 'mine', resource: 'copper' }, 'copper'],
      [{ landuse: 'quarry', resource: 'gold' }, 'gold'],
      [{ landuse: 'quarry', resource: 'diamonds' }, 'diamonds'],
      [{ power: 'plant', 'plant:source': 'gas' }, 'power_station'],
      [{ power: 'plant', 'plant:source': 'nuclear' }, 'power_station'],
      [WELL, 'oil_field'],
      [{ industrial: 'well_cluster' }, 'oil_field'],
      [{ man_made: 'offshore_platform' }, 'offshore_platform'],
      [{ industrial: 'refinery' }, 'refinery'],
      [{ man_made: 'works', product: 'petroleum' }, 'refinery'],
      [{ man_made: 'works', product: 'steel' }, 'steelworks'],
      [{ industrial: 'paper_mill' }, 'paper_mill'],
      [{ man_made: 'works', product: 'newspapers' }, 'printing_works'],
      [{ industrial: 'brewery' }, 'food_plant'],
      [{ man_made: 'works', product: 'meat' }, 'food_plant'],
      [{ craft: 'sawmill' }, 'sawmill'],
      [{ man_made: 'works', product: 'cars' }, 'factory'],
      [{ industrial: 'factory' }, 'factory'],
      [{ landuse: 'forest' }, 'forest'],
      [{ landuse: 'farmyard' }, 'farmland'],
      [{ landuse: 'meadow' }, 'farmland'],
      [{ landuse: 'meadow', meadow: 'pasture' }, 'farmland'],
      [{ landuse: 'orchard' }, 'orchard'],
      [{ landuse: 'plantation', crop: 'tea' }, 'orchard'],
      [{ landuse: 'plantation', crop: 'rubber' }, 'rubber'],
      [{ man_made: 'water_works' }, 'water_works'],
    ]
    for (const [tags, kind] of rows) expect(siteKind(tags), JSON.stringify(tags)).toBe(kind)
  })

  it('takes the first row a site matches', () => {
    expect(siteKind({ landuse: 'quarry', resource: 'gold;coal' })).toBe('coal')
    expect(siteKind({ man_made: 'works', product: 'steel;paper' })).toBe('steelworks')
    expect(siteKind({ man_made: 'works', industrial: 'refinery', product: 'food' })).toBe(
      'refinery',
    )
  })

  it('leaves out industrial land, other quarries and renewable power', () => {
    expect(siteKind({ landuse: 'industrial' })).toBeNull()
    expect(siteKind({ landuse: 'quarry', resource: 'gravel' })).toBeNull()
    expect(siteKind({ landuse: 'quarry' })).toBeNull()
    expect(siteKind({ power: 'plant', 'plant:source': 'solar' })).toBeNull()
    expect(siteKind({ power: 'plant' })).toBeNull()
    expect(siteKind({ landuse: 'meadow', meadow: 'wildflower' })).toBeNull()
    expect(siteKind(undefined)).toBeNull()
  })
})

describe('the kinds per climate', () => {
  it('names industries of their climate', () => {
    for (const kind of SITE_KINDS) {
      for (const [climate, name] of Object.entries(SITE_INDUSTRIES[kind])) {
        expect(industryType(name!).climates, `${kind} in ${climate}`).toContain(climate)
      }
    }
  })

  it('has none in toyland', () => {
    expect(climateSiteKinds('toyland')).toEqual([])
    expect(climateSiteKinds('tropic')).toContain('rubber')
    expect(climateSiteKinds('temperate')).not.toContain('rubber')
  })
})

describe('IndustryCollector', () => {
  it('makes an area a site with its tiles, once', () => {
    const c = new IndustryCollector(grid)
    const works = area(5, { man_made: 'works' }, [100, 100, 104, 103])
    c.addElements([works, works, area(6, { landuse: 'industrial' }, [10, 10, 20, 20])])
    const [site, ...rest] = c.sites()
    expect(rest).toEqual([])
    expect(site).toMatchObject({ kind: 'factory', id: 'way/5', points: 0 })
    expect(site.tiles).toHaveLength(12)
    expect(site.centre).toBe(cellTile(grid, 102, 101))
  })

  it('joins a well field into one site, and keeps fields 2 km apart apart', () => {
    const c = new IndustryCollector(grid)
    const step = 0.3 * perKm
    const field = (id: number, u: number) =>
      [0, 1, 2, 3].map((k) => node(id + k, WELL, u + k * step, 50 + (k % 2) * step))
    const farther = 50 + 3 * step + 2 * perKm
    c.addElements([...field(10, 50), ...field(20, farther)])
    const sites = c.sites()
    expect(sites.map((s) => [s.id, s.kind, s.points])).toEqual([
      ['node/10', 'oil_field', 4],
      ['node/20', 'oil_field', 4],
    ])
    expect(SITE_JOIN_METRES).toBe(1000)
  })

  it('joins a point inside an area of its kind to it, but not one of another kind', () => {
    const c = new IndustryCollector(grid)
    c.addElements([
      node(1, { man_made: 'works' }, 101.5, 101.5),
      node(2, WELL, 102.5, 101.5),
      area(5, { industrial: 'factory' }, [100, 100, 104, 103]),
    ])
    expect(c.sites().map((s) => [s.id, s.points])).toEqual([
      ['way/5', 1],
      ['node/2', 1],
    ])
  })

  it('spreads farmland, orchards and rubber into masks instead of sites', () => {
    const c = new IndustryCollector(grid)
    c.addElements([
      area(1, { landuse: 'farmland' }, [10, 10, 14, 12]),
      area(2, { landuse: 'orchard' }, [20, 10, 22, 12]),
      area(3, { landuse: 'plantation', crop: 'rubber' }, [30, 10, 31, 11]),
    ])
    expect(c.sites()).toEqual([])
    const sum = (m: Uint8Array) => m.reduce((a, b) => a + b, 0)
    expect(sum(c.masks.farmland)).toBe(8)
    expect(sum(c.masks.orchard)).toBe(4)
    expect(sum(c.masks.rubber)).toBe(1)
    expect(c.masks.farmland[cellTile(grid, 10, 10)]).toBe(1)
  })

  it('joins touching forests into one, keeping only those of 100 ha or more', () => {
    const hectares = tileMetres(grid) ** 2 / 1e4 // about 1.8 ha a tile
    const side = Math.ceil(Math.sqrt(FOREST_SITE_MIN_HECTARES / hectares)) // tiles for 100 ha
    const c = new IndustryCollector(grid)
    const forest = { landuse: 'forest' }
    c.addElements([
      // Two halves of one large forest, side by side, and a small wood apart.
      area(1, forest, [20, 20, 20 + side / 2 + 1, 20 + side]),
      area(2, forest, [20 + side / 2 + 1, 20, 20 + side + 1, 20 + side]),
      area(3, forest, [150, 150, 153, 153]),
      node(4, forest, 200, 200),
    ])
    const sites = c.sites()
    expect(sites.map((s) => [s.kind, s.id])).toEqual([['forest', 'way/1']])
    expect(sites[0].tiles.length * hectares).toBeGreaterThanOrEqual(FOREST_SITE_MIN_HECTARES)
    expect(sites[0].tiles.length).toBe((side + 1) * side)
  })

  it('places a site smaller than a tile on the tile of its middle', () => {
    const c = new IndustryCollector(grid)
    c.addElements([area(1, { industrial: 'sawmill' }, [60.1, 60.1, 60.3, 60.3])])
    const [site] = c.sites()
    expect(site.tiles).toEqual([])
    expect(site.centre).toBe(cellTile(grid, 60, 60))
  })

  it('leaves out sites beyond the inner tiles', () => {
    const c = new IndustryCollector(grid)
    c.addElements([node(1, WELL, 0.5, 40), node(2, WELL, 300, 40)])
    expect(c.sites()).toEqual([])
  })
})
