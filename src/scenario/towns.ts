/**
 * Towns built into the scenario (docs/scenario/spec.md, "Towns"): the town pipeline's chosen
 * towns and their land put onto the map's tiles, the street classes the tile size allows, a road
 * at each town's centre, the houses, and the towns' records.
 *
 * The order the scenario builds them in: `townArea` before the roads (which use it for owners and
 * for clipping town streets), then `placeTownCentres` and `buildHouses` after the roads, then
 * `townInputs` for the `CITY` chunk.
 */
import { fromMercator } from '../geo/mercator'
import { splitBounds, type QueryBox } from '../heightmap/sources/overpass'
import type { MapGrid } from '../heightmap/tiles'
import type { Town } from '../towns/choose'
import { hectaresPerRow } from '../towns/grid'
import { NOT_TOWN } from '../towns/tiles'
import { cellTile, innerCell, tileCell } from './cells'
import type { TownInput } from './chunks'
import { Salt, tileHash } from './hash'
import { DENSITY_ZONE, houseCandidates, type HouseSet, type HouseType } from './houses'
import { ScenarioMap, TileClass } from './map'
import { roadFitsSlope } from './roads'
import { Owner, placeHouse, RoadBits, Roadside, setRoad, type HouseSize } from './tiles'
import {
  MINOR_STREET_METRES,
  SECONDARY_STREET_METRES,
  STREET_MARGIN,
  TERTIARY_STREET_METRES,
} from './tuning'

/** The town pipeline's result, as the scenario needs it. */
export interface TownLand {
  /** In founding order, largest first. */
  towns: readonly Town[]
  /** Per grid cell, its density; undefined when the towns were sized from places only. */
  tiles?: Uint8Array
  /** Per grid cell, the index in `towns` of the town whose land it is, or -1. */
  owners?: Int32Array
}

/** The towns' land on the map's tiles. */
export interface TownArea {
  /** Per tile, the index of the town whose tile it is plus 1, or 0. */
  town: Uint16Array
  /** Per tile, its density (`HOUSES`, `FLATS`, `CENTRE`) on town tiles, else 0. */
  density: Uint8Array
  /**
   * Per tile, the town plus 1 on its tiles and up to `STREET_MARGIN` tiles beyond them, where its
   * streets are built and the roads are the town's; 0 elsewhere.
   */
  streets: Uint16Array
  /** Each town's centre on the map, from its place's cell. */
  centres: number[]
}

/** The towns' land from the grid's cells onto the map's inner tiles. */
export function townArea(map: ScenarioMap, grid: MapGrid, land: TownLand): TownArea {
  const town = new Uint16Array(map.size)
  const density = new Uint8Array(map.size)
  const { tiles, owners } = land
  if (tiles && owners) {
    for (let row = 0, c = 0; row < grid.height; row++) {
      for (let col = 0; col < grid.width; col++, c++) {
        if (owners[c] < 0 || tiles[c] === NOT_TOWN || !innerCell(grid, col, row)) continue
        const i = cellTile(grid, col, row)
        town[i] = owners[c] + 1
        density[i] = tiles[c]
      }
    }
  }
  // The margin: a breadth-first search in rings, so each tile goes to the town it is nearest to
  // (by Chebyshev distance), the first found winning ties.
  const streets = town.slice()
  let ring: number[] = []
  for (let i = 0; i < map.size; i++) if (town[i]) ring.push(i)
  for (let d = 0; d < STREET_MARGIN; d++) {
    const next: number[] = []
    for (const i of ring) {
      const x = i % map.sizeX
      const y = (i - x) / map.sizeX
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!map.isInner(x + dx, y + dy)) continue
          const j = map.index(x + dx, y + dy)
          if (streets[j]) continue
          streets[j] = streets[i]
          next.push(j)
        }
      }
    }
    ring = next
  }
  const centres = land.towns.map((t) => cellTile(grid, t.col, t.row))
  return { town, density, streets, centres }
}

/** The side of one tile in metres at the box's middle row. */
export function tileMetres(grid: MapGrid): number {
  return Math.sqrt(hectaresPerRow(grid)[grid.height >> 1] * 10_000)
}

/** The `highway=*` classes town streets use at a tile size; `_link` roads go with their class. */
export function streetClasses(metres: number): string[] {
  const out = ['motorway', 'trunk', 'primary']
  if (metres <= SECONDARY_STREET_METRES) out.push('secondary')
  if (metres <= TERTIARY_STREET_METRES) out.push('tertiary')
  if (metres <= MINOR_STREET_METRES) out.push('unclassified', 'residential', 'living_street')
  return out
}

/** The boxes to download each town's streets in: its street area's bounding box. */
export function streetBoxes(map: ScenarioMap, grid: MapGrid, area: TownArea): QueryBox[] {
  const n = area.centres.length
  const lo = new Int32Array(n * 2).fill(0x7fffffff)
  const hi = new Int32Array(n * 2).fill(-1)
  for (let i = 0; i < map.size; i++) {
    const k = area.streets[i] - 1
    if (k < 0) continue
    const { col, row } = tileCell(grid, i)
    lo[2 * k] = Math.min(lo[2 * k], col)
    lo[2 * k + 1] = Math.min(lo[2 * k + 1], row)
    hi[2 * k] = Math.max(hi[2 * k], col)
    hi[2 * k + 1] = Math.max(hi[2 * k + 1], row)
  }
  const out: QueryBox[] = []
  for (let k = 0; k < n; k++) {
    if (hi[2 * k] < 0) continue
    const rect = {
      left: grid.rect.left + lo[2 * k] * grid.tileWidth,
      right: grid.rect.left + (hi[2 * k] + 1) * grid.tileWidth,
      top: grid.rect.top + lo[2 * k + 1] * grid.tileHeight,
      bottom: grid.rect.top + (hi[2 * k + 1] + 1) * grid.tileHeight,
    }
    out.push(...splitBounds(fromMercator(rect), 360))
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Centres

/** The tiles `GrowTown` looks at for a road to grow from: the centre and 12 around it. */
export const GROW_TOWN_TILES: readonly (readonly [number, number])[] = (() => {
  const steps = [
    [-1, 0],
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 0],
    [0, 2],
    [2, 0],
    [0, -2],
    [-1, -1],
    [-2, 2],
    [2, 2],
    [2, -2],
  ]
  const out: [number, number][] = [[0, 0]]
  let [x, y] = [0, 0]
  for (const [dx, dy] of steps) {
    x += dx
    y += dy
    out.push([x, y])
  }
  return out
})()

/** Whether a tile carries road that a town can grow from (`GetTownRoadBits`). */
export function hasRoad(map: ScenarioMap, i: number): boolean {
  const cls = map.tileClass(i)
  // Bridge heads and tunnel ends: transport type road in m5 bits 2–3.
  return cls === TileClass.road || (cls === TileClass.tunnelBridge && ((map.m5[i] >> 2) & 3) === 1)
}

/** Whether a road could be put on a tile: grass or trees, nothing above, a fitting piece. */
function roadPieceFor(map: ScenarioMap, i: number): number | undefined {
  const x = i % map.sizeX
  const y = (i - x) / map.sizeX
  if (!map.isInner(x, y)) return undefined
  const cls = map.tileClass(i)
  if (cls !== TileClass.clear && cls !== TileClass.trees) return undefined
  if (map.type[i] & 0x0c) return undefined // under a bridge
  const { slope } = map.slope(x, y)
  return [RoadBits.X, RoadBits.Y].find((bits) => roadFitsSlope(slope, bits))
}

export interface CentreStats {
  /** Centres moved to the town's nearest road, and one-tile roads put down. */
  moved: number
  roadsAdded: number
}

/**
 * Makes sure each town can grow: a road on its centre or among the tiles around it that
 * `GrowTown` looks at; otherwise the centre moves to the nearest road on the town's land, and a
 * town without any gets a one-tile road at its centre (or the nearest tile that can take one).
 * Updates `area.centres`.
 */
export function placeTownCentres(map: ScenarioMap, area: TownArea): CentreStats {
  const stats: CentreStats = { moved: 0, roadsAdded: 0 }
  const land: number[][] = area.centres.map(() => [])
  for (let i = 0; i < map.size; i++) if (area.streets[i]) land[area.streets[i] - 1].push(i)
  const distance = (a: number, b: number) =>
    Math.abs((a % map.sizeX) - (b % map.sizeX)) +
    Math.abs(Math.floor(a / map.sizeX) - Math.floor(b / map.sizeX))
  const nearest = (from: number, tiles: number[], ok: (i: number) => boolean) => {
    let best = -1
    for (const t of tiles) {
      if (ok(t) && (best < 0 || distance(from, t) < distance(from, best))) best = t
    }
    return best
  }

  area.centres.forEach((xy, k) => {
    const x = xy % map.sizeX
    const y = Math.floor(xy / map.sizeX)
    const around = GROW_TOWN_TILES.map(([dx, dy]) => [x + dx, y + dy])
      .filter(([ax, ay]) => ax >= 0 && ay >= 0 && ax < map.sizeX && ay < map.sizeY)
      .map(([ax, ay]) => map.index(ax, ay))
    if (around.some((i) => hasRoad(map, i))) return
    const road = nearest(xy, land[k], (i) => hasRoad(map, i))
    if (road >= 0) {
      area.centres[k] = road
      stats.moved++
      return
    }
    let at = around.find((i) => roadPieceFor(map, i) !== undefined)
    if (at === undefined) {
      const t = nearest(xy, land[k], (i) => roadPieceFor(map, i) !== undefined)
      if (t >= 0) at = t
    }
    if (at === undefined) return
    setRoad(map, at, {
      bits: roadPieceFor(map, at)!,
      owner: Owner.town,
      town: k,
      roadside: Roadside.paved,
    })
    area.centres[k] = at
    stats.roadsAdded++
  })
  return stats
}

// ---------------------------------------------------------------------------------------------
// Houses

/** What each town got. */
export interface TownHouses {
  /** Buildings, a multi-tile house counting once. */
  houses: number
  population: number
  hasChurch: boolean
  hasStadium: boolean
}

/** The tiles of a house with its north tile at (x, y), as `placeHouse` lays them out. */
function houseTiles(size: HouseSize, x: number, y: number): [number, number][] {
  if (size === '1x1') return [[x, y]]
  if (size === '2x1')
    return [
      [x, y],
      [x + 1, y],
    ]
  if (size === '1x2')
    return [
      [x, y],
      [x, y + 1],
    ]
  return [
    [x, y],
    [x, y + 1],
    [x + 1, y],
    [x + 1, y + 1],
  ]
}

/** The north tiles to try for a house that must cover (x, y), as `CheckTownBuild2…House` does. */
function northTiles(size: HouseSize, x: number, y: number): [number, number][] {
  if (size === '1x1') return [[x, y]]
  if (size === '2x1')
    return [
      [x, y],
      [x - 1, y],
    ]
  if (size === '1x2')
    return [
      [x, y],
      [x, y - 1],
    ]
  return [
    [x, y],
    [x - 1, y],
    [x, y - 1],
    [x - 1, y - 1],
  ]
}

/**
 * A house on every free town tile (grass or trees, not under a bridge, not steep), chosen among
 * the houses of `set` OpenTTD would build in the zone its density stands for in `startYear`, with
 * equal chances by the tile's hash. `set` may depend on the tile's highest corner (sub-arctic's
 * snow line). A church and a stadium at most once per town; a multi-tile house only
 * where all its tiles are free tiles of the same town and density with the same highest corner
 * (`CheckBuildHouseSameZ`). Houses are finished and new.
 */
export function buildHouses(
  map: ScenarioMap,
  area: TownArea,
  startYear: number,
  set: HouseSet | ((maxZ: number) => HouseSet) = 'temperate',
): TownHouses[] {
  const out: TownHouses[] = area.centres.map(() => ({
    houses: 0,
    population: 0,
    hasChurch: false,
    hasStadium: false,
  }))
  const setAt = typeof set === 'function' ? set : () => set
  const candidates = new Map<string, HouseType[]>()
  const candidatesFor = (zone: number, houseSet: HouseSet) => {
    const key = `${houseSet}/${zone}`
    let list = candidates.get(key)
    if (!list) candidates.set(key, (list = houseCandidates(zone, startYear, houseSet)))
    return list
  }
  const maxZ = (x: number, y: number) => Math.max(...map.corners(x, y).map((c) => map.height[c]))
  const free = (x: number, y: number, town: number, density: number) => {
    if (!map.isInner(x, y)) return false
    const i = map.index(x, y)
    if (area.town[i] !== town || area.density[i] !== density) return false
    const cls = map.tileClass(i)
    if (cls !== TileClass.clear && cls !== TileClass.trees) return false
    if (map.type[i] & 0x0c) return false // under a bridge
    return (map.slope(x, y).slope & 0x10) === 0 // not steep
  }

  for (let y = 1; y < map.maxY; y++) {
    for (let x = 1; x < map.maxX; x++) {
      const i = map.index(x, y)
      const town = area.town[i]
      const density = area.density[i]
      if (!town || !free(x, y, town, density)) continue
      const z = maxZ(x, y)
      const fits = (size: HouseSize): [number, number] | undefined =>
        northTiles(size, x, y).find(([nx, ny]) =>
          houseTiles(size, nx, ny).every(
            ([hx, hy]) => free(hx, hy, town, density) && maxZ(hx, hy) === z,
          ),
        )
      const result = out[town - 1]
      // A multi-tile house only fits where its tiles share this highest corner, so the set
      // chosen by this tile's highest corner holds for the whole house.
      const pool = [...candidatesFor(DENSITY_ZONE[density as 1 | 2 | 3], setAt(z))]
      let h = tileHash(i, Salt.houses)
      while (pool.length) {
        const house = pool.splice(h % pool.length, 1)[0]
        h = tileHash(h, Salt.houses)
        if ((house.church && result.hasChurch) || (house.stadium && result.hasStadium)) continue
        const north = fits(house.size)
        if (!north) continue
        placeHouse(map, north[0], north[1], {
          id: house.id,
          size: house.size,
          town: town - 1,
          randomBits: tileHash(map.index(north[0], north[1]), Salt.houseBits),
        })
        result.houses++
        result.population += house.population
        if (house.church) result.hasChurch = true
        if (house.stadium) result.hasStadium = true
        break
      }
    }
  }
  return out
}

/** The towns' records for the `CITY` chunk. */
export function townInputs(
  towns: readonly Town[],
  area: TownArea,
  houses: readonly TownHouses[],
): TownInput[] {
  return towns.map((t, k) => ({
    name: t.name,
    xy: area.centres[k],
    city: t.city,
    houses: houses[k].houses,
    hasChurch: houses[k].hasChurch,
    hasStadium: houses[k].hasStadium,
  }))
}
