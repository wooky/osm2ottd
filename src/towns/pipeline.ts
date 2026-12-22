/**
 * The town pipeline: from a GenerateRequest to OpenTTD's town data JSON.
 *
 * Pure apart from the injected data source, so it runs the same in a Web Worker and in tests.
 * See docs/towns/spec.md, "Pipeline".
 */
import { FetchError } from '../heightmap/fetch'
import { mapGrid } from '../heightmap/tiles'
import type { GenerateRequest } from '../generate/request'
import { TileCounts } from './buildings'
import { chooseTowns, type Town } from './choose'
import { landUseTiles } from './landuse'
import { townsFileName, townsJson } from './output'
import { parsePlaces } from './places'
import { cellBounds } from '../cache/cells'
import { downloadMeter, type StageBytes } from '../cache/progress'
import { needsConfirmation, type TownEstimate, type TownSource } from './sources/overpass'
import { classifyTiles } from './tiles'

export type TownStage = 'places' | 'count' | 'buildings' | 'land-use' | 'towns' | 'write'

export interface TownProgress {
  stage: TownStage
  done: number
  total: number
  /** A download stage's bytes. */
  bytes?: StageBytes
}

/** What the towns are sized from: buildings, land use, or nothing (places only). */
export type TownSizing = 'buildings' | 'land-use' | 'places'

export interface TownDeps {
  source: TownSource
  /**
   * Asked when the building download will be large: which way to size the towns, or null to
   * cancel the run.
   */
  chooseLarge: (estimate: TownEstimate) => Promise<TownSizing | null>
  onProgress?: (progress: TownProgress) => void
  signal?: AbortSignal
  /**
   * Ask `chooseLarge` whatever the size, so a caller with more downloads of its own (the
   * scenario) can make one size check for everything.
   */
  askAlways?: boolean
}

export interface TownsResult {
  kind: 'towns'
  /** The file's text; empty when no towns were found. */
  json: string
  fileName: string
  /** In founding order, largest first. Empty when the box has no places to make towns of. */
  towns: Town[]
  /** Places left out because they were too close to a larger town. */
  dropped: number
  sizing: TownSizing
  attribution: string[]
}

/** The chosen towns with the land they were sized from, for building them into a scenario. */
export interface FoundTowns {
  /** In founding order, largest first. */
  towns: Town[]
  dropped: number
  sizing: TownSizing
  /** Per grid cell, its density (`classifyTiles`); undefined when sized from places only. */
  tiles?: Uint8Array
  /** Per grid cell, the index in `towns` of the town whose land it is, or -1. */
  owners?: Int32Array
}

function cancelled(): FetchError {
  return new FetchError('The run was cancelled.', 'aborted', '')
}

export async function generateTowns(
  request: GenerateRequest,
  deps: TownDeps,
): Promise<TownsResult> {
  const grid = mapGrid(request)
  const found = await findTowns(request, deps)
  deps.onProgress?.({ stage: 'write', done: 0, total: 1 })
  const json = found.towns.length ? townsJson(found.towns, grid) : ''
  deps.onProgress?.({ stage: 'write', done: 1, total: 1 })
  return {
    kind: 'towns',
    json,
    fileName: townsFileName(grid),
    towns: found.towns,
    dropped: found.dropped,
    sizing: found.sizing,
    attribution: [deps.source.attribution],
  }
}

/** The town pipeline up to its chosen towns: places, the size check, land, choosing. */
export async function findTowns(request: GenerateRequest, deps: TownDeps): Promise<FoundTowns> {
  const { signal, source } = deps
  const progress = (stage: TownStage, done: number, total: number) =>
    deps.onProgress?.({ stage, done, total })
  const meter = (stage: TownStage, megabytes?: number) =>
    downloadMeter((done, total, bytes) => deps.onProgress?.({ stage, done, total, bytes }), {
      estimate: megabytes === undefined ? undefined : megabytes * 1e6,
    })
  const check = () => {
    if (signal?.aborted) throw cancelled()
  }
  const options = request.features.towns ?? {}
  const includeVillages = options.includeVillages ?? false
  const englishNames = options.englishNames ?? false
  const grid = mapGrid(request)

  // Places, then the size check, unless there is no place to make a town of.
  const found = await source.places(grid, { signal, ...meter('places') })
  check()
  const places = parsePlaces(found, grid, { includeVillages, englishNames })
  if (places.length === 0) return { towns: [], dropped: 0, sizing: 'places' }
  const estimate = await source.count(grid, {
    signal,
    onPiece: (done, total) => progress('count', done, total),
  })
  check()

  let sizing: TownSizing = 'buildings'
  if (deps.askAlways || needsConfirmation(estimate)) {
    const choice = await deps.chooseLarge(estimate)
    if (!choice) throw cancelled()
    sizing = choice
  }

  // Buildings, land use, or neither.
  let tiles: Uint8Array | undefined
  if (sizing === 'buildings') {
    const counts = new TileCounts(grid)
    await source.fetchBuildings(estimate, (csv, cell) => counts.addCsv(csv, cellBounds(cell)), {
      signal,
      ...meter('buildings', estimate.buildingMegabytes),
    })
    check()
    progress('towns', 0, 1)
    tiles = classifyTiles(counts)
  } else if (sizing === 'land-use') {
    tiles = new Uint8Array(grid.width * grid.height)
    const out = tiles
    await source.fetchLandUse(estimate, (json) => landUseTiles(json, grid, out), {
      signal,
      ...meter('land-use', estimate.landUseMegabytes),
    })
    check()
  }

  // Towns.
  progress('towns', 0, 1)
  const { towns, dropped, owners } = chooseTowns(places, tiles, grid)
  progress('towns', 1, 1)
  return { towns, dropped, sizing, tiles, owners }
}
