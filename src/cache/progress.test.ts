import { describe, expect, it, vi } from 'vitest'
import { downloadMeter, requestCounter, sumBytes } from './progress'

describe('downloadMeter', () => {
  it('reports requests and bytes, downloaded and cached apart, from nothing', () => {
    const emit = vi.fn()
    const meter = downloadMeter(emit, { estimate: 5000 })
    expect(emit).toHaveBeenLastCalledWith(0, 1, { downloaded: 0, cached: 0, estimate: 5000 })
    meter.onBytes(300, true)
    meter.onPiece(0, 2)
    meter.onBytes(1000, false)
    meter.onPiece(1, 2)
    expect(emit).toHaveBeenLastCalledWith(1, 2, { downloaded: 1000, cached: 300, estimate: 5000 })
    expect(emit).toHaveBeenCalledTimes(5)
  })

  it('starts at the total given', () => {
    const emit = vi.fn()
    downloadMeter(emit, { total: 40 })
    expect(emit).toHaveBeenCalledWith(0, 40, { downloaded: 0, cached: 0, estimate: undefined })
  })
})

describe('sumBytes', () => {
  it('adds every stage up', () => {
    expect(
      sumBytes([
        { downloaded: 1, cached: 10 },
        { downloaded: 2, cached: 20, estimate: 7 },
      ]),
    ).toEqual({ downloaded: 3, cached: 30 })
    expect(sumBytes([])).toEqual({ downloaded: 0, cached: 0 })
  })
})

describe('requestCounter', () => {
  it('counts the requests of parts in turn as one', () => {
    const onPiece = vi.fn()
    const requests = requestCounter(onPiece)
    requests.part(0, 3)
    requests.part(3, 3)
    requests.next()
    requests.part(0, 0) // a part the cache holds whole
    requests.next()
    requests.part(0, 2)
    requests.part(1, 2)
    expect(onPiece.mock.calls).toEqual([
      [0, 3],
      [3, 3],
      [3, 3],
      [3, 5],
      [4, 5],
    ])
  })
})
