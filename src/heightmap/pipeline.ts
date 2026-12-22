/**
 * The heightmap pipeline: from a GenerateRequest to a PNG OpenTTD can import.
 *
 * Pure apart from the injected data sources, so it runs the same in a Web Worker and in tests.
 * See docs/heightmap/spec.md, "Pipeline".
 */
import { downloadMeter, type StageBytes } from '../cache/progress'
import { orientImage } from '../geo/orientation'
import { unproject } from '../geo/mercator'
import { realWorldSize } from '../geo/measure'
import type { GenerateRequest } from '../generate/request'
import {
  CrossingIndex,
  resolveUniformSide,
  seaMask,
  wayToTileCoords,
  type TilePoint,
} from './coastline'
import { FetchError } from './fetch'
import { recommendedHeight, seaFromElevation, toGrey } from './heights'
import { encodeGreyscalePng, type PngText } from './png'
import { createResampler } from './resample'
import { needsConfirmation, type CoastlineEstimate, type CoastlineSource } from './sources/overpass'
import { BYTES_PER_TERRARIUM_TILE, type ElevationSource } from './sources/terrarium'
import { planElevationTiles, type MapGrid } from './tiles'

export type Stage =
  'coastline-check' | 'coastline' | 'elevation' | 'classify' | 'heights' | 'encode'

export interface Progress {
  stage: Stage
  done: number
  total: number
  /** A download stage's bytes. */
  bytes?: StageBytes
}

export interface PipelineDeps {
  elevation: ElevationSource
  coastline: CoastlineSource
  /** Asked when the coastline download will be large; resolves false to cancel the run. */
  confirmLarge: (estimate: CoastlineEstimate) => Promise<boolean>
  onProgress?: (progress: Progress) => void
  appVersion: string
  signal?: AbortSignal
}

export interface HeightmapResult {
  kind: 'heightmap'
  png: Uint8Array
  fileName: string
  /** The image's size, which is OpenTTD's map size (X × Y) for it. */
  width: number
  height: number
  /** Recommended value for OpenTTD's "Highest peak" setting. */
  highestPeak: number
  attribution: string[]
}

/**
 * `osm2ottd-<w>x<h>-<lat>_<lng>.png`, from the box's size and center rounded to 3 decimals, with
 * `-turn<q>` before `.png` when OpenTTD's axes are turned (orientation `q` ≠ 0).
 */
export function heightmapFileName(grid: MapGrid): string {
  const center = unproject({
    x: (grid.rect.left + grid.rect.right) / 2,
    y: (grid.rect.top + grid.rect.bottom) / 2,
  })
  const lng = wrapLng(center.lng)
  const turn = grid.orientation ? `-turn${grid.orientation}` : ''
  return `osm2ottd-${grid.width}x${grid.height}-${center.lat.toFixed(3)}_${lng.toFixed(3)}${turn}.png`
}

/** Longitude wrapped into [-180, 180). */
function wrapLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180
}

function cancelled(): FetchError {
  return new FetchError('The run was cancelled.', 'aborted', '')
}

export async function generateHeightmap(
  request: GenerateRequest,
  deps: PipelineDeps,
): Promise<HeightmapResult> {
  const { grid, image, highestPeak, attribution } = await heightmapTerrain(request, deps)
  // Encode.
  deps.onProgress?.({ stage: 'encode', done: 0, total: 1 })
  const text: PngText[] = [
    ['Title', 'osm2ottd heightmap'],
    ['Software', `osm2ottd ${deps.appVersion}`],
    [
      'Description',
      `OpenTTD heightmap, ${image.width}×${image.height} tiles. Import into OpenTTD ` +
        `with map size ${image.width}×${image.height}, heightmap rotation counter clockwise, ` +
        `highest peak ${highestPeak}.`,
    ],
    ['Copyright', attribution.join('\n')],
    ['osm2ottd request', JSON.stringify(request)],
  ]
  const png = encodeGreyscalePng(image.pixels, image.width, image.height, text)
  deps.onProgress?.({ stage: 'encode', done: 1, total: 1 })

  return {
    kind: 'heightmap',
    png,
    fileName: heightmapFileName(grid),
    width: image.width,
    height: image.height,
    highestPeak,
    attribution,
  }
}

/** The heightmap before encoding. */
export interface Terrain {
  grid: MapGrid
  /** One grey level per grid cell, row by row from the north-west. */
  grey: Uint8Array
  /**
   * The image to save: the grey levels turned for the grid's orientation, so that OpenTTD's
   * counter-clockwise import gives the chosen orientation (`geo/orientation.ts`).
   */
  image: { pixels: Uint8Array; width: number; height: number }
  /** Recommended "Highest peak". */
  highestPeak: number
  attribution: string[]
}

/** The heightmap pipeline up to its grey levels and recommended Highest peak. */
export async function heightmapTerrain(
  request: GenerateRequest,
  deps: Omit<PipelineDeps, 'appVersion'>,
): Promise<Terrain> {
  const { signal } = deps
  const progress = (stage: Stage, done: number, total: number, bytes?: StageBytes) =>
    deps.onProgress?.({ stage, done, total, ...(bytes && { bytes }) })
  const check = () => {
    if (signal?.aborted) throw cancelled()
  }

  // Plan.
  const plan = planElevationTiles(request, deps.elevation.maxZoom)
  const { grid } = plan

  // Coastlines, only when asked for, and first: if Overpass is busy, fail before downloading any
  // elevation.
  let crossings: CrossingIndex | null = null
  if (request.accurateCoastlines) {
    progress('coastline-check', 0, 1)
    const estimate = await deps.coastline.estimate(grid, signal)
    progress('coastline-check', 1, 1)
    check()
    if (needsConfirmation(estimate) && !(await deps.confirmLarge(estimate))) throw cancelled()

    const index = new CrossingIndex(grid.width, grid.height)
    const meter = downloadMeter((d, t, b) => progress('coastline', d, t, b), {
      estimate: estimate.megabytes * 1e6,
    })
    await deps.coastline.fetchCoastlines(
      grid,
      estimate,
      (way) => index.addWay(wayToTileCoords(grid, way)),
      { signal, ...meter },
    )
    check()
    crossings = index
  }

  // Elevation.
  const resampler = createResampler(grid, plan.zoom, plan.tiles)
  let tilesDone = 0
  const tiles = plan.tiles.length
  const cachedTiles = (await deps.elevation.cachedTiles?.(plan.tiles)) ?? 0
  check()
  const meter = downloadMeter((d, t, b) => progress('elevation', d, t, b), {
    estimate: (tiles - cachedTiles) * BYTES_PER_TERRARIUM_TILE,
    total: tiles,
  })
  await deps.elevation.fetchTiles(
    plan.tiles,
    (tile, elevations, size) => {
      resampler.add(tile, elevations)
      if (size) meter.onBytes(size.bytes, size.cached)
      meter.onPiece(++tilesDone, tiles)
    },
    signal,
  )
  check()
  const elevations = resampler.finish()

  // Sea and land.
  progress('classify', 0, 1)
  // Without coastlines, elevation alone decides; with them, the crossings do, unless the box has
  // no coastline in it, in which case it is all land or all sea.
  let sea = crossings ? seaMask(crossings) : seaFromElevation(elevations)
  if (!sea) {
    const center: TilePoint = { u: grid.width / 2, v: grid.height / 2 }
    const centerLatLng = unproject({
      x: grid.rect.left + center.u * grid.tileWidth,
      y: grid.rect.top + center.v * grid.tileHeight,
    })
    let sum = 0
    for (const e of elevations) sum += e
    const side = await resolveUniformSide({
      meanElevation: sum / elevations.length,
      centerElevation:
        elevations[Math.floor(grid.height / 2) * grid.width + Math.floor(grid.width / 2)],
      center,
      nearestCoastline: async (radius) => {
        // Overpass wants longitudes in [-180, 180); wayToTileCoords unwraps the answer again.
        const query = { lat: centerLatLng.lat, lng: wrapLng(centerLatLng.lng) }
        const ways = await deps.coastline.nearest(query, radius, signal)
        return ways.map((way) => wayToTileCoords(grid, way))
      },
    })
    sea = new Uint8Array(elevations.length).fill(side === 'sea' ? 1 : 0)
  }
  progress('classify', 1, 1)
  check()

  // Heights.
  progress('heights', 0, 1)
  const grey = toGrey(elevations, sea)
  const image = orientImage(grey, grid.width, grid.height, grid.orientation)
  const { metresPerTile } = realWorldSize(request.bounds, grid.width, grid.height)
  // OpenTTD's slope fixing scans from tile (0, 0), so it is simulated on the turned image.
  const highestPeak = recommendedHeight({
    elevations,
    sea,
    grey: image.pixels,
    width: image.width,
    height: image.height,
    metresPerTile,
  })
  progress('heights', 1, 1)

  const attribution = [deps.elevation.attribution]
  if (request.accurateCoastlines) attribution.push(deps.coastline.attribution)
  return { grid, grey, image, highestPeak, attribution }
}
