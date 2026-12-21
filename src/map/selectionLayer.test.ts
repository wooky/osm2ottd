import L from 'leaflet'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { project, toMercator, type Bounds } from '../geo/mercator'
import {
  axesHtml,
  axesPosition,
  boxCenter,
  handlePositions,
  HANDLES,
  minBoxWidth,
  SelectionLayer,
  type SelectionLayerCallbacks,
} from './selectionLayer'

const bounds: Bounds = { north: 20, south: -20, east: 30, west: -30 }

describe('handlePositions', () => {
  it('puts corners on the corners and edge handles on the on-screen midpoints', () => {
    const p = handlePositions(bounds)
    expect(p.ne).toEqual({ lat: 20, lng: 30 })
    expect(p.sw).toEqual({ lat: -20, lng: -30 })
    const c = boxCenter({ north: 70, south: 50, east: 10, west: 0 })
    const r = toMercator({ north: 70, south: 50, east: 10, west: 0 })
    expect(project(c).y).toBeCloseTo((r.top + r.bottom) / 2, 12)
    expect(c.lat).toBeGreaterThan(60) // Mercator stretches the north half of the box
  })
})

describe('axes', () => {
  it('start at the most positive corner', () => {
    expect(axesPosition(bounds, 0)).toEqual({ lat: -20, lng: -30 })
    expect(axesPosition(bounds, 1)).toEqual({ lat: 20, lng: -30 })
    expect(axesPosition(bounds, 2)).toEqual({ lat: 20, lng: 30 })
    expect(axesPosition(bounds, 3)).toEqual({ lat: -20, lng: 30 })
  })

  it('point x and y in their directions on screen', () => {
    const el = document.createElement('div')
    el.innerHTML = axesHtml(1)
    const x = el.querySelector('[data-axis="x"]')!
    const y = el.querySelector('[data-axis="y"]')!
    expect(x.getAttribute('data-direction')).toBe('north')
    expect(y.getAttribute('data-direction')).toBe('west')
    // Screen y grows downward: north is up, west is left.
    expect(Number(x.querySelector('text')!.getAttribute('y'))).toBeLessThan(0)
    expect(Number(y.querySelector('text')!.getAttribute('x'))).toBeLessThan(0)
    // Browsers draw nothing in a zero-sized SVG.
    const svg = el.querySelector('svg')!
    expect(Number(svg.getAttribute('width'))).toBeGreaterThan(0)
    expect(Number(svg.getAttribute('height'))).toBeGreaterThan(0)
    expect(x.textContent).toBe('x')
    expect(y.textContent).toBe('y')
  })
})

describe('minBoxWidth', () => {
  it('keeps the shorter side at the minimum pixel size', () => {
    // At zoom 0 the world is 256 px wide.
    expect(minBoxWidth(0, 1, 16)).toBeCloseTo(16 / 256, 12)
    expect(minBoxWidth(0, 4, 16)).toBeCloseTo((16 * 4) / 256, 12)
    expect(minBoxWidth(0, 0.25, 16)).toBeCloseTo(16 / 256, 12)
    expect(minBoxWidth(1, 1, 16)).toBeCloseTo(16 / 512, 12)
  })
})

describe('SelectionLayer', () => {
  let container: HTMLDivElement
  let map: L.Map
  let callbacks: SelectionLayerCallbacks
  let layer: SelectionLayer

  beforeEach(() => {
    container = document.createElement('div')
    // jsdom has no layout; Leaflet reads the map size from these.
    Object.defineProperty(container, 'clientWidth', { value: 800 })
    Object.defineProperty(container, 'clientHeight', { value: 600 })
    document.body.appendChild(container)
    map = L.map(container, { center: [0, 0], zoom: 3 })
    callbacks = { onMove: vi.fn(), onResize: vi.fn() }
    layer = new SelectionLayer(map, callbacks)
    layer.update({ bounds, tilesWide: 256, tilesHigh: 256, grid: true, orientation: 0 })
  })

  afterEach(() => {
    layer.remove()
    map.remove()
    container.remove()
  })

  /** Where the arrows' marker sits. */
  const layerLatLng = () => {
    let found: L.LatLng | undefined
    map.eachLayer((l) => {
      if (l instanceof L.Marker && l.getElement()?.classList.contains('selection-axes')) {
        found = l.getLatLng()
      }
    })
    return found!
  }
  const pointAt = (lat: number, lng: number) => map.latLngToContainerPoint([lat, lng])
  const fire = (el: Element, type: string, x: number, y: number) =>
    el.dispatchEvent(
      new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, button: 0, bubbles: true }),
    )

  it('draws the box, eight handles and the size label', () => {
    expect(container.querySelectorAll('.selection-box')).toHaveLength(1)
    expect(container.querySelectorAll('.selection-handle')).toHaveLength(HANDLES.length)
    expect(container.querySelector('.selection-readout')?.textContent).toMatch(
      /^≈ .+ × .+ · .+ per tile$/,
    )
  })

  it('draws the x and y arrows at the most positive corner and follows the orientation', () => {
    const axes = () => container.querySelector('.selection-axes')!
    const directions = () =>
      [...axes().querySelectorAll('.selection-axis')].map((g) => g.getAttribute('data-direction'))
    expect(directions()).toEqual(['west', 'south'])
    const corner = pointAt(-20, -30)
    expect(map.latLngToContainerPoint(layerLatLng())).toEqual(corner)

    layer.update({ bounds, tilesWide: 256, tilesHigh: 256, grid: true, orientation: 2 })
    expect(directions()).toEqual(['east', 'north'])
    expect(layerLatLng()).toEqual(L.latLng(20, 30))
  })

  it('moves the arrows with the box during a drag', () => {
    const box = container.querySelector('.selection-box')!
    const start = pointAt(0, 0)
    fire(box, 'pointerdown', start.x, start.y)
    fire(box, 'pointermove', start.x + 100, start.y)
    expect(layerLatLng().lng).toBeCloseTo(layer.displayedBounds!.west, 9)
    expect(layerLatLng().lng).toBeGreaterThan(-30)
    fire(box, 'pointerup', start.x + 100, start.y)
  })

  it('draws the grid at a step that keeps lines apart, and updates it on zoom', () => {
    // At zoom 3 the 60°-wide box is ~341 px for 256 tiles: 1.3 px per tile → step 8 (10.7 px).
    expect(layer.gridStep).toBe(8)
    expect(container.querySelector('.selection-grid')).not.toBeNull()

    map.setZoom(5, { animate: false })
    expect(layer.gridStep).toBe(2)
  })

  it('hides the grid when turned off', () => {
    layer.update({ bounds, tilesWide: 256, tilesHigh: 256, grid: false, orientation: 0 })
    expect(layer.gridStep).toBeNull()
    expect(container.querySelector('.selection-grid')).toBeNull()
  })

  it('removes everything when there is no selection', () => {
    layer.update(null)
    expect(container.querySelector('.selection-box')).toBeNull()
    expect(container.querySelector('.selection-handle')).toBeNull()
  })

  it('resizes live from a handle and reports once at the end', () => {
    const handle = container.querySelector('.selection-handle-se')!
    const start = pointAt(-20, 30)
    fire(handle, 'pointerdown', start.x, start.y)
    expect(map.dragging.enabled()).toBe(false)

    fire(handle, 'pointermove', start.x + 40, start.y + 40)
    expect(layer.displayedBounds!.east).toBeGreaterThan(30)
    expect(layer.displayedBounds!.north).toBeCloseTo(20, 9)
    expect(layer.displayedBounds!.west).toBeCloseTo(-30, 9)
    expect(callbacks.onResize).not.toHaveBeenCalled()

    fire(handle, 'pointerup', start.x + 40, start.y + 40)
    expect(map.dragging.enabled()).toBe(true)
    expect(callbacks.onResize).toHaveBeenCalledOnce()
    const [h, drag] = vi.mocked(callbacks.onResize).mock.calls[0]
    expect(h).toBe('se')
    const expected = map.containerPointToLatLng([start.x + 40, start.y + 40])
    expect(drag.lat).toBeCloseTo(expected.lat, 9)
    expect(drag.lng).toBeCloseTo(expected.lng, 9)
  })

  it('moves the box by the distance dragged', () => {
    const box = container.querySelector('.selection-box')!
    const start = pointAt(0, 0)
    fire(box, 'pointerdown', start.x, start.y)
    fire(box, 'pointermove', start.x + 100, start.y)
    fire(box, 'pointerup', start.x + 100, start.y)

    expect(callbacks.onMove).toHaveBeenCalledOnce()
    const center = vi.mocked(callbacks.onMove).mock.calls[0][0]
    const expected = map.containerPointToLatLng([start.x + 100, start.y])
    expect(center.lng).toBeCloseTo(expected.lng, 6)
    expect(center.lat).toBeCloseTo(0, 6)
  })

  it('does not report a click without movement', () => {
    const box = container.querySelector('.selection-box')!
    fire(box, 'pointerdown', 400, 300)
    fire(box, 'pointerup', 400, 300)
    expect(callbacks.onMove).not.toHaveBeenCalled()
    expect(map.dragging.enabled()).toBe(true)
  })

  it('reverts when the pointer is cancelled', () => {
    const handle = container.querySelector('.selection-handle-e')!
    const start = pointAt(0, 30)
    fire(handle, 'pointerdown', start.x, start.y)
    fire(handle, 'pointermove', start.x + 50, start.y)
    fire(handle, 'pointercancel', start.x + 50, start.y)
    expect(callbacks.onResize).not.toHaveBeenCalled()
    expect(layer.displayedBounds).toEqual(bounds)
    expect(map.dragging.enabled()).toBe(true)
  })

  it('ignores store updates during a drag', () => {
    const handle = container.querySelector('.selection-handle-n')!
    const start = pointAt(20, 0)
    fire(handle, 'pointerdown', start.x, start.y)
    fire(handle, 'pointermove', start.x, start.y - 30)
    const live = layer.displayedBounds
    layer.update({
      bounds: { north: 1, south: 0, east: 1, west: 0 },
      tilesWide: 256,
      tilesHigh: 256,
      grid: true,
      orientation: 0,
    })
    expect(layer.displayedBounds).toBe(live)
    fire(handle, 'pointerup', start.x, start.y - 30)
  })
})
