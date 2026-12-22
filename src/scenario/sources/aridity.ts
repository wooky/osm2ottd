/**
 * Loads the dry-region grid (docs/climate/spec.md, "Dry regions") from the app's own site. It is
 * a static file built into the app with a hashed name, so the browser's cache keeps it; it is
 * loaded at most once per worker. The sample scripts pass their own `load`, reading it from disk.
 */
import aridityUrl from '../data/aridity.png?url'
import {
  defaultFetchDeps,
  fetchWithRetry,
  type FetchDeps,
  type RetryInfo,
} from '../../heightmap/fetch'
import { ARIDITY_ATTRIBUTION, decodeAridity, type AridityGrid } from '../aridity'

const SOURCE = 'Climate zones'
const RETRY_DELAYS_MS = [500, 1000] as const

export interface AriditySource {
  readonly attribution: string
  /** The grid, fetched and decoded the first time. */
  load(signal?: AbortSignal): Promise<AridityGrid>
}

export interface AridityOptions {
  deps?: FetchDeps
  url?: string
  onRetry?: (info: RetryInfo) => void
  /** Instead of fetching: the PNG's bytes (the sample scripts read the file). */
  read?: (signal?: AbortSignal) => Promise<Uint8Array>
}

export function createAriditySource(opts: AridityOptions = {}): AriditySource {
  const deps = opts.deps ?? defaultFetchDeps
  const url = opts.url ?? aridityUrl
  const read =
    opts.read ??
    (async (signal?: AbortSignal) => {
      const res = await fetchWithRetry(
        url,
        {},
        { source: SOURCE, retryDelaysMs: RETRY_DELAYS_MS, signal, deps, onRetry: opts.onRetry },
      )
      return new Uint8Array(await res.arrayBuffer())
    })
  let grid: Promise<AridityGrid> | null = null
  return {
    attribution: ARIDITY_ATTRIBUTION,
    load(signal) {
      grid ??= read(signal).then(decodeAridity)
      // A failed or cancelled load is tried again next time.
      grid.catch(() => (grid = null))
      return grid
    },
  }
}
