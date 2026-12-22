/**
 * The scenario's only source of "randomness": a fixed hash of a tile's index and a salt, so the
 * same request gives the same file (docs/scenario/spec.md, "The file").
 */

/** A 32-bit hash of a tile index and a salt (a murmur3 finaliser). */
export function tileHash(i: number, salt = 0): number {
  let h = Math.imul(i ^ Math.imul(salt, 0x27d4eb2f) ^ 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** Salts, one per use, so different choices on the same tile don't move together. */
export const Salt = {
  water: 1,
  trees: 2,
  houses: 3,
  houseBits: 4,
  industry: 5,
  industryBits: 6,
  industryProduction: 7,
  fields: 8,
  farms: 9,
} as const
