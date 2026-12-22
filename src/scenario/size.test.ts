import { describe, expect, it } from 'vitest'
import type { TownEstimate } from '../towns/sources/overpass'
import { largeWaterShare, needsQuestion, offersLighterTowns, scenarioEstimate } from './size'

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
const none = { roads: 0, waterAreas: 0, riverLines: 0, forests: 0, zones: 0, industries: 0 }

describe('the size check', () => {
  it('downloads more of the water areas on smaller tiles', () => {
    expect(largeWaterShare(200)).toBe(0.18)
    expect(largeWaterShare(156)).toBeCloseTo(0.18)
    expect(largeWaterShare(20)).toBeCloseTo(0.75)
    expect(largeWaterShare(5)).toBe(0.75)
    expect(largeWaterShare(88)).toBeCloseTo((0.18 + 0.75) / 2)
  })

  it('estimates each feature and adds them up with the buildings', () => {
    const e = scenarioEstimate(
      {
        roads: 10_000,
        waterAreas: 10_000,
        riverLines: 1000,
        forests: 10_000,
        zones: 1000,
        industries: 2000,
      },
      towns(30),
      156,
    )
    expect(e.roadsMegabytes).toBeCloseTo(9.3)
    expect(e.waterMegabytes).toBeCloseTo(1.6 + 0.18 * 33 + 1.2)
    expect(e.forestsMegabytes).toBeCloseTo(17)
    expect(e.zonesMegabytes).toBeCloseTo(1.7)
    expect(e.industriesMegabytes).toBeCloseTo(4)
    expect(e.totalMegabytes).toBeCloseTo(9.3 + e.waterMegabytes + 17 + 1.7 + 4 + 30)
    expect(needsQuestion(e)).toBe(false)
    expect(offersLighterTowns(e)).toBe(false)
  })

  it('asks over 100 MB, offering lighter towns when buildings are most of it', () => {
    const buildings = scenarioEstimate(none, towns(150), 39)
    expect(needsQuestion(buildings)).toBe(true)
    expect(offersLighterTowns(buildings)).toBe(true)
    const forests = scenarioEstimate({ ...none, forests: 100_000 }, towns(20), 39)
    expect(needsQuestion(forests)).toBe(true)
    expect(offersLighterTowns(forests)).toBe(false)
    expect(offersLighterTowns(scenarioEstimate({ ...none, forests: 100_000 }, null, 39))).toBe(
      false,
    )
  })
})
