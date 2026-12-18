import { describe, expect, it } from 'vitest'
import { mapGrid } from '../heightmap/tiles'
import type { OpenTTDVersion } from '../state/openttd'
import { EDGE_TILES, type Town } from './choose'
import { townCoordinates, townsFileName, townsJson } from './output'

const f = Math.fround

/**
 * The tile OpenTTD founds a town on, from the file's text values: `LoadTownData` reads `x` and
 * `y` as floats and scales them by the map's largest tile coordinates in single precision.
 * 16 loads the heightmap counter clockwise (a W × H map), 15 clockwise (an H × W map).
 */
function openttdTile(x: string, y: string, w: number, h: number, version: OpenTTDVersion) {
  const fx = f(Number(x))
  const fy = f(Number(y))
  if (version === 16) {
    return { X: Math.floor(f(f(1 - fy) * (w - 1))), Y: Math.floor(f(fx * (h - 1))) }
  }
  return { X: Math.floor(f(fx * (h - 1))), Y: Math.floor(f(fy * (w - 1))) }
}

/** The tile each version should found a town aimed at pixel (`col`, `row`) on. */
function intended(col: number, row: number, w: number, version: OpenTTDVersion) {
  return version === 16 ? { X: w - 1 - col, Y: row } : { X: row, Y: col }
}

function check(col: number, row: number, w: number, h: number, version: OpenTTDVersion) {
  const { x, y } = townCoordinates(col, row, { width: w, height: h }, version)
  expect(x).toBeGreaterThan(0)
  expect(x).toBeLessThan(1)
  expect(y).toBeGreaterThan(0)
  expect(y).toBeLessThan(1)
  return openttdTile(x.toFixed(6), y.toFixed(6), w, h, version)
}

describe('townCoordinates', () => {
  for (const version of [15, 16] as const) {
    for (const [w, h] of [
      [64, 64],
      [512, 256],
      [4096, 4096],
    ]) {
      it(`lands on the intended tile at the corners and middle of ${w}×${h} for ${version}`, () => {
        const cols = [EDGE_TILES, Math.floor(w / 2), w - 1 - EDGE_TILES]
        const rows = [EDGE_TILES, Math.floor(h / 2), h - 1 - EDGE_TILES]
        for (const col of cols)
          for (const row of rows)
            expect(check(col, row, w, h, version)).toEqual(intended(col, row, w, version))
      })
    }

    it(`lands on the intended tile everywhere allowed on 512×256 for ${version}`, () => {
      const [w, h] = [512, 256]
      const wrong: [number, number][] = []
      for (let row = EDGE_TILES; row <= h - 1 - EDGE_TILES; row++) {
        for (let col = EDGE_TILES; col <= w - 1 - EDGE_TILES; col++) {
          const { x, y } = townCoordinates(col, row, { width: w, height: h }, version)
          const got = openttdTile(x.toFixed(6), y.toFixed(6), w, h, version)
          const want = intended(col, row, w, version)
          if (got.X !== want.X || got.Y !== want.Y) wrong.push([col, row])
        }
      }
      expect(wrong).toEqual([])
    })
  }
})

const grid = mapGrid({
  bounds: { west: 5, east: 6, north: 52.5, south: 51.5 },
  map: { width: 256, height: 128 },
})
const towns: Town[] = [
  { name: 'Utrecht', population: 31480, city: true, col: 128, row: 64, osm: 'node/44768049' },
  { name: 'Zeist "Oost"', population: 0, city: false, col: 12, row: 115, osm: 'relation/7' },
]

describe('townsJson', () => {
  it('writes the fields in a fixed order, with 6 decimals and the OSM element', () => {
    const text = townsJson(towns, grid, 16)
    expect(text).toBe(
      '[\n' +
        '  {"name": "Utrecht", "population": 31480, "city": true, "x": 0.507874, "y": 0.500000, "osm": "node/44768049"},\n' +
        '  {"name": "Zeist \\"Oost\\"", "population": 0, "city": false, "x": 0.909449, "y": 0.045098, "osm": "relation/7"}\n' +
        ']\n',
    )
    const parsed = JSON.parse(text)
    expect(Object.keys(parsed[0])).toEqual(['name', 'population', 'city', 'x', 'y', 'osm'])
    expect(parsed[1].name).toBe('Zeist "Oost"')
  })

  it('differs between versions only in y', () => {
    const a = JSON.parse(townsJson(towns, grid, 15))
    const b = JSON.parse(townsJson(towns, grid, 16))
    expect(a.map((t: { x: number }) => t.x)).toEqual(b.map((t: { x: number }) => t.x))
    expect(a[0].y).toBeCloseTo(b[0].y + 1 / 255, 6)
  })

  it('gives identical text for identical input', () => {
    expect(townsJson(structuredClone(towns), grid, 15)).toBe(townsJson(towns, grid, 15))
  })

  it('writes an empty array for no towns', () => {
    expect(townsJson([], grid, 15)).toBe('[]\n')
  })

  it('keeps names outside ASCII as they are', () => {
    const text = townsJson([{ ...towns[0], name: 'Αθήνα 北京 𝔸' }], grid, 15)
    expect(text).toContain('"name": "Αθήνα 北京 𝔸"')
  })
})

describe('townsFileName', () => {
  it('is the heightmap name with the version', () => {
    expect(townsFileName(grid, 15)).toBe('osm2ottd-256x128-52.003_5.500-towns-ottd15.json')
    expect(townsFileName(grid, 16)).toMatch(/-towns-ottd16\.json$/)
  })
})
