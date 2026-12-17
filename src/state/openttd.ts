/**
 * The OpenTTD version the generated files are made for (see docs/towns/spec.md).
 *
 * OpenTTD 15.x places town data wrongly for counter-clockwise heightmaps, so for 15 the
 * heightmap is loaded clockwise and the town file is made for that. 16 fixes it, and uses
 * counter clockwise like the heightmap step always has. The PNG is the same for both.
 */

export const OPENTTD_VERSIONS = [15, 16] as const
export type OpenTTDVersion = (typeof OPENTTD_VERSIONS)[number]

/** OpenTTD 15 is the current release. */
export const DEFAULT_OPENTTD: OpenTTDVersion = 15

export function isOpenTTDVersion(n: unknown): n is OpenTTDVersion {
  return OPENTTD_VERSIONS.includes(n as OpenTTDVersion)
}

/** OpenTTD's "Heightmap rotation" setting. */
export type HeightmapRotation = 'counter-clockwise' | 'clockwise'

export function heightmapRotation(version: OpenTTDVersion): HeightmapRotation {
  return version === 15 ? 'clockwise' : 'counter-clockwise'
}

/** The setting's label in OpenTTD's heightmap window. */
export function rotationLabel(rotation: HeightmapRotation): string {
  return rotation === 'clockwise' ? 'Clockwise' : 'Counter clockwise'
}
