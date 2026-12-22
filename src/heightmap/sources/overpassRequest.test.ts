import { describe, expect, it, vi } from 'vitest'
import { FetchError, type FetchDeps } from '../fetch'
import { OVERPASS_RETRY_DELAYS_MS, overpassJson, overpassText } from './overpass'
import { createMemoryStore, queryKey } from '../../cache/store'

let serial = 0

/**
 * Servers with fresh names (the last good server is remembered across calls), each answering from
 * `answer(server, call)`, where `call` counts from 0 across all servers.
 */
function servers(n: number, answer: (server: number, call: number) => Response | Error) {
  const names = Array.from({ length: n }, (_, i) => `https://s${i}-${serial}.test/api/interpreter`)
  serial++
  const calls: number[] = []
  const fetch = vi.fn<FetchDeps['fetch']>(async (url) => {
    const server = names.indexOf(String(url))
    const a = answer(server, calls.length)
    calls.push(server)
    if (a instanceof Error) throw a
    return a
  })
  const sleep = vi.fn<FetchDeps['sleep']>(async () => {})
  const onRetry = vi.fn()
  const opts = {
    source: 'Test data',
    busyMessage: 'Busy.',
    endpoints: names,
    deps: { fetch, sleep },
    cache: null,
    onRetry,
  }
  return { opts, calls, fetch, sleep, onRetry }
}

const ok = (body = '{"elements":[]}') => new Response(body)

/** A memory cache holding answers to queries, with its writes watched. */
async function memoryCache(entries: [string, string][] = []) {
  const cache = createMemoryStore()
  for (const [q, text] of entries) await cache.put(queryKey(q), 'query', text)
  vi.spyOn(cache, 'put')
  vi.spyOn(cache, 'delete')
  const answer = (q: string) => cache.get(queryKey(q))
  return { cache, answer }
}

describe('overpassText', () => {
  it('moves on to the next server at once when one is busy or down', async () => {
    const s = servers(3, (server) =>
      server === 0
        ? new Response('', { status: 504 })
        : server === 1
          ? new TypeError('Failed to fetch')
          : ok('answer'),
    )
    expect(await overpassText('q', s.opts)).toBe('answer')
    expect(s.calls).toEqual([0, 1, 2])
    expect(s.sleep).not.toHaveBeenCalled()
    expect(s.onRetry.mock.calls.map(([r]) => [r.attempt, r.attempts, r.delayMs])).toEqual([
      [1, 9, 0],
      [2, 9, 0],
    ])
    expect(s.onRetry.mock.calls[0][0].error.kind).toBe('busy')
  })

  it('waits only after every server has failed, then goes round again', async () => {
    const s = servers(2, (_, call) => (call < 3 ? new Response('', { status: 429 }) : ok('late')))
    expect(await overpassText('q', s.opts)).toBe('late')
    expect(s.calls).toEqual([0, 1, 0, 1])
    expect(s.sleep.mock.calls.map(([ms]) => ms)).toEqual([OVERPASS_RETRY_DELAYS_MS[0]])
  })

  it('gives up with the last failure after every round', async () => {
    const s = servers(2, () => new Response('', { status: 502 }))
    await expect(overpassText('q', s.opts)).rejects.toMatchObject({
      kind: 'busy',
      message: 'Busy.',
    })
    expect(s.fetch).toHaveBeenCalledTimes(2 * (OVERPASS_RETRY_DELAYS_MS.length + 1))
    expect(s.sleep.mock.calls.map(([ms]) => ms)).toEqual([...OVERPASS_RETRY_DELAYS_MS])
  })

  it('starts with the server that answered last', async () => {
    const s = servers(3, (server) => (server === 0 ? new Response('', { status: 502 }) : ok()))
    await overpassText('q1', s.opts)
    await overpassText('q2', s.opts)
    expect(s.calls).toEqual([0, 1, 1])
  })

  it('does not try other servers with a malformed query', async () => {
    const s = servers(3, () => new Response('bad query', { status: 400 }))
    await expect(overpassText('q', s.opts)).rejects.toMatchObject({ kind: 'http', status: 400 })
    expect(s.calls).toEqual([0])
  })

  it('tries the next server when an answer fails the check', async () => {
    const s = servers(2, (server) => ok(server === 0 ? 'short' : 'complete'))
    const text = await overpassText('q', s.opts, (t) => {
      if (t === 'short') throw new FetchError('Test data: cut off.', 'invalid', 'Test data')
    })
    expect(text).toBe('complete')
    expect(s.calls).toEqual([0, 1])
  })

  it('throws other errors from the check at once: they are bugs, not server trouble', async () => {
    const s = servers(2, () => ok())
    await expect(
      overpassText('q', s.opts, () => {
        throw new TypeError('oops')
      }),
    ).rejects.toThrow('oops')
    expect(s.calls).toEqual([0])
  })

  it('stops when cancelled', async () => {
    const controller = new AbortController()
    const s = servers(3, () => {
      controller.abort()
      return new Response('', { status: 502 })
    })
    await expect(overpassText('q', { ...s.opts, signal: controller.signal })).rejects.toMatchObject(
      { kind: 'aborted' },
    )
    expect(s.calls).toEqual([0])
  })

  it('answers from the cache, and caches what it downloads', async () => {
    const { cache, answer } = await memoryCache([['cached', 'old answer']])
    const s = servers(1, () => ok('new answer'))
    const opts = { ...s.opts, cache }
    expect(await overpassText('cached', opts)).toBe('old answer')
    expect(s.fetch).not.toHaveBeenCalled()
    expect(await overpassText('fresh', opts)).toBe('new answer')
    expect(await answer('fresh')).toBe('new answer')
    expect(cache.put).toHaveBeenCalledWith(queryKey('fresh'), 'query', 'new answer')
  })

  it('drops a cached answer that fails the check and downloads it again', async () => {
    const { cache, answer } = await memoryCache([['q', '<html>error</html>']])
    const s = servers(1, () => ok('{"elements":[1]}'))
    const json = await overpassJson<{ elements: number[]; remark?: string }>('q', {
      ...s.opts,
      cache,
    })
    expect(json.elements).toEqual([1])
    expect(cache.delete).toHaveBeenCalledWith(queryKey('q'))
    expect(await answer('q')).toBe('{"elements":[1]}')
  })

  it('caches nothing that failed', async () => {
    const { cache } = await memoryCache()
    const s = servers(1, () => new Response('', { status: 502 }))
    await expect(overpassText('q', { ...s.opts, cache })).rejects.toThrow()
    expect(cache.put).not.toHaveBeenCalled()
  })
})

describe('overpassJson', () => {
  it('tries the next server after an unreadable answer or an error remark', async () => {
    const s = servers(
      3,
      (server) =>
        [
          ok('<html>runtime error: open64: No such file</html>'),
          ok('{"elements":[],"remark":"runtime error: Query timed out"}'),
          ok('{"elements":[{"id":1}]}'),
        ][server],
    )
    const json = await overpassJson<{ elements: { id: number }[]; remark?: string }>('q', s.opts)
    expect(json.elements).toEqual([{ id: 1 }])
    expect(s.onRetry.mock.calls.map(([r]) => r.error.message)).toEqual([
      "Test data: the server's answer could not be read.",
      'Test data: the query was too large for the server (runtime error: Query timed out).',
    ])
  })
})
