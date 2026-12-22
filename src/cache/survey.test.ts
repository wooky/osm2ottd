import { describe, expect, it, vi } from 'vitest'
import type { FetchDeps } from '../heightmap/fetch'
import { parseCellName, cellName } from './cells'
import { JSON_HEADER, type CellDownload } from './downloads'
import { countKey, createMemoryStore, cellKey } from './store'
import { countQuery, surveyCells } from './survey'
import { COUNTS_PER_REQUEST } from './tuning'

const download = (name: 'forests' | 'water', tag: string): CellDownload => ({
  name,
  kind: `${name}.1`,
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `way["${tag}"](${b.south},${b.west},${b.north},${b.east});`,
  output: 'out geom;',
  coarsest: 1,
})
const forests = download('forests', 'forest')
const water = download('water', 'water')

/** A server whose counts are `total(statement)`. */
function counting(total: (statement: string) => number) {
  const queries: string[] = []
  const fetch = vi.fn<FetchDeps['fetch']>(async (_url, init) => {
    const query = new URLSearchParams(String(init?.body)).get('data')!
    queries.push(query)
    const parts = query.slice(JSON_HEADER.length).split('out count;').slice(0, -1)
    const elements = parts.map((p) => ({ type: 'count', tags: { total: String(total(p)) } }))
    return new Response(JSON.stringify({ elements }))
  })
  const request = {
    source: 'Test data',
    busyMessage: 'Busy.',
    endpoints: ['https://one.test/api/interpreter'],
    deps: { fetch, sleep: async () => {} },
  }
  return { fetch, queries, request }
}

const cells = ['52,5/00', '52,5/01', '52,5/02'].map(parseCellName)

describe('surveyCells', () => {
  it("counts several downloads' cells in one request, in order", async () => {
    const server = counting((p) => (p.includes('forest') ? 5 : p.includes('52.75,5,') ? 0 : 2))
    const [f, w] = await surveyCells(
      [
        { download: forests, cells },
        { download: water, cells },
      ],
      { store: null, request: server.request },
    )
    expect(server.queries).toEqual([
      countQuery(
        [
          { download: forests, cells },
          { download: water, cells },
        ],
        [...cells.map((cell) => ({ item: 0, cell })), ...cells.map((cell) => ({ item: 1, cell }))],
      ),
    ])
    expect(f.count).toBe(15)
    expect(f.cells.map(cellName)).toEqual(['52,5/00', '52,5/01', '52,5/02'])
    // The water cell with nothing in it isn't fetched.
    expect(w.cells.map(cellName)).toEqual(['52,5/01', '52,5/02'])
    expect([...w.counts]).toEqual([
      ['52,5/01', 2],
      ['52,5/02', 2],
    ])
  })

  it('caches the counts, and counts only what the cache lacks', async () => {
    const store = createMemoryStore()
    await surveyCells([{ download: forests, cells }], {
      store,
      request: counting(() => 3).request,
    })
    expect(await store.get(countKey(forests.kind, '52,5/01'))).toBe('3')
    const again = counting(() => 3)
    const more = [...cells, parseCellName('52,5/03')]
    const [f] = await surveyCells([{ download: forests, cells: more }], {
      store,
      request: again.request,
    })
    expect(again.queries).toHaveLength(1)
    expect(again.queries[0].match(/out count/g)).toHaveLength(1)
    expect(f.count).toBe(12)
  })

  it('counts nothing the cache already holds, and gives its size', async () => {
    const store = createMemoryStore()
    await store.put(cellKey(forests.kind, '52,5/0'), forests.kind, 'x'.repeat(100))
    const server = counting(() => 1)
    const [f] = await surveyCells([{ download: forests, cells }], {
      store,
      request: server.request,
    })
    expect(server.fetch).not.toHaveBeenCalled()
    expect(f.cells.map(cellName)).toEqual(['52,5/0'])
    expect(f.count).toBe(0)
    expect(f.cachedBytes).toBe(100)
  })

  it(`asks at most ${COUNTS_PER_REQUEST} counts a request, and reports each`, async () => {
    const many = Array.from({ length: COUNTS_PER_REQUEST + 1 }, (_, n) => ({
      level: 7,
      i: 52 * 128,
      j: 5 * 128 + n,
    }))
    const server = counting(() => 1)
    const progress: [number, number][] = []
    await surveyCells([{ download: forests, cells: many }], {
      store: null,
      request: server.request,
      onProgress: (d, t) => progress.push([d, t]),
    })
    expect(server.queries).toHaveLength(2)
    expect(progress).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ])
  })

  it('rejects counts it cannot read', async () => {
    const server = counting(() => NaN)
    await expect(
      surveyCells([{ download: forests, cells }], { store: null, request: server.request }),
    ).rejects.toMatchObject({ kind: 'invalid' })
  })
})
