/// <reference lib="webworker" />
/**
 * Web Worker entry: runs one scenario pipeline with the real data sources and reports back to
 * the page. See `protocol.ts`.
 */
import { FetchError, type RetryInfo } from '../heightmap/fetch'
import { createOverpassSource } from '../heightmap/sources/overpass'
import { createTerrariumSource } from '../heightmap/sources/terrarium'
import type { TownSizing } from '../towns/pipeline'
import { createTownSource } from '../towns/sources/overpass'
import { generateScenario } from './pipeline'
import type { FromWorker, ToWorker } from './protocol'
import { createScenarioSource } from './sources/overpass'
import { createAriditySource } from './sources/aridity'

const scope = self as unknown as DedicatedWorkerGlobalScope
const post = (message: FromWorker, transfer: Transferable[] = []) =>
  scope.postMessage(message, transfer)

let answerConfirm: ((ok: boolean) => void) | undefined
let answerSize: ((sizing: TownSizing) => void) | undefined

const onRetry = ({ error, ...info }: RetryInfo) =>
  post({ type: 'retry', retry: { ...info, message: error.message, kind: error.kind } })

/** The dry-region grid, loaded once for the worker's run. */
const aridity = createAriditySource({ onRetry })

scope.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data
  if (message.type === 'confirm') {
    answerConfirm?.(message.ok)
    answerConfirm = undefined
    return
  }
  if (message.type === 'size') {
    answerSize?.(message.sizing)
    answerSize = undefined
    return
  }
  try {
    const result = await generateScenario(message.request, {
      elevation: createTerrariumSource(),
      coastline: createOverpassSource({ onRetry }),
      towns: createTownSource({ onRetry }),
      data: createScenarioSource({ onRetry }),
      aridity,
      onProgress: (progress) => post({ type: 'progress', progress }),
      confirmCoastline: (estimate) =>
        new Promise((resolve) => {
          answerConfirm = resolve
          post({ type: 'confirm', estimate })
        }),
      // Cancelling terminates the worker, so the question is only ever answered with a way on.
      chooseLarge: (estimate) =>
        new Promise((resolve) => {
          answerSize = resolve
          post({ type: 'ask', estimate })
        }),
    })
    post(
      { type: 'done', result },
      // Each buffer once: parts may share one, and transferring it twice throws.
      [...new Set(result.parts.map((p) => p.buffer as ArrayBuffer))],
    )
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
