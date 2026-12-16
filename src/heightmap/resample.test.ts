import { describe, expect, it } from 'vitest'
import { fromMercator, type MercatorRect } from '../geo/mercator'
import type { MapSize } from '../state/mapSize'
import { createResampler, decodeTerrarium, fillGaps, UNITS_PER_METRE } from './resample'
import {
  coveringTiles,
  mapGrid,
  SOURCE_TILE_SIZE,
  sourcePixelSize,
  tileCenter,
  type MapGrid,
  type SourceTile,
} from './tiles'

/** A map grid over `rect` (Mercator) with `width` × `height` tiles. */
function grid(rect: MercatorRect, width: MapSize, height: MapSize): MapGrid {
  return mapGrid({ bounds: fromMercator(rect), map: { width, height } })
}

/**
 * A decoded tile whose pixel values come from `f(x, y)` (metres) at each pixel center, in
 * unwrapped Mercator coordinates. Rounded to Terrarium's 1/256 m.
 */
function tileFrom(tile: SourceTile, f: (x: number, y: number) => number): Int32Array {
  const p = sourcePixelSize(tile.z)
  const out = new Int32Array(SOURCE_TILE_SIZE * SOURCE_TILE_SIZE)
  for (let j = 0; j < SOURCE_TILE_SIZE; j++) {
    for (let i = 0; i < SOURCE_TILE_SIZE; i++) {
      const x = (tile.column * SOURCE_TILE_SIZE + i + 0.5) * p
      const y = (tile.y * SOURCE_TILE_SIZE + j + 0.5) * p
      out[j * SOURCE_TILE_SIZE + i] = Math.round(f(x, y) * UNITS_PER_METRE)
    }
  }
  return out
}

function run(g: MapGrid, zoom: number, f: (x: number, y: number) => number, reverse = false) {
  const tiles = coveringTiles(g.rect, zoom, 1)
  const resampler = createResampler(g, zoom, tiles)
  for (const t of reverse ? [...tiles].reverse() : tiles) resampler.add(t, tileFrom(t, f))
  return { mode: resampler.mode, tiles, out: resampler.finish() }
}

/** Expect every map tile to match `f` at its center, within `tolerance` metres. */
function expectMatches(
  g: MapGrid,
  out: Float32Array,
  f: (x: number, y: number) => number,
  tolerance: number,
) {
  let worst = 0
  for (let row = 0; row < g.height; row++) {
    for (let col = 0; col < g.width; col++) {
      const c = tileCenter(g, col, row)
      worst = Math.max(worst, Math.abs(out[row * g.width + col] - f(c.x, c.y)))
    }
  }
  expect(worst).toBeLessThanOrEqual(tolerance)
}

describe('decodeTerrarium', () => {
  function rgba(...pixels: [number, number, number][]): Uint8Array {
    const out = new Uint8Array(SOURCE_TILE_SIZE * SOURCE_TILE_SIZE * 4)
    pixels.forEach(([r, g, b], i) => out.set([r, g, b, 255], i * 4))
    return out
  }

  it('decodes to 1/256 m integers', () => {
    const e = decodeTerrarium(
      rgba([128, 0, 0], [128, 1, 128], [127, 255, 0], [0, 0, 0], [255, 255, 255]),
    )
    expect([...e.subarray(0, 5)]).toEqual([
      0,
      1.5 * 256,
      -1 * 256,
      -32768 * 256,
      (32767 + 255 / 256) * 256,
    ])
  })

  it('rejects data that is not one 256×256 RGBA tile', () => {
    expect(() => decodeTerrarium(new Uint8Array(100))).toThrow(/256×256/)
  })
})

describe('createResampler', () => {
  // Zoom 10 pixels, used throughout.
  const z = 10
  const p = sourcePixelSize(z)
  // A box starting a little inside source tile (500, 300) and crossing into the next tile.
  const x0 = 500 * SOURCE_TILE_SIZE * p + 200 * p
  const y0 = 300 * SOURCE_TILE_SIZE * p + 180 * p

  // Elevation rising linearly with Mercator x and y, in metres.
  const ramp = (x: number, y: number) => (x - x0) * 4e6 - (y - y0) * 2e6 + 100

  describe('mean case (pixels no larger than tiles)', () => {
    // Tiles exactly two pixels wide, aligned to pixels: each map tile averages 2×2 pixels.
    const g = grid({ left: x0, top: y0, right: x0 + 128 * 2 * p, bottom: y0 + 64 * 2 * p }, 128, 64)

    it('is chosen when pixels are no larger than tiles', () => {
      expect(run(g, z, () => 0).mode).toBe('mean')
    })

    it('keeps a constant constant', () => {
      const { out } = run(g, z, () => -3.25)
      expect(new Set(out)).toEqual(new Set([-3.25]))
    })

    it('keeps a ramp a ramp across source tile seams', () => {
      const { out, tiles } = run(g, z, ramp)
      expect(new Set(tiles.map((t) => t.column)).size).toBeGreaterThan(1)
      expect(new Set(tiles.map((t) => t.y)).size).toBeGreaterThan(1)
      // The mean of 2×2 pixel centers is the tile center; only Terrarium rounding remains.
      expectMatches(g, out, ramp, 1 / UNITS_PER_METRE)
    })

    it('averages unaligned pixels with tiles up to two pixels wide', () => {
      // 1.37 pixels per tile, starting off-grid: every tile gets 1–4 pixels, never none.
      const t = 1.37 * p
      const g2 = grid(
        {
          left: x0 + 0.3 * p,
          top: y0 + 0.6 * p,
          right: x0 + 0.3 * p + 256 * t,
          bottom: y0 + 0.6 * p + 256 * t,
        },
        256,
        256,
      )
      const { out } = run(g2, z, ramp)
      // A linear ramp's mean over pixels in a tile is within half a pixel of the tile center.
      expectMatches(g2, out, ramp, 0.5 * p * (4e6 + 2e6) + 1 / UNITS_PER_METRE)
    })

    it('gives the same result whatever order tiles arrive in', () => {
      expect(run(g, z, ramp, true).out).toEqual(run(g, z, ramp).out)
    })

    it('places tiles across the antimeridian by their unwrapped column', () => {
      const n = 2 ** z
      const left = 1 - 40 * p
      const g2 = grid({ left, top: y0, right: left + 64 * 2 * p, bottom: y0 + 64 * 2 * p }, 64, 64)
      const f = (x: number) => (x - 1) * 1e6
      const { out, tiles } = run(g2, z, f)
      expect(tiles.some((t) => t.x === n - 1)).toBe(true)
      expect(tiles.some((t) => t.x === 0 && t.column === n)).toBe(true)
      expectMatches(g2, out, (x) => f(x), 1 / UNITS_PER_METRE)
    })
  })

  describe('bilinear case (zoom cap reached)', () => {
    // Tiles a quarter of a pixel wide.
    const g = grid(
      { left: x0, top: y0, right: x0 + 256 * 0.25 * p, bottom: y0 + 128 * 0.25 * p },
      256,
      128,
    )
    // Straddle a source tile corner: start 30 pixels before tile (501, 301).
    const xs = 501 * SOURCE_TILE_SIZE * p - 30 * p
    const ys = 301 * SOURCE_TILE_SIZE * p - 20 * p
    const gSeam = grid(
      { left: xs, top: ys, right: xs + 256 * 0.25 * p, bottom: ys + 256 * 0.25 * p },
      256,
      256,
    )

    it('is chosen when pixels are larger than tiles', () => {
      expect(run(g, z, () => 0).mode).toBe('bilinear')
    })

    it('keeps a constant constant', () => {
      const { out } = run(g, z, () => 12)
      expect(new Set(out)).toEqual(new Set([12]))
    })

    it('reproduces a ramp exactly, across a source tile corner', () => {
      const { out, tiles } = run(gSeam, z, ramp)
      expect(tiles.length).toBeGreaterThanOrEqual(4)
      // Bilinear interpolation of a linear function is exact; allow Terrarium and Float32 rounding.
      expectMatches(gSeam, out, ramp, 2 / UNITS_PER_METRE)
    })

    it('gives the same result whatever order tiles arrive in', () => {
      expect(run(gSeam, z, ramp, true).out).toEqual(run(gSeam, z, ramp).out)
    })

    it('places tiles across the antimeridian by their unwrapped column', () => {
      const left = 1 - 10 * p
      const g2 = grid(
        { left, top: y0, right: left + 128 * 0.25 * p, bottom: y0 + 64 * 0.25 * p },
        128,
        64,
      )
      const f = (x: number) => (x - 1) * 1e6
      const { out, tiles } = run(g2, z, f)
      expect(tiles.some((t) => t.x === 0 && t.column === 2 ** z)).toBe(true)
      expectMatches(g2, out, f, 2 / UNITS_PER_METRE)
    })
  })

  it('refuses to finish until every tile of the cover is added', () => {
    const z2 = 10
    const p2 = sourcePixelSize(z2)
    for (const tileSize of [2 * p2, 0.25 * p2]) {
      const g = grid(
        {
          left: 0.5 - 10 * p2,
          top: 0.5,
          right: 0.5 - 10 * p2 + 64 * tileSize,
          bottom: 0.5 + 64 * tileSize,
        },
        64,
        64,
      )
      const tiles = coveringTiles(g.rect, z2, 1)
      const r = createResampler(g, z2, tiles)
      r.add(
        tiles[0],
        tileFrom(tiles[0], () => 0),
      )
      expect(() => r.finish()).toThrow(/not added/)
    }
  })

  it('rejects a tile outside the cover, or the same tile twice', () => {
    const g = grid({ left: x0, top: y0, right: x0 + 64 * 2 * p, bottom: y0 + 64 * 2 * p }, 64, 64)
    const tiles = coveringTiles(g.rect, z)
    const r = createResampler(g, z, tiles)
    const data = tileFrom(tiles[0], () => 0)
    r.add(tiles[0], data)
    expect(() => r.add(tiles[0], data)).toThrow(/not in the cover/)
    expect(() => r.add({ z, x: 0, y: 0, column: 0 }, data)).toThrow(/not in the cover/)
  })
})

describe('fillGaps', () => {
  it('fills holes from known neighbours, ring by ring', () => {
    // 3×3 with only the center known: the edges fill first, then the corners from the edges.
    const values = new Float32Array([0, 0, 0, 0, 9, 0, 0, 0, 0])
    const known = new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0, 0])
    fillGaps(values, known, 3, 3)
    expect([...values]).toEqual([9, 9, 9, 9, 9, 9, 9, 9, 9])
    expect([...known]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1])
  })

  it('averages the known neighbours of a hole', () => {
    const values = new Float32Array([2, 0, 6])
    const known = new Uint8Array([1, 0, 1])
    fillGaps(values, known, 3, 1)
    expect([...values]).toEqual([2, 4, 6])
  })

  it('fails when nothing is known', () => {
    expect(() => fillGaps(new Float32Array(4), new Uint8Array(4), 2, 2)).toThrow(/No elevation/)
  })
})
