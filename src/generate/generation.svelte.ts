/**
 * The state of heightmap generation: at most one run at a time, each with the request it started
 * with. The run itself (normally a Web Worker, see `workerRun.ts`) is injected, so this can be
 * tested without one.
 */
import { getContext, setContext } from 'svelte'
import type { FetchErrorKind, RetryInfo } from '../heightmap/fetch'
import type { HeightmapResult, Progress } from '../heightmap/pipeline'
import type { CoastlineEstimate } from '../heightmap/sources/overpass'
import type { GenerateRequest } from './request'

export interface RetryNotice extends Omit<RetryInfo, 'error'> {
  message: string
  kind: FetchErrorKind
}

export type ErrorKind = FetchErrorKind | 'internal'

export interface RunHandlers {
  onProgress(progress: Progress): void
  onRetry(retry: RetryNotice): void
  onConfirm(estimate: CoastlineEstimate): void
  onDone(result: HeightmapResult): void
  onError(message: string, kind: ErrorKind): void
}

export interface Run {
  /** Answer a pending large-download question. */
  confirm(ok: boolean): void
  /** Stop the run and its downloads. No handler is called afterwards. */
  cancel(): void
}

export type StartRun = (request: GenerateRequest, handlers: RunHandlers) => Run

export type GenerationState =
  | { status: 'idle' }
  | {
      status: 'running'
      request: GenerateRequest
      progress: Progress | null
      retry: RetryNotice | null
      /** Set while the player is asked about a large coastline download. */
      estimate: CoastlineEstimate | null
    }
  | { status: 'done'; request: GenerateRequest; result: HeightmapResult; url: string }
  | { status: 'failed'; request: GenerateRequest; message: string; kind: ErrorKind }

export interface GenerationDeps {
  startRun: StartRun
  /** Save `url` under `fileName`. */
  download: (url: string, fileName: string) => void
  createUrl: (blob: Blob) => string
  revokeUrl: (url: string) => void
}

export function downloadUrl(url: string, fileName: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
}

export class Generation {
  state = $state.raw<GenerationState>({ status: 'idle' })
  /** A request waiting for the player to confirm cancelling the current run. */
  pendingRestart = $state.raw<GenerateRequest | null>(null)

  private run: Run | null = null
  private runId = 0
  private readonly deps: GenerationDeps

  constructor(deps: Pick<GenerationDeps, 'startRun'> & Partial<GenerationDeps>) {
    this.deps = {
      download: downloadUrl,
      createUrl: (blob) => URL.createObjectURL(blob),
      revokeUrl: (url) => URL.revokeObjectURL(url),
      ...deps,
    }
  }

  get running(): boolean {
    return this.state.status === 'running'
  }

  /** Start a run, or, while one is running, ask whether to cancel it and start this one. */
  start(request: GenerateRequest) {
    if (this.running) {
      this.pendingRestart = request
      return
    }
    this.begin(request)
  }

  /** Cancel the current run and start the pending request. */
  confirmRestart() {
    const request = this.pendingRestart
    if (!request) return
    this.stopRun()
    this.begin(request)
  }

  /** Keep the current run; forget the pending request. */
  keepRunning() {
    this.pendingRestart = null
  }

  cancel() {
    this.stopRun()
    this.state = { status: 'idle' }
  }

  /** Answer the large-download question. */
  answerLarge(ok: boolean) {
    const s = this.state
    if (s.status !== 'running' || !s.estimate) return
    if (!ok) return this.cancel()
    this.run?.confirm(true)
    this.state = { ...s, estimate: null }
  }

  /** Run the failed request again. */
  retry() {
    if (this.state.status === 'failed') this.begin(this.state.request)
  }

  downloadAgain() {
    if (this.state.status === 'done') this.deps.download(this.state.url, this.state.result.fileName)
  }

  /** Close the panel after a result or a failure. */
  close() {
    if (this.running) return
    this.clearResult()
    this.state = { status: 'idle' }
  }

  private begin(request: GenerateRequest) {
    this.clearResult()
    this.pendingRestart = null
    const id = ++this.runId
    const current = () => id === this.runId
    const update = (patch: Partial<Extract<GenerationState, { status: 'running' }>>) => {
      if (current() && this.state.status === 'running') this.state = { ...this.state, ...patch }
    }
    this.state = { status: 'running', request, progress: null, retry: null, estimate: null }
    this.run = this.deps.startRun(request, {
      onProgress: (progress) => update({ progress, retry: null }),
      onRetry: (retry) => update({ retry }),
      onConfirm: (estimate) => update({ estimate }),
      onDone: (result) => {
        if (!current()) return
        this.run = null
        const url = this.deps.createUrl(new Blob([result.png as BlobPart], { type: 'image/png' }))
        this.state = { status: 'done', request, result, url }
        this.deps.download(url, result.fileName)
      },
      onError: (message, kind) => {
        if (!current()) return
        this.run = null
        this.state = { status: 'failed', request, message, kind }
      },
    })
  }

  private stopRun() {
    this.runId++
    this.run?.cancel()
    this.run = null
    this.pendingRestart = null
  }

  private clearResult() {
    if (this.state.status === 'done') this.deps.revokeUrl(this.state.url)
  }
}

const KEY = Symbol('generation')

export function setGeneration(generation: Generation): Generation {
  return setContext(KEY, generation)
}

/** The app's generation state, or undefined outside the app (e.g. in component tests). */
export function getGeneration(): Generation | undefined {
  return getContext<Generation | undefined>(KEY)
}
