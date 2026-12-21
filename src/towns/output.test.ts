import { describe, expect, it } from 'vitest'
import { cellToTile, orientedSize } from '../geo/orientation'
import { mapGrid } from '../heightmap/tiles'
import { EDGE_TILES, type Town } from './choose'
import { townCoordinates, townsFileName, townsJson } from './output'

const f = Math.fround

/**
 * The tile OpenTTD founds a town on, from the file's text values: `LoadTownData` reads `x` and
 * `y` as floats and scales them by the map's largest tile coordinates in single precision. The
 * heightmap is loaded counter clockwise (a W × H map).
 */
function openttdTile(x: string, y: string, w: number, h: number) {
  const fx = f(Number(x))
  const fy = f(Number(y))
  return { X: Math.floor(f(f(1 - fy) * (w - 1))), Y: Math.floor(f(fx * (h - 1))) }
}

/** The tile a town aimed at pixel (`col`, `row`) should be founded on. */
function intended(col: number, row: number, w: number) {
  return { X: w - 1 - col, Y: row }
}

function check(col: number, row: number, w: number, h: number) {
  const { x, y } = townCoordinates(col, row, { width: w, height: h })
  expect(x).toBeGreaterThan(0)
  expect(x).toBeLessThan(1)
  expect(y).toBeGreaterThan(0)
  expect(y).toBeLessThan(1)
  return openttdTile(x.toFixed(6), y.toFixed(6), w, h)
}

describe('townCoordinates', () => {
  for (const [w, h] of [
    [64, 64],
    [512, 256],
    [4096, 4096],
  ]) {
    it(`lands on the intended tile at the corners and middle of ${w}×${h}`, () => {
      const cols = [EDGE_TILES, Math.floor(w / 2), w - 1 - EDGE_TILES]
      const rows = [EDGE_TILES, Math.floor(h / 2), h - 1 - EDGE_TILES]
      for (const col of cols)
        for (const row of rows) expect(check(col, row, w, h)).toEqual(intended(col, row, w))
    })
  }

  for (const q of [1, 2, 3] as const) {
    it(`lands on the tile orientation ${q} puts the cell on, everywhere allowed on 128×64`, () => {
      const [w, h] = [128, 64]
      const { sizeX, sizeY } = orientedSize(w, h, q)
      const wrong: [number, number][] = []
      for (let row = EDGE_TILES; row <= h - 1 - EDGE_TILES; row++) {
        for (let col = EDGE_TILES; col <= w - 1 - EDGE_TILES; col++) {
          const { x, y } = townCoordinates(col, row, { width: w, height: h, orientation: q })
          const got = openttdTile(x.toFixed(6), y.toFixed(6), sizeX, sizeY)
          const want = cellToTile(col, row, w, h, q)
          if (got.X !== want.x || got.Y !== want.y) wrong.push([col, row])
        }
      }
      expect(wrong).toEqual([])
    })
  }

  it('lands on the intended tile everywhere allowed on 512×256', () => {
    const [w, h] = [512, 256]
    const wrong: [number, number][] = []
    for (let row = EDGE_TILES; row <= h - 1 - EDGE_TILES; row++) {
      for (let col = EDGE_TILES; col <= w - 1 - EDGE_TILES; col++) {
        const { x, y } = townCoordinates(col, row, { width: w, height: h })
        const got = openttdTile(x.toFixed(6), y.toFixed(6), w, h)
        const want = intended(col, row, w)
        if (got.X !== want.X || got.Y !== want.Y) wrong.push([col, row])
      }
    }
    expect(wrong).toEqual([])
  })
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
    const text = townsJson(towns, grid)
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

  it('gives identical text for identical input', () => {
    expect(townsJson(structuredClone(towns), grid)).toBe(townsJson(towns, grid))
  })

  it('writes an empty array for no towns', () => {
    expect(townsJson([], grid)).toBe('[]\n')
  })

  it('keeps names outside ASCII as they are', () => {
    const text = townsJson([{ ...towns[0], name: 'Αθήνα 北京 𝔸' }], grid)
    expect(text).toContain('"name": "Αθήνα 北京 𝔸"')
  })
})

describe('townsFileName', () => {
  it('is the heightmap name with a suffix', () => {
    expect(townsFileName(grid)).toBe('osm2ottd-256x128-52.003_5.500-towns.json')
  })
})
