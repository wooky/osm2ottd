/**
 * The scenario's terrain (docs/scenario/spec.md, "Terrain"): heights from the heightmap step's
 * image, then sea and shore on the finished heights.
 */
import { fixSlopes, importHeights } from '../heightmap/heights'
import { ScenarioMap, Slope, TileClass } from './map'
import { setShore, setSea } from './tiles'

/**
 * A grass map with the heights OpenTTD gives the heightmap image (`grey`, `width × height`, grey 0
 * for sea) when it imports it counter clockwise with Highest peak `peak` (`GreyscaleToMapHeights`,
 * `FixSlopes` in `heightmap.cpp`): pixel (c, r) is tile (width − 1 − c, r), the map is
 * `width × height` tiles, and with free-form edges every tile keeps its pixel's height, edge rows
 * included. `FixSlopes` also turns some lowered tiles into rocks at random; the scenario keeps
 * them grass.
 */
export function terrainMap(
  grey: ArrayLike<number>,
  width: number,
  height: number,
  peak: number,
): ScenarioMap {
  if (grey.length !== width * height) {
    throw new Error(`${grey.length} grey values for ${width}×${height} tiles`)
  }
  const map = new ScenarioMap(width, height)
  importHeights(grey, width, height, peak, 'counter-clockwise', map.height)
  fixSlopes(map.height, width, height)
  return map
}

/** `Direction` offsets (`_tileoffs_by_dir`): N, NE, E, SE, S, SW, W, NW as (dx, dy). */
const DIR_OFFSET: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
]
const [N, NE, E, SE, S, SW, W, NW] = [0, 1, 2, 3, 4, 5, 6, 7]

/** From which directions each slope (without its steep bit) can be flooded (`_flood_from_dirs`). */
const FLOOD_FROM_DIRS: readonly (readonly number[])[] = [
  [NW, SW, SE, NE], // flat
  [NE, SE], // W
  [NW, NE], // S
  [NE], // SW
  [NW, SW], // E
  [], // EW
  [NW], // SE
  [N, NW, NE], // WSE, steep S
  [SW, SE], // N
  [SE], // NW
  [], // NS
  [E, NE, SE], // NWS, steep W
  [SW], // NE
  [S, SW, SE], // ENW, steep N
  [W, SW, NW], // SEN, steep E
]

function oneCornerRaised(slope: number): boolean {
  return slope === Slope.W || slope === Slope.S || slope === Slope.E || slope === Slope.N
}

/**
 * Sea and shore, as OpenTTD makes them at the end of generating a map
 * (`ConvertGroundTilesIntoWaterTiles`): every grass tile whose lowest corner is at 0 becomes sea
 * if flat, shore if it has one raised corner, and otherwise shore only where a neighbour it can
 * be flooded from is flat, has one raised corner, or is void. The edge ring counts as void whether
 * or not it has been made void yet (the build makes it void last).
 */
export function seaAndShore(map: ScenarioMap): void {
  for (let y = 1; y < map.maxY; y++) {
    for (let x = 1; x < map.maxX; x++) {
      const i = map.index(x, y)
      if (map.tileClass(i) !== TileClass.clear) continue
      const { slope, z } = map.slope(x, y)
      if (z !== 0) continue
      if (slope === Slope.flat) {
        setSea(map, i)
      } else if (oneCornerRaised(slope)) {
        setShore(map, i)
      } else {
        for (const dir of FLOOD_FROM_DIRS[slope & ~Slope.steep]) {
          const [dx, dy] = DIR_OFFSET[dir]
          const nx = x + dx
          const ny = y + dy
          if (!map.isInner(nx, ny) || map.tileClass(map.index(nx, ny)) === TileClass.void) {
            setShore(map, i)
            break
          }
          const neighbour = map.slope(nx, ny).slope & ~Slope.steep
          if (neighbour === Slope.flat || oneCornerRaised(neighbour)) {
            setShore(map, i)
            break
          }
        }
      }
    }
  }
}
