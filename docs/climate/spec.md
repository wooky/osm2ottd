# Climate Spec

## Purpose

This spec turns [intent.md](intent.md) into behaviour: how the scenario output builds a map in each of OpenTTD's four climates, **temperate**, **sub-arctic**, **sub-tropical** and **toyland**. It changes the scenario only. The heightmap and the town JSON don't carry a climate. Terrain, water, roads, bridges and town layouts don't change with the climate; the climate decides the settings in the file, the snow line, the desert and rainforest zones, the ground, the houses, the trees and the towns' growth goals.

Facts about OpenTTD come from its 15.0 source (`~/OpenTTD`, tag 15.0); the scenario is written in 15's savegame version (362), which 16 loads (see [../scenario/spec.md](../scenario/spec.md)).

## Input

The `GenerateRequest` gets two fields, both used only by the scenario:

- **`climate`:** `'temperate'` (the default), `'arctic'`, `'tropic'` or `'toyland'`, OpenTTD's own names (`LandscapeType`).
- **`snowCoverage`:** the share of the land above the snow line, in percent: 0 to 100 in steps of 10, 40 by default (OpenTTD's `snow_coverage` setting, `DEF_SNOW_COVERAGE`). Used only in sub-arctic; sent whatever the climate, so switching back and forth keeps it.

Both come from the selection, like the start year.

## Decisions taken in the intent

- The player picks the climate; the app neither picks nor suggests one.
- The player sets the snow line, as snow coverage.
- Desert and rainforest come from the map (OSM); OpenTTD's generated desert isn't used. In a dry region (a desert in the Köppen–Geiger climate map), open land that OSM doesn't map as anything green is desert too, towns included (decided December 2026, after Las Vegas came out mostly green; see [Dry regions](#dry-regions)).
- Town densities are the same in every climate.
- Snow is written into the file wherever the writer knows how.
- Town names are the same in every climate.

## Output

### The file

- **Settings chunk** (`PATS`): `game_creation.landscape` is the climate (0 temperate, 1 sub-arctic, 2 sub-tropical, 3 toyland), and `game_creation.snow_line_height` the snow line (see [Snow line](#snow-line)) in sub-arctic. The other climates write OpenTTD's default snow line height, which they never use.
- **File name:** the climate is added for anything but temperate, after the orientation: `osm2ottd-512x256-51.800_4.625-arctic.scn`, `…-turn1-tropic.scn`. Two scenarios of the same box in different climates don't overwrite each other.
- **Everything else** is as in the scenario spec.

### What changes, by climate

| | Temperate | Sub-arctic | Sub-tropical | Toyland |
|---|---|---|---|---|
| Snow line | – | from Snow coverage | – | – |
| Tropic zones | – | – | desert and rainforest from OSM, and open land in dry regions | – |
| Ground | grass | snow above the snow line | desert in the desert zone | grass |
| Houses | temperate set | below-snow and above-snow sets | sub-tropical set | toyland set |
| Trees on forest tiles | temperate types | sub-arctic types | rainforest types in the rainforest, sub-tropical types elsewhere | toyland types |
| Town growth goals | none | food, in winter | food and water, in the desert | none |

## Pipeline

The scenario pipeline ([../scenario/spec.md](../scenario/spec.md#pipeline)) gains:

- **Downloads:** the desert and rainforest areas, on cells with the other downloads, in every climate (so that changing the climate downloads nothing; only sub-tropical uses them), counted in the survey and in the size check (see [Desert and rainforest](#desert-and-rainforest)). Where the box touches a dry region, the green areas too, on the same terms (see [Dry regions](#dry-regions)).
- **Build:** after the roads (step 3), which are the last step to change heights, and before the houses:
  1. **snow line** (sub-arctic), from the finished heights;
  2. **tropic zones** (sub-tropical), from the desert and rainforest masks, and in a dry region the open land filled as desert.
- Houses and trees are then chosen for the climate, with the snow line and zones known; the ground (snow and desert) is written last, after the void edges, on the tiles that end up as clear land, trees or roads.

## Snow line

The snow line is OpenTTD's own for a map it generates, on the scenario's finished heights (`CalculateCoverageLine` with no edge term, and `CalculateSnowLine`, `landscape.cpp`):

1. Count the tiles at each height, using each tile's height (`TileHeight`, the height of its north corner), over the whole map, void edges included.
2. The land is every tile above height 0; the goal is `land × coverage / 100` tiles (integer division).
3. From the highest possible height (255) down to 1, add up the tiles at that height or above, and keep the height whose total is closest to the goal. A tie keeps the higher height.
4. The snow line is that height, but at least 2 ("we do not have snow sprites on coastal tiles"), and at most 253, the setting's own limit (`snow_line_height`, `MAX_TILE_HEIGHT − 2`; OpenTTD's generator would store 255 for 0%, which the setting's range doesn't allow).

So 0% gives a snow line of 253 (no snow unless the land reaches height 252), 100% gives 2, and 40% leaves about 40% of the land at or above the line. The scan starts at 255 with no tiles, so where the land is all at one height, coverages up to 50% give no snow: none is as close to the goal as all of it, and the tie keeps the higher height.

- **Saved, not recalculated.** `snow_line_height` is in the settings chunk for every savegame version. When a scenario is loaded, in the Scenario Editor or with Play Scenario, OpenTTD first resets every setting to its default and then reads the file's, and nothing recalculates the snow line afterwards (`ResetSettings`, `saveload.cpp`; `settings_sl.cpp`; `openttd.cpp`). A file without it would get the default, 10. The same holds for `landscape`: a file without it loads as temperate.
- **No variable snow line:** without a NewGRF, `GetSnowLine()` is the setting all year.

The result panel shows the snow line height with the coverage it came from, so the player can relate it to the Highest peak.

## Desert and rainforest

Only in sub-tropical. Each tile's tropic zone is normal, desert or rainforest.

### Sources

| Zone | OSM areas (ways and multipolygons) |
|---|---|
| Desert | `natural=desert`, `natural=sand`, `natural=dune`, `natural=bare_rock`, `natural=scree`, `landcover=sand`, `landcover=bare_ground` |
| Rainforest | `natural=wood` and `landuse=forest`, except those tagged `leaf_type=needleleaved`; `wetland=mangrove`; `wetland=swamp` |

- **Why these.** OSM has no rainforest tag (`wood=rainforest` and similar are unused), and `natural=desert` is rare (fewer than 1,000 areas, mostly salt pans and dry lake beds) because deserts are mapped as what they are made of: sand (600,000 areas), bare rock (1.4 million) and scree (410,000). OpenTTD's desert is bare, dry land, and its rainforest is where its broad-leaved jungle trees grow, so desert is the barren ground the map has, and rainforest its forests that aren't needle-leaved, and its mangroves and swamps.
- `natural=beach` is left out: beaches lie along the shore, which is OpenTTD's shore and sea.
- **Not downloaded** in the other climates.

### Onto the grid

- As forests: a tile whose centre lies inside an area takes its zone (`fillArea` in `src/geo/raster.ts`, the forests' rasteriser). Areas smaller than a tile mostly disappear.
- **Overlaps:** a tile inside both a desert and a rainforest area is rainforest (a forest drawn over sand or rock is the more specific mapping).
- **Void tiles** stay normal (OpenTTD asserts it, `SetTropicZone`).
- **Everything else** in the zone keeps its zone: water, roads, houses. The zone is two bits of the tile's type byte (bits 0–1), next to the tile class and the bridge bits, and every tile type keeps it.
- With no desert or rainforest on the map, every tile is normal: a region with neither, such as most of Europe, is played as sub-tropical land without desert. The result panel says how many tiles are desert and rainforest.

### Dry regions

OSM maps a desert's sand and rock, but not the dry land between them, and not the built-up land of a desert city: around Las Vegas only 29% of the map was desert, and the whole valley, city and empty land alike, came out as grass. So in a region whose real climate is a desert, land that OSM leaves open is desert too.

- **Which regions are dry.** A tile is in a dry region when its place is a desert climate, `BWh` (hot desert) or `BWk` (cold desert), in the Köppen–Geiger map for 1991–2020 by Beck et al. (2023, *Scientific Data* 10, 724, doi:10.1038/s41597-023-02549-6; CC BY 4.0). Steppe (`BSh`, `BSk`) isn't dry here: it is grassland, and its towns (Denver, Madrid's outskirts, the Sahel's south) would otherwise need water to grow.
- **The climate data** is the 1 km map reduced once, by a dev script, to a grid of 0.1° (3,600 × 1,800 cells, about 11 km at the equator), each cell holding the share of its land's 1 km pixels that are `BW*` (0–255; sea pixels have no class). Sea cells up to 3 cells from land take the mean of the known cells around them, ring by ring, so the share holds up to the coast when it is interpolated. The grid is an 8-bit grey PNG built into the app (`src/scenario/data/aridity.png`, 76 KB: mostly 0 or 255, so it compresses well). At each map tile's centre the share is interpolated between the four nearest cells (bilinear), and the tile is in a dry region when it is at least one half (`DRY_SHARE` in `tuning.ts`). The interpolation keeps the region's edge from following the 0.1° cells in steps.
- **Open land.** In a dry region, a land tile becomes desert unless a desert or rainforest area already gives it a zone, or a green area covers its centre. The green areas, which keep a tile normal:

  | | Tags |
  |---|---|
  | Farmland | `landuse` farmland, farmyard, meadow, orchard, vineyard, plantation |
  | Grass and parks | `landuse` grass, village_green, recreation_ground, allotments, cemetery; `leisure` park, garden, golf_course, pitch |
  | Wild green land | `natural` grassland, wetland (other than mangrove and swamp, which are rainforest) |

  Forests are already rainforest, and needle-leaved forests count as green, so they stay normal as they are in any region. `natural=scrub` and `natural=heath` are left out: in a desert they are the desert's own shrubland (around Las Vegas, heath covered as many tiles as the golf courses, in streaks over the bare hills east of the city).
- **Overlaps:** rainforest, then desert from OSM areas, then green areas (normal), then the dry fill. A sand area inside a park is desert; a park inside a dry region is normal.
- **Towns are desert too** where their land isn't green. A desert city is a desert town in OpenTTD: past 60 people it grows only in months it receives food and water (see [Town records](#town-records)). Houses, roads and water keep the zone as in [Onto the grid](#onto-the-grid); only clear land shows it, as desert ground.
- **Lakes and rivers** get the zone like every other tile; it only shows on their banks. **The sea and its shore** stay normal (OpenTTD's own desert keeps away from water too).
- **Outside dry regions nothing changes:** a box that doesn't touch a dry cell gets exactly the zones it gets now, and downloads nothing more.

### Downloads

- One more download on cells, in every climate (only sub-tropical uses it): `wr["natural"~"^(desert|sand|dune|bare_rock|scree)$"]; wr["landcover"~"^(sand|bare_ground)$"]; wr["wetland"~"^(mangrove|swamp)$"]`, with `out body geom`.
- The rainforest's forests are the Forests feature's download, which in sub-tropical runs even with Forests off (then the forests only give the zone, and no trees are planted).
- Counted in the survey (`out count`) and the size check at 3.8 KB per area (`BYTES_PER_ZONE_AREA`, measured on the samples' cells in the caching plan's Phase 8), listed in the large-download question as "Desert and rainforest", and shown in progress as "Downloading desert and rainforest".
- Only the tags above (and `leaf_type`) are read.
- **Green areas,** only where the box touches a dry region (some tile's share above 0), in every climate as for the zones: `wr["landuse"~"^(farmland|farmyard|meadow|orchard|vineyard|plantation|grass|village_green|recreation_ground|allotments|cemetery)$"]; wr["leisure"~"^(park|garden|golf_course|pitch)$"]; wr["natural"~"^(grassland|wetland)$"]`, with `out body geom`, on cells, in the survey and the size check at 1.8 KB per area (`BYTES_PER_GREEN_AREA`, measured on Las Vegas: most are small lawns, pitches and gardens), listed in the large-download question as "Green land" and shown in progress as "Downloading green land". Areas smaller than a tile mostly disappear, as for the other areas. The industries' farmland download overlaps it; each stays its own cell download.
- **The climate data** isn't an Overpass download: every scenario, in any climate, loads the grid from the app's own site once per run (76 KB, a hashed file name, so the browser caches it), since whether the box touches a dry region decides the green download; the sample scripts read it from disk. A failed load fails the run like any download.

## Ground

OpenTTD keeps snow and desert up to date in its tile loop, which also runs in the Scenario Editor (each tile every 256 ticks, `openttd.cpp`). The writer writes the state the tile loop would reach, so the map looks right as soon as it is opened and nothing changes visibly afterwards. Throughout, `z` is a tile's lowest corner height (`GetTileZ`), `Z` its highest (`GetTileMaxZ`), `s` the snow line, and `k = z − s + 1`.

### Sub-arctic

| Tile | Stored in | Written as | OpenTTD's rule |
|---|---|---|---|
| Clear land | m3 bit 4 (snow), m5 bits 0–1 (density); the ground type under the snow (m5 bits 2–4) stays grass | snowy where `k ≥ 0`, density `min(k, 3)`; otherwise grass, density 3 | `TileLoopClearAlps`, `clear_cmd.cpp`; snow fades in one density step per loop, so writing it saves up to four loops of fading in |
| Trees | m2 bits 6–8 (ground), m2 bits 4–5 (density) | ground 2 (snow) where `k ≥ 0`, density `min(k, 3)`; otherwise grass, density 3 | `TileLoopTreesAlps`, `tree_cmd.cpp`; sub-arctic trees on snow of density 2 or more are drawn snowy |
| Roads (straight and junctions) | m7 bit 5 | set where `Z > s` on a tile with a flat foundation, or `z > s` otherwise | `TileLoop_Road`, `road_cmd.cpp` |
| Bridge ends and tunnel entrances | m7 bit 5 | set where `Z > s` for a bridge end, `z > s` for a tunnel entrance | `TileLoop_TunnelBridge`, `tunnelbridge_cmd.cpp` |
| Houses, water, shore, void | nothing | – | houses are snowy by being from the above-snow set; water and stations draw snow from their height |

### Sub-tropical

| Tile | Stored in | Written as | OpenTTD's rule |
|---|---|---|---|
| Every non-void tile | type bits 0–1 (zone) | its zone from [Desert and rainforest](#desert-and-rainforest) | never recalculated after a map is made |
| Clear land in the desert zone | m5 bits 2–4 (ground 5, desert), bits 0–1 (density) | desert, density 1 if any of its four neighbours along the axes is outside the desert zone or sea, 3 otherwise | `TileLoopClearDesert`, `clear_cmd.cpp`, which turns any ground in the desert zone to desert |
| Clear land elsewhere | | grass, density 3, as now | the same function turns desert outside the zone back to grass |
| Trees | | none in the desert zone (rainforest wins overlaps), so grass, density 3, as now | in the desert zone, OpenTTD would keep every tree but a cactus dying and regrowing forever (`TileLoop_Trees`) |
| Roads, bridge ends, tunnel entrances | m7 bit 5 | set in the desert zone | `TileLoop_Road`, `TileLoop_TunnelBridge`; never cleared again |

### Temperate and toyland

No snow, no zones: everything as now.

- **Grass density 3** stays what every clear tile is written with: in the editor, OpenTTD turns grass of a lower density into grass or rough at random (`clear_cmd.cpp`).
- Nothing on load checks or replaces snow, zones, house climates or tree types, so the writer alone is responsible for them being right.

## Houses

The same rules as the scenario's [Houses](../scenario/spec.md#houses), with the climate's own set:

- **Which set:** the houses of OpenTTD's base set (`table/town_land.h`, 110 types) flagged for the climate: temperate (31 types), sub-arctic below the snow line (22), sub-arctic above it (17), sub-tropical (22), toyland (18). OpenTTD flags 23 as sub-tropical, but one of them (88) is the second tile of a 2 × 1 house, with no size of its own, which no town builds on its own.
- **Sub-arctic, above or below:** a house is from the above-snow set when its highest corner is above the snow line, and from the below-snow set otherwise, as OpenTTD decides (`maxz > HighestSnowLine()`, `town_cmd.cpp`). For a 2-tile or 4-tile house, the highest corner of all its tiles.
- **Densities unchanged:** a town tile's density (houses, flats, centre) stands for the same OpenTTD zone in every climate (outskirts, inner suburb, centre), and the tile picks among the set's houses for that zone and the start year, with equal chances, as now. The population per tile follows from the set:

  | Set | Houses (outskirts) | Flats (inner suburb) | Centre |
  |---|---|---|---|
  | Temperate, 1950 | 16 (5 types) | 48 (13) | 62 (9) |
  | Sub-arctic below snow, 1950 | 16 (6) | 36 (6) | 39 (5) |
  | Sub-arctic above snow, 1950 | 16 (6) | 43 (5) | 65 (3) |
  | Sub-tropical, 1950 | 15 (5) | 25 (8) | 24 (8) |
  | Toyland, any year | 17 (10) | 40 (15) | 48 (11) |
  | Temperate, 1990 | 24 (7) | 49 (15) | 95 (16) |
  | Sub-arctic below snow, 1990 | 16 (5) | 88 (13) | 112 (13) |
  | Sub-tropical, 1990 | 15 (6) | 67 (15) | 89 (17) |

  (Average people per tile of the zone's houses, with 2-tile and 4-tile houses spread over their tiles; the number of house types in brackets. Statues, fountains and parks count as 0.) A 1950 sub-tropical centre holds less than half a temperate one: in 1950 the set's large buildings don't exist yet. That is what OpenTTD's own towns of that climate get.
- **Churches and stadiums:** one each per town, as now; sub-arctic's stadium is only in the below-snow set, and sub-tropical and toyland have their own churches (and toyland no stadium).
- **The table:** `houses.ts` holds the 94 types a town can build, with their climate sets, from `table/town_land.h`, instead of the temperate ones only. The other 16 are the further tiles of multi-tile houses.

## Trees

The **Forests** feature, with the climate's tree types (`tree_map.h`):

| Climate | Tile | Tree types |
|---|---|---|
| Temperate | any | 0–11 |
| Sub-arctic | any | 12–19 |
| Sub-tropical | rainforest zone | 20–26 (rainforest) |
| Sub-tropical | normal zone | 28–31 (sub-tropical) |
| Sub-tropical | desert zone | none: a forest tile in the desert zone can't happen (rainforest wins), and cacti (27) aren't planted |
| Toyland | any | 32–40 |

- Count and growth as now: 2 to 4 fully grown trees of one type per tile, from the tile's hash.
- In sub-tropical, a needle-leaved forest is in the normal zone and gets sub-tropical trees; every other forest is rainforest and gets rainforest trees.
- The ground under the trees follows [Ground](#ground).

## Town records

Each town's growth goals (`goal`, indexed by town effect) are set as `DoCreateTown` sets them for a town founded in that climate:

- **Sub-arctic:** food (`TAE_FOOD`, 5) is `TOWN_GROWTH_WINTER` (`0xFFFFFFFE`).
- **Sub-tropical:** food (5) and water (`TAE_WATER`, 4) are `TOWN_GROWTH_DESERT` (`0xFFFFFFFF`).
- **Temperate and toyland:** all 0, as now.

OpenTTD then applies them during growth: a sub-arctic town whose centre is at or above the snow line, with more than 90 people, grows only in months it receives food; a sub-tropical town whose centre is in the desert zone, with more than 60, only in months it receives food and water. The goals are set for every town, as OpenTTD does; where the town is decides whether they apply.

## User interface

- **Scenario settings → Climate:** all four climates can be chosen; Temperate is the default. Kept in the URL as `climate=` (`arctic`, `tropic`, `toyland`; left out for temperate). An unknown value falls back to temperate.
- **Scenario settings → Snow coverage:** a list from 0% to 100% in steps of 10, 40% by default, shown only while Sub-arctic is chosen, with the hint "Share of the land above the snow line, as in OpenTTD's new-game settings." Kept in the URL as `snow=` (left out at 40), and kept while another climate is chosen.
- **Progress:** sub-tropical adds "Downloading desert and rainforest" after the forests.
- **Result panel:** the climate, and for sub-arctic the snow line ("Snow line: height 9, from 40% snow coverage"), for sub-tropical the desert and rainforest tiles, and in a dry region how much of the desert is its open land ("5,000 tiles of desert (3,200 of them open land in a dry region), 0 tiles of rainforest"). The import instructions don't change: the file carries its climate, and OpenTTD loads it in that climate whatever the player's own setting.
- **Attribution:** desert and rainforest areas are OSM data, covered by the ODbL line. When the dry-region map is used (a sub-tropical box touching a dry region), one more line: "Climate zones: Beck et al. 2023, CC BY 4.0". The app's credits list it too.

## Out of scope

- NewGRFs, including house, tree and climate sets, and variable snow lines.
- Cacti, OpenTTD's generated desert and rainforest, and any desert or rainforest not on the map or in a dry region; rainforest from the climate map (tropical rainforest climates, `Af`), which would need the same green-or-not test for jungle.
- Industries (designed in `docs/industries/`, on top of this).
- Climate in the heightmap or the town JSON.

## Open questions

On dry regions, settled on the samples (plan, Phase 12):

- **Steppe stays out.** Hot steppe (`BSh`) takes in Delhi, the Sahel's farmland and Monterrey, which would all become desert towns. The cost is cities that look like deserts but are classed steppe: most of the Tucson basin is `BSh`, so its open land stays normal. Adding steppe is a change to the classes `npm run aridity` counts.
- **0.1° and a half are right.** Against the 1 km map, the dry mask agrees on 97.6% of a 120 km box across Phoenix's desert edge and 97.2% of an 80 km box round Tucson, with the same share dry; the edge is smooth, and the disagreements are the 1 km map's small islands and inlets. A finer grid isn't worth its size.
- **Scrub and heath are desert, grassland stays green.** Heath around Las Vegas is desert shrubland on the bare hills (17,500 tiles at 1024, as many as the golf courses), so it moved out of the green areas with scrub. Grassland and wetland are rare there (the wetland is the Las Vegas Wash, really green), so they stay.

Settled on the samples (plan, Phase 8):

- **The desert and rainforest tags** stay as in [Sources](#sources). Bare rock and scree are a quarter of Las Vegas's mapped desert, and on a sub-tropical Alps they only make the bare peaks desert. Most forests have no `leaf_type`, so only broad-leaved ones as rainforest would leave Hong Kong almost none.
- **Desert-zone towns** are kept as they fall. Built-up land is rarely mapped as sand, so a town centre landed in the desert once in all the sample runs; such a town needs food and water past 60 people, as OpenTTD's own desert towns do.
