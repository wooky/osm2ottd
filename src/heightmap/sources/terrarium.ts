/**
 * Elevation from Terrain Tiles (Terrarium PNGs), fetched directly from the public S3 bucket.
 * See docs/heightmap/spec.md, "Data sources".
 */
import { decodeTerrarium } from '../resample'
import { FetchError, fetchWithRetry, runLimited, type FetchDeps } from '../fetch'
import { SOURCE_TILE_SIZE, type SourceTile } from '../tiles'

export const TERRARIUM_MAX_ZOOM = 15
export const TERRARIUM_CONCURRENCY = 6
export const TERRARIUM_RETRY_DELAYS_MS = [500, 1000] as const
const SOURCE = 'Elevation data'

export const TERRARIUM_ATTRIBUTION =
  'Elevation: Terrain Tiles (https://registry.opendata.aws/terrain-tiles). ' +
  'ETOPO1 terrain data, U.S. National Oceanic and Atmospheric Administration. ' +
  '3DEP (formerly NED), GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. ' +
  'Further regional sources (EU-DEM, Canada, Australia, Norway, Mexico, New Zealand, UK and others) ' +
  'as listed at https://github.com/tilezen/joerd/blob/master/docs/attribution.md. ' +
  'Modified by osm2ottd: resampled to the map grid and rescaled to 8-bit grey values.'

export function terrariumUrl(tile: Pick<SourceTile, 'z' | 'x' | 'y'>): string {
  return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${tile.z}/${tile.x}/${tile.y}.png`
}

/** Decodes a PNG to RGBA bytes, row-major, 4 bytes per pixel. */
export type DecodePng = (png: Blob) => Promise<ArrayLike<number> & { length: number }>

/**
 * Decode with the browser's image decoder, without colour management or premultiplication, so
 * the RGB bytes reach us as stored. Works in a Web Worker (OffscreenCanvas).
 */
export const decodePngInBrowser: DecodePng = async (png) => {
  const bitmap = await createImageBitmap(png, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  })
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('No 2D canvas context available')
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
  } finally {
    bitmap.close()
  }
}

export interface ElevationSource {
  readonly maxZoom: number
  readonly attribution: string
  /**
   * Download and decode `tiles`, calling `onTile` with each tile's elevations (1/256 m) as it
   * arrives. Rejects on the first tile that fails after its retries.
   */
  fetchTiles(
    tiles: readonly SourceTile[],
    onTile: (tile: SourceTile, elevations: Int32Array) => void,
    signal?: AbortSignal,
  ): Promise<void>
}

export function createTerrariumSource(
  opts: { deps?: FetchDeps; decodePng?: DecodePng } = {},
): ElevationSource {
  const decodePng = opts.decodePng ?? decodePngInBrowser
  return {
    maxZoom: TERRARIUM_MAX_ZOOM,
    attribution: TERRARIUM_ATTRIBUTION,
    fetchTiles: (tiles, onTile, signal) =>
      runLimited(
        tiles,
        TERRARIUM_CONCURRENCY,
        async (tile, laneSignal) => {
          const url = terrariumUrl(tile)
          const res = await fetchWithRetry(
            url,
            {},
            {
              source: SOURCE,
              retryDelaysMs: TERRARIUM_RETRY_DELAYS_MS,
              signal: laneSignal,
              deps: opts.deps,
            },
          )
          let rgba
          try {
            rgba = await decodePng(await res.blob())
          } catch (e) {
            if (laneSignal.aborted)
              throw new FetchError('The run was cancelled.', 'aborted', SOURCE)
            throw new FetchError(
              `${SOURCE}: tile ${tile.z}/${tile.x}/${tile.y} could not be decoded (${e instanceof Error ? e.message : String(e)}).`,
              'invalid',
              SOURCE,
            )
          }
          if (rgba.length !== SOURCE_TILE_SIZE * SOURCE_TILE_SIZE * 4) {
            throw new FetchError(
              `${SOURCE}: tile ${tile.z}/${tile.x}/${tile.y} is not ${SOURCE_TILE_SIZE}×${SOURCE_TILE_SIZE} pixels.`,
              'invalid',
              SOURCE,
            )
          }
          onTile(tile, decodeTerrarium(rgba))
        },
        signal,
      ),
  }
}
