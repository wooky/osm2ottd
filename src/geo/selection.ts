/**
 * Pure geometry for the selection box. Everything works in normalized Mercator space
 * (see mercator.ts), where `aspect` = box width / box height = map tiles wide / tiles high.
 */
import {
  fromMercator,
  project,
  toMercator,
  type Bounds,
  type LatLng,
  type MercatorRect,
} from './mercator'

/** A resize handle, named by the side(s) of the box it sits on. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** Smallest box width, in Mercator units (≈ 40 m at the equator). */
export const DEFAULT_MIN_WIDTH = 1e-6

/** Share of the view the initial box takes along its limiting side. */
export const INITIAL_FILL = 0.5

function width(r: MercatorRect): number {
  return r.right - r.left
}

function height(r: MercatorRect): number {
  return r.bottom - r.top
}

function centerOf(r: MercatorRect) {
  return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }
}

/** Scale (w, h) down, keeping their ratio, so neither exceeds the world (1 × 1). */
function capToWorld(w: number, h: number): [number, number] {
  const scale = Math.min(1, 1 / w, 1 / h)
  return [w * scale, h * scale]
}

/** Build a rect of size (w, h) around (cx, cy), shifted vertically to stay inside the world. */
function rectAround(cx: number, cy: number, w: number, h: number): MercatorRect {
  const top = Math.min(Math.max(cy - h / 2, 0), 1 - h)
  return { left: cx - w / 2, top, right: cx + w / 2, bottom: top + h }
}

/** A box centered in `view` with the given aspect, filling `fill` of the view's limiting side. */
export function initialBounds(view: Bounds, aspect: number, fill = INITIAL_FILL): Bounds {
  const v = toMercator(view)
  const w = Math.min(width(v), height(v) * aspect) * fill
  const [cw, ch] = capToWorld(w, w / aspect)
  const c = centerOf(v)
  return fromMercator(rectAround(c.x, c.y, cw, ch))
}

/**
 * Reshape the box for new map dimensions, keeping its center and its on-screen area.
 * Changing 256×256 to 512×256 makes the box wider and shorter rather than just wider.
 */
export function setDimensions(bounds: Bounds, tilesWide: number, tilesHigh: number): Bounds {
  const r = toMercator(bounds)
  const aspect = tilesWide / tilesHigh
  const area = width(r) * height(r)
  const [w, h] = capToWorld(Math.sqrt(area * aspect), Math.sqrt(area / aspect))
  const c = centerOf(r)
  return fromMercator(rectAround(c.x, c.y, w, h))
}

/** Move the box so its center is at `center`, keeping its size. Stays inside the world vertically. */
export function centerOn(bounds: Bounds, center: LatLng): Bounds {
  const r = toMercator(bounds)
  const c = project(center)
  return fromMercator(rectAround(c.x, c.y, width(r), height(r)))
}

/**
 * Resize the box by dragging `handle` to `drag`, keeping `aspect`.
 *
 * The opposite corner (or, for an edge handle, the opposite edge's midpoint) stays fixed.
 * A corner follows whichever axis the pointer has moved further; an edge follows its own axis
 * and grows the other one evenly about the center. The box never flips, never gets narrower
 * than `minWidth`, and never extends past the poles or wider than the world.
 */
export function resizeKeepingAspect(
  bounds: Bounds,
  handle: Handle,
  drag: LatLng,
  aspect: number,
  minWidth = DEFAULT_MIN_WIDTH,
): Bounds {
  const r = toMercator(bounds)
  const c = centerOf(r)
  const p = project(drag)

  // Direction the handle pulls in: x east = +1, y south = +1.
  const dx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0
  const dy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0

  // The fixed point opposite the handle.
  const ax = dx === 1 ? r.left : dx === -1 ? r.right : c.x
  const ay = dy === 1 ? r.top : dy === -1 ? r.bottom : c.y

  // Width wanted by each axis the handle controls.
  const wanted: number[] = []
  if (dx !== 0) wanted.push((p.x - ax) * dx)
  if (dy !== 0) wanted.push((p.y - ay) * dy * aspect)
  const w0 = Math.max(...wanted)

  // Room left between the anchor and the poles, as a width.
  const roomY = dy === 1 ? 1 - ay : dy === -1 ? ay : 2 * Math.min(ay, 1 - ay)
  const maxWidth = Math.min(1, roomY * aspect)

  const w = Math.min(Math.max(w0, minWidth), maxWidth)
  const h = w / aspect

  const left = dx === 1 ? ax : dx === -1 ? ax - w : ax - w / 2
  const top = dy === 1 ? ay : dy === -1 ? ay - h : ay - h / 2
  return fromMercator({ left, top, right: left + w, bottom: top + h })
}
