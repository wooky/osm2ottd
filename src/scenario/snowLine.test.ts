import { describe, expect, it } from 'vitest'
import { ScenarioMap } from './map'
import { MAX_SNOW_LINE, snowLine } from './snowLine'

/** A 64 × 64 map whose tile `i` has the height `heightOf(i)`. */
function mapOf(heightOf: (i: number) => number): ScenarioMap {
  const map = new ScenarioMap(64, 64)
  for (let i = 0; i < map.size; i++) map.height[i] = heightOf(i)
  return map
}

describe('snowLine', () => {
  // Rows of 8: heights 0 to 7, 512 tiles each, so 3,584 land tiles.
  const steps = mapOf((i) => Math.floor(i / 64 / 8))

  it('keeps the height whose tiles at or above it come closest to the coverage', () => {
    // 40%: goal 1,433; 7 and up hold 512, 6 and up 1,024, 5 and up 1,536 (103 over).
    expect(snowLine(steps, 40)).toBe(5)
    // 30%: goal 1,075; 6 and up is 51 short, 5 and up 461 over.
    expect(snowLine(steps, 30)).toBe(6)
  })

  it('stays between 2 and 253', () => {
    expect(snowLine(steps, 100)).toBe(2) // all the land is at 1 and up
    expect(snowLine(steps, 0)).toBe(MAX_SNOW_LINE) // OpenTTD's own would be 255
    expect(MAX_SNOW_LINE).toBe(253)
  })

  it('keeps the higher height on a tie', () => {
    // 256 sea tiles, 512 at 7, 512 at 6, the rest at 1: 3,840 land, 20% is 768, 256 from both.
    const tie = mapOf((i) => (i < 256 ? 0 : i < 768 ? 7 : i < 1280 ? 6 : 1))
    expect(snowLine(tie, 20)).toBe(7)
  })

  it('counts the void edges and has no snow on a map that is all sea', () => {
    expect(
      snowLine(
        mapOf(() => 0),
        40,
      ),
    ).toBe(MAX_SNOW_LINE)
    // Only the edge ring is high: 252 of 4,096 tiles, all of the land. At 50% the goal, 126, is
    // as far from 0 tiles (at 255) as from 252 (at 9), and the tie keeps 255.
    const ring = mapOf((i) => {
      const [x, y] = [i % 64, Math.floor(i / 64)]
      return x === 0 || y === 0 || x === 63 || y === 63 ? 9 : 0
    })
    expect(snowLine(ring, 100)).toBe(9)
    expect(snowLine(ring, 50)).toBe(MAX_SNOW_LINE)
  })
})
