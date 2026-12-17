/// <reference lib="webworker" />
/**
 * Web Worker entry: runs one heightmap pipeline with the real data sources and reports back to
 * the page. See `protocol.ts`.
 */
import { FetchError, type RetryInfo } from './fetch'
import { generateHeightmap } from './pipeline'
import type { FromWorker, ToWorker } from './protocol'
import { createOverpassSource } from './sources/overpass'
import { createTerrariumSource } from './sources/terrarium'

const scope = self as unknown as DedicatedWorkerGlobalScope
const post = (message: FromWorker, transfer: Transferable[] = []) =>
  scope.postMessage(message, transfer)

let answerConfirm: ((ok: boolean) => void) | undefined

const onRetry = ({ error, ...info }: RetryInfo) =>
  post({ type: 'retry', retry: { ...info, message: error.message, kind: error.kind } })

scope.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data
  if (message.type === 'confirm') {
    answerConfirm?.(message.ok)
    answerConfirm = undefined
    return
  }
  try {
    const result = await generateHeightmap(message.request, {
      elevation: createTerrariumSource(),
      coastline: createOverpassSource({ onRetry }),
      appVersion: message.appVersion,
      onProgress: (progress) => post({ type: 'progress', progress }),
      confirmLarge: (estimate) =>
        new Promise((resolve) => {
          answerConfirm = resolve
          post({ type: 'confirm', estimate })
        }),
    })
    post({ type: 'done', result }, [result.png.buffer])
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
