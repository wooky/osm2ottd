import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import type { ScenarioResult } from '../scenario/pipeline'
import type { ScenarioEstimate } from '../scenario/size'
import type { TownsResult } from '../towns/pipeline'
import GeneratePanel, {
  aboutCount,
  cachedLabel,
  downloadedLabel,
  megabytes,
  scenarioTotalLabel,
  largeDownloadLabel,
  scenarioDownloads,
  largeTownsLabel,
  retryLabel,
  stageLabel,
} from './GeneratePanel.svelte'
import { needsFont } from './TownsResult.svelte'
import { Generation, type RunHandlers } from './generation.svelte'
import type { GenerateRequest } from './request'

const request: GenerateRequest = {
  version: 1,
  bounds: { west: 4, east: 5, north: 52.5, south: 52 },
  projection: 'EPSG:3857',
  map: { width: 512, height: 256 },
  features: {},
  accurateCoastlines: false,
  startYear: 1950,
  orientation: 0,
  climate: 'temperate',
  snowCoverage: 40,
}

function setup() {
  let handlers!: RunHandlers
  const run = { answer: vi.fn(), cancel: vi.fn() }
  const generation = new Generation({
    startRun: (_o, _r, h) => {
      handlers = h
      return run
    },
    download: vi.fn(),
    createUrl: () => 'blob:preview',
    revokeUrl: vi.fn(),
  })
  render(GeneratePanel, { generation })
  return { generation, run, handlers: () => handlers }
}

describe('labels', () => {
  it('describes each stage', () => {
    expect(stageLabel(null)).toBe('Starting…')
    expect(stageLabel({ stage: 'elevation', done: 37, total: 120 })).toBe(
      'Downloading elevation: 37 of 120 tiles',
    )
    expect(stageLabel({ stage: 'coastline', done: 0, total: 1 })).toBe(
      'Downloading coastlines: 0 of 1 request',
    )
  })

  it('describes a download’s bytes, and one the cache holds whole', () => {
    expect(megabytes(4_260_000)).toBe('4.3 MB')
    expect(megabytes(85_400_000)).toBe('85 MB')
    expect(
      stageLabel({
        stage: 'buildings',
        done: 3,
        total: 7,
        bytes: { downloaded: 40e6, cached: 120e6, estimate: 85e6 },
      }),
    ).toBe('Downloading buildings: 3 of 7 requests, 40 of 85 MB')
    // Streets have no estimate.
    expect(
      stageLabel({ stage: 'streets', done: 1, total: 2, bytes: { downloaded: 2.5e6, cached: 0 } }),
    ).toBe('Downloading town streets: 1 of 2 requests, 2.5 MB')
    expect(
      stageLabel({ stage: 'roads', done: 0, total: 0, bytes: { downloaded: 0, cached: 3e6 } }),
    ).toBe('Roads: from the cache')
    // Nothing to download and nothing cached: an empty download, not one from the cache.
    expect(
      stageLabel({ stage: 'zones', done: 0, total: 0, bytes: { downloaded: 0, cached: 0 } }),
    ).toBe('Downloading desert and rainforest: 0 of 0 requests, 0 MB')
    expect(
      stageLabel({
        stage: 'elevation',
        done: 12,
        total: 40,
        bytes: { downloaded: 1.1e6, cached: 2e6, estimate: 2.7e6 },
      }),
    ).toBe('Downloading elevation: 12 of 40 tiles, 1.1 of 2.7 MB')
    expect(
      stageLabel({
        stage: 'elevation',
        done: 12,
        total: 40,
        bytes: { downloaded: 0, cached: 2e6, estimate: 0 },
      }),
    ).toBe('Elevation from the cache: 12 of 40 tiles')
  })

  it('describes what came from the cache, and what was downloaded', () => {
    expect(cachedLabel({})).toBeNull()
    expect(
      cachedLabel({
        elevation: { downloaded: 1, cached: 10e6 },
        buildings: { downloaded: 1, cached: 300e6 },
      }),
    ).toBe('310 MB from the cache')
    expect(downloadedLabel({ downloaded: 0, cached: 0 })).toBeNull()
    expect(downloadedLabel({ downloaded: 140e6, cached: 310e6 })).toBe(
      'Downloaded 140 MB, 310 MB from the cache.',
    )
    expect(downloadedLabel({ downloaded: 3.2e6, cached: 0 })).toBe('Downloaded 3.2 MB.')
    expect(downloadedLabel({ downloaded: 0, cached: 5e6 })).toBe(
      'Downloaded nothing, 5 MB from the cache.',
    )
  })

  it('describes a retry', () => {
    const base = { source: 'Coastline data', attempt: 1, attempts: 3, delayMs: 2000 }
    expect(retryLabel({ ...base, kind: 'busy', message: '' })).toBe(
      'Coastline data: the server is busy. Trying again in 2 s (attempt 2 of 3).',
    )
    expect(
      retryLabel({ ...base, kind: 'network', message: 'Coastline data: could not connect (x).' }),
    ).toBe('Coastline data: could not connect (x). Trying again in 2 s (attempt 2 of 3).')
    expect(retryLabel({ ...base, delayMs: 0, kind: 'busy', message: '' })).toBe(
      'Coastline data: the server is busy. Trying another server (attempt 2 of 3).',
    )
  })

  it('describes a large download', () => {
    expect(
      largeDownloadLabel({
        ways: 1,
        megabytes: 299.6,
        seconds: 290,
        cachedMegabytes: 0,
        cells: [],
        counts: new Map(),
      }),
    ).toBe(
      'This area has a lot of coastline. Generating needs about 300 MB from OpenStreetMap and may take 5 minutes.',
    )
    expect(
      largeDownloadLabel({
        ways: 1,
        megabytes: 120,
        seconds: 20,
        cachedMegabytes: 0,
        cells: [],
        counts: new Map(),
      }),
    ).toMatch(/1 minute\.$/)
    expect(
      largeDownloadLabel({
        ways: 1,
        megabytes: 120,
        seconds: 20,
        cachedMegabytes: 40.4,
        cells: [],
        counts: new Map(),
      }),
    ).toMatch(/about 120 MB from OpenStreetMap \(40 MB cached\) and/)
  })
})

describe('GeneratePanel', () => {
  it('shows nothing when idle', () => {
    setup()
    expect(screen.queryByRole('region', { name: 'Heightmap generation' })).toBeNull()
  })

  it('shows progress and cancels', async () => {
    const { generation, run, handlers } = setup()
    generation.start('heightmap', request)
    handlers().onProgress({ stage: 'elevation', done: 3, total: 10 })
    expect(await screen.findByText('Downloading elevation: 3 of 10 tiles')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '3')
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(run.cancel).toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Heightmap generation' })).toBeNull()
  })

  it('shows the bytes from the cache while running, and the run’s bytes with the result', async () => {
    const { generation, handlers } = setup()
    generation.start('heightmap', request)
    handlers().onProgress({
      stage: 'coastline',
      done: 1,
      total: 1,
      bytes: { downloaded: 2e6, cached: 0, estimate: 2e6 },
    })
    expect(
      await screen.findByText('Downloading coastlines: 1 of 1 request, 2 of 2 MB'),
    ).toBeTruthy()
    expect(screen.queryByText(/from the cache/)).toBeNull()
    handlers().onProgress({
      stage: 'elevation',
      done: 5,
      total: 10,
      bytes: { downloaded: 1e6, cached: 30e6, estimate: 1e6 },
    })
    expect(await screen.findByText('30 MB from the cache')).toBeInTheDocument()
    // A later event of the same stage replaces its bytes; other stages' stay.
    handlers().onProgress({
      stage: 'elevation',
      done: 10,
      total: 10,
      bytes: { downloaded: 1e6, cached: 60e6, estimate: 1e6 },
    })
    handlers().onProgress({ stage: 'classify', done: 0, total: 1 })
    expect(await screen.findByText('60 MB from the cache')).toBeInTheDocument()
    handlers().onDone({
      kind: 'heightmap',
      png: new Uint8Array([1]),
      fileName: 'a.png',
      width: 512,
      height: 256,
      highestPeak: 57,
      attribution: [],
    })
    expect(await screen.findByText('Downloaded 3 MB, 60 MB from the cache.')).toBeInTheDocument()
    expect(generation.state).toMatchObject({ downloads: { downloaded: 3e6, cached: 60e6 } })
  })

  it('asks about a large download', async () => {
    const { generation, run, handlers } = setup()
    generation.start('heightmap', request)
    handlers().onQuestion({
      kind: 'coastline',
      estimate: {
        ways: 1,
        megabytes: 300,
        seconds: 300,
        cachedMegabytes: 0,
        cells: [],
        counts: new Map(),
      },
    })
    expect(await screen.findByText(/a lot of coastline/)).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(run.answer).toHaveBeenCalledWith('continue')
  })

  it('offers to start over while a run is going', async () => {
    const { generation } = setup()
    generation.start('heightmap', request)
    generation.start('heightmap', { ...request, map: { width: 64, height: 64 } })
    expect(await screen.findByText(/still being generated/)).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'Keep going' }))
    expect(screen.queryByText(/still being generated/)).toBeNull()
  })

  it('shows the result with a preview and import instructions', async () => {
    const { generation, handlers } = setup()
    generation.start('heightmap', request)
    handlers().onDone({
      kind: 'heightmap',
      png: new Uint8Array([1]),
      fileName: 'osm2ottd-512x256-52.250_4.500.png',
      width: 512,
      height: 256,
      highestPeak: 57,
      attribution: ['Elevation: test', 'Coastline: test'],
    })
    expect(await screen.findByRole('img', { name: 'Preview of the heightmap' })).toHaveAttribute(
      'src',
      'blob:preview',
    )
    expect(screen.getByText('osm2ottd-512x256-52.250_4.500.png')).toBeInTheDocument()
    expect(screen.getByText(/512 × 256/)).toBeInTheDocument()
    expect(screen.getByText('Counter clockwise', { exact: false })).toBeInTheDocument()
    expect(screen.getByText(/In OpenTTD, choose/)).toBeInTheDocument()
    expect(screen.getByText(/north row and east\s+column/)).toBeInTheDocument()
    expect(screen.getByText(/57\. This sets how tall/)).toBeInTheDocument()
    expect(screen.getByText('Coastline: test')).toBeInTheDocument()
  })

  it('shows a failure and tries again', async () => {
    const { generation, handlers } = setup()
    generation.start('heightmap', request)
    handlers().onError(
      'The OpenStreetMap coastline server is busy right now. Try again in a moment.',
      'busy',
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/Try again in a moment/)
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(generation.running).toBe(true)
  })
})

const townRequest: GenerateRequest = {
  ...request,
  features: { towns: { includeVillages: false, englishNames: false } },
}

const townResult = (patch: Partial<TownsResult> = {}): TownsResult => ({
  kind: 'towns',
  json: '[]',
  fileName: 'osm2ottd-512x256-52.250_4.500-towns.json',
  towns: Array.from({ length: 12 }, (_, i) => ({
    name: `Town ${i + 1}`,
    population: 12000 - i * 1000,
    city: i === 0,
    col: 20 + i * 20,
    row: 30,
    osm: `node/${i + 1}`,
  })),
  dropped: 3,
  sizing: 'buildings',
  attribution: ['Town data © OpenStreetMap contributors'],
  ...patch,
})

describe('town labels', () => {
  it('describes the town stages', () => {
    expect(stageLabel({ stage: 'places', done: 0, total: 1 })).toBe('Finding towns…')
    expect(stageLabel({ stage: 'count', done: 3, total: 40 })).toBe('Counting buildings…')
    expect(stageLabel({ stage: 'buildings', done: 3, total: 12 })).toBe(
      'Downloading buildings: 3 of 12 requests',
    )
    expect(stageLabel({ stage: 'land-use', done: 1, total: 1 })).toBe(
      'Downloading land use: 1 of 1 request',
    )
    expect(stageLabel({ stage: 'towns', done: 0, total: 1 })).toBe('Measuring towns…')
    expect(stageLabel({ stage: 'write', done: 0, total: 1 })).toBe('Writing the file…')
  })

  it('rounds counts', () => {
    expect(aboutCount(15_912_345)).toBe('16 million')
    expect(aboutCount(3_349_000)).toBe('3.3 million')
    expect(aboutCount(471_234)).toBe('471,000')
    expect(aboutCount(1234)).toBe('1,234')
  })

  it('describes a large building download', () => {
    expect(
      largeTownsLabel({
        buildingCells: [],
        landUseCells: [],
        buildingCounts: new Map(),
        landUseCounts: new Map(),
        buildingCachedMegabytes: 0,
        landUseCachedMegabytes: 0,
        buildings: 15_912_345,
        landUseAreas: 150_000,
        buildingMegabytes: 477.4,
        landUseMegabytes: 240,
      }),
    ).toBe(
      'This area has about 16 million buildings. Downloading them needs about 477 MB from OpenStreetMap and may take a long time.',
    )
    const partly = {
      buildingCells: [],
      landUseCells: [],
      buildingCounts: new Map(),
      landUseCounts: new Map(),
      buildingCachedMegabytes: 210,
      landUseCachedMegabytes: 0,
      buildings: 4_000_000,
      landUseAreas: 0,
      buildingMegabytes: 120,
      landUseMegabytes: 0,
    }
    expect(largeTownsLabel(partly)).toMatch(/about 120 MB from OpenStreetMap \(210 MB cached\)/)
  })

  it('knows which names need a font', () => {
    for (const name of ['Utrecht', 'Αθήνα', 'Москва', "Val-d'Or 2", 'Łódź', 'São Paulo'])
      expect(needsFont(name)).toBe(false)
    for (const name of ['北京', 'القاهرة', 'Tel Aviv תל אביב', 'ปากเกร็ด'])
      expect(needsFont(name)).toBe(true)
  })
})

describe('GeneratePanel for towns', () => {
  it('shows town progress with the busy note', async () => {
    const { generation, handlers } = setup()
    generation.start('towns', townRequest)
    handlers().onProgress({ stage: 'buildings', done: 3, total: 12 })
    expect(await screen.findByRole('region', { name: 'Town file generation' })).toBeInTheDocument()
    expect(screen.getByText('Generating town file')).toBeInTheDocument()
    expect(screen.getByText('Downloading buildings: 3 of 12 requests')).toBeInTheDocument()
    expect(screen.getByText(/can take a few minutes/)).toBeInTheDocument()
  })

  it('offers four ways for a large area', async () => {
    const { generation, run, handlers } = setup()
    generation.start('towns', townRequest)
    handlers().onQuestion({
      kind: 'towns',
      estimate: {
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
      },
    })
    expect(await screen.findByText(/about 16 million buildings/)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Download buildings \(about 480 MB\)/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Places only/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: /Use land use \(about 240 MB\)/ }))
    expect(run.answer).toHaveBeenCalledWith('land-use')
    expect(screen.queryByText(/about 16 million buildings/)).toBeNull()
  })

  it('shows the ten largest towns, the drops and the import steps', async () => {
    const { generation, handlers } = setup()
    generation.start('towns', townRequest)
    handlers().onDone(townResult())
    expect(await screen.findByText('Town file ready')).toBeInTheDocument()
    expect(screen.getByText(/12\s+towns/)).toBeInTheDocument()
    expect(screen.getByText(/The 10 largest/)).toBeInTheDocument()
    expect(screen.getByText('Town 10', { exact: false })).toBeInTheDocument()
    expect(screen.queryByText('Town 11', { exact: false })).toBeNull()
    expect(screen.getByText('12,000')).toBeInTheDocument()
    expect(screen.getByText(/3\s+places were left out/)).toBeInTheDocument()
    expect(screen.getByText('osm2ottd-512x256-52.250_4.500-towns.json')).toBeInTheDocument()
    expect(screen.getByText(/512 × 256/)).toBeInTheDocument()
    expect(screen.getByText('Counter clockwise', { exact: false })).toBeInTheDocument()
    expect(screen.getByText(/^osm2ottd-512x256-[\d.]+_4\.500\.png$/)).toBeInTheDocument()
    expect(screen.getByText(/Load Town Data/)).toBeInTheDocument()
    expect(screen.queryByText(/need a font/)).toBeNull()
    expect(screen.getByText('Town data © OpenStreetMap contributors')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'Download again' }))
  })

  it('explains places only and names that need a font', async () => {
    const { generation, handlers } = setup()
    generation.start('towns', townRequest)
    const r = townResult({ sizing: 'places', dropped: 0 })
    r.towns[0] = { ...r.towns[0], name: '北京', population: 0 }
    handlers().onDone(r)
    expect(await screen.findByText(/have no sizes/)).toBeInTheDocument()
    expect(screen.queryByText('12,000')).toBeNull()
    expect(screen.queryByText(/left out/)).toBeNull()
    expect(screen.getByText(/need a font/)).toBeInTheDocument()
  })

  it('says when nothing was found, and suggests villages', async () => {
    const { generation, handlers } = setup()
    generation.start('towns', townRequest)
    handlers().onDone(townResult({ towns: [], json: '' }))
    expect(await screen.findByText('No towns found')).toBeInTheDocument()
    expect(screen.getByText(/Include villages/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download again' })).toBeNull()
  })

  it('names the town file when a run fails', async () => {
    const { generation, handlers } = setup()
    generation.start('towns', townRequest)
    handlers().onError('busy', 'busy')
    expect(await screen.findByText("Couldn't generate the town file")).toBeInTheDocument()
  })
})

const scenarioRequest: GenerateRequest = {
  ...request,
  map: { width: 1024, height: 1024 },
  features: { towns: {}, roads: {}, water: {}, forests: {} },
  startYear: 1930,
}

function scenarioResult(patch: Partial<ScenarioResult> = {}): ScenarioResult {
  return {
    kind: 'scenario',
    parts: [Uint8Array.of(1)],
    fileName: 'osm2ottd-1024x1024-52.250_4.500.scn',
    width: 1024,
    height: 1024,
    towns: Array.from({ length: 12 }, (_, i) => ({
      name: `Town ${i + 1}`,
      city: i === 0,
      population: 30_000 - i * 1000,
      houses: 900 - i * 10,
    })),
    sizing: 'buildings',
    stats: {
      lakes: 7,
      rivers: 3,
      roadTiles: 16_944,
      bridges: 45,
      tunnels: 1,
      detours: 287,
      unconnected: 5,
      houses: 84_613,
      treeTiles: 151_951,
      snowLine: null,
      snowTiles: 0,
      desertTiles: 0,
      rainforestTiles: 0,
      dryFillTiles: 0,
      industries: {},
      sitesDropped: { climate: 0, notAllowed: 0, tooClose: 0, noRoom: 0, noTown: 0 },
      fieldTiles: 0,
    },
    attribution: ['Elevation: test', 'Map data © OpenStreetMap contributors'],
    ...patch,
  }
}

const scenarioEstimate = (patch: Partial<ScenarioEstimate> = {}): ScenarioEstimate => ({
  towns: null,
  roadsMegabytes: 12,
  waterMegabytes: 40,
  forestsMegabytes: 90,
  zonesMegabytes: 0,
  greenMegabytes: 0,
  industriesMegabytes: 0,
  totalMegabytes: 142,
  cachedMegabytes: 0,
  cachedByDownload: { roads: 0, water: 0, forests: 0, zones: 0, green: 0, industries: 0 },
  ...patch,
})

describe('GeneratePanel for scenarios', () => {
  it('shows the sub-arctic snow line', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', { ...scenarioRequest, climate: 'arctic', snowCoverage: 60 })
    handlers().onDone(
      scenarioResult({
        stats: { ...scenarioResult().stats, snowLine: 7, snowTiles: 120_000 },
      }),
    )
    expect(
      await screen.findByText(/1024 × 1024 tiles, sub-arctic, starting in 1930/),
    ).toBeInTheDocument()
    expect(screen.getByText(/Snow line: height 7, from 60% snow coverage/)).toBeInTheDocument()
    expect(screen.queryByText(/of desert/)).toBeNull()
  })

  it('shows the industries, the most common first, and the sites left out', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', {
      ...scenarioRequest,
      features: { ...scenarioRequest.features, industries: {} },
    })
    handlers().onDone(
      scenarioResult({
        stats: {
          ...scenarioResult().stats,
          industries: {
            farm: 12,
            coal_mine: 4,
            power_station: 2,
            factory: 1,
            oil_refinery: 1,
          },
          fieldTiles: 3400,
          sitesDropped: { climate: 11, notAllowed: 4, tooClose: 0, noRoom: 2, noTown: 0 },
        },
      }),
    )
    expect(
      await screen.findByText(
        '20 industries: 12 farms, 4 coal mines, 2 power stations, 1 factory, …',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('3,400 tiles of farm fields')).toBeInTheDocument()
    expect(
      screen.getByText(
        "17 sites left out: 11 with no industry in this climate, 4 where the climate doesn't allow them, 2 with no room",
      ),
    ).toBeInTheDocument()
  })

  it('says industries need a town when there is none, and nothing without Industries', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', {
      ...scenarioRequest,
      features: { ...scenarioRequest.features, industries: {} },
    })
    handlers().onDone(scenarioResult({ towns: [] }))
    expect(
      await screen.findByText('No industries: OpenTTD needs a town first.'),
    ).toBeInTheDocument()

    generation.close()
    generation.start('scenario', scenarioRequest)
    handlers().onDone(scenarioResult())
    expect(await screen.findByText(/Scenario ready/)).toBeInTheDocument()
    expect(screen.queryByText(/^\d+ industr|No industries|sites? left out/)).toBeNull()
  })

  it('shows the sub-tropical desert and rainforest', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', { ...scenarioRequest, climate: 'tropic' })
    handlers().onDone(
      scenarioResult({
        stats: { ...scenarioResult().stats, desertTiles: 5000, rainforestTiles: 1 },
      }),
    )
    expect(await screen.findByText(/sub-tropical, starting in 1930/)).toBeInTheDocument()
    expect(screen.getByText(/of desert/).textContent).toMatch(
      /5,000 tiles of desert, 1 tile of rainforest/,
    )
    expect(screen.queryByText(/Snow line/)).toBeNull()
  })

  it('says how much of the desert is open land in a dry region', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', { ...scenarioRequest, climate: 'tropic' })
    handlers().onDone(
      scenarioResult({
        stats: {
          ...scenarioResult().stats,
          desertTiles: 5000,
          dryFillTiles: 3200,
          rainforestTiles: 0,
        },
      }),
    )
    expect((await screen.findByText(/of desert/)).textContent?.replace(/\s+/g, ' ')).toMatch(
      /5,000 tiles of desert \(3,200 of them open land in a dry region\), 0 tiles of rainforest/,
    )
  })

  it('shows neither for toyland', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', { ...scenarioRequest, climate: 'toyland' })
    handlers().onDone(scenarioResult())
    expect(await screen.findByText(/toyland, starting in 1930/)).toBeInTheDocument()
    expect(screen.queryByText(/Snow line/)).toBeNull()
    expect(screen.queryByText(/of desert/)).toBeNull()
  })

  it('labels the scenario stages', () => {
    expect(stageLabel({ stage: 'count', done: 0, total: 1 }, 'scenario')).toBe(
      'Counting downloads…',
    )
    expect(stageLabel({ stage: 'count', done: 0, total: 1 }, 'towns')).toBe('Counting buildings…')
    expect(stageLabel({ stage: 'roads', done: 1, total: 4 })).toBe(
      'Downloading roads: 1 of 4 requests',
    )
    expect(stageLabel({ stage: 'streets', done: 2, total: 2 })).toBe(
      'Downloading town streets: 2 of 2 requests',
    )
    expect(stageLabel({ stage: 'industries', done: 1, total: 2 })).toBe(
      'Downloading industries: 1 of 2 requests',
    )
    expect(stageLabel({ stage: 'build', done: 1, total: 5 })).toBe('Building the map…')
  })

  it('lists what the cache holds of each download, and in all', async () => {
    const e = scenarioEstimate({
      zonesMegabytes: 0.1,
      greenMegabytes: 0,
      cachedMegabytes: 310,
      cachedByDownload: { roads: 0, water: 120, forests: 0, zones: 40, green: 0, industries: 0 },
    })
    expect(scenarioDownloads(e)).toEqual([
      { label: 'Forests', megabytes: 90, cachedMegabytes: 0 },
      { label: 'Water', megabytes: 40, cachedMegabytes: 120 },
      { label: 'Roads', megabytes: 12, cachedMegabytes: 0 },
      // Nothing to download, but much cached: still listed.
      { label: 'Desert and rainforest', megabytes: 0.1, cachedMegabytes: 40 },
    ])
    expect(scenarioTotalLabel(e)).toBe('About 142 MB to download, 310 MB from the cache.')
    expect(scenarioTotalLabel(scenarioEstimate())).toBe('About 142 MB to download.')

    const { generation, handlers } = setup()
    generation.start('scenario', scenarioRequest)
    handlers().onQuestion({ kind: 'scenario', estimate: e })
    expect((await screen.findByText('Water')).textContent).toMatch(/about 40 MB \(120 MB cached\)/)
    expect(screen.getByText('About 142 MB to download, 310 MB from the cache.')).toBeTruthy()
  })

  it('lists each download, the largest first, without the empty ones', () => {
    expect(
      scenarioDownloads(scenarioEstimate({ roadsMegabytes: 0.2, industriesMegabytes: 7 })),
    ).toEqual([
      { label: 'Forests', megabytes: 90, cachedMegabytes: 0 },
      { label: 'Water', megabytes: 40, cachedMegabytes: 0 },
      { label: 'Industries', megabytes: 7, cachedMegabytes: 0 },
    ])
    expect(scenarioDownloads(scenarioEstimate({ greenMegabytes: 3 }))).toContainEqual({
      label: 'Green land',
      megabytes: 3,
      cachedMegabytes: 0,
    })
    expect(stageLabel({ stage: 'green', done: 1, total: 2 })).toBe(
      'Downloading green land: 1 of 2 requests',
    )
  })

  it('shows progress with the busy note', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', scenarioRequest)
    handlers().onProgress({ stage: 'water', done: 1, total: 3 })
    expect(await screen.findByRole('region', { name: 'Scenario generation' })).toBeInTheDocument()
    expect(screen.getByText('Generating scenario')).toBeInTheDocument()
    expect(screen.getByText('Downloading water: 1 of 3 requests')).toBeInTheDocument()
    expect(screen.getByText(/can take a few minutes/)).toBeInTheDocument()
  })

  it('asks before a large download, with each feature’s size', async () => {
    const { generation, run, handlers } = setup()
    generation.start('scenario', scenarioRequest)
    handlers().onQuestion({ kind: 'scenario', estimate: scenarioEstimate() })
    expect(await screen.findByText(/needs about 142 MB/)).toBeInTheDocument()
    expect(screen.getByText('Forests').textContent).toMatch(/about 90 MB/)
    expect(screen.queryByRole('button', { name: /Places only/ })).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(run.answer).toHaveBeenCalledWith('continue')
  })

  it('offers lighter towns when the buildings are most of it', async () => {
    const { generation, run, handlers } = setup()
    generation.start('scenario', scenarioRequest)
    const towns = {
      buildingCells: [],
      landUseCells: [],
      buildingCounts: new Map(),
      landUseCounts: new Map(),
      buildingCachedMegabytes: 0,
      landUseCachedMegabytes: 0,
      buildings: 8e6,
      landUseAreas: 100_000,
      buildingMegabytes: 240,
      landUseMegabytes: 160,
    }
    handlers().onQuestion({
      kind: 'scenario',
      estimate: scenarioEstimate({ towns, totalMegabytes: 382 }),
    })
    expect(
      await screen.findByRole('button', { name: /Download everything \(about 382 MB\)/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Places only for the towns \(about 142 MB\)/ }),
    ).toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole('button', { name: /Use land use for the towns \(about 302 MB\)/ }),
    )
    expect(run.answer).toHaveBeenCalledWith('land-use')
  })

  it('shows the towns, the counts, the file and how to open it', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', scenarioRequest)
    handlers().onDone(scenarioResult())
    expect(await screen.findByText('Scenario ready')).toBeInTheDocument()
    expect(screen.getByText(/1024 × 1024 tiles, temperate, starting in 1930/)).toBeInTheDocument()
    expect(screen.getByText(/12 towns, 84,613 houses/)).toBeInTheDocument()
    expect(screen.getByText(/16,944 road tiles, 45 bridges,\s+1 tunnel/)).toBeInTheDocument()
    expect(
      screen.getByText(/287 roads took a detour; 5 roads couldn't connect/),
    ).toBeInTheDocument()
    expect(screen.getByText(/7 lakes, 3 rivers/)).toBeInTheDocument()
    expect(screen.getByText(/151,951 tiles of forest/)).toBeInTheDocument()
    expect(screen.getByText(/The 10 largest towns/)).toBeInTheDocument()
    expect(screen.getByText('30,000')).toBeInTheDocument()
    expect(screen.queryByText('Town 11', { exact: false })).toBeNull()
    expect(screen.getByText('osm2ottd-1024x1024-52.250_4.500.scn')).toBeInTheDocument()
    expect(screen.getByText(/Documents\\OpenTTD\\scenario/)).toBeInTheDocument()
    expect(screen.getAllByText(/Play Scenario/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/no towns/)).toBeNull()
    expect(screen.getByText('Map data © OpenStreetMap contributors')).toBeInTheDocument()
  })

  it('says a scenario without towns needs one before playing', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', { ...scenarioRequest, features: { water: {} } })
    handlers().onDone(scenarioResult({ towns: [], sizing: null }))
    expect(await screen.findByText(/won't start a game without one/)).toBeInTheDocument()
    expect(screen.getByText(/turn on/)).toBeInTheDocument()
    expect(screen.queryByText(/road tiles/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Download again' })).toBeInTheDocument()
  })

  it('explains towns made from places only', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', scenarioRequest)
    handlers().onDone(scenarioResult({ sizing: 'places' }))
    expect(await screen.findByText(/a road at its centre with no houses/)).toBeInTheDocument()
  })

  it('names the scenario when a run fails', async () => {
    const { generation, handlers } = setup()
    generation.start('scenario', scenarioRequest)
    handlers().onError('busy', 'busy')
    expect(await screen.findByText("Couldn't generate the scenario")).toBeInTheDocument()
  })
})
