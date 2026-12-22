# Scenario Spec

## Purpose

This step turns a `GenerateRequest` into one OpenTTD scenario file (`.scn`). The file has the box's terrain, and each feature the player turned on: real towns built by osm2ottd, major roads, lakes and rivers, and forests. The player opens it in OpenTTD's Scenario Editor, or starts it with Play Scenario. See [intent.md](intent.md) for why it exists.

OpenTTD has no import for any of this, so osm2ottd writes the file itself in OpenTTD's savegame format. The facts about OpenTTD below come from the source of OpenTTD 15.3 (paths relative to its `src/`), and the savegame layout from its `docs/savegame_format.md` and `saveload/`. They have not been checked in-game yet. Values marked **(tuning)** are starting values for the plan's tuning phase; they all go in one `tuning.ts`.

## Input

| Field | Use |
|---|---|
| `bounds`, `projection`, `map` | The area and the tile grid, the same as the heightmap's: one map tile per grid cell. |
| `accurateCoastlines` | Sea and land, as for the heightmap. |
| `features.towns` | Towns, with `includeVillages` and `englishNames`, as for the town JSON. |
| `features.roads` | Major roads between towns, with `includeSecondary`. |
| `features.water` | Lakes and rivers above sea level. The sea is always there: it comes from the terrain. |
| `features.forests` | Trees where the forests are. |
| `startYear` | The scenario's start date (1 January of that year) and which house and bridge types exist. |

The file is for OpenTTD 16 (written in 15's savegame version, which 16 loads; see [The file](#the-file)). Industries are built as `docs/industries/spec.md` describes; other features (rail, airports) aren't supported yet, so they can't be on.

## Output

### The file

- **Format:** an OpenTTD savegame of version **362**, the version every OpenTTD 15.x writes. OpenTTD 16 (368 in 16.0-beta5) loads older versions and converts them, so one file works in both. See [Savegame](#savegame).
- **File name:** the heightmap's name with `.scn`: `osm2ottd-<w>x<h>-<lat>_<lng>.scn`, for example `osm2ottd-1024x1024-52.130_5.250.scn`.
- **Determinism:** the same request and the same source data give the same file, byte for byte. Every "random" choice (house types, tree types, tie-breaks) comes from a fixed hash of the tile's position, never from `Math.random` or the time.

### The map

- **Size:** OpenTTD's map is `map.width` tiles along X and `map.height` along Y, the sizes the player chose, or the other way round when the orientation is turned 1 or 3 quarters.
- **Orientation:** the one chosen with **Rotate** (see the frontend spec's "Orientation"), the same as the heightmap step's image of that orientation loaded **counter clockwise**. Grid cell (column `c`, row `r`) becomes the tile `cellToTile` gives (`cellTile` in `cells.ts`); at the default orientation that is (`W − 1 − c`, `r`), so the box's north edge is OpenTTD's Y = 0 edge (top right on screen) and its east edge the X = 0 edge (top left). Every step works on grid cells and turns them into tiles through `cellTile`, so the terrain, water, roads, towns and forests all turn together. The file name gets `-turn<q>` like the heightmap's.
- **Void edges:** OpenTTD's map always has void tiles (`MP_VOID`) at X = MaxX and Y = MaxY, and, with free-form edges on (the default, `world_settings.ini`), also at X = 0 and Y = 0 (`IsInnerTile`, `tile_map.h`). So the box's outer ring of cells is void, and the playable map is `(W − 2) × (H − 2)` tiles. Nothing is built on void tiles, but their heights still count: they are the outer corners of the tiles next to them.

### Import instructions

Shown in the result panel:

1. Put the file in OpenTTD's `scenario` folder:
   - Windows: `Documents\OpenTTD\scenario`
   - macOS: `~/Documents/OpenTTD/scenario`
   - Linux: `~/.local/share/openttd/scenario`
2. To look it over and finish it (this is the way osm2ottd expects): from the main menu, **Scenario Editor**, then the file menu's **Load scenario**, and pick the file. Add industries or anything else, and save it with **Save scenario**.
3. To play it as it is: from the main menu, **Play Scenario**, and pick the file.

No map size, rotation, height or town settings to choose. Settings the file doesn't fix (see [Other chunks](#other-chunks)) are the player's own new-game settings, as for a scenario they start themselves. A scenario without towns has to get one in the Scenario Editor first: OpenTTD won't play a map without towns.

## Pipeline

It runs in a Web Worker, with progress and Cancel, like the other outputs.

1. **Plan:** the tile grid and the download cells (docs/caching/spec.md).
2. **Terrain:** the heightmap step's pipeline, unchanged up to its finished image and recommended Highest peak `H` (elevation, and coastlines with Accurate coastlines), run as for OpenTTD 16 whatever `openttd` says, so that `H` is chosen for the counter-clockwise import the scenario uses. See [Terrain](#terrain).
3. **Survey:** the places with the building and land-use counts (the town JSON step's survey), then the counts of the roads, water, forests, desert and rainforest areas and (with Industries) industrial sites the request needs, for the cells the cache doesn't hold (`surveyCells`).
4. **Size check:** one estimate for every download of what is still to download (bytes per element: 1,000 per road, 2.6 KB per water area or river line, 2 KB per forest, 3.8 KB per desert and rainforest area, 2.2 KB per industrial site, measured on whole cells (docs/caching/plan.md, Phase 8), the buildings as the town JSON counts them); what the cache holds is shown apart. Over 100 MB in all, ask the player (see [User interface](#user-interface)). Town streets aren't in it: they are only known once the towns are chosen.
5. **Downloads:** buildings (or land use) for the towns; roads; water; forests (also for forest industries); the sub-tropical desert and rainforest; industrial sites. Each cell by cell, cached cells first, added to the map's grids and dropped before the next. The desert and rainforest areas are downloaded for every scenario, so that changing the climate downloads nothing; only sub-tropical uses them.
6. **Towns:** classify town tiles and choose the towns, as the town JSON step does.
7. **Town streets:** download the streets the scale allows inside the chosen towns (see [Town streets](#town-streets)), leaving out the classes Major roads already downloaded whole (on coarse maps, all of them).
8. **Build:** in this order, each step seeing what the earlier ones placed:
   1. heights, sea and shore;
   2. lakes and rivers;
   3. roads (major roads and town streets together), with bridges, tunnels and detours, and the town centres;
   4. the sub-arctic snow line and the sub-tropical zones;
   5. with Industries: the sites' industries, levelling their land, then farms and plantations (`docs/industries/spec.md`);
   6. houses;
   7. with Industries: each town's industry, replacing houses;
   8. trees;
   9. with Industries: fields on the farmland still clear;
   10. void edges, then snow and desert ground.
9. **Write:** the savegame, compressed, handed to the page for download.

**Memory:** the whole pipeline at 4096 × 4096 (made-up data: hills, roads, a river, forests, a town) peaks at about 690 MB in Node, 460 MB of it typed arrays, and takes 45 s; a 64-bit browser tab allows several GB, so the map is built whole and no size needs a warning.

## Terrain

- **Heights:** the heightmap step's image, turned into tile heights exactly as OpenTTD imports it counter clockwise with Highest peak `H` (grey 0 is height 0; grey `g ≥ 1` is `1 + (g − 1) × H / 255`), followed by OpenTTD's `FixSlopes`. With free-form edges every tile keeps its pixel's height, the edge ring included (`GreyscaleToMapHeights`). `FixSlopes` turns some tiles it lowers into rocks at random; the scenario leaves them grass. This is the import `src/heightmap/heights.ts` already simulates. The scenario's land is therefore the land the player gets from the heightmap with the recommended settings.
- **Heights are corners.** OpenTTD stores one height per tile, the height of its **north corner**; a tile's other corners are its neighbours' heights (`tile_map.cpp`). The tile's height is its lowest corner, and its slope says which corners are higher. Every change below (levelling a lake, stepping a river, levelling a road tile) changes corner heights, and afterwards no two neighbouring heights may differ by more than 1. The writer enforces that by lowering, as `FixSlopes` does, after each step that changes heights; nothing checks it when OpenTTD loads the file.
- **Sea and shore:** as OpenTTD does at the end of generating a map (`ConvertGroundTilesIntoWaterTiles`, `water_cmd.cpp`), applied to every tile whose lowest corner is 0: a flat tile becomes **sea**; a tile with one raised corner becomes **shore**; any other slope becomes shore only where a neighbour on its low side is flat, has one raised corner, or is void. Shore is never written flat or on the two "saddle" slopes (`SLOPE_EW`, `SLOPE_NS`).
- **Land at height 0 floods.** During play, sea, shore with one raised corner, and the void edge flood any flat neighbour at height 0 (`TileLoop_Water`), destroying roads and houses on it. Since every land tile from the heightmap is at least height 1, this only matters where a later step lowers land: no step may lower a land tile to a flat height 0.
- **Height limit:** the scenario's `map_height_limit` setting is written as `max(30, highest height + 15)`, capped at 255, as OpenTTD's own generator sets it (`genworld.cpp`). Leaving it at 0 ("auto") would make all terraforming fail in the game.
- **Ground:** land that nothing else uses is full grass (`MP_CLEAR`, grass, density 3).

## Water

The **Water** feature brings OSM's lakes and rivers. They are **river-class** water (`WATER_CLASS_RIVER`), which OpenTTD's own generator uses for rivers and lakes at any height: it doesn't flood and isn't flooded.

### Sources

| What | OSM | Becomes |
|---|---|---|
| Lakes | `natural=water` areas, except those tagged `water=river`, `canal`, `lagoon` or `moat` (tuning) | flat water at one height |
| Wide rivers | `natural=water` + `water=river` areas, and the older `waterway=riverbank` areas | water along the river's course |
| River lines | `waterway=river` and `waterway=canal` ways | one-tile-wide rivers |

Ways and multipolygon relations, with geometry. Streams, ditches and drains are left out, and so are river and canal ways underground (`tunnel=*` other than `no`, which includes culverts, and `covered=yes`): the Alps box has hydropower tunnels tagged as canals that run 15 km through the mountains, and 277 of the Utrecht box's 1,167 river and canal ways are culverts or tunnels.

### Lakes

- **Tiles:** a tile is water if its centre lies inside a lake (even-odd rule over all of an area's member ways, as land use is in the town JSON step). Lakes smaller than a tile disappear, and so do arms narrower than a tile.
- **Level:** each connected group of lake tiles is flat at one height, so water never stands above its shore. Of the heights between the group's lowest and highest corner, it takes the one that keeps the most of its tiles as water (the higher of equals), where at a given level:
  - a tile with a corner more than 4 levels above it (tuning, `LAKE_MAX_CUT`) is land: a bank or island the outline takes in, which would otherwise be cut deep into the land around;
  - so is every tile at a shore corner below the level (the corners shared with other tiles), outward until the shore is high enough: a reservoir stops short of its dam instead of being cut down to the valley below it, and a pond on a slope shrinks or goes.

  In a bowl that is the lowest corner height on the shore; in a reservoir, about its surface. The shore corners are lowered to it, and the land around them where it would stand more than 1 above; the corners inside the lake are set to it, which raises the odd one where the elevation data dips below. Phase 12 found the need: with the level at the lowest shore corner, Hong Kong's reservoirs (Shing Mun's outline at full level, with ponds by its dam) were cut up to 24 levels, about 180 m, into the hills at 2048 tiles; now no lake cuts more than 4 levels, keeping 82% of the lake tiles.
- A lake whose level comes out at 0 (its shore touches the sea or land at 0) is sea, not river water.
- A wide river area that no river line runs through is a lake.

### Rivers

- **Lines:** each river or canal way is drawn as a 4-connected line of tiles along its course (a diagonal step, or a crossing at a tile's corner, becomes two tiles, always along the column first), in the way's direction, which in OSM is downstream. Ways join where exactly one ends and one starts at the same node; at a confluence or a split each way is a line of its own. Lines are cut at the void ring.
- **At coarse scales:** a river line shorter than **8 tiles** inside the box is left out, unless it touches a longer river, a lake or a wide river (tuning).
- **Order:** longest line first, so a tributary ends where it reaches the river it flows into. A line stops at any tile that is already water (sea, shore, a lake or an earlier line) and starts again after it.
- **Wide rivers:** where a river area covers a tile centre, the tile is water too. Each corner of the area's tiles takes the height of the nearest corner of a river line (the lower one where two are as near, counted in steps along the water's corners), so a row of tiles beside a line's inclined tile is inclined too. Corners inside the river are set to that height, corners on its bank are only lowered.
- **Flowing down:** OpenTTD water can't stand on a slope except as an **inclined river tile**: one whose slope runs along the flow (`SLOPE_NE`, `SE`, `SW` or `NW`), with water on the tiles before and after it (`RiverFlowsDown`, `landscape.cpp`). So along each river, from its source to its mouth:
  - the level never rises and never stands above the land: where the land rises (a valley bottom that isn't quite one in the elevation data, a dam), the river cuts through it by lowering the land. Of the levels that do this, the river takes the highest, found in one pass downstream (each tile at most the one before and at most its own lowest corner) and one back upstream (each tile at most 1 above the next, or level with it where the next can't step);
  - every river tile is either flat or inclined along the flow, so it falls by at most one height per tile. Since neighbouring heights never differ by more than 1, the land never falls faster than that; a tile whose slope doesn't fit (inclined across the flow, one corner raised) is made to fit by lowering its higher corners;
  - a step can't sit on a bend or a junction, so the river stays at the higher level there, lowering the land, and steps down on the next straight tile.
- **Wide rivers** step where the whole width can step on one row of inclined tiles across the flow. Where that doesn't fit, a water tile left on any other slope is lowered flat to its lowest corner, and the tiles around it are checked again, so the step moves upstream until it fits (see [Open questions](#open-questions)). The same last check catches any water tile that two rivers or a river and a lake have left out of shape.
- A river ends where it reaches the sea, a lake, another river or the map edge.

## Roads

Every road is one tile wide, built of OpenTTD's ordinary road (`ROADTYPE_ROAD`, the 'ROAD' label), with no tram tracks.

### What becomes a road

A **main road** is one OSM's standard map draws orange or stronger: `highway=primary`, `trunk` or `motorway`, with their `_link` roads.

| Roads | When |
|---|---|
| Main roads, across the whole map | The **Major roads** feature is on |
| `secondary` and `secondary_link`, across the whole map | Major roads with **Include secondary roads** |
| A town's streets | The **Cities and towns** feature is on; which streets depends on the tile size, see [Town streets](#town-streets) |

With Major roads off and towns on, the towns still get their main roads inside the town; they end at the town's edge.

### Drawing roads on the grid

- **Lines:** each way becomes a 4-connected line of tiles along its course, like a river, cut at the void ring, with the tile of each of its OSM nodes. Each tile gets the road pieces (`ROAD_NW`, `SW`, `SE`, `NE`) towards the tiles before and after it on the line, ORed with those of every other line through it.
- **Junctions:** two ways join only where they share an OSM node, or where one ends on the other's tile. Roads that only touch, or that cross without a shared node, aren't joined: one goes over the other on a bridge where one fits (see [Bridges and tunnels](#bridges-and-tunnels)); otherwise they are joined after all, since a junction is always playable.
- **Dual carriageways:** one-way ways (not slip roads) with the same `ref` (or `name`, when there is no `ref`) that join end to start at a node form a carriageway, known by its lowest way id. A one-way line is half of a dual carriageway when most of its tiles (80%, tuning) have, within 2 tiles (tuning), a tile of another carriageway with the same `ref`, running either way: a motorway with local lanes beside its main ones (common in the Netherlands) has four carriageways, two each way. Of the halves, the carriageway with the lowest id stays and the others are dropped (Phase 12; before, only opposite directions were paired, which kept both carriageways of one direction). A road whose end met the dropped half (a shared node, or its end on the dropped half's tiles) is extended along the shortest path, up to 4 tiles (tuning), to the half that stays. Slip roads (`_link`) with an end that then touches no other road are dropped, repeatedly; an end cut off at the map's edge counts as touching.
- **Parallel roads:** two roads running side by side on neighbouring tiles without joining look like a two-tile-wide road. Where a road runs straight beside another, along the same axis and without sharing a node with it, for 3 or more tiles (tuning), the less important one (by class, town streets below main roads, then the shorter line, then the higher way id) moves that stretch one tile further out, keeping its two end tiles and stepping out and back at them. Where the tiles further out aren't free (water, another road, the edge), the stretch is dropped instead, and the road joins the other one at both ends of it.
- **Ownership:** a road tile on a town's tiles belongs to that town (`OWNER_TOWN`, the town's index in m2), so the town treats it as its own when it grows. Roads outside towns belong to nobody (`OWNER_NONE`), with m2 holding the nearest town by Manhattan distance, ties going to the lower town index (OpenTTD doesn't recompute it on load), or no town (`0xFFFF`) when there are none. Roads keep a grass verge outside towns and pavement inside; the game changes verges itself as towns grow.

### Slopes

Roads fit nearly every slope, with the foundations OpenTTD adds by itself (`build_on_slopes` is on by default; foundations aren't stored, `road_cmd.cpp` works them out from the slope and the road pieces):

- A straight road may go up or down any slope along it, or across any non-steep slope.
- On a slope, a turn, junction or dead end is allowed only with the pieces OpenTTD accepts for that slope (`_invalid_tileh_slopes_road`): for example, on a tile with one raised corner, only the two pieces touching that corner.
- A steep slope counts as its highest corner raised alone, as `CheckRoadSlope` treats it.
- A dead end whose single piece doesn't fit is made straight (both pieces of its axis) where that fits, as OpenTTD completes uphill roads.
- Any other road tile whose pieces its slope doesn't allow is **levelled** (its corners lowered to its lowest corner, keeping every height step at most 1), and the road tiles around it are checked again. Levelling may lower the corners of grass, trees and other road tiles only; if it would change water, a house or a bridge, the tile is left out and the road takes a detour (Phase 7).

### Bridges and tunnels

- **Where:** a road gets a bridge where it crosses water (sea, a lake or a river) or another road it doesn't join. Which road goes over another is decided by `bridge=*`, then `layer`, then the more important road. A `bridge=*` way over land is drawn as road on the ground, since roads can climb any slope. A road gets a tunnel where its OSM way is a tunnel (`tunnel=*`); the portal is looked for on the way's first and last 3 tiles, as a way's end rarely falls exactly where OpenTTD needs one. osm2ottd doesn't add tunnels the real road doesn't have: roads can climb any hill. At 100 m or more per tile tunnels rarely fit, because tunnel ways are short or diagonal and their ends lie on flat tiles.
- **Ways joined first:** ways that meet end to end where no other way touches the tile, such as a road and the bridge way that carries it over a river, become one line, so the river is in the middle of a line and gets bridged rather than cutting both ways back to the bank.
  - **Bridges:** straight along X or Y; both heads on land, at the same height, each flat or on the slope rising towards the bridge; every tile underneath no higher than the heads and at most 12 levels below the deck (`max_bridge_height`); at most 64 middle tiles (`max_bridge_length`) and within the bridge type's own range; no other bridge crossing it. Trees and houses can't stand under a bridge. A head tile may be levelled, as for roads, to make it fit.
  - **Tunnels:** straight; both ends on the inclined slope facing into the hill, at the same height; at most 64 tiles in between (`max_tunnel_length`); not crossing another tunnel at the same height; neither end on water.
- **Bridge type:** the fastest type available in the start year (`table/bridge_land.h`) whose length range fits. From 1930 on that is the girder bridge for up to 2 middle tiles, the fastest cantilever bridge for 3–9 and the fastest steel suspension bridge beyond; the tubular bridges appear from 1995, 2005 and 2010. Before 1930 only the wooden, concrete and concrete suspension bridges exist.
- **Real tunnel that doesn't fit:** it becomes road over the hill. Only crossings of water and of other roads need something else: a bridge or a detour.

### Detours

Where a road can't be built as drawn (water no bridge can cross, a slope that can't be levelled, a house in the way), it takes a detour, **as long as it needs to be**: getting road vehicles through matters more than following the real route.

- The detour is the cheapest path from a good tile up to 2 tiles before the problem to one up to 2 tiles after it, over tiles a road can use, allowing bridges where they fit (a bridge may start only where the next tile can't take a road, or is a road). Its cost prefers staying close to the real route, flat tiles and few turns, and it costs extra to step onto any tile of a road it should cross rather than join (weights: tuning). Bridge heads that need levelling are levelled as soon as the detour is chosen.
- There is no limit on its length. If no path exists at all (an island, a lake with no bridgeable point), the road stops on both sides of the problem and the result panel counts it. A crossing of another road that no bridge can take becomes a junction instead.
- A road whose end lies on the problem (it ends in a lake, say, or runs along a river on the same tiles) just stops before it; these are counted too.
- Tiles still unfit after levelling are blocked and the detours are searched again, up to 3 rounds.

## Towns

The **Cities and towns** feature. The town JSON step's work is reused up to its list of chosen towns: places, buildings (or land use, or places only), town tiles with their densities (houses, flats, centre), clusters, assigning tiles to places, and spacing (see [../towns/spec.md](../towns/spec.md)). What changes is that osm2ottd builds the towns instead of handing OpenTTD a target population.

### Town streets

On a coarse map a tile is bigger than a town's blocks, so only its main streets fit; on a fine map most streets do. Each street class is used from a tile size down (the tile side at the box's middle row; tuning):

| Streets | Used when a tile is at most |
|---|---|
| Main roads (`primary`, `trunk`, `motorway`, links) | always |
| `secondary` | 160 m |
| `tertiary` | 100 m |
| `residential`, `unclassified`, `living_street` | 35 m |

Tuned in Phase 12 on the samples, against OpenTTD's own towns, whose roads are about 30–45% of their tiles. With these limits a town's tiles are 15–21% road at 156 m (secondary roads added, from 5–12% with main roads only), 10–15% at 39 m, 41–45% at 29 m and 22–37% at 15–20 m. Residential streets at 39 m were tried and rejected: a street takes a whole tile however large, so Utrecht's tiles became 60% road and its population fell from 2.3 to 0.8 million.

- Only the parts on the town's own tiles, and up to 2 tiles beyond, are built; each town's streets are downloaded in its area's bounding box, up to 25 towns a request. A tile in the 2-tile margin belongs to the nearest town's area. Main roads between towns are the Major roads feature's; a main road also downloaded by that feature is built whole, not cut at the town's area.
- Every road in a town's area, street or main road, is the town's (owner town, paved verge).
- A town sized from places only has no tiles, so it gets no streets: only its centre road (see [Town records](#town-records)).
- Service roads, tracks, paths and private roads are never used.
- For scale: a 40 km box at 256 tiles has 156 m tiles (main roads only); at 1024 tiles, 39 m (secondary and tertiary too); at 2048 tiles, 20 m (all streets).

### Houses

Every town tile that isn't road, water or under a bridge gets a house, as long as its slope isn't steep (OpenTTD puts a levelling foundation under houses on other slopes, `town_cmd.cpp` `GetFoundation_Town`).

- **Which houses:** OpenTTD's base-set houses of the scenario's climate (below for temperate; the other climates, and sub-arctic's houses above and below the snow line, are in `docs/climate/spec.md`'s [Houses](../climate/spec.md#houses)) (`table/town_land.h`) whose years include the start year (`min_year ≤ year ≤ max_year`), and that OpenTTD itself would build in the zone the tile's density stands for:

  | Density | OpenTTD zone | Houses in 1950 | Average population |
  |---|---|---|---|
  | Houses | outskirts (1) | town houses, old houses, houses | about 19 |
  | Flats | inner suburb (3) | town houses, houses, flats, shops and offices, theatre, cinema, statue, park | about 54 |
  | Centre | centre (4) | flats, shops and offices, theatre, cinema, statue, fountain | about 62 |

  Later start years bring the office blocks (from 1957), hotels (1959), tall office blocks (1963), small blocks of flats (1968) and the rest; earlier ones fewer types.
- **Choice:** each tile picks among its candidates with equal chances, as OpenTTD does (every base-set house has the same probability), using the tile's hash.
- **One church and one stadium per town,** as OpenTTD allows; the town's flags record that it has them.
- **Larger houses:** a 2 × 2 house (stadium, shopping mall) or 1 × 2 house (hotel) is placed only where all its tiles are free town tiles of the same town and density, with the same highest corner (`CheckBuildHouseSameZ`), and its tiles follow OpenTTD's layout (the north tile has the base id, the others id + 1 to + 3); otherwise the tile picks a one-tile house.
- **Finished:** every house is complete (construction stage 3) and new (age 0), as if founded in the Scenario Editor.
- **Population:** OpenTTD counts it from the houses when it loads the file. In 1950 it comes out between 11% below and 45% above the town JSON's targets in the samples: an outskirts house holds about 19 people, against the JSON's 18 per tile times its house share of 0.6, while the large buildings the centre's 150 stand for don't exist yet. The result panel shows the scenario's own figures.

### Town records

Each town gets a record (`CITY` chunk) set the way founding a town in the Scenario Editor sets it (`DoCreateTown`), so it behaves like any other town:

- **Name:** the place's name (native or English, cut to 31 characters, duplicates numbered, as in the town JSON) as the town's custom name. The name generator fields are set to OpenTTD's English generator, which only matters if the custom name were removed.
- **Centre** (`xy`): the place's tile. Town growth starts from a road on or right next to the centre (`GrowTown` looks at the centre and the 12 tiles it walks round it, all within 2 tiles), so if there is none, the centre moves to the nearest road in the town's area; a town with no roads at all gets a one-tile road on its centre, or on the nearest tile that can take one (grass or trees, not under a bridge, a straight piece fitting the slope).
- **City:** `place=city` towns are cities (`larger_town`), which grow faster.
- **Layout:** OpenTTD's default, "original". The grid layouts would fight a real street network.
- **Everything else** as `DoCreateTown` sets it: ratings 500 (the initial value) for all 15 companies, no statues, no exclusivity (`0xFF`), no funding, `time_until_rebuild` 10, the growth rate and counter it starts with (`GetNormalGrowthRate` with no stations and the default growth speed, then `UpdateTownGrowCounter`; OpenTTD recomputes both every month), and an empty cargo history (the `supplied` list empty, `received` six zero entries). Population, house counts and the town's zones are recomputed by OpenTTD on load (`RebuildTownCaches`).
- **Spacing:** OpenTTD doesn't check spacing on load, but the town JSON's rules (20 tiles apart, 12 from the edge) are kept, so the player can edit and grow towns as usual.

Town tiles left out by the town JSON's rules (clusters with no place within 20 tiles) stay empty land.

## Forests

The **Forests** feature: `landuse=forest` and `natural=wood` areas.

- A tile whose centre lies inside a forest becomes trees (`MP_TREES`) if nothing else is on it, and isn't under a bridge.
- Each such tile holds 2 to 4 fully grown trees (tuning) of the climate's tree types (the 12 temperate ones in temperate; the others in `docs/climate/spec.md`'s [Trees](../climate/spec.md#trees)), picked by the tile's hash, on grass.
- Forests smaller than a tile disappear.

## Savegame

The file follows `docs/savegame_format.md`: a 4-character compression tag, the savegame version, then a list of chunks.

### Header and compression

- **Header:** 8 bytes: the tag `OTTZ` (zlib), then the version as a big-endian 32-bit `362 << 16` (`01 6A 00 00`) (`saveload.cpp`).
- **Body:** a standard zlib stream (header included, not raw deflate or gzip), the same as the browser's `CompressionStream('deflate')` makes, or `fflate`'s zlib. It is compressed as it is written, chunk by chunk, so a large map is never held twice.
- **Chunks:** each is a 4-byte tag and its body; a 32-bit 0 ends the list. All numbers are big-endian. Chunks go in OpenTTD's own order (`saveload.cpp` `ChunkHandlers`), and `MAPS` must come before the other map chunks, since it allocates the map. An unknown tag makes OpenTTD reject the file.
- **Encodings** (`saveload.cpp`): the map arrays are `CH_RIFF` chunks (a 32-bit length with the chunk type in its top bits, then the raw bytes). Everything else is a `CH_TABLE`: a header naming each field and its type, then the records, each prefixed with its length in OpenTTD's "gamma" code, then a 0. OpenTTD matches fields by name and skips names it doesn't know, so the file may leave fields out; a known name with a different type is an error. Records are indexed from 0 in order.

### Map chunks

The map is eleven chunks of per-tile arrays, each in tile order (`y × SizeX + x`), big-endian where 16-bit (`saveload/map_sl.cpp`):

| Chunk | Contents |
|---|---|
| `MAPS` | the map size (a table with `dim_x`, `dim_y`) |
| `MAPT` | tile type (high 4 bits) and the "bridge above" bits |
| `MAPH` | height of the north corner |
| `MAPO`, `MAP2`, `M3LO`, `M3HI`, `MAP5`, `MAPE`, `MAP7`, `MAP8` | the tile's data bytes m1, m2 (16-bit), m3, m4, m5, m6, m7, m8 (16-bit) |

What each tile type puts in them (all from 15.3's `*_map.h`):

| Tile | type | m1 | m2 | m3 | m4 | m5 | m6 | m8 |
|---|---|---|---|---|---|---|---|---|
| Grass | `0x00` | `0x10` (no owner) | 0 | 0 | 0 | `0x03` (grass, full) | 0 | 0 |
| Trees | `0x40` | `0x70` | ground grass, density 3 | tree type 0–11 | 0 | count − 1 (bits 6–7), stage 3 | 0 | 0 |
| Sea | `0x60` | `0x11` (water owner, sea) | 0 | 0 | 0 | 0 | 0 | 0 |
| Shore | `0x60` | `0x11` | 0 | 0 | 0 | `0x10` (coast) | 0 | 0 |
| River water | `0x60` | `0x51` (river class) | 0 | 0 | hash bits | 0 | 0 | 0 |
| Road | `0x20` | owner (`0x0F` town, `0x10` none) | town index | `0xF0` | road type 0 | road pieces | verge (bits 3–5) | `0x0FC0` (no tram) |
| House | `0x30` | hash bits | town index | `0x80` (complete) | 0 | age 0 | 0 | house id |
| Bridge head / tunnel end | `0x90` | owner | 0 | 0 | road type 0 | head or tunnel, road, direction | bridge type (bits 2–5) | `0x0FC0` |
| Void | `0x70` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

- Tiles under a bridge keep their own type and set the "bridge above" bit for the bridge's axis in the type byte.
- m7 is 0 everywhere except on bridge heads and tunnel ends, where it holds the road owner.

### Other chunks

OpenTTD doesn't require any chunk to be present. Before reading a file it starts an empty game from the player's **new-game settings** (`InitializeGame`, `MakeNewgameSettingsLive`), and each chunk in the file overwrites its part. So a chunk left out isn't an error, but what's in its place comes from the player's own configuration, not from OpenTTD's built-in defaults. That decides what the file must contain:

| Chunk | Contents | Why |
|---|---|---|
| `MAPS` and the map arrays | see above | Without them the map is an empty 256 × 256 |
| `DATE` | `date` and `economy_date` both 1 January of the start year (days since 1 January of year 0), their fractions 0, `cur_tileloop_tile` 1, the competitor timer as a new game has it (0, 0, fired), the random state and the first disaster delay (730 + up to 511 days, as `StartupDisasters` sets it) from a seed, so the file stays the same for the same request | Play Scenario starts on this date; the Scenario Editor shows and changes `starting_year` |
| `PATS` | `game_creation.landscape` (the climate: 0 temperate, 1 sub-arctic, 2 sub-tropical, 3 toyland), `game_creation.snow_line_height` (sub-arctic, see `docs/climate/spec.md`), `game_creation.starting_year`, `construction.map_height_limit` (see [Terrain](#terrain)), `construction.freeform_edges` 1, `economy.timekeeping_units` 0 (calendar) | The map depends on these. Every other setting is left out, so it is the player's own, as for a scenario they start themselves. (The map size is not a setting; it comes from `MAPS`.) |
| `CITY` | the towns, see [Town records](#town-records) | |
| `INDY`, `IBLD`, `ITBL` | with industries only: the industries as map generation leaves them, and the builder's state (`docs/industries/spec.md`, "Industry records") | Without `INDY` there are none; the other two keep OpenTTD from adding random ones as if the map had been generated without them |
| `NGRF` | no records | An empty list loads no NewGRFs; without the chunk, the player's own new-game NewGRFs would be used |
| `GSDT` | no records | An empty list means no GameScript; without the chunk, the player's configured GameScript would start |
| `VIEW` | the map's centre, normal zoom | Where the camera starts. OpenTTD saves the scroll position of the window's top-left corner, so the centre is worked out for a 1280 × 720 window; larger or smaller windows start a little off centre |

Left out, because OpenTTD fills them in: the gamelog, companies (OpenTTD creates company 0 itself after loading), engines (Play Scenario starts them at the scenario's date), the rail and road type label maps (with none, road type 0 is 'ROAD'), water regions, animated tiles, and every pool the scenario doesn't use (stations, vehicles, signs, and so on; industries too when there are none).

**What OpenTTD recomputes on load, and what it doesn't** (`afterload.cpp`):

- Recomputed: each town's population, house count, building counts and zones (`RebuildTownCaches`, always), town signs, the town index tree, water regions.
- Checked: multi-tile houses whose parts don't match OpenTTD's layout are removed.
- **Not** recomputed, so the writer must get them right: the void edges, the nearest-town index on roads that don't belong to a town (only redone for very old saves), the town name generator (`townnametype` must be one of the built-in ones, `0x20C0` + n, or the file is rejected), the church and stadium flags, and the height rules.

**No towns:** the Scenario Editor opens a map without towns, but **Play Scenario refuses it** ("no town in scenario", `afterload.cpp`). So a scenario generated with Cities and towns off, or where no town was found, has to get a town in the Scenario Editor before it can be played; the result panel says so.

**OpenTTD 16** (16.0-beta5) converts version 362 files only in ways that don't touch this file's content (vehicles, rail waypoints, sign colours, the byte order of label maps, which this file doesn't have).

## Data sources

Everything except elevation comes from the **Overpass API**, with the town JSON step's retries, busy handling and size check, on the fixed world cells of the download cache (docs/caching/spec.md): each download's cells are counted, batched into requests and cached per cell. No download depends on the climate or the map size, so changing them downloads nothing: water comes with every area, industries with every climate's kinds, and roads in four layers by class (motorway to primary; secondary; tertiary; unclassified, residential and living streets), which main roads and town streets share.

| Query | Form | Size measured (40 km box around Utrecht, December 2026) |
|---|---|---|
| Places, buildings, land use | as in the town JSON step | as there |
| Main roads | `way["highway"~"^(motorway\|trunk\|primary)(_link)?$"](S,W,N,E); out body geom;` (`secondary` with the option). `body` adds the node ids that junctions need | 6,930 ways, 6.4 MB: about **930 bytes per way** (830 without node ids) |
| Town streets | the road layers holding the classes the scale allows, on the cells of at most 1/16° that touch a town's box | 48,948 tertiary, unclassified, residential and living streets, 31.5 MB: about **640 bytes per way** |
| Water | `wr["natural"="water"]` and `wr["waterway"="riverbank"]` areas and `way["waterway"~"^(river\|canal)$"]` lines in one download, `out body geom` (so multipolygons keep their members) | 23,737 water areas: 3.8 MB of bounding boxes (160 bytes each); all their geometry is over 59 MB (the server cut the answer off there). 126 river and 1,462 canal ways |
| Forests | `wr["landuse"="forest"]; wr["natural"="wood"]`, `out body geom` (`out tags geom`, as measured, leaves out relations' members, and so every multipolygon) | 3,464 areas, 4.4 MB: about **1.3 KB per area** |

- **Every water area.** Most water areas are far smaller than a tile: in the Utrecht box only 39 of the 23,737 `natural=water` areas are lakes or reservoirs and 87 are rivers; the rest are ponds, ditches and canals. Until caching, only the areas whose bounding box was at least a tile across were downloaded in full (a second step by id), which tied the download to the map size. Now every area is downloaded on cells small enough for the server, and the water collector skips those under a tile across on their narrow side (`atLeastATile`), which disappear anyway (see [Lakes](#lakes)).
- Only the tags the build uses are read: `highway`, `oneway`, `ref`, `name`, `bridge`, `tunnel`, `layer` for roads; `natural`, `water`, `waterway` for water.
- **Attribution:** the elevation attribution as for the heightmap, and "Map data © OpenStreetMap contributors, ODbL" for everything from OSM, in the result panel. OpenTTD has no place for it in the file.

## User interface

- **Generate scenario** in the Generate menu is enabled whenever a box is placed. It needs no feature: with every feature off, the scenario is the land and the sea.
- **Start year:** **Start year** in the config bar's **Scenario settings** menu (1950 by default, OpenTTD's limits 0 to 5,000,000), kept in the URL as `year=`. Only the scenario uses it.
- **Climate:** any of OpenTTD's four climates, from the **Scenario settings** menu, with the snow coverage for sub-arctic; see `docs/climate/spec.md`.
- **Progress:** the same panel as the other outputs, with the stages "Downloading elevation", "Finding towns", "Counting downloads", "Downloading buildings", "Downloading roads", "Downloading water", "Downloading forests", "Measuring towns", "Downloading town streets", "Building the map" and "Writing the file", each download with its requests and megabytes (see docs/caching/spec.md, "User interface").
- **Large downloads:** when the size check is over **100 MB** in total, the panel lists the size of each feature's download, largest first, and asks before starting: **Continue** or **Cancel**. When the buildings are more than half of it, the choices are instead **Download everything**, **Use land use for the towns** and **Places only for the towns** (each with its total), or **Cancel**. The player can also cancel and turn features off.
- **Result:** the map size, climate and start year; the number of towns and houses, road tiles, bridges and tunnels, how many roads needed a detour and how many couldn't connect at all, lakes and rivers, and forest tiles (each line only with its feature on); for sub-arctic the snow line, and for sub-tropical the desert and rainforest tiles; the ten largest towns with the population of their houses; the file name with **Download again**; how to open it (the file goes in OpenTTD's `scenario` folder, then **Play Scenario** or the Scenario Editor, in 15 or 16, with nothing to set); a font note for names in other scripts; and the attribution. The file downloads automatically.
- **No towns:** OpenTTD refuses to start a game from a scenario without a town (`afterload.cpp`, "there is no town in this scenario"), so the result says to found one in the Scenario Editor first, or, with Cities and towns off, to turn it on.
- **Places only:** the result says each town is a road at its centre with no houses, which grows in a game or with **Expand**.

## Out of scope

- Railways, stations, airports, vehicles, companies, signs and story pages.
- NewGRFs. (Climates other than temperate are in `docs/climate/`.)
- Choosing OpenTTD settings other than the start year; the player changes them in the Scenario Editor.
- Roads wider than one tile, trams, one-way roads and road works.
- Canals with locks; OSM canals become river water.

## Open questions

- **Minimal savegame:** the chunk list above comes from reading `saveload/`; the first test files loaded in OpenTTD 15.3 and 16 confirm it or add to it.
- **Road side:** the file leaves `vehicle.road_side` to the player. Setting it from the region (left in the UK, Japan or Hong Kong) would be a small addition.
- **Detour costs:** how far from the real route a detour may wander before it looks wrong, even without a hard limit.
- **Still to confirm in-game:** everything above that comes from reading OpenTTD's source: that the file loads in 15.3 and in 16 without warnings, that towns grow, that road vehicles can use the roads and bridges, and that nothing floods.
