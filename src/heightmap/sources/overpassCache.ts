/**
 * Overpass answers kept in the browser's IndexedDB, keyed by query, so a run that failed partway
 * (the public Overpass servers are often busy) doesn't download again what already arrived, and a
 * rerun of the same box is quick. Answers expire after `CACHE_MAX_AGE_MS`, and the oldest go first
 * when the cache grows past `CACHE_MAX_BYTES`.
 *
 * Every failure here (no IndexedDB, quota, a blocked database) is swallowed: the cache only ever
 * saves downloads, it never stops a run.
 */

export interface OverpassCache {
  /** The cached answer to `query`, or undefined. */
  get(query: string): Promise<string | undefined>
  put(query: string, text: string): Promise<void>
  delete(query: string): Promise<void>
}

export const CACHE_MAX_AGE_MS = 7 * 24 * 3600 * 1000
export const CACHE_MAX_BYTES = 500e6

const DB_NAME = 'osm2ottd-overpass'
/** The answers themselves, `{ query, text }`. */
const ANSWERS = 'answers'
/** `{ query, time, size }`, read when evicting, so the answers aren't loaded just for that. */
const META = 'meta'

interface Meta {
  query: string
  time: number
  size: number
}

function done(req: IDBRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve()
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

/** An IndexedDB cache, or null where there is no IndexedDB (Node, tests). */
export function createIndexedDbCache(
  idb: IDBFactory | undefined = globalThis.indexedDB,
  now: () => number = Date.now,
  maxBytes = CACHE_MAX_BYTES,
): OverpassCache | null {
  if (!idb) return null
  let opening: Promise<IDBDatabase> | null = null
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore(ANSWERS, { keyPath: 'query' })
        db.createObjectStore(META, { keyPath: 'query' }).createIndex('time', 'time')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('blocked'))
    }))

  async function remove(db: IDBDatabase, queries: string[]) {
    if (!queries.length) return
    const tx = db.transaction([ANSWERS, META], 'readwrite')
    for (const q of queries) {
      tx.objectStore(ANSWERS).delete(q)
      tx.objectStore(META).delete(q)
    }
    await finished(tx)
  }

  /** Drop expired answers, then the oldest while the total is over the limit. */
  async function evict(db: IDBDatabase) {
    const tx = db.transaction(META, 'readonly')
    const all = tx.objectStore(META).index('time').getAll()
    await done(all)
    const metas = all.result as Meta[]
    let total = metas.reduce((a, m) => a + m.size, 0)
    const drop: string[] = []
    for (const m of metas) {
      if (now() - m.time <= CACHE_MAX_AGE_MS && total <= maxBytes) break
      drop.push(m.query)
      total -= m.size
    }
    await remove(db, drop)
  }

  return {
    async get(query) {
      try {
        const db = await open()
        const tx = db.transaction([ANSWERS, META], 'readonly')
        const meta = tx.objectStore(META).get(query)
        const answer = tx.objectStore(ANSWERS).get(query)
        await finished(tx)
        const m = meta.result as Meta | undefined
        const a = answer.result as { text: string } | undefined
        if (!m || !a || now() - m.time > CACHE_MAX_AGE_MS) return undefined
        return a.text
      } catch {
        return undefined
      }
    },

    async put(query, text) {
      try {
        const db = await open()
        const tx = db.transaction([ANSWERS, META], 'readwrite')
        tx.objectStore(ANSWERS).put({ query, text })
        tx.objectStore(META).put({ query, time: now(), size: 2 * text.length } satisfies Meta)
        await finished(tx)
        await evict(db)
      } catch {
        // Quota or a closed database: the answer just isn't kept.
      }
    },

    async delete(query) {
      try {
        await remove(await open(), [query])
      } catch {
        // Nothing to do.
      }
    },
  }
}

let shared: OverpassCache | null | undefined

/** The cache Overpass requests use unless told otherwise: one per worker, made when first asked. */
export function defaultOverpassCache(): OverpassCache | null {
  if (shared === undefined) shared = createIndexedDbCache()
  return shared
}

/** Replace the default cache (the sample scripts keep theirs on disk). */
export function setDefaultOverpassCache(cache: OverpassCache | null): void {
  shared = cache
}
