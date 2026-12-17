import { describe, expect, it, vi } from 'vitest'
import type { HeightmapResult } from '../heightmap/pipeline'
import { Generation, type RunHandlers } from './generation.svelte'
import type { GenerateRequest } from './request'

const request = (width: 64 | 128 = 64): GenerateRequest => ({
  version: 1,
  bounds: { west: 4, east: 5, north: 52.5, south: 52 },
  projection: 'EPSG:3857',
  map: { width, height: 64 },
  features: {},
  accurateCoastlines: false,
  openttd: 16,
})

const result: HeightmapResult = {
  png: new Uint8Array([1, 2, 3]),
  fileName: 'osm2ottd-64x64-52.250_4.500.png',
  width: 64,
  height: 64,
  highestPeak: 40,
  attribution: ['a', 'b'],
}

function setup() {
  const runs: {
    request: GenerateRequest
    handlers: RunHandlers
    confirm: ReturnType<typeof vi.fn>
    cancel: ReturnType<typeof vi.fn>
  }[] = []
  const download = vi.fn()
  const revokeUrl = vi.fn()
  let n = 0
  const generation = new Generation({
    startRun: (req, handlers) => {
      const run = { request: req, handlers, confirm: vi.fn(), cancel: vi.fn() }
      runs.push(run)
      return run
    },
    download,
    createUrl: () => `blob:${++n}`,
    revokeUrl,
  })
  return { generation, runs, download, revokeUrl }
}

describe('Generation', () => {
  it('runs a request and reports progress', () => {
    const { generation, runs } = setup()
    generation.start(request())
    expect(generation.state).toMatchObject({ status: 'running', progress: null })
    runs[0].handlers.onProgress({ stage: 'elevation', done: 3, total: 10 })
    expect(generation.state).toMatchObject({ progress: { stage: 'elevation', done: 3 } })
  })

  it('shows a retry until the next progress', () => {
    const { generation, runs } = setup()
    generation.start(request())
    const retry = {
      source: 'Coastline data',
      attempt: 1,
      attempts: 3,
      delayMs: 2000,
      message: 'busy',
      kind: 'busy' as const,
    }
    runs[0].handlers.onRetry(retry)
    expect(generation.state).toMatchObject({ retry })
    runs[0].handlers.onProgress({ stage: 'coastline', done: 1, total: 2 })
    expect(generation.state).toMatchObject({ retry: null })
  })

  it('downloads the result when done, and again on request', () => {
    const { generation, runs, download } = setup()
    generation.start(request())
    runs[0].handlers.onDone(result)
    expect(generation.state).toMatchObject({ status: 'done', result, url: 'blob:1' })
    expect(download).toHaveBeenCalledWith('blob:1', result.fileName)
    generation.downloadAgain()
    expect(download).toHaveBeenCalledTimes(2)
  })

  it('releases the preview URL when closed or replaced', () => {
    const { generation, runs, revokeUrl } = setup()
    generation.start(request())
    runs[0].handlers.onDone(result)
    generation.start(request())
    expect(revokeUrl).toHaveBeenCalledWith('blob:1')
    runs[1].handlers.onDone(result)
    generation.close()
    expect(revokeUrl).toHaveBeenCalledWith('blob:2')
    expect(generation.state).toEqual({ status: 'idle' })
  })

  it('shows a failure and runs the same request again on retry', () => {
    const { generation, runs, download } = setup()
    const req = request(128)
    generation.start(req)
    runs[0].handlers.onError('The server is busy.', 'busy')
    expect(generation.state).toMatchObject({
      status: 'failed',
      message: 'The server is busy.',
      kind: 'busy',
    })
    expect(download).not.toHaveBeenCalled()
    generation.retry()
    expect(runs[1].request).toBe(req)
    expect(generation.running).toBe(true)
  })

  it('cancels a run and ignores anything it reports afterwards', () => {
    const { generation, runs } = setup()
    generation.start(request())
    generation.cancel()
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(generation.state).toEqual({ status: 'idle' })
    runs[0].handlers.onDone(result)
    runs[0].handlers.onProgress({ stage: 'encode', done: 1, total: 1 })
    expect(generation.state).toEqual({ status: 'idle' })
  })

  it('asks before starting over while a run is going, and keeps it if told to', () => {
    const { generation, runs } = setup()
    generation.start(request())
    generation.start(request(128))
    expect(runs).toHaveLength(1)
    expect(generation.pendingRestart?.map.width).toBe(128)
    generation.keepRunning()
    expect(generation.pendingRestart).toBeNull()
    expect(runs[0].cancel).not.toHaveBeenCalled()
  })

  it('starts over with the new request when confirmed', () => {
    const { generation, runs } = setup()
    generation.start(request())
    generation.start(request(128))
    generation.confirmRestart()
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(runs[1].request.map.width).toBe(128)
    expect(generation.pendingRestart).toBeNull()
    // The old run's late report is ignored.
    runs[0].handlers.onError('late', 'network')
    expect(generation.running).toBe(true)
  })

  it('asks about a large download and passes the answer on', () => {
    const { generation, runs } = setup()
    generation.start(request())
    const estimate = { ways: 200000, megabytes: 346, seconds: 248 }
    runs[0].handlers.onConfirm(estimate)
    expect(generation.state).toMatchObject({ estimate })
    generation.answerLarge(true)
    expect(runs[0].confirm).toHaveBeenCalledWith(true)
    expect(generation.state).toMatchObject({ status: 'running', estimate: null })
  })

  it('cancels when the player declines a large download', () => {
    const { generation, runs } = setup()
    generation.start(request())
    runs[0].handlers.onConfirm({ ways: 1, megabytes: 500, seconds: 600 })
    generation.answerLarge(false)
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(generation.state).toEqual({ status: 'idle' })
  })
})
