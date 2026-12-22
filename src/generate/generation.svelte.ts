/**
 * The state of generation: at most one run at a time, a heightmap, a town file or a scenario, each with the
 * request it started with. The run itself (normally a Web Worker, see `workerRun.ts`) is
 * injected, so this can be tested without one.
 */
import { getContext, setContext } from 'svelte'
import { sumBytes, type StageBytes } from '../cache/progress'
import type { FetchErrorKind, RetryInfo } from '../heightmap/fetch'
import type { HeightmapResult, Progress } from '../heightmap/pipeline'
import type { CoastlineEstimate } from '../heightmap/sources/overpass'
import type { TownProgress, TownSizing, TownsResult } from '../towns/pipeline'
import type { TownEstimate } from '../towns/sources/overpass'
import type { ScenarioProgress, ScenarioResult } from '../scenario/pipeline'
import type { ScenarioEstimate } from '../scenario/size'
import type { GenerateRequest } from './request'

/** What a run makes. */
export type RunKind = 'heightmap' | 'towns' | 'scenario'

export interface RetryNotice extends Omit<RetryInfo, 'error'> {
  message: string
  kind: FetchErrorKind
}

export type ErrorKind = FetchErrorKind | 'internal'

export type RunProgress = Progress | TownProgress | ScenarioProgress

export interface DownloadTotals {
  downloaded: number
  cached: number
}

/** A question the run asks before a large download. */
export type Question =
  | { kind: 'coastline'; estimate: CoastlineEstimate }
  | { kind: 'towns'; estimate: TownEstimate }
  | { kind: 'scenario'; estimate: ScenarioEstimate }

/**
 * The answer to a question: go on (coastlines, or a scenario as asked), or the way to size towns.
 */
export type Answer = 'continue' | TownSizing

export type RunResult = HeightmapResult | TownsResult | ScenarioResult

export interface RunHandlers {
  onProgress(progress: RunProgress): void
  onRetry(retry: RetryNotice): void
  onQuestion(question: Question): void
  onDone(result: RunResult): void
  onError(message: string, kind: ErrorKind): void
}

export interface Run {
  /** Answer a pending question. */
  answer(answer: Answer): void
  /** Stop the run and its downloads. No handler is called afterwards. */
  cancel(): void
}

export type StartRun = (output: RunKind, request: GenerateRequest, handlers: RunHandlers) => Run

export type GenerationState =
  | { status: 'idle' }
  | {
      status: 'running'
      output: RunKind
      request: GenerateRequest
      progress: RunProgress | null
      retry: RetryNotice | null
      /** Set while the player is asked about a large download. */
      question: Question | null
      /** Each download stage's bytes so far. */
      downloads: Partial<Record<RunProgress['stage'], StageBytes>>
    }
  | {
      status: 'done'
      output: RunKind
      request: GenerateRequest
      result: RunResult
      /** The file as an object URL, or null when there is no file (no towns found). */
      url: string | null
      /** The run's bytes, downloaded and read from the cache. */
      downloads: DownloadTotals
    }
  | {
      status: 'failed'
      output: RunKind
      request: GenerateRequest
      message: string
      kind: ErrorKind
    }

export interface PendingRestart {
  output: RunKind
  request: GenerateRequest
}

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

/** The result's file, or null when there is none. */
function resultBlob(result: RunResult): Blob | null {
  if (result.kind === 'heightmap') return new Blob([result.png as BlobPart], { type: 'image/png' })
  if (result.kind === 'scenario') {
    return new Blob(result.parts as BlobPart[], { type: 'application/octet-stream' })
  }
  if (result.towns.length === 0) return null
  return new Blob([result.json], { type: 'application/json' })
}

export class Generation {
  state = $state.raw<GenerationState>({ status: 'idle' })
  /** A run waiting for the player to confirm cancelling the current one. */
  pendingRestart = $state.raw<PendingRestart | null>(null)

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
  start(output: RunKind, request: GenerateRequest) {
    if (this.running) {
      this.pendingRestart = { output, request }
      return
    }
    this.begin(output, request)
  }

  /** Cancel the current run and start the pending one. */
  confirmRestart() {
    const pending = this.pendingRestart
    if (!pending) return
    this.stopRun()
    this.begin(pending.output, pending.request)
  }

  /** Keep the current run; forget the pending one. */
  keepRunning() {
    this.pendingRestart = null
  }

  cancel() {
    this.stopRun()
    this.state = { status: 'idle' }
  }

  /** Answer the large-download question; null cancels the run. */
  answer(answer: Answer | null) {
    const s = this.state
    if (s.status !== 'running' || !s.question) return
    if (answer === null) return this.cancel()
    this.run?.answer(answer)
    this.state = { ...s, question: null }
  }

  /** Run the failed request again. */
  retry() {
    if (this.state.status === 'failed') this.begin(this.state.output, this.state.request)
  }

  downloadAgain() {
    const s = this.state
    if (s.status === 'done' && s.url) this.deps.download(s.url, s.result.fileName)
  }

  /** Close the panel after a result or a failure. */
  close() {
    if (this.running) return
    this.clearResult()
    this.state = { status: 'idle' }
  }

  private begin(output: RunKind, request: GenerateRequest) {
    this.clearResult()
    this.pendingRestart = null
    const id = ++this.runId
    const current = () => id === this.runId
    const update = (patch: Partial<Extract<GenerationState, { status: 'running' }>>) => {
      if (current() && this.state.status === 'running') this.state = { ...this.state, ...patch }
    }
    this.state = {
      status: 'running',
      output,
      request,
      progress: null,
      retry: null,
      question: null,
      downloads: {},
    }
    this.run = this.deps.startRun(output, request, {
      onProgress: (progress) => {
        if (!current() || this.state.status !== 'running') return
        const downloads = progress.bytes
          ? { ...this.state.downloads, [progress.stage]: progress.bytes }
          : this.state.downloads
        update({ progress, retry: null, downloads })
      },
      onRetry: (retry) => update({ retry }),
      onQuestion: (question) => update({ question }),
      onDone: (result) => {
        if (!current()) return
        this.run = null
        const blob = resultBlob(result)
        const url = blob && this.deps.createUrl(blob)
        const downloads =
          this.state.status === 'running'
            ? sumBytes(Object.values(this.state.downloads))
            : { downloaded: 0, cached: 0 }
        this.state = { status: 'done', output, request, result, url, downloads }
        if (url) this.deps.download(url, result.fileName)
      },
      onError: (message, kind) => {
        if (!current()) return
        this.run = null
        this.state = { status: 'failed', output, request, message, kind }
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
    if (this.state.status === 'done' && this.state.url) this.deps.revokeUrl(this.state.url)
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
