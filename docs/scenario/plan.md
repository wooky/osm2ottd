# Scenario Plan

This is the order for building what [spec.md](spec.md) describes: **Generate scenario**, one `.scn` file with the box's terrain, real towns, major roads, water and forests, written in OpenTTD's savegame format in the browser. Each phase ends with something that can be checked: tests for the pure stages, then a file that OpenTTD loads.

## Approach

- **Load in OpenTTD early and often.** Everything the spec says about the savegame comes from reading OpenTTD's source. A wrong bit in a tile or a wrong field type in a table only shows when OpenTTD loads the file. So the writer comes first, with a set of small hand-made test maps, and every later phase ends by loading its output in OpenTTD.
- **Check loading without a person where possible.** The stock OpenTTD build (the Steam install, reachable from WSL; no patched build) can load a file with no window: `openttd -v null:ticks=N -s null -m null -x -c <config> -g <file>` loads the scenario as a game, runs `N` ticks and quits (`video/null_v.cpp`). With a throwaway config and debug output, a dev script can tell whether a file loads and survives some game time. Phase 3 finds out what it reports; looking at the map stays a job for a person.
- **Reuse the other outputs.** The terrain is the heightmap pipeline's; the towns are the town pipeline's up to its chosen towns; the downloads use the same Overpass pieces, counts, retries and busy handling; the run, the worker, the panel and the samples tool already exist. Code moves into a shared place when the scenario needs it, not before.
- **Keep stages pure.** Rasterising lines and areas, levelling heights, choosing houses, routing detours and encoding chunks are plain TypeScript on typed arrays, tested in Vitest with synthetic maps. Only the source adapters touch the network.
- **One map model.** The build works on OpenTTD's own eleven per-tile arrays, which every step reads and writes and the writer saves as they are. Steps only see each other through it.
- **Make determinism structural.** Every random choice is a hash of the tile index and a fixed salt. Every ordering has a full tie-break ending in an OSM id. Compression uses `fflate` (pure JavaScript), not the browser's `CompressionStream`, whose output can differ between browsers.

## Stack

| Concern | Choice |
|---|---|
| Worker | A third Vite module worker, `scenario/worker.ts`, one per run like the others |
| Savegame | Own writer: gamma code, `CH_RIFF` and `CH_TABLE` chunks, big-endian numbers. No library exists for it |
| Compression | `fflate`'s streaming `Zlib`, fed chunk by chunk, already a dependency |
| OSM roads, water, forests | Overpass JSON with `out body geom` (tags, node ids for junctions, and geometry), parsed with `JSON.parse` |
| Routing (detours) | Own A* on the tile grid with a binary heap. No library needed |
| Load checks | A dev script that runs the installed OpenTTD headless on generated files |
| Tests | Vitest with synthetic maps, plus a small savegame reader written for the tests, so the writer's output can be read back and compared |

No new dependencies.

Suggested source layout:

```
src/
  scenario/
    savegame/
      gamma.ts       OpenTTD's gamma code
      table.ts       CH_TABLE headers and records from a field list
      writer.ts      container, chunk order, streaming zlib
      reader.ts      test-only reader: container, chunks, tables, map arrays
    map.ts          OpenTTD's per-tile arrays, corner heights, slopes
    tiles.ts        each tile kind to OpenTTD's type and m1–m8 (the spec's table)
    chunks.ts       MAPS and map arrays, DATE, PATS, CITY, NGRF, GSDT, VIEW
    terrain.ts      heights from the heightmap image, sea and shore, void edges, height limit
    raster.ts       lines to 4-connected tile paths, areas to tiles (even-odd)
    water.ts        lakes, rivers, levelling
    roads.ts        road lines, junctions, dual carriageways, parallel roads, slopes, ownership
    crossings.ts    bridges and tunnels
    detours.ts      A* routing for detours
    houses.ts       the house table, choosing houses, multi-tile houses
    towns.ts        town streets by scale, town centres, town records
    forests.ts      trees
    sources/overpass.ts  ScenarioSource: roads, streets, water, forests, counts
    pipeline.ts     runs the stages, reports progress, honours an AbortSignal
    protocol.ts     worker messages
    worker.ts       Web Worker entry
    tuning.ts       every tuning constant
  generate/
    ScenarioResult.svelte  the scenario's result panel
  dev/
    testmaps.sample.ts  the hand-made test maps (npm run testmaps)
```

## Phases

### 1. Frontend parameters

The settings the spec adds, end to end in the frontend, before any scenario code:

- **Start year:** `startYear` in the selection store, the URL (`year=`, default 1950) and `GenerateRequest`, with OpenTTD's limits (0 to 5,000,000); a number input **Start year** in the config bar.
- **Feature texts:** Water's description says "Lakes and rivers" (the sea is always there, from the terrain); Major roads' says main roads are primary and up.
- **Generate scenario** stays "coming soon" until Phase 11 turns it on.
- Update the frontend spec's configuration and URL sections, and `CLAUDE.md`.

**Done when** check, lint and tests pass, and a URL with `year=1925` restores the year.

**Status (December 2026):** built.

- The start year: `src/state/startYear.ts` (default 1950, limits 0 to 5,000,000); the selection store, the URL (`year=`), the request (`startYear`) and the config bar's **Start year** input, which puts back a value outside the limits or not a whole number. Tests for each.
- Water's description is "Lakes and rivers (the sea is always there)", and the frontend spec's feature table says the same. Major roads' description already named its classes ("Motorways, trunk and primary roads") and is unchanged.

### 2. Savegame writer

In `scenario/savegame/`, `map.ts`, `tiles.ts` and `chunks.ts`:

- `gamma(n)`, `CH_RIFF` chunks, `CH_TABLE` headers (field names, type bytes, nested structs and lists) and records, the container header (`OTTZ`, version 362) and the closing 0, written through `fflate`'s streaming `Zlib` into a list of `Uint8Array` parts.
- The map model, and `tiles.ts`: every tile kind in the spec's table (grass, trees, sea, shore, river, road, house, bridge head, tunnel end, void) to OpenTTD's type and m1–m8, including "bridge above" bits and multi-tile houses.
- `chunks.ts`: `MAPS` and the eleven map arrays, `DATE` (days from a year, both dates), `PATS` (the five settings), `CITY` (the spec's field list and `DoCreateTown`'s values), empty `NGRF` and `GSDT`, `VIEW`.
- `reader.ts`, for tests only: reads the container, decompresses, splits chunks, parses table headers and records, and returns the map arrays.
- Tests: gamma at every length boundary; a table with every field type, read back; each tile kind's bytes against values worked out by hand from 15.3's `*_map.h`; `DATE` for 1950, 2000 and year 0 against OpenTTD's `DateAtStartOfYear`; the chunk order; two writes of the same map are identical.
- **Test maps** (made by a script from the writer):
  1. 64 × 64, flat grass at height 1, void edges, no towns: the smallest file.
  2. The same with one town: a crossroads, a few houses of each size, a church.
  3. Every tile kind: sea and shore around an island, a lake and a stepped river, trees, a road over a bridge across the river, a road through a tunnel, roads on every slope the spec allows.

**Done when** the tests pass and the three test maps are written.

**Status (December 2026):** built, with 36 tests.

- `src/scenario/savegame/`: `bytes.ts` (big-endian writer and gamma code), `table.ts` (`CH_TABLE` headers and records from a field list, nested struct lists included), `writer.ts` (container, RIFF lengths, streaming zlib, returns the file as parts for a `Blob`) and `reader.ts` (for tests and scripts). The tests check gamma at every length boundary, a table chunk byte for byte, every field type read back, and that two writes are identical.
- **One map model, simpler than planned:** `map.ts` holds OpenTTD's own eleven per-tile arrays (12 bytes a tile), with slopes and the height rule worked out from them, rather than a separate model converted at the end. The later steps write tiles through `tiles.ts`. If they need more per-tile state, it goes in arrays of their own.
- `tiles.ts`: grass, trees, sea, shore, river, road, house tiles and whole multi-tile houses, bridge heads, tunnel ends, "bridge above" bits and void edges, each checked byte for byte against 15.3's `Make*` functions.
- `chunks.ts`: `MAPS` and the map arrays, `DATE` (`dateAtStartOfYear`, checked against the Gregorian calendar), `VIEW`, `PATS`, `CITY` (`DoCreateTown`'s values, the first growth rate and counter), and empty `GSDT` and `NGRF`.
- **Brought forward from Phase 4:** `terrain.ts` `seaAndShore`, OpenTTD's `ConvertGroundTilesIntoWaterTiles`, which the third test map needed.
- **Test maps:** `src/dev/testmaps.sample.ts`, run with `npm run testmaps`, writes `1-flat.scn`, `2-town.scn` and `3-features.scn` to `.samples/scenarios/` (gitignored), checking the slopes it relies on as it goes. The roads on slopes in map 3 are the common cases (along an incline, across one on a foundation); every slope against OpenTTD's table is Phase 6's. `npm run samples` now runs only the sample regions.

### 3. Verify in OpenTTD

This phase writes no product code. Write the answers into the spec as they are found.

- **Headless load check:** whether the Steam build, run from WSL as in the Approach, loads a file and quits by itself, what it prints or logs when loading fails, and how to keep it from touching the player's own config and saves. If it works, `dev/scenarios/check.sh` (or a Node script) runs it on a file and reports pass or fail.
- **The test maps in OpenTTD 15.3:** each loads without errors in the Scenario Editor and with Play Scenario (test map 1, with no towns, should be refused by Play Scenario and open in the editor). Then, by hand:
  - the orientation: the box's north edge is the top-right edge on screen;
  - every tile kind looks right: shore drawn correctly, the river flows, the bridge and tunnel can be driven, the houses are whole;
  - the town: its name, population as expected, the Expand button grows it along its roads, and in a game it grows by itself;
  - nothing floods in the first game year;
  - the settings: temperate, the start year shown in the editor and used by Play Scenario, `map_height_limit` allowing terraforming; no NewGRFs and no GameScript even when the player has some configured;
  - the camera starts at the map's centre.
- **OpenTTD 16:** the same files load in 16.0-beta5 or later, if the player has it installed.
- **Overpass:** the water query's size on the Utrecht box (the server was busy when the spec was written), the roads query with `out body geom` (node ids make it larger than the spec's `out tags geom` figures), and how much of a large box's road download the main roads are.

**Done when** each item above is confirmed or the spec is changed to match what was found.

**Status (December 2026):** done except the checks in OpenTTD, which are deferred (see Deferred).

- **Headless load check, with the Steam build:** not possible. OpenTTD for Windows is a GUI program: `-h` and `-q` (savegame info) show their text in a message box on the desktop, and debug output (`-d`) goes to a console window it opens itself (`os/windows/win32.cpp`), so nothing reaches WSL.
- **Headless load check, instead:** OpenTTD's official Linux builds of 15.3 and 16.0-beta5 (`cdn.openttd.org`, checked against the release manifest's checksums) run in WSL with console output and exit codes, using the OpenGFX graphics from the Steam install and a throwaway home directory, so the player's own settings and saves are never touched. These are stock releases, not a patched build. **Deferred:** not run yet; running them needs the user's approval.
- **In-game checks:** deferred, by hand in the Steam build, with the three test maps from `npm run testmaps`.
- **Overpass, done** (Utrecht 40 km box, December 2026):
  - Main roads with `out body geom`: 6.4 MB for 6,930 ways, about 930 bytes a way, 12% more than without node ids.
  - Water with full geometry is over 59 MB (the server cut the answer off at 59 MB): 23,737 `natural=water` areas, of which only 39 are lakes or reservoirs and 87 river areas; the rest are ponds, ditches and canals. Bounding boxes alone (`out ids bb`) are 3.8 MB. Only areas at least a tile across can show, so the spec now downloads water in two steps: boxes first, then the geometry of the 18% (156 m tiles) to 75% (20 m tiles) that are large enough.
  - The rest of the spec's measurements stand.

### 4. Terrain

In `scenario/terrain.ts`:

- Heights from the heightmap step's image and recommended `H`: `importHeights` and `fixSlopes` from `heightmap/heights.ts`, counter clockwise, straight into the map model's corner heights.
- Corner-height helpers on the map model: a tile's slope and lowest corner, and `lowerTo(tile corners, height)` that lowers corners and then restores the "at most 1 between neighbours" rule by lowering, as `FixSlopes` does, but only around what changed.
- Sea and shore as `ConvertGroundTilesIntoWaterTiles` does; the void ring; `map_height_limit`.
- Tests: the import against the heightmap step's own simulation; lowering a pit keeps every step at most 1; each slope kind at height 0 becomes sea, shore or stays land as the spec says; no flat land is left at height 0 next to sea or the edge.
- A dev script writes a terrain-only scenario for each sample region (the samples tool already downloads their elevation).

**Done when** the tests pass and the terrain-only sample scenarios load in OpenTTD (headless) and look like their heightmaps.

**Status (December 2026):** done; loading the samples in OpenTTD is deferred (see Deferred).

- `terrain.ts` `terrainMap(grey, width, height, peak)`: `importHeights` (counter clockwise, written straight into the map's heights) and `fixSlopes`. With free-form edges OpenTTD keeps every pixel's height, edge rows included, so nothing is zeroed at the edge; the rocks `FixSlopes` scatters at random on lowered tiles stay grass.
- `map.ts`: `corners(x, y)` (the four corner indices, which `slope` now uses) and `lowerCorners(corners, height)`, which lowers the corners and then any neighbour more than 1 above, outward from what changed only, and returns every corner it lowered. It gives the highest valid heights at or below the old ones, checked against plain relaxation on random hills.
- `seaAndShore` treats the edge ring as void before it is made void (the build makes it void last) and leaves the ring itself alone.
- `map_height_limit` and the void ring were already in Phase 2 (`heightLimit`, `setVoidEdges`).
- Tests: `map.test.ts` (slopes, corners, a pit, lowering on random hills) and `terrain.test.ts` (the import against the heightmap step's simulation in three shapes, the orientation, the edge heights, every tile at height 0 on random hilly maps against the spec's rules).
- **Sample scenarios:** `npm run scenarios` (`src/dev/scenarios.sample.ts`, optionally `SAMPLES=` and `SIZES=`) runs the heightmap pipeline for each sample region as the scenario does (counter clockwise) and writes `.samples/scenarios/<region>/<size>-terrain.scn` and `.samples/scenarios/report.md`. The regions, the caching fetch and the PNG decoder moved from `samples.sample.ts` to `src/dev/sampleData.ts`. All 12 build (4 regions at 256, 1024 and 2048 tiles) in at most 6 s each from the cache, 15 KB to 950 KB. Without Accurate coastlines the Utrecht polders are sea (28 to 31% of the map), as in the heightmap.

### 5. Water

In `scenario/raster.ts` and `water.ts`, and `ScenarioSource.water`:

- `raster.ts`: a line to a 4-connected tile path in the line's direction (a diagonal step becomes two tiles, always turning the same way for determinism); areas to tiles by tile centre, with the even-odd rule over all member ways (moved from `towns/landuse.ts`, which then uses it).
- Lakes: connected groups, the shore level, setting the lake tiles, lowering the land around.
- Rivers: lines from ways joined at their ends, the length filter, levels along the flow, inclined tiles only on straight stretches, wide river areas taking the nearest line's level.
- Source: the water query per piece, parsed into areas and lines.
- Tests: a lake in a bowl, a lake whose elevation data dips, a river down a valley (every tile flat or inclined along the flow, never rising), a river with a bend at a step, a short river dropped, a river ending in a lake and in the sea.

**Done when** the tests pass and the samples' water (the Dutch rivers and lakes, the Inn valley in the Alps box) loads in OpenTTD and looks right.

**Status (December 2026):** done; loading the samples in OpenTTD is deferred (see Deferred).

- `geo/raster.ts` (in `geo/`, since the town JSON's land use shares it): `geometryLines`, `areaLines` and `fillArea` moved from `towns/landuse.ts`, and `lineCells`, a grid walk that turns a polyline into 4-connected cells in its direction, along the column first at a corner.
- `scenario/water.ts` `buildWater(map, input)` in tile space: wide river areas without a line become lakes; short lines are dropped; lakes are levelled (`lowerCorners` on the shore, inside corners set); lines longest first, cut where they meet water, levelled by `riverLevels` (one pass down, one back up); wide rivers take the nearest line corner's height (`ScenarioMap.settle`, new, makes heights valid after corners were set directly); a last pass lowers any water tile that isn't flat or inclined to its lowest corner; then river-class tiles (sea for a lake at 0) and `seaAndShore` again. `tileHash` (`hash.ts`) gives the river tiles' random bits; `tuning.ts` holds `NOT_LAKE_WATER` and `MIN_RIVER_TILES`.
- `scenario/waterInput.ts` `WaterCollector`: areas and lines from Overpass to the tile masks and paths, mirrored into OpenTTD's orientation; `joinWays` joins ways at nodes where exactly one ends and one starts. Underground ways (`tunnel=*`, `covered=yes`) are left out: the first Alps run dug a 20-level trench along a 15 km hydropower tunnel tagged `waterway=canal`.
- `scenario/sources/overpass.ts` `createScenarioSource().fetchWater`: per 0.5° piece, the lines and the areas' bounding boxes in one request, then the areas at least a tile across by id, 500 a request, each area and way once.
- Tests: `geo/raster.test.ts`, `water.test.ts` (a lake in a bowl, a lake with a dip, a lake at 0, the river levels, a river down a valley with a dam, a bend at a step, short rivers, a river ending in a lake and at the sea, a tributary, wide rivers with and without a line), `waterInput.test.ts`, `sources/overpass.test.ts`.
- **Samples** (`npm run scenarios`, Utrecht and Innsbruck at 256 and 1024; Cluj, Hong Kong and 2048 not run yet because Overpass was at capacity): every map passes the height and water-slope checks. Utrecht 1024: 6,037 lakes (10,701 tiles), 872 rivers (13,273 tiles), corners lowered 0.7%, at most by 4; Innsbruck 1024: 120 lakes, 34 rivers (6,596 tiles), 0.3%, at most by 3. Building the water takes under 0.5 s.
- **Download time:** the water download is the slow part. Utrecht at 1024 tiles asks for 13,237 areas' geometry in 27 requests, and with Overpass busy one request of 500 areas took 35 s, so about 7 minutes in all. Phase 10's size check has to count this time, and the batch size is worth tuning (fewer, larger requests) when the server is quieter.

### 6. Roads

In `scenario/roads.ts`, and `ScenarioSource.roads`:

- Road lines from ways, with junctions only at shared node ids or where a way ends on another's tile; road pieces per tile.
- Dual carriageways: pairing by `ref` or `name` within 2 tiles for 80% of the length, dropping one half, moving its junctions, dropping slip roads that lead nowhere.
- Parallel roads: moving or dropping the less important one.
- Slopes: OpenTTD's road and slope table (`_invalid_tileh_slopes_road`) as data, levelling a tile whose pieces don't fit.
- Ownership: town or nobody, nearest town by Manhattan distance with the lower index winning ties.
- Source: main roads (and secondary with the option) per piece, with node ids and the tags the spec lists.
- Tests: two crossing ways with and without a shared node, a motorway as two carriageways with slip roads, two streets one tile apart, every slope against the table, road ownership at a town's edge.

**Done when** the tests pass and the samples' main roads load in OpenTTD and connect the towns.

**Status (December 2026):** done; loading the samples in OpenTTD is deferred (see Deferred).

- `scenario/roadInput.ts`: `wayLines` draws each way segment by segment with `lineCells`, so each OSM node's tile is known, cutting it at the void ring; `roadRank` (links just below their class); `RoadCollector` keeps each way once. `scenario/cells.ts` holds the cell-to-tile mapping that water and roads share.
- `scenario/roads.ts`:
  - `roadFitsSlope`: both halves of `_invalid_tileh_slopes_road` as data and `CheckRoadSlope`'s logic, steep slopes as their highest corner.
  - `planRoads`: dual carriageways (carriageways by union-find over one-way lines joined end to start; opposite direction within 2 tiles for 80% of a line; the lower carriageway id stays; ends that met the dropped half get a path of up to 4 tiles to the half that stays), dead slip roads, parallel stretches (moved one tile out, or dropped with both ends joined to the other road), in passes until nothing changes.
  - `placeRoads`: pieces ORed per tile; tiles on water left out and counted; a dead end that doesn't fit made straight; other unfit tiles levelled where `ScenarioMap.lowerCornersDryRun` (new) shows only grass, trees and roads would change, else left out and counted; owners and verges from the towns (Phase 8 passes them; nobody and the nearest town until then).
  - `roadCrossings`: tiles two lines pass without a shared node and without either ending there, for Phase 7.
- `sources/overpass.ts` `fetchRoads`: per piece, `out body geom`, with secondary roads when asked for.
- Tests: `roads.test.ts` (the slope table's cases, junctions with and without a shared node, a way ending on another, a motorway's halves with a slip road moved and a dead one dropped, different refs kept apart, parallel streets moved and dropped, levelling, straightening, levelling refused next to water, stopping at water, ownership at a town's edge and ties), `roadInput.test.ts`, the road query in `sources/overpass.test.ts`.
- **Samples** (Utrecht and Innsbruck at 256 and 1024, with a preview image `<size>-preview.png` per map; retries when Overpass is busy): Utrecht 1024 has 16,944 road tiles from 6,951 ways, 949 dual-carriageway halves dropped, 56 parallel stretches moved and 53 dropped, 2,531 tiles levelled, 55 left unfit, 3,532 crossings without a junction and 4,681 tiles on water (most in the polders, which are sea without Accurate coastlines). Innsbruck 1024: 6,536 road tiles, 289 halves dropped, 901 levelled, 1 unfit, 99 on water. The previews show single motorways with compact interchanges. Placing roads takes under 1 s.
- **For Phase 7:** at coarse scales many of the "crossings" are roads that merge and share tiles before their shared node rather than real overpasses; Phase 7 should only bridge crossings at about right angles.

### 7. Bridges, tunnels and detours

In `scenario/crossings.ts` and `detours.ts`:

- Bridges over water, over roads that aren't joined, and where OSM has `bridge=*`: OpenTTD's rules (straight, heads, clearance, length), the bridge type by start year and length, levelling a head, clearing nothing that can't stand under a bridge.
- Tunnels where OSM has `tunnel=*`: OpenTTD's rules; otherwise road over the hill.
- Detours: A* from the last good tile to the first good one, over tiles a road can use, with bridges and tunnels as moves; costs from `tuning.ts`; no length limit; roads that can't connect are counted.
- Tests: a river crossing with heads at the same height and at different heights, a crossing too long for any bridge, a lake that forces a detour round it, an island with no way across, a real tunnel that fits and one that doesn't, the bridge type in 1920, 1950 and 2020.

**Done when** the tests pass, and on the samples every main road crossing water is a bridge or a detour, with the counts in the samples report.

**Status (December 2026):** done; loading the samples in OpenTTD is deferred (see Deferred).

- `scenario/bridges.ts`: OpenTTD's limits (64 middle tiles for bridges and tunnels, clearance of 12), the original bridge table as data and `bridgeType` (the fastest type available in the start year for the length), the head slopes a bridge accepts, what may stand under a bridge, and `fitTunnel` (walks from an inclined entrance to the first tile back at its height).
- `scenario/detours.ts`: `findDetour`, A* over (tile, direction, went straight) with steps, turns, slopes and leaving the real route priced from `tuning.ts`, and bridges as moves (only where the next tile can't take a road or is a road, heads at the same height, flat or inclined towards the bridge or levellable over grass alone). No length limit; a state cap guards against runaway searches.
- `scenario/crossings.ts` `buildRoadNetwork`, after `planRoads`:
  - tunnels where a `tunnel=*` way's portal is on its first or last 3 tiles and the other end is on the way, with the road going straight in and out;
  - crossings without a junction (`roadCrossings`'s tiles where the two lines run along different axes): the line that goes over is the `bridge=*` one, then the higher `layer`, then the more important;
  - ways that meet end to end with nothing else at the tile joined into one line (`chainLines`), so OSM bridge ways over rivers sit inside a line;
  - each line's problem stretches (tiles a road can't use, and crossings it goes over), close ones merged, rerouted from 2 tiles before to 2 tiles after. A stretch at a line's end cuts the line there; a crossing that can't be bridged is joined; anything else with no path splits the line and counts as unconnected. Every tile of a crossed road is penalised so the detour bridges it instead of joining it beside the crossing;
  - `fitRoads` (split out of `placeRoads`, with bridge heads and tunnel ends protected from levelling), and up to 3 rounds: unfit tiles are blocked and the lines rerouted again;
  - writing roads, bridge heads with their type, the "bridge above" bits and tunnel ends.
- Tests: `crossings.test.ts` (bridge types in 1920, 1950 and 2020, a river bridge with heads at the same height and with banks that differ, a band too wide for any bridge, a lake that forces a detour, an island, a tunnel that fits, one whose portal is a tile in from the way's end, one that doesn't fit, a street bridging a main road, a shared node making a junction, a crossing joined where no bridge fits, an OSM bridge way joined with its roads, lines kept apart where a third meets them).
- **Samples:** Utrecht 1024: 17,063 road tiles, 67 bridges (7 over roads), 314 detours, 19 crossings joined of 3,532, 5 unconnected, 1,282 line ends cut (most in polders, which are sea without Accurate coastlines), 2,487 levelled, 2 unfit, 3.4 s. Innsbruck 1024: 20 bridges, 37 detours, 0 unconnected, 22 ends cut, 762 levelled, 0 unfit. Innsbruck 256: 306 ends cut out of 1,940 lines. Neither region gets a tunnel: its tunnel ways are short or diagonal, and their ends lie on flat tiles.
- **For tuning (Phase 12):**
  - Few crossings get bridged (7 of 3,532 in Utrecht 1024) because most "crossings" are lines that share tiles at a shallow angle; only those running along different axes are bridged.
  - At 256, valley roads share tiles with the rivers beside them and are cut back, and junctions that land on water split the network. Moving roads or rivers aside by a tile would keep them.
  - Tunnels need a portal on an inclined tile; at coarse scales levelling a portal into the slope could create more.
- **Found in OpenTTD (December 2026):** Utrecht 2048 crashed OpenTTD 16 at the end of loading. A detour landed a bridge on an island tile and, to turn there, went round and back onto that tile, which then became the head of a second bridge; OpenTTD's `GetBridgeEnd` walks from each head to the next head facing back with no bound, so it ran off the map. `findDetour` now rejects a path that comes back to a tile and searches on, and `unpairedBridgeHeads` in `bridges.ts` (the same walk) is checked by the crossings tests and on every map `npm run scenarios` builds.

### 8. Towns

In `scenario/houses.ts` and `towns.ts`, and `ScenarioSource.streets`:

- The temperate house table from `table/town_land.h` (ids, sizes, years, populations, zones, church and stadium flags), as data, with a test that checks a few rows against the source.
- Choosing houses per tile by density and start year, one church and one stadium per town, 2 × 2 and 1 × 2 houses where they fit, steep tiles left empty.
- Town streets: the classes the tile size allows, downloaded only around the chosen towns, built as roads owned by the town.
- Town centres with a road on or next to them, town records with the spec's values, the city flag, the names from the town pipeline.
- Tests: house candidates in 1920, 1950 and 1990 for each density; one church per town; a 2 × 2 house next to a road and on uneven ground; the street classes at 156, 39 and 20 m tiles; a town with no roads gets one at its centre.

**Done when** the tests pass, and the sample scenarios' towns load in OpenTTD with their names, look like their real towns at each map size, and grow in a game.

**Status (December 2026):** done; loading the samples in OpenTTD is deferred (see Deferred).

- `towns/choose.ts` `chooseTowns` also returns each cell's town (`owners`: the place its population counts for, a dropped place's cells going to the town that took its population); `towns/pipeline.ts` `findTowns` is the pipeline up to the chosen towns, returning them with the cells' densities and owners, and `generateTowns` writes the JSON from it.
- `scenario/houses.ts`: the 31 temperate houses of `_original_house_specs`, generated from OpenTTD 15.3's `table/town_land.h` (id, name, years, population, size, zones, church, stadium), `DENSITY_ZONE` (houses 1, flats 3, centre 4) and `houseCandidates(zone, year)`.
- `scenario/towns.ts`:
  - `townArea`: per tile, the town, its density and its street area (town tiles plus `STREET_MARGIN` 2, nearest town first), and each town's centre tile;
  - `tileMetres` and `streetClasses` (main roads always, secondary from 150 m, tertiary from 100 m, unclassified, residential and living streets from 35 m), and `streetBoxes`, each town's area as a query box;
  - `placeTownCentres`: `GrowTown`'s 13 tiles (`GROW_TOWN_TILES`), moving the centre to the nearest road in the town's area, or putting a one-tile road down;
  - `buildHouses`: tile by tile, candidates by the tile's hash with equal chances, failed ones (church or stadium already there, a large house that doesn't fit) dropped and the next tried; large houses where all tiles are free tiles of the same town and density with the same highest corner, trying each placement that covers the tile as `CheckTownBuild2x2House` does;
  - `townInputs`: the `CITY` records (Phase 2's `townRecord`) from the towns, centres and houses.
- `scenario/roadInput.ts`: `wayLines` takes a `keep` test, and `RoadCollector.addWays` a per-way one, so town streets stop at their town's area while ways also downloaded as main roads stay whole. `sources/overpass.ts` `fetchStreets`/`streetsQuery`: the towns' boxes, `STREET_BOX_BATCH` (25) a request.
- Tests: `houses.test.ts` (rows against the source, candidates in 1920, 1950 and 1990 for each density, the spec's 1950 lists), `towns.test.ts` (street classes at 156, 39 and 20 m, a 40 km box at 256 tiles measuring 156 m, the town area and its margin, street boxes, `GrowTown`'s tiles, a centre kept, moved and given a road, on water too, every free town tile built with one church and one stadium per town, large houses on terraced ground, steep and bridged tiles left empty, a 1920 town), the owners in `choose.test.ts`, `findTowns` in `pipeline.test.ts`, street clipping in `roadInput.test.ts`, the street query in `sources/overpass.test.ts`.
- **Samples** (with towns sized from buildings, start year 1950): Utrecht 1024 (39 m tiles, secondary and tertiary streets: 8,145 more ways): 26 towns, 107,530 town tiles, 84,613 houses, population 2.28 million (Amersfoort 271,768 against the JSON's 224,004; Utrecht 256,383 against 234,012), 26 churches and 26 stadiums, 9 centres moved; 29,813 road tiles and 101 bridges. Innsbruck 1024: 4 towns, 7,229 houses, Innsbruck 228,526 (JSON 255,702). At 256 (156 m tiles, main roads only) most centres move to a main road (24 of 26 in Utrecht). The previews show the towns where they are on the map, with their streets. Building the houses takes under 0.2 s.
- **For later phases:**
  - The street download at 156 m tiles brings nothing the main roads didn't; Phase 10 can skip it when Major roads is on.
  - Town streets add to the lines cut at water (Utrecht 1024: 2,057, up from 1,282).

### 9. Forests

In `scenario/forests.ts`, and `ScenarioSource.forests`:

- Forest areas to tree tiles on free land, the tree count and type by hash.
- Tests: a forest across a road and a river, trees under a bridge (none), a forest smaller than a tile.

**Done when** the tests pass and the samples' forests load in OpenTTD.

**Status (December 2026):** done; loading the samples in OpenTTD is deferred (see Deferred).

- `scenario/forests.ts`: `isForest` (`landuse=forest`, `natural=wood`); `ForestCollector` fills each area into a per-tile mask as its piece arrives (a tile whose centre is inside, so forests smaller than a tile mostly disappear; each area once; multipolygon clearings cut out by the even-odd fill; inner tiles only); `plantForests` puts 2 to 4 (`FOREST_TREES_MIN`, `FOREST_TREES_MAX`) grown trees of one of the 12 temperate types, both from the tile's hash, on every forest tile still plain grass and not under a bridge. Forests come last, after houses.
- `sources/overpass.ts` `fetchForests`/`forestsQuery`: per piece, `out body geom`.
- **Fixed on the way (Phase 5):** the water areas' geometry was asked for with `out tags geom`, which leaves out a relation's members, so every multipolygon lake and wide river was lost. Both it and the forest query now use `out body geom`. Utrecht 1024 now has 7,089 lakes (15,185 tiles, up from 10,701) and 17,025 river tiles (up from 13,273); Innsbruck 1024 131 lakes (641 tiles, up from 489).
- Tests: `forests.test.ts` (the tags; a forest's tiles, tree counts, growth and all 12 types; a road and a river across a forest; no trees under a bridge; a forest smaller than a tile; a multipolygon with a clearing filled once, a non-forest area ignored, the void ring kept), the forest query in `sources/overpass.test.ts`.
- **Samples:** Innsbruck 1024: 4,362 forest areas, 418,893 tree tiles (40% of the map; 7% before the fix), wooded valley sides below open high ground in the preview. Utrecht 1024: 38,451 areas, 151,951 tree tiles (14.5%), 26,604 forest tiles taken by water, roads or houses. Planting takes under 1 s; downloading Utrecht's forests took about 100 s, and its water areas with full multipolygon geometry about 25 minutes when Overpass was busy.

### 10. Pipeline and worker

In `scenario/pipeline.ts`, `protocol.ts` and `worker.ts`:

- `generateScenario(request, deps)`: the spec's pipeline: the heightmap pipeline's terrain, one survey of places and counts for every download, the size question, the downloads piece by piece, the towns, the build in the spec's order, and the write. Progress for each stage, cancel through an `AbortSignal`.
- The size check: bytes per element for each feature from Phase 3's measurements, one question for everything, with the town JSON's lighter choices when buildings are most of it.
- Memory: the map model and OpenTTD's arrays at 4096 × 4096, measured; if it doesn't fit, the arrays are written row band by row band.
- `workerRun.ts` starts the scenario worker for scenario runs.
- Tests: the pipeline with fake sources, each feature on and off, cancel during each stage, a box with no towns (the "add a town before playing" note), deterministic output.
- The samples tool writes a `.scn` for each region and size, with the scenario's counts in its report.

**Done when** the tests pass, `npm run samples` writes scenarios that load in OpenTTD (headless) at 256, 1024 and 2048 tiles, and a 4096 × 4096 scenario builds in Node within the memory a browser tab has.

**Status (December 2026):** done except the full sample run, which is deferred (see Deferred); loading in OpenTTD is deferred too.

- `heightmap/pipeline.ts` `heightmapTerrain`: the heightmap pipeline up to its grey levels and Highest peak; `generateHeightmap` encodes the PNG from it. `towns/pipeline.ts` `findTowns` takes `askAlways`, so the scenario makes one size check with the town estimate in it.
- `scenario/sources/overpass.ts` `count`/`scenarioCountQuery`: the roads, water areas, river lines and forests the request needs, counted per piece, `COUNT_BATCH` (40) pieces a request.
- `scenario/size.ts`: bytes per element (roads 930; water boxes 160, large water areas 3.3 KB for `largeWaterShare` of them, 18% on 156 m tiles to 75% on 20 m; river lines 1.2 KB; forests 1.7 KB), measured on the samples' cached downloads and scaled for Overpass's pretty-printing; `scenarioEstimate`, `needsQuestion` (over 100 MB), `offersLighterTowns` (buildings over half).
- `scenario/pipeline.ts` `generateScenario`: terrain (as for OpenTTD 16), the town survey and the size check (or the size check alone without towns or places), roads, water and forests into their collectors, the towns' land and streets (classes Major roads didn't download whole), the build (water, roads, centres and houses, trees, void edges), the write. Progress per stage, `AbortSignal` checks between stages. The result: the file's parts, towns with their built populations, counts, attribution. `requestSeed` seeds the file from the request.
- `scenario/protocol.ts`, `worker.ts`: the worker, with the coastline question (`confirm`) and the size question (`ask`, answered with `size`); `generate/workerRun.ts` starts it for a `scenario` run, and `generation.svelte.ts` knows the run kind, its question and result (the file as a `Blob` of its parts). `GeneratePanel.svelte` has the new stages' labels; the rest of the panel is Phase 11's.
- **Memory** (`src/dev/memory.sample.ts`): the whole pipeline at 4096 × 4096 with made-up data peaks at 689 MB of process memory (457 MB typed arrays) and takes 45 s, writing a 9 MB file. No row bands are needed and no size needs a warning.
- Tests: `pipeline.test.ts` (every feature on with the file read back, every feature off, each feature alone, streets when Major roads is off, a box without places, the size question with lighter towns and with cancelling, cancelling during each stage, the same bytes for the same request), `size.test.ts`, the counts in `sources/overpass.test.ts`, a scenario run in `generation.test.ts`.
- `npm run samples` writes a scenario with every feature on for each region and size, with its counts in the report. Utrecht's 256 and 1024 scenarios were written (97 KB, 1 MB); the run then failed with Overpass busy at 2048.

### 11. Panel and turning it on

- **Generate scenario** is supported: it starts a scenario run, with no feature required.
- `GeneratePanel.svelte`: the scenario's stage labels and the large-download question.
- `ScenarioResult.svelte`: towns (the ten largest with their scenario populations), houses, road tiles, bridges, tunnels, detours and roads that couldn't connect, the file name with **Download again**, the import instructions, the "no towns" note, and the attribution.
- Update the frontend spec (the Generate menu), `CLAUDE.md`, and the spec where the build differed.

**Done when** check, lint and tests pass, and a scenario generated in the browser (`npm run dev`) for each sample region opens in OpenTTD's Scenario Editor.

**Status (December 2026):** done except the check in a browser and in OpenTTD, which is deferred (see Deferred).

- `config/GenerateButton.svelte`: **Generate scenario** is supported and starts a scenario run; it needs no feature.
- `generate/GeneratePanel.svelte`: `stageLabel` takes the run kind ("Counting downloads…" for a scenario); the scenario's size question (`largeScenarioLabel`, `scenarioDownloads`: each feature's size, largest first) with **Continue**, or the three town choices with their totals when `offersLighterTowns`; the busy note for scenario runs.
- `generate/ScenarioResult.svelte`: the counts for the features that are on, the ten largest towns with their houses' population, the file with **Download again**, how to open it, the no-towns warning, the places-only and font notes, the attribution.
- Tests: `GenerateButton.test.ts` (the scenario enabled with every feature off; "coming soon" for an unbuilt output), `GeneratePanel.test.ts` (the scenario stages, the downloads list, progress, both forms of the question, the result, no towns, places only, a failure).
- The production build bundles the scenario worker (98 KB).

### 12. Tune and check end to end

- Tune the constants in `tuning.ts` on the sample regions at 256, 1024 and 2048 tiles: the street class limits, the river length filter, the dual-carriageway rule, the parallel-road rule, detour costs, tree counts.
- Check by hand in OpenTTD 16, on each sample:
  - towns look like the real ones, are where they should be, and grow in a game;
  - road vehicles can drive between neighbouring towns;
  - rivers and lakes are where they are, and nothing floods;
  - the scenario keeps running for a few game years without errors.
- Time and memory in Chrome and Firefox for 1024, 2048 and 4096 tiles.

**Done when** the samples pass these checks, and the spec's open questions that this phase can answer are answered.

**Status (December 2026):** the tuning is done; the checks in OpenTTD and the timings in Chrome and Firefox are deferred (see Deferred).

- The full sample run: `npm run scenarios` for all four regions at 256, 1024 and 2048 tiles. The Overpass requests now go to four public servers in turn and are cached in the browser (see the heightmap spec's "Overpass servers"); the sample scripts' own cache keeps only answers that passed their checks, after a server's HTML error page (sent with status 200) had been cached and served for every server. With everything cached, the twelve scenarios build in under 2 minutes (2048 tiles: 11–31 s each).
- The report has each town's road and house share, and how many lakes lost tiles. `.samples/tools/crop.mjs` (not in the repository) crops and colours a preview for a closer look.
- **Street classes:** `secondary` from 160 m (was 150 m), so 156 m tiles get secondary roads: towns 15–21% road, from 5–12%. Residential streets at 39 m (40 m limit) were tried and rejected (60% road in Utrecht); the 35 m limit stays. See the spec's "Town streets".
- **Lakes:** a lake's level is the one that keeps the most of its tiles water, with tiles more than `LAKE_MAX_CUT` (4) below their corners, and tiles at a shore below the level, given up to land. Before, Hong Kong's reservoirs were cut up to 24 levels into the hills at 2048 tiles; now no lake cuts more than 4 levels anywhere in the samples. The deepest remaining cuts, 8–9 levels in Cluj and Hong Kong, are river channels.
- **Dual carriageways:** one-way lines with the same `ref` pair whichever way they run, so a motorway with local lanes beside its main ones keeps one line, not two of one direction. Road tiles change by less than 1%. Long slip roads beside a motorway (the A27 and A28 at Utrecht) stay separate roads, as they are.
- Left as they were, with nothing in the samples against them: the river length filter (8 tiles), the parallel-road rule, detour costs (detours change the road tiles by under 1%; at most 11 roads per map couldn't be connected), tree counts (2–4 a tile), the dual-carriageway distance and share.
- Built populations against the town JSON's: within about −30% to +45% where buildings are typed, lower in Hong Kong (high-rise beyond what OpenTTD's temperate houses hold, a quarter to a third of the JSON's population at 1024 and 2048) and where streets take many tiles (2048).

## Deferred

- **Checks in OpenTTD.** Only OpenTTD 16 is supported now (released December 2026); checks planned for 15.3 are no longer needed. Loading generated files in OpenTTD is deferred: Phase 3's headless load check and in-game checks of the test maps, and the "loads in OpenTTD" half of each later phase's **Done when**. Until then a phase is done when its tests pass, and its OpenTTD check is listed here to run later. Waiting so far: Phase 3 (the three test maps, in 15.3 and 16); Phase 4 (the terrain sample scenarios from `npm run scenarios` load and look like their heightmaps); Phase 5 (the samples' lakes and rivers look right: the Dutch rivers and lakes, the Inn valley, nothing floods); Phase 6 (the samples' main roads load, look right on slopes, and road vehicles can drive them); Phase 7 (the samples' bridges and tunnels build without errors, road vehicles cross them, and detours look reasonable); Phase 8 (the samples' towns load with their names, look like their real towns at each map size, and grow in a game); Phase 9 (the samples' forests load and look like their real forests).
- **The scenario in a browser and in OpenTTD** (Phase 11): generate a scenario for each sample region under `npm run dev` and open it in the Scenario Editor.
- **The full sample run** (Phase 10): done in Phase 12 with `npm run scenarios`; `npm run samples` (heightmaps, town files and scenarios with every feature on) still to rerun in full.
- **Phase 12's checks:** in OpenTTD 16, on each sample: towns look like the real ones and grow, road vehicles drive between neighbouring towns, rivers and lakes are right and nothing floods, the scenario runs for a few game years without errors. Time and memory in Chrome and Firefox at 1024, 2048 and 4096 tiles.
- **Industries,** once the frontend spec's open question about them is settled.
- **Road side from the region** (left in the UK, Japan, Hong Kong), from the spec's open questions.
- **Climates other than temperate.**

## Open questions that affect this plan

- **Headless load check:** the Steam build can't run headless from WSL (Phase 3). The official Linux builds can, once the user approves running them; otherwise every load check is done by hand in the game. Deferred for now.
- **Wide rivers that fall** (spec): answered in Phase 12: the Inn's valley is cut at most 3 levels at any size, so the simple case stays.
