import { describe, expect, it, vi } from 'vitest'
import { FetchError, fetchWithRetry, isAbortError, runLimited, type FetchDeps } from './fetch'

function deps(responses: (Response | Error)[]) {
  const fetch = vi.fn<FetchDeps['fetch']>(async () => {
    const next = responses.shift()
    if (!next) throw new Error('no more responses')
    if (next instanceof Error) throw next
    return next
  })
  const sleep = vi.fn<FetchDeps['sleep']>(async () => {})
  return { fetch, sleep }
}

const ok = () => new Response('ok', { status: 200 })
const status = (s: number) => new Response('', { status: s })

describe('fetchWithRetry', () => {
  const opts = { source: 'Test data', retryDelaysMs: [500, 1000] }

  it('returns the first successful response', async () => {
    const d = deps([ok()])
    const res = await fetchWithRetry('u', {}, { ...opts, deps: d })
    expect(await res.text()).toBe('ok')
    expect(d.sleep).not.toHaveBeenCalled()
  })

  it('retries network failures and 5xx answers after each delay', async () => {
    const d = deps([new TypeError('Failed to fetch'), status(503), ok()])
    await fetchWithRetry('u', {}, { ...opts, deps: d })
    expect(d.fetch).toHaveBeenCalledTimes(3)
    expect(d.sleep.mock.calls.map(([ms]) => ms)).toEqual([500, 1000])
  })

  it('reports each retry before waiting', async () => {
    const d = deps([status(503), new TypeError('offline'), ok()])
    const onRetry = vi.fn()
    await fetchWithRetry('u', {}, { ...opts, deps: d, onRetry })
    expect(
      onRetry.mock.calls.map(([i]) => [i.attempt, i.attempts, i.delayMs, i.error.kind]),
    ).toEqual([
      [1, 3, 500, 'http'],
      [2, 3, 1000, 'network'],
    ])
  })

  it('fails with the last error once the retries are used up', async () => {
    const d = deps([status(500), status(500), status(503)])
    await expect(fetchWithRetry('u', {}, { ...opts, deps: d })).rejects.toMatchObject({
      kind: 'http',
      status: 503,
      source: 'Test data',
      message: 'Test data: the server answered 503.',
    })
  })

  it('names network failures', async () => {
    const d = deps([new TypeError('Failed to fetch'), new TypeError('x'), new TypeError('Failed')])
    await expect(fetchWithRetry('u', {}, { ...opts, deps: d })).rejects.toMatchObject({
      kind: 'network',
      message: 'Test data: could not connect (Failed).',
    })
  })

  it('fails at once on 4xx', async () => {
    const d = deps([status(404)])
    await expect(fetchWithRetry('u', {}, { ...opts, deps: d })).rejects.toMatchObject({
      kind: 'http',
      status: 404,
    })
    expect(d.fetch).toHaveBeenCalledTimes(1)
  })

  const busyOpts = { ...opts, busyStatuses: [429, 504], busyMessage: 'Busy, try again soon.' }

  it('retries busy answers, including a 4xx busy status, then fails with the busy message', async () => {
    const d = deps([status(429), status(504), status(504)])
    await expect(fetchWithRetry('u', {}, { ...busyOpts, deps: d })).rejects.toMatchObject({
      kind: 'busy',
      status: 504,
      message: 'Busy, try again soon.',
    })
    expect(d.fetch).toHaveBeenCalledTimes(3)
    expect(d.sleep.mock.calls.map(([ms]) => ms)).toEqual([500, 1000])
  })

  it('succeeds when a busy server recovers', async () => {
    const d = deps([status(429), ok()])
    const res = await fetchWithRetry('u', {}, { ...busyOpts, deps: d })
    expect(res.ok).toBe(true)
  })

  it('reports the last failure, not an earlier busy one', async () => {
    const d = deps([status(504), status(504), status(500)])
    await expect(fetchWithRetry('u', {}, { ...busyOpts, deps: d })).rejects.toMatchObject({
      kind: 'http',
      status: 500,
    })
  })

  it('passes the signal and stops when it aborts', async () => {
    const controller = new AbortController()
    const d = deps([])
    d.fetch.mockImplementation(async (_url, init) => {
      expect(init?.signal).toBe(controller.signal)
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    const err = await fetchWithRetry(
      'u',
      {},
      { ...opts, deps: d, signal: controller.signal },
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect(err).toMatchObject({ kind: 'aborted' })
    expect(isAbortError(err)).toBe(true)
    expect(d.fetch).toHaveBeenCalledTimes(1)
  })

  it('stops when aborted during a retry wait', async () => {
    const d = deps([status(500)])
    d.sleep.mockRejectedValue(new DOMException('aborted', 'AbortError'))
    await expect(fetchWithRetry('u', {}, { ...opts, deps: d })).rejects.toMatchObject({
      kind: 'aborted',
    })
  })
})

describe('runLimited', () => {
  it('never runs more than the limit at once, and runs every item', async () => {
    let running = 0
    let peak = 0
    const done: number[] = []
    await runLimited([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 5 - (n % 3)))
      running--
      done.push(n)
    })
    expect(peak).toBe(3)
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('starts items in order', async () => {
    const started: number[] = []
    await runLimited([1, 2, 3, 4], 2, async (n) => {
      started.push(n)
    })
    expect(started).toEqual([1, 2, 3, 4])
  })

  it('rethrows the first failure, aborts the others and starts no more', async () => {
    const started: number[] = []
    const aborted: number[] = []
    const err = await runLimited([1, 2, 3, 4, 5], 2, async (n, signal) => {
      started.push(n)
      if (n === 1) throw new Error('tile 1 failed')
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          aborted.push(n)
          resolve()
        })
      })
      throw new Error(`tile ${n} cancelled`)
    }).catch((e: unknown) => e)
    expect(err).toEqual(new Error('tile 1 failed'))
    expect(started).toEqual([1, 2])
    expect(aborted).toEqual([2])
  })

  it('passes an outer abort on to the workers', async () => {
    const controller = new AbortController()
    const seen: boolean[] = []
    const run = runLimited(
      [1],
      1,
      (_n, signal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            seen.push(true)
            reject(new DOMException('aborted', 'AbortError'))
          })
        }),
      controller.signal,
    )
    controller.abort()
    await expect(run).rejects.toThrow()
    expect(seen).toEqual([true])
  })

  it('does nothing for no items', async () => {
    const worker = vi.fn(async () => {})
    await runLimited([], 4, worker)
    expect(worker).not.toHaveBeenCalled()
  })
})
