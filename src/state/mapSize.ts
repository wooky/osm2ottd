/** OpenTTD map sides are powers of two in this range. */
export const MAP_SIZES = [64, 128, 256, 512, 1024, 2048, 4096] as const

export type MapSize = (typeof MAP_SIZES)[number]

/** OpenTTD's own default map size. */
export const DEFAULT_MAP_SIZE: MapSize = 256

export function isMapSize(n: number): n is MapSize {
  return (MAP_SIZES as readonly number[]).includes(n)
}
