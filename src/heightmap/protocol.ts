/**
 * Messages between the page and the heightmap worker. One worker runs one heightmap; cancelling
 * terminates it, which also aborts its downloads.
 */
import type { GenerateRequest } from '../generate/request'
import type { FetchErrorKind, RetryInfo } from './fetch'
import type { HeightmapResult, Progress } from './pipeline'
import type { CoastlineEstimate } from './sources/overpass'

export type ToWorker =
  | { type: 'start'; request: GenerateRequest; appVersion: string }
  /** The player's answer to a `confirm` message. */
  | { type: 'confirm'; ok: boolean }

export type FromWorker =
  | { type: 'progress'; progress: Progress }
  /** A download is being retried after a failure. */
  | { type: 'retry'; retry: Omit<RetryInfo, 'error'> & { message: string; kind: FetchErrorKind } }
  /** The coastline download will be large: ask the player, then answer with `confirm`. */
  | { type: 'confirm'; estimate: CoastlineEstimate }
  /** The PNG's buffer is transferred, not copied. */
  | { type: 'done'; result: HeightmapResult }
  | { type: 'error'; message: string; kind: FetchErrorKind | 'internal' }
