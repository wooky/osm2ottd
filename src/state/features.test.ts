import { describe, expect, it } from 'vitest'
import { defaultFeatures, FEATURES } from './features'

describe('FEATURES', () => {
  it('has unique ids, and unique option ids within each feature', () => {
    const ids = FEATURES.map((f) => f.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const f of FEATURES) {
      const optionIds = f.options.map((o) => o.id)
      expect(new Set(optionIds).size).toBe(optionIds.length)
    }
  })

  it('does not include railways, which OpenTTD ties to a company', () => {
    expect(FEATURES.map((f) => f.id)).not.toContain('railways')
  })
})

describe('defaultFeatures', () => {
  it('matches the spec defaults', () => {
    const d = defaultFeatures()
    expect(d).toEqual({
      towns: { enabled: true, options: { includeVillages: false, englishNames: false } },
      roads: { enabled: true, options: { includeSecondary: false } },
      water: { enabled: true, options: {} },
      forests: { enabled: false, options: {} },
      industries: { enabled: false, options: {} },
    })
  })

  it('returns a fresh object each time', () => {
    const a = defaultFeatures()
    a.towns.enabled = false
    expect(defaultFeatures().towns.enabled).toBe(true)
  })
})
