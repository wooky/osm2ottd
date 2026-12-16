import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GenerateRequest } from './request'
import { generateStub, REQUEST_FILENAME } from './stub'

const request: GenerateRequest = {
  version: 1,
  bounds: { north: 1, south: 0, east: 1, west: 0 },
  projection: 'EPSG:3857',
  map: { width: 64, height: 64 },
  features: { water: {} },
}

describe('generateStub', () => {
  afterEach(() => vi.restoreAllMocks())

  it('logs the request and downloads it as JSON', async () => {
    // jsdom has no object URLs and doesn't follow downloads.
    let blob: Blob | undefined
    URL.createObjectURL = vi.fn((b: Blob) => {
      blob = b
      return 'blob:request'
    })
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe(REQUEST_FILENAME)
      expect(this.href).toBe('blob:request')
    })
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    generateStub(request)

    expect(info).toHaveBeenCalledWith(expect.any(String), request)
    expect(click).toHaveBeenCalledOnce()
    expect(JSON.parse(await blob!.text())).toEqual(request)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:request')
  })
})
