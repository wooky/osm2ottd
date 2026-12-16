/**
 * Elevation decoding and resampling: from source tiles to one elevation per map tile.
 *
 * Elevations are carried as integers in units of 1/256 m (Terrarium's own precision), so sums
 * are exact and the result doesn't depend on the order tiles arrive in.
 */
import { SOURCE_TILE_SIZE, sourcePixelSize, type MapGrid, type SourceTile } from './tiles'

/** Elevation units per metre. */
export const UNITS_PER_METRE = 256

const PIXELS = SOURCE_TILE_SIZE * SOURCE_TILE_SIZE
const TERRARIUM_OFFSET = 32768 * UNITS_PER_METRE

/**
 * Decode a Terrarium tile from RGBA bytes (as `getImageData` returns them) into elevations in
 * 1/256 m: `(R × 256 + G) × 256 + B − 32768 × 256`. Alpha is ignored.
 */
export function decodeTerrarium(rgba: ArrayLike<number>): Int32Array {
  if (rgba.length !== PIXELS * 4) {
    throw new Error(
      `Expected a ${SOURCE_TILE_SIZE}×${SOURCE_TILE_SIZE} RGBA tile, got ${rgba.length} bytes`,
    )
  }
  const out = new Int32Array(PIXELS)
  for (let i = 0; i < PIXELS; i++) {
    out[i] = (rgba[i * 4] * 256 + rgba[i * 4 + 1]) * 256 + rgba[i * 4 + 2] - TERRARIUM_OFFSET
  }
  return out
}

/** Collects decoded source tiles and produces one elevation (metres) per map tile. */
export interface Resampler {
  /** `mean` when source pixels are no larger than map tiles, `bilinear` at the zoom cap. */
  readonly mode: 'mean' | 'bilinear'
  /** Add one decoded tile (`SOURCE_TILE_SIZE`² elevations in 1/256 m, row-major). */
  add(tile: SourceTile, elevations: Int32Array): void
  /** Elevations in metres, row-major, `grid.width × grid.height`. */
  finish(): Float32Array
}

/**
 * Choose the resampling for `grid` at `zoom`. `tiles` is the cover from `coveringTiles`; the
 * bilinear case needs it to lay out its mosaic.
 */
export function createResampler(
  grid: MapGrid,
  zoom: number,
  tiles: readonly SourceTile[],
): Resampler {
  const pixel = sourcePixelSize(zoom)
  return pixel > Math.min(grid.tileWidth, grid.tileHeight)
    ? new BilinearResampler(grid, zoom, tiles)
    : new MeanResampler(grid, zoom, tiles)
}

/** Tracks which tiles of the cover have been added. */
class Cover {
  private readonly pending = new Set<string>()

  constructor(tiles: readonly SourceTile[]) {
    if (tiles.length === 0) throw new Error('No source tiles cover the map')
    for (const t of tiles) this.pending.add(Cover.key(t))
  }

  private static key(t: SourceTile): string {
    return `${t.column},${t.y}`
  }

  mark(t: SourceTile): void {
    if (!this.pending.delete(Cover.key(t))) {
      throw new Error(`Tile ${t.z}/${t.x}/${t.y} is not in the cover, or was added twice`)
    }
  }

  check(): void {
    if (this.pending.size > 0) throw new Error(`${this.pending.size} source tiles were not added`)
  }
}

/**
 * Each source pixel adds into the map tile containing its center. Memory is bounded by the map:
 * tiles can be dropped once added.
 */
class MeanResampler implements Resampler {
  readonly mode = 'mean'
  private readonly sums: Int32Array
  private readonly counts: Uint16Array
  private readonly cover: Cover

  constructor(
    private readonly grid: MapGrid,
    private readonly zoom: number,
    tiles: readonly SourceTile[],
  ) {
    this.cover = new Cover(tiles)
    // Sums are Int32 and a Terrarium value is at most ±TERRARIUM_OFFSET: guard against more
    // pixels per tile than that can hold.
    const pixel = sourcePixelSize(zoom)
    const perAxis = Math.floor(Math.max(grid.tileWidth, grid.tileHeight) / pixel) + 1
    if (perAxis * perAxis * TERRARIUM_OFFSET > 2 ** 31 - 1) {
      throw new Error(`Zoom ${zoom} is too fine for this map: ${perAxis}² source pixels per tile`)
    }
    this.sums = new Int32Array(grid.width * grid.height)
    this.counts = new Uint16Array(grid.width * grid.height)
  }

  add(tile: SourceTile, elevations: Int32Array): void {
    this.cover.mark(tile)
    const { grid } = this
    const pixel = sourcePixelSize(this.zoom)
    // Map column for each pixel column of this tile, and map row for each pixel row (-1: outside).
    const cols = new Int32Array(SOURCE_TILE_SIZE)
    const rows = new Int32Array(SOURCE_TILE_SIZE)
    for (let i = 0; i < SOURCE_TILE_SIZE; i++) {
      const x = (tile.column * SOURCE_TILE_SIZE + i + 0.5) * pixel
      const y = (tile.y * SOURCE_TILE_SIZE + i + 0.5) * pixel
      const col = Math.floor((x - grid.rect.left) / grid.tileWidth)
      const row = Math.floor((y - grid.rect.top) / grid.tileHeight)
      cols[i] = col >= 0 && col < grid.width ? col : -1
      rows[i] = row >= 0 && row < grid.height ? row : -1
    }
    for (let j = 0; j < SOURCE_TILE_SIZE; j++) {
      const row = rows[j]
      if (row < 0) continue
      for (let i = 0; i < SOURCE_TILE_SIZE; i++) {
        const col = cols[i]
        if (col < 0) continue
        const k = row * grid.width + col
        this.sums[k] += elevations[j * SOURCE_TILE_SIZE + i]
        this.counts[k]++
      }
    }
  }

  finish(): Float32Array {
    this.cover.check()
    const { width, height } = this.grid
    const out = new Float32Array(width * height)
    const known = new Uint8Array(width * height)
    for (let k = 0; k < out.length; k++) {
      if (this.counts[k] > 0) {
        out[k] = this.sums[k] / this.counts[k] / UNITS_PER_METRE
        known[k] = 1
      }
    }
    // Rounding at exact tile/pixel alignment can leave a tile without a pixel center.
    fillGaps(out, known, width, height)
    return out
  }
}

/**
 * Fill values whose `known` flag is 0 with the mean of their known 4-neighbours, one ring at a
 * time, so the result is deterministic. Updates `values` and `known` in place.
 */
export function fillGaps(values: Float32Array, known: Uint8Array, width: number, height: number) {
  let missing = known.reduce((n, k) => n + (k ? 0 : 1), 0)
  if (missing === values.length) throw new Error('No elevation data covers the map')
  while (missing > 0) {
    const filled: number[] = []
    for (let k = 0; k < values.length; k++) {
      if (known[k]) continue
      const x = k % width
      const y = (k - x) / width
      let sum = 0
      let n = 0
      for (const [dx, dy] of NEIGHBOURS) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
        const nk = ny * width + nx
        if (known[nk]) {
          sum += values[nk]
          n++
        }
      }
      if (n > 0) {
        values[k] = sum / n
        filled.push(k)
      }
    }
    for (const k of filled) known[k] = 1
    missing -= filled.length
  }
}

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

/**
 * Source pixels are larger than map tiles: lay the covering tiles out as one mosaic and sample it
 * bilinearly at each tile center, so small boxes come out smooth instead of blocky.
 */
class BilinearResampler implements Resampler {
  readonly mode = 'bilinear'
  private readonly mosaic: Int32Array
  private readonly firstColumn: number
  private readonly firstRow: number
  private readonly columns: number
  private readonly rows: number
  private readonly cover: Cover

  constructor(
    private readonly grid: MapGrid,
    private readonly zoom: number,
    tiles: readonly SourceTile[],
  ) {
    this.cover = new Cover(tiles)
    this.firstColumn = Math.min(...tiles.map((t) => t.column))
    this.firstRow = Math.min(...tiles.map((t) => t.y))
    this.columns = Math.max(...tiles.map((t) => t.column)) - this.firstColumn + 1
    this.rows = Math.max(...tiles.map((t) => t.y)) - this.firstRow + 1
    this.mosaic = new Int32Array(this.columns * this.rows * PIXELS)
  }

  private slot(tile: SourceTile): number {
    const c = tile.column - this.firstColumn
    const r = tile.y - this.firstRow
    if (c < 0 || r < 0 || c >= this.columns || r >= this.rows) {
      throw new Error(`Tile ${tile.z}/${tile.x}/${tile.y} is outside the cover`)
    }
    return r * this.columns + c
  }

  add(tile: SourceTile, elevations: Int32Array): void {
    this.cover.mark(tile)
    const slot = this.slot(tile)
    const c = slot % this.columns
    const r = (slot - c) / this.columns
    const stride = this.columns * SOURCE_TILE_SIZE
    for (let j = 0; j < SOURCE_TILE_SIZE; j++) {
      const dst = (r * SOURCE_TILE_SIZE + j) * stride + c * SOURCE_TILE_SIZE
      this.mosaic.set(elevations.subarray(j * SOURCE_TILE_SIZE, (j + 1) * SOURCE_TILE_SIZE), dst)
    }
  }

  finish(): Float32Array {
    const { grid } = this
    this.cover.check()
    const pixel = sourcePixelSize(this.zoom)
    const stride = this.columns * SOURCE_TILE_SIZE
    const maxI = stride - 1
    const maxJ = this.rows * SOURCE_TILE_SIZE - 1
    const originI = this.firstColumn * SOURCE_TILE_SIZE
    const originJ = this.firstRow * SOURCE_TILE_SIZE
    const at = (i: number, j: number) => this.mosaic[clamp(j, 0, maxJ) * stride + clamp(i, 0, maxI)]

    const out = new Float32Array(grid.width * grid.height)
    for (let row = 0; row < grid.height; row++) {
      // Position in mosaic pixels, measured from pixel centers.
      const py = (grid.rect.top + (row + 0.5) * grid.tileHeight) / pixel - 0.5 - originJ
      const j0 = Math.floor(py)
      const fy = py - j0
      for (let col = 0; col < grid.width; col++) {
        const px = (grid.rect.left + (col + 0.5) * grid.tileWidth) / pixel - 0.5 - originI
        const i0 = Math.floor(px)
        const fx = px - i0
        const top = at(i0, j0) * (1 - fx) + at(i0 + 1, j0) * fx
        const bottom = at(i0, j0 + 1) * (1 - fx) + at(i0 + 1, j0 + 1) * fx
        out[row * grid.width + col] = (top * (1 - fy) + bottom * fy) / UNITS_PER_METRE
      }
    }
    return out
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}
