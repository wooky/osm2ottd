/**
 * Draws the selection box on a Leaflet map and turns pointer drags into move/resize requests.
 *
 * While a drag is in progress this class moves the Leaflet layers itself, computing each frame
 * with the same pure functions the store uses. The store is told only once, when the drag ends,
 * so the rest of the app reacts to settled positions (see docs/frontend/plan.md, "Approach").
 */
import L from 'leaflet'
import { gridLines, gridStep, widthInPixels } from '../geo/grid'
import { realWorldSize } from '../geo/measure'
import { project, toMercator, unproject, type Bounds, type LatLng } from '../geo/mercator'
import { centerOn, resizeKeepingAspect, type Handle } from '../geo/selection'
import { formatSize } from './format'
import './selectionLayer.css'

export const HANDLES: readonly Handle[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']

/** The box's shorter side can't be resized below this many screen pixels. */
export const MIN_SIDE_PX = 16

const COLOR = '#e8590c'
const HANDLE_SIZE = 12

export interface SelectionLayerCallbacks {
  onMove(center: LatLng): void
  onResize(handle: Handle, drag: LatLng, minWidth: number): void
}

export interface SelectionView {
  bounds: Bounds
  tilesWide: number
  tilesHigh: number
  /** Whether to draw the tile grid inside the box. */
  grid: boolean
}

export function toLeafletBounds(b: Bounds): L.LatLngBounds {
  return L.latLngBounds([b.south, b.west], [b.north, b.east])
}

export function fromLeafletBounds(b: L.LatLngBounds): Bounds {
  return { north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() }
}

/** Center of the box as seen on screen (the Mercator midpoint, not the average latitude). */
export function boxCenter(b: Bounds): LatLng {
  const r = toMercator(b)
  return unproject({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 })
}

/** Where each handle sits: corners, and the on-screen midpoints of each edge. */
export function handlePositions(b: Bounds): Record<Handle, LatLng> {
  const c = boxCenter(b)
  return {
    n: { lat: b.north, lng: c.lng },
    ne: { lat: b.north, lng: b.east },
    e: { lat: c.lat, lng: b.east },
    se: { lat: b.south, lng: b.east },
    s: { lat: b.south, lng: c.lng },
    sw: { lat: b.south, lng: b.west },
    w: { lat: c.lat, lng: b.west },
    nw: { lat: b.north, lng: b.west },
  }
}

/** Minimum box width in Mercator units so the shorter side stays at least `minSidePx` on screen. */
export function minBoxWidth(zoom: number, aspect: number, minSidePx = MIN_SIDE_PX): number {
  const worldPx = 256 * 2 ** zoom
  return (minSidePx * Math.max(1, aspect)) / worldPx
}

type Drag = {
  pointerId: number
  start: Bounds
  latest: Bounds
  moved: boolean
  stop: AbortController
} & (
  | { kind: 'move'; pointerStart: LatLng; latestCenter: LatLng }
  | { kind: 'resize'; handle: Handle; latestPoint: LatLng; minWidth: number }
)

export class SelectionLayer {
  private readonly rect: L.Rectangle
  private readonly grid: L.Polyline
  private gridStepShown: number | null = null
  private readonly handles: Record<Handle, L.Marker>
  private readonly readout: L.Marker
  private view: SelectionView | null = null
  private drag: Drag | null = null

  constructor(
    private readonly map: L.Map,
    private readonly callbacks: SelectionLayerCallbacks,
  ) {
    const placeholder = L.latLngBounds([0, 0], [0, 0])
    this.rect = L.rectangle(placeholder, {
      className: 'selection-box',
      color: COLOR,
      weight: 2,
      fillOpacity: 0.08,
      bubblingMouseEvents: false,
    })
    // Leaflet creates layer elements when a layer is added, so listeners are attached then.
    this.rect.on('add', () => this.listen(this.rect.getElement(), { kind: 'move' }))

    // Not interactive, so pointer events fall through to the box underneath.
    this.grid = L.polyline([], {
      className: 'selection-grid',
      color: COLOR,
      weight: 1,
      opacity: 0.5,
      interactive: false,
    })

    this.handles = {} as Record<Handle, L.Marker>
    for (const handle of HANDLES) {
      const marker = L.marker([0, 0], {
        icon: L.divIcon({
          className: `selection-handle selection-handle-${handle}`,
          iconSize: [HANDLE_SIZE, HANDLE_SIZE],
        }),
        keyboard: false,
        title: 'Drag to resize',
        bubblingMouseEvents: false,
      })
      marker.on('add', () => this.listen(marker.getElement(), { kind: 'resize', handle }))
      this.handles[handle] = marker
    }

    this.readout = L.marker([0, 0], {
      icon: L.divIcon({ className: 'selection-readout', html: '<span></span>', iconSize: [0, 0] }),
      interactive: false,
      keyboard: false,
    })

    // The grid step depends on the zoom level.
    this.map.on('zoomend', this.onZoomEnd)
  }

  private readonly onZoomEnd = (): void => {
    this.render(this.displayedBounds)
  }

  /** Show the selection from the store. Ignored while a drag is in progress. */
  update(view: SelectionView | null): void {
    this.view = view
    if (!this.drag) this.render(view?.bounds ?? null)
  }

  /** The bounds currently drawn, including live drag positions. */
  get displayedBounds(): Bounds | null {
    return this.drag?.latest ?? this.view?.bounds ?? null
  }

  /** Tiles between drawn grid lines, or null when the grid is hidden. */
  get gridStep(): number | null {
    return this.gridStepShown
  }

  remove(): void {
    if (this.drag) this.endDrag(false)
    this.map.off('zoomend', this.onZoomEnd)
    this.render(null)
  }

  private layers(): L.Layer[] {
    return [this.rect, this.grid, ...Object.values(this.handles), this.readout]
  }

  private render(bounds: Bounds | null): void {
    if (!bounds || !this.view) {
      for (const layer of this.layers()) layer.remove()
      this.gridStepShown = null
      return
    }
    this.rect.setBounds(toLeafletBounds(bounds))
    const positions = handlePositions(bounds)
    for (const handle of HANDLES) this.handles[handle].setLatLng(positions[handle])
    this.readout.setLatLng(positions.s)
    for (const layer of this.layers()) {
      if (layer !== this.grid && !this.map.hasLayer(layer)) layer.addTo(this.map)
    }
    // After the box, so the lines draw over its fill.
    this.renderGrid(bounds, this.view)

    const label = this.readout.getElement()?.querySelector('span')
    if (label) {
      label.textContent = formatSize(
        realWorldSize(bounds, this.view.tilesWide, this.view.tilesHigh),
      )
    }
  }

  private renderGrid(bounds: Bounds, view: SelectionView): void {
    if (!view.grid) {
      this.grid.remove()
      this.gridStepShown = null
      return
    }
    // Tiles are square on screen, so one step suits both axes.
    const step = gridStep(view.tilesWide, widthInPixels(bounds, this.map.getZoom()))
    this.grid.setLatLngs(gridLines(bounds, view.tilesWide, view.tilesHigh, step))
    if (!this.map.hasLayer(this.grid)) this.grid.addTo(this.map)
    this.gridStepShown = step
  }

  private listen(
    el: Element | undefined,
    target: { kind: 'move' } | { kind: 'resize'; handle: Handle },
  ): void {
    el?.addEventListener('pointerdown', (e) => this.startDrag(e as PointerEvent, target))
  }

  private startDrag(
    e: PointerEvent,
    target: { kind: 'move' } | { kind: 'resize'; handle: Handle },
  ): void {
    if (e.button !== 0 || !this.view || this.drag) return
    // Keep Leaflet from also starting a map pan (preventDefault suppresses the mouse events
    // it listens for) and keep the pointer on this element even when it leaves it.
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget as Element
    el.setPointerCapture?.(e.pointerId)
    this.map.dragging.disable()

    const start = this.view.bounds
    const stop = new AbortController()
    const base = { pointerId: e.pointerId, start, latest: start, moved: false, stop }
    this.drag =
      target.kind === 'move'
        ? {
            ...base,
            kind: 'move',
            pointerStart: this.toLatLng(e),
            latestCenter: boxCenter(start),
          }
        : {
            ...base,
            kind: 'resize',
            handle: target.handle,
            latestPoint: this.toLatLng(e),
            minWidth: minBoxWidth(this.map.getZoom(), this.view.tilesWide / this.view.tilesHigh),
          }

    const opts = { signal: stop.signal }
    el.addEventListener('pointermove', (ev) => this.moveDrag(ev as PointerEvent), opts)
    el.addEventListener('pointerup', (ev) => this.pointerEnd(ev as PointerEvent, true), opts)
    el.addEventListener('pointercancel', (ev) => this.pointerEnd(ev as PointerEvent, false), opts)
  }

  private moveDrag(e: PointerEvent): void {
    const drag = this.drag
    if (!drag || !this.view || e.pointerId !== drag.pointerId) return
    const p = this.toLatLng(e)

    if (drag.kind === 'move') {
      const c0 = project(boxCenter(drag.start))
      const p0 = project(drag.pointerStart)
      const p1 = project(p)
      drag.latestCenter = unproject({ x: c0.x + p1.x - p0.x, y: c0.y + p1.y - p0.y })
      drag.latest = centerOn(drag.start, drag.latestCenter)
    } else {
      const aspect = this.view.tilesWide / this.view.tilesHigh
      drag.latestPoint = p
      drag.latest = resizeKeepingAspect(drag.start, drag.handle, p, aspect, drag.minWidth)
    }
    drag.moved = true
    this.render(drag.latest)
  }

  private pointerEnd(e: PointerEvent, commit: boolean): void {
    if (this.drag && e.pointerId === this.drag.pointerId) this.endDrag(commit)
  }

  private endDrag(commit: boolean): void {
    const drag = this.drag
    if (!drag) return
    drag.stop.abort()
    this.drag = null
    this.map.dragging.enable()

    if (commit && drag.moved) {
      // The store recomputes the same bounds from these inputs and then calls update().
      this.render(drag.latest)
      if (drag.kind === 'move') this.callbacks.onMove(drag.latestCenter)
      else this.callbacks.onResize(drag.handle, drag.latestPoint, drag.minWidth)
    } else {
      this.render(this.view?.bounds ?? null)
    }
  }

  private toLatLng(e: PointerEvent): LatLng {
    const { lat, lng } = this.map.mouseEventToLatLng(e)
    return { lat, lng }
  }
}
