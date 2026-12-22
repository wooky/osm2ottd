/**
 * Elevation from Terrain Tiles (Terrarium PNGs), fetched directly from the public S3 bucket.
 * See docs/heightmap/spec.md, "Data sources". Each tile's PNG bytes are kept in the download cache
 * under `terrarium:z/x/y` (docs/caching/spec.md, "Elevation"), so every output and every box
 * reading the same tile downloads it once.
 */
import { storeOf, tileKey, type DownloadCache } from '../../cache/store'
import { decodeTerrarium } from '../resample'
import { FetchError, fetchWithRetry, runLimited, type FetchDeps } from '../fetch'
import { SOURCE_TILE_SIZE, type SourceTile } from '../tiles'

export const TERRARIUM_MAX_ZOOM = 15
export const TERRARIUM_CONCURRENCY = 6
export const TERRARIUM_RETRY_DELAYS_MS = [500, 1000] as const
const SOURCE = 'Elevation data'
/** A Terrarium tile's PNG, on average (measured: 90.7 KB over the samples' 1,052 tiles). */
export const BYTES_PER_TERRARIUM_TILE = 91_000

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
   * arrives, with its size and whether it came from the cache. Rejects on the first tile that
   * fails after its retries.
   */
  fetchTiles(
    tiles: readonly SourceTile[],
    onTile: (tile: SourceTile, elevations: Int32Array, bytes?: TileBytes) => void,
    signal?: AbortSignal,
  ): Promise<void>
  /** How many of `tiles` the cache holds; none without one. */
  cachedTiles?(tiles: readonly SourceTile[]): Promise<number>
}

export interface TileBytes {
  bytes: number
  cached: boolean
}

export interface TerrariumOptions {
  deps?: FetchDeps
  decodePng?: DecodePng
  /** Where tiles are kept; the IndexedDB cache by default, none with null. */
  cache?: DownloadCache | null
}

export function createTerrariumSource(opts: TerrariumOptions = {}): ElevationSource {
  const decodePng = opts.decodePng ?? decodePngInBrowser
  const store = storeOf(opts.cache)

  /** A tile's RGBA bytes, or a FetchError if they can't be read. */
  async function decode(tile: SourceTile, png: ArrayBuffer, signal: AbortSignal) {
    let rgba
    try {
      rgba = await decodePng(new Blob([png]))
    } catch (e) {
      if (signal.aborted) throw new FetchError('The run was cancelled.', 'aborted', SOURCE)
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
    return rgba
  }

  return {
    maxZoom: TERRARIUM_MAX_ZOOM,
    attribution: TERRARIUM_ATTRIBUTION,
    async cachedTiles(tiles) {
      if (!store) return 0
      return (await store.rows(tiles.map((t) => tileKey(t.z, t.x, t.y)))).length
    },
    fetchTiles: (tiles, onTile, signal) =>
      runLimited(
        tiles,
        TERRARIUM_CONCURRENCY,
        async (tile, laneSignal) => {
          const key = tileKey(tile.z, tile.x, tile.y)
          const cached = await store?.get(key)
          if (cached instanceof ArrayBuffer) {
            const rgba = await decode(tile, cached, laneSignal).catch(async (e: unknown) => {
              if (laneSignal.aborted) throw e
              // A damaged entry: fetch the tile again.
              await store?.delete(key)
              return null
            })
            if (rgba) {
              return onTile(tile, decodeTerrarium(rgba), { bytes: cached.byteLength, cached: true })
            }
          }
          const res = await fetchWithRetry(
            terrariumUrl(tile),
            {},
            {
              source: SOURCE,
              retryDelaysMs: TERRARIUM_RETRY_DELAYS_MS,
              signal: laneSignal,
              deps: opts.deps,
            },
          )
          let png: ArrayBuffer
          try {
            png = await res.arrayBuffer()
          } catch (e) {
            if (laneSignal.aborted)
              throw new FetchError('The run was cancelled.', 'aborted', SOURCE)
            throw new FetchError(
              `${SOURCE}: tile ${tile.z}/${tile.x}/${tile.y} could not be read (${e instanceof Error ? e.message : String(e)}).`,
              'network',
              SOURCE,
            )
          }
          const rgba = await decode(tile, png, laneSignal)
          // Only tiles that decode are kept.
          await store?.put(key, 'terrarium', png)
          onTile(tile, decodeTerrarium(rgba), { bytes: png.byteLength, cached: false })
        },
        signal,
      ),
  }
}
