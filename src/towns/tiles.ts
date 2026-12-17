/**
 * Town tiles: which map tiles are part of a town, and how densely built they are
 * (docs/towns/spec.md, "Town tiles").
 */
import type { TileCounts } from './buildings'
import { hectaresPerRow } from './grid'
import {
  CENTRE_TALL_SHARE,
  FLATS_BUILDINGS_PER_HECTARE,
  FLATS_DENSITY_MAX_KNOWN_SHARE,
  FLATS_MID_SHARE,
  HOUSE_SHARE,
  MIN_TYPED_PER_TILE,
  POPULATION_CENTRE,
  POPULATION_FLATS,
  POPULATION_HOUSES,
  TOWN_BUILDINGS_PER_HECTARE,
} from './tuning'

/** One byte per tile: not a town tile, or a town tile of houses, flats or centre. */
export const NOT_TOWN = 0
export const HOUSES = 1
export const FLATS = 2
export const CENTRE = 3
export type TileDensity = typeof NOT_TOWN | typeof HOUSES | typeof FLATS | typeof CENTRE

/** Population per house tile, by density. */
export const POPULATION_PER_TILE: readonly number[] = [
  0,
  POPULATION_HOUSES,
  POPULATION_FLATS,
  POPULATION_CENTRE,
]

/** A town's target population from its tiles' densities. */
export function populationOf(densities: Iterable<number>): number {
  let sum = 0
  for (const d of densities) sum += POPULATION_PER_TILE[d]
  return Math.round(sum * HOUSE_SHARE)
}

/**
 * The density of every tile (index `row * width + col`). An untyped building counts as a town
 * building with the tile's share of town buildings among its typed ones, or the box-wide share
 * when the tile has fewer than 5 typed buildings (all of them when nothing in the box is typed).
 * A tile with at least 4 town buildings per hectare is a town tile; then:
 *
 * - centre, if at least 15% of its known-height town buildings are tall;
 * - flats, if at least 30% are mid-rise or tall, or, when fewer than half its town buildings
 *   have a known height, if it has 40 or more town buildings per hectare;
 * - houses otherwise.
 */
export function classifyTiles(counts: TileCounts): Uint8Array {
  const { grid, town, other, untyped, tall, mid } = counts
  let boxTown = 0
  let boxTyped = 0
  for (let i = 0; i < town.length; i++) {
    boxTown += town[i]
    boxTyped += town[i] + other[i]
  }
  const boxShare = boxTyped > 0 ? boxTown / boxTyped : 1
  const hectares = hectaresPerRow(grid)

  const out = new Uint8Array(town.length)
  for (let row = 0, i = 0; row < grid.height; row++) {
    for (let col = 0; col < grid.width; col++, i++) {
      const typed = town[i] + other[i]
      const share = typed >= MIN_TYPED_PER_TILE ? town[i] / typed : boxShare
      const buildings = town[i] + share * untyped[i]
      const perHectare = buildings / hectares[row]
      if (perHectare < TOWN_BUILDINGS_PER_HECTARE) continue
      const known = town[i]
      if (known > 0 && tall[i] >= CENTRE_TALL_SHARE * known) out[i] = CENTRE
      else if (
        (known > 0 && tall[i] + mid[i] >= FLATS_MID_SHARE * known) ||
        (known < FLATS_DENSITY_MAX_KNOWN_SHARE * buildings &&
          perHectare >= FLATS_BUILDINGS_PER_HECTARE)
      )
        out[i] = FLATS
      else out[i] = HOUSES
    }
  }
  return out
}
