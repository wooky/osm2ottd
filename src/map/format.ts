import type { RealWorldSize } from '../geo/measure'

export function formatDistance(m: number): string {
  if (m < 999.5) return `${Math.round(m)} m`
  if (m < 9_950) return `${(m / 1000).toFixed(1)} km`
  return `${Math.round(m / 1000).toLocaleString('en')} km`
}

/** E.g. "≈ 41 km × 20 km · 160 m per tile". */
export function formatSize(s: RealWorldSize): string {
  return `≈ ${formatDistance(s.widthM)} × ${formatDistance(s.heightM)} · ${formatDistance(s.metresPerTile)} per tile`
}
