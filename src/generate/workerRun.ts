/**
 * Runs the heightmap pipeline in a Web Worker: one worker per run, terminated when the run ends
 * or is cancelled (which also aborts its downloads).
 */
import type { FromWorker, ToWorker } from '../heightmap/protocol'
import type { StartRun } from './generation.svelte'

export const startWorkerRun: StartRun = (request, handlers) => {
  const worker = new Worker(new URL('../heightmap/worker.ts', import.meta.url), { type: 'module' })
  const send = (message: ToWorker) => worker.postMessage(message)

  worker.onmessage = (event: MessageEvent<FromWorker>) => {
    const m = event.data
    switch (m.type) {
      case 'progress':
        return handlers.onProgress(m.progress)
      case 'retry':
        return handlers.onRetry(m.retry)
      case 'confirm':
        return handlers.onConfirm(m.estimate)
      case 'done':
        worker.terminate()
        return handlers.onDone(m.result)
      case 'error':
        worker.terminate()
        return handlers.onError(m.message, m.kind)
    }
  }
  worker.onerror = (event) => {
    worker.terminate()
    handlers.onError(`The generator stopped unexpectedly (${event.message}).`, 'internal')
  }

  // Send a plain copy: the request may come from reactive state.
  send({ type: 'start', request: structuredClone(request), appVersion: __APP_VERSION__ })

  return {
    confirm: (ok) => send({ type: 'confirm', ok }),
    cancel: () => worker.terminate(),
  }
}
