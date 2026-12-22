import { describe, expect, it } from 'vitest'
import type { TownEstimate } from '../towns/sources/overpass'
import { needsQuestion, offersLighterTowns, scenarioEstimate } from './size'

const towns = (buildingMegabytes: number): TownEstimate => ({
  buildingCells: [],
  landUseCells: [],
  buildingCounts: new Map(),
  landUseCounts: new Map(),
  buildingCachedMegabytes: 0,
  landUseCachedMegabytes: 0,
  buildings: 0,
  landUseAreas: 0,
  buildingMegabytes,
  landUseMegabytes: 0,
})
const none = { roads: 0, water: 0, forests: 0, zones: 0, green: 0, industries: 0 }

describe('the size check', () => {
  it('estimates each feature and adds them up with the buildings', () => {
    const e = scenarioEstimate(
      {
        roads: 10_000,
        water: 11_000,
        forests: 10_000,
        zones: 1000,
        green: 500,
        industries: 2000,
      },
      towns(30),
    )
    expect(e.roadsMegabytes).toBeCloseTo(10)
    expect(e.waterMegabytes).toBeCloseTo(28.6)
    expect(e.forestsMegabytes).toBeCloseTo(20)
    expect(e.zonesMegabytes).toBeCloseTo(3.8)
    expect(e.greenMegabytes).toBeCloseTo(1.9)
    expect(e.industriesMegabytes).toBeCloseTo(4.4)
    expect(e.totalMegabytes).toBeCloseTo(10 + 28.6 + 20 + 3.8 + 1.9 + 4.4 + 30)
    expect(needsQuestion(e)).toBe(false)
    expect(offersLighterTowns(e)).toBe(false)
    expect(e.cachedMegabytes).toBe(0)
  })

  it('counts what the cache holds apart, and asks only about the rest', () => {
    const cached = { ...none, forests: 300e6, green: 2e6 }
    const e = scenarioEstimate(
      { ...none, roads: 1000 },
      { ...towns(5), buildingCachedMegabytes: 50 },
      cached,
    )
    expect(e.cachedMegabytes).toBeCloseTo(352)
    expect(e.cachedByDownload).toEqual({
      roads: 0,
      water: 0,
      forests: 300,
      zones: 0,
      green: 2,
      industries: 0,
    })
    expect(e.totalMegabytes).toBeCloseTo(1 + 5)
    expect(needsQuestion(e)).toBe(false)
  })

  it('asks over 100 MB, offering lighter towns when buildings are most of it', () => {
    const buildings = scenarioEstimate(none, towns(150))
    expect(needsQuestion(buildings)).toBe(true)
    expect(offersLighterTowns(buildings)).toBe(true)
    const forests = scenarioEstimate({ ...none, forests: 100_000 }, towns(20))
    expect(needsQuestion(forests)).toBe(true)
    expect(offersLighterTowns(forests)).toBe(false)
    expect(offersLighterTowns(scenarioEstimate({ ...none, forests: 100_000 }, null))).toBe(false)
  })
})
