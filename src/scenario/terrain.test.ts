import { describe, expect, it } from 'vitest'
import { ScenarioMap, TileClass } from './map'
import { seaAndShore } from './terrain'
import { setVoidEdges } from './tiles'

/** A 64 × 64 map at height 1 with the given corners at 0, edges void. */
function mapWithLowCorners(low: (x: number, y: number) => boolean): ScenarioMap {
  const map = new ScenarioMap(64, 64)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) map.height[map.index(x, y)] = low(x, y) ? 0 : 1
  }
  setVoidEdges(map)
  return map
}

const kind = (map: ScenarioMap, x: number, y: number) => {
  const i = map.index(x, y)
  const cls = map.tileClass(i)
  if (cls === TileClass.water) return map.m5[i] === 0x10 ? 'shore' : 'sea'
  return cls === TileClass.clear ? 'land' : String(cls)
}

describe('seaAndShore', () => {
  it('turns a basin at 0 into sea, ringed by shore', () => {
    // Corners 10–20 at 0: tiles 10–19 flat at 0, tiles 9 and 20 sloping down into them.
    const map = mapWithLowCorners((x, y) => x >= 10 && x <= 20 && y >= 10 && y <= 20)
    seaAndShore(map)
    expect(kind(map, 15, 15)).toBe('sea')
    expect(kind(map, 10, 10)).toBe('sea')
    expect(kind(map, 9, 15)).toBe('shore') // inclined, raised on its −x side, next to flat sea
    expect(kind(map, 20, 15)).toBe('shore')
    expect(kind(map, 9, 9)).toBe('shore') // three corners raised, next to sea diagonally
    expect(kind(map, 8, 15)).toBe('land') // height 1
  })

  it('makes a tile with one raised corner shore', () => {
    // Corners (30..31, 30..31) at 0 except (30, 30): tile (30, 30) has only its north corner up.
    const map = mapWithLowCorners(
      (x, y) => x >= 30 && x <= 31 && y >= 30 && y <= 31 && !(x === 30 && y === 30),
    )
    seaAndShore(map)
    expect(map.slope(30, 30).slope).toBe(8)
    expect(kind(map, 30, 30)).toBe('shore')
  })

  it('leaves saddles at 0 as land, since they can never flood', () => {
    // Tile (40, 40): north and south corners at 0, east and west at 1.
    const map = mapWithLowCorners((x, y) => (x === 40 && y === 40) || (x === 41 && y === 41))
    seaAndShore(map)
    expect(map.slope(40, 40)).toEqual({ slope: 4 | 1, z: 0 })
    expect(kind(map, 40, 40)).toBe('land')
  })

  it('treats void edges as flooding neighbours', () => {
    // A slope at 0 against the void column x = 0: tile (1, 20) is inclined, low on its −x side.
    const map = mapWithLowCorners((x, y) => x <= 1 && y >= 18 && y <= 22)
    seaAndShore(map)
    expect(kind(map, 1, 20)).toBe('shore')
  })
})
