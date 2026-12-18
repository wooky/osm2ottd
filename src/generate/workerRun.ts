/**
 * Runs a pipeline in a Web Worker: the heightmap's or the towns', one worker per run, terminated
 * when the run ends or is cancelled (which also aborts its downloads).
 */
import type * as Heightmap from '../heightmap/protocol'
import type * as Towns from '../towns/protocol'
import type { RunHandlers, StartRun } from './generation.svelte'

type FromWorker = Heightmap.FromWorker | Towns.FromWorker

function createWorker(output: Parameters<StartRun>[0]): Worker {
  // Each `new Worker(new URL(...))` must be written out for Vite to bundle the worker.
  return output === 'heightmap'
    ? new Worker(new URL('../heightmap/worker.ts', import.meta.url), { type: 'module' })
    : new Worker(new URL('../towns/worker.ts', import.meta.url), { type: 'module' })
}

function listen(worker: Worker, handlers: RunHandlers) {
  worker.onmessage = (event: MessageEvent<FromWorker>) => {
    const m = event.data
    switch (m.type) {
      case 'progress':
        return handlers.onProgress(m.progress)
      case 'retry':
        return handlers.onRetry(m.retry)
      case 'confirm':
        return handlers.onQuestion({ kind: 'coastline', estimate: m.estimate })
      case 'choose':
        return handlers.onQuestion({ kind: 'towns', estimate: m.estimate })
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
}

export const startWorkerRun: StartRun = (output, request, handlers) => {
  const worker = createWorker(output)
  listen(worker, handlers)
  // Send a plain copy: the request may come from reactive state.
  const plain = structuredClone(request)
  if (output === 'heightmap') {
    const send = (message: Heightmap.ToWorker) => worker.postMessage(message)
    send({ type: 'start', request: plain, appVersion: __APP_VERSION__ })
    return {
      answer: () => send({ type: 'confirm', ok: true }),
      cancel: () => worker.terminate(),
    }
  }
  const send = (message: Towns.ToWorker) => worker.postMessage(message)
  send({ type: 'start', request: plain })
  return {
    answer: (answer) => {
      if (answer !== 'continue') send({ type: 'choose', sizing: answer })
    },
    cancel: () => worker.terminate(),
  }
}
