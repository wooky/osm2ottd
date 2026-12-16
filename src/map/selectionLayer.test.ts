import L from 'leaflet'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { project, toMercator, type Bounds } from '../geo/mercator'
import {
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
    layer.update({ bounds, tilesWide: 256, tilesHigh: 256, grid: true })
  })

  afterEach(() => {
    layer.remove()
    map.remove()
    container.remove()
  })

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

  it('draws the grid at a step that keeps lines apart, and updates it on zoom', () => {
    // At zoom 3 the 60°-wide box is ~341 px for 256 tiles: 1.3 px per tile → step 8 (10.7 px).
    expect(layer.gridStep).toBe(8)
    expect(container.querySelector('.selection-grid')).not.toBeNull()

    map.setZoom(5, { animate: false })
    expect(layer.gridStep).toBe(2)
  })

  it('hides the grid when turned off', () => {
    layer.update({ bounds, tilesWide: 256, tilesHigh: 256, grid: false })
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
    })
    expect(layer.displayedBounds).toBe(live)
    fire(handle, 'pointerup', start.x, start.y - 30)
  })
})
