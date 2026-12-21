/**
 * Snow on the ground (docs/climate/spec.md, "Ground"): the state OpenTTD's tile loop would reach
 * for each tile, written so the map looks right as soon as it is opened and nothing changes
 * visibly afterwards. Runs last, after the void edges.
 */
import { ScenarioMap, TileClass } from './map'
import { roadOnFlatSurface } from './roads'

/** `IsSnowTile`: m3 bit 4 on a clear tile. */
const CLEAR_SNOW_BIT = 0x10
/** Tree ground (m2 bits 6–8): `TREE_GROUND_ROUGH`, `SNOW_DESERT`, `ROUGH_SNOW`. */
const TREE_GROUND_ROUGH = 1
const TREE_GROUND_SNOW_DESERT = 2
const TREE_GROUND_ROUGH_SNOW = 4
/** `IsOnSnowOrDesert` on roads, `HasTunnelBridgeSnowOrDesert` on bridge ends and tunnels: m7 bit 5. */
const SNOW_OR_DESERT_BIT = 0x20

export interface SnowStats {
  /** Clear and tree tiles written snowy. */
  snowyGround: number
  /** Roads, bridge ends and tunnel entrances marked as on snow. */
  snowyRoads: number
}

/**
 * Sub-arctic snow for `snowLine`. With `z` a tile's lowest corner and `k = z − snowLine + 1`:
 * - clear land is snowy where `k ≥ 0`, with density `min(k, 3)`, the ground underneath kept
 *   (`TileLoopClearAlps`);
 * - trees stand on snow (or snow on rough land) where `k ≥ 0`, density `min(k, 3)`
 *   (`TileLoopTreesAlps`);
 * - a road is on snow where its surface is above the snow line: its highest corner on a flat
 *   surface, its lowest otherwise (`TileLoop_Road`);
 * - a bridge end by its highest corner, a tunnel entrance by its lowest (`TileLoop_TunnelBridge`).
 * Houses, water and void tiles have nothing to write.
 */
export function writeSnow(map: ScenarioMap, snowLine: number): SnowStats {
  const stats: SnowStats = { snowyGround: 0, snowyRoads: 0 }
  for (let y = 0; y < map.sizeY; y++) {
    for (let x = 0; x < map.sizeX; x++) {
      const i = map.index(x, y)
      const cls = map.tileClass(i)
      if (
        cls !== TileClass.clear &&
        cls !== TileClass.trees &&
        cls !== TileClass.road &&
        cls !== TileClass.tunnelBridge
      ) {
        continue
      }
      const { slope, z } = map.slope(x, y)
      const maxZ = Math.max(...map.corners(x, y).map((c) => map.height[c]))
      const k = z - snowLine + 1
      switch (cls) {
        case TileClass.clear:
          if (k < 0) break
          map.m3[i] |= CLEAR_SNOW_BIT
          map.m5[i] = (map.m5[i] & ~0x03) | Math.min(k, 3)
          stats.snowyGround++
          break
        case TileClass.trees: {
          if (k < 0) break
          const ground = (map.m2[i] >> 6) & 0x07
          const snowy =
            ground === TREE_GROUND_ROUGH ? TREE_GROUND_ROUGH_SNOW : TREE_GROUND_SNOW_DESERT
          map.m2[i] = (map.m2[i] & ~0x1f0) | (snowy << 6) | (Math.min(k, 3) << 4)
          stats.snowyGround++
          break
        }
        case TileClass.road: {
          const surface = roadOnFlatSurface(slope, map.m5[i] & 0x0f) ? maxZ : z
          if (surface > snowLine) {
            map.m7[i] |= SNOW_OR_DESERT_BIT
            stats.snowyRoads++
          }
          break
        }
        case TileClass.tunnelBridge: {
          const bridge = (map.m5[i] & 0x80) !== 0
          if ((bridge ? maxZ : z) > snowLine) {
            map.m7[i] |= SNOW_OR_DESERT_BIT
            stats.snowyRoads++
          }
          break
        }
      }
    }
  }
  return stats
}
