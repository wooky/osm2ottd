import { describe, expect, it, vi } from 'vitest'
import type { FetchDeps } from '../../heightmap/fetch'
import {
  OVERPASS_RETRY_DELAYS_MS,
  OVERPASS_ENDPOINTS,
  type QueryBox,
} from '../../heightmap/sources/overpass'
import { mapGrid } from '../../heightmap/tiles'
import {
  buildingsQuery,
  COUNT_BATCH,
  countQuery,
  createTownSource,
  landUseQuery,
  MAX_PIECE_BUILDINGS,
  needsConfirmation,
  PIECE_DEGREES,
  placesQuery,
  quarters,
  SURVEY_MAX_PIECES,
  surveyQuery,
  TOWN_BUSY_MESSAGE,
  townPieces,
  type CountedPiece,
} from './overpass'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Deps whose fetch answers from `answer(query)` and records each query. */
function overpass(answer: (query: string) => Response | Promise<Response>) {
  const queries: string[] = []
  let inFlight = 0
  const fetch = vi.fn<FetchDeps['fetch']>(async (url, init) => {
    expect(OVERPASS_ENDPOINTS).toContain(url)
    expect(init?.method).toBe('POST')
    expect(++inFlight).toBe(1)
    const query = new URLSearchParams(String(init?.body)).get('data')!
    queries.push(query)
    try {
      return await answer(query)
    } finally {
      inFlight--
    }
  })
  const sleep = vi.fn<FetchDeps['sleep']>(async () => {})
  return { deps: { fetch, sleep }, queries, fetch, sleep }
}

/** Answers a count query from `buildingsIn(piece)` and `landUseIn(piece)`. */
function counting(
  buildingsIn: (p: QueryBox) => number,
  landUseIn: (p: QueryBox) => number = () => 0,
) {
  return (q: string) => {
    const boxes = [...q.matchAll(/way\["building"\]\(([^)]*)\)/g)].map((m) => {
      const [south, west, north, east] = m[1].split(',').map(Number)
      return { south, west, north, east }
    })
    return json({
      elements: boxes.flatMap((b) => [
        {
          type: 'count',
          id: 0,
          tags: { nodes: '0', ways: String(buildingsIn(b)), relations: '0', total: '0' },
        },
        {
          type: 'count',
          id: 0,
          tags: { nodes: '0', ways: String(landUseIn(b)), relations: '1', total: '0' },
        },
      ]),
    })
  }
}

const box: QueryBox = { south: 52, west: 5, north: 52.5, east: 5.5 }
const piece = (p: Partial<CountedPiece> = {}): CountedPiece => ({
  ...box,
  buildings: 3,
  landUse: 1,
  ...p,
})

describe('townPieces', () => {
  it(`splits the box into pieces of at most ${PIECE_DEGREES}°, without padding`, () => {
    const grid = mapGrid({
      bounds: { west: 3.4, east: 7.2, north: 53.4, south: 51.1 },
      map: { width: 1024, height: 1024 },
    })
    const pieces = townPieces(grid)
    expect(pieces).toHaveLength(8 * 5)
    for (const p of pieces) {
      expect(p.east - p.west).toBeLessThanOrEqual(PIECE_DEGREES)
      expect(p.north - p.south).toBeLessThanOrEqual(PIECE_DEGREES)
    }
    expect(Math.min(...pieces.map((p) => p.west))).toBeCloseTo(3.4, 9)
    expect(Math.max(...pieces.map((p) => p.north))).toBeCloseTo(53.4, 9)
  })

  it('splits at 180°', () => {
    const grid = mapGrid({
      bounds: { west: 179.8, east: 180.2, north: -17, south: -17.3 },
      map: { width: 64, height: 64 },
    })
    const pieces = townPieces(grid)
    expect(pieces.map((p) => [p.west, p.east].map((n) => Math.round(n * 10) / 10))).toEqual([
      [179.8, 180],
      [-180, -179.8],
    ])
  })
})

describe('queries', () => {
  it('asks for places with their tags and centres, villages only when included', () => {
    expect(placesQuery([box], true)).toBe(
      '[out:json][timeout:180];(nwr["place"~"^(city|town|village)$"](52,5,52.5,5.5););out tags center;',
    )
    expect(placesQuery([box, { ...box, west: -180, east: -179 }], false)).toBe(
      '[out:json][timeout:180];(nwr["place"~"^(city|town)$"](52,5,52.5,5.5);' +
        'nwr["place"~"^(city|town)$"](52,-180,52.5,-179););out tags center;',
    )
  })

  it('counts buildings and land use per piece', () => {
    expect(countQuery([box])).toBe(
      '[out:json][timeout:180];way["building"](52,5,52.5,5.5);out count;' +
        'wr["landuse"~"^(residential|commercial|retail)$"](52,5,52.5,5.5);out count;',
    )
  })

  it('asks for buildings as tab-separated CSV without a header', () => {
    expect(buildingsQuery(box)).toBe(
      '[out:csv(::lat,::lon,building,"building:levels",height;false;"\\t")][timeout:180];' +
        'way["building"](52,5,52.5,5.5);out center;',
    )
  })

  it('asks for land use with geometry', () => {
    expect(landUseQuery(box)).toBe(
      '[out:json][timeout:180];wr["landuse"~"^(residential|commercial|retail)$"](52,5,52.5,5.5);out geom;',
    )
  })
})

describe('quarters', () => {
  it('splits a piece into four that cover it', () => {
    expect(quarters(box)).toEqual([
      { south: 52.25, west: 5, north: 52.5, east: 5.25 },
      { south: 52.25, west: 5.25, north: 52.5, east: 5.5 },
      { south: 52, west: 5, north: 52.25, east: 5.25 },
      { south: 52, west: 5.25, north: 52.25, east: 5.5 },
    ])
  })
})

describe('createTownSource', () => {
  it('fetches places for each world copy of the box', async () => {
    const o = overpass(() =>
      json({ elements: [{ type: 'node', id: 1, lat: 0, lon: 0, tags: {} }] }),
    )
    const grid = mapGrid({
      bounds: { west: 179, east: 181, north: 1, south: -1 },
      map: { width: 64, height: 64 },
    })
    const places = await createTownSource({ deps: o.deps }).places(grid, false)
    expect(places.elements).toHaveLength(1)
    expect(o.queries).toHaveLength(1)
    expect(o.queries[0].match(/nwr/g)).toHaveLength(2)
    expect(o.queries[0]).toContain(',-180,')
  })

  it('counts in batches and estimates both downloads', async () => {
    const pieces = Array.from({ length: COUNT_BATCH + 2 }, (_, i) => ({
      ...box,
      west: i,
      east: i + 0.5,
    }))
    const o = overpass(
      counting(
        (p) => (p.west === 3 ? 0 : 100_000),
        (p) => (p.west < 2 ? 10 : 0),
      ),
    )
    const progress: [number, number][] = []
    const e = await createTownSource({ deps: o.deps }).count(pieces, {
      onPiece: (done, total) => progress.push([done, total]),
    })
    expect(o.queries).toEqual([
      countQuery(pieces.slice(0, COUNT_BATCH)),
      countQuery(pieces.slice(COUNT_BATCH)),
    ])
    expect(progress).toEqual([
      [COUNT_BATCH, COUNT_BATCH + 2],
      [COUNT_BATCH + 2, COUNT_BATCH + 2],
    ])
    expect(e.buildingPieces).toHaveLength(COUNT_BATCH + 1) // the empty one is dropped
    expect(e.buildings).toBe((COUNT_BATCH + 1) * 100_000)
    expect(e.buildingMegabytes).toBeCloseTo(e.buildings * 30e-6, 9)
    // Land use: 10 ways and 1 relation in the first two pieces, 1 relation elsewhere.
    expect(e.landUseAreas).toBe(2 * 11 + COUNT_BATCH)
    expect(e.landUseMegabytes).toBeCloseTo(e.landUseAreas * 1.6e-3, 9)
    expect(needsConfirmation(e)).toBe(true)
    expect(needsConfirmation({ ...e, buildingMegabytes: 100 })).toBe(false)
  })

  it('splits pieces with over 1 million buildings into four, repeatedly, and keeps map order', async () => {
    // Dense in the north-west corner: the piece and its north-west quarter both split.
    const o = overpass(
      counting((p) => {
        const size = p.north - p.south
        const nw = p.west === 5 && p.north === 52.5
        return nw && size > 0.2 ? MAX_PIECE_BUILDINGS + 1 : 1000
      }),
    )
    const e = await createTownSource({ deps: o.deps }).count([box])
    expect(o.queries).toHaveLength(3)
    expect(e.buildingPieces).toHaveLength(7)
    expect(e.buildingPieces.every((p) => p.buildings === 1000)).toBe(true)
    const order = e.buildingPieces.map((p) => [-p.north, p.west])
    expect(order).toEqual([...order].sort((a, b) => a[0] - b[0] || a[1] - b[1]))
    const area = e.buildingPieces.reduce((a, p) => a + (p.north - p.south) * (p.east - p.west), 0)
    expect(area).toBeCloseTo(0.25, 12)
  })

  it('rejects counts it cannot read', async () => {
    const o = overpass(() => json({ elements: [{ type: 'count', id: 0, tags: { ways: 'x' } }] }))
    await expect(createTownSource({ deps: o.deps }).count([box])).rejects.toMatchObject({
      kind: 'invalid',
    })
  })

  it('downloads building pieces one at a time and hands over each CSV', async () => {
    const pieces = [piece(), piece({ west: 5.5, east: 6, buildings: 2 })]
    const o = overpass(
      (q) =>
        new Response(
          q.includes(',5,')
            ? '52.1\t5.1\thouse\t\t\n52.2\t5.2\tyes\t3\t\n52.3\t5.3\tshed\t\t\n'
            : '52.1\t5.6\tyes\t\t\n52.2\t5.7\tyes\t\t\n',
        ),
    )
    const got: [string, number][] = []
    const progress: [number, number][] = []
    await createTownSource({ deps: o.deps }).fetchBuildings(
      pieces,
      (csv, p) => got.push([csv, p.west]),
      {
        onPiece: (d, t) => progress.push([d, t]),
      },
    )
    expect(o.queries).toEqual(pieces.map(buildingsQuery))
    expect(got.map(([csv, west]) => [csv.split('\n').length - 1, west])).toEqual([
      [3, 5],
      [2, 5.5],
    ])
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ])
  })

  it('rejects a building piece the server cut short', async () => {
    const o = overpass(() => new Response('52.1\t5.1\thouse\t\t\n'.repeat(900)))
    await expect(
      createTownSource({ deps: o.deps }).fetchBuildings([piece({ buildings: 1000 })], () => {}),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: expect.stringMatching(/900 of about 1000/),
    })
    // A few missing lines are the data changing between count and download.
    const ok = overpass(() => new Response('52.1\t5.1\thouse\t\t\r\n'.repeat(985)))
    await createTownSource({ deps: ok.deps }).fetchBuildings([piece({ buildings: 1000 })], () => {})
  })

  it('downloads a piece from the next server when one cuts it short', async () => {
    const answers = [900, 1000]
    const o = overpass(() => new Response('52.1\t5.1\thouse\t\t\n'.repeat(answers.shift() ?? 0)))
    const lines: number[] = []
    await createTownSource({ deps: o.deps }).fetchBuildings([piece({ buildings: 1000 })], (csv) =>
      lines.push(csv.split('\n').filter(Boolean).length),
    )
    expect(lines).toEqual([1000])
    expect(o.fetch).toHaveBeenCalledTimes(2)
    expect(o.sleep).not.toHaveBeenCalled()
  })

  it('downloads land-use pieces one at a time and hands over each answer', async () => {
    const area = { type: 'way', id: 1, tags: { landuse: 'residential' }, geometry: [] }
    const o = overpass(() => json({ elements: [area] }))
    const got: unknown[] = []
    await createTownSource({ deps: o.deps }).fetchLandUse([piece(), piece({ west: 6 })], (j) =>
      got.push(j.elements),
    )
    expect(o.queries).toEqual([landUseQuery(piece()), landUseQuery(piece({ west: 6 }))])
    expect(got).toEqual([[area], [area]])
  })

  it('reports a land-use query the server gave up on', async () => {
    const o = overpass(() =>
      json({ elements: [], remark: 'runtime error: Query run out of memory' }),
    )
    await expect(
      createTownSource({ deps: o.deps }).fetchLandUse([piece()], () => {}),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: expect.stringMatching(/^Town data: .*memory/),
    })
  })

  it('retries a busy server, then shows the town data busy message', async () => {
    const o = overpass(() => new Response('', { status: 504 }))
    await expect(
      createTownSource({ deps: o.deps }).fetchBuildings([piece()], () => {}),
    ).rejects.toMatchObject({
      kind: 'busy',
      message: TOWN_BUSY_MESSAGE,
    })
    expect(o.fetch).toHaveBeenCalledTimes(3 * OVERPASS_ENDPOINTS.length)
    expect(o.sleep.mock.calls.map(([ms]) => ms)).toEqual([...OVERPASS_RETRY_DELAYS_MS])
  })

  it('reports retries and recovers', async () => {
    const answers = [new Response('', { status: 429 })]
    const o = overpass(() => answers.shift() ?? new Response('52.1\t5.1\thouse\n'.repeat(3)))
    const onRetry = vi.fn()
    await createTownSource({ deps: o.deps, onRetry }).fetchBuildings([piece()], () => {})
    expect(onRetry).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'Town data', attempt: 1 }),
    )
  })

  it('stops when aborted, between pieces too', async () => {
    const controller = new AbortController()
    const o = overpass(() => {
      controller.abort()
      return new Response('52.1\t5.1\thouse\n'.repeat(3))
    })
    const onData = vi.fn()
    await expect(
      createTownSource({ deps: o.deps }).fetchBuildings([piece(), piece({ west: 6 })], onData, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ kind: 'aborted' })
    expect(o.fetch).toHaveBeenCalledTimes(1)
    expect(onData).toHaveBeenCalledTimes(1)
  })

  describe('survey', () => {
    const grid = mapGrid({
      bounds: { west: 5, east: 5.4, north: 52.4, south: 52.1 },
      map: { width: 64, height: 64 },
    })
    const place = { type: 'node', id: 1, lat: 52.2, lon: 5.2, tags: { place: 'town', name: 'A' } }

    it('asks for places and counts in one request for a small box', async () => {
      const pieces = townPieces(grid)
      expect(pieces.length).toBeLessThanOrEqual(SURVEY_MAX_PIECES)
      const o = overpass(async (q) => {
        const counted = await counting(
          () => 500,
          () => 2,
        )(q).json()
        return json({ elements: [place, ...counted.elements] })
      })
      const { places, estimate } = await createTownSource({ deps: o.deps }).survey(
        grid,
        true,
        pieces,
      )
      expect(o.queries).toHaveLength(1)
      expect(o.queries[0]).toContain('out tags center;way["building"]')
      expect(places.elements).toEqual([place])
      expect(estimate?.buildings).toBe(500 * pieces.length)
    })

    it('still splits a dense piece of a small box and counts its quarters', async () => {
      const o = overpass(async (q) => {
        const counted = await counting((p) =>
          p.north - p.south > 0.3 ? MAX_PIECE_BUILDINGS + 1 : 10,
        )(q).json()
        return json({ elements: [place, ...counted.elements] })
      })
      const { estimate } = await createTownSource({ deps: o.deps }).survey(grid, false, [box])
      expect(o.queries).toHaveLength(2)
      expect(o.queries[1]).toBe(countQuery(quarters(box)))
      expect(estimate?.buildingPieces).toHaveLength(4)
    })

    it('asks separately for a large box, and skips the counts without places', async () => {
      const pieces = Array.from({ length: SURVEY_MAX_PIECES + 1 }, (_, i) => ({
        ...box,
        west: i,
        east: i + 0.5,
      }))
      const empty = overpass(() => json({ elements: [] }))
      const none = await createTownSource({ deps: empty.deps }).survey(grid, false, pieces)
      expect(none.estimate).toBeNull()
      expect(empty.queries).toHaveLength(1)
      expect(empty.queries[0]).not.toContain('out count')

      const o = overpass((q) =>
        q.includes('out count') ? counting(() => 1)(q) : json({ elements: [place] }),
      )
      const found = await createTownSource({ deps: o.deps }).survey(grid, false, pieces)
      expect(o.queries).toHaveLength(2)
      expect(found.estimate?.buildingPieces).toHaveLength(pieces.length)
    })

    it('writes the places query followed by the counts', () => {
      expect(surveyQuery([box], false, [box])).toBe(
        placesQuery([box], false) + countQuery([box]).replace('[out:json][timeout:180];', ''),
      )
    })
  })
})
