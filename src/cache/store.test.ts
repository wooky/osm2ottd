import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  bodySize,
  CACHE_MAX_AGE_MS,
  cellKey,
  countKey,
  createIndexedDbStore,
  createMemoryStore,
  DB_NAME,
  OLD_DB_NAME,
  queryKey,
  tileKey,
  type DownloadCache,
  type Estimate,
} from './store'

beforeAll(() => {
  // jsdom has no IndexedDB; the store finds IDBKeyRange as a global, as in a browser.
  ;(globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange
})

const noEstimate: Estimate = async () => undefined

/** Stores sharing one database, each standing for one run. */
function database(opts: { maxBytes?: number; estimate?: Estimate } = {}) {
  const idb = new IDBFactory()
  const clock = { now: 0 }
  const store = () =>
    createIndexedDbStore({
      idb,
      now: () => clock.now,
      estimate: opts.estimate ?? noEstimate,
      maxBytes: opts.maxBytes,
    })!
  return { idb, clock, store }
}

const bytes = (...values: number[]) => new Uint8Array(values).buffer

describe('keys and sizes', () => {
  it('names each kind of entry', () => {
    expect(queryKey('[out:json];')).toBe('query:[out:json];')
    expect(cellKey('buildings.1', '52,5/0312')).toBe('cell:buildings.1:52,5/0312')
    expect(countKey('buildings.1', '52,5/')).toBe('count:buildings.1:52,5/')
    expect(tileKey(12, 2104, 1350)).toBe('terrarium:12/2104/1350')
  })

  it('counts text as UTF-8 and bytes as they are', () => {
    expect(bodySize('abc')).toBe(3)
    expect(bodySize('é€')).toBe(5)
    expect(bodySize('a😀')).toBe(5)
    expect(bodySize(bytes(1, 2, 3, 4))).toBe(4)
  })
})

describe('createIndexedDbStore', () => {
  it('is null without IndexedDB', () => {
    expect(createIndexedDbStore({ idb: undefined })).toBeNull()
  })

  it('keeps text and bytes by key', async () => {
    const cache = database().store()
    expect(await cache.get('query:q')).toBeUndefined()
    await cache.put('query:q', 'query', 'answer')
    await cache.put('terrarium:1/2/3', 'terrarium', bytes(1, 2, 3))
    expect(await cache.get('query:q')).toBe('answer')
    expect(new Uint8Array((await cache.get('terrarium:1/2/3')) as ArrayBuffer)).toEqual(
      new Uint8Array([1, 2, 3]),
    )
    await cache.delete('query:q')
    expect(await cache.get('query:q')).toBeUndefined()
    expect(await cache.usage()).toBe(3)
  })

  it('shares entries between runs', async () => {
    const db = database()
    await db.store().put('query:q', 'query', 'answer')
    expect(await db.store().get('query:q')).toBe('answer')
  })

  it('lets entries expire 7 days after they were downloaded, however often used', async () => {
    const { clock, store } = database()
    const cache = store()
    await cache.put('cell:k.1:52,5/', 'k.1', 'answer')
    clock.now = CACHE_MAX_AGE_MS
    expect(await cache.get('cell:k.1:52,5/')).toBe('answer')
    expect(await cache.range('cell:k.1:')).toHaveLength(1)
    clock.now = CACHE_MAX_AGE_MS + 1
    expect(await cache.range('cell:k.1:')).toEqual([])
    expect(await cache.rows(['cell:k.1:52,5/'])).toEqual([])
    expect(await cache.usage()).toBe(0)
    expect(await cache.get('cell:k.1:52,5/')).toBeUndefined()
  })

  it('finds the entries inside a cell by prefix, and nothing else', async () => {
    const cache = database().store()
    const keys = ['52,5/', '52,5/0', '52,5/01', '52,5/3', '52,50/', '52,4/0'].map((c) =>
      cellKey('b.1', c),
    )
    for (const k of keys) await cache.put(k, 'b.1', 'x')
    await cache.put(cellKey('c.1', '52,5/0'), 'c.1', 'x')
    const rows = await cache.range(cellKey('b.1', '52,5/0'))
    expect(rows.map((r) => r.key)).toEqual([cellKey('b.1', '52,5/0'), cellKey('b.1', '52,5/01')])
    expect((await cache.range(cellKey('b.1', '52,5/'))).map((r) => r.key)).toEqual(keys.slice(0, 4))
  })

  it("gives rows with each entry's kind, size and times, in the order asked", async () => {
    const { clock, store } = database()
    const cache = store()
    clock.now = 10
    await cache.put('query:a', 'query', 'aaaa')
    clock.now = 20
    await cache.put('terrarium:1/1/1', 'terrarium', bytes(1, 2))
    clock.now = 30
    await cache.get('query:a')
    expect(await cache.rows(['terrarium:1/1/1', 'missing', 'query:a'])).toEqual([
      { key: 'terrarium:1/1/1', kind: 'terrarium', size: 2, fetched: 20, used: 20 },
      { key: 'query:a', kind: 'query', size: 4, fetched: 10, used: 30 },
    ])
  })

  it('evicts the least recently used past the limit, keeping what this run used', async () => {
    const { clock, store } = database({ maxBytes: 300 })
    const first = store()
    for (const k of ['a', 'b', 'c']) {
      await first.put(`query:${k}`, 'query', 'x'.repeat(100))
      clock.now++
    }
    // A later run reads a, so b is now the least recently used.
    const second = store()
    expect(await second.get('query:a')).toBeDefined()
    clock.now++
    await second.put('query:d', 'query', 'x'.repeat(100))
    const third = store()
    expect(await third.rows(['query:a', 'query:b', 'query:c', 'query:d'])).toHaveLength(3)
    expect(await third.get('query:b')).toBeUndefined()
  })

  it('never evicts what a run has pinned', async () => {
    const { clock, store } = database({ maxBytes: 250 })
    const first = store()
    await first.put('query:a', 'query', 'x'.repeat(100))
    clock.now++
    await first.put('query:b', 'query', 'x'.repeat(100))
    clock.now++
    const second = store()
    second.pin(['query:a'])
    await second.put('query:c', 'query', 'x'.repeat(100))
    expect((await store().rows(['query:a', 'query:b', 'query:c'])).map((r) => r.key)).toEqual([
      'query:a',
      'query:c',
    ])
  })

  it("follows the browser's quota where it gives one", async () => {
    let usage = 0
    const { store } = database({
      maxBytes: 1, // ignored while there is a quota
      estimate: async () => ({ usage, quota: 1000 }),
    })
    const first = store()
    await first.put('query:a', 'query', 'x'.repeat(300))
    await first.put('query:b', 'query', 'x'.repeat(300))
    usage = 700
    // 700 + 200 is over 80% of 1000: 100 bytes have to go, and a, the oldest, goes.
    await store().put('query:c', 'query', 'x'.repeat(200))
    expect((await store().rows(['query:a', 'query:b', 'query:c'])).map((r) => r.key)).toEqual([
      'query:b',
      'query:c',
    ])
  })

  it('clears everything', async () => {
    const cache = database().store()
    await cache.put('query:a', 'query', 'a')
    await cache.put('terrarium:1/1/1', 'terrarium', bytes(1))
    await cache.clear()
    expect(await cache.usage()).toBe(0)
    expect(await cache.get('query:a')).toBeUndefined()
  })

  it('deletes the old cache keyed by query text', async () => {
    const { idb, store } = database()
    await new Promise<void>((resolve) => {
      const req = idb.open(OLD_DB_NAME, 1)
      req.onsuccess = () => {
        req.result.close()
        resolve()
      }
    })
    await store().put('query:a', 'query', 'a')
    const names = (await idb.databases()).map((d) => d.name)
    expect(names).toContain(DB_NAME)
    expect(names).not.toContain(OLD_DB_NAME)
  })

  it('swallows a database that cannot be opened', async () => {
    const idb = {
      open: () => {
        throw new Error('refused')
      },
      deleteDatabase: () => {
        throw new Error('refused')
      },
    } as unknown as IDBFactory
    const cache = createIndexedDbStore({ idb, estimate: noEstimate })!
    await cache.put('query:a', 'query', 'a')
    expect(await cache.get('query:a')).toBeUndefined()
    expect(await cache.range('query:')).toEqual([])
    expect(await cache.usage()).toBe(0)
  })
})

describe('createMemoryStore', () => {
  const memory = (maxBytes?: number) => {
    const clock = { now: 0 }
    return { clock, cache: createMemoryStore({ now: () => clock.now, maxBytes }) }
  }

  it('keeps, ranges and expires like the IndexedDB store', async () => {
    const { clock, cache } = memory()
    await cache.put(cellKey('b.1', '52,5/01'), 'b.1', 'x')
    await cache.put(cellKey('b.1', '52,5/0'), 'b.1', 'yy')
    await cache.put(cellKey('b.1', '52,50/'), 'b.1', 'z')
    expect((await cache.range(cellKey('b.1', '52,5/'))).map((r) => r.key)).toEqual([
      cellKey('b.1', '52,5/0'),
      cellKey('b.1', '52,5/01'),
    ])
    expect(await cache.usage()).toBe(4)
    clock.now = CACHE_MAX_AGE_MS + 1
    expect(await cache.get(cellKey('b.1', '52,5/0'))).toBeUndefined()
    expect(await cache.usage()).toBe(0)
  })

  it('evicts the least recently used that it has not pinned', async () => {
    const { clock, cache } = memory(250)
    await cache.put('query:a', 'query', 'x'.repeat(100))
    await cache.put('query:b', 'query', 'x'.repeat(100))
    // Everything this store wrote is pinned: nothing can go, so it grows past the limit.
    await cache.put('query:c', 'query', 'x'.repeat(100))
    expect(await cache.usage()).toBe(300)
    const fresh = createMemoryStore({ now: () => clock.now, maxBytes: 10 })
    await fresh.put('query:a', 'query', 'x'.repeat(5))
    await fresh.put('query:b', 'query', 'x'.repeat(10))
    expect(await fresh.rows(['query:a', 'query:b'])).toHaveLength(2)
  })
})

describe('the DownloadCache interface', () => {
  it('is the same for both stores', () => {
    const stores: DownloadCache[] = [createMemoryStore(), database().store()]
    for (const s of stores) {
      expect(Object.keys(s).sort()).toEqual(
        ['clear', 'delete', 'get', 'pin', 'put', 'range', 'rows', 'usage'].sort(),
      )
    }
  })
})
