/**
 * The scenario pipeline: from a GenerateRequest to an OpenTTD scenario file
 * (docs/scenario/spec.md, "Pipeline").
 *
 * Pure apart from the injected data sources, so it runs the same in a Web Worker, in tests and
 * in the samples tool. The steps: the heightmap pipeline's terrain (imported counter clockwise,
 * as OpenTTD does); the town survey and one size check for every download; the downloads, each into
 * its collector; the towns and their streets; the build in the spec's order; the write.
 */
import { downloadMeter, type StageBytes } from '../cache/progress'
import { DEFAULT_SNOW_LINE_HEIGHT } from './climate'
import { houseSetAt } from './houses'
import { snowLine } from './snowLine'
import { writeDesert, writeSnow } from './ground'
import { fillDry, writeZones, ZoneCollector } from './zones'
import { ARIDITY_ATTRIBUTION, dryTiles, touchesDry } from './aridity'
import type { AriditySource } from './sources/aridity'
import { DEFAULT_CLIMATE, type Climate } from '../state/climate'
import { FetchError } from '../heightmap/fetch'
import { heightmapTerrain, heightmapFileName, type Stage } from '../heightmap/pipeline'
import type { CoastlineEstimate, CoastlineSource } from '../heightmap/sources/overpass'
import type { ElevationSource } from '../heightmap/sources/terrarium'
import type { GenerateRequest } from '../generate/request'
import { findTowns, type FoundTowns, type TownSizing, type TownStage } from '../towns/pipeline'
import type { TownEstimate, TownSource } from '../towns/sources/overpass'
import { scenarioChunks } from './chunks'
import { buildRoadNetwork } from './crossings'
import { placeFarms, plantFields } from './farms'
import { ForestCollector, plantForests } from './forests'
import { noDrops, placeSites, type Industry, type SiteDrop } from './industries'
import { IndustryCollector, SITE_INDUSTRIES } from './industryInput'
import { INDUSTRY_TYPES } from './industryTypes'
import { placeTownIndustries } from './townIndustries'
import { RoadCollector } from './roadInput'
import { planRoads } from './roads'
import { needsQuestion, scenarioEstimate, type ScenarioEstimate } from './size'
import { mainRoadClasses, type ScenarioSource, type ScenarioSurvey } from './sources/overpass'
import { seaAndShore, terrainMap } from './terrain'
import { setVoidEdges } from './tiles'
import {
  buildHouses,
  placeTownCentres,
  streetBoxes,
  streetClasses,
  tileMetres,
  townArea,
  townInputs,
} from './towns'
import { buildWater } from './water'
import { WaterCollector } from './waterInput'
import { writeSavegame } from './savegame/writer'

export type ScenarioStage =
  | Exclude<Stage, 'encode'>
  | Exclude<TownStage, 'write'>
  | 'roads'
  | 'water'
  | 'forests'
  | 'zones'
  | 'green'
  | 'industries'
  | 'streets'
  | 'build'
  | 'write'

export interface ScenarioProgress {
  stage: ScenarioStage
  done: number
  total: number
  /** A download stage's bytes. */
  bytes?: StageBytes
}

export interface ScenarioDeps {
  elevation: ElevationSource
  coastline: CoastlineSource
  towns: TownSource
  data: ScenarioSource
  /** The dry-region grid (docs/climate/spec.md, "Dry regions"). */
  aridity: AriditySource
  /** Asked when the coastline download will be large; resolves false to cancel. */
  confirmCoastline: (estimate: CoastlineEstimate) => Promise<boolean>
  /**
   * Asked when the downloads come to over 100 MB: how to size the towns (`buildings` to go on
   * as asked), or null to cancel.
   */
  chooseLarge: (estimate: ScenarioEstimate) => Promise<TownSizing | null>
  onProgress?: (progress: ScenarioProgress) => void
  signal?: AbortSignal
}

/** A town as built, for the result panel. */
export interface ScenarioTown {
  name: string
  city: boolean
  /** The population of its houses, which OpenTTD counts again on loading. */
  population: number
  houses: number
}

export interface ScenarioStats {
  lakes: number
  rivers: number
  roadTiles: number
  bridges: number
  tunnels: number
  detours: number
  /** Roads that stop at a problem they couldn't get round. */
  unconnected: number
  houses: number
  treeTiles: number
  /** The sub-arctic snow line height, or null in other climates. */
  snowLine: number | null
  /** Clear and tree tiles written snowy. */
  snowTiles: number
  /** Sub-tropical tiles in the desert and the rainforest zone. */
  desertTiles: number
  rainforestTiles: number
  /** Of the desert tiles, those that are open land in a dry region rather than mapped desert. */
  dryFillTiles: number
  /** Industries built, by type name (`IndustryType.name`). */
  industries: Record<string, number>
  /** Sites that got no industry, by reason. */
  sitesDropped: Record<SiteDrop, number>
  /** Farm field tiles. */
  fieldTiles: number
}

export interface ScenarioResult {
  kind: 'scenario'
  /** The file, in parts (header first), for a `Blob`. */
  parts: Uint8Array[]
  fileName: string
  width: number
  height: number
  /** Largest first. Empty when the box has no towns: OpenTTD needs one before playing. */
  towns: ScenarioTown[]
  sizing: TownSizing | null
  stats: ScenarioStats
  attribution: string[]
}

/** `osm2ottd-<w>x<h>-<lat>_<lng>.scn`, named like the heightmap. */
/** The heightmap's name with `.scn`, and the climate unless it is temperate. */
export function scenarioFileName(
  grid: Parameters<typeof heightmapFileName>[0],
  climate: Climate = DEFAULT_CLIMATE,
): string {
  const suffix = climate === DEFAULT_CLIMATE ? '' : `-${climate}`
  return heightmapFileName(grid).replace(/\.png$/, `${suffix}.scn`)
}

/** A 32-bit FNV-1a hash of the request, so the same request always gives the same file. */
export function requestSeed(request: GenerateRequest): number {
  let h = 0x811c9dc5
  for (const c of JSON.stringify(request)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  return h >>> 0
}

/** Industries built, by type name. */
function industryCounts(industries: readonly Industry[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const ind of industries) {
    const { name } = INDUSTRY_TYPES[ind.type]
    out[name] = (out[name] ?? 0) + 1
  }
  return out
}

function cancelled(): FetchError {
  return new FetchError('The run was cancelled.', 'aborted', '')
}

export async function generateScenario(
  request: GenerateRequest,
  deps: ScenarioDeps,
): Promise<ScenarioResult> {
  const { signal } = deps
  const progress = (stage: ScenarioStage, done: number, total: number) =>
    deps.onProgress?.({ stage, done, total })
  const check = () => {
    if (signal?.aborted) throw cancelled()
  }
  const pieceProgress = (stage: ScenarioStage) => ({
    signal,
    onPiece: (done: number, total: number) => progress(stage, done, total),
  })
  /** A download stage's progress, with its bytes and the size check's estimate. */
  const download = (stage: ScenarioStage, megabytes?: number) => ({
    signal,
    ...downloadMeter((done, total, bytes) => deps.onProgress?.({ stage, done, total, bytes }), {
      estimate: megabytes === undefined ? undefined : megabytes * 1e6,
    }),
  })
  const { features } = request
  const towns = features.towns
  const roads = features.roads
  const water = !!features.water
  const forests = !!features.forests
  // Sub-tropical takes its rainforest from the forests, so downloads them even with Forests off.
  const tropic = request.climate === 'tropic'
  const industriesOn = !!features.industries
  // Forest industries come from the forest areas, downloaded with Forests off too, in every
  // climate, so switching climate downloads nothing more.
  const forestSites = industriesOn && !!SITE_INDUSTRIES.forest[request.climate]
  const forestAreas = forests || tropic || industriesOn

  // Terrain: the heightmap's image, turned for the orientation and imported counter clockwise
  // as OpenTTD does.
  const terrain = await heightmapTerrain(request, {
    elevation: deps.elevation,
    coastline: deps.coastline,
    confirmLarge: deps.confirmCoastline,
    onProgress: (p) => deps.onProgress?.(p as ScenarioProgress),
    signal,
  })
  check()
  const { grid } = terrain
  const attribution = [...terrain.attribution]
  const { image } = terrain
  const map = terrainMap(image.pixels, image.width, image.height, terrain.highestPeak)
  seaAndShore(map)
  const metres = tileMetres(grid)
  // Dry regions: where the box touches one, the green areas are downloaded in every climate, so
  // switching to sub-tropical downloads nothing more; only sub-tropical fills the dry land.
  const aridity = await deps.aridity.load(signal)
  check()
  const dry = touchesDry(aridity, request.bounds)

  // The survey and one size check for everything. The town pipeline hands its estimate over
  // when it has one; otherwise the check runs without it.
  // The desert and rainforest areas come with every scenario, whatever the climate.
  let sizing: TownSizing | null = null
  const surveys: { last?: ScenarioSurvey; estimate?: ScenarioEstimate } = {}
  const sizeCheck = async (townEstimate: TownEstimate | null): Promise<TownSizing | null> => {
    const survey = await deps.data.count(
      grid,
      {
        roads: roads ? { includeSecondary: !!roads.includeSecondary } : undefined,
        water,
        forests: forestAreas,
        zones: true,
        green: dry,
        industries: industriesOn,
      },
      pieceProgress('count'),
    )
    check()
    surveys.last = survey
    const estimate = scenarioEstimate(survey.counts, townEstimate, survey.cachedBytes)
    surveys.estimate = estimate
    sizing = needsQuestion(estimate) ? await deps.chooseLarge(estimate) : 'buildings'
    if (!sizing) throw cancelled()
    return sizing
  }
  let found: FoundTowns = { towns: [], dropped: 0, sizing: 'places' }
  if (towns) {
    found = await findTowns(request, {
      source: deps.towns,
      chooseLarge: sizeCheck,
      askAlways: true,
      onProgress: (p) => deps.onProgress?.(p as ScenarioProgress),
      signal,
    })
    check()
    attribution.push(deps.towns.attribution)
  }
  if (!sizing) await sizeCheck(null)
  const surveyed = surveys.last!
  const sized = surveys.estimate!
  const anyData = !!roads || water || forestAreas || industriesOn || found.towns.length > 0
  if (anyData && !attribution.includes(deps.data.attribution)) {
    attribution.push(deps.data.attribution)
  }

  // Downloads, each into its collector.
  const roadWays = new RoadCollector(grid)
  if (roads) {
    await deps.data.fetchRoads(
      surveyed,
      (w) => roadWays.addWays(w),
      download('roads', sized.roadsMegabytes),
    )
    check()
  }
  const waterIn = new WaterCollector(grid)
  if (water) {
    await deps.data.fetchWater(
      surveyed,
      { areas: (e) => waterIn.addAreas(e), lines: (w) => waterIn.addLines(w) },
      download('water', sized.waterMegabytes),
    )
    check()
  }
  const forestIn = new ForestCollector(grid)
  const zoneIn = new ZoneCollector(grid)
  const siteIn = new IndustryCollector(grid)
  if (forestAreas) {
    await deps.data.fetchForests(
      surveyed,
      (a) => {
        if (forests) forestIn.addAreas(a)
        if (tropic) zoneIn.addAreas(a)
        if (forestSites) siteIn.addElements(a)
      },
      download('forests', sized.forestsMegabytes),
    )
    check()
  }
  // Downloaded in every climate; only sub-tropical has the zones.
  await deps.data.fetchZones(
    surveyed,
    (a) => {
      if (tropic) zoneIn.addAreas(a)
    },
    download('zones', sized.zonesMegabytes),
  )
  check()
  if (dry) {
    await deps.data.fetchGreen(
      surveyed,
      (a) => {
        if (tropic) zoneIn.addAreas(a)
      },
      download('green', sized.greenMegabytes),
    )
    check()
  }
  if (industriesOn) {
    await deps.data.fetchIndustries(
      surveyed,
      (e) => siteIn.addElements(e),
      download('industries', sized.industriesMegabytes),
    )
    check()
  }

  // Town streets: the classes the tile size allows, but not those already downloaded whole.
  const area = townArea(map, grid, found)
  if (found.towns.length) {
    const whole = roads ? mainRoadClasses(!!roads.includeSecondary).split('|') : []
    const classes = streetClasses(metres).filter((c) => !whole.includes(c))
    const boxes = streetBoxes(map, grid, area)
    if (classes.length && boxes.length) {
      await deps.data.fetchStreets(
        grid,
        boxes,
        classes,
        (w) => roadWays.addWays(w, (t) => area.streets[t] > 0),
        download('streets'),
      )
      check()
    }
  }

  // Build, each step seeing what the earlier ones placed.
  const steps = 6
  progress('build', 0, steps)
  const waterStats = water ? buildWater(map, waterIn.input()) : null
  progress('build', 1, steps)
  const plan = planRoads(map, roadWays.lines())
  const net = buildRoadNetwork(map, plan.lines, {
    towns: area.centres.map((xy) => ({ xy })),
    townTiles: area.streets,
    startYear: request.startYear,
  })
  progress('build', 2, steps)
  placeTownCentres(map, area)
  // The snow line from the heights the roads and town centres leave, before the industries
  // level their land; after them nothing changes a height.
  const snow = request.climate === 'arctic' ? snowLine(map, request.snowCoverage) : null
  // The zones before the industries, whose climate rules read them, and before the houses, so the
  // towns' growth goals and the desert ground follow from them.
  if (tropic && dry) fillDry(map, zoneIn.mask, dryTiles(aridity, grid))
  const zones = tropic ? writeZones(map, zoneIn.mask) : null
  if (tropic && dry) attribution.push(ARIDITY_ATTRIBUTION)
  progress('build', 3, steps)
  const industries: Industry[] = []
  const sitesDropped: Record<SiteDrop, number> = industriesOn
    ? placeSites(map, siteIn.sites(), industries, {
        climate: request.climate,
        snowLine: snow,
        towns: area.centres,
      })
    : noDrops()
  if (industriesOn) {
    placeFarms(map, siteIn.masks, industries, {
      climate: request.climate,
      snowLine: snow,
      towns: area.centres,
      seed: requestSeed(request),
    })
  }
  progress('build', 4, steps)
  // Houses and trees take only clear land and trees, so leave the industries' tiles alone.
  const houses = buildHouses(map, area, request.startYear, (maxZ) =>
    houseSetAt(request.climate, maxZ, snow ?? DEFAULT_SNOW_LINE_HEIGHT),
  )
  // Each town's own industry, replacing houses near its centre.
  if (industriesOn && area.centres.length) {
    placeTownIndustries(map, industries, houses, {
      climate: request.climate,
      snowLine: snow,
      towns: area.centres,
    })
  }
  const trees = forests ? plantForests(map, forestIn.mask, request.climate) : null
  // Fields on the farmland the houses and trees left clear.
  const fieldTiles = industriesOn
    ? plantFields(map, industries, siteIn.masks.farmland, request.climate, snow)
    : 0
  progress('build', 5, steps)
  setVoidEdges(map)
  const snowy = snow === null ? null : writeSnow(map, snow)
  if (tropic) writeDesert(map)
  progress('build', 6, steps)
  check()

  // Write.
  progress('write', 0, 1)
  const records = townInputs(found.towns, area, houses)
  const parts = writeSavegame(
    scenarioChunks(map, {
      startYear: request.startYear,
      climate: request.climate,
      snowLine: snow ?? undefined,
      towns: records,
      industries,
      seed: requestSeed(request),
    }),
  )
  progress('write', 1, 1)

  const builtTowns: ScenarioTown[] = found.towns
    .map((t, k) => ({
      name: t.name,
      city: t.city,
      population: houses[k].population,
      houses: houses[k].houses,
    }))
    .sort((a, b) => b.population - a.population)
  return {
    kind: 'scenario',
    parts,
    fileName: scenarioFileName(grid, request.climate),
    width: map.sizeX,
    height: map.sizeY,
    towns: builtTowns,
    sizing: towns ? sizing : null,
    stats: {
      lakes: waterStats?.lakes ?? 0,
      rivers: waterStats?.rivers ?? 0,
      roadTiles: net.stats.roadTiles,
      bridges: net.stats.bridges,
      tunnels: net.stats.tunnels,
      detours: net.stats.detours,
      unconnected: net.stats.unconnected,
      houses: houses.reduce((n, h) => n + h.houses, 0),
      treeTiles: trees?.treeTiles ?? 0,
      snowLine: snow,
      snowTiles: snowy?.snowyGround ?? 0,
      desertTiles: zones?.desertTiles ?? 0,
      rainforestTiles: zones?.rainforestTiles ?? 0,
      dryFillTiles: zones?.dryFillTiles ?? 0,
      industries: industryCounts(industries),
      sitesDropped,
      fieldTiles,
    },
    attribution,
  }
}
