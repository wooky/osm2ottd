import { describe, expect, it } from 'vitest'
import { defaultFeatures } from '../state/features'
import type { SelectionSnapshot } from '../state/url'
import { buildGenerateRequest, requestProblem } from './request'

const snapshot = (overrides: Partial<SelectionSnapshot> = {}): SelectionSnapshot => ({
  bounds: { north: 52.1, south: 51.5, east: 5.25, west: 4 },
  width: 512,
  height: 256,
  features: defaultFeatures(),
  accurateCoastlines: false,
  openttd: 15,
  startYear: 1950,
  ...overrides,
})

describe('buildGenerateRequest', () => {
  it('describes the area, map size and enabled features', () => {
    expect(buildGenerateRequest(snapshot())).toEqual({
      version: 1,
      bounds: { north: 52.1, south: 51.5, east: 5.25, west: 4 },
      projection: 'EPSG:3857',
      map: { width: 512, height: 256 },
      features: {
        towns: { includeVillages: false, englishNames: false },
        roads: { includeSecondary: false },
        water: {},
      },
      accurateCoastlines: false,
      openttd: 15,
      startYear: 1950,
    })
  })

  it('carries the OpenTTD version', () => {
    expect(buildGenerateRequest(snapshot({ openttd: 16 })).openttd).toBe(16)
  })

  it('carries the start year', () => {
    expect(buildGenerateRequest(snapshot({ startYear: 1925 })).startYear).toBe(1925)
  })

  it('carries the coastline choice', () => {
    expect(buildGenerateRequest(snapshot({ accurateCoastlines: true })).accurateCoastlines).toBe(
      true,
    )
  })

  it('includes sub-options and leaves out disabled features', () => {
    const features = defaultFeatures()
    features.towns.options.includeVillages = true
    features.roads.enabled = false
    features.forests.enabled = true
    expect(buildGenerateRequest(snapshot({ features })).features).toEqual({
      towns: { includeVillages: true, englishNames: false },
      water: {},
      forests: {},
    })
  })

  it('normalizes longitudes, keeping boxes across the antimeridian whole', () => {
    const bounds = { north: 10, south: -10, east: 550, west: 530 }
    expect(buildGenerateRequest(snapshot({ bounds })).bounds).toEqual({
      north: 10,
      south: -10,
      west: 170,
      east: 190,
    })
  })

  it('does not share objects with the selection', () => {
    const s = snapshot()
    const request = buildGenerateRequest(s)
    request.features.towns!.includeVillages = true
    expect(s.features.towns.options.includeVillages).toBe(false)
  })

  it('refuses a selection without a box', () => {
    const s = snapshot({ bounds: null })
    expect(requestProblem(s)).toMatch(/Place the selection box/)
    expect(() => buildGenerateRequest(s)).toThrow(/Place the selection box/)
  })

  it('accepts a selection with a box', () => {
    expect(requestProblem(snapshot())).toBeNull()
  })
})
