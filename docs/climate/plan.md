# Climate Plan

This is the order for building what [spec.md](spec.md) describes: scenarios in OpenTTD's four climates. The climate decides the settings in the file, the snow line, the desert and rainforest zones, the ground, the houses, the trees and the towns' growth goals. Terrain, water, roads and town layouts don't change. Each phase ends with tests; checks in OpenTTD are deferred, as for the scenario (see [Deferred](#deferred)).

## Approach

- **Temperate stays as it is.** Every phase keeps a temperate scenario as it is today: the same tiles, houses, trees and file name. The one change is Phase 1's `snow_line_height` setting, written at OpenTTD's default (10) in every climate. From then on a test checks that a temperate build doesn't change.
- **The choice is turned on last.** Phases 1–6 build the climates behind the request's `climate` field while the menu still offers only Temperate, so no half-built climate reaches a player. Phase 7 turns the other three on.
- **Follow OpenTTD's own rules exactly.** The snow line, snow and desert densities, house sets and growth goals are OpenTTD's own functions, rewritten (`CalculateCoverageLine`, `TileLoopClearAlps`, `TileLoopClearDesert`, `TileLoopTreesAlps`, `TileLoop_Road`, `TileLoop_TunnelBridge`, `DoCreateTown`). Their tests use small hand-made maps whose answers are worked out from the source.
- **Keep stages pure,** as in the scenario: the snow line, the zones and the ground are plain functions over the map's arrays, tested with synthetic maps. Only the source adapter touches the network.
- **Data, not code, for the house table.** The 110 base-set houses come from `table/town_land.h`, checked against it by a dev script, and the climate is a flag on each.

## Stack

No new dependencies for Phases 1–8. Phases 9–12 (dry regions) add one development dependency, `geotiff` (MIT), used only by the dev script that reduces the Köppen–Geiger map. Suggested changes:

```
src/
  state/
    climate.ts          the climates, snow coverage limits, URL values
  scenario/
    climate.ts          per-climate facts: landscape number, tree ranges, house set, goals
    snowLine.ts         CalculateCoverageLine on the map's heights
    zones.ts            desert and rainforest areas to tropic zones (ZoneCollector); the dry fill
    aridity.ts          the dry-region grid: decode, share at a point, dry tiles of a map
    ground.ts           snow and desert on clear, tree, road and bridge/tunnel tiles
    houses.ts           all 110 house types with climate flags
    forests.ts          tree types by climate and zone
    chunks.ts           landscape, snow line, town goals
    sources/overpass.ts the desert and rainforest query
  config/
    ScenarioSettings.svelte  climates enabled, Snow coverage
  generate/
    ScenarioResult.svelte    climate, snow line, zone tiles
  dev/
    houses.sample.ts    reads ~/OpenTTD's town_land.h and compares it with houses.ts
    aridity.sample.ts   reduces the 1 km Köppen–Geiger GeoTIFF to the grid below
  scenario/data/
    aridity.png         share of desert climate per 0.1° cell (CC BY 4.0, Beck et al. 2023)
```

## Phases

### 1. Request, state and the file's settings

- `state/climate.ts`: `CLIMATES` (`temperate`, `arctic`, `tropic`, `toyland`), `DEFAULT_CLIMATE`, `isClimate`; `SNOW_COVERAGES` (0 to 100 by 10), `DEFAULT_SNOW_COVERAGE` 40, `isSnowCoverage`.
- The selection gets `climate` and `snowCoverage`, with setters, in the snapshot and restore; the URL gets `climate=` (left out for temperate) and `snow=` (left out at 40), invalid values ignored; the `GenerateRequest` gets both.
- `scenario/climate.ts`: the landscape number for each climate.
- `chunks.ts`: `game_creation.landscape` from the climate, and `game_creation.snow_line_height` (a `u8`): OpenTTD's default 10 for now (Phase 3 fills in the real one for sub-arctic).
- `scenarioFileName`: `-arctic`, `-tropic`, `-toyland` after the orientation.
- The Climate list in Scenario settings is bound to the selection, with only Temperate enabled, as now.
- Tests: the selection and URL round trips; invalid `climate=` and `snow=`; the request; the settings chunk read back for each climate; file names; a temperate scenario unchanged except for the new `snow_line_height` field.

**Done when** the tests pass.

**Status (December 2026):** done.

- `state/climate.ts`: `CLIMATES`, `CLIMATE_LABELS`, `DEFAULT_CLIMATE`, `isClimate`, and `isAvailableClimate`, which only accepts temperate until Phase 7; `SNOW_COVERAGES`, `DEFAULT_SNOW_COVERAGE`, `isSnowCoverage`.
- The selection's `climate` and `snowCoverage`, with `setClimate` (ignores climates not yet available, from the menu or a URL) and `setSnowCoverage`; both in the snapshot, restore, URL and request.
- **URL:** `climate=` and `snow=` are left out at their defaults. `turn=` is now also left out at 0, as the frontend spec already said, and `turn`, `climate` and `snow` are removed with the app's other parameters when the URL is rewritten (`turn` wasn't before).
- `scenario/climate.ts`: `LANDSCAPE` and `DEFAULT_SNOW_LINE_HEIGHT` (10). `ScenarioOptions.climate`; the settings chunk writes `game_creation.landscape` from it and `game_creation.snow_line_height` as 10.
- `scenarioFileName(grid, climate)`: `-arctic`, `-tropic`, `-toyland` after the orientation.
- The Climate list in Scenario settings is bound to the selection, its options from `state/climate.ts`, only Temperate enabled.
- Tests: URL defaults left out, round trip, invalid values, old parameters removed; the selection's climate guard and coverage steps; the landscape number for every climate in the settings chunk; the file names; an arctic run whose map arrays equal the temperate run's, with only the settings and file name changed.

### 2. House table for every climate

- `houses.ts`: all 110 base-set houses, each with its climate flags (temperate, sub-arctic below and above the snow line, sub-tropical, toyland), keeping each house's id, years, population, size, zones and church and stadium flags. Multi-tile houses keep their following ids.
- `houseCandidates(zone, year, set)` takes the set; `HouseSet` is temperate, arctic-below, arctic-above, tropic or toyland.
- `dev/houses.sample.ts`: parses `table/town_land.h` from the OpenTTD checkout (`~/OpenTTD`, tag 15.0) and fails if `houses.ts` differs from it in any field the scenario uses. Run by hand, like the other sample scripts.
- Towns pass the set: the climate's own, and for sub-arctic below-snow everywhere for now (Phase 3 adds above-snow).
- Tests: the counts per set (31, 22, 17, 23, 18); the spec's table of candidates and average population per zone in 1950 and 1990; churches and stadiums per set (toyland has none); a temperate town's houses unchanged; a toyland town built only from toyland houses.

**Done when** the tests pass and the dev script finds no difference.

**Status (December 2026):** done.

- `houses.ts`: `HOUSE_TYPES` now holds the 94 houses a town can build in some climate, generated from `table/town_land.h` (15.0; the temperate rows are unchanged from the 15.3 table), each with `sets`. Left out: the other tiles of multi-tile houses, which have no size, including house 88 (the second tile of 87), which carries the sub-tropical flag but no size, so sub-tropical has 22 houses, not OpenTTD's 23. `HOUSE_SETS`, `HouseSet`, `climateHouseSet(climate)` (sub-arctic is below-snow until Phase 3); `houseCandidates(zone, year, set)`.
- `towns.ts` `buildHouses(map, area, year, set)`, and the pipeline passes `climateHouseSet(request.climate)`.
- `dev/houses.sample.ts`, `npm run houses`: parses `_original_house_specs` from `~/OpenTTD/src` (or `OPENTTD_SRC`) and compares every field; all 94 match.
- **Found on the way:** the test helper that checks multi-tile houses treated 2 × 1 houses like 2 × 2. Temperate has none, so it never showed; sub-arctic and sub-tropical have them. The placement itself was right (`MakeTownHouse`: the second tile at +x).
- Tests: the counts per set; rows from each climate; churches and stadiums per set (sub-arctic above the snow line and toyland have no stadium); the spec's people-per-tile table and type counts for 1950 and 1990; towns built only from the toyland, sub-tropical and sub-arctic sets, with valid multi-tile houses; a pipeline run in each climate whose every house is from its set, on the same heights as temperate.

### 3. Snow line, sub-arctic houses and town goals

- `snowLine.ts`: `snowLine(map, coverage)`, the spec's [Snow line](spec.md#snow-line): the height histogram of every tile's north corner, the goal, the scan from 255 down with ties to the higher height, clamped to 2–253.
- The pipeline computes it after the roads, for sub-arctic only, and the settings chunk writes it.
- Houses in sub-arctic: the above-snow set where the house's highest corner is above the snow line, the below-snow set otherwise; a multi-tile house uses its tiles' common highest corner.
- `chunks.ts` `townRecord` sets the goals: food `TOWN_GROWTH_WINTER` in sub-arctic, food and water `TOWN_GROWTH_DESERT` in sub-tropical, none otherwise.
- Tests: the snow line on small maps for 0%, 40% and 100% (253, the worked-out height, 2), a tie, a map that is all sea; above- and below-snow houses on a hill; town goals per climate read back from the file.

**Done when** the tests pass.

**Status (December 2026):** done.

- `scenario/snowLine.ts` `snowLine(map, coverage)`: OpenTTD's `CalculateCoverageLine` with no edge term on every tile's height (`TileHeight`, void edges included), clamped to `MIN_SNOW_LINE` 2 and `MAX_SNOW_LINE` 253. As in OpenTTD, a tie keeps the higher height, including the 255 it starts from: a map whose land all sits at one height gets no snow at 50% (the goal is as far from none as from all), only at more.
- The pipeline computes it for sub-arctic after the roads and town centres, the last steps that change heights, and before the houses; `ScenarioOptions.snowLine` writes it, other climates keep 10; `stats.snowLine` reports it (null outside sub-arctic).
- `houses.ts` `houseSetAt(climate, maxZ, snowLine)` replaces Phase 2's `climateHouseSet`; `buildHouses` takes a set or a function of the tile's highest corner, and keeps candidates per set and zone. A multi-tile house only fits where its tiles share that corner, so one set holds for the whole house.
- `chunks.ts` `townGoals(climate)`: `TOWN_GROWTH_WINTER` for food (`TAE_FOOD`, 5) in sub-arctic, `TOWN_GROWTH_DESERT` for food and water (`TAE_WATER`, 4) in sub-tropical, none otherwise; `townRecord` takes the climate.
- Tests: `snowLine.test.ts` (40% and 30% on a stepped map, 0% and 100%, a tie, a map of sea, the void ring counted); above- and below-snow houses on a ramp; the snow line and goals read back from the file; a pipeline run at 0% (no above-snow houses, line 253) and 100% (line 2), and the goals per climate.

### 4. Snow on the ground

- `ground.ts` `writeSnow(map, snowLine)`: the spec's sub-arctic table, after the void edges:
  - clear land: the snow bit (m3 bit 4) and density `min(k, 3)` where `k ≥ 0`;
  - trees: ground 2, density `min(k, 3)`;
  - roads: m7 bit 5 by `Z > s` on flat foundations, `z > s` otherwise;
  - bridge ends by their highest corner, tunnel entrances by their lowest.
- Tile setters gain what they need to set these bits without touching anything else.
- Tests: each tile kind just below, at and above the snow line, including `k = 0` (snowy, density 0); a road on a slope with and without a flat foundation; a bridge end and a tunnel entrance; houses and water untouched; a temperate map untouched.

**Done when** the tests pass.

**Status (December 2026):** done.

- `scenario/ground.ts` `writeSnow(map, snowLine)`: the spec's sub-arctic table, run after the void edges for sub-arctic only. Clear land gets the snow bit (m3 bit 4) and density `min(k, 3)` with the grass underneath kept; trees get ground 2 (snow), or 4 over rough land, with the same density; roads, bridge ends and tunnel entrances get m7 bit 5. Returns the snowy ground and road counts; `stats.snowTiles` reports the ground.
- `roads.ts` `roadOnFlatSurface(slope, bits)`: whether `GetRoadFoundation` levels the road (or the land is flat), so `TileLoop_Road` measures it by its highest corner.
- No tile setter needed changing: the writer sets only its own bits on the finished tiles.
- Tests: `ground.test.ts` (clear land at `k` from −1 to 5, densities and the grass kept; trees on grass and rough ground, the trees kept; roads at and above the line, a straight road up a slope against a levelled single piece on the same slope; a bridge end and a tunnel entrance on the same slope; houses and sea untouched); a pipeline run at 0% (no snow) and 100% (every clear tile above height 0 snowy).

### 5. Desert and rainforest

- `sources/overpass.ts`: the desert-and-rainforest query, counted in the survey (`out count`) and fetched per piece with `out body geom`.
- `size.ts`: its areas in the size check (1.3 KB each).
- `zones.ts` `ZoneCollector`: desert and rainforest masks filled like the forests (a tile whose centre is inside, each area once, multipolygon holes cut out, inner tiles only). The rainforest mask also takes the forest areas not tagged `leaf_type=needleleaved`. In sub-tropical the forests are downloaded even with Forests off.
- `writeZones(map, masks)`: the zone bits (type bits 0–1), rainforest winning overlaps, void tiles normal.
- `ground.ts` `writeDesert(map)`: desert ground on clear tiles in the desert zone (density 1 next to a non-desert or sea tile along the axes, 3 otherwise), and m7 bit 5 on roads, bridge ends and tunnel entrances in the desert zone.
- Pipeline: the download after the forests, with the progress stage "Downloading desert and rainforest"; zones after the roads; the desert ground with the snow, at the end.
- Tests: the query and its counts; each tag in and out (needle-leaved forests, beaches); an overlap; a hole; desert density at the edge and inside, next to the sea; roads in and out of the desert; the size check; a temperate run makes no extra request.

**Done when** the tests pass.

**Status (December 2026):** done.

- `sources/overpass.ts`: `zonesQuery` (`natural` desert, sand, dune, bare_rock, scree; `landcover` sand, bare_ground; `wetland` mangrove, swamp), `fetchZones`, and `zones` in `CountKinds` and `ScenarioCounts`.
- `size.ts`: `BYTES_PER_ZONE_AREA`, taken as a forest area's 1.7 KB (the plan's 1.3 KB was the forests' first measurement, since raised), and `zonesMegabytes` in the estimate and its total; the large-download question lists "Desert and rainforest".
- `zones.ts`: `areaZone(tags)`, `ZoneCollector` (a mask with a desert and a rainforest bit per tile, each area once, through the forests' rasteriser), `writeZones(map, mask)` (rainforest wins, inner tiles only, the type byte's other bits kept) and `tropicZone`.
- `ground.ts` `writeDesert(map)`: desert ground (type 5, density 1 or 3 by `NeighbourIsNormal`: a neighbour along the axes outside the desert zone, or a sea-class water or tree tile; void neighbours skipped) and the snow-or-desert bit on roads, bridge ends and tunnel entrances in the zone.
- Pipeline: sub-tropical counts and downloads the forests even with Forests off (they go to the zones; trees only with Forests on) and the zone areas after them, stage `zones`; zones are written after the houses and before the trees; desert ground after the void edges and snow. `stats.desertTiles` and `rainforestTiles`.
- Tests: `zones.test.ts` (every tag in and out, needle-leaved forests and beaches; an overlap; a multipolygon hole; the void ring; the type byte kept); desert density inside, at the edge, by the sea and by the void edge, roads and a bridge end in and out of the desert, trees untouched; the query, its count and download; the size estimate; a sub-tropical run (both downloads with Forests off, no trees, desert ground and desert roads exactly on the desert zone, void tiles normal) and no zone download in temperate.

### 6. Trees for every climate

- `forests.ts`: tree types from the climate (spec's [Trees](spec.md#trees)): temperate 0–11, sub-arctic 12–19, toyland 32–40; sub-tropical rainforest 20–26 in the rainforest zone, 28–31 in the normal zone, none in the desert zone. The type and count still come from the tile's hash; a temperate forest is unchanged.
- `setTrees` accepts any type valid for the map's climate and zone instead of only temperate ones.
- Sub-tropical with Forests off: zones only, no trees.
- Tests: every climate's range; sub-tropical needle-leaved (normal) and broad-leaved (rainforest) forests; no tree in the desert zone; temperate unchanged.

**Done when** the tests pass.

**Status (December 2026):** done.

- `scenario/climate.ts` `treeRange(climate, zone)`: the first type and count for each climate, and for sub-tropical by zone (rainforest 20–26, normal 28–31, none in the desert).
- `forests.ts` `plantForests(map, mask, climate)`: the type is `first + hash % count` and the tree count comes from the rest of the hash, as before, so a temperate forest is unchanged. Forest tiles in the desert zone stay bare and are counted in the new `desert` stat.
- `tiles.ts`: `TEMPERATE_TREE_TYPES` became `TREE_TYPES` (41); `setTrees` accepts types 0–40, and the climate's range is `plantForests`' job.
- Tests: the types in temperate, sub-arctic and toyland; a sub-tropical map with a broad-leaved forest (rainforest types), a needle-leaved one (sub-tropical types) and a needle-leaved one on sand (no trees); a pipeline run per climate whose trees are all of its range and none in the desert zone; `setTrees` rejecting 41 and non-integers.

### 7. Panel and turning it on

- Scenario settings: all four climates can be chosen; Snow coverage (0–100% by 10) shown only while Sub-arctic is chosen, with its hint.
- Result panel: the climate; for sub-arctic "Snow line: height n, from c% snow coverage"; for sub-tropical the desert and rainforest tile counts.
- Docs: the frontend spec's Scenario settings (climates on, Snow coverage, `climate=` and `snow=` in the URL), the scenario spec (climate in the settings chunk, links to this spec), the intent's "What we have now", CLAUDE.md.
- Tests: the menu (climates enabled, Snow coverage shown and hidden, its value kept across climates); the panel lines for each climate.

**Done when** the tests pass, and a scenario of each climate generates under `npm run dev`.

**Status (December 2026):** done, except generating a scenario of each climate under `npm run dev`, which waits with the other checks in a browser (see [Deferred](#deferred)).

- `state/climate.ts`: every climate is available, so the menu, `setClimate` and the URL accept all four. The "coming soon" path in the menu stays for any climate left out later.
- `ScenarioSettings.svelte`: a **Snow coverage** list (0–100% by 10) under Climate, only while Sub-arctic is chosen, with its hint as the label's tooltip; the selection keeps its value whatever the climate.
- `ScenarioResult.svelte`: "w × h tiles, *climate*, starting in *year*"; for sub-arctic "Snow line: height n, from c% snow coverage (t tiles of snow)"; for sub-tropical "d tiles of desert, r tiles of rainforest".
- Docs: the frontend spec (Climate, Snow coverage, `climate=` and `snow=` in the URL), the scenario spec (the settings chunk, houses, trees, the result, links to this spec), the intent's "What we have now", CLAUDE.md.
- Tests: the menu offers four enabled climates and sets one; Snow coverage shows only for Sub-arctic and keeps its value across climates; the selection takes every climate; the panel's lines for sub-arctic, sub-tropical and toyland.

### 8. Samples and tuning

- `npm run scenarios` gets `CLIMATES=` (default all four) and writes one scenario and preview per climate, region and size; the preview colours snow white and desert yellow.
- A sub-tropical sample region with desert mapped in OSM (for example around Las Vegas) is added next to Utrecht and Innsbruck.
- The report: snow line and share of land above it; desert and rainforest tiles and their sources; house population by climate against temperate; towns whose centre is in the desert zone or above the snow line.
- Settle the spec's open questions on the samples: whether bare rock and scree should be desert (Innsbruck as sub-tropical), whether every non-needle-leaved forest should be rainforest, and what to do with town centres in the desert.
- Docs in step with what was built.

**Done when** the report is in this plan and the open questions are answered.

**Status (December 2026):** done. The run in OpenTTD waits with the other checks (see [Deferred](#deferred)).

- `src/dev/scenarios.sample.ts`: `CLIMATES=` (all four by default). The terrain, water, towns and roads are built once per region and size, then each climate builds its houses, zones, trees, snow and desert on a copy, and writes `<size>.scn` (temperate) or `<size>-<climate>.scn`, with a colour preview: water blue, roads red, houses black, forest green (darker in the rainforest, pale on snow), snow white, desert yellow, other land grey by height. Desert and rainforest come from the forests' and the zones' downloads, each area also counted under its source (sand, rock, broadleaved, mixed or untyped forest, wetland).
- `src/dev/sampleData.ts`: **Las Vegas** (40 km around 36.15° N, 115.15° W), chosen because its sand and rock are mapped around the city (about 3,900 areas in the box; Phoenix had about 2,700).
- The run: 5 regions × 3 sizes × 4 climates in about 5 minutes from the cache (the zone downloads were new and needed no retry). Every map passes the height and river-slope checks and reads back.

The report (start year 1950, snow coverage 40%):

| Region, size | Snow line | Land at or above it | Desert | Rainforest | Town centres at or above the snow line / in the desert |
|---|---|---|---|---|---|
| Utrecht, 256 / 1024 / 2048 | 2 / 2 / 2 | 47% / 46% / 46% | 0.2% (sand drifts) | 17% | 10 / 8 / 14 (of 26) · 0 |
| Cluj, 256 / 1024 / 2048 | 9 / 32 / 65 | 38% / 40% / 40% | 0% | 16% | 0 · 0 |
| Innsbruck, 256 / 1024 / 2048 | 12 / 35 / 63 | 43% / 41% / 40% | 12.3% (all rock) | 37% | 0 · 0 |
| Hong Kong, 256 / 1024 / 2048 | 3 / 8 / 15 | 43% / 41% / 39% | 0.1% | 25% | 1 / 0 / 0 · 0 |
| Las Vegas, 256 / 1024 / 2048 | 9 / 31 / 62 | 35% / 41% / 39% | 28.7% (74% sand, 26% rock) | 0% | 1 / 2 / 1 · 1 / 0 / 0 |

- **Snow:** the line keeps close to 40% of the land at every size; it is coarsest at 256 (Las Vegas 35%), where few heights share the land. Utrecht is flat (heights 0 to 16), so its line is OpenTTD's lowest, 2, with almost half its land, and most towns on the sand ridges, above it. That is what OpenTTD would do with the same heights.
- **House population against temperate**, same house tiles: sub-arctic 70–90%, sub-tropical 46–83%, toyland 83–94%. Sub-tropical is lowest where towns are dense (Hong Kong 46–55%, Innsbruck 54–56%), as the spec's table predicts for 1950: the set's large buildings come later. No climate builds a stadium in 1950 except temperate: the only other one (sub-arctic below the snow and sub-tropical) comes in 1958, and toyland has none.
- **Rainforest sources:** forests without a `leaf_type` are most of it: 89% of the rainforest tiles in Utrecht, 99% in Innsbruck and Hong Kong, 20% in Cluj (where broadleaved forests are 70%). Mangroves and swamps add under 1%.
- **Desert sources:** Las Vegas's desert is 74% sand and 26% bare rock and scree (Red Rock, Frenchman Mountain); Innsbruck's is all rock, the bare peaks above the forests; Utrecht's the sand drifts of the Veluwe and the Utrechtse Heuvelrug. Undeveloped land in the valley that isn't mapped as sand or rock stays normal.

The open questions, answered on the samples:

- **Bare rock and scree stay desert.** They are a quarter of a real desert's mapping (Las Vegas), and dropping them would lose it. On a sub-tropical Alps they make the bare peaks desert, which in OpenTTD only draws them as sand and decides where industries can go (a water supply needs the desert, farms and plantations can't be in it); nothing the player builds on high peaks is lost.
- **Every forest that isn't needle-leaved stays rainforest.** `leaf_type` is missing on most forests, so keeping only broad-leaved ones would leave Hong Kong, which is really sub-tropical, with 0.1% rainforest and so almost nowhere for a lumber mill (which needs the rainforest). The cost is that Innsbruck's untagged forests, mostly conifers, become rainforest; the player chose a sub-tropical Alps.
- **Town centres in the desert are kept.** A town is built-up land, which OSM doesn't map as sand, so centres almost never fall in the desert: once in all the runs (Sunrise Manor in Las Vegas at 256, where a tile is 156 m). Such a town needs food and water past 60 people, as an OpenTTD desert town does.
- **A sub-tropical region:** Las Vegas, as above.

### 9. The dry-region grid

Dry regions (spec, [Dry regions](spec.md#dry-regions)), added in December 2026 after Las Vegas came out mostly green.

- `src/dev/aridity.sample.ts` (`npm run aridity`): reads the 1991–2020 1 km GeoTIFF from Beck et al. (2023) from a path given in `KOPPEN=` (downloaded by hand from the authors' site, not kept in the repo), counts the `BWh` and `BWk` pixels in each 0.1° cell, and writes `src/scenario/data/aridity.png`, 3,600 × 1,800, 8-bit grey (share × 255, rounded). It prints the file's size and a few known places' shares (Las Vegas, Phoenix, Cairo, Denver, Utrecht) as a check, and the class numbers it took from the archive's `legend.txt`.
- `scenario/aridity.ts`: `AridityGrid` (the grey values, decoded with the PNG decoder the Terrarium tiles use), `dryShare(grid, lat, lon)` (bilinear between the four nearest cell centres, wrapping in longitude and clamped at the poles), `dryTiles(grid, mapGrid)` (a mask of the map's tiles whose centre's share is at least `DRY_SHARE`, turned with the orientation like every other mask) and `touchesDry(grid, box)`.
- `tuning.ts`: `DRY_SHARE = 0.5`.
- `scenario/sources/aridity.ts`: loads `aridity.png` from the app's own site (imported with Vite's `?url`, so it gets a hashed name and the right path from the worker) once per worker; the sample scripts read it from disk. A failed load is an error like any failed download.
- The credits (`README` and the app's about text): the data's citation and licence.
- Tests: a synthetic 8 × 4 grid for the interpolation (a cell's centre, halfway between cells, across the antimeridian, at the poles), `dryTiles` on a box straddling a dry edge and turned, `touchesDry` on boxes in, out and at the edge.

**Done when** the tests pass, `npm run aridity` writes the PNG, and its printed shares are 1 for Las Vegas, Phoenix and Cairo and 0 for Denver and Utrecht.

**Status (December 2026):** done.

- The data: `koppen_geiger_tif.zip` from the figshare record (doi:10.6084/m9.figshare.21789074, 131 MB), its `1991_2020/koppen_geiger_0p00833333.tif`: 43,200 × 21,600 pixels of 1/120° from 180° W, 90° N, one byte per pixel, 0 for the sea and 1–30 for the classes in `legend.txt` (4 `BWh`, 5 `BWk`). The archive also has a 0.1° map, but it holds one class per cell, not a share, so the script reduces the 1 km map itself.
- `src/dev/aridity.sample.ts` (`npm run aridity`, `KOPPEN=` the GeoTIFF): reads the file in bands of whole cells through `geotiff` (3.0.5, MIT, a development dependency), counts each 12 × 12-pixel cell's land and desert pixels, and writes the share of its land. Sea cells up to `SEA_REACH` (3) cells from land take the mean of the known cells around them, one ring per pass, so coastal deserts (Dubai, Lima, the Namib) keep their share up to the shore. It checks the file's origin and resolution, writes the PNG, decodes it again and checks the five places. The run takes about 40 s and writes the same bytes each time: 3,600 × 1,800, 76 KB, 262,843 cells at least half dry; Las Vegas, Phoenix and Cairo 1.00, Denver and Utrecht 0.00.
- `heightmap/png.ts`: the PNG reader moved here from `dev/sampleData.ts` (which re-exports it) as `decodePngPixels` (the stored bytes, any channel count) and `decodePng` (RGBA), so the app decodes the grid itself, the same in every browser, rather than through a canvas.
- `scenario/aridity.ts`: `AridityGrid`, `decodeAridity` (checks a grey PNG of 2:1), `dryShare`, `dryTiles(grid, mapGrid)` and `touchesDry(grid, bounds)` (whether any cell the box's places interpolate from holds a share: the cells under the box and one more round it), `ARIDITY_ATTRIBUTION`. `DRY_SHARE = 0.5` in `tuning.ts`.
- `scenario/sources/aridity.ts`: `createAriditySource({deps, url, read})`, fetching with the usual retries, keeping the decoded grid, and loading again after a failure; `read` replaces the fetch for the sample scripts. Nothing in the app uses it yet (Phase 11), so the build doesn't include the PNG yet.
- `README.md`: a Data section crediting OSM, Terrain Tiles and the Köppen–Geiger map with its citation and licence; the result panel's attribution line comes in Phase 11.
- Tests: `aridity.test.ts` (a cell's centre, halfway between two and four cells, across the antimeridian and with unwrapped longitudes, past the first and last rows to the poles; the PNG's shape; `dryTiles` across a dry edge and turned; `touchesDry` in, within half a cell, far off and across the antimeridian), `sources/aridity.test.ts` (one fetch kept, retries then a fresh load, `read`), and a grey round trip in `png.test.ts`.

### 10. Green land and the dry fill

- `sources/overpass.ts`: the green-areas query (spec, [Downloads](spec.md#downloads)) as a `CellDownload`, in the `ScenarioSurvey` only when `touchesDry`, in every climate; `fetchGreen`.
- `size.ts`: `BYTES_PER_GREEN_AREA`, first taken as the zones' 3.8 KB, and "Green land" in the estimate and the large-download question.
- `zones.ts`: `greenArea(tags)` (the spec's table, mangroves and swamps excluded), a third bit in `ZoneCollector`'s mask for green areas, and `fillDry(map, mask, dry)`: every inner land tile in the dry mask with neither zone bit nor the green bit becomes desert, in the spec's order of overlaps. `ZoneStats` gains `dryFillTiles`.
- Tests: each green tag in and out (scrub out, mangrove rainforest); a park in a dry region stays normal and a sand area in it is desert; rainforest wins; void and sea untouched; a box outside dry regions makes no green request and the same zones as before; the survey and the size check.

**Done when** the tests pass.

**Status (December 2026):** done.

- `sources/overpass.ts`: `GREEN` (kind `green.1`, cells from level 1 like the zones, `COARSEST_LEVELS.green` in `cache/tuning.ts`), `green` in `ScenarioWants`, `ScenarioDownload` and the counts, and `fetchGreen` (source name "Green land data"). The source downloads it whenever `wants.green` is set; whether the box touches a dry region is the pipeline's to decide (Phase 11), so until then nothing asks for it.
- `size.ts`: `BYTES_PER_GREEN_AREA = 3800` and `greenMegabytes` in the estimate, its total and the cached bytes. `GeneratePanel`: the "Green land" row in the large-download question and the stage label "Downloading green land" (the `green` stage is in `ScenarioStage`, not yet reported).
- `zones.ts`: `ZoneBit` (desert 1, rainforest 2, green 4, dry fill 8), `greenArea(tags)` (the spec's table, plus needle-leaved forests, which aren't rainforest; never an area that already makes a zone), `ZoneCollector` marking green areas too (so its `size` counts them), `fillDry(map, mask, dry)` (every inner tile in the dry mask with none of the first three bits, except sea and shore, gets the dry-fill bit; returns how many), and `writeZones` making the dry fill desert and counting it in `ZoneStats.dryFillTiles`. Without green areas or a dry mask, the zones come out as before.
- `test/fakeOverpass.ts`: a `green` list, matched before the zones (both queries mention `"wetland"`).
- Tests: every green tag in and out (scrub, sand, mangrove, swamp, a broad-leaved forest and a playground out); the fill keeping a park, a sand area in it, a rainforest and a needle-leaved forest, filling scrub, open land and a river, and leaving the sea, the shore and the void; a half-dry map; no fill outside a dry region; the query, its count and download, and no green request unless wanted; the size check and its cached bytes; the panel's row and stage label.

### 11. Pipeline, panel and credits

- Pipeline: in sub-tropical, the grid is loaded and the dry mask made after the terrain; the green download after the zones (stage `green`, "Downloading green land"), only when the box touches a dry region; the fill with the zones, before the houses, so the towns' growth goals and the desert ground follow from it as they do now. In other climates the green download still runs where the box is dry, so switching to sub-tropical downloads nothing.
- `ScenarioResult` and `ScenarioStats`: the dry fill's share of the desert; the attribution line "Climate zones: Beck et al. 2023, CC BY 4.0" when the grid was used.
- Tests: a sub-tropical run over a fake dry grid (open land desert, a park normal, a town's clear land desert and its centre's goals applying); the same box in temperate downloads the green areas but writes no zones; a box outside dry regions makes the same file as before, byte for byte; the progress stages; the attribution line.

**Done when** the tests pass.

**Status (December 2026):** done.

- `pipeline.ts`: `ScenarioDeps.aridity` (an `AriditySource`, required, so no caller can leave the fill out by mistake). Every scenario loads the grid right after the terrain and asks `touchesDry(grid, request.bounds)`; when it does, the survey wants `green` and the green areas are downloaded after the zones (stage `green`), in every climate, into the zone collector in sub-tropical only. In sub-tropical over a dry box, `fillDry` runs on `dryTiles(grid, mapGrid)` just before `writeZones`, which is before the industries and houses, so the industries' climate rules, the desert ground and the towns' goals all see it; the attribution gets "Climate zones: Beck et al. 2023, CC BY 4.0". `ScenarioStats.dryFillTiles`.
- `worker.ts`: one `createAriditySource({ onRetry })` per worker. `sources/aridity.ts` passes `onRetry` on, so a retried grid load shows like other retries. The sample scripts that run the pipeline (`samples`, `cachecheck`, `memory`) use `diskAridity()` from `sampleData.ts`, which reads the PNG from the repo.
- `ScenarioResult.svelte`: "5,000 tiles of desert (3,200 of them open land in a dry region), 0 tiles of rainforest"; the note only when the fill made desert.
- The build: Vite emits `assets/aridity-<hash>.png` (78 KB) and the worker resolves it next to itself (`new URL(…, self.location.href)`).
- Tests: a sub-tropical run over a fully dry grid (the green download after the zones, a park normal, open land desert, the forest rainforest, houses and most clear land desert, the town's centre in the desert, the attribution line); the same in temperate (green downloaded, no zones, no attribution); a box away from the only dry cell (no green request or stage, and the same bytes as with no dry cell at all); a grid that fails to load fails the run; the panel's line with and without the fill.

### 12. Dry regions on the samples

- `npm run scenarios`: the report gives each sub-tropical map's dry share, desert from OSM areas and from the dry fill, green tiles kept normal, and town centres in the desert; the preview shows the fill in a lighter yellow than mapped desert.
- A second dry region if Las Vegas alone doesn't settle the open questions (for example Phoenix, whose edges are steppe, or Cairo, where desert meets the Nile's farmland).
- Measure `BYTES_PER_GREEN_AREA` on the samples' cells.
- Settle the spec's open questions on the samples: steppe, the grid and the share, scrub and grassland.
- Docs in step with what was built.

**Done when** the report is in this plan, Las Vegas's valley is desert apart from its parks, golf courses and farms, the other regions are unchanged, and the open questions are answered.

**Status (December 2026):** done. The run in OpenTTD waits with the other checks (see [Deferred](#deferred)).

- `src/dev/scenarios.sample.ts`: loads the grid with `diskAridity()`, surveys and downloads the green areas where the box touches a dry region, runs `fillDry` before `writeZones` in sub-tropical, and draws the dry fill's desert in a lighter yellow than mapped desert. The report gets the green download (areas, bytes served and guessed, areas and tiles by tag) and, for sub-tropical, the dry share at the centre, the dry tiles, desert from OSM areas and from the fill, and green tiles kept normal.
- The run: all five regions, three sizes and four climates in 12 minutes, from the cache apart from Las Vegas's green areas (14 cells, 18 MB, live). Only Las Vegas touches a dry region; the other four regions' zones are as in Phase 8, tile for tile.

| Las Vegas, sub-tropical | 256 | 1024 | 2048 |
|---|---|---|---|
| Desert, all | 96.2% | 96.2% | 96.2% |
| from sand and rock (OSM) | 28.4% | 28.7% | 28.8% |
| from the dry fill | 67.8% | 67.5% | 67.4% |
| Green, kept normal | 3.8% | 3.7% | 3.7% |
| Town centres in the desert | 9 of 10 | 9 of 10 | 9 of 10 |

- **Green land:** 10,492 areas around Las Vegas, mostly lawns (5,691 `landuse=grass`), pitches (2,534), gardens and parks; by tiles at 1024, golf courses lead (18,179), then parks. 18.0 MB over 14 cells, 1,716 bytes an area, so `BYTES_PER_GREEN_AREA` is 1,800 (it was the zones' 3,800).
- **Heath:** the first run kept `natural=heath` green, and it covered 17,514 tiles at 1024, the grey streaks over the bare hills east of the city (Frenchman Mountain): the Mojave's shrubland, mapped as heath. It is now desert like scrub; the download no longer asks for it (`green.2`), which dropped 164 areas.
- **The edge** (a one-off check against the 1 km GeoTIFF, not kept as a script): the dry mask at 512 × 512 points agreed with the 1 km map's `BW*` on 97.6% of a 120 km box over Phoenix (58.8% dry in both) and 97.2% of an 80 km box over Tucson (23.7% and 23.3% dry), and all of a 60 km box over Cairo. The mask's edge is smooth where the grid's cells would make steps.
- **The towns:** every town centre in the box but one is now in the desert, so those towns need food and water to grow past 60 people, as in an OpenTTD desert. Their houses don't change (the zone doesn't choose houses), so the populations are as before.

The open questions, answered on the samples (spec, [Open questions](spec.md#open-questions)): steppe stays out (Delhi, the Sahel and Monterrey would become desert; the Tucson basin is the cost); 0.1° and a half are right; scrub and heath are desert, grassland and wetland stay green.

## Deferred

- **Checks in OpenTTD,** as for the scenario: each climate's samples load in OpenTTD 16 in the Scenario Editor and with Play Scenario, show the right climate, snow and desert, keep them unchanged after a few game months (the tile loop agrees with what was written), and their towns grow when given food and water.
- **Checks in a browser:** a scenario of each climate generates under `npm run dev` (Phase 7), with the menu's Snow coverage and the result panel's lines as tested.
- **Industries** (`docs/industries/`), which build on the climate's zones and snow line.

## Open questions that affect this plan

- **The desert and rainforest tags** (spec): settled in Phase 8 on the samples, as they were; changing them is a change to `zones.ts` and the query only.
- **A sub-tropical sample region:** Las Vegas (Phase 8).
- **Dry regions** (spec): settled in Phase 12: steppe stays out, 0.1° and a half are right, scrub and heath are desert.
