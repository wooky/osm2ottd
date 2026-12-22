import { describe, expect, it } from 'vitest'
import {
  cellAt,
  cellBounds,
  cellLevel,
  cellName,
  cellsCovering,
  children,
  parent,
  parseCellName,
  wrapLon,
  type Cell,
} from './cells'
import { FINEST_BOX_LEVEL } from './tuning'

const box = (south: number, west: number, north: number, east: number) => ({
  south,
  west,
  north,
  east,
})

describe('cell names', () => {
  it('names a level-0 cell by its south-west corner', () => {
    expect(cellName({ level: 0, i: 52, j: 5 })).toBe('52,5/')
    expect(cellName({ level: 0, i: -34, j: -59 })).toBe('-34,-59/')
  })

  it('adds a quadrant digit per level', () => {
    // 52.9°N 5.1°E: the north half of 52°, the west half of 5°, ...
    const cell = cellAt(2, 52.9, 5.1)
    expect(cell).toEqual({ level: 2, i: 211, j: 20 })
    expect(cellName(cell)).toBe('52,5/00')
    expect(cellName(cellAt(2, 52.1, 5.9))).toBe('52,5/33')
    expect(cellName(cellAt(2, 52.6, 5.3))).toBe('52,5/03')
  })

  it('names cells south and west of zero', () => {
    const cell = cellAt(3, -0.01, -0.01)
    expect(cellName(cell)).toBe('-1,-1/111')
    expect(parseCellName('-1,-1/111')).toEqual(cell)
  })

  it('reads back every name it writes', () => {
    const cells: Cell[] = [
      { level: 0, i: 0, j: 0 },
      { level: 4, i: 845, j: 81 },
      { level: 7, i: -3000, j: -23000 },
      { level: 6, i: 5443, j: -11520 },
    ]
    for (const c of cells) expect(parseCellName(cellName(c))).toEqual(c)
  })

  it('rejects names that are not cells', () => {
    expect(() => parseCellName('52,5')).toThrow()
    expect(() => parseCellName('52,5/4')).toThrow()
    expect(() => parseCellName('a,5/0')).toThrow()
  })

  it("makes a cell's name a prefix of exactly the cells inside it", () => {
    const outer = cellAt(1, 52.3, 5.3)
    const name = cellName(outer)
    for (const lat of [52.01, 52.2, 52.3, 52.49, 52.6, 52.99]) {
      for (const lon of [5.01, 5.2, 5.49, 5.6]) {
        const inner = cellName(cellAt(6, lat, lon))
        const inside = lat >= 52 && lat < 52.5 && lon >= 5 && lon < 5.5
        expect(inner.startsWith(name)).toBe(inside)
      }
    }
    // A neighbouring level-0 cell whose name starts with the same characters.
    expect(cellName(cellAt(1, 52.2, 50.2)).startsWith(cellName(cellAt(0, 52.2, 5.2)))).toBe(false)
  })
})

describe('parents and children', () => {
  it('tiles a cell exactly with its four children, in quadrant order', () => {
    const cell: Cell = { level: 3, i: 421, j: 41 }
    const b = cellBounds(cell)
    const kids = children(cell)
    expect(kids.map((k) => cellName(k))).toEqual(
      ['0', '1', '2', '3'].map((d) => cellName(cell) + d),
    )
    const area = kids
      .map(cellBounds)
      .reduce((sum, k) => sum + (k.north - k.south) * (k.east - k.west), 0)
    expect(area).toBeCloseTo((b.north - b.south) * (b.east - b.west), 12)
    for (const k of kids.map(cellBounds)) {
      expect(k.south).toBeGreaterThanOrEqual(b.south)
      expect(k.north).toBeLessThanOrEqual(b.north)
      expect(k.west).toBeGreaterThanOrEqual(b.west)
      expect(k.east).toBeLessThanOrEqual(b.east)
    }
    for (const k of kids) expect(parent(k)).toEqual(cell)
  })

  it('has no parent above level 0, also for negative cells', () => {
    expect(parent({ level: 0, i: 3, j: 4 })).toBeNull()
    expect(parent({ level: 1, i: -1, j: -3 })).toEqual({ level: 0, i: -1, j: -2 })
  })
})

describe('cellAt', () => {
  it('puts every point in exactly one cell of each level, edges going north and east', () => {
    for (let level = 0; level <= 7; level++) {
      const s = 2 ** -level
      for (const [lat, lon] of [
        [52.25, 5.5],
        [0, 0],
        [-33.875, -58.125],
        [10 * s, -7 * s],
      ]) {
        const c = cellAt(level, lat, lon)
        const b = cellBounds(c)
        expect(lat).toBeGreaterThanOrEqual(b.south)
        expect(lat).toBeLessThan(b.north)
        expect(lon).toBeGreaterThanOrEqual(b.west)
        expect(lon).toBeLessThan(b.east)
      }
    }
  })

  it('wraps longitudes to [-180, 180)', () => {
    expect(wrapLon(180)).toBe(-180)
    expect(wrapLon(190)).toBe(-170)
    expect(wrapLon(-190)).toBe(170)
    expect(wrapLon(5)).toBe(5)
    expect(cellAt(0, 10, 180)).toEqual({ level: 0, i: 10, j: -180 })
    expect(cellAt(0, 10, 365.5)).toEqual({ level: 0, i: 10, j: 5 })
  })
})

describe('cellLevel', () => {
  it('picks cells of at most half the shorter side', () => {
    // A 40 km box in the Netherlands: 0.36° high, 0.59° wide.
    expect(cellLevel(box(52, 5, 52.36, 5.59), 1)).toBe(3) // 0.125° ≤ 0.18°
    // A 10 km box.
    expect(cellLevel(box(52, 5, 52.09, 5.15), 1)).toBe(5) // 1/32° ≤ 0.045°
  })

  it('takes a side exactly half the shorter side', () => {
    expect(cellLevel(box(0, 0, 0.5, 1), 0)).toBe(2)
  })

  it('stops at the coarsest level for large boxes', () => {
    expect(cellLevel(box(40, 0, 44, 6), 1)).toBe(1)
    expect(cellLevel(box(40, 0, 44, 6), 0)).toBe(0)
    expect(cellLevel(box(40, 0, 44, 6), 4)).toBe(4)
  })

  it('stops at the finest box level for tiny boxes', () => {
    expect(cellLevel(box(52, 5, 52.001, 5.001), 1)).toBe(FINEST_BOX_LEVEL)
  })

  it('uses unwrapped longitudes across the antimeridian', () => {
    expect(cellLevel(box(-17, 179.8, -16.6, 180.4), 1)).toBe(3)
  })
})

describe('cellsCovering', () => {
  const names = (cells: Cell[]) => cells.map(cellName)

  it('lists the cells meeting a box, in name order, each once', () => {
    const cells = cellsCovering(box(52.1, 5.1, 52.4, 5.6), 2)
    expect(names(cells)).toEqual(
      ['52,5/20', '52,5/21', '52,5/22', '52,5/23', '52,5/30', '52,5/32'].sort(),
    )
    expect(names(cells)).toEqual([...names(cells)].sort())
  })

  it('covers the whole box', () => {
    const b = box(51.93, 4.71, 52.27, 5.33)
    const cells = cellsCovering(b, 4)
    const names4 = new Set(names(cells))
    for (let lat = b.south; lat <= b.north; lat += 0.01) {
      for (let lon = b.west; lon <= b.east; lon += 0.01) {
        expect(names4.has(cellName(cellAt(4, lat, lon)))).toBe(true)
      }
    }
    expect(names4.has(cellName(cellAt(4, b.north, b.east)))).toBe(true)
  })

  it('includes the cells on a box edge that falls on a cell edge', () => {
    // The box's north and east edges are on cell edges; points there are in the next cells.
    const cells = cellsCovering(box(52, 5, 52.5, 5.5), 1)
    expect(names(cells)).toEqual(['52,5/0', '52,5/1', '52,5/2', '52,5/3'])
  })

  it('splits a box across the antimeridian into both sides', () => {
    const cells = cellsCovering(box(-17, 179.6, -16.6, 180.4), 1)
    const js = [...new Set(cells.map((c) => c.j))].sort((a, b) => a - b)
    expect(js).toEqual([-360, 359])
    for (const c of cells) {
      const b = cellBounds(c)
      expect(b.west).toBeGreaterThanOrEqual(-180)
      expect(b.east).toBeLessThanOrEqual(180)
    }
  })

  it('covers a box entirely east of 180 in its wrapped cells', () => {
    const cells = cellsCovering(box(10, 185.1, 10.2, 185.3), 2)
    expect(names(cells)).toEqual(['10,-175/22', '10,-175/23'])
  })

  it('clamps latitudes to the Mercator limit', () => {
    const cells = cellsCovering(box(84.9, 10, 89, 10.4), 1)
    expect(Math.max(...cells.map((c) => cellBounds(c).south))).toBeLessThan(85.06)
    expect(cells.every((c) => cellBounds(c).north <= 85.5)).toBe(true)
  })
})
