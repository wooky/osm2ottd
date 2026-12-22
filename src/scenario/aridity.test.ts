import { describe, expect, it } from 'vitest'
import { encodeGreyscalePng } from '../heightmap/png'
import { mapGrid } from '../heightmap/tiles'
import { decodeAridity, dryShare, dryTiles, touchesDry, type AridityGrid } from './aridity'
import { cellTile } from './cells'

/**
 * 8 × 4 cells of 45°: cell centres at longitudes −157.5, −112.5, … 157.5 and latitudes 67.5,
 * 22.5, −22.5, −67.5. Column 2 (−67.5°) and row 1 (22.5°) is fully dry, and so is the cell at the
 * antimeridian's west side, column 0 row 2.
 */
function grid(): AridityGrid {
  const share = new Uint8Array(8 * 4)
  share[1 * 8 + 2] = 255
  share[2 * 8 + 0] = 255
  return { width: 8, height: 4, share }
}

describe('dryShare', () => {
  it('is the cell’s share at its centre', () => {
    expect(dryShare(grid(), 22.5, -67.5)).toBe(1)
    expect(dryShare(grid(), 22.5, -22.5)).toBe(0)
  })

  it('blends the four nearest cells between their centres', () => {
    expect(dryShare(grid(), 22.5, -45)).toBeCloseTo(0.5) // halfway east
    expect(dryShare(grid(), 0, -67.5)).toBeCloseTo(0.5) // halfway south
    expect(dryShare(grid(), 0, -45)).toBeCloseTo(0.25)
  })

  it('wraps round the antimeridian', () => {
    expect(dryShare(grid(), -22.5, 180)).toBeCloseTo(0.5) // between columns 7 and 0
    expect(dryShare(grid(), -22.5, -180)).toBeCloseTo(0.5)
    expect(dryShare(grid(), -22.5, 202.5)).toBe(1) // an unwrapped longitude
  })

  it('holds the first and last rows beyond their centres, up to the poles', () => {
    const g = grid()
    g.share[0 * 8 + 5] = 255
    expect(dryShare(g, 90, 67.5)).toBe(1)
    expect(dryShare(g, 67.5, 67.5)).toBe(1)
    expect(dryShare(g, -90, 67.5)).toBe(0)
  })
})

describe('decodeAridity', () => {
  it('reads the grey PNG and checks its shape', () => {
    const { share } = grid()
    expect(decodeAridity(encodeGreyscalePng(share, 8, 4))).toEqual(grid())
    expect(() => decodeAridity(encodeGreyscalePng(new Uint8Array(16), 4, 4))).toThrow()
  })
})

describe('dryTiles', () => {
  // 64 × 64 tiles from 90° W to 30° W, 15° N to 30° N, round the dry cell's centre (67.5° W,
  // 22.5° N): the share falls from 1 there to half at 45° W and about a sixth at the east edge.
  const bounds = { north: 30, south: 15, west: -90, east: -30 }

  it('marks tiles whose centre is at least half dry', () => {
    const g = grid()
    const map = mapGrid({ bounds, map: { width: 64, height: 64 } })
    const mask = dryTiles(g, map)
    expect(mask[cellTile(map, 20, 32)]).toBe(1) // about 67° W
    expect(mask[cellTile(map, 44, 32)]).toBe(1) // about 48° W, just over half
    expect(mask[cellTile(map, 50, 32)]).toBe(0) // about 43° W, just under half
    expect(mask[cellTile(map, 63, 32)]).toBe(0)
    const dry = mask.reduce((a, v) => a + v, 0)
    expect(dry).toBeGreaterThan(0)
    expect(dry).toBeLessThan(64 * 64)
  })

  it('turns with the orientation', () => {
    const g = grid()
    const flat = mapGrid({ bounds, map: { width: 64, height: 64 } })
    const turned = mapGrid({ bounds, map: { width: 64, height: 64 }, orientation: 1 })
    const [a, b] = [dryTiles(g, flat), dryTiles(g, turned)]
    for (const [c, r] of [
      [5, 9],
      [60, 30],
      [32, 32],
    ]) {
      expect(b[cellTile(turned, c, r)]).toBe(a[cellTile(flat, c, r)])
    }
    expect(b).not.toEqual(a)
  })
})

describe('touchesDry', () => {
  it('finds a box whose places draw on a dry cell', () => {
    expect(touchesDry(grid(), { north: 30, south: 15, west: -90, east: -45 })).toBe(true)
    // Within half a cell of the dry cell's edge, its share blends in.
    expect(touchesDry(grid(), { north: 30, south: 15, west: -40, east: -30 })).toBe(true)
  })

  it('finds none far from every dry cell, or across the antimeridian from one', () => {
    expect(touchesDry(grid(), { north: 80, south: 70, west: 0, east: 20 })).toBe(false)
    expect(touchesDry(grid(), { north: -10, south: -20, west: 170, east: 190 })).toBe(true)
    expect(touchesDry(grid(), { north: 80, south: 70, west: 170, east: 190 })).toBe(false)
  })
})
