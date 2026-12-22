import { describe, expect, it, vi } from 'vitest'
import { encodeGreyscalePng } from '../../heightmap/png'
import type { FetchDeps } from '../../heightmap/fetch'
import { ARIDITY_ATTRIBUTION } from '../aridity'
import { createAriditySource } from './aridity'

const png = encodeGreyscalePng(new Uint8Array(8).fill(255), 4, 2) as Uint8Array<ArrayBuffer>

function deps(...answers: (() => Response)[]): FetchDeps & { fetch: ReturnType<typeof vi.fn> } {
  let k = 0
  return {
    fetch: vi.fn(async () => answers[Math.min(k++, answers.length - 1)]()),
    sleep: async () => {},
  }
}

describe('createAriditySource', () => {
  it('fetches the grid once and keeps it', async () => {
    const d = deps(() => new Response(png))
    const source = createAriditySource({ deps: d, url: 'aridity.png' })
    expect(source.attribution).toBe(ARIDITY_ATTRIBUTION)
    const a = await source.load()
    expect(a).toMatchObject({ width: 4, height: 2 })
    expect(await source.load()).toBe(a)
    expect(d.fetch).toHaveBeenCalledTimes(1)
    expect(d.fetch.mock.calls[0][0]).toBe('aridity.png')
  })

  it('retries a failed fetch, and loads again after giving up', async () => {
    const d = deps(() => new Response('', { status: 503 }))
    const source = createAriditySource({ deps: d, url: 'aridity.png' })
    await expect(source.load()).rejects.toThrow()
    expect(d.fetch).toHaveBeenCalledTimes(3)
    d.fetch.mockImplementation(async () => new Response(png))
    await expect(source.load()).resolves.toMatchObject({ width: 4 })
  })

  it('reads the bytes it is given instead of fetching', async () => {
    const d = deps(() => new Response(png))
    const source = createAriditySource({ deps: d, read: async () => png })
    await expect(source.load()).resolves.toMatchObject({ width: 4, height: 2 })
    expect(d.fetch).not.toHaveBeenCalled()
  })
})
