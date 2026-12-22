import { describe, expect, it } from 'vitest'
import { CLIMATES } from '../state/climate'
import { cargoSlot, INVALID_CARGO } from './cargo'
import {
  climateIndustries,
  INDUSTRY_GFX_COUNT,
  INDUSTRY_TYPES,
  industryType,
  refusedSlopes,
  SLOPE_STEEP,
  WATER_CHECK_GFX,
} from './industryTypes'

describe('industry types', () => {
  it('numbers the 37 types in OpenTTD’s order', () => {
    expect(INDUSTRY_TYPES.map((t) => t.id)).toEqual([...Array(37).keys()])
    expect(industryType('coal_mine').id).toBe(0)
    expect(industryType('farm').id).toBe(9)
    expect(industryType('farm_2').id).toBe(24)
    expect(industryType('toy_shop').id).toBe(30)
    expect(() => industryType('quarry')).toThrow()
  })

  it('gives each climate its own industries', () => {
    expect(industryType('coal_mine').climates).toEqual(['temperate', 'arctic'])
    expect(industryType('water_tower').climates).toEqual(['tropic'])
    expect(industryType('oil_refinery').climates).toEqual(['temperate', 'arctic', 'tropic'])
    expect(climateIndustries('temperate')).toHaveLength(12)
    expect(climateIndustries('arctic')).toHaveLength(11)
    expect(climateIndustries('tropic')).toHaveLength(13)
    expect(climateIndustries('toyland')).toHaveLength(11)
  })

  it('keeps the placement checks and town behaviours', () => {
    expect(industryType('forest').check).toBe('forest')
    expect(industryType('lumber_mill').check).toBe('lumbermill')
    expect(industryType('water_supply').check).toBe('water')
    expect(industryType('oil_rig').behaviours).toContain('BuiltOnWater')
    expect(industryType('bank').behaviours).toContain('Town1200More')
    expect(industryType('bank_tropic_arctic').behaviours).toContain('OnlyInTown')
    expect(industryType('toy_shop').behaviours).toContain('OnlyNearTown')
  })

  it('has layouts of distinct tiles, with the oil rig’s water checks the only other entries', () => {
    for (const type of INDUSTRY_TYPES) {
      expect(type.layouts.length).toBeGreaterThan(0)
      for (const layout of type.layouts) {
        const tiles = layout.filter(([, , gfx]) => gfx !== WATER_CHECK_GFX)
        expect(tiles.length).toBeGreaterThan(0)
        expect(new Set(layout.map(([x, y]) => `${x},${y}`)).size).toBe(layout.length)
        for (const [x, y, gfx] of tiles) {
          expect(x).toBeGreaterThanOrEqual(0)
          expect(y).toBeGreaterThanOrEqual(0)
          expect(gfx).toBeLessThan(INDUSTRY_GFX_COUNT)
        }
        if (tiles.length !== layout.length) expect(type.name).toBe('oil_rig')
      }
    }
  })

  it('has a cargo slot for every cargo in every climate of the type', () => {
    for (const type of INDUSTRY_TYPES) {
      for (const climate of type.climates) {
        for (const cargo of [...type.produced.map((p) => p.cargo), ...type.accepted]) {
          expect(cargoSlot(climate, cargo), `${type.name} in ${climate}`).not.toBe(INVALID_CARGO)
        }
      }
    }
  })

  it('stands every tile on flat land except the banks', () => {
    const sloped = [...Array(INDUSTRY_GFX_COUNT).keys()].filter(
      (gfx) => refusedSlopes(gfx) !== SLOPE_STEEP,
    )
    expect(sloped).toEqual([58, 59, 89, 90])
    const banks = ['bank', 'bank_tropic_arctic'].flatMap((n) =>
      industryType(n)
        .layouts.flat()
        .map(([, , gfx]) => gfx),
    )
    expect(banks.sort()).toEqual(sloped)
  })
})

describe('cargo slots', () => {
  it('finds a cargo’s slot in the climate', () => {
    expect(cargoSlot('temperate', 'COAL')).toBe(1)
    expect(cargoSlot('tropic', 'RUBR')).toBe(1)
    expect(cargoSlot('tropic', 'WOOD')).toBe(7)
    expect(cargoSlot('arctic', 'IORE')).toBe(INVALID_CARGO)
    expect(cargoSlot('tropic', 'COAL')).toBe(INVALID_CARGO)
  })

  it('resolves a mixed cargo type to the first label the climate has', () => {
    const grain = ['GRAI', 'WHEA', 'MAIZ']
    expect(CLIMATES.map((c) => cargoSlot(c, grain))).toEqual([6, 6, 6, INVALID_CARGO])
    const valuables = ['VALU', 'GOLD', 'DIAM']
    expect(CLIMATES.map((c) => cargoSlot(c, valuables))).toEqual([10, 10, 10, INVALID_CARGO])
    expect(cargoSlot('tropic', ['LVST', 'FRUT'])).toBe(4)
  })
})
