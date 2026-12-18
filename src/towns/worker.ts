/// <reference lib="webworker" />
/**
 * Web Worker entry: runs one town pipeline with the real data source and reports back to the
 * page. See `protocol.ts`.
 */
import { FetchError, type RetryInfo } from '../heightmap/fetch'
import { generateTowns, type TownSizing } from './pipeline'
import type { FromWorker, ToWorker } from './protocol'
import { createTownSource } from './sources/overpass'

const scope = self as unknown as DedicatedWorkerGlobalScope
const post = (message: FromWorker) => scope.postMessage(message)

let answer: ((sizing: TownSizing) => void) | undefined

const onRetry = ({ error, ...info }: RetryInfo) =>
  post({ type: 'retry', retry: { ...info, message: error.message, kind: error.kind } })

scope.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data
  if (message.type === 'choose') {
    answer?.(message.sizing)
    answer = undefined
    return
  }
  try {
    const result = await generateTowns(message.request, {
      source: createTownSource({ onRetry }),
      onProgress: (progress) => post({ type: 'progress', progress }),
      // Cancelling terminates the worker, so the question is only ever answered with a way.
      chooseLarge: (estimate) =>
        new Promise((resolve) => {
          answer = resolve
          post({ type: 'choose', estimate })
        }),
    })
    post({ type: 'done', result })
  } catch (e) {
    if (e instanceof FetchError) post({ type: 'error', message: e.message, kind: e.kind })
    else
      post({
        type: 'error',
        message: `Something went wrong while generating: ${e instanceof Error ? e.message : String(e)}`,
        kind: 'internal',
      })
  }
}
