/**
 * The scenario's map: OpenTTD's own per-tile arrays (`map_func.h`, `tile_map.h`), which the
 * build steps fill and the writer saves as they are. Tile (x, y) is at index `y * sizeX + x`.
 *
 * Heights are corners: `height[i]` is the height of tile i's north corner, and a tile's other
 * corners are the north corners of its neighbours at +x, +y and +x+y (docs/scenario/spec.md,
 * "Terrain"). Nothing checks the height rules when OpenTTD loads a file, so the build must keep
 * neighbouring heights within 1 of each other.
 */

export const MIN_MAP_SIZE = 64
export const MAX_MAP_SIZE = 4096

/** Tile classes (`TileType`), stored in the high 4 bits of the type byte. */
export const TileClass = {
  clear: 0,
  road: 2,
  house: 3,
  trees: 4,
  water: 6,
  void: 7,
  tunnelBridge: 9,
} as const
export type TileClass = (typeof TileClass)[keyof typeof TileClass]

/** Slope bits (`slope_type.h`). */
export const Slope = {
  flat: 0,
  W: 1,
  S: 2,
  E: 4,
  N: 8,
  steep: 0x10,
  NW: 8 | 1,
  SW: 2 | 1,
  SE: 2 | 4,
  NE: 8 | 4,
  EW: 4 | 1,
  NS: 8 | 2,
} as const

export function isMapSize(n: number): boolean {
  return Number.isInteger(n) && n >= MIN_MAP_SIZE && n <= MAX_MAP_SIZE && (n & (n - 1)) === 0
}

export class ScenarioMap {
  readonly sizeX: number
  readonly sizeY: number
  readonly size: number
  /** Tile class (bits 4–7), bridge above (bits 2–3), tropic zone (bits 0–1). */
  readonly type: Uint8Array
  /** Height of the north corner. */
  readonly height: Uint8Array
  readonly m1: Uint8Array
  readonly m2: Uint16Array
  readonly m3: Uint8Array
  readonly m4: Uint8Array
  readonly m5: Uint8Array
  readonly m6: Uint8Array
  readonly m7: Uint8Array
  readonly m8: Uint16Array

  /** A map of full grass at height 0. */
  constructor(sizeX: number, sizeY: number) {
    if (!isMapSize(sizeX) || !isMapSize(sizeY)) {
      throw new RangeError(`Invalid map size ${sizeX} × ${sizeY}`)
    }
    this.sizeX = sizeX
    this.sizeY = sizeY
    this.size = sizeX * sizeY
    this.type = new Uint8Array(this.size)
    this.height = new Uint8Array(this.size)
    this.m1 = new Uint8Array(this.size).fill(0x10) // OWNER_NONE
    this.m2 = new Uint16Array(this.size)
    this.m3 = new Uint8Array(this.size)
    this.m4 = new Uint8Array(this.size)
    this.m5 = new Uint8Array(this.size).fill(0x03) // grass, full density
    this.m6 = new Uint8Array(this.size)
    this.m7 = new Uint8Array(this.size)
    this.m8 = new Uint16Array(this.size)
  }

  get maxX(): number {
    return this.sizeX - 1
  }

  get maxY(): number {
    return this.sizeY - 1
  }

  index(x: number, y: number): number {
    return y * this.sizeX + x
  }

  x(i: number): number {
    return i % this.sizeX
  }

  y(i: number): number {
    return Math.floor(i / this.sizeX)
  }

  tileClass(i: number): number {
    return this.type[i] >> 4
  }

  /**
   * Whether a tile can hold anything (`IsInnerTile` with free-form edges, which the scenario
   * always has): every edge row and column is void.
   */
  isInner(x: number, y: number): boolean {
    return x > 0 && y > 0 && x < this.maxX && y < this.maxY
  }

  /** Corner height at the north corner of (x, y), clamped to the map like `TileHeight`. */
  cornerHeight(x: number, y: number): number {
    return this.height[this.index(Math.min(x, this.maxX), Math.min(y, this.maxY))]
  }

  /** The tile's slope and its lowest corner (`GetTileSlopeZ` in `tile_map.cpp`). */
  slope(x: number, y: number): { slope: number; z: number } {
    const n = this.cornerHeight(x, y)
    const w = this.cornerHeight(x + 1, y)
    const e = this.cornerHeight(x, y + 1)
    const s = this.cornerHeight(x + 1, y + 1)
    const z = Math.min(n, w, e, s)
    let slope = 0
    if (n > z) slope |= Slope.N
    if (e > z) slope |= Slope.E
    if (s > z) slope |= Slope.S
    if (w > z) slope |= Slope.W
    if (Math.max(n, w, e, s) - z === 2) slope |= Slope.steep
    return { slope, z }
  }

  /** The highest corner height on the map. */
  maxHeight(): number {
    let max = 0
    for (let i = 0; i < this.size; i++) if (this.height[i] > max) max = this.height[i]
    return max
  }

  /** Whether every two neighbouring corners differ by at most 1, as OpenTTD requires. */
  heightsValid(): boolean {
    for (let y = 0; y < this.sizeY; y++) {
      for (let x = 0; x < this.sizeX; x++) {
        const h = this.height[this.index(x, y)]
        if (x < this.maxX && Math.abs(h - this.height[this.index(x + 1, y)]) > 1) return false
        if (y < this.maxY && Math.abs(h - this.height[this.index(x, y + 1)]) > 1) return false
      }
    }
    return true
  }
}
