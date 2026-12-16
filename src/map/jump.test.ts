import L from 'leaflet'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JUMP_MAX_ZOOM, jumpTo } from './jump'

describe('jumpTo', () => {
  let container: HTMLDivElement
  let map: L.Map

  beforeEach(() => {
    container = document.createElement('div')
    Object.defineProperty(container, 'clientWidth', { value: 800 })
    Object.defineProperty(container, 'clientHeight', { value: 600 })
    document.body.appendChild(container)
    map = L.map(container, { center: [0, 0], zoom: 2 })
  })

  afterEach(() => {
    map.remove()
    container.remove()
  })

  it('shows the place and returns the new view', () => {
    const france = { north: 51.1, south: 41.3, east: 9.6, west: -5.2 }
    const view = jumpTo(map, france)
    expect(view.north).toBeGreaterThanOrEqual(france.north)
    expect(view.south).toBeLessThanOrEqual(france.south)
    expect(view.east).toBeGreaterThanOrEqual(france.east)
    expect(view.west).toBeLessThanOrEqual(france.west)
    expect(map.getBounds().getNorth()).toBeCloseTo(view.north, 9)
  })

  it('does not zoom in past the limit for tiny places', () => {
    jumpTo(map, { north: 48.8584, south: 48.8582, east: 2.2946, west: 2.2944 })
    expect(map.getZoom()).toBe(JUMP_MAX_ZOOM)
  })
})
