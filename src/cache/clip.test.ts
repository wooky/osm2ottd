import { describe, expect, it } from 'vitest'
import { cellAt } from './cells'
import { boundsMeet, elementBounds, elementIn, pointIn, rowInCell } from './clip'

const area = { south: 52, west: 5, north: 52.5, east: 5.5 }
/** A box across the antimeridian, longitudes unwrapped. */
const fiji = { south: -17, west: 179.5, north: -16.5, east: 180.5 }

const way = (...points: [number, number][]) => ({
  type: 'way',
  id: 1,
  geometry: points.map(([lat, lon]) => ({ lat, lon })),
})

describe('pointIn', () => {
  it('keeps points inside and on the edges', () => {
    expect(pointIn(area, 52.2, 5.2)).toBe(true)
    expect(pointIn(area, 52, 5)).toBe(true)
    expect(pointIn(area, 52.5, 5.5)).toBe(true)
    expect(pointIn(area, 52.51, 5.2)).toBe(false)
    expect(pointIn(area, 52.2, 4.99)).toBe(false)
  })

  it('finds points on both sides of the antimeridian', () => {
    expect(pointIn(fiji, -16.8, 179.8)).toBe(true)
    expect(pointIn(fiji, -16.8, -179.8)).toBe(true)
    expect(pointIn(fiji, -16.8, -179.4)).toBe(false)
  })
})

describe('boundsMeet', () => {
  it('meets overlapping and touching bounds', () => {
    expect(boundsMeet(area, { south: 52.4, west: 5.4, north: 53, east: 6 })).toBe(true)
    expect(boundsMeet(area, { south: 52.5, west: 5.5, north: 53, east: 6 })).toBe(true)
    expect(boundsMeet(area, { south: 51, west: 4, north: 53, east: 6 })).toBe(true)
    expect(boundsMeet(area, { south: 52.6, west: 5, north: 53, east: 6 })).toBe(false)
  })

  it('meets bounds across the antimeridian', () => {
    expect(boundsMeet(fiji, { south: -17, west: -179.9, north: -16.9, east: -179.7 })).toBe(true)
  })
})

describe('elementBounds', () => {
  it("takes a way's geometry, skipping gaps", () => {
    const w = way([52.1, 5.2], [52.3, 5.1])
    w.geometry.splice(1, 0, null as never)
    expect(elementBounds(w)).toEqual({ south: 52.1, north: 52.3, west: 5.1, east: 5.2 })
  })

  it("takes a relation's members' geometry", () => {
    const rel = {
      type: 'relation',
      id: 2,
      members: [
        {
          type: 'way',
          role: 'outer',
          geometry: [
            { lat: 1, lon: 2 },
            { lat: 3, lon: 4 },
          ],
        },
        { type: 'node', role: 'label' },
      ],
    }
    expect(elementBounds(rel)).toEqual({ south: 1, north: 3, west: 2, east: 4 })
  })

  it('is null without geometry', () => {
    expect(elementBounds({ type: 'node', id: 3, lat: 1, lon: 2 })).toBeNull()
  })
})

describe('elementIn', () => {
  it('keeps a way that crosses the area without a point in it', () => {
    expect(elementIn(area, way([51.9, 5.2], [52.6, 5.2]))).toBe(true)
  })

  it('drops a way outside the area', () => {
    expect(elementIn(area, way([52.6, 5.2], [52.7, 5.3]))).toBe(false)
  })

  it('keeps nodes and centres by their position', () => {
    expect(elementIn(area, { type: 'node', id: 1, lat: 52.2, lon: 5.2 })).toBe(true)
    expect(elementIn(area, { type: 'node', id: 1, lat: 53, lon: 5.2 })).toBe(false)
    expect(elementIn(area, { type: 'way', id: 1, center: { lat: 52.2, lon: 5.2 } })).toBe(true)
    expect(elementIn(area, { type: 'way', id: 1, center: { lat: 52.2, lon: 6 } })).toBe(false)
  })

  it('drops an element with no position', () => {
    expect(elementIn(area, { type: 'relation', id: 1 })).toBe(false)
  })
})

describe('rowInCell', () => {
  it('keeps the south and west edges but not the north and east ones', () => {
    const cell = cellAt(1, 52.1, 5.1) // 52–52.5, 5–5.5
    expect(rowInCell(cell, 52, 5)).toBe(true)
    expect(rowInCell(cell, 52.49, 5.49)).toBe(true)
    expect(rowInCell(cell, 52.5, 5.2)).toBe(false)
    expect(rowInCell(cell, 52.2, 5.5)).toBe(false)
  })

  it('counts a point on a shared edge in one cell only', () => {
    const a = cellAt(2, 52.1, 5.1)
    const b = cellAt(2, 52.1, 5.3)
    expect([rowInCell(a, 52.1, 5.25), rowInCell(b, 52.1, 5.25)]).toEqual([false, true])
  })

  it('wraps longitudes', () => {
    expect(rowInCell(cellAt(0, -17, -180), -16.5, 180)).toBe(true)
  })
})
