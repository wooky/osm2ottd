import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import GeneratePanel, { largeDownloadLabel, retryLabel, stageLabel } from './GeneratePanel.svelte'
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
}

function setup() {
  let handlers!: RunHandlers
  const run = { confirm: vi.fn(), cancel: vi.fn() }
  const generation = new Generation({
    startRun: (_r, h) => {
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
    generation.start(request)
    handlers().onProgress({ stage: 'elevation', done: 3, total: 10 })
    expect(await screen.findByText('Downloading elevation: 3 of 10 tiles')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '3')
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(run.cancel).toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Heightmap generation' })).toBeNull()
  })

  it('asks about a large download', async () => {
    const { generation, run, handlers } = setup()
    generation.start(request)
    handlers().onConfirm({ ways: 1, megabytes: 300, seconds: 300 })
    expect(await screen.findByText(/a lot of coastline/)).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(run.confirm).toHaveBeenCalledWith(true)
  })

  it('offers to start over while a run is going', async () => {
    const { generation } = setup()
    generation.start(request)
    generation.start({ ...request, map: { width: 64, height: 64 } })
    expect(await screen.findByText(/still being generated/)).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'Keep going' }))
    expect(screen.queryByText(/still being generated/)).toBeNull()
  })

  it('shows the result with a preview and import instructions', async () => {
    const { generation, handlers } = setup()
    generation.start(request)
    handlers().onDone({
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
    generation.start({ ...request, openttd: 15 })
    handlers().onDone({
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
    generation.start(request)
    handlers().onError(
      'The OpenStreetMap coastline server is busy right now. Try again in a moment.',
      'busy',
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/Try again in a moment/)
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(generation.running).toBe(true)
  })
})
