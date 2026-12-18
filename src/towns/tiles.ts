/**
 * Town tiles: which map tiles are part of a town, and how densely built they are
 * (docs/towns/spec.md, "Town tiles").
 */
import type { TileCounts } from './buildings'
import type { MapGrid } from '../heightmap/tiles'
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
  SAMPLE_METRES,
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
 * Half the side, in tiles, of the square neighbourhood each tile is measured over: 0 for tiles
 * of about 70 m and more, so each tile stands for itself; for smaller tiles, enough tiles that
 * the neighbourhood is about `SAMPLE_METRES` across (3 × 3 at 39 m, 5 × 5 at 20 m, 7 × 7 at
 * 15 m). Measured at the box's middle row.
 */
export function sampleRadius(grid: MapGrid): number {
  const hectares = hectaresPerRow(grid)[Math.floor(grid.height / 2)]
  const side = Math.sqrt(hectares * 10_000)
  return Math.max(0, Math.round((SAMPLE_METRES / side - 1) / 2))
}

/**
 * The density of every tile (index `row * width + col`). Each tile is measured over its
 * neighbourhood (see `sampleRadius`; just the tile itself for tiles of about 70 m and more):
 * buildings and area are summed over it, so on small tiles a town is still continuous where its
 * buildings stand apart. An untyped building counts as a town building with the neighbourhood's
 * share of town buildings among its typed ones, or the box-wide share when it has fewer than 5
 * typed buildings (all of them when nothing in the box is typed). A tile with at least 4 town
 * buildings per hectare is a town tile; then:
 *
 * - centre, if at least 15% of its known-height town buildings are tall;
 * - flats, if at least 30% are mid-rise or tall, or, when fewer than half its town buildings
 *   have a known height, if it has 40 or more town buildings per hectare;
 * - houses otherwise.
 */
export function classifyTiles(counts: TileCounts): Uint8Array {
  const { grid } = counts
  const { width, height } = grid
  const counters = [counts.town, counts.other, counts.untyped, counts.tall, counts.mid]
  let boxTown = 0
  let boxTyped = 0
  for (let i = 0; i < counts.town.length; i++) {
    boxTown += counts.town[i]
    boxTyped += counts.town[i] + counts.other[i]
  }
  const boxShare = boxTyped > 0 ? boxTown / boxTyped : 1
  const hectares = hectaresPerRow(grid)
  const k = sampleRadius(grid)

  // Per counter, each column's sum over the window's rows, kept up to date row by row, and its
  // prefix sums along the row, so a window's total is one subtraction.
  const columns = counters.map(() => new Float64Array(width))
  const prefix = counters.map(() => new Float64Array(width + 1))
  const sums = new Float64Array(counters.length)
  const addRow = (row: number, sign: number) => {
    if (row < 0 || row >= height) return
    counters.forEach((c, n) => {
      const col = columns[n]
      for (let x = 0, i = row * width; x < width; x++, i++) col[x] += sign * c[i]
    })
  }
  for (let row = 0; row < k; row++) addRow(row, 1)
  let windowHectares = 0
  for (let row = 0; row < Math.min(k, height); row++) windowHectares += hectares[row]

  const out = new Uint8Array(width * height)
  for (let row = 0; row < height; row++) {
    addRow(row + k, 1)
    addRow(row - k - 1, -1)
    if (row + k < height) windowHectares += hectares[row + k]
    if (row - k - 1 >= 0) windowHectares -= hectares[row - k - 1]
    columns.forEach((col, n) => {
      const p = prefix[n]
      for (let x = 0; x < width; x++) p[x + 1] = p[x] + col[x]
    })
    for (let col = 0; col < width; col++) {
      const from = Math.max(0, col - k)
      const to = Math.min(width, col + k + 1)
      for (let n = 0; n < counters.length; n++) sums[n] = prefix[n][to] - prefix[n][from]
      const [town, other, untyped, tall, mid] = sums
      const typed = town + other
      const share = typed >= MIN_TYPED_PER_TILE ? town / typed : boxShare
      const buildings = town + share * untyped
      const perHectare = buildings / (windowHectares * (to - from))
      if (perHectare < TOWN_BUILDINGS_PER_HECTARE) continue
      const i = row * width + col
      if (town > 0 && tall >= CENTRE_TALL_SHARE * town) out[i] = CENTRE
      else if (
        (town > 0 && tall + mid >= FLATS_MID_SHARE * town) ||
        (town < FLATS_DENSITY_MAX_KNOWN_SHARE * buildings &&
          perHectare >= FLATS_BUILDINGS_PER_HECTARE)
      )
        out[i] = FLATS
      else out[i] = HOUSES
    }
  }
  return out
}
