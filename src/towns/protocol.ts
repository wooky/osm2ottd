/**
 * Messages between the page and the town worker. One worker runs one town file; cancelling
 * terminates it, which also aborts its downloads.
 */
import type { GenerateRequest } from '../generate/request'
import type { FetchErrorKind, RetryInfo } from '../heightmap/fetch'
import type { TownProgress, TownSizing, TownsResult } from './pipeline'
import type { TownEstimate } from './sources/overpass'

export type ToWorker =
  | { type: 'start'; request: GenerateRequest }
  /** The player's answer to a `choose` message. */
  | { type: 'choose'; sizing: TownSizing }

export type FromWorker =
  | { type: 'progress'; progress: TownProgress }
  /** A download is being retried after a failure. */
  | { type: 'retry'; retry: Omit<RetryInfo, 'error'> & { message: string; kind: FetchErrorKind } }
  /** The building download will be large: ask the player, then answer with `choose`. */
  | { type: 'choose'; estimate: TownEstimate }
  | { type: 'done'; result: TownsResult }
  | { type: 'error'; message: string; kind: FetchErrorKind | 'internal' }
