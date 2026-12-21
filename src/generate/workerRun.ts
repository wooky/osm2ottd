/**
 * Runs a pipeline in a Web Worker: the heightmap's, the towns' or the scenario's, one worker per run, terminated
 * when the run ends or is cancelled (which also aborts its downloads).
 */
import type * as Heightmap from '../heightmap/protocol'
import type * as Scenario from '../scenario/protocol'
import type * as Towns from '../towns/protocol'
import type { RunHandlers, StartRun } from './generation.svelte'

type FromWorker = Heightmap.FromWorker | Towns.FromWorker | Scenario.FromWorker

function createWorker(output: Parameters<StartRun>[0]): Worker {
  // Each `new Worker(new URL(...))` must be written out for Vite to bundle the worker.
  if (output === 'heightmap') {
    return new Worker(new URL('../heightmap/worker.ts', import.meta.url), { type: 'module' })
  }
  if (output === 'scenario') {
    return new Worker(new URL('../scenario/worker.ts', import.meta.url), { type: 'module' })
  }
  return new Worker(new URL('../towns/worker.ts', import.meta.url), { type: 'module' })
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
      case 'ask':
        return handlers.onQuestion({ kind: 'scenario', estimate: m.estimate })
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

/** Tells `onAsk` which kind of question each scenario question is, besides the handlers. */
function listenQuestions(worker: Worker, onAsk: (kind: 'coastline' | 'scenario') => void) {
  worker.addEventListener('message', (event: MessageEvent<Scenario.FromWorker>) => {
    if (event.data.type === 'confirm') onAsk('coastline')
    if (event.data.type === 'ask') onAsk('scenario')
  })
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
  if (output === 'scenario') {
    const send = (message: Scenario.ToWorker) => worker.postMessage(message)
    send({ type: 'start', request: plain })
    // One question is open at a time: the coastline's first, then the downloads'.
    let asked: 'coastline' | 'scenario' | null = null
    listenQuestions(worker, (kind) => (asked = kind))
    return {
      answer: (answer) => {
        if (asked === 'coastline') send({ type: 'confirm', ok: true })
        else send({ type: 'size', sizing: answer === 'continue' ? 'buildings' : answer })
        asked = null
      },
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
