/**
 * Terrain steps that work on the finished heights (docs/scenario/spec.md, "Terrain").
 */
import { ScenarioMap, Slope, TileClass } from './map'
import { setShore, setSea } from './tiles'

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
 * be flooded from is flat, has one raised corner, or is void.
 */
export function seaAndShore(map: ScenarioMap): void {
  for (let y = 0; y < map.sizeY; y++) {
    for (let x = 0; x < map.sizeX; x++) {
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
          const outside = nx < 0 || ny < 0 || nx > map.maxX || ny > map.maxY
          if (outside || map.tileClass(map.index(nx, ny)) === TileClass.void) {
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
