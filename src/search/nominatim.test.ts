import { describe, expect, it, vi } from 'vitest'
import { createPlaceSearch, MIN_INTERVAL_MS, SearchError, type SearchDeps } from './nominatim'

const paris = {
  display_name: 'Paris, Île-de-France, France',
  addresstype: 'city',
  type: 'administrative',
  lat: '48.8588897',
  lon: '2.3200410',
  boundingbox: ['48.8155755', '48.9021560', '2.2241220', '2.4697602'],
}

function deps(overrides: Partial<SearchDeps> = {}) {
  let clock = 0
  const d = {
    fetch: vi.fn<SearchDeps['fetch']>(async () => Response.json([paris])),
    now: () => clock,
    sleep: vi.fn<SearchDeps['sleep']>(async (ms) => {
      clock += ms
    }),
    advance: (ms: number) => {
      clock += ms
    },
  }
  // Overrides only replace functions the test doesn't inspect as mocks.
  return { ...d, ...overrides } as typeof d
}

describe('createPlaceSearch', () => {
  it('queries Nominatim and parses the results', async () => {
    const d = deps()
    const places = await createPlaceSearch(d)('  Paris ')
    expect(places).toEqual([
      {
        name: 'Paris, Île-de-France, France',
        kind: 'city',
        center: { lat: 48.8588897, lng: 2.320041 },
        bounds: { south: 48.8155755, north: 48.902156, west: 2.224122, east: 2.4697602 },
      },
    ])
    const url = d.fetch.mock.calls[0][0] as URL
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search')
    expect(url.searchParams.get('q')).toBe('Paris')
    expect(url.searchParams.get('format')).toBe('jsonv2')
  })

  it('describes the kind of place, falling back to the OSM type', async () => {
    const result = (fields: object) => ({ ...paris, addresstype: undefined, ...fields })
    const fetch = async () =>
      Response.json([
        result({ addresstype: 'county' }),
        result({ type: 'nature_reserve' }),
        result({ type: undefined }),
      ])
    const places = await createPlaceSearch(deps({ fetch }))('x')
    expect(places.map((p) => p.kind)).toEqual(['county', 'nature reserve', undefined])
  })

  it('does not search for blank queries', async () => {
    const d = deps()
    expect(await createPlaceSearch(d)('   ')).toEqual([])
    expect(d.fetch).not.toHaveBeenCalled()
  })

  it('answers repeated queries from the cache, ignoring case', async () => {
    const d = deps()
    const search = createPlaceSearch(d)
    await search('Paris')
    await search('paris')
    expect(d.fetch).toHaveBeenCalledOnce()
  })

  it('waits so requests are at least a second apart', async () => {
    const d = deps()
    const search = createPlaceSearch(d)
    await search('Paris')
    expect(d.sleep).not.toHaveBeenCalled()

    d.advance(300)
    await search('Lyon')
    expect(d.sleep).toHaveBeenCalledWith(MIN_INTERVAL_MS - 300)

    d.advance(5000)
    await search('Nice')
    expect(d.sleep).toHaveBeenCalledOnce()
  })

  it('spaces out searches that overlap', async () => {
    const d = deps()
    const search = createPlaceSearch(d)
    await Promise.all([search('a'), search('b'), search('c')])
    expect(d.sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 1000])
  })

  it('reports network failures, rate limiting and server errors', async () => {
    const fail = (fetch: SearchDeps['fetch']) => createPlaceSearch(deps({ fetch }))('Paris')
    await expect(fail(() => Promise.reject(new TypeError('offline')))).rejects.toThrow(
      /Check your connection/,
    )
    await expect(fail(async () => new Response('', { status: 429 }))).rejects.toThrow(
      /Too many searches/,
    )
    await expect(fail(async () => new Response('', { status: 503 }))).rejects.toThrow(SearchError)
  })

  it('does not cache failures', async () => {
    const fetch = vi
      .fn<SearchDeps['fetch']>()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json([paris]))
    const search = createPlaceSearch(deps({ fetch }))
    await expect(search('Paris')).rejects.toThrow()
    expect(await search('Paris')).toHaveLength(1)
  })
})
