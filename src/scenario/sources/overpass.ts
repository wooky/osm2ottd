/**
 * Scenario data from the Overpass API (docs/scenario/spec.md, "Data sources"): water, main roads,
 * town streets, forests, the desert and rainforest areas (docs/climate/spec.md, "Desert and
 * rainforest") and industrial sites (docs/industries/spec.md, "Which industry a site becomes"),
 * on the fixed world cells of the download cache (docs/caching/spec.md).
 *
 * No download is narrowed by the climate or the map size, so the same cells serve every climate
 * and size: water comes with every area whatever its size, industries with every climate's kinds,
 * the desert and rainforest areas with every scenario, and roads in four layers by class, so a
 * finer map adds the layers it needs. Each cell is handed to the caller as it arrives and kept
 * nowhere.
 */
import { fetchCells } from '../../cache/cellFetch'
import { requestCounter, type ByteProgress } from '../../cache/progress'
import { cellLevel, cellName, cellsCovering, compareNames, type Cell } from '../../cache/cells'
import { boxCells, JSON_HEADER, type CellDownload } from '../../cache/downloads'
import { storeOf } from '../../cache/store'
import { surveyCells, type SurveyItem, type SurveyResult } from '../../cache/survey'
import { COARSEST_LEVELS } from '../../cache/tuning'
import { fromMercator, type Bounds } from '../../geo/mercator'
import type { OverpassAreaElement } from '../../geo/raster'
import {
  bbox,
  type OverpassRequestOptions,
  type OverpassSourceOptions,
} from '../../heightmap/sources/overpass'
import type { MapGrid } from '../../heightmap/tiles'
import { CLIMATES } from '../../state/climate'
import { climateSiteKinds, type IndustryElement, type SiteKind } from '../industryInput'
import type { OverpassRoadWay } from '../roadInput'
import { STREET_CELL_BYTES } from '../tuning'
import type { OverpassWaterWay } from '../waterInput'

export const OSM_ATTRIBUTION =
  'Map data © OpenStreetMap contributors, ODbL (https://www.openstreetmap.org/copyright), via the Overpass API.'
export const SCENARIO_BUSY_MESSAGE =
  'The OpenStreetMap data server is busy right now. Try again in a moment.'
const WATER_SOURCE = 'Water data'
const ROAD_SOURCE = 'Road data'
const STREET_SOURCE = 'Street data'
const FOREST_SOURCE = 'Forest data'
const ZONE_SOURCE = 'Desert and rainforest data'
const GREEN_SOURCE = 'Green land data'
const INDUSTRY_SOURCE = 'Industry data'
const COUNT_SOURCE = 'Map data'

/** The box (longitudes unwrapped) that the scenario downloads cover. */
export const scenarioArea = (grid: MapGrid): Bounds => fromMercator(grid.rect)

/** The main roads' `highway=*` values, with `secondary` when asked for; `_link` roads too. */
export function mainRoadClasses(includeSecondary: boolean): string {
  return includeSecondary ? 'motorway|trunk|primary|secondary' : 'motorway|trunk|primary'
}

/**
 * The road layers, by `highway=*` class (each with its `_link` roads): main roads take the first
 * and, with secondary roads, the second; town streets take what their tile size needs.
 */
export const ROAD_LAYERS = [
  { id: 'major', classes: ['motorway', 'trunk', 'primary'] },
  { id: 'secondary', classes: ['secondary'] },
  { id: 'tertiary', classes: ['tertiary'] },
  { id: 'minor', classes: ['unclassified', 'residential', 'living_street'] },
] as const

export type RoadLayer = (typeof ROAD_LAYERS)[number]

/**
 * A road layer's download. Main roads and streets share each layer's cells (the same kind); only
 * the coarsest cell differs, as streets are fetched only around towns.
 */
export function roadLayer(layer: RoadLayer, use: 'roads' | 'streets'): CellDownload {
  return {
    name: use,
    kind: `roads.${layer.id}.1`,
    format: 'json',
    header: JSON_HEADER,
    statements: (b) => `way["highway"~"^(${layer.classes.join('|')})(_link)?$"]${bbox(b)};`,
    output: 'out body geom;',
    coarsest: COARSEST_LEVELS[use],
  }
}

/** The layers holding any of `classes`. */
export function layersFor(classes: readonly string[]): RoadLayer[] {
  return ROAD_LAYERS.filter((l) => l.classes.some((c) => classes.includes(c)))
}

const WATER_AREAS =
  'wr["natural"="water"]["water"!~"^(canal|lagoon|moat)$"]{bbox};wr["waterway"="riverbank"]{bbox};'
const RIVER_LINES = 'way["waterway"~"^(river|canal)$"]{bbox};'

/**
 * River lines and every water area, with geometry (`body`, so relations keep their members). The
 * map decides which areas are large enough to show (`WaterCollector`).
 */
export const WATER: CellDownload = {
  name: 'water',
  kind: 'water.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `(${(RIVER_LINES + WATER_AREAS).replaceAll('{bbox}', bbox(b))});`,
  output: 'out body geom;',
  coarsest: COARSEST_LEVELS.water,
}

const FOREST_STATEMENTS = '(wr["landuse"="forest"]{bbox};wr["natural"="wood"]{bbox};);'

/** `landuse=forest` and `natural=wood` ways and multipolygons, with geometry. */
export const FORESTS: CellDownload = {
  name: 'forests',
  kind: 'forests.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => FOREST_STATEMENTS.replaceAll('{bbox}', bbox(b)),
  output: 'out body geom;',
  coarsest: COARSEST_LEVELS.forests,
}

/**
 * The desert and rainforest areas besides forests: bare ground for the desert, mangroves and
 * swamps for the rainforest (docs/climate/spec.md, "Sources").
 */
const ZONE_STATEMENTS =
  '(wr["natural"~"^(desert|sand|dune|bare_rock|scree)$"]{bbox};' +
  'wr["landcover"~"^(sand|bare_ground)$"]{bbox};' +
  'wr["wetland"~"^(mangrove|swamp)$"]{bbox};);'

/** Desert, mangrove and swamp areas, with geometry; downloaded for every climate. */
export const ZONES: CellDownload = {
  name: 'zones',
  kind: 'zones.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => ZONE_STATEMENTS.replaceAll('{bbox}', bbox(b)),
  output: 'out body geom;',
  coarsest: COARSEST_LEVELS.zones,
}

/**
 * Green areas, which keep land in a dry region out of the desert (docs/climate/spec.md, "Dry
 * regions"): farmland, grass and parks, and wild green land.
 */
const GREEN_STATEMENTS =
  '(wr["landuse"~"^(farmland|farmyard|meadow|orchard|vineyard|plantation|grass|village_green|' +
  'recreation_ground|allotments|cemetery)$"]{bbox};' +
  'wr["leisure"~"^(park|garden|golf_course|pitch)$"]{bbox};' +
  'wr["natural"~"^(grassland|wetland)$"]{bbox};);'

/**
 * Green areas, with geometry (kind 2: heath left out after the samples); downloaded in every climate, but only where the box touches a dry
 * region.
 */
export const GREEN: CellDownload = {
  name: 'green',
  kind: 'green.2',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => GREEN_STATEMENTS.replaceAll('{bbox}', bbox(b)),
  output: 'out body geom;',
  coarsest: COARSEST_LEVELS.green,
}

/** Mines' tags; their `resource` picks the kind. */
const MINES = ['["landuse"="quarry"]', '["man_made"~"^(mineshaft|adit)$"]', '["industrial"="mine"]']

const RESOURCES: Partial<Record<SiteKind, string[]>> = {
  coal: ['coal', 'lignite'],
  iron_ore: ['iron_ore'],
  copper: ['copper'],
  gold: ['gold'],
  diamonds: ['diamond'],
}

/** `industrial=*` values per kind (mines and oil fields have their own statements). */
const INDUSTRIAL: Partial<Record<SiteKind, string[]>> = {
  refinery: ['refinery'],
  steelworks: ['steelworks'],
  paper_mill: ['paper_mill'],
  printing_works: ['printing'],
  food_plant: ['food_industry', 'slaughterhouse', 'dairy', 'brewery'],
  sawmill: ['sawmill'],
  factory: ['factory'],
}

/** `man_made=works` `product` values per kind. */
const PRODUCTS: Partial<Record<SiteKind, string[]>> = {
  refinery: ['oil', 'fuel', 'petroleum'],
  steelworks: ['steel'],
  paper_mill: ['paper'],
  printing_works: ['printing', 'newspapers'],
  food_plant: ['food', 'dairy', 'meat', 'beer'],
}

/**
 * The statements (with `{bbox}`) for the sites of `kinds`, but not forests, which come with the
 * forests download; empty when there are none. The statements may match more than the kinds (a
 * `resource` regex matches within values); `siteKind` sorts the answer.
 */
export function industryStatements(kinds: readonly SiteKind[]): string {
  const want = (k: SiteKind) => kinds.includes(k)
  const of = (table: Partial<Record<SiteKind, string[]>>) => kinds.flatMap((k) => table[k] ?? [])
  const out: string[] = []
  const resources = of(RESOURCES)
  if (resources.length) {
    for (const tag of MINES) out.push(`nwr${tag}["resource"~"${resources.join('|')}"]{bbox};`)
  }
  if (want('power_station')) {
    out.push(
      'nwr["power"="plant"]["plant:source"~"coal|lignite|gas|oil|diesel|nuclear|biomass|biogas|waste"]{bbox};',
    )
  }
  if (want('oil_field')) {
    out.push('nwr["man_made"="petroleum_well"]{bbox};')
    out.push('nwr["industrial"~"^(wellsite|well_cluster)$"]{bbox};')
  }
  if (want('offshore_platform')) out.push('nwr["man_made"="offshore_platform"]{bbox};')
  const industrial = of(INDUSTRIAL)
  if (industrial.length) out.push(`nwr["industrial"~"^(${industrial.join('|')})$"]{bbox};`)
  // Every works is a factory where the climate has one; otherwise only those of a wanted product.
  const products = of(PRODUCTS)
  if (want('factory')) out.push('nwr["man_made"="works"]{bbox};')
  else if (products.length)
    out.push(`nwr["man_made"="works"]["product"~"${products.join('|')}"]{bbox};`)
  if (want('sawmill')) out.push('nwr["craft"="sawmill"]{bbox};')
  if (want('farmland')) out.push('wr["landuse"~"^(farmland|farmyard|meadow)$"]{bbox};')
  if (want('orchard') || want('rubber')) out.push('wr["landuse"~"^(orchard|plantation)$"]{bbox};')
  if (want('water_works')) out.push('nwr["man_made"="water_works"]{bbox};')
  return out.join('')
}

/** The site kinds of every climate together, so switching climate downloads nothing. */
export const ALL_SITE_KINDS: readonly SiteKind[] = [
  ...new Set(CLIMATES.flatMap((c) => climateSiteKinds(c))),
]

/** The industrial sites of every climate: areas with geometry and points with their position. */
export const INDUSTRIES: CellDownload = {
  name: 'industries',
  kind: 'industries.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `(${industryStatements(ALL_SITE_KINDS).replaceAll('{bbox}', bbox(b))});`,
  output: 'out body geom;',
  coarsest: COARSEST_LEVELS.industries,
}

/** Which downloads a scenario wants. */
export interface ScenarioWants {
  roads?: { includeSecondary: boolean }
  water?: boolean
  forests?: boolean
  zones?: boolean
  /** The green areas, wanted where the box touches a dry region. */
  green?: boolean
  industries?: boolean
}

export type ScenarioDownload = 'roads' | 'water' | 'forests' | 'zones' | 'green' | 'industries'

/** A number for each download. */
export type ScenarioCounts = Record<ScenarioDownload, number>

export const noCounts = (): ScenarioCounts => ({
  roads: 0,
  water: 0,
  forests: 0,
  zones: 0,
  green: 0,
  industries: 0,
})

/** The survey: what each wanted download fetches, and how much is to download or cached. */
export interface ScenarioSurvey {
  /** Elements to download, per download (the road layers' together). */
  counts: ScenarioCounts
  /** Bytes the cache holds, per download. */
  cachedBytes: ScenarioCounts
  /** Each wanted download's cells: one per road layer, one for each other download. */
  parts: Partial<Record<ScenarioDownload, { download: CellDownload; result: SurveyResult }[]>>
}

export interface PieceProgress extends ByteProgress {
  signal?: AbortSignal
}

export interface WaterSink {
  areas: (elements: OverpassAreaElement[]) => void
  lines: (ways: OverpassWaterWay[]) => void
}

export interface ScenarioSource {
  readonly attribution: string
  /** Which cells each wanted download fetches, with counts for those not cached. */
  count(grid: MapGrid, wants: ScenarioWants, opts?: PieceProgress): Promise<ScenarioSurvey>
  /** The main roads of the survey's layers. */
  fetchRoads(
    survey: ScenarioSurvey,
    onWays: (ways: OverpassRoadWay[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** The lakes, wide rivers and river lines. */
  fetchWater(survey: ScenarioSurvey, sink: WaterSink, opts?: PieceProgress): Promise<void>
  fetchForests(
    survey: ScenarioSurvey,
    onAreas: (areas: OverpassAreaElement[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  fetchZones(
    survey: ScenarioSurvey,
    onAreas: (areas: OverpassAreaElement[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** The green areas, for land in a dry region. */
  fetchGreen(
    survey: ScenarioSurvey,
    onAreas: (areas: OverpassAreaElement[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /** The industrial sites of every climate. */
  fetchIndustries(
    survey: ScenarioSurvey,
    onElements: (elements: IndustryElement[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
  /**
   * Town streets of `classes`, in the layers holding them, on the cells that touch the towns'
   * street boxes.
   */
  fetchStreets(
    grid: MapGrid,
    boxes: readonly Bounds[],
    classes: readonly string[],
    onWays: (ways: OverpassRoadWay[]) => void,
    opts?: PieceProgress,
  ): Promise<void>
}

/** The cells touching any of `boxes`, at one level, each once and none inside another. */
export function streetCells(grid: MapGrid, boxes: readonly Bounds[]): Cell[] {
  const level = cellLevel(scenarioArea(grid), COARSEST_LEVELS.streets)
  const byName = new Map<string, Cell>()
  for (const b of boxes) for (const c of cellsCovering(b, level)) byName.set(cellName(c), c)
  return [...byName.keys()].sort(compareNames).map((n) => byName.get(n)!)
}

export function createScenarioSource(opts: OverpassSourceOptions = {}): ScenarioSource {
  const store = storeOf(opts.cache)
  const request = (source: string, signal?: AbortSignal): OverpassRequestOptions => ({
    ...opts,
    source,
    busyMessage: SCENARIO_BUSY_MESSAGE,
    signal,
  })

  /** Fetch every part of a download, handing on each cell's elements. */
  async function fetchParts<T>(
    survey: ScenarioSurvey,
    which: ScenarioDownload,
    source: string,
    bytesEach: number,
    onElements: (elements: T[]) => void,
    { onPiece, onBytes, signal }: PieceProgress = {},
  ) {
    const requests = requestCounter(onPiece)
    for (const { download, result } of survey.parts[which] ?? []) {
      await fetchCells(download, result.cells, {
        store,
        request: request(source, signal),
        estimates: new Map([...result.counts].map(([c, n]) => [c, n * bytesEach])),
        onCell: ({ text }) => onElements((JSON.parse(text) as { elements: T[] }).elements),
        onBatch: requests.part,
        onBytes,
      })
      requests.next()
    }
  }

  return {
    attribution: OSM_ATTRIBUTION,

    async count(grid, wants, { onPiece, signal } = {}) {
      const area = scenarioArea(grid)
      const named: { which: ScenarioDownload; download: CellDownload }[] = []
      if (wants.roads) {
        const classes = mainRoadClasses(wants.roads.includeSecondary).split('|')
        for (const l of layersFor(classes))
          named.push({ which: 'roads', download: roadLayer(l, 'roads') })
      }
      if (wants.water) named.push({ which: 'water', download: WATER })
      if (wants.forests) named.push({ which: 'forests', download: FORESTS })
      if (wants.zones) named.push({ which: 'zones', download: ZONES })
      if (wants.green) named.push({ which: 'green', download: GREEN })
      if (wants.industries) named.push({ which: 'industries', download: INDUSTRIES })
      const items: SurveyItem[] = named.map(({ download }) => ({
        download,
        cells: boxCells(download, area),
      }))
      const results = await surveyCells(items, {
        store,
        request: request(COUNT_SOURCE, signal),
        onProgress: onPiece,
      })
      const survey: ScenarioSurvey = { counts: noCounts(), cachedBytes: noCounts(), parts: {} }
      named.forEach(({ which, download }, k) => {
        survey.counts[which] += results[k].count
        survey.cachedBytes[which] += results[k].cachedBytes
        ;(survey.parts[which] ??= []).push({ download, result: results[k] })
      })
      return survey
    },

    fetchRoads: (survey, onWays, o) =>
      fetchParts(survey, 'roads', ROAD_SOURCE, BYTES_PER_ROAD_ESTIMATE, onWays, o),

    fetchWater: (survey, sink, o) =>
      fetchParts<OverpassWaterWay & OverpassAreaElement>(
        survey,
        'water',
        WATER_SOURCE,
        BYTES_PER_WATER_ESTIMATE,
        (elements) => {
          // Each side takes what is its own by its tags.
          sink.lines(elements)
          sink.areas(elements)
        },
        o,
      ),

    fetchForests: (survey, onAreas, o) =>
      fetchParts(survey, 'forests', FOREST_SOURCE, BYTES_PER_AREA_ESTIMATE, onAreas, o),

    fetchZones: (survey, onAreas, o) =>
      fetchParts(survey, 'zones', ZONE_SOURCE, BYTES_PER_AREA_ESTIMATE, onAreas, o),

    fetchGreen: (survey, onAreas, o) =>
      fetchParts(survey, 'green', GREEN_SOURCE, BYTES_PER_AREA_ESTIMATE, onAreas, o),

    fetchIndustries: (survey, onElements, o) =>
      fetchParts(survey, 'industries', INDUSTRY_SOURCE, BYTES_PER_AREA_ESTIMATE, onElements, o),

    async fetchStreets(grid, boxes, classes, onWays, { onPiece, onBytes, signal } = {}) {
      const cells = streetCells(grid, boxes)
      const layers = layersFor(classes)
      const estimates = new Map(cells.map((c) => [cellName(c), STREET_CELL_BYTES]))
      const requests = requestCounter(onPiece)
      for (const layer of layers) {
        await fetchCells(roadLayer(layer, 'streets'), cells, {
          store,
          request: request(STREET_SOURCE, signal),
          estimates,
          onCell: ({ text }) =>
            onWays((JSON.parse(text) as { elements: OverpassRoadWay[] }).elements),
          onBatch: requests.part,
          onBytes,
        })
        requests.next()
      }
    },
  }
}

/** Rough bytes per element, only for batching requests (the size check has its own). */
const BYTES_PER_ROAD_ESTIMATE = 1000
const BYTES_PER_WATER_ESTIMATE = 2600
const BYTES_PER_AREA_ESTIMATE = 2200
