/**
 * Industrial sites from OSM (docs/industries/spec.md, "Which industry a site becomes"; plan,
 * Phase 3): each element's kind from its tags, areas and points to sites on the map's grid, and
 * the farmland, orchard and rubber plantation areas as masks for the farms.
 *
 * A site is one OSM area (way or multipolygon). Points inside an area of their kind join it; other
 * points of a kind within `SITE_JOIN_METRES` of each other make one site together (an oil field
 * of many wells is one site).
 */
import { latToY, lngToX } from '../geo/mercator'
import { areaLines, fillArea, type OverpassAreaElement, type Line } from '../geo/raster'
import type { MapGrid } from '../heightmap/tiles'
import type { Climate } from '../state/climate'
import { cellTile, innerCell } from './cells'
import { tileMetres } from './towns'
import { SITE_JOIN_METRES } from './tuning'

/** The kinds of site, in the spec's table order: a site matching several takes the first. */
export const SITE_KINDS = [
  'coal',
  'iron_ore',
  'copper',
  'gold',
  'diamonds',
  'power_station',
  'oil_field',
  'offshore_platform',
  'refinery',
  'steelworks',
  'paper_mill',
  'printing_works',
  'food_plant',
  'sawmill',
  'factory',
  'forest',
  'farmland',
  'orchard',
  'rubber',
  'water_works',
] as const
export type SiteKind = (typeof SITE_KINDS)[number]

/**
 * The industry each kind becomes in each climate (the spec's table, by `IndustryType.name`);
 * a climate without one drops the kind's sites.
 */
export const SITE_INDUSTRIES: Readonly<Record<SiteKind, Partial<Record<Climate, string>>>> = {
  coal: { temperate: 'coal_mine', arctic: 'coal_mine' },
  iron_ore: { temperate: 'iron_ore_mine' },
  copper: { tropic: 'copper_ore_mine' },
  gold: { arctic: 'gold_mine' },
  diamonds: { tropic: 'diamond_mine' },
  power_station: { temperate: 'power_station', arctic: 'power_station' },
  oil_field: { temperate: 'oil_wells', arctic: 'oil_wells', tropic: 'oil_wells' },
  offshore_platform: { temperate: 'oil_rig' },
  refinery: { temperate: 'oil_refinery', arctic: 'oil_refinery', tropic: 'oil_refinery' },
  steelworks: { temperate: 'steel_mill' },
  paper_mill: { arctic: 'paper_mill' },
  printing_works: { arctic: 'printing_works' },
  food_plant: { arctic: 'food_processing_plant', tropic: 'food_processing_plant' },
  sawmill: { temperate: 'sawmill', tropic: 'lumber_mill' },
  factory: { temperate: 'factory', tropic: 'factory_2' },
  forest: { temperate: 'forest', arctic: 'forest' },
  farmland: { temperate: 'farm', arctic: 'farm', tropic: 'farm_2' },
  orchard: { tropic: 'fruit_plantation' },
  rubber: { tropic: 'rubber_plantation' },
  water_works: { tropic: 'water_supply' },
}

/** The kinds that become an industry in `climate`, in table order. */
export function climateSiteKinds(climate: Climate): SiteKind[] {
  return SITE_KINDS.filter((k) => SITE_INDUSTRIES[k][climate] !== undefined)
}

/** Kinds spread over their land as masks instead of one industry per site. */
export const SPREAD_KINDS = ['farmland', 'orchard', 'rubber'] as const
export type SpreadKind = (typeof SPREAD_KINDS)[number]

/** An OSM element of the industries download: an area with geometry, or a point. */
export interface IndustryElement extends OverpassAreaElement {
  lat?: number
  lon?: number
}

/** A tag's values: OSM separates several with semicolons. */
function values(tag: string | undefined): string[] {
  return tag ? tag.split(';').map((v) => v.trim()) : []
}

const has = (tag: string | undefined, ...wanted: string[]) =>
  values(tag).some((v) => wanted.includes(v))

const POWER_SOURCES = [
  'coal',
  'lignite',
  'gas',
  'oil',
  'diesel',
  'nuclear',
  'biomass',
  'biogas',
  'waste',
]

/** The kind of site an element's tags make, by the spec's table (first row wins), or null. */
export function siteKind(tags: Record<string, string> | undefined): SiteKind | null {
  if (!tags) return null
  const mine =
    tags.landuse === 'quarry' ||
    tags.man_made === 'mineshaft' ||
    tags.man_made === 'adit' ||
    tags.industrial === 'mine'
  const works = tags.man_made === 'works'
  const product = (...p: string[]) => works && has(tags.product, ...p)
  if (mine && has(tags.resource, 'coal', 'lignite')) return 'coal'
  if (mine && has(tags.resource, 'iron_ore')) return 'iron_ore'
  if (mine && has(tags.resource, 'copper')) return 'copper'
  if (mine && has(tags.resource, 'gold')) return 'gold'
  if (mine && has(tags.resource, 'diamond', 'diamonds')) return 'diamonds'
  if (tags.power === 'plant' && has(tags['plant:source'], ...POWER_SOURCES)) return 'power_station'
  if (tags.man_made === 'petroleum_well' || has(tags.industrial, 'wellsite', 'well_cluster')) {
    return 'oil_field'
  }
  if (tags.man_made === 'offshore_platform') return 'offshore_platform'
  if (tags.industrial === 'refinery' || product('oil', 'fuel', 'petroleum')) return 'refinery'
  if (tags.industrial === 'steelworks' || product('steel')) return 'steelworks'
  if (tags.industrial === 'paper_mill' || product('paper')) return 'paper_mill'
  if (tags.industrial === 'printing' || product('printing', 'newspapers')) return 'printing_works'
  if (
    has(tags.industrial, 'food_industry', 'slaughterhouse', 'dairy', 'brewery') ||
    product('food', 'dairy', 'meat', 'beer')
  ) {
    return 'food_plant'
  }
  if (tags.industrial === 'sawmill' || tags.craft === 'sawmill') return 'sawmill'
  if (works || tags.industrial === 'factory') return 'factory'
  if (tags.landuse === 'forest') return 'forest'
  if (tags.landuse === 'farmland' || tags.landuse === 'farmyard') return 'farmland'
  if (tags.landuse === 'plantation' && tags.crop === 'rubber') return 'rubber'
  if (tags.landuse === 'orchard' || tags.landuse === 'plantation') return 'orchard'
  if (tags.man_made === 'water_works') return 'water_works'
  return null
}

/** A real site, on the map. */
export interface Site {
  kind: SiteKind
  /** The OSM element, `way/12`; for a group of points, its first point. */
  id: string
  /** The map index of its centre tile. */
  centre: number
  /** The map indices of the tiles whose centre lies in the area (none for points). */
  tiles: number[]
  /** Points of its kind that make it up or joined it. */
  points: number
}

/** A point's grid cell, its longitude taken nearest the box; null outside the inner tiles. */
function pointCell(grid: MapGrid, lat: number, lon: number): { col: number; row: number } | null {
  const { rect, tileWidth, tileHeight } = grid
  let x = lngToX(lon)
  x += Math.round((rect.left + rect.right) / 2 - x)
  const col = Math.floor((x - rect.left) / tileWidth)
  const row = Math.floor((latToY(lat) - rect.top) / tileHeight)
  return innerCell(grid, col, row) ? { col, row } : null
}

const idOrder = (a: string, b: string) => {
  const [ta, na] = a.split('/')
  const [tb, nb] = b.split('/')
  return ta === tb ? Number(na) - Number(nb) : ta < tb ? -1 : 1
}

/** Collects the industries download into sites and masks, each element once. */
export class IndustryCollector {
  /** Per map tile, 1 where a farmland, orchard or rubber plantation area covers its centre. */
  readonly masks: Readonly<Record<SpreadKind, Uint8Array>>
  private readonly areas: Site[] = []
  private readonly points: { kind: SiteKind; id: string; col: number; row: number }[] = []
  private readonly seen = new Set<string>()

  private readonly kinds: ReadonlySet<SiteKind>

  /** Only kinds that become an industry in `climate` are kept. */
  constructor(
    private readonly grid: MapGrid,
    climate: Climate,
  ) {
    this.kinds = new Set(climateSiteKinds(climate))
    const size = grid.width * grid.height
    this.masks = {
      farmland: new Uint8Array(size),
      orchard: new Uint8Array(size),
      rubber: new Uint8Array(size),
    }
  }

  /**
   * Elements of any download (the industries, and in Phase 4 the forests); those that aren't sites
   * of the climate's kinds (by `siteKind`) are ignored.
   */
  addElements(elements: readonly IndustryElement[]): void {
    for (const e of elements) {
      const kind = siteKind(e.tags)
      const key = `${e.type}/${e.id}`
      if (!kind || !this.kinds.has(kind) || this.seen.has(key)) continue
      this.seen.add(key)
      if (e.type === 'node') {
        if (e.lat === undefined || e.lon === undefined) continue
        const cell = pointCell(this.grid, e.lat, e.lon)
        if (cell) this.points.push({ kind, id: key, ...cell })
        continue
      }
      const lines = areaLines(e, this.grid)
      if (!lines.length) continue
      const cells = this.cells(lines)
      if ((SPREAD_KINDS as readonly string[]).includes(kind)) {
        const mask = this.masks[kind as SpreadKind]
        for (const [col, row] of cells) mask[cellTile(this.grid, col, row)] = 1
        continue
      }
      const centre = this.centre(cells, lines)
      if (centre === null) continue
      this.areas.push({
        kind,
        id: key,
        centre,
        tiles: cells.map(([col, row]) => cellTile(this.grid, col, row)),
        points: 0,
      })
    }
  }

  /** The inner cells whose centre lies in the area, each once. */
  private cells(lines: Line[]): [col: number, row: number][] {
    const out: [number, number][] = []
    const seen = new Set<number>()
    const { width } = this.grid
    fillArea(lines, this.grid, (cell) => {
      const col = cell % width
      const row = (cell - col) / width
      if (innerCell(this.grid, col, row) && !seen.has(cell)) {
        seen.add(cell)
        out.push([col, row])
      }
    })
    return out
  }

  /**
   * An area's centre tile: the middle of its cells, or for an area smaller than a tile the middle
   * of its outline's bounding box; null when that falls outside the inner tiles.
   */
  private centre(cells: [number, number][], lines: Line[]): number | null {
    const { grid } = this
    let col: number
    let row: number
    if (cells.length) {
      col = Math.round(cells.reduce((a, [c]) => a + c, 0) / cells.length)
      row = Math.round(cells.reduce((a, [, r]) => a + r, 0) / cells.length)
    } else {
      const xs = lines.flat().map((p) => p.x)
      const ys = lines.flat().map((p) => p.y)
      const x = (Math.min(...xs) + Math.max(...xs)) / 2
      const y = (Math.min(...ys) + Math.max(...ys)) / 2
      col = Math.floor((x - grid.rect.left) / grid.tileWidth)
      row = Math.floor((y - grid.rect.top) / grid.tileHeight)
    }
    return innerCell(grid, col, row) ? cellTile(grid, col, row) : null
  }

  /**
   * The sites: every area, then the points that aren't inside an area of their kind, joined into
   * groups of points within `SITE_JOIN_METRES` of each other (single linkage), each group one site
   * at its middle. Areas come in OSM id order, then the groups by their first point.
   */
  sites(): Site[] {
    const { grid } = this
    const areas = [...this.areas].sort((a, b) => idOrder(a.id, b.id)).map((s) => ({ ...s }))
    // Points inside an area of their kind join it.
    const byTile = new Map<string, Site>()
    for (const s of areas) for (const t of s.tiles) byTile.set(`${s.kind}:${t}`, s)
    const loose: typeof this.points = []
    for (const p of [...this.points].sort((a, b) => idOrder(a.id, b.id))) {
      const area = byTile.get(`${p.kind}:${cellTile(grid, p.col, p.row)}`)
      if (area) area.points++
      else loose.push(p)
    }

    // Single-linkage groups, by a grid of buckets one join distance across.
    const reach = SITE_JOIN_METRES / tileMetres(grid)
    const parent = loose.map((_, k) => k)
    const find = (k: number): number => {
      while (parent[k] !== k) k = parent[k] = parent[parent[k]]
      return k
    }
    const buckets = new Map<string, number[]>()
    const key = (kind: string, bx: number, by: number) => `${kind}:${bx}:${by}`
    loose.forEach((p, k) => {
      const bx = Math.floor(p.col / reach)
      const by = Math.floor(p.row / reach)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (const j of buckets.get(key(p.kind, bx + dx, by + dy)) ?? []) {
            const q = loose[j]
            if (Math.hypot(p.col - q.col, p.row - q.row) <= reach) parent[find(k)] = find(j)
          }
        }
      }
      const own = key(p.kind, bx, by)
      const list = buckets.get(own)
      if (list) list.push(k)
      else buckets.set(own, [k])
    })
    const groups = new Map<number, typeof loose>()
    loose.forEach((p, k) => {
      const root = find(k)
      const group = groups.get(root)
      if (group) group.push(p)
      else groups.set(root, [p])
    })
    const clusters: Site[] = [...groups.values()].map((group) => {
      const col = Math.round(group.reduce((a, p) => a + p.col, 0) / group.length)
      const row = Math.round(group.reduce((a, p) => a + p.row, 0) / group.length)
      return {
        kind: group[0].kind,
        id: group[0].id,
        centre: cellTile(grid, col, row),
        tiles: [],
        points: group.length,
      }
    })
    clusters.sort((a, b) => idOrder(a.id, b.id))
    return [...areas, ...clusters]
  }
}
