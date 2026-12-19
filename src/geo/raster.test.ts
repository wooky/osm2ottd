import { describe, expect, it } from 'vitest'
import { mapGrid } from '../heightmap/tiles'
import { latToY, lngToX, xToLng, yToLat } from './mercator'
import { areaLines, fillArea, lineCells, type Line } from './raster'

const grid = mapGrid({
  bounds: { west: 5, east: 5.5, north: 52.3, south: 52 },
  map: { width: 64, height: 64 },
})
/** A Mercator point at grid coordinates (u, v), in cells from the top-left corner. */
const at = (u: number, v: number) => ({
  x: grid.rect.left + u * grid.tileWidth,
  y: grid.rect.top + v * grid.tileHeight,
})
const line = (...points: [number, number][]): Line => points.map(([u, v]) => at(u, v))

describe('lineCells', () => {
  it('follows a straight line along a row', () => {
    expect(lineCells(line([2.5, 3.5], [6.5, 3.5]), grid)).toEqual([
      [2, 3],
      [3, 3],
      [4, 3],
      [5, 3],
      [6, 3],
    ])
  })

  it('keeps the line’s direction', () => {
    expect(lineCells(line([4.5, 1.5], [4.5, -0.5]), grid)).toEqual([
      [4, 1],
      [4, 0],
      [4, -1],
    ])
  })

  it('makes a diagonal 4-connected, along the column first', () => {
    const cells = lineCells(line([1.5, 1.5], [4.5, 4.5]), grid)
    expect(cells[0]).toEqual([1, 1])
    expect(cells[cells.length - 1]).toEqual([4, 4])
    for (let k = 1; k < cells.length; k++) {
      const [c0, r0] = cells[k - 1]
      const [c1, r1] = cells[k]
      expect(Math.abs(c1 - c0) + Math.abs(r1 - r0)).toBe(1)
    }
    // Through the exact corner between (1, 1) and (2, 2) it goes by (2, 1).
    expect(cells[1]).toEqual([2, 1])
    expect(cells).toHaveLength(7)
  })

  it('joins segments without repeating cells', () => {
    const cells = lineCells(line([0.5, 0.5], [2.2, 0.5], [2.7, 0.6], [2.7, 2.5]), grid)
    expect(cells).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [2, 1],
      [2, 2],
    ])
  })
})

describe('fillArea', () => {
  it('fills the cells whose centres lie inside, with holes', () => {
    const toLatLon = (u: number, v: number) => {
      const p = at(u, v)
      return { lat: yToLat(p.y), lon: xToLng(p.x) }
    }
    const ring = (u0: number, v0: number, u1: number, v1: number) =>
      [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
        [u0, v0],
      ].map(([u, v]) => toLatLon(u, v))
    const area = areaLines(
      {
        type: 'relation',
        id: 1,
        tags: { type: 'multipolygon' },
        members: [
          { type: 'way', role: 'outer', geometry: ring(2, 2, 8, 8) },
          { type: 'way', role: 'inner', geometry: ring(4, 4, 6, 6) },
        ],
      },
      grid,
    )
    const cells = new Set<number>()
    fillArea(area, grid, (cell) => cells.add(cell))
    expect(cells.size).toBe(36 - 4)
    expect(cells.has(2 * 64 + 2)).toBe(true)
    expect(cells.has(4 * 64 + 4)).toBe(false)
    expect(cells.has(8 * 64 + 8)).toBe(false)
    // Round trip of the helpers, for the record.
    expect(lngToX(toLatLon(3, 3).lon)).toBeCloseTo(at(3, 3).x, 12)
    expect(latToY(toLatLon(3, 3).lat)).toBeCloseTo(at(3, 3).y, 12)
  })
})
