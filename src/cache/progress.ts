/**
 * Download progress in bytes (docs/caching/spec.md, "User interface"): for each download stage,
 * what has been downloaded, what was read from the cache, and what was expected to download.
 */

/** One stage's bytes so far. */
export interface StageBytes {
  downloaded: number
  /** Read from the download cache. */
  cached: number
  /** Expected to download, when the size check knows it. */
  estimate?: number
}

/** Hooks a download reports through. */
export interface ByteProgress {
  /** After each request, with the requests done and all of them known so far. */
  onPiece?: (done: number, total: number) => void
  /** For each cell or tile handed on, with its size and whether it came from the cache. */
  onBytes?: (bytes: number, cached: boolean) => void
}

/**
 * A stage's meter: it keeps the requests (or tiles) and bytes and calls `emit` with them on every
 * change, starting at none done of `total`.
 */
export function downloadMeter(
  emit: (done: number, total: number, bytes: StageBytes) => void,
  { estimate, total: first = 1 }: { estimate?: number; total?: number } = {},
): Required<ByteProgress> {
  let done = 0
  let total = first
  const bytes: StageBytes = { downloaded: 0, cached: 0, estimate }
  const send = () => emit(done, total, { ...bytes })
  send()
  return {
    onPiece(d, t) {
      done = d
      total = t
      send()
    },
    onBytes(n, cached) {
      if (cached) bytes.cached += n
      else bytes.downloaded += n
      send()
    },
  }
}

/** Every stage's bytes together. */
export function sumBytes(stages: Iterable<StageBytes>): { downloaded: number; cached: number } {
  let downloaded = 0
  let cached = 0
  for (const s of stages) {
    downloaded += s.downloaded
    cached += s.cached
  }
  return { downloaded, cached }
}

/**
 * Requests over several downloads in turn, as one count: each part's requests are added to those
 * of the parts before it, so the total is all the requests known so far.
 */
export function requestCounter(onPiece?: (done: number, total: number) => void) {
  let before = 0
  let current = 0
  return {
    /** The current part's `onBatch`. */
    part(done: number, total: number) {
      current = total
      onPiece?.(before + done, before + total)
    },
    /** Move on to the next part. */
    next() {
      before += current
      current = 0
    },
  }
}
