import { describe, expect, it, vi } from 'vitest'
import type { FetchDeps } from '../heightmap/fetch'
import { cellAt, cellBounds, cellName, parseCellName, type Cell } from './cells'
import { batchQuery, cellBatches, fetchCells, splitAnswer, type CellText } from './cellFetch'
import { csvHeader, JSON_HEADER, type CellDownload } from './downloads'
import { bodySize, cellKey, createMemoryStore } from './store'
import { BATCH_MEGABYTES, CELL_BATCH } from './tuning'

const cell = (name: string) => parseCellName(name)
const names = (cells: Cell[]) => cells.map(cellName)

const jsonDownload: CellDownload = {
  name: 'forests',
  kind: 'test.1',
  format: 'json',
  header: JSON_HEADER,
  statements: (b) => `way["landuse"="forest"](${b.south},${b.west},${b.north},${b.east});`,
  output: 'out body geom;',
  coarsest: 1,
}

const csvDownload: CellDownload = {
  ...jsonDownload,
  name: 'buildings',
  kind: 'testcsv.1',
  format: 'csv',
  header: csvHeader(['::lat', '::lon', 'building']),
  statements: (b) => `way["building"](${b.south},${b.west},${b.north},${b.east});`,
  output: 'out center;',
}

describe('cellBatches', () => {
  it('keeps to the cell limit, in name order', () => {
    const cells = Array.from({ length: CELL_BATCH + 3 }, (_, n) => cellAt(6, 52.01, 5 + n / 64))
    const batches = cellBatches([...cells].reverse())
    expect(batches.map((b) => b.length)).toEqual([CELL_BATCH, 3])
    expect(batches.flat().map(cellName)).toEqual(names(cells).sort())
  })

  it('keeps to the size limit, sending a cell over it alone', () => {
    const mb = 1e6
    const cells = ['52,5/0', '52,5/1', '52,5/2', '52,5/3'].map(cell)
    const estimates = new Map([
      ['52,5/0', 10 * mb],
      ['52,5/1', 10 * mb],
      ['52,5/2', (BATCH_MEGABYTES + 5) * mb],
      ['52,5/3', 1 * mb],
    ])
    const batches = cellBatches(cells, estimates).map(names)
    expect(batches).toEqual([['52,5/0', '52,5/1'], ['52,5/2'], ['52,5/3']])
  })
})

describe('batchQuery', () => {
  it("puts one header, then each cell's query and count", () => {
    const q = batchQuery(jsonDownload, [cell('52,5/'), cell('52,5/3')])
    expect(q).toBe(
      '[out:json][timeout:180];' +
        'way["landuse"="forest"](52,5,53,6);out body geom;out count;' +
        'way["landuse"="forest"](52,5.5,52.5,6);out body geom;out count;',
    )
  })

  it('ends a CSV header with the count column', () => {
    expect(csvDownload.header).toBe(
      '[out:csv(::lat,::lon,building,::count;false;"\\t")][timeout:180];',
    )
  })
})

const count = (n: number) => ({
  type: 'count',
  id: 0,
  tags: { nodes: '0', ways: String(n), relations: '0', areas: '0', total: String(n) },
})
const way = (id: number) => ({ type: 'way', id, geometry: [{ lat: 1, lon: 2 }] })

describe('splitAnswer', () => {
  it('splits JSON at each count, an empty cell included', () => {
    const text = JSON.stringify({
      elements: [way(1), way(2), count(2), count(0), way(3), count(1)],
    })
    const parts = splitAnswer('json', text, 'Test data')
    expect(parts.map((p) => [p.elements, p.total])).toEqual([
      [2, 2],
      [0, 0],
      [1, 1],
    ])
    expect(JSON.parse(parts[0].text)).toEqual({ elements: [way(1), way(2)] })
    expect(JSON.parse(parts[1].text)).toEqual({ elements: [] })
  })

  it('splits CSV at each count row, as a live server writes them', () => {
    // From overpass-api.de, December 2026: an element's row ends in an empty count column.
    const text =
      '52.09\t5.12\thouse\t\n52.08\t5.11\tyes\t\n\t\t\t2\n\t\t\t0\n52.1\t5.1\tretail\t\n\t\t\t1\n'
    const parts = splitAnswer('csv', text, 'Test data')
    expect(parts.map((p) => [p.elements, p.total])).toEqual([
      [2, 2],
      [0, 0],
      [1, 1],
    ])
    expect(parts[0].text).toBe('52.09\t5.12\thouse\t\n52.08\t5.11\tyes\t\n')
    expect(parts[1].text).toBe('')
  })

  it('rejects error pages, error remarks and answers cut off after the last count', () => {
    expect(() => splitAnswer('json', '<html>busy</html>', 'T')).toThrow(/could not be read/)
    expect(() => splitAnswer('csv', '<?xml version="1.0"?>', 'T')).toThrow(/could not be read/)
    const remark = JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' })
    expect(() => splitAnswer('json', remark, 'T')).toThrow(/too large/)
    const cut = JSON.stringify({ elements: [way(1), count(1), way(2)] })
    expect(() => splitAnswer('json', cut, 'T')).toThrow(/cut off/)
    expect(() => splitAnswer('csv', '1\t2\tyes\t\n', 'T')).toThrow(/cut off/)
  })
})

/**
 * A fake Overpass server for JSON cell queries: each cell's part of the request (up to its `out
 * count;`) gets one way per tenth of a degree of its width, with ids from its west edge, then the
 * count. `short` drops a way from cells whose south edge it names, as a server cut short would.
 */
function fakeServer(opts: { short?: number[]; fail?: (call: number) => boolean } = {}) {
  const requests: string[][] = []
  const fetch = vi.fn<FetchDeps['fetch']>(async (_url, init) => {
    const query = new URLSearchParams(String(init?.body)).get('data')!
    const parts = query.split('out count;').slice(0, -1)
    requests.push(parts.map((p) => /\(([^)]*)\)/.exec(p)![1]))
    if (opts.fail?.(requests.length - 1)) return new Response('', { status: 504 })
    const elements = parts.flatMap((p) => {
      const [south, west, , east] = /\(([^)]*)\)/.exec(p)![1].split(',').map(Number)
      const n = Math.round((east - west) * 10)
      let ways = Array.from({ length: n }, (_, k) => way(Math.round(west * 1000) + k))
      if (opts.short?.includes(south)) ways = ways.slice(1)
      return [...ways, count(n)]
    })
    return new Response(JSON.stringify({ elements }))
  })
  const request = {
    source: 'Test data',
    busyMessage: 'Busy.',
    endpoints: ['https://one.test/api/interpreter'],
    deps: { fetch, sleep: async () => {} },
  }
  return { fetch, requests, request }
}

const run = (
  cells: Cell[],
  store: ReturnType<typeof createMemoryStore> | null,
  server: ReturnType<typeof fakeServer>,
) => {
  const got: CellText[] = []
  const done = fetchCells(jsonDownload, cells, {
    store,
    request: server.request,
    onCell: (c) => got.push(c),
  })
  return { got, done }
}

describe('fetchCells', () => {
  const cells = ['52,5/0', '52,5/1', '52,5/2'].map(cell)

  it('downloads the cells in one request, stores each and hands each on', async () => {
    const store = createMemoryStore()
    const server = fakeServer()
    const { got, done } = run(cells, store, server)
    const stats = await done
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toHaveLength(3)
    expect(got.map((c) => [cellName(c.cell), c.cached])).toEqual([
      ['52,5/0', false],
      ['52,5/1', false],
      ['52,5/2', false],
    ])
    expect(JSON.parse(got[1].text).elements).toHaveLength(5)
    expect(await store.get(cellKey(jsonDownload.kind, '52,5/1'))).toBe(got[1].text)
    expect(stats.requests).toBe(1)
    expect(stats.downloadedBytes).toBeGreaterThan(0)
    expect(stats.cachedBytes).toBe(0)
  })

  it('makes no request the second time, and hands on the same texts', async () => {
    const store = createMemoryStore()
    const first = run(cells, store, fakeServer())
    await first.done
    const server = fakeServer()
    const second = run(cells, store, server)
    const stats = await second.done
    expect(server.fetch).not.toHaveBeenCalled()
    expect(second.got.map((c) => [cellName(c.cell), c.text, c.cached])).toEqual(
      first.got.map((c) => [cellName(c.cell), c.text, true]),
    )
    expect(stats.cachedBytes).toBeGreaterThan(0)
    expect(stats.requests).toBe(0)
  })

  it('reuses a larger cell for the cells inside it', async () => {
    const store = createMemoryStore()
    await run([cell('52,5/')], store, fakeServer()).done
    const server = fakeServer()
    const { got, done } = run([cell('52,5/01'), cell('52,5/32')], store, server)
    await done
    expect(server.fetch).not.toHaveBeenCalled()
    expect(got.map((c) => cellName(c.cell))).toEqual(['52,5/'])
  })

  it('fails a batch with a short cell, and stores none of it', async () => {
    const store = createMemoryStore()
    const server = fakeServer({ short: [52.5] })
    const { done } = run(cells, store, server)
    await expect(done).rejects.toThrow(/incomplete/)
    expect(await store.usage()).toBe(0)
  })

  it('asks only for the cells that never arrived after a failed batch', async () => {
    const store = createMemoryStore()
    const many = Array.from({ length: CELL_BATCH + 2 }, (_, n) => cellAt(6, 52.01, 5 + n / 64))
    // The first batch arrives; every try at the second fails.
    const failing = fakeServer({ fail: (call) => call > 0 })
    await expect(run(many, store, failing).done).rejects.toThrow()
    const server = fakeServer()
    const { got, done } = run(many, store, server)
    await done
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toHaveLength(2)
    expect(got.filter((c) => c.cached)).toHaveLength(CELL_BATCH)
  })

  it('downloads every time without a store', async () => {
    const server = fakeServer()
    await run(cells, null, server).done
    await run(cells, null, server).done
    expect(server.requests).toHaveLength(2)
  })

  it('reports each request done', async () => {
    const onBatch = vi.fn()
    const many = Array.from({ length: CELL_BATCH + 1 }, (_, n) => cellAt(6, 52.01, 5 + n / 64))
    const server = fakeServer()
    await fetchCells(jsonDownload, many, {
      store: null,
      request: server.request,
      onCell: () => {},
      onBatch,
    })
    expect(onBatch.mock.calls).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ])
  })

  it('reports each cell’s bytes, downloaded or from the cache', async () => {
    const store = createMemoryStore()
    const onBytes = vi.fn()
    const server = fakeServer()
    const texts: string[] = []
    const opts = {
      store,
      request: server.request,
      onCell: (c: CellText) => texts.push(c.text),
      onBytes,
    }
    const first = await fetchCells(jsonDownload, cells, opts)
    // One request: its answer as served, which holds the cells' texts and their counts.
    expect(onBytes.mock.calls).toEqual([[first.downloadedBytes, false]])
    expect(first.downloadedBytes).toBeGreaterThan(texts.reduce((n, t) => n + bodySize(t), 0))
    onBytes.mockClear()
    texts.length = 0
    const second = await fetchCells(jsonDownload, cells, opts)
    expect(onBytes.mock.calls).toEqual(texts.map((t) => [bodySize(t), true]))
    expect(onBytes.mock.calls.reduce((n, [b]) => n + b, 0)).toBe(second.cachedBytes)
  })

  it("uses the cell's own bounds in its query", () => {
    const b = cellBounds(cell('52,5/3'))
    expect(batchQuery(jsonDownload, [cell('52,5/3')])).toContain(
      `(${b.south},${b.west},${b.north},${b.east})`,
    )
  })
})
