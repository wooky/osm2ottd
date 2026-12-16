import { describe, expect, it, vi } from 'vitest'
import {
  CrossingIndex,
  resolveUniformSide,
  seaMask,
  sideOfNearest,
  wayToTileCoords,
  type TilePoint,
} from './coastline'
import { mapGrid } from './tiles'

const W = 8
const H = 6

const pts = (...coords: [number, number][]): TilePoint[] => coords.map(([u, v]) => ({ u, v }))

/** Classify an 8×6 map from ways in map-tile coordinates; render sea as ~ and land as #. */
function classify(...ways: TilePoint[][]): string[] | null {
  const index = new CrossingIndex(W, H)
  for (const w of ways) index.addWay(w)
  const mask = seaMask(index)
  if (!mask) return null
  return Array.from({ length: H }, (_, r) =>
    Array.from(mask.subarray(r * W, (r + 1) * W), (s) => (s ? '~' : '#')).join(''),
  )
}

describe('seaMask', () => {
  it('reads a coast heading north: land west, sea east', () => {
    expect(classify(pts([3.2, 10], [3.2, -4]))).toEqual(Array(H).fill('###~~~~~'))
  })

  it('reads a coast heading south: sea west, land east', () => {
    expect(classify(pts([3.2, -4], [3.2, 10]))).toEqual(Array(H).fill('~~~#####'))
  })

  it('reads a coast heading east, which crosses only columns: land north, sea south', () => {
    expect(classify(pts([-2, 2.7], [10, 2.7]))).toEqual([
      '########',
      '########',
      '########',
      '~~~~~~~~',
      '~~~~~~~~',
      '~~~~~~~~',
    ])
  })

  it('reads a coast heading west: sea north, land south', () => {
    expect(classify(pts([10, 2.7], [-2, 2.7]))).toEqual([
      '~~~~~~~~',
      '~~~~~~~~',
      '~~~~~~~~',
      '########',
      '########',
      '########',
    ])
  })

  // Sea along the north, with a bay reaching south in columns 3–4. Land on the left throughout.
  const bay = pts([10, 1], [4.9, 1], [4.9, 4], [2.9, 4], [2.9, 1], [-2, 1])
  const bayMask = ['~~~~~~~~', '###~~###', '###~~###', '###~~###', '########', '########']

  it('reads a bay', () => {
    expect(classify(bay)).toEqual(bayMask)
  })

  it('reads the reversed bay as a peninsula', () => {
    const flip = (rows: string[]) =>
      rows.map((r) => r.replace(/[~#]/g, (c) => (c === '~' ? '#' : '~')))
    expect(classify([...bay].reverse())).toEqual(flip(bayMask))
  })

  // An island from u 2–5, v 2–4, drawn counter-clockwise on the map so its land is on the left.
  const island = pts([2, 2], [2, 4], [5, 4], [5, 2], [2, 2])

  it('reads an island that only some rows and columns cross', () => {
    // Rows 0, 1, 4, 5 and columns 0, 1, 5–7 have no crossings: they are filled from the rest.
    expect(classify(island)).toEqual([
      '~~~~~~~~',
      '~~~~~~~~',
      '~~###~~~',
      '~~###~~~',
      '~~~~~~~~',
      '~~~~~~~~',
    ])
  })

  it('reads a lake-shaped hole in land: an island drawn the other way round is sea', () => {
    expect(classify([...island].reverse())).toEqual([
      '########',
      '########',
      '##~~~###',
      '##~~~###',
      '########',
      '########',
    ])
  })

  it('counts a vertex lying exactly on a row of tile centers once', () => {
    // Heading south through a vertex at v = 2.5: sea west, land east, on every row.
    expect(classify(pts([3, -1], [3, 2.5], [3, 7]))).toEqual(Array(H).fill('~~~#####'))
  })

  it('classifies a coast lying exactly along a row of tile centers consistently', () => {
    // Heading east along v = 2.5: the row's own centers sit on the coastline and go to the sea side.
    expect(classify(pts([-2, 2.5], [10, 2.5]))).toEqual([
      '########',
      '########',
      '~~~~~~~~',
      '~~~~~~~~',
      '~~~~~~~~',
      '~~~~~~~~',
    ])
  })

  it('does not depend on the order ways are added', () => {
    const a = pts([2, 2], [2, 4], [5, 4])
    const b = pts([5, 4], [5, 2], [2, 2])
    expect(classify(b, a)).toEqual(classify(a, b))
    expect(classify(a, b)).toEqual(classify(island))
  })

  it('tolerates the same way added twice, as overlapping query pieces return it', () => {
    expect(classify(bay, bay)).toEqual(bayMask)
  })

  it('returns null when no coastline crosses the box', () => {
    expect(classify()).toBeNull()
    // A coastline entirely outside the box crosses none of its lines.
    expect(classify(pts([20, 20], [30, 20], [30, 30]))).toBeNull()
  })
})

describe('CrossingIndex.empty', () => {
  it('is true until a way crosses a line', () => {
    const index = new CrossingIndex(W, H)
    expect(index.empty).toBe(true)
    index.addWay(pts([20, 20], [30, 30]))
    expect(index.empty).toBe(true)
    index.addWay(pts([3.2, 10], [3.2, -4]))
    expect(index.empty).toBe(false)
  })
})

describe('wayToTileCoords', () => {
  it('projects into map-tile coordinates', () => {
    const grid = mapGrid({
      bounds: { west: 0, east: 10, north: 10, south: 0 },
      map: { width: 64, height: 64 },
    })
    const [nw, se] = wayToTileCoords(grid, [
      { lat: 10, lng: 0 },
      { lat: 0, lng: 10 },
    ])
    expect(nw.u).toBeCloseTo(0, 9)
    expect(nw.v).toBeCloseTo(0, 9)
    expect(se.u).toBeCloseTo(64, 9)
    expect(se.v).toBeCloseTo(64, 9)
  })

  it('unwraps longitudes for a box across the antimeridian', () => {
    // Box from 179° to 181°; OSM gives the east half as -180…-179.
    const grid = mapGrid({
      bounds: { west: 179, east: 181, north: 1, south: -1 },
      map: { width: 64, height: 64 },
    })
    const [west, east] = wayToTileCoords(grid, [
      { lat: 0, lng: 179.5 },
      { lat: 0, lng: -179.5 },
    ])
    expect(west.u).toBeCloseTo(16, 6)
    expect(east.u).toBeCloseTo(48, 6)
  })

  it('classifies across the antimeridian', () => {
    const grid = mapGrid({
      bounds: { west: 179, east: 181, north: 1, south: -1 },
      map: { width: 64, height: 64 },
    })
    // A coast at 180.5° (OSM: -179.5°) heading north: land west of it, sea east.
    const index = new CrossingIndex(64, 64)
    index.addWay(
      wayToTileCoords(grid, [
        { lat: -2, lng: -179.5 },
        { lat: 2, lng: -179.5 },
      ]),
    )
    const mask = seaMask(index)!
    expect(mask[10 * 64 + 47]).toBe(0)
    expect(mask[10 * 64 + 48]).toBe(1)
  })
})

describe('sideOfNearest', () => {
  it('uses the side of the nearest segment', () => {
    // Heading east: land north (smaller v), sea south.
    const way = pts([0, 0], [10, 0])
    expect(sideOfNearest([way], { u: 5, v: -1 })).toBe('land')
    expect(sideOfNearest([way], { u: 5, v: 1 })).toBe('sea')
  })

  it('prefers the nearer of several ways', () => {
    const near = pts([0, 1], [10, 1]) // heading east: point above it is land
    const far = pts([10, -5], [0, -5]) // heading west: point below it is land too, but farther
    expect(sideOfNearest([far, near], { u: 5, v: 0 })).toBe('land')
    const nearSea = pts([10, 1], [0, 1]) // heading west: point above it is sea
    expect(sideOfNearest([far, nearSea], { u: 5, v: 0 })).toBe('sea')
  })

  it('uses the turn at a vertex when the two segments disagree', () => {
    // East, then sharply back west-south-west: a thin wedge of sea between the two legs.
    // Beyond the tip the point is land, though the first leg's line alone would say sea.
    const way = pts([0, 0], [10, 0], [0, 1])
    expect(sideOfNearest([way], { u: 12, v: 0.3 })).toBe('land')
    // The same corner traced the other way round puts the point at sea.
    expect(sideOfNearest([[...way].reverse()], { u: 12, v: 0.3 })).toBe('sea')
  })

  it('finds the joining segment in another way', () => {
    const first = pts([0, 0], [10, 0])
    const second = pts([10, 0], [0, 1])
    expect(sideOfNearest([first, second], { u: 12, v: 0.3 })).toBe('land')
  })

  it('returns null without segments', () => {
    expect(sideOfNearest([], { u: 0, v: 0 })).toBeNull()
    expect(sideOfNearest([pts([1, 1])], { u: 0, v: 0 })).toBeNull()
  })
})

describe('resolveUniformSide', () => {
  const center = { u: 4, v: 3 }

  it('calls a box above sea level land without querying', async () => {
    const nearestCoastline = vi.fn(async () => [])
    expect(
      await resolveUniformSide({
        meanElevation: 12,
        centerElevation: 12,
        center,
        nearestCoastline,
      }),
    ).toBe('land')
    expect(nearestCoastline).not.toHaveBeenCalled()
  })

  it('takes the side of the nearest coastline within 20 km', async () => {
    // A coast heading north to the east of the center: the center is on its land (west) side.
    const nearestCoastline = vi.fn(async () => [pts([10, 10], [10, -10])])
    expect(
      await resolveUniformSide({
        meanElevation: -3,
        centerElevation: -3,
        center,
        nearestCoastline,
      }),
    ).toBe('land')
    expect(nearestCoastline).toHaveBeenCalledTimes(1)
    expect(nearestCoastline).toHaveBeenCalledWith(20_000)
  })

  it('widens to 200 km when nothing is within 20 km', async () => {
    const nearestCoastline = vi.fn(async (radius: number) =>
      radius > 20_000 ? [pts([10, -10], [10, 10])] : [],
    )
    expect(
      await resolveUniformSide({
        meanElevation: -20,
        centerElevation: -20,
        center,
        nearestCoastline,
      }),
    ).toBe('sea')
    expect(nearestCoastline.mock.calls.map(([r]) => r)).toEqual([20_000, 200_000])
  })

  it('falls back to depth when no coastline is within 200 km', async () => {
    const nearestCoastline = async () => []
    expect(
      await resolveUniformSide({
        meanElevation: -4000,
        centerElevation: -4000,
        center,
        nearestCoastline,
      }),
    ).toBe('sea')
    expect(
      await resolveUniformSide({
        meanElevation: -50,
        centerElevation: -50,
        center,
        nearestCoastline,
      }),
    ).toBe('land')
  })
})
