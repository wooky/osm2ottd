/**
 * Network helpers for the heightmap pipeline: retries with backoff, a concurrency limit, and
 * cancellation through an AbortSignal. Errors name their source, so the player sees which
 * download failed and why.
 */

export type FetchErrorKind =
  /** The server is overloaded; the player should try again in a moment. */
  | 'busy'
  /** The server answered with an error status. */
  | 'http'
  /** No answer: offline, DNS, CORS or similar. */
  | 'network'
  /** The run was cancelled. */
  | 'aborted'
  /** The server answered, but with something unusable. */
  | 'invalid'

export class FetchError extends Error {
  constructor(
    message: string,
    readonly kind: FetchErrorKind,
    readonly source: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'FetchError'
  }
}

export interface FetchDeps {
  fetch: typeof fetch
  /** Resolves after `ms`, or rejects with an AbortError when `signal` aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
}

export const defaultFetchDeps: FetchDeps = {
  fetch: (...args) => fetch(...args),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError())
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      const onAbort = () => {
        clearTimeout(timer)
        reject(abortError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    }),
}

function abortError(): DOMException {
  return new DOMException('The run was cancelled.', 'AbortError')
}

export function isAbortError(e: unknown): boolean {
  return (
    (e instanceof DOMException && e.name === 'AbortError') ||
    (e instanceof FetchError && e.kind === 'aborted')
  )
}

export interface RetryOptions {
  /** Name shown to the player, e.g. "Elevation data". */
  source: string
  /** Wait before each retry; its length is the number of retries. */
  retryDelaysMs: readonly number[]
  /**
   * Statuses that mean "busy" (e.g. 429, even though it's a 4xx). They are retried like other
   * failures; if the last attempt is busy too, the error has kind `busy` and `busyMessage`.
   */
  busyStatuses?: readonly number[]
  busyMessage?: string
  /** Called before each wait, so the player can see the run is retrying, not stuck. */
  onRetry?: (info: RetryInfo) => void
  signal?: AbortSignal
  deps?: FetchDeps
}

export interface RetryInfo {
  source: string
  /** The attempt that just failed, from 1. */
  attempt: number
  attempts: number
  delayMs: number
  error: FetchError
}

/**
 * Fetch `url`, retrying network failures, 5xx answers and busy answers after each of
 * `retryDelaysMs`. Other 4xx answers fail at once. Returns the successful response.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  opts: RetryOptions,
): Promise<Response> {
  const deps = opts.deps ?? defaultFetchDeps
  const { source, signal } = opts
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new FetchError('The run was cancelled.', 'aborted', source)
    let failure: FetchError
    try {
      const res = await deps.fetch(url, { ...init, signal })
      if (res.ok) return res
      if (opts.busyStatuses?.includes(res.status)) {
        failure = new FetchError(
          opts.busyMessage ?? `${source}: the server is busy. Try again in a moment.`,
          'busy',
          source,
          res.status,
        )
      } else {
        failure = new FetchError(
          `${source}: the server answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`,
          'http',
          source,
          res.status,
        )
        if (res.status < 500) throw failure
      }
    } catch (e) {
      if (e instanceof FetchError) throw e
      if (isAbortError(e) || signal?.aborted) {
        throw new FetchError('The run was cancelled.', 'aborted', source)
      }
      failure = new FetchError(
        `${source}: could not connect (${e instanceof Error ? e.message : String(e)}).`,
        'network',
        source,
      )
    }
    if (attempt >= opts.retryDelaysMs.length) throw failure
    opts.onRetry?.({
      source,
      attempt: attempt + 1,
      attempts: opts.retryDelaysMs.length + 1,
      delayMs: opts.retryDelaysMs[attempt],
      error: failure,
    })
    try {
      await deps.sleep(opts.retryDelaysMs[attempt], signal)
    } catch {
      throw new FetchError('The run was cancelled.', 'aborted', source)
    }
  }
}

/**
 * Run `worker` on every item with at most `limit` running at once, in item order. The first
 * failure aborts the others (through the signal passed to `worker`) and is rethrown.
 */
export async function runLimited<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, signal: AbortSignal) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  if (signal?.aborted) controller.abort()
  let next = 0
  let firstError: unknown
  let failed = false

  const lane = async () => {
    while (!failed && next < items.length) {
      const item = items[next++]
      try {
        await worker(item, controller.signal)
      } catch (e) {
        if (!failed) {
          failed = true
          firstError = e
          controller.abort()
        }
      }
    }
  }

  try {
    if (controller.signal.aborted) throw new FetchError('The run was cancelled.', 'aborted', '')
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
    if (failed) throw firstError
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}
