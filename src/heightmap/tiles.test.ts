import { describe, expect, it } from 'vitest'
import { fromMercator, MAX_LAT, type MercatorRect } from '../geo/mercator'
import type { MapSize } from '../state/mapSize'
import {
  coveringTiles,
  elevationZoom,
  mapGrid,
  planElevationTiles,
  sourcePixelSize,
  tileCenter,
} from './tiles'

const TERRARIUM_MAX_ZOOM = 15

/** A request whose box is `rect` in Mercator space, with a `width` × `height` tile map. */
function request(rect: MercatorRect, width: MapSize, height: MapSize) {
  return { bounds: fromMercator(rect), map: { width, height } }
}

/** A square-tiled box of `width` × `height` tiles of `tile` Mercator units, west/north at x, y. */
function box(x: number, y: number, tile: number, width: MapSize, height: MapSize) {
  return request(
    { left: x, top: y, right: x + tile * width, bottom: y + tile * height },
    width,
    height,
  )
}

describe('mapGrid and tileCenter', () => {
  it('lays equal Mercator steps over the box', () => {
    const grid = mapGrid(box(0.5, 0.25, 1e-4, 256, 128))
    expect(grid.tileWidth).toBeCloseTo(1e-4, 12)
    expect(grid.tileHeight).toBeCloseTo(1e-4, 12)
    const nw = tileCenter(grid, 0, 0)
    expect(nw.x).toBeCloseTo(0.5 + 0.5e-4, 12)
    expect(nw.y).toBeCloseTo(0.25 + 0.5e-4, 12)
    const se = tileCenter(grid, 255, 127)
    expect(se.x).toBeCloseTo(0.5 + 255.5e-4, 12)
    expect(se.y).toBeCloseTo(0.25 + 127.5e-4, 12)
  })

  it('keeps a box across the antimeridian unwrapped', () => {
    // West 170°, east 190°: the east half lies past x = 1.
    const grid = mapGrid({
      bounds: { west: 170, east: 190, north: 10, south: -10 },
      map: { width: 64, height: 64 },
    })
    expect(tileCenter(grid, 0, 0).x).toBeLessThan(1)
    expect(tileCenter(grid, 63, 0).x).toBeGreaterThan(1)
  })
})

describe('elevationZoom', () => {
  it('picks the lowest zoom whose pixels are no larger than a map tile', () => {
    for (const tile of [3e-3, 1e-4, 7.7e-6, 2.5e-7]) {
      const grid = mapGrid(box(0.3, 0.3, tile, 256, 256))
      const zoom = elevationZoom(grid, 30)
      expect(sourcePixelSize(zoom)).toBeLessThanOrEqual(tile)
      expect(sourcePixelSize(zoom - 1)).toBeGreaterThan(tile)
    }
  })

  it('uses a zoom whose pixels exactly match the tile', () => {
    const grid = mapGrid(box(0.25, 0.25, sourcePixelSize(10), 64, 64))
    expect(elevationZoom(grid, TERRARIUM_MAX_ZOOM)).toBe(10)
  })

  it('stops at the zoom cap for very small tiles', () => {
    const grid = mapGrid(box(0.25, 0.25, sourcePixelSize(18), 64, 64))
    expect(elevationZoom(grid, TERRARIUM_MAX_ZOOM)).toBe(TERRARIUM_MAX_ZOOM)
  })

  it('uses zoom 0 for a map coarser than a zoom-0 pixel', () => {
    const grid = mapGrid(box(0, 0, 1 / 64, 64, 64))
    expect(elevationZoom(grid, TERRARIUM_MAX_ZOOM)).toBe(0)
  })

  it('goes by the smaller side of a tile', () => {
    // Tiles twice as wide as tall: the height decides.
    const p = sourcePixelSize(12)
    const grid = mapGrid(
      request({ left: 0.25, top: 0.25, right: 0.25 + 2 * p * 64, bottom: 0.25 + p * 64 }, 64, 64),
    )
    expect(elevationZoom(grid, TERRARIUM_MAX_ZOOM)).toBe(12)
  })
})

describe('coveringTiles', () => {
  it('covers a box inside one tile with that tile', () => {
    const z = 10
    const p = sourcePixelSize(z)
    const tiles = coveringTiles(
      {
        left: 100 * 256 * p + p,
        top: 50 * 256 * p + p,
        right: 100 * 256 * p + 10 * p,
        bottom: 50 * 256 * p + 10 * p,
      },
      z,
    )
    expect(tiles).toEqual([{ z, x: 100, y: 50, column: 100 }])
  })

  it('does not pull in the next tile when the box ends exactly on a tile edge', () => {
    const tiles = coveringTiles({ left: 0.5, top: 0.5, right: 0.75, bottom: 0.75 }, 2)
    expect(tiles).toEqual([{ z: 2, x: 2, y: 2, column: 2 }])
  })

  it('wraps columns across the antimeridian and keeps the unwrapped column', () => {
    // From x = 0.9 to 1.1 at zoom 3 (8 columns): columns 7, 8 → wrapped 7, 0.
    const tiles = coveringTiles({ left: 0.9, top: 0.45, right: 1.1, bottom: 0.55 }, 3)
    const row = tiles.filter((t) => t.y === 3)
    expect(row.map((t) => [t.column, t.x])).toEqual([
      [7, 7],
      [8, 0],
    ])
  })

  it('clamps rows at the Mercator latitude limit', () => {
    const grid = mapGrid({
      bounds: { west: 0, east: 10, north: MAX_LAT, south: 80 },
      map: { width: 64, height: 64 },
    })
    const tiles = coveringTiles(grid.rect, 5, 3)
    expect(Math.min(...tiles.map((t) => t.y))).toBe(0)
  })

  it('grows the cover by a pixel margin', () => {
    const z = 4
    const tileSize = 1 / 2 ** z
    // The box's west edge is exactly a tile edge; one pixel of margin reaches the tile to its west.
    const rect = {
      left: 5 * tileSize,
      top: 5.5 * tileSize,
      right: 5.5 * tileSize,
      bottom: 5.6 * tileSize,
    }
    expect(coveringTiles(rect, z).map((t) => t.x)).toEqual([5])
    expect(coveringTiles(rect, z, 1).map((t) => t.x)).toEqual([4, 5])
  })

  it('returns tiles north to south, then west to east', () => {
    const tiles = coveringTiles({ left: 0.1, top: 0.1, right: 0.4, bottom: 0.4 }, 3)
    const keys = tiles.map((t) => t.y * 100 + t.column)
    expect(keys).toEqual([...keys].sort((a, b) => a - b))
  })
})

describe('planElevationTiles', () => {
  it('needs a single tile for a small 64-tile map', () => {
    // Tiles exactly one zoom-12 pixel wide, aligned to a source tile: 64 px of one tile.
    const z = 12
    const p = sourcePixelSize(z)
    const plan = planElevationTiles(
      box(1000 * 256 * p, 1300 * 256 * p, p, 64, 64),
      TERRARIUM_MAX_ZOOM,
    )
    expect(plan.zoom).toBe(z)
    expect(plan.tiles).toHaveLength(1)
  })

  it('keeps a 4096×4096 map between (4096/256 + 1)² and (2 × 4096/256 + 1)² tiles', () => {
    // Pixels are between half a tile and a whole tile wide, depending on the box's size.
    for (const scale of [1, 1.3, 1.7, 1.99]) {
      const tile = sourcePixelSize(8) * scale
      const plan = planElevationTiles(box(0.1234, 0.2345, tile, 4096, 4096), TERRARIUM_MAX_ZOOM)
      expect(sourcePixelSize(plan.zoom)).toBeLessThanOrEqual(tile)
      expect(plan.tiles.length).toBeGreaterThanOrEqual(16 ** 2)
      expect(plan.tiles.length).toBeLessThanOrEqual(33 ** 2)
    }
  })

  it('adds a margin only at the zoom cap', () => {
    const atCap = planElevationTiles(box(0.5, 0.5, sourcePixelSize(17), 64, 64), TERRARIUM_MAX_ZOOM)
    expect(atCap.zoom).toBe(TERRARIUM_MAX_ZOOM)
    // A box 16 zoom-15 pixels wide, starting on a tile corner: the margin reaches the three
    // tiles to the west, north-west and north.
    expect(atCap.tiles).toHaveLength(4)
  })
})
