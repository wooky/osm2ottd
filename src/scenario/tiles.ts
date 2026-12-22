/**
 * Each kind of tile the scenario uses, written into the map's arrays as OpenTTD 15.3's `Make*`
 * functions do (`clear_map.h`, `tree_map.h`, `water_map.h`, `road_map.h`, `town_map.h`,
 * `tunnel_map.h`, `bridge_map.h`, `void_map.h`; docs/scenario/spec.md, "Map chunks").
 *
 * Every setter writes all of m1–m8, so nothing is left over from what the tile was before.
 * Heights and the "bridge above" bits of the type byte are kept.
 */
import { ScenarioMap, TileClass } from './map'

export const Owner = {
  town: 0x0f,
  none: 0x10,
  water: 0x11,
} as const
export type Owner = (typeof Owner)[keyof typeof Owner]

/** No town (`TownID::Invalid`), for road tiles on a map without towns. */
export const INVALID_TOWN = 0xffff

/** `DiagDirection`: NE is −x, SE is +y, SW is +x, NW is −y. */
export const DiagDir = { NE: 0, SE: 1, SW: 2, NW: 3 } as const
export type DiagDir = (typeof DiagDir)[keyof typeof DiagDir]

export const Axis = { X: 0, Y: 1 } as const
export type Axis = (typeof Axis)[keyof typeof Axis]

/** Road pieces (`RoadBits`), in m5 bits 0–3. */
export const RoadBits = {
  NW: 1,
  SW: 2,
  SE: 4,
  NE: 8,
  X: 2 | 8,
  Y: 1 | 4,
  all: 15,
} as const

/** Road verge (`Roadside`), in m6 bits 3–5. */
export const Roadside = {
  barren: 0,
  grass: 1,
  paved: 2,
  streetLights: 3,
  trees: 5,
} as const
export type Roadside = (typeof Roadside)[keyof typeof Roadside]

/** OpenTTD's built-in road type, 'ROAD'. */
const ROADTYPE_ROAD = 0
/** No tram track: `INVALID_ROADTYPE` (63) in m8 bits 6–11. */
const NO_TRAM = 63 << 6

export const WATER_CLASS_SEA = 0
const WATER_CLASS_RIVER = 2
const WATER_CLASS_INVALID = 3
const WATER_TILE_COAST = 1

const TRANSPORT_ROAD = 1
const TREE_GROUND_GRASS = 0
/** Base-set tree types are 0–40, from `TREE_TEMPERATE` to the last toyland tree (`tree_map.h`). */
export const TREE_TYPES = 41
export const TREE_GROWN = 3
/** The construction stage and counter `DoCreateNewIndustry` gives tiles built at map generation. */
const INDUSTRY_GENERATED_STAGE = 2
const INDUSTRY_GENERATED_COUNTER = 3
/** `CLEAR_FIELDS`, the clear ground type in m5 bits 2–4. */
const CLEAR_FIELDS = 3
/** `TOWN_HOUSE_COMPLETED`: m3 bit 7 set, and m5 holds the age. */
const HOUSE_COMPLETED_BIT = 0x80

function setAll(
  map: ScenarioMap,
  i: number,
  cls: TileClass,
  m: {
    m1: number
    m2?: number
    m3?: number
    m4?: number
    m5?: number
    m6?: number
    m7?: number
    m8?: number
  },
): void {
  map.type[i] = (cls << 4) | (map.type[i] & 0x0f)
  map.m1[i] = m.m1
  map.m2[i] = m.m2 ?? 0
  map.m3[i] = m.m3 ?? 0
  map.m4[i] = m.m4 ?? 0
  map.m5[i] = m.m5 ?? 0
  map.m6[i] = m.m6 ?? 0
  map.m7[i] = m.m7 ?? 0
  map.m8[i] = m.m8 ?? 0
}

/** Full grass, nobody's (`MakeClear(t, CLEAR_GRASS, 3)`). */
export function setGrass(map: ScenarioMap, i: number): void {
  setAll(map, i, TileClass.clear, { m1: Owner.none, m5: 0x03 })
}

/** Trees on full grass (`MakeTree`). `count` is 1–4 trees of one type. */
export function setTrees(
  map: ScenarioMap,
  i: number,
  tree: { type: number; count: number; stage?: number },
): void {
  if (!Number.isInteger(tree.type) || tree.type < 0 || tree.type >= TREE_TYPES) {
    throw new RangeError('Tree type')
  }
  if (tree.count < 1 || tree.count > 4) throw new RangeError('Tree count')
  setAll(map, i, TileClass.trees, {
    m1: Owner.none | (WATER_CLASS_INVALID << 5),
    m2: (TREE_GROUND_GRASS << 6) | (3 << 4),
    m3: tree.type,
    m5: ((tree.count - 1) << 6) | (tree.stage ?? TREE_GROWN),
  })
}

/**
 * An industry tile as OpenTTD's map generation leaves it (`MakeIndustry`, then
 * `DoCreateNewIndustry` with `_generating_world`): not completed, construction stage 2 and counter
 * 3, so the next tile loop finishes it, as OpenTTD's own would (docs/industries/spec.md, "Industry
 * tiles"). The tile keeps its tropic zone; `water` is true for a tile on the sea (an oil rig).
 */
export function setIndustryTile(
  map: ScenarioMap,
  i: number,
  tile: { industry: number; gfx: number; randomBits: number; water?: boolean },
): void {
  if (!Number.isInteger(tile.gfx) || tile.gfx < 0 || tile.gfx > 0x1ff) {
    throw new RangeError('Industry tile graphics')
  }
  const waterClass = tile.water ? WATER_CLASS_SEA : WATER_CLASS_INVALID
  setAll(map, i, TileClass.industry, {
    m1: (waterClass << 5) | (INDUSTRY_GENERATED_COUNTER << 2) | INDUSTRY_GENERATED_STAGE,
    m2: tile.industry,
    m3: tile.randomBits & 0xff,
    m5: tile.gfx & 0xff,
    m6: (tile.gfx >> 8) << 2,
  })
}

/** Fence types on the four edges of a field tile, 0 for none (`SetFence`). */
export interface Fences {
  ne?: number
  se?: number
  sw?: number
  nw?: number
}

/**
 * A farm field (`MakeField`): clear land of the fields ground at full density, owned by nobody,
 * belonging to farm `industry`, with field type 0–8 and its fences: NE in m3 bits 5–7, SE in m4
 * bits 2–4, SW in m4 bits 5–7, NW in m6 bits 2–4.
 */
export function setField(
  map: ScenarioMap,
  i: number,
  field: { industry: number; type: number; fences?: Fences },
): void {
  if (!Number.isInteger(field.type) || field.type < 0 || field.type > 8) {
    throw new RangeError('Field type')
  }
  const f = field.fences ?? {}
  setAll(map, i, TileClass.clear, {
    m1: Owner.none,
    m2: field.industry,
    m3: field.type | ((f.ne ?? 0) << 5),
    m4: ((f.se ?? 0) << 2) | ((f.sw ?? 0) << 5),
    m5: (CLEAR_FIELDS << 2) | 3,
    m6: (f.nw ?? 0) << 2,
  })
}

/** Sea (`MakeSea`). */
export function setSea(map: ScenarioMap, i: number): void {
  setAll(map, i, TileClass.water, { m1: Owner.water | (WATER_CLASS_SEA << 5) })
}

/** Shore, a sloped tile at sea level (`MakeShore`). */
export function setShore(map: ScenarioMap, i: number): void {
  setAll(map, i, TileClass.water, {
    m1: Owner.water | (WATER_CLASS_SEA << 5),
    m5: WATER_TILE_COAST << 4,
  })
}

/** River water, which OpenTTD also uses for lakes (`MakeRiver`). */
export function setRiver(map: ScenarioMap, i: number, randomBits: number): void {
  setAll(map, i, TileClass.water, {
    m1: Owner.water | (WATER_CLASS_RIVER << 5),
    m4: randomBits & 0xff,
  })
}

/** An ordinary road tile (`MakeRoadNormal` with the 'ROAD' type and no tram). */
export function setRoad(
  map: ScenarioMap,
  i: number,
  road: { bits: number; owner: Owner; town: number; roadside?: Roadside },
): void {
  if (road.bits <= 0 || road.bits > RoadBits.all) throw new RangeError('Road bits')
  setAll(map, i, TileClass.road, {
    m1: road.owner,
    m2: road.town,
    m3: Owner.town << 4, // tram owner: OWNER_NONE is stored as OWNER_TOWN
    m4: ROADTYPE_ROAD,
    m5: road.bits, // RoadTileType::Normal in bits 6–7
    m6: (road.roadside ?? Roadside.barren) << 3,
    m8: NO_TRAM,
  })
}

/** One tile of a finished house (`MakeHouseTile`, completed, age `age`). */
export function setHouseTile(
  map: ScenarioMap,
  i: number,
  house: { id: number; town: number; randomBits: number; age?: number },
): void {
  setAll(map, i, TileClass.house, {
    m1: house.randomBits & 0xff,
    m2: house.town,
    m3: HOUSE_COMPLETED_BIT,
    m5: house.age ?? 0,
    m8: house.id & 0xfff,
  })
}

export type HouseSize = '1x1' | '2x1' | '1x2' | '2x2'

/**
 * A whole house with its north tile at (x, y), its tiles numbered as `MakeTownHouse` does:
 * 2×1 adds id + 1 at +x; 1×2 adds id + 1 at +y; 2×2 adds id + 1 at +y, id + 2 at +x and id + 3
 * at +x+y. Every tile shares the town and random bits.
 */
export function placeHouse(
  map: ScenarioMap,
  x: number,
  y: number,
  house: { id: number; size: HouseSize; town: number; randomBits: number; age?: number },
): void {
  const parts: [number, number, number][] =
    house.size === '1x1'
      ? [[0, 0, 0]]
      : house.size === '2x1'
        ? [
            [0, 0, 0],
            [1, 0, 1],
          ]
        : house.size === '1x2'
          ? [
              [0, 0, 0],
              [0, 1, 1],
            ]
          : [
              [0, 0, 0],
              [0, 1, 1],
              [1, 0, 2],
              [1, 1, 3],
            ]
  for (const [dx, dy, offset] of parts) {
    setHouseTile(map, map.index(x + dx, y + dy), { ...house, id: house.id + offset })
  }
}

/** Road owner bits for tunnel and bridge ends (`MakeRoadTunnel`, `MakeRoadBridgeRamp`). */
function tunnelBridgeRoadOwners(owner: Owner): { m3: number; m7: number } {
  // The road owner goes in m7; the tram owner (m3 bits 4–7) is only set when not a town.
  return { m7: owner, m3: owner === Owner.town ? 0 : Owner.town << 4 }
}

/**
 * One end of a road bridge (`MakeRoadBridgeRamp`). `dir` points onto the bridge: the north
 * end (lower x or y) gets SW for an X bridge or SE for a Y bridge, the south end the reverse.
 */
export function setRoadBridgeHead(
  map: ScenarioMap,
  i: number,
  head: { owner: Owner; bridgeType: number; dir: DiagDir },
): void {
  if (head.bridgeType < 0 || head.bridgeType > 12) throw new RangeError('Bridge type')
  setAll(map, i, TileClass.tunnelBridge, {
    m1: head.owner,
    ...tunnelBridgeRoadOwners(head.owner),
    m4: ROADTYPE_ROAD,
    m5: 0x80 | (TRANSPORT_ROAD << 2) | head.dir,
    m6: head.bridgeType << 2,
    m8: NO_TRAM,
  })
}

/**
 * One end of a road tunnel (`MakeRoadTunnel`). `dir` points into the tunnel: an entrance on a
 * slope inclined towards NE gets NE (`GetInclinedSlopeDirection`), the other end the reverse.
 */
export function setRoadTunnel(
  map: ScenarioMap,
  i: number,
  end: { owner: Owner; dir: DiagDir },
): void {
  setAll(map, i, TileClass.tunnelBridge, {
    m1: end.owner,
    ...tunnelBridgeRoadOwners(end.owner),
    m4: ROADTYPE_ROAD,
    m5: (TRANSPORT_ROAD << 2) | end.dir,
    m8: NO_TRAM,
  })
}

/** Mark a tile as lying under a bridge along `axis` (`SetBridgeMiddle`). */
export function setBridgeAbove(map: ScenarioMap, i: number, axis: Axis): void {
  map.type[i] |= 1 << (2 + axis)
}

/** A void edge tile (`MakeVoid`, but keeping its height, which is a corner of its neighbours). */
export function setVoid(map: ScenarioMap, i: number): void {
  map.type[i] = TileClass.void << 4
  map.m1[i] = 0
  map.m2[i] = 0
  map.m3[i] = 0
  map.m4[i] = 0
  map.m5[i] = 0
  map.m6[i] = 0
  map.m7[i] = 0
  map.m8[i] = 0
}

/** Make every edge row and column void, as free-form edges require (`IsInnerTile`). */
export function setVoidEdges(map: ScenarioMap): void {
  for (let x = 0; x < map.sizeX; x++) {
    setVoid(map, map.index(x, 0))
    setVoid(map, map.index(x, map.maxY))
  }
  for (let y = 0; y < map.sizeY; y++) {
    setVoid(map, map.index(0, y))
    setVoid(map, map.index(map.maxX, y))
  }
}
