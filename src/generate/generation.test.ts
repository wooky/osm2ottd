import { describe, expect, it, vi } from 'vitest'
import type { HeightmapResult } from '../heightmap/pipeline'
import type { ScenarioResult } from '../scenario/pipeline'
import type { TownsResult } from '../towns/pipeline'
import { Generation, type RunHandlers, type RunKind } from './generation.svelte'
import type { GenerateRequest } from './request'

const request = (width: 64 | 128 = 64): GenerateRequest => ({
  version: 1,
  bounds: { west: 4, east: 5, north: 52.5, south: 52 },
  projection: 'EPSG:3857',
  map: { width, height: 64 },
  features: {},
  accurateCoastlines: false,
  startYear: 1950,
  orientation: 0,
  climate: 'temperate',
  snowCoverage: 40,
})

const result: HeightmapResult = {
  kind: 'heightmap',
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
    output: RunKind
    handlers: RunHandlers
    answer: ReturnType<typeof vi.fn>
    cancel: ReturnType<typeof vi.fn>
  }[] = []
  const download = vi.fn()
  const revokeUrl = vi.fn()
  const blobs: Blob[] = []
  let n = 0
  const generation = new Generation({
    startRun: (output, req, handlers) => {
      const run = { output, request: req, handlers, answer: vi.fn(), cancel: vi.fn() }
      runs.push(run)
      return run
    },
    download,
    createUrl: (blob) => {
      blobs.push(blob)
      return `blob:${++n}`
    },
    revokeUrl,
  })
  return { generation, runs, download, revokeUrl, blobs }
}

describe('Generation', () => {
  it('runs a request and reports progress', () => {
    const { generation, runs } = setup()
    generation.start('heightmap', request())
    expect(generation.state).toMatchObject({ status: 'running', progress: null })
    runs[0].handlers.onProgress({ stage: 'elevation', done: 3, total: 10 })
    expect(generation.state).toMatchObject({ progress: { stage: 'elevation', done: 3 } })
  })

  it('shows a retry until the next progress', () => {
    const { generation, runs } = setup()
    generation.start('heightmap', request())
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
    generation.start('heightmap', request())
    runs[0].handlers.onDone(result)
    expect(generation.state).toMatchObject({ status: 'done', result, url: 'blob:1' })
    expect(download).toHaveBeenCalledWith('blob:1', result.fileName)
    generation.downloadAgain()
    expect(download).toHaveBeenCalledTimes(2)
  })

  it('releases the preview URL when closed or replaced', () => {
    const { generation, runs, revokeUrl } = setup()
    generation.start('heightmap', request())
    runs[0].handlers.onDone(result)
    generation.start('heightmap', request())
    expect(revokeUrl).toHaveBeenCalledWith('blob:1')
    runs[1].handlers.onDone(result)
    generation.close()
    expect(revokeUrl).toHaveBeenCalledWith('blob:2')
    expect(generation.state).toEqual({ status: 'idle' })
  })

  it('shows a failure and runs the same request again on retry', () => {
    const { generation, runs, download } = setup()
    const req = request(128)
    generation.start('heightmap', req)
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
    generation.start('heightmap', request())
    generation.cancel()
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(generation.state).toEqual({ status: 'idle' })
    runs[0].handlers.onDone(result)
    runs[0].handlers.onProgress({ stage: 'encode', done: 1, total: 1 })
    expect(generation.state).toEqual({ status: 'idle' })
  })

  it('asks before starting over while a run is going, and keeps it if told to', () => {
    const { generation, runs } = setup()
    generation.start('heightmap', request())
    generation.start('heightmap', request(128))
    expect(runs).toHaveLength(1)
    expect(generation.pendingRestart?.request.map.width).toBe(128)
    generation.keepRunning()
    expect(generation.pendingRestart).toBeNull()
    expect(runs[0].cancel).not.toHaveBeenCalled()
  })

  it('starts over with the new request when confirmed', () => {
    const { generation, runs } = setup()
    generation.start('heightmap', request())
    generation.start('heightmap', request(128))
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
    generation.start('heightmap', request())
    const estimate = {
      ways: 200000,
      megabytes: 346,
      seconds: 248,
      cachedMegabytes: 0,
      cells: [],
      counts: new Map(),
    }
    runs[0].handlers.onQuestion({ kind: 'coastline', estimate })
    expect(generation.state).toMatchObject({ question: { kind: 'coastline', estimate } })
    generation.answer('continue')
    expect(runs[0].answer).toHaveBeenCalledWith('continue')
    expect(generation.state).toMatchObject({ status: 'running', question: null })
  })

  it('cancels when the player declines a large download', () => {
    const { generation, runs } = setup()
    generation.start('heightmap', request())
    runs[0].handlers.onQuestion({
      kind: 'coastline',
      estimate: {
        ways: 1,
        megabytes: 500,
        seconds: 600,
        cachedMegabytes: 0,
        cells: [],
        counts: new Map(),
      },
    })
    generation.answer(null)
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(generation.state).toEqual({ status: 'idle' })
  })

  it('runs towns, downloads the file as JSON, and passes the chosen way on', async () => {
    const { generation, runs, download, blobs } = setup()
    generation.start('towns', request())
    expect(runs[0].output).toBe('towns')
    runs[0].handlers.onQuestion({ kind: 'towns', estimate: townEstimate })
    generation.answer('land-use')
    expect(runs[0].answer).toHaveBeenCalledWith('land-use')
    runs[0].handlers.onDone(towns)
    expect(generation.state).toMatchObject({ status: 'done', output: 'towns', url: 'blob:1' })
    expect(download).toHaveBeenCalledWith('blob:1', towns.fileName)
    expect(blobs[0].type).toBe('application/json')
    expect(await blobs[0].text()).toBe(towns.json)
  })

  it('downloads nothing when no towns were found', () => {
    const { generation, runs, download } = setup()
    generation.start('towns', request())
    runs[0].handlers.onDone({ ...towns, towns: [], json: '' })
    expect(generation.state).toMatchObject({ status: 'done', url: null })
    expect(download).not.toHaveBeenCalled()
    generation.downloadAgain()
    expect(download).not.toHaveBeenCalled()
    generation.close()
    expect(generation.state).toEqual({ status: 'idle' })
  })

  it('retries a failed town run as a town run', () => {
    const { generation, runs } = setup()
    generation.start('towns', request())
    runs[0].handlers.onError('busy', 'busy')
    generation.retry()
    expect(runs[1].output).toBe('towns')
  })

  it('runs a scenario and downloads its file, even without towns', async () => {
    const { generation, runs, download, blobs } = setup()
    generation.start('scenario', request())
    expect(runs[0].output).toBe('scenario')
    runs[0].handlers.onQuestion({
      kind: 'scenario',
      estimate: {
        towns: null,
        roadsMegabytes: 120,
        waterMegabytes: 0,
        forestsMegabytes: 0,
        zonesMegabytes: 0,
        greenMegabytes: 0,
        industriesMegabytes: 0,
        totalMegabytes: 120,
        cachedMegabytes: 0,
        cachedByDownload: { roads: 0, water: 0, forests: 0, zones: 0, green: 0, industries: 0 },
      },
    })
    generation.answer('continue')
    expect(runs[0].answer).toHaveBeenCalledWith('continue')
    runs[0].handlers.onDone(scenario)
    expect(generation.state).toMatchObject({ status: 'done', output: 'scenario', url: 'blob:1' })
    expect(download).toHaveBeenCalledWith('blob:1', scenario.fileName)
    expect(new Uint8Array(await blobs[0].arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3, 4, 5))
  })

  it('asks before replacing a heightmap run with a town run', () => {
    const { generation, runs } = setup()
    generation.start('heightmap', request())
    generation.start('towns', request())
    expect(generation.pendingRestart?.output).toBe('towns')
    generation.confirmRestart()
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(runs[1].output).toBe('towns')
  })
})

const townEstimate = {
  buildingCells: [],
  landUseCells: [],
  buildingCounts: new Map(),
  landUseCounts: new Map(),
  buildingCachedMegabytes: 0,
  landUseCachedMegabytes: 0,
  buildings: 16e6,
  landUseAreas: 150_000,
  buildingMegabytes: 480,
  landUseMegabytes: 240,
}

const towns: TownsResult = {
  kind: 'towns',
  json: '[\n  {"name": "Utrecht"}\n]\n',
  fileName: 'osm2ottd-64x64-52.250_4.500-towns.json',
  towns: [{ name: 'Utrecht', population: 100, city: true, col: 30, row: 30, osm: 'node/1' }],
  dropped: 0,
  sizing: 'land-use',
  attribution: ['Town data'],
}

const scenario: ScenarioResult = {
  kind: 'scenario',
  parts: [Uint8Array.of(1, 2), Uint8Array.of(3, 4, 5)],
  fileName: 'osm2ottd-64x64-52.250_4.500.scn',
  width: 64,
  height: 64,
  towns: [],
  sizing: null,
  stats: {
    lakes: 0,
    rivers: 0,
    roadTiles: 0,
    bridges: 0,
    tunnels: 0,
    detours: 0,
    unconnected: 0,
    houses: 0,
    treeTiles: 0,
    snowLine: null,
    snowTiles: 0,
    desertTiles: 0,
    rainforestTiles: 0,
    dryFillTiles: 0,
    industries: {},
    sitesDropped: { climate: 0, notAllowed: 0, tooClose: 0, noRoom: 0, noTown: 0 },
    fieldTiles: 0,
  },
  attribution: ['Elevation'],
}
