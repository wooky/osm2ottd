import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import type { TownsResult } from '../towns/pipeline'
import GeneratePanel, {
  aboutCount,
  largeDownloadLabel,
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
  openttd: 16,
  startYear: 1950,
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
      'Downloading coastlines: 0 of 1 piece',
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
  })

  it('describes a large download', () => {
    expect(largeDownloadLabel({ ways: 1, megabytes: 299.6, seconds: 290 })).toBe(
      'This area has a lot of coastline. Generating needs about 300 MB from OpenStreetMap and may take 5 minutes.',
    )
    expect(largeDownloadLabel({ ways: 1, megabytes: 120, seconds: 20 })).toMatch(/1 minute\.$/)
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

  it('asks about a large download', async () => {
    const { generation, run, handlers } = setup()
    generation.start('heightmap', request)
    handlers().onQuestion({
      kind: 'coastline',
      estimate: { ways: 1, megabytes: 300, seconds: 300 },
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
    expect(screen.getByText(/In OpenTTD 16,/)).toBeInTheDocument()
    expect(screen.getByText(/north row and\s+east column/)).toBeInTheDocument()
    expect(screen.getByText(/57\. This sets how tall/)).toBeInTheDocument()
    expect(screen.getByText('Coastline: test')).toBeInTheDocument()
  })

  it('gives OpenTTD 15 players the clockwise import with the sizes swapped', async () => {
    const { generation, handlers } = setup()
    generation.start('heightmap', { ...request, openttd: 15 })
    handlers().onDone({
      kind: 'heightmap',
      png: new Uint8Array([1]),
      fileName: 'osm2ottd-512x256-52.250_4.500.png',
      width: 512,
      height: 256,
      highestPeak: 57,
      attribution: [],
    })
    expect(await screen.findByText(/In OpenTTD 15,/)).toBeInTheDocument()
    expect(screen.getByText(/256 × 512/)).toBeInTheDocument()
    expect(screen.queryByText(/512 × 256/)).toBeNull()
    expect(screen.getByText('Clockwise', { exact: false })).toBeInTheDocument()
    expect(screen.queryByText(/Counter clockwise/)).toBeNull()
    expect(screen.getByText(/north row and\s+west column/)).toBeInTheDocument()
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
  fileName: 'osm2ottd-512x256-52.250_4.500-towns-ottd16.json',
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
      'Downloading buildings: 3 of 12 pieces',
    )
    expect(stageLabel({ stage: 'land-use', done: 1, total: 1 })).toBe(
      'Downloading land use: 1 of 1 piece',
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
        buildingPieces: [],
        landUsePieces: [],
        buildings: 15_912_345,
        landUseAreas: 150_000,
        buildingMegabytes: 477.4,
        landUseMegabytes: 240,
      }),
    ).toBe(
      'This area has about 16 million buildings. Downloading them needs about 477 MB from OpenStreetMap and may take a long time.',
    )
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
    expect(screen.getByText('Downloading buildings: 3 of 12 pieces')).toBeInTheDocument()
    expect(screen.getByText(/can take a few minutes/)).toBeInTheDocument()
  })

  it('offers four ways for a large area', async () => {
    const { generation, run, handlers } = setup()
    generation.start('towns', townRequest)
    handlers().onQuestion({
      kind: 'towns',
      estimate: {
        buildingPieces: [],
        landUsePieces: [],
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

  it('shows the ten largest towns, the drops and the import steps for the version', async () => {
    const { generation, handlers } = setup()
    generation.start('towns', { ...townRequest, openttd: 15 })
    handlers().onDone(townResult())
    expect(await screen.findByText('Town file ready')).toBeInTheDocument()
    expect(screen.getByText(/12\s+towns/)).toBeInTheDocument()
    expect(screen.getByText(/The 10 largest/)).toBeInTheDocument()
    expect(screen.getByText('Town 10', { exact: false })).toBeInTheDocument()
    expect(screen.queryByText('Town 11', { exact: false })).toBeNull()
    expect(screen.getByText('12,000')).toBeInTheDocument()
    expect(screen.getByText(/3\s+places were left out/)).toBeInTheDocument()
    expect(screen.getByText('osm2ottd-512x256-52.250_4.500-towns-ottd16.json')).toBeInTheDocument()
    expect(screen.getByText(/256 × 512/)).toBeInTheDocument()
    expect(screen.getByText('Clockwise', { exact: false })).toBeInTheDocument()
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
