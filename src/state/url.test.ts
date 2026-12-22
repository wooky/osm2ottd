import { describe, expect, it } from 'vitest'
import { MAX_LAT } from '../geo/mercator'
import { defaultFeatures } from './features'
import {
  decodeBox,
  decodeCoastlines,
  decodeStartYear,
  decodeFeatures,
  decodeSelection,
  decodeSize,
  encodeSelection,
  type SelectionSnapshot,
} from './url'

const snapshot = (overrides: Partial<SelectionSnapshot> = {}): SelectionSnapshot => ({
  bounds: { north: 52.123456789, south: 51.5, east: 5.25, west: 4.0 },
  width: 512,
  height: 256,
  features: defaultFeatures(),
  accurateCoastlines: false,
  startYear: 1950,
  orientation: 0,
  climate: 'temperate',
  snowCoverage: 40,
  ...overrides,
})

describe('encodeSelection', () => {
  it('writes the box, size, features and sub-options', () => {
    const features = defaultFeatures()
    features.forests.enabled = true
    features.towns.options.includeVillages = true
    const params = encodeSelection(snapshot({ features }))
    expect(params.get('box')).toBe('4,51.5,5.25,52.12346')
    expect(params.get('size')).toBe('512x256')
    expect(params.get('features')).toBe('towns,roads,water,forests')
    expect(params.get('detail')).toBe('towns.includeVillages')
    expect(params.get('coastlines')).toBe('fast')
  })

  it('writes and reads back Industries', () => {
    const features = defaultFeatures()
    features.industries.enabled = true
    const params = encodeSelection(snapshot({ features }))
    expect(params.get('features')).toBe('towns,roads,water,industries')
    expect(decodeSelection(params).features?.industries.enabled).toBe(true)
  })

  it('writes the coastline choice', () => {
    expect(encodeSelection(snapshot({ accurateCoastlines: true })).get('coastlines')).toBe(
      'accurate',
    )
  })

  it('writes empty lists when nothing is enabled', () => {
    const features = defaultFeatures()
    for (const f of Object.values(features)) f.enabled = false
    const params = encodeSelection(snapshot({ features }))
    expect(params.get('features')).toBe('')
    expect(params.get('detail')).toBe('')
  })

  it('leaves out the box before it is placed', () => {
    expect(encodeSelection(snapshot({ bounds: null })).has('box')).toBe(false)
  })

  it('keeps unrelated parameters and replaces its own', () => {
    const params = encodeSelection(snapshot(), new URLSearchParams('lang=nl&size=64x64&box=1'))
    expect(params.get('lang')).toBe('nl')
    expect(params.getAll('size')).toEqual(['512x256'])
  })

  it('normalizes a box across the antimeridian so that only east passes 180', () => {
    const params = encodeSelection(
      snapshot({ bounds: { north: 10, south: -10, east: 550, west: 530 } }),
    )
    expect(params.get('box')).toBe('170,-10,190,10')
  })
})

describe('climate and snow coverage', () => {
  it('leaves out the defaults', () => {
    const params = encodeSelection(snapshot())
    for (const p of ['turn', 'climate', 'snow']) expect(params.has(p)).toBe(false)
  })

  it('round-trips the climate and snow coverage', () => {
    const params = encodeSelection(snapshot({ climate: 'arctic', snowCoverage: 70 }))
    expect(params.get('climate')).toBe('arctic')
    expect(params.get('snow')).toBe('70')
    const restored = decodeSelection(params)
    expect([restored.climate, restored.snowCoverage]).toEqual(['arctic', 70])
  })

  it('ignores unknown climates and coverages that are not 0 to 100 in steps of 10', () => {
    for (const v of ['arctic2', 'Arctic', '', 'temperate ']) {
      expect(decodeSelection(new URLSearchParams(`climate=${v}`)).climate).toBeUndefined()
    }
    for (const v of ['45', '110', '-10', '40.0', 'x', '']) {
      expect(decodeSelection(new URLSearchParams(`snow=${v}`)).snowCoverage).toBeUndefined()
    }
    expect(decodeSelection(new URLSearchParams('snow=0')).snowCoverage).toBe(0)
  })

  it('removes its own old parameters', () => {
    const old = new URLSearchParams('climate=tropic&snow=80&turn=3')
    const params = encodeSelection(snapshot(), old)
    for (const p of ['turn', 'climate', 'snow']) expect(params.has(p)).toBe(false)
  })
})

describe('turn', () => {
  it('round-trips the orientation, ignoring anything but 0 to 3', () => {
    const params = encodeSelection(snapshot({ orientation: 2 }))
    expect(params.get('turn')).toBe('2')
    expect(decodeSelection(params).orientation).toBe(2)
    for (const v of ['4', '-1', '1.5', 'x', '']) {
      expect(decodeSelection(new URLSearchParams(`turn=${v}`)).orientation).toBeUndefined()
    }
  })
})

describe('ottd', () => {
  it('is no longer written, and ignored in old links', () => {
    expect(encodeSelection(snapshot()).has('ottd')).toBe(false)
    expect(decodeSelection(new URLSearchParams('ottd=15&year=1960'))).toEqual({ startYear: 1960 })
  })
})

describe('decodeStartYear', () => {
  it("reads whole years in OpenTTD's range and ignores anything else", () => {
    expect(decodeStartYear('1950')).toBe(1950)
    expect(decodeStartYear('0')).toBe(0)
    expect(decodeStartYear('5000000')).toBe(5000000)
    for (const v of ['5000001', '-1', '1950.5', '19x', '', null]) {
      expect(decodeStartYear(v)).toBeUndefined()
    }
  })

  it('round-trips through the URL', () => {
    const params = encodeSelection(snapshot({ startYear: 1925 }))
    expect(params.get('year')).toBe('1925')
    expect(decodeSelection(params).startYear).toBe(1925)
    expect(decodeSelection(new URLSearchParams('')).startYear).toBeUndefined()
  })
})

describe('decodeCoastlines', () => {
  it('reads accurate and fast and ignores anything else', () => {
    expect(decodeCoastlines('accurate')).toBe(true)
    expect(decodeCoastlines('fast')).toBe(false)
    expect(decodeCoastlines('yes')).toBeUndefined()
    expect(decodeCoastlines(null)).toBeUndefined()
  })

  it('round-trips through decodeSelection', () => {
    const params = encodeSelection(snapshot({ accurateCoastlines: true }))
    expect(decodeSelection(params).accurateCoastlines).toBe(true)
    expect(decodeSelection(new URLSearchParams('')).accurateCoastlines).toBeUndefined()
  })
})

describe('decodeBox', () => {
  it('reads a valid box', () => {
    expect(decodeBox('4,51.5,5.25,52.1')).toEqual({ west: 4, south: 51.5, east: 5.25, north: 52.1 })
  })

  it('clamps latitudes to the Mercator limit', () => {
    expect(decodeBox('0,-90,10,90')).toEqual({ west: 0, south: -MAX_LAT, east: 10, north: MAX_LAT })
  })

  it.each([
    null,
    '',
    '1,2,3',
    '1,2,3,4,5',
    '1,,3,4',
    'a,b,c,d',
    '0,10,10,5', // south above north
    '10,0,5,5', // west east of east
    '0,0,400,5', // wider than the world
    '0,0,Infinity,5',
  ])('rejects %s', (value) => {
    expect(decodeBox(value)).toBeUndefined()
  })
})

describe('decodeSize', () => {
  it('reads OpenTTD map sizes', () => {
    expect(decodeSize('4096x64')).toEqual({ width: 4096, height: 64 })
  })

  it.each([null, '', '512', '500x256', '8192x256', '512x256x2', ' 512x256'])(
    'rejects %s',
    (value) => {
      expect(decodeSize(value)).toBeUndefined()
    },
  )
})

describe('decodeFeatures', () => {
  it('uses defaults when neither parameter is present', () => {
    expect(decodeFeatures(null, null)).toBeUndefined()
  })

  it('enables exactly the listed features, ignoring unknown ones', () => {
    const f = decodeFeatures('forests, railways,,water', null)!
    expect(f.forests.enabled).toBe(true)
    expect(f.water.enabled).toBe(true)
    expect(f.towns.enabled).toBe(false)
    expect(f.roads.enabled).toBe(false)
    expect(f.towns.options.includeVillages).toBe(false)
  })

  it('turns off everything for an empty list', () => {
    const f = decodeFeatures('', '')!
    expect(Object.values(f).some((s) => s.enabled)).toBe(false)
  })

  it('sets sub-options, ignoring unknown ones', () => {
    const f = decodeFeatures(null, 'towns.includeVillages,towns.capitals,roads')!
    expect(f.towns.options).toEqual({ includeVillages: true, englishNames: false })
    expect(f.roads.options.includeSecondary).toBe(false)
    expect(f.towns.enabled).toBe(true) // features param absent → default
  })
})

describe('decodeSelection', () => {
  it('round-trips an encoded selection', () => {
    const s = snapshot()
    const back = decodeSelection(encodeSelection(s))
    expect(back.width).toBe(512)
    expect(back.height).toBe(256)
    expect(back.features).toEqual(s.features)
    expect(back.bounds!.north).toBeCloseTo(s.bounds!.north, 5)
    expect(back.bounds!.west).toBeCloseTo(s.bounds!.west, 5)
  })

  it('keeps the valid parts of a partly broken URL', () => {
    const back = decodeSelection(new URLSearchParams('box=oops&size=1024x1024'))
    expect(back).toEqual({ width: 1024, height: 1024 })
  })

  it('returns nothing for an empty query', () => {
    expect(decodeSelection(new URLSearchParams())).toEqual({})
  })
})
