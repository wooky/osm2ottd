/**
 * The download cache (docs/caching/spec.md, "The cache"): Overpass cells, their counts, elevation
 * tiles and text-keyed queries, in one IndexedDB database shared by every output and worker.
 *
 * Two object stores: `entries` holds the bodies, `index` a small row per entry (kind, size, when
 * it was downloaded and last used), read for coverage and eviction without loading any body.
 * Entries expire 7 days after they were downloaded. When the origin's storage passes
 * `CACHE_QUOTA_SHARE` of the browser's quota, the least recently used go first, but never one
 * this cache has read, written or pinned (a cache object lives for one run, in its worker).
 *
 * Every failure (no IndexedDB, quota, a blocked database) is swallowed: the cache only ever saves
 * downloads, it never stops a run.
 */
import { CACHE_MAX_AGE_MS, CACHE_QUOTA_SHARE, FALLBACK_MAX_BYTES } from './tuning'

export { CACHE_MAX_AGE_MS }

/** What an entry holds: an answer's text, or bytes (an elevation tile). */
export type Body = string | ArrayBuffer

/** An entry's row in the index. */
export interface IndexRow {
  key: string
  /** The download it belongs to, e.g. `buildings.1`, `terrarium` or `query`. */
  kind: string
  /** Bytes as downloaded: UTF-8 for text. */
  size: number
  /** When it was downloaded (ms), for expiry. */
  fetched: number
  /** When a run last read it (ms), for eviction. */
  used: number
}

export interface DownloadCache {
  /** A fresh entry's body, or undefined. Marks it used. */
  get(key: string): Promise<Body | undefined>
  put(key: string, kind: string, body: Body): Promise<void>
  delete(key: string): Promise<void>
  /** The fresh entries whose keys start with `prefix`, in key order. */
  range(prefix: string): Promise<IndexRow[]>
  /** The fresh entries among `keys`, in the order given. */
  rows(keys: readonly string[]): Promise<IndexRow[]>
  /** Keep these entries from eviction for as long as this cache object lives. */
  pin(keys: readonly string[]): void
  /** The bytes of every fresh entry. */
  usage(): Promise<number>
  clear(): Promise<void>
}

/** Keys of the four kinds of entries. */
export const queryKey = (query: string) => `query:${query}`
export const cellKey = (kind: string, cell: string) => `cell:${kind}:${cell}`
export const countKey = (kind: string, cell: string) => `count:${kind}:${cell}`
export const tileKey = (z: number, x: number, y: number) => `terrarium:${z}/${x}/${y}`

/** A body's size in bytes: UTF-8 for text. */
export function bodySize(body: Body): number {
  if (typeof body !== 'string') return body.byteLength
  let n = 0
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c < 0xdc00) {
      n += 4 // a surrogate pair
      i++
    } else n += 3
  }
  return n
}

/** The end of a key range holding every key that starts with a prefix. */
const AFTER_PREFIX = '\uffff'

export const DB_NAME = 'osm2ottd-cache'
/** The cache before this one, keyed by query text, deleted when this one is first opened. */
export const OLD_DB_NAME = 'osm2ottd-overpass'
const ENTRIES = 'entries'
const INDEX = 'index'

/** What `navigator.storage.estimate()` gives. */
export type Estimate = () => Promise<{ usage?: number; quota?: number } | undefined>

const browserEstimate: Estimate = async () => globalThis.navigator?.storage?.estimate?.()

export interface IndexedDbStoreOptions {
  idb?: IDBFactory
  now?: () => number
  estimate?: Estimate
  /** The limit when `estimate` gives no quota. */
  maxBytes?: number
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

const isQuotaError = (e: unknown) => e instanceof Error && e.name === 'QuotaExceededError'

/** The IndexedDB cache, or null where there is no IndexedDB (Node, tests). */
export function createIndexedDbStore(opts: IndexedDbStoreOptions = {}): DownloadCache | null {
  const idb = opts.idb ?? globalThis.indexedDB
  if (!idb) return null
  const now = opts.now ?? Date.now
  const estimate = opts.estimate ?? browserEstimate
  const maxBytes = opts.maxBytes ?? FALLBACK_MAX_BYTES
  const pinned = new Set<string>()
  const fresh = (row: IndexRow) => now() - row.fetched <= CACHE_MAX_AGE_MS

  let opening: Promise<IDBDatabase> | null = null
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const old = idb.deleteDatabase(OLD_DB_NAME)
        old.onerror = old.onblocked = () => {}
      } catch {
        // Not there, or not allowed: either way nothing to do.
      }
      const req = idb.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore(ENTRIES, { keyPath: 'key' })
        const index = db.createObjectStore(INDEX, { keyPath: 'key' })
        index.createIndex('used', 'used')
        index.createIndex('fetched', 'fetched')
      }
      req.onsuccess = () => {
        req.result.onversionchange = () => req.result.close()
        resolve(req.result)
      }
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('blocked'))
    }))

  async function remove(db: IDBDatabase, keys: readonly string[]) {
    if (!keys.length) return
    const tx = db.transaction([ENTRIES, INDEX], 'readwrite')
    for (const k of keys) {
      tx.objectStore(ENTRIES).delete(k)
      tx.objectStore(INDEX).delete(k)
    }
    await finished(tx)
  }

  async function allRows(db: IDBDatabase, by?: 'used'): Promise<IndexRow[]> {
    const store = db.transaction(INDEX, 'readonly').objectStore(INDEX)
    return done((by ? store.index(by) : store).getAll()) as Promise<IndexRow[]>
  }

  async function dropExpired(db: IDBDatabase) {
    const store = db.transaction(INDEX, 'readonly').objectStore(INDEX)
    const range = IDBKeyRange.upperBound(now() - CACHE_MAX_AGE_MS, true)
    const keys = (await done(store.index('fetched').getAllKeys(range))) as string[]
    await remove(db, keys)
  }

  /** Free at least `bytes`, least recently used first, sparing pinned entries. */
  async function evict(db: IDBDatabase, bytes: number) {
    const drop: string[] = []
    let freed = 0
    for (const row of await allRows(db, 'used')) {
      if (freed >= bytes) break
      if (pinned.has(row.key)) continue
      drop.push(row.key)
      freed += row.size
    }
    await remove(db, drop)
  }

  /** Make room for `size` more bytes under the quota share, or the fixed limit without one. */
  async function makeRoom(db: IDBDatabase, size: number) {
    await dropExpired(db)
    let over: number
    const est = await estimate().catch(() => undefined)
    if (est?.quota) {
      over = (est.usage ?? 0) + size - CACHE_QUOTA_SHARE * est.quota
    } else {
      const total = (await allRows(db)).reduce((a, r) => a + r.size, 0)
      over = total + size - maxBytes
    }
    if (over > 0) await evict(db, over)
  }

  async function write(db: IDBDatabase, key: string, kind: string, body: Body, size: number) {
    const t = now()
    const tx = db.transaction([ENTRIES, INDEX], 'readwrite')
    tx.objectStore(ENTRIES).put({ key, body })
    tx.objectStore(INDEX).put({ key, kind, size, fetched: t, used: t } satisfies IndexRow)
    await finished(tx)
  }

  return {
    async get(key) {
      try {
        const db = await open()
        const tx = db.transaction([ENTRIES, INDEX], 'readonly')
        const row = tx.objectStore(INDEX).get(key) as IDBRequest<IndexRow | undefined>
        const entry = tx.objectStore(ENTRIES).get(key) as IDBRequest<{ body: Body } | undefined>
        await finished(tx)
        if (!row.result || !entry.result) return undefined
        if (!fresh(row.result)) {
          await remove(db, [key])
          return undefined
        }
        pinned.add(key)
        const touch = db.transaction(INDEX, 'readwrite')
        touch.objectStore(INDEX).put({ ...row.result, used: now() })
        await finished(touch)
        return entry.result.body
      } catch {
        return undefined
      }
    },

    async put(key, kind, body) {
      const size = bodySize(body)
      pinned.add(key)
      let db: IDBDatabase
      try {
        db = await open()
        await makeRoom(db, size)
        await write(db, key, kind, body, size)
      } catch (e) {
        if (!isQuotaError(e)) return
        // The browser refused it anyway: free as much again, then try once more.
        try {
          await evict(db!, 2 * size)
          await write(db!, key, kind, body, size)
        } catch {
          // The entry just isn't kept.
        }
      }
    },

    async delete(key) {
      pinned.delete(key)
      try {
        await remove(await open(), [key])
      } catch {
        // Nothing to do.
      }
    },

    async range(prefix) {
      try {
        const db = await open()
        const store = db.transaction(INDEX, 'readonly').objectStore(INDEX)
        const keys = IDBKeyRange.bound(prefix, prefix + AFTER_PREFIX)
        return ((await done(store.getAll(keys))) as IndexRow[]).filter(fresh)
      } catch {
        return []
      }
    },

    async rows(keys) {
      try {
        const db = await open()
        const tx = db.transaction(INDEX, 'readonly')
        const reqs = keys.map((k) => tx.objectStore(INDEX).get(k) as IDBRequest<IndexRow>)
        await finished(tx)
        return reqs.map((r) => r.result).filter((r) => r && fresh(r))
      } catch {
        return []
      }
    },

    pin(keys) {
      for (const k of keys) pinned.add(k)
    },

    async usage() {
      try {
        const rows = await allRows(await open())
        return rows.filter(fresh).reduce((a, r) => a + r.size, 0)
      } catch {
        return 0
      }
    },

    async clear() {
      pinned.clear()
      try {
        const db = await open()
        const tx = db.transaction([ENTRIES, INDEX], 'readwrite')
        tx.objectStore(ENTRIES).clear()
        tx.objectStore(INDEX).clear()
        await finished(tx)
      } catch {
        // Nothing to do.
      }
    },
  }
}

/**
 * A cache in memory, for tests and wherever IndexedDB is missing but a run still wants to reuse
 * its own answers. The same rules as the IndexedDB cache, with `maxBytes` as its only limit.
 */
export function createMemoryStore(
  opts: { now?: () => number; maxBytes?: number } = {},
): DownloadCache {
  const now = opts.now ?? Date.now
  const maxBytes = opts.maxBytes ?? FALLBACK_MAX_BYTES
  const entries = new Map<string, { row: IndexRow; body: Body }>()
  const pinned = new Set<string>()
  const fresh = (row: IndexRow) => now() - row.fetched <= CACHE_MAX_AGE_MS
  const freshRows = () => [...entries.values()].map((e) => e.row).filter(fresh)

  return {
    async get(key) {
      const e = entries.get(key)
      if (!e) return undefined
      if (!fresh(e.row)) {
        entries.delete(key)
        return undefined
      }
      pinned.add(key)
      e.row = { ...e.row, used: now() }
      return e.body
    },
    async put(key, kind, body) {
      const size = bodySize(body)
      pinned.add(key)
      for (const [k, e] of entries) if (!fresh(e.row)) entries.delete(k)
      let over = freshRows().reduce((a, r) => a + r.size, 0) + size - maxBytes
      const lru = freshRows().sort((a, b) => a.used - b.used)
      for (const row of lru) {
        if (over <= 0) break
        if (pinned.has(row.key)) continue
        entries.delete(row.key)
        over -= row.size
      }
      const t = now()
      entries.set(key, { row: { key, kind, size, fetched: t, used: t }, body })
    },
    async delete(key) {
      pinned.delete(key)
      entries.delete(key)
    },
    async range(prefix) {
      return freshRows()
        .filter((r) => r.key.startsWith(prefix))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    },
    async rows(keys) {
      return keys.map((k) => entries.get(k)?.row).filter((r): r is IndexRow => !!r && fresh(r))
    },
    pin(keys) {
      for (const k of keys) pinned.add(k)
    },
    async usage() {
      return freshRows().reduce((a, r) => a + r.size, 0)
    },
    async clear() {
      pinned.clear()
      entries.clear()
    },
  }
}

let shared: DownloadCache | null | undefined

/** The cache downloads use unless told otherwise: one per worker, made when first asked. */
export function defaultDownloadCache(): DownloadCache | null {
  if (shared === undefined) shared = createIndexedDbStore()
  return shared
}

/** The cache a source uses: its own if given (null for none), else the default. */
export function storeOf(cache: DownloadCache | null | undefined): DownloadCache | null {
  return cache === undefined ? defaultDownloadCache() : cache
}

/** Replace the default cache (the sample scripts keep theirs on disk). */
export function setDefaultDownloadCache(cache: DownloadCache | null): void {
  shared = cache
}
