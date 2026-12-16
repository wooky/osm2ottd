/**
 * Web Mercator helpers.
 *
 * Geometry is done in normalized Mercator space, where the whole world is x ∈ [0, 1)
 * (west → east) and y ∈ [0, 1] (north → south). Distances in this space match what the user
 * sees on the map, so a box with a fixed aspect ratio here looks fixed on screen.
 *
 * Longitudes are not wrapped: like Leaflet, a box may extend past ±180° (e.g. west 170,
 * east 190) so it can sit across the antimeridian. Normalizing is left to consumers that need it.
 */

/** Latitude at which Web Mercator's y reaches 0 and 1. */
export const MAX_LAT = 85.0511287798066

export interface LatLng {
  lat: number
  lng: number
}

/** Geographic bounds in degrees. `west < east` always; either may lie outside [-180, 180]. */
export interface Bounds {
  north: number
  south: number
  east: number
  west: number
}

export interface Point {
  x: number
  y: number
}

/** A rectangle in normalized Mercator space (y grows southward, so `top < bottom`). */
export interface MercatorRect {
  left: number
  top: number
  right: number
  bottom: number
}

const DEG = Math.PI / 180

export function lngToX(lng: number): number {
  return (lng + 180) / 360
}

export function xToLng(x: number): number {
  return x * 360 - 180
}

export function latToY(lat: number): number {
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))
  const sin = Math.sin(clamped * DEG)
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)
}

export function yToLat(y: number): number {
  return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / DEG
}

export function project({ lat, lng }: LatLng): Point {
  return { x: lngToX(lng), y: latToY(lat) }
}

export function unproject({ x, y }: Point): LatLng {
  return { lat: yToLat(y), lng: xToLng(x) }
}

export function toMercator(b: Bounds): MercatorRect {
  return {
    left: lngToX(b.west),
    top: latToY(b.north),
    right: lngToX(b.east),
    bottom: latToY(b.south),
  }
}

export function fromMercator(r: MercatorRect): Bounds {
  return {
    north: yToLat(r.top),
    south: yToLat(r.bottom),
    east: xToLng(r.right),
    west: xToLng(r.left),
  }
}

/** Shift longitudes by whole turns so `west` lies in [-180, 180). */
export function normalizeLongitudes(b: Bounds): Bounds {
  const shift = Math.floor((b.west + 180) / 360) * 360
  return { ...b, west: b.west - shift, east: b.east - shift }
}
