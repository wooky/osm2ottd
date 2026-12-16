import { describe, expect, it } from 'vitest'
import {
  fromMercator,
  project,
  toMercator,
  unproject,
  type Bounds,
  type MercatorRect,
} from './mercator'
import {
  centerOn,
  DEFAULT_MIN_WIDTH,
  initialBounds,
  resizeKeepingAspect,
  setDimensions,
  type Handle,
} from './selection'

const w = (r: MercatorRect) => r.right - r.left
const h = (r: MercatorRect) => r.bottom - r.top
const aspectOf = (b: Bounds) => w(toMercator(b)) / h(toMercator(b))
const centerOf = (b: Bounds) => {
  const r = toMercator(b)
  return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }
}
const inWorld = (b: Bounds) => {
  const r = toMercator(b)
  return r.top >= -1e-12 && r.bottom <= 1 + 1e-12 && w(r) <= 1 + 1e-12
}

const europe: Bounds = { north: 60, south: 35, east: 30, west: -10 }

describe('initialBounds', () => {
  it.each([1, 2, 0.5, 64, 1 / 64])('is centered in the view with aspect %s', (aspect) => {
    const b = initialBounds(europe, aspect)
    expect(aspectOf(b)).toBeCloseTo(aspect, 9)
    const c = centerOf(b)
    const v = centerOf(europe)
    expect(c.x).toBeCloseTo(v.x, 12)
    expect(c.y).toBeCloseTo(v.y, 12)
  })

  it('fills half of the limiting side of the view', () => {
    const view = toMercator(europe)
    const wide = toMercator(initialBounds(europe, 64))
    expect(w(wide)).toBeCloseTo(w(view) / 2, 12)
    const tall = toMercator(initialBounds(europe, 1 / 64))
    expect(h(tall)).toBeCloseTo(h(view) / 2, 12)
  })

  it('stays inside the world when the view is the whole world', () => {
    const world: Bounds = { north: 85, south: -85, east: 540, west: -540 }
    const b = initialBounds(world, 4, 1)
    expect(inWorld(b)).toBe(true)
    expect(aspectOf(b)).toBeCloseTo(4, 9)
  })
})

describe('setDimensions', () => {
  it('keeps center and on-screen area while changing the aspect', () => {
    const start = initialBounds(europe, 1)
    const area = w(toMercator(start)) * h(toMercator(start))
    for (const [tw, th] of [
      [512, 256],
      [64, 4096],
      [4096, 64],
    ]) {
      const b = setDimensions(start, tw, th)
      const r = toMercator(b)
      expect(aspectOf(b)).toBeCloseTo(tw / th, 9)
      expect(w(r) * h(r)).toBeCloseTo(area, 12)
      expect(centerOf(b).x).toBeCloseTo(centerOf(start).x, 12)
      expect(centerOf(b).y).toBeCloseTo(centerOf(start).y, 12)
    }
  })

  it('shrinks and shifts to stay inside the world', () => {
    const big: Bounds = { north: 80, south: -80, east: 170, west: -170 }
    const b = setDimensions(big, 64, 4096)
    expect(inWorld(b)).toBe(true)
    expect(aspectOf(b)).toBeCloseTo(64 / 4096, 9)
  })
})

describe('centerOn', () => {
  it('moves the box without changing its size', () => {
    const start = initialBounds(europe, 2)
    const b = centerOn(start, { lat: -20, lng: 120 })
    expect(w(toMercator(b))).toBeCloseTo(w(toMercator(start)), 12)
    expect(h(toMercator(b))).toBeCloseTo(h(toMercator(start)), 12)
    const c = project({ lat: -20, lng: 120 })
    expect(centerOf(b).x).toBeCloseTo(c.x, 12)
    expect(centerOf(b).y).toBeCloseTo(c.y, 12)
  })

  it('stops at the poles', () => {
    const start = initialBounds(europe, 1)
    const b = centerOn(start, { lat: 89, lng: 0 })
    expect(toMercator(b).top).toBeCloseTo(0, 12)
    expect(h(toMercator(b))).toBeCloseTo(h(toMercator(start)), 12)
  })

  it('can sit across the antimeridian', () => {
    const start = initialBounds(europe, 1)
    const b = centerOn(start, { lat: 0, lng: 180 })
    expect(b.west).toBeLessThan(180)
    expect(b.east).toBeGreaterThan(180)
  })
})

describe('resizeKeepingAspect', () => {
  // A box at the equator: x 0.5..0.6, y 0.45..0.5 in Mercator (aspect 2).
  const box: MercatorRect = { left: 0.5, top: 0.45, right: 0.6, bottom: 0.5 }
  const boxBounds = fromMercator(box)
  const at = (x: number, y: number) => unproject({ x, y })
  const resize = (handle: Handle, x: number, y: number, aspect = 2, bounds = boxBounds) =>
    toMercator(resizeKeepingAspect(bounds, handle, at(x, y), aspect))

  it('keeps the opposite corner fixed for corner handles', () => {
    const se = resize('se', 0.7, 0.5)
    expect(se.left).toBeCloseTo(box.left, 12)
    expect(se.top).toBeCloseTo(box.top, 12)
    const nw = resize('nw', 0.45, 0.42)
    expect(nw.right).toBeCloseTo(box.right, 12)
    expect(nw.bottom).toBeCloseTo(box.bottom, 12)
    const ne = resize('ne', 0.65, 0.4)
    expect(ne.left).toBeCloseTo(box.left, 12)
    expect(ne.bottom).toBeCloseTo(box.bottom, 12)
    const sw = resize('sw', 0.45, 0.55)
    expect(sw.right).toBeCloseTo(box.right, 12)
    expect(sw.top).toBeCloseTo(box.top, 12)
  })

  it('follows whichever axis moved further on a corner', () => {
    // x says width 0.2; y says height 0.06 → width 0.12. x wins.
    expect(w(resize('se', 0.7, 0.51))).toBeCloseTo(0.2, 12)
    // x says width 0.11; y says height 0.1 → width 0.2. y wins.
    expect(w(resize('se', 0.61, 0.55))).toBeCloseTo(0.2, 12)
  })

  it('grows an edge handle evenly on the other axis', () => {
    const e = resize('e', 0.7, 0.9)
    expect(e.left).toBeCloseTo(box.left, 12)
    expect(w(e)).toBeCloseTo(0.2, 12)
    expect((e.top + e.bottom) / 2).toBeCloseTo(0.475, 12)

    const n = resize('n', 0.0, 0.4)
    expect(n.bottom).toBeCloseTo(box.bottom, 12)
    expect(h(n)).toBeCloseTo(0.1, 12)
    expect((n.left + n.right) / 2).toBeCloseTo(0.55, 12)
  })

  it.each(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const)(
    'keeps the aspect ratio for handle %s',
    (handle) => {
      const r = resize(handle, 0.3, 0.2)
      expect(w(r) / h(r)).toBeCloseTo(2, 9)
    },
  )

  it('does not flip when dragged past the anchor, and respects the minimum width', () => {
    const r = resize('se', 0.4, 0.3)
    expect(r.left).toBeCloseTo(box.left, 12)
    expect(r.top).toBeCloseTo(box.top, 12)
    expect(w(r)).toBeCloseTo(DEFAULT_MIN_WIDTH, 12)
  })

  it('stops at the poles and at the width of the world', () => {
    const north = resize('n', 0.55, -0.5)
    expect(north.top).toBeCloseTo(0, 12)
    const east = resize('e', 3, 0.475, 64)
    expect(w(east)).toBeLessThanOrEqual(1 + 1e-12)
    const centered = resize('e', 3, 0.475, 0.5)
    // Box centered at y = 0.475 has at most 0.95 of height available → width 0.475.
    expect(w(centered)).toBeCloseTo(0.475, 12)
    expect(centered.top).toBeGreaterThanOrEqual(-1e-12)
  })

  it('keeps the on-screen aspect at high latitudes', () => {
    const arctic: Bounds = { north: 75, south: 70, east: 30, west: 10 }
    const aspect = 4
    const b = resizeKeepingAspect(arctic, 'se', { lat: 60, lng: 50 }, aspect)
    expect(aspectOf(b)).toBeCloseTo(aspect, 9)
    expect(b.north).toBeCloseTo(75, 9)
    expect(b.west).toBeCloseTo(10, 9)
  })

  it('works across the antimeridian', () => {
    const across: Bounds = { north: 10, south: -10, east: 190, west: 170 }
    const b = resizeKeepingAspect(across, 'e', { lat: 0, lng: 200 }, aspectOf(across))
    expect(b.west).toBeCloseTo(170, 9)
    expect(b.east).toBeCloseTo(200, 9)
  })
})
