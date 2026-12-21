/**
 * Messages between the page and the scenario worker. One worker runs one scenario; cancelling
 * terminates it, which also aborts its downloads.
 */
import type { GenerateRequest } from '../generate/request'
import type { FetchErrorKind, RetryInfo } from '../heightmap/fetch'
import type { CoastlineEstimate } from '../heightmap/sources/overpass'
import type { TownSizing } from '../towns/pipeline'
import type { ScenarioProgress, ScenarioResult } from './pipeline'
import type { ScenarioEstimate } from './size'

export type ToWorker =
  | { type: 'start'; request: GenerateRequest }
  /** The player's answer to a `confirm` message (the coastline download). */
  | { type: 'confirm'; ok: boolean }
  /** The player's answer to an `ask` message: how to size the towns, going on. */
  | { type: 'size'; sizing: TownSizing }

export type FromWorker =
  | { type: 'progress'; progress: ScenarioProgress }
  /** A download is being retried after a failure. */
  | { type: 'retry'; retry: Omit<RetryInfo, 'error'> & { message: string; kind: FetchErrorKind } }
  /** The coastline download will be large: ask the player, then answer with `confirm`. */
  | { type: 'confirm'; estimate: CoastlineEstimate }
  /** The downloads will be large: ask the player, then answer with `size`. */
  | { type: 'ask'; estimate: ScenarioEstimate }
  /** The file's buffers are transferred, not copied. */
  | { type: 'done'; result: ScenarioResult }
  | { type: 'error'; message: string; kind: FetchErrorKind | 'internal' }
