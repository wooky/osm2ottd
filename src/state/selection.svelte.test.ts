import { describe, expect, it } from 'vitest'
import { toMercator, type Bounds } from '../geo/mercator'
import { defaultFeatures } from './features'
import { Selection } from './selection.svelte'

const view: Bounds = { north: 60, south: 35, east: 30, west: -10 }
const aspectOf = (b: Bounds) => {
  const r = toMercator(b)
  return (r.right - r.left) / (r.bottom - r.top)
}

describe('Selection', () => {
  it('starts with OpenTTD defaults and no box', () => {
    const s = new Selection()
    expect(s.bounds).toBeNull()
    expect(s.size).toBeNull()
    expect([s.width, s.height]).toEqual([256, 256])
    expect(s.display.grid).toBe(true)
    expect(s.features.towns.enabled).toBe(true)
    expect(s.features.roads.enabled).toBe(true)
    expect(s.features.water.enabled).toBe(true)
    expect(s.features.forests.enabled).toBe(false)
  })

  it('places the box once', () => {
    const s = new Selection()
    s.initialize(view)
    const first = s.bounds
    expect(first).not.toBeNull()
    s.initialize({ north: 10, south: 0, east: 10, west: 0 })
    expect(s.bounds).toBe(first)
    expect(s.size?.metresPerTile).toBeGreaterThan(0)
  })

  it('re-places the box in a new view on request', () => {
    const s = new Selection()
    s.initialize(view)
    const first = s.bounds
    s.placeIn({ north: 10, south: 0, east: 10, west: 0 })
    expect(s.bounds).not.toEqual(first)
    expect(s.bounds!.north).toBeLessThan(10)
    expect(s.bounds!.west).toBeGreaterThan(0)
  })

  it('reshapes the box when dimensions change', () => {
    const s = new Selection()
    s.initialize(view)
    s.setDimensions(1024, 256)
    expect(s.aspect).toBe(4)
    expect(aspectOf(s.bounds!)).toBeCloseTo(4, 9)
  })

  it('keeps the aspect when resizing and the size when moving', () => {
    const s = new Selection()
    s.setDimensions(512, 256)
    s.initialize(view)
    s.resize('se', { lat: 20, lng: 40 })
    expect(aspectOf(s.bounds!)).toBeCloseTo(2, 9)
    const before = toMercator(s.bounds!)
    s.moveTo({ lat: 0, lng: 100 })
    const after = toMercator(s.bounds!)
    expect(after.right - after.left).toBeCloseTo(before.right - before.left, 12)
  })

  it('ignores moves and resizes before the box is placed', () => {
    const s = new Selection()
    s.moveTo({ lat: 0, lng: 0 })
    s.resize('n', { lat: 0, lng: 0 })
    expect(s.bounds).toBeNull()
  })

  it('restores a selection, reshaping the box to the map size', () => {
    const s = new Selection()
    const features = defaultFeatures()
    features.forests.enabled = true
    s.restore({ bounds: view, width: 1024, height: 256, features })
    expect([s.width, s.height]).toEqual([1024, 256])
    expect(s.features.forests.enabled).toBe(true)
    expect(aspectOf(s.bounds!)).toBeCloseTo(4, 9)
    s.initialize({ north: 1, south: 0, east: 1, west: 0 })
    expect(aspectOf(s.bounds!)).toBeCloseTo(4, 9) // initialize keeps the restored box
  })

  it('keeps defaults for parts that are not restored', () => {
    const s = new Selection()
    s.restore({ width: 64, height: 64 })
    expect(s.accurateCoastlines).toBe(false)
    expect(s.startYear).toBe(1950)
    s.restore({ accurateCoastlines: true, startYear: 2000 })
    expect(s.startYear).toBe(2000)
    expect(s.accurateCoastlines).toBe(true)
    expect(s.bounds).toBeNull()
    expect(s.features).toEqual(defaultFeatures())
  })

  it('takes a plain snapshot', () => {
    const s = new Selection()
    s.initialize(view)
    const snap = s.snapshot
    expect(snap).toEqual({
      bounds: s.bounds,
      width: 256,
      height: 256,
      features: defaultFeatures(),
      accurateCoastlines: false,
      startYear: 1950,
      orientation: 0,
      climate: 'temperate',
      snowCoverage: 40,
    })
    s.toggleFeature('forests')
    expect(snap.features.forests.enabled).toBe(false)
  })

  it('turns the orientation a quarter at a time, and restores it', () => {
    const s = new Selection()
    expect(s.orientation).toBe(0)
    s.rotate()
    expect(s.orientation).toBe(1)
    s.rotate()
    s.rotate()
    s.rotate()
    expect(s.orientation).toBe(0)
    s.restore({ orientation: 3 })
    expect(s.orientation).toBe(3)
    expect(s.snapshot.orientation).toBe(3)
  })

  it('sets every climate, and keeps the snow coverage to its steps', () => {
    const s = new Selection()
    expect([s.climate, s.snowCoverage]).toEqual(['temperate', 40])
    s.setClimate('arctic')
    expect(s.climate).toBe('arctic')
    s.restore({ climate: 'tropic', snowCoverage: 90 })
    expect(s.climate).toBe('tropic')
    expect(s.snowCoverage).toBe(90)
    s.setClimate('toyland')
    expect(s.snapshot.climate).toBe('toyland')
    s.setSnowCoverage(45)
    s.setSnowCoverage(120)
    expect(s.snowCoverage).toBe(90)
    s.setSnowCoverage(0)
    expect(s.snapshot.snowCoverage).toBe(0)
  })

  it('updates features and display options', () => {
    const s = new Selection()
    s.toggleFeature('forests')
    s.setFeatureOption('towns', 'includeVillages', true)
    s.setGrid(false)
    s.setAccurateCoastlines(true)
    s.setStartYear(1930)
    s.setStartYear(-1)
    s.setStartYear(1940.5)
    expect(s.startYear).toBe(1930)
    expect(s.accurateCoastlines).toBe(true)
    expect(s.features.forests.enabled).toBe(true)
    expect(s.features.towns.options.includeVillages).toBe(true)
    expect(s.display.grid).toBe(false)
  })
})
