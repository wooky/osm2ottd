import { describe, expect, it, vi } from 'vitest'
import { fromMercator, toMercator } from '../../geo/mercator'
import type { FetchDeps } from '../fetch'
import { mapGrid } from '../tiles'
import {
  coastlinePieces,
  coastlineQuery,
  countQuery,
  createOverpassSource,
  MAX_PIECE_DEGREES,
  nearestQuery,
  needsConfirmation,
  OVERPASS_BUSY_MESSAGE,
  OVERPASS_RETRY_DELAYS_MS,
  OVERPASS_ENDPOINTS,
  type QueryBox,
} from './overpass'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Deps whose fetch answers from `answer(query)` and records each query. */
function overpass(answer: (query: string) => Response) {
  const queries: string[] = []
  const fetch = vi.fn<FetchDeps['fetch']>(async (url, init) => {
    expect(OVERPASS_ENDPOINTS).toContain(url)
    expect(init?.method).toBe('POST')
    const query = new URLSearchParams(String(init?.body)).get('data')!
    queries.push(query)
    return answer(query)
  })
  const sleep = vi.fn<FetchDeps['sleep']>(async () => {})
  return { deps: { fetch, sleep }, queries, fetch, sleep }
}

const way = (...coords: [number, number][]) => ({
  type: 'way',
  id: 1,
  nodes: coords.map((_, i) => i),
  geometry: coords.map(([lat, lon]) => ({ lat, lon })),
})

/** A square map grid over `box`. */
function gridFor(
  width: 64 | 256,
  box: { west: number; east: number; north: number; south: number },
) {
  return mapGrid({ bounds: box, map: { width, height: width } })
}

describe('coastlinePieces', () => {
  it('pads the box by two tiles', () => {
    const grid = gridFor(64, { west: 4, east: 5, north: 52.5, south: 51.9 })
    const [piece] = coastlinePieces(grid)
    const r = toMercator({
      west: piece.west,
      east: piece.east,
      north: piece.north,
      south: piece.south,
    })
    expect(r.left).toBeCloseTo(grid.rect.left - 2 * grid.tileWidth, 12)
    expect(r.right).toBeCloseTo(grid.rect.right + 2 * grid.tileWidth, 12)
    expect(r.top).toBeCloseTo(grid.rect.top - 2 * grid.tileHeight, 12)
    expect(r.bottom).toBeCloseTo(grid.rect.bottom + 2 * grid.tileHeight, 12)
  })

  it(`splits large boxes into pieces of at most ${MAX_PIECE_DEGREES}°, north to south then west to east`, () => {
    const grid = gridFor(256, { west: 0, east: 5, north: 64, south: 60 })
    const pieces = coastlinePieces(grid)
    for (const p of pieces) {
      expect(p.east - p.west).toBeLessThanOrEqual(MAX_PIECE_DEGREES)
      expect(p.north - p.south).toBeLessThanOrEqual(MAX_PIECE_DEGREES)
    }
    // Pieces tile the padded box without gaps.
    const west = Math.min(...pieces.map((p) => p.west))
    const east = Math.max(...pieces.map((p) => p.east))
    const area = pieces.reduce((a, p) => a + (p.east - p.west) * (p.north - p.south), 0)
    const north = Math.max(...pieces.map((p) => p.north))
    const south = Math.min(...pieces.map((p) => p.south))
    expect(area).toBeCloseTo((east - west) * (north - south), 9)
    const order = pieces.map((p) => [-p.north, p.west])
    expect(order).toEqual([...order].sort((a, b) => a[0] - b[0] || a[1] - b[1]))
  })

  it('splits a box across the antimeridian at 180°', () => {
    // 1.8° tall, so the padded box stays under 2° and isn't also split north–south.
    const grid = gridFor(64, { west: 179, east: 181, north: 0.9, south: -0.9 })
    const pieces = coastlinePieces(grid)
    expect(pieces).toHaveLength(2)
    const [a, b] = [...pieces].sort((p, q) => q.west - p.west)
    expect(a.east).toBe(180)
    expect(a.west).toBeLessThan(179)
    expect(b.west).toBe(-180)
    expect(b.east).toBeGreaterThan(-179)
  })

  it('splits a box whose padding alone crosses the antimeridian', () => {
    const rect = toMercator({ west: 178, east: 180, north: 1, south: -1 })
    const grid = mapGrid({ bounds: fromMercator(rect), map: { width: 64, height: 64 } })
    const pieces = coastlinePieces(grid)
    expect(pieces.some((p) => p.west === -180)).toBe(true)
    expect(pieces.every((p) => p.west >= -180 && p.east <= 180)).toBe(true)
  })

  it('stays within the Mercator latitude limit', () => {
    const grid = gridFor(64, { west: 0, east: 1, north: 85.05, south: 84.5 })
    const [piece] = coastlinePieces(grid)
    expect(piece.north).toBeLessThanOrEqual(85.0511287798066)
  })
})

describe('queries', () => {
  const box: QueryBox = { south: 52.3, west: 4.4, north: 52.45, east: 4.65 }

  it('asks for coastline geometry without tags', () => {
    expect(coastlineQuery(box)).toBe(
      '[out:json][timeout:180];way["natural"="coastline"](52.3,4.4,52.45,4.65);out skel geom;',
    )
  })

  it('counts the union of all pieces', () => {
    expect(countQuery([box, { ...box, west: 4.65, east: 5 }])).toBe(
      '[out:json][timeout:90];(way["natural"="coastline"](52.3,4.4,52.45,4.65);' +
        'way["natural"="coastline"](52.3,4.65,52.45,5););out count;',
    )
  })

  it('looks around a point', () => {
    expect(nearestQuery({ lat: 31.5, lng: 35.4 }, 20000)).toBe(
      '[out:json][timeout:90];way["natural"="coastline"](around:20000,31.5,35.4);out skel geom;',
    )
  })
})

describe('createOverpassSource', () => {
  const pieces: QueryBox[] = [
    { south: 0, west: 0, north: 1, east: 1 },
    { south: 0, west: 1, north: 1, east: 2 },
  ]

  it('estimates the download from the way count', async () => {
    const o = overpass(() =>
      json({ elements: [{ type: 'count', id: 0, tags: { ways: '30684', total: '30684' } }] }),
    )
    const estimate = await createOverpassSource({ deps: o.deps }).estimate(pieces)
    expect(o.queries).toEqual([countQuery(pieces)])
    expect(estimate.ways).toBe(30684)
    expect(estimate.megabytes).toBeCloseTo(53.1, 1)
    expect(estimate.seconds).toBeCloseTo(38, 6)
    expect(needsConfirmation(estimate)).toBe(false)
    expect(needsConfirmation({ ways: 0, megabytes: 101, seconds: 10 })).toBe(true)
    expect(needsConfirmation({ ways: 0, megabytes: 10, seconds: 121 })).toBe(true)
  })

  it('downloads pieces one at a time and hands over each way', async () => {
    let inFlight = 0
    const o = overpass((q) => {
      inFlight++
      expect(inFlight).toBe(1)
      inFlight--
      return json({
        elements: q.includes(',0,1,1)')
          ? [way([0.5, 0.2], [0.6, 0.3])]
          : [way([0.5, 1.2], [0.6, 1.3]), { type: 'node', id: 9 }],
      })
    })
    const got: number[][] = []
    const progress: [number, number][] = []
    await createOverpassSource({ deps: o.deps }).fetchPieces(
      pieces,
      (w) => got.push(w.map((p) => p.lng)),
      {
        onPiece: (done, total) => progress.push([done, total]),
      },
    )
    expect(o.queries).toEqual(pieces.map(coastlineQuery))
    expect(got).toEqual([
      [0.2, 0.3],
      [1.2, 1.3],
    ])
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ])
  })

  it('tries a busy Overpass 3 times with exponential backoff, then shows the busy message', async () => {
    for (const status of [429, 502, 504]) {
      const o = overpass(() => new Response('busy', { status }))
      await expect(
        createOverpassSource({ deps: o.deps }).fetchPieces(pieces, () => {}),
      ).rejects.toMatchObject({ kind: 'busy', message: OVERPASS_BUSY_MESSAGE })
      expect(o.fetch).toHaveBeenCalledTimes(3 * OVERPASS_ENDPOINTS.length)
      expect(o.sleep.mock.calls.map(([ms]) => ms)).toEqual([...OVERPASS_RETRY_DELAYS_MS])
      expect(OVERPASS_RETRY_DELAYS_MS).toEqual([2000, 4000])
    }
  })

  it('carries on when a busy Overpass recovers', async () => {
    const answers = [new Response('', { status: 502 }), new Response('', { status: 429 })]
    const o = overpass(() => answers.shift() ?? json({ elements: [] }))
    await createOverpassSource({ deps: o.deps }).nearest({ lat: 0, lng: 0 }, 20000)
    expect(o.fetch).toHaveBeenCalledTimes(3)
  })

  it('retries other failures twice', async () => {
    const answers = [new TypeError('Failed to fetch'), new Response('', { status: 500 })]
    const o = overpass(() => {
      const next = answers.shift()
      if (next instanceof Error) throw next
      return next ?? json({ elements: [] })
    })
    await createOverpassSource({ deps: o.deps }).nearest({ lat: 0, lng: 0 }, 20000)
    expect(o.fetch).toHaveBeenCalledTimes(3)
  })

  it('reports a query the server gave up on', async () => {
    const o = overpass(() =>
      json({ elements: [], remark: 'runtime error: Query timed out in "query" at line 1' }),
    )
    await expect(
      createOverpassSource({ deps: o.deps }).fetchPieces(pieces, () => {}),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: expect.stringMatching(/too large.*timed out/),
    })
  })

  it('reports an answer that is not JSON', async () => {
    const o = overpass(() => new Response('<html>oops</html>'))
    await expect(createOverpassSource({ deps: o.deps }).estimate(pieces)).rejects.toMatchObject({
      kind: 'invalid',
    })
  })

  it('returns the nearest coastline ways', async () => {
    const o = overpass(() => json({ elements: [way([31.6, 34.5], [31.7, 34.55])] }))
    const ways = await createOverpassSource({ deps: o.deps }).nearest(
      { lat: 31.5, lng: 35.4 },
      200000,
    )
    expect(o.queries).toEqual([nearestQuery({ lat: 31.5, lng: 35.4 }, 200000)])
    expect(ways).toEqual([
      [
        { lat: 31.6, lng: 34.5 },
        { lat: 31.7, lng: 34.55 },
      ],
    ])
  })
})
