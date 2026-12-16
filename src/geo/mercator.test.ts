import { describe, expect, it } from 'vitest'
import {
  fromMercator,
  latToY,
  MAX_LAT,
  normalizeLongitudes,
  project,
  toMercator,
  unproject,
  yToLat,
} from './mercator'

describe('mercator', () => {
  it('maps the equator and prime meridian to the middle of the world', () => {
    expect(project({ lat: 0, lng: 0 })).toEqual({ x: 0.5, y: 0.5 })
  })

  it('maps the Mercator limit latitudes to the top and bottom edges', () => {
    expect(latToY(MAX_LAT)).toBeCloseTo(0, 9)
    expect(latToY(-MAX_LAT)).toBeCloseTo(1, 9)
  })

  it('clamps latitudes beyond the Mercator limit', () => {
    expect(latToY(89.9)).toBeCloseTo(0, 9)
    expect(latToY(-90)).toBeCloseTo(1, 9)
  })

  it('round-trips points, including unwrapped longitudes', () => {
    for (const p of [
      { lat: 51.5, lng: -0.12 },
      { lat: -33.9, lng: 151.2 },
      { lat: 70, lng: 190 },
      { lat: -80, lng: -200 },
    ]) {
      const back = unproject(project(p))
      expect(back.lat).toBeCloseTo(p.lat, 9)
      expect(back.lng).toBeCloseTo(p.lng, 9)
    }
    expect(yToLat(latToY(45))).toBeCloseTo(45, 9)
  })

  it('round-trips bounds', () => {
    const b = { north: 60, south: 50, east: 20, west: 0 }
    const back = fromMercator(toMercator(b))
    for (const k of ['north', 'south', 'east', 'west'] as const) {
      expect(back[k]).toBeCloseTo(b[k], 9)
    }
  })
})

describe('normalizeLongitudes', () => {
  it.each([
    [10, 20, 10, 20],
    [-190, -170, 170, 190],
    [370, 380, 10, 20],
    [180, 200, -180, -160],
  ])('shifts west %s / east %s to %s / %s', (west, east, w, e) => {
    const b = normalizeLongitudes({ north: 1, south: 0, west, east })
    expect([b.west, b.east]).toEqual([w, e])
  })
})
