import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { CACHE_MAX_AGE_MS, createIndexedDbCache } from './overpassCache'

function cacheAt(clock: { now: number }, maxBytes?: number) {
  return createIndexedDbCache(new IDBFactory(), () => clock.now, maxBytes)!
}

describe('createIndexedDbCache', () => {
  it('is null without IndexedDB', () => {
    expect(createIndexedDbCache(undefined)).toBeNull()
  })

  it('keeps answers by query', async () => {
    const cache = cacheAt({ now: 0 })
    expect(await cache.get('q')).toBeUndefined()
    await cache.put('q', 'answer')
    await cache.put('r', 'other')
    expect(await cache.get('q')).toBe('answer')
    await cache.delete('q')
    expect(await cache.get('q')).toBeUndefined()
    expect(await cache.get('r')).toBe('other')
  })

  it('lets answers expire', async () => {
    const clock = { now: 0 }
    const cache = cacheAt(clock)
    await cache.put('q', 'answer')
    clock.now = CACHE_MAX_AGE_MS
    expect(await cache.get('q')).toBe('answer')
    clock.now = CACHE_MAX_AGE_MS + 1
    expect(await cache.get('q')).toBeUndefined()
  })

  it('drops the oldest answers when it grows too large', async () => {
    const clock = { now: 0 }
    // Strings are counted at two bytes a character: two of these fit, three don't.
    const cache = cacheAt(clock, 1000)
    const big = 'x'.repeat(200)
    for (const q of ['a', 'b', 'c']) {
      await cache.put(q, big)
      clock.now++
    }
    expect(await cache.get('a')).toBeUndefined()
    expect(await cache.get('b')).toBe(big)
    expect(await cache.get('c')).toBe(big)
  })
})
