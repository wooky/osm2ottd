/// <reference types="node" />
/**
 * The download cache on disk, for the development sample scripts (docs/caching/spec.md, "The dev
 * scripts"). Not part of the app.
 *
 * Text-keyed queries (`query:<text>`) keep the file names the scripts used before the cache had
 * keys (a hash of the main server's address and the request body), so the downloads already in
 * `.samples/cache/` stay offline. Every other entry is a file under `entries/`, named by its key,
 * with its download time as the file's time. Nothing expires: tuning reruns stay offline.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import type { Body, DownloadCache, IndexRow } from '../cache/store'

const QUERY = 'query:'

/** The file name of a request to `url` with `body`, as the sample scripts have always used. */
export const requestFile = (dir: string, url: string, body: string) =>
  `${dir}${createHash('sha1').update(url).update(body).digest('hex')}`

/** A disk cache in `dir` (ending in a slash); queries are filed as requests to `queryUrl`. */
export function createDiskStore(dir: string, queryUrl: string): DownloadCache {
  const entries = `${dir}entries/`
  const queryFile = (query: string) =>
    requestFile(dir, queryUrl, new URLSearchParams({ data: query }).toString())
  // Text and bytes are told apart by the file's ending.
  const fileOf = (key: string, bytes: boolean) =>
    key.startsWith(QUERY)
      ? queryFile(key.slice(QUERY.length))
      : `${entries}${encodeURIComponent(key)}${bytes ? '.bin' : '.txt'}`
  const existing = (key: string) =>
    [fileOf(key, false), fileOf(key, true)].find((f) => existsSync(f))
  const kindOf = (key: string) =>
    key.startsWith('cell:') || key.startsWith('count:') ? key.split(':')[1] : key.split(':')[0]
  const rowOf = (key: string): IndexRow | undefined => {
    const file = existing(key)
    if (!file) return undefined
    const st = statSync(file)
    return { key, kind: kindOf(key), size: st.size, fetched: st.mtimeMs, used: st.mtimeMs }
  }
  const entryKeys = () =>
    existsSync(entries)
      ? readdirSync(entries).map((f) => decodeURIComponent(f.replace(/\.(txt|bin)$/, '')))
      : []

  return {
    async get(key) {
      const file = existing(key)
      if (!file) return undefined
      if (file.endsWith('.bin')) {
        const b = readFileSync(file)
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
      }
      return readFileSync(file, 'utf8')
    },
    async put(key, _kind, body: Body) {
      mkdirSync(entries, { recursive: true })
      const bytes = typeof body !== 'string'
      writeFileSync(fileOf(key, bytes), bytes ? new Uint8Array(body) : body)
    },
    async delete(key) {
      for (const f of [fileOf(key, false), fileOf(key, true)]) rmSync(f, { force: true })
    },
    async range(prefix) {
      // Queries are filed by hash and can't be listed; nothing asks for them by prefix.
      return entryKeys()
        .filter((k) => k.startsWith(prefix))
        .sort()
        .map((k) => rowOf(k)!)
    },
    async rows(keys) {
      return keys.map(rowOf).filter((r): r is IndexRow => !!r)
    },
    pin() {},
    async usage() {
      return entryKeys().reduce((a, k) => a + (rowOf(k)?.size ?? 0), 0)
    },
    async clear() {
      rmSync(entries, { recursive: true, force: true })
    },
  }
}
