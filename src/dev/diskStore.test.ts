import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cellKey, queryKey } from '../cache/store'
import { createDiskStore, requestFile } from './diskStore'

const URL = 'https://overpass.test/api/interpreter'
let dir: string

beforeEach(() => {
  dir = `${mkdtempSync(`${tmpdir()}/osm2ottd-disk-`)}/`
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('createDiskStore', () => {
  it('reads queries from the files the sample scripts already have', async () => {
    const file = requestFile(dir, URL, new URLSearchParams({ data: 'q' }).toString())
    writeFileSync(file, 'old answer')
    const cache = createDiskStore(dir, URL)
    expect(await cache.get(queryKey('q'))).toBe('old answer')
    expect((await cache.rows([queryKey('q')]))[0].size).toBe(10)
    await cache.put(queryKey('r'), 'query', 'new')
    expect(existsSync(requestFile(dir, URL, 'data=r'))).toBe(true)
  })

  it('keeps cells, counts and tiles by key, and ranges over them', async () => {
    const cache = createDiskStore(dir, URL)
    await cache.put(cellKey('b.1', '52,5/0'), 'b.1', 'zero')
    await cache.put(cellKey('b.1', '52,5/01'), 'b.1', 'one')
    await cache.put(cellKey('b.1', '52,50/'), 'b.1', 'other')
    await cache.put('terrarium:1/2/3', 'terrarium', new Uint8Array([7, 8]).buffer)
    expect(await cache.get(cellKey('b.1', '52,5/01'))).toBe('one')
    expect(new Uint8Array((await cache.get('terrarium:1/2/3')) as ArrayBuffer)).toEqual(
      new Uint8Array([7, 8]),
    )
    const rows = await cache.range(cellKey('b.1', '52,5/'))
    expect(rows.map((r) => [r.key, r.kind, r.size])).toEqual([
      [cellKey('b.1', '52,5/0'), 'b.1', 4],
      [cellKey('b.1', '52,5/01'), 'b.1', 3],
    ])
    expect(await cache.usage()).toBe(4 + 3 + 5 + 2)
    await cache.delete(cellKey('b.1', '52,5/0'))
    expect(await cache.get(cellKey('b.1', '52,5/0'))).toBeUndefined()
    await cache.clear()
    expect(await cache.usage()).toBe(0)
  })
})
