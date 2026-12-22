import { describe, expect, it } from 'vitest'
import { INDUSTRY_TYPES } from '../scenario/industryTypes'
import { droppedLine, industriesLine, industryLabel } from './industrySummary'

describe('industryLabel', () => {
  it('names every type for people, one and many', () => {
    expect(industryLabel('coal_mine', 2)).toBe('coal mines')
    expect(industryLabel('oil_refinery', 2)).toBe('oil refineries')
    expect(industryLabel('factory_2', 1)).toBe('factory')
    expect(industryLabel('bank_tropic_arctic', 3)).toBe('banks')
    expect(industryLabel('oil_wells', 1)).toBe('oil wells')
    expect(industryLabel('printing_works', 5)).toBe('printing works')
    expect(industryLabel('water_supply', 2)).toBe('water supplies')
    for (const t of INDUSTRY_TYPES) expect(industryLabel(t.name, 2)).toMatch(/^[a-z ]+$/)
  })
})

describe('industriesLine', () => {
  it('counts the industries and lists the most common types', () => {
    expect(industriesLine({})).toBe('0 industries')
    expect(industriesLine({ farm_2: 1 })).toBe('1 industry: 1 farm')
    expect(industriesLine({ sawmill: 2, coal_mine: 2, forest: 3 })).toBe(
      '7 industries: 3 forests, 2 coal mines, 2 sawmills',
    )
  })
})

describe('droppedLine', () => {
  it('lists only the reasons that left sites out', () => {
    expect(droppedLine({ climate: 0, notAllowed: 0, tooClose: 8, noRoom: 2, noTown: 0 })).toBe(
      '10 sites left out: 8 too close to another of the same type, 2 with no room',
    )
    expect(droppedLine({ climate: 0, notAllowed: 0, tooClose: 0, noRoom: 0, noTown: 5 })).toBeNull()
    expect(droppedLine({ climate: 0, notAllowed: 0, tooClose: 0, noRoom: 1, noTown: 0 })).toBe(
      '1 site left out: 1 with no room',
    )
  })
})
