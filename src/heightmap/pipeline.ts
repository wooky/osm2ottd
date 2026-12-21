/**
 * The heightmap pipeline: from a GenerateRequest to a PNG OpenTTD can import.
 *
 * Pure apart from the injected data sources, so it runs the same in a Web Worker and in tests.
 * See docs/heightmap/spec.md, "Pipeline".
 */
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
import { heightmapRotation, rotationLabel } from '../state/openttd'
import { mapDimensions, recommendedHeight, seaFromElevation, toGrey } from './heights'
import { encodeGreyscalePng, type PngText } from './png'
import { createResampler } from './resample'
import {
  coastlinePieces,
  needsConfirmation,
  type CoastlineEstimate,
  type CoastlineSource,
} from './sources/overpass'
import type { ElevationSource } from './sources/terrarium'
import { planElevationTiles, type MapGrid } from './tiles'

export type Stage =
  'coastline-check' | 'coastline' | 'elevation' | 'classify' | 'heights' | 'encode'

export interface Progress {
  stage: Stage
  done: number
  total: number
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
  width: number
  height: number
  /** Recommended value for OpenTTD's "Highest peak" setting. */
  highestPeak: number
  attribution: string[]
}

/** `osm2ottd-<w>x<h>-<lat>_<lng>.png`, from the box center rounded to 3 decimals. */
export function heightmapFileName(grid: MapGrid): string {
  const center = unproject({
    x: (grid.rect.left + grid.rect.right) / 2,
    y: (grid.rect.top + grid.rect.bottom) / 2,
  })
  const lng = wrapLng(center.lng)
  return `osm2ottd-${grid.width}x${grid.height}-${center.lat.toFixed(3)}_${lng.toFixed(3)}.png`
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
  const { grid, grey, highestPeak, attribution } = await heightmapTerrain(request, deps)
  const rotation = heightmapRotation(request.openttd)
  const mapSize = mapDimensions(grid.width, grid.height, rotation)

  // Encode.
  deps.onProgress?.({ stage: 'encode', done: 0, total: 1 })
  const text: PngText[] = [
    ['Title', 'osm2ottd heightmap'],
    ['Software', `osm2ottd ${deps.appVersion}`],
    [
      'Description',
      `OpenTTD heightmap, ${grid.width}×${grid.height} tiles. Import into OpenTTD ` +
        `${request.openttd} with map size ${mapSize.sizeX}×${mapSize.sizeY}, heightmap rotation ` +
        `${rotationLabel(rotation).toLowerCase()}, highest peak ${highestPeak}.`,
    ],
    ['Copyright', attribution.join('\n')],
    ['osm2ottd request', JSON.stringify(request)],
  ]
  const png = encodeGreyscalePng(grey, grid.width, grid.height, text)
  deps.onProgress?.({ stage: 'encode', done: 1, total: 1 })

  return {
    kind: 'heightmap',
    png,
    fileName: heightmapFileName(grid),
    width: grid.width,
    height: grid.height,
    highestPeak,
    attribution,
  }
}

/** The heightmap before encoding: one grey level per tile, row by row from the north-west. */
export interface Terrain {
  grid: MapGrid
  grey: Uint8Array
  /** Recommended "Highest peak" for the request's rotation. */
  highestPeak: number
  attribution: string[]
}

/** The heightmap pipeline up to its grey levels and recommended Highest peak. */
export async function heightmapTerrain(
  request: GenerateRequest,
  deps: Omit<PipelineDeps, 'appVersion'>,
): Promise<Terrain> {
  const { signal } = deps
  const progress = (stage: Stage, done: number, total: number) =>
    deps.onProgress?.({ stage, done, total })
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
    const pieces = coastlinePieces(grid)
    progress('coastline-check', 0, 1)
    const estimate = await deps.coastline.estimate(pieces, signal)
    progress('coastline-check', 1, 1)
    check()
    if (needsConfirmation(estimate) && !(await deps.confirmLarge(estimate))) throw cancelled()

    const index = new CrossingIndex(grid.width, grid.height)
    progress('coastline', 0, pieces.length)
    await deps.coastline.fetchPieces(pieces, (way) => index.addWay(wayToTileCoords(grid, way)), {
      signal,
      onPiece: (done, total) => progress('coastline', done, total),
    })
    check()
    crossings = index
  }

  // Elevation.
  const resampler = createResampler(grid, plan.zoom, plan.tiles)
  let tilesDone = 0
  progress('elevation', 0, plan.tiles.length)
  await deps.elevation.fetchTiles(
    plan.tiles,
    (tile, elevations) => {
      resampler.add(tile, elevations)
      progress('elevation', ++tilesDone, plan.tiles.length)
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
  const { metresPerTile } = realWorldSize(request.bounds, grid.width, grid.height)
  const rotation = heightmapRotation(request.openttd)
  const highestPeak = recommendedHeight({
    elevations,
    sea,
    grey,
    width: grid.width,
    height: grid.height,
    metresPerTile,
    rotation,
  })
  progress('heights', 1, 1)

  const attribution = [deps.elevation.attribution]
  if (request.accurateCoastlines) attribution.push(deps.coastline.attribution)
  return { grid, grey, highestPeak, attribution }
}
