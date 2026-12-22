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
  industry: 8,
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
    const [cn, cw, ce, cs] = this.corners(x, y)
    const n = this.height[cn]
    const w = this.height[cw]
    const e = this.height[ce]
    const s = this.height[cs]
    const z = Math.min(n, w, e, s)
    let slope = 0
    if (n > z) slope |= Slope.N
    if (e > z) slope |= Slope.E
    if (s > z) slope |= Slope.S
    if (w > z) slope |= Slope.W
    if (Math.max(n, w, e, s) - z === 2) slope |= Slope.steep
    return { slope, z }
  }

  /**
   * The indices of a tile's four corners in `height`: north, west (+x), east (+y), south (+x+y).
   * On the last row and column they are clamped to the map, as in `slope`.
   */
  corners(x: number, y: number): [n: number, w: number, e: number, s: number] {
    const x1 = Math.min(x + 1, this.maxX)
    const y1 = Math.min(y + 1, this.maxY)
    return [this.index(x, y), this.index(x1, y), this.index(x, y1), this.index(x1, y1)]
  }

  /**
   * Lowers the given corners to at most `height`, then lowers whatever around them now stands more
   * than 1 above a neighbour, as `FixSlopes` would but only where something changed. The result
   * is the highest valid terrain at or below the old one with those corners at `height`, so heights
   * that were valid stay valid. Returns the indices of every corner it lowered (a corner may appear
   * more than once).
   */
  lowerCorners(corners: Iterable<number>, height: number): number[] {
    const changed: number[] = []
    for (const c of corners) {
      if (this.height[c] > height) {
        this.height[c] = height
        changed.push(c)
      }
    }
    for (let k = 0; k < changed.length; k++) {
      const c = changed[k]
      const limit = this.height[c] + 1
      const x = c % this.sizeX
      if (x > 0) this.lowerNeighbour(c - 1, limit, changed)
      if (x < this.maxX) this.lowerNeighbour(c + 1, limit, changed)
      if (c >= this.sizeX) this.lowerNeighbour(c - this.sizeX, limit, changed)
      if (c + this.sizeX < this.size) this.lowerNeighbour(c + this.sizeX, limit, changed)
    }
    return changed
  }

  /**
   * Makes the heights valid again after the given corners were set directly (raised or lowered),
   * by lowering only: a set corner more than 1 above a neighbour comes down to 1 above it, and
   * anything more than 1 above a lowered corner comes down too, outward from there. Every pair of
   * neighbours that is out of step must include one of `corners`. Returns every corner it lowered
   * (a corner may appear more than once).
   */
  settle(corners: Iterable<number>): number[] {
    const changed: number[] = []
    const queue = [...corners]
    for (let k = 0; k < queue.length; k++) {
      const c = queue[k]
      const x = c % this.sizeX
      const around = this.cornerNeighbours(c, x)
      let low = 255
      for (const n of around) if (this.height[n] < low) low = this.height[n]
      if (this.height[c] > low + 1) {
        this.height[c] = low + 1
        changed.push(c)
      }
      const limit = this.height[c] + 1
      for (const n of around) {
        if (this.height[n] > limit) {
          this.height[n] = limit
          changed.push(n)
          queue.push(n)
        }
      }
    }
    return changed
  }

  /** The up to four corners next to corner `c` (at column `x`). */
  private cornerNeighbours(c: number, x: number): number[] {
    const out: number[] = []
    if (x > 0) out.push(c - 1)
    if (x < this.maxX) out.push(c + 1)
    if (c >= this.sizeX) out.push(c - this.sizeX)
    if (c + this.sizeX < this.size) out.push(c + this.sizeX)
    return out
  }

  /**
   * The corners `lowerCorners(corners, height)` would lower, without lowering them, so a caller
   * can check what a change would touch first. Each corner appears once.
   */
  lowerCornersDryRun(corners: Iterable<number>, height: number): number[] {
    const lowered = new Map<number, number>()
    const h = (c: number) => lowered.get(c) ?? this.height[c]
    const queue: number[] = []
    for (const c of corners) {
      if (h(c) > height) {
        lowered.set(c, height)
        queue.push(c)
      }
    }
    for (let k = 0; k < queue.length; k++) {
      const c = queue[k]
      const limit = h(c) + 1
      for (const n of this.cornerNeighbours(c, c % this.sizeX)) {
        if (h(n) > limit) {
          lowered.set(n, limit)
          queue.push(n)
        }
      }
    }
    return [...lowered.keys()]
  }

  private lowerNeighbour(c: number, limit: number, changed: number[]): void {
    if (this.height[c] > limit) {
      this.height[c] = limit
      changed.push(c)
    }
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
