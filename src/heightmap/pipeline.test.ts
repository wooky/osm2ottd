import { unzlibSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import type { LatLng } from '../geo/mercator'
import type { GenerateRequest } from '../generate/request'
import { FetchError } from './fetch'
import { H_MIN } from './heights'
import { generateHeightmap, heightmapFileName, type PipelineDeps, type Progress } from './pipeline'
import { UNITS_PER_METRE } from './resample'
import { createMemoryStore, type DownloadCache } from '../cache/store'
import { fakeOverpass } from '../test/fakeOverpass'
import {
  createOverpassSource,
  type CoastlineEstimate,
  type CoastlineSource,
} from './sources/overpass'
import { BYTES_PER_TERRARIUM_TILE, type ElevationSource } from './sources/terrarium'
import { mapGrid, SOURCE_TILE_SIZE, sourcePixelSize, type SourceTile } from './tiles'

const request: GenerateRequest = {
  version: 1,
  bounds: { west: 4, east: 4.5, north: 52.3, south: 52 },
  projection: 'EPSG:3857',
  map: { width: 64, height: 64 },
  features: { towns: {} },
  accurateCoastlines: true,
  startYear: 1950,
  orientation: 0,
  climate: 'temperate',
  snowCoverage: 40,
}
const grid = mapGrid(request)

/** Elevation source whose pixels come from `f(x, y)` in metres (Mercator coordinates). */
function elevationFrom(f: (x: number, y: number) => number): ElevationSource & { calls: number } {
  const source = {
    maxZoom: 15,
    attribution: 'Elevation: test',
    calls: 0,
    async fetchTiles(
      tiles: readonly SourceTile[],
      onTile: (tile: SourceTile, e: Int32Array) => void,
    ) {
      source.calls++
      for (const t of tiles) {
        const p = sourcePixelSize(t.z)
        const e = new Int32Array(SOURCE_TILE_SIZE * SOURCE_TILE_SIZE)
        for (let j = 0; j < SOURCE_TILE_SIZE; j++)
          for (let i = 0; i < SOURCE_TILE_SIZE; i++)
            e[j * SOURCE_TILE_SIZE + i] = Math.round(
              f(
                (t.column * SOURCE_TILE_SIZE + i + 0.5) * p,
                (t.y * SOURCE_TILE_SIZE + j + 0.5) * p,
              ) * UNITS_PER_METRE,
            )
        onTile(t, e)
      }
    },
  }
  return source
}

/** Land rising westward: 500 m at the west edge, 0 at the east edge. */
const westHigh = (x: number) => ((grid.rect.right - x) / (grid.rect.right - grid.rect.left)) * 500

function coastline(
  opts: { ways?: LatLng[][]; estimate?: Partial<CoastlineEstimate>; nearest?: LatLng[][] } = {},
): CoastlineSource {
  return {
    attribution: 'Coastline: test',
    estimate: vi.fn(async () => ({
      ways: 1,
      megabytes: 0.01,
      seconds: 0.1,
      cachedMegabytes: 0,
      cells: [],
      counts: new Map<string, number>(),
      ...opts.estimate,
    })),
    fetchCoastlines: vi.fn(async (_grid, _estimate, onWay, o) => {
      for (const w of opts.ways ?? []) onWay(w)
      o?.onPiece?.(1, 1)
    }),
    nearest: vi.fn(async () => opts.nearest ?? []),
  }
}

/** A coast at 4.25° E heading north: land to the west, sea to the east. */
const coastNorth: LatLng[] = [
  { lat: 51.5, lng: 4.25 },
  { lat: 52.8, lng: 4.25 },
]

function deps(overrides: Partial<PipelineDeps> = {}): PipelineDeps {
  return {
    elevation: elevationFrom(westHigh),
    coastline: coastline({ ways: [coastNorth] }),
    confirmLarge: vi.fn(async () => true),
    appVersion: '1.2.3',
    ...overrides,
  }
}

/** Decode the pipeline's PNG (Sub filter only) to pixels and text. */
function decode(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  let i = 8
  let width = 0
  let height = 0
  const idat: number[] = []
  const text: Record<string, string> = {}
  while (i < png.length) {
    const length = view.getUint32(i)
    const type = String.fromCharCode(...png.subarray(i + 4, i + 8))
    const data = png.subarray(i + 8, i + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(i + 8)
      height = view.getUint32(i + 12)
    } else if (type === 'IDAT') idat.push(...data)
    else if (type === 'tEXt' || type === 'iTXt') {
      const nul = data.indexOf(0)
      const key = String.fromCharCode(...data.subarray(0, nul))
      text[key] =
        type === 'tEXt'
          ? String.fromCharCode(...data.subarray(nul + 1))
          : new TextDecoder().decode(data.subarray(nul + 5))
    }
    i += 12 + length
  }
  const raw = unzlibSync(new Uint8Array(idat))
  const pixels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      pixels[y * width + x] =
        (raw[y * (width + 1) + 1 + x] + (x > 0 ? pixels[y * width + x - 1] : 0)) & 0xff
  return { width, height, pixels, text }
}

describe('generateHeightmap', () => {
  it('writes sea as 0 and land as 1–255, west to east, one pixel per tile', async () => {
    const result = await generateHeightmap(request, deps())
    const { width, height, pixels } = decode(result.png)
    expect([width, height]).toEqual([64, 64])
    expect([result.width, result.height]).toEqual([64, 64])
    const row = Array.from(pixels.subarray(32 * 64, 33 * 64))
    // The coast is halfway across: the west half is land, falling eastward; the east half sea.
    expect(row.slice(0, 32).every((g) => g >= 1)).toBe(true)
    expect(row.slice(32).every((g) => g === 0)).toBe(true)
    expect(row[0]).toBe(255)
    expect(row[31]).toBe(1)
    for (let c = 1; c < 32; c++) expect(row[c]).toBeLessThanOrEqual(row[c - 1])
  })

  it('records the request, attribution and version, and names the file after the box', async () => {
    const result = await generateHeightmap(request, deps())
    const { text } = decode(result.png)
    expect(JSON.parse(text['osm2ottd request'])).toEqual(request)
    expect(text.Software).toBe('osm2ottd 1.2.3')
    expect(text.Copyright).toBe('Elevation: test\nCoastline: test')
    expect(text.Description).toContain(`highest peak ${result.highestPeak}`)
    expect(text.Description).toContain('OpenTTD with map size 64×64')
    expect(text.Description).toContain('heightmap rotation counter clockwise')
    expect(result.attribution).toEqual(['Elevation: test', 'Coastline: test'])
    expect(result.fileName).toMatch(/^osm2ottd-64x64-52\.\d{3}_4\.250\.png$/)
  })

  it("saves the image turned for the orientation, with OpenTTD's map size and a marked name", async () => {
    const wide: GenerateRequest = { ...request, map: { width: 128, height: 64 }, orientation: 1 }
    const result = await generateHeightmap(wide, deps())
    expect([result.width, result.height]).toEqual([64, 128])
    expect(result.fileName).toMatch(/-turn1\.png$/)
    const { text } = decode(result.png)
    expect(text.Description).toContain('map size 64×128')
  })

  it('recommends a Highest peak from the land relief', async () => {
    // 500 m of relief over tiles of about 0.53 km: about 1.9 levels at true scale, so the minimum.
    expect((await generateHeightmap(request, deps())).highestPeak).toBe(H_MIN)
  })

  it('gives identical bytes for identical input', async () => {
    const a = await generateHeightmap(request, deps())
    const b = await generateHeightmap(request, deps())
    expect(a.png).toEqual(b.png)
  })

  it('reports progress through every stage in order', async () => {
    const seen: Progress[] = []
    await generateHeightmap(request, deps({ onProgress: (p) => seen.push(p) }))
    const stages = [...new Set(seen.map((p) => p.stage))]
    expect(stages).toEqual([
      'coastline-check',
      'coastline',
      'elevation',
      'classify',
      'heights',
      'encode',
    ])
    const elevation = seen.filter((p) => p.stage === 'elevation')
    expect(elevation.at(-1)!.done).toBe(elevation.at(-1)!.total)
  })

  it('asks before a large coastline download, and stops if the player declines', async () => {
    const elevation = elevationFrom(westHigh)
    const coast = coastline({ ways: [coastNorth], estimate: { megabytes: 300, seconds: 300 } })
    const confirmLarge = vi.fn(async () => false)
    await expect(
      generateHeightmap(request, deps({ elevation, coastline: coast, confirmLarge })),
    ).rejects.toMatchObject({ kind: 'aborted' })
    expect(confirmLarge).toHaveBeenCalledWith(expect.objectContaining({ megabytes: 300 }))
    expect(coast.fetchCoastlines).not.toHaveBeenCalled()
    expect(elevation.calls).toBe(0)
  })

  it('goes on when the player agrees to a large download', async () => {
    const coast = coastline({ ways: [coastNorth], estimate: { megabytes: 300 } })
    const result = await generateHeightmap(request, deps({ coastline: coast }))
    expect(result.png.length).toBeGreaterThan(0)
  })

  it('does not ask for a small download', async () => {
    const confirmLarge = vi.fn(async () => true)
    await generateHeightmap(request, deps({ confirmLarge }))
    expect(confirmLarge).not.toHaveBeenCalled()
  })

  it('fails before downloading elevation when Overpass is busy', async () => {
    const elevation = elevationFrom(westHigh)
    const coast = coastline()
    vi.mocked(coast.estimate).mockRejectedValue(
      new FetchError(
        'The OpenStreetMap coastline server is busy right now.',
        'busy',
        'Coastline data',
      ),
    )
    await expect(
      generateHeightmap(request, deps({ elevation, coastline: coast })),
    ).rejects.toMatchObject({
      kind: 'busy',
    })
    expect(elevation.calls).toBe(0)
  })

  it('makes an inland box without coastline all land, without asking for the nearest coast', async () => {
    const coast = coastline()
    const result = await generateHeightmap(
      request,
      deps({ coastline: coast, elevation: elevationFrom((x) => 100 + westHigh(x)) }),
    )
    const { pixels } = decode(result.png)
    expect(Math.min(...pixels)).toBe(1)
    expect(Math.max(...pixels)).toBe(255)
    expect(coast.nearest).not.toHaveBeenCalled()
  })

  it('makes a low box without coastline sea when the nearest coast says so', async () => {
    // A coast west of the box, heading north: land on its west, so the box (east of it) is sea.
    const coast = coastline({
      nearest: [
        [
          { lat: 51, lng: 3.5 },
          { lat: 53, lng: 3.5 },
        ],
      ],
    })
    const result = await generateHeightmap(
      request,
      deps({ coastline: coast, elevation: elevationFrom(() => -20) }),
    )
    expect(new Set(decode(result.png).pixels)).toEqual(new Set([0]))
    expect(coast.nearest).toHaveBeenCalledWith(
      expect.objectContaining({ lat: expect.any(Number), lng: expect.closeTo(4.25, 6) }),
      20_000,
      undefined,
    )
  })

  describe('without accurate coastlines', () => {
    const fast: GenerateRequest = { ...request, accurateCoastlines: false }
    /** 200 m at the west edge down to −100 m at the east edge: sea level two thirds across. */
    const sloping = (x: number) =>
      ((grid.rect.right - x) / (grid.rect.right - grid.rect.left)) * 300 - 100

    it('makes sea wherever the elevation is at or below 0 m, without asking Overpass', async () => {
      const coast = coastline({ ways: [coastNorth] })
      const d = deps({ coastline: coast, elevation: elevationFrom(sloping) })
      const result = await generateHeightmap(fast, d)
      const row = Array.from(decode(result.png).pixels.subarray(32 * 64, 33 * 64))
      const firstSea = row.indexOf(0)
      expect(firstSea).toBeGreaterThan(40)
      expect(firstSea).toBeLessThan(45)
      expect(row.slice(0, firstSea).every((g) => g >= 1)).toBe(true)
      expect(row.slice(firstSea).every((g) => g === 0)).toBe(true)
      expect(coast.estimate).not.toHaveBeenCalled()
      expect(coast.fetchCoastlines).not.toHaveBeenCalled()
      expect(coast.nearest).not.toHaveBeenCalled()
      expect(d.confirmLarge).not.toHaveBeenCalled()
    })

    it('skips the coastline stages and credits only the elevation source', async () => {
      const seen: Progress[] = []
      const result = await generateHeightmap(fast, deps({ onProgress: (p) => seen.push(p) }))
      expect([...new Set(seen.map((p) => p.stage))]).toEqual([
        'elevation',
        'classify',
        'heights',
        'encode',
      ])
      expect(result.attribution).toEqual(['Elevation: test'])
      expect(decode(result.png).text.Copyright).toBe('Elevation: test')
    })
  })

  it('stops when cancelled', async () => {
    const controller = new AbortController()
    const coast = coastline({ ways: [coastNorth] })
    vi.mocked(coast.fetchCoastlines).mockImplementation(async () => controller.abort())
    const elevation = elevationFrom(westHigh)
    await expect(
      generateHeightmap(request, deps({ coastline: coast, elevation, signal: controller.signal })),
    ).rejects.toMatchObject({ kind: 'aborted' })
    expect(elevation.calls).toBe(0)
  })
})

describe('heightmapFileName', () => {
  it('uses the box center, wrapped into [-180, 180)', () => {
    const g = mapGrid({
      bounds: { west: 179, east: 183, north: 1, south: -1 },
      map: { width: 256, height: 128 },
    })
    expect(heightmapFileName(g)).toBe('osm2ottd-256x128-0.000_-179.000.png')
  })
})

describe('generateHeightmap with the download cache', () => {
  it('reports the elevation bytes, expecting to download only the tiles not cached', async () => {
    const base = elevationFrom(westHigh)
    const elevation: ElevationSource = {
      ...base,
      // Every other tile is cached.
      cachedTiles: async (tiles) => Math.floor(tiles.length / 2),
      fetchTiles: (tiles, onTile, signal) =>
        base.fetchTiles(
          tiles,
          (t, e) => onTile(t, e, { bytes: 1000, cached: t.x % 2 === 0 }),
          signal,
        ),
    }
    const progress: Progress[] = []
    await generateHeightmap(request, deps({ elevation, onProgress: (p) => progress.push(p) }))
    const tiles = progress.filter((p) => p.stage === 'elevation')
    const n = tiles[0].total
    expect(tiles[0]).toEqual({
      stage: 'elevation',
      done: 0,
      total: n,
      bytes: {
        downloaded: 0,
        cached: 0,
        estimate: (n - Math.floor(n / 2)) * BYTES_PER_TERRARIUM_TILE,
      },
    })
    const last = tiles[tiles.length - 1]
    expect(last.done).toBe(n)
    expect(last.bytes!.downloaded + last.bytes!.cached).toBe(n * 1000)
    expect(last.bytes!.cached).toBeGreaterThan(0)
  })

  const world = {
    coastlines: [
      {
        type: 'way' as const,
        id: 1,
        geometry: coastNorth.map((p) => ({ lat: p.lat, lon: p.lng })),
      },
      // A second piece of coast far to the north, in cells only larger boxes need.
      {
        type: 'way' as const,
        id: 2,
        geometry: [
          { lat: 53.4, lon: 3 },
          { lat: 53.4, lon: 6 },
        ],
      },
    ],
  }
  const run = async (req: GenerateRequest, cache: DownloadCache) => {
    const server = fakeOverpass(world)
    const result = await generateHeightmap(
      req,
      deps({
        elevation: elevationFrom(westHigh),
        coastline: createOverpassSource({ deps: server.deps, cache }),
      }),
    )
    return { png: result.png, queries: server.queries }
  }
  const moved = (west: number, south: number, size: number): GenerateRequest => ({
    ...request,
    bounds: { west, east: west + size, south, north: south + size * 0.6 },
  })

  it('writes the same file whatever the cache holds, and downloads nothing the second time', async () => {
    const empty = await run(request, createMemoryStore())
    expect(empty.queries.length).toBeGreaterThan(0)

    const cache = createMemoryStore()
    // Coarser cells from a larger box, finer ones from a smaller one, and a neighbour's.
    for (const other of [moved(3, 51.5, 2), moved(4.2, 52.1, 0.1), moved(4.3, 52, 0.5)]) {
      await run(other, cache)
    }
    const filled = await run(request, cache)
    expect(filled.png).toEqual(empty.png)
    expect(filled.queries.length).toBeLessThan(empty.queries.length)

    const again = await run(request, cache)
    expect(again.queries).toEqual([])
    expect(again.png).toEqual(empty.png)
  })
})
