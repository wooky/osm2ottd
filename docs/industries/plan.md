# Industries Plan

This is the order for building what [spec.md](spec.md) describes: a region's real industrial sites as OpenTTD's base industries of the chosen climate, in the scenario. Each phase ends with tests; checks in OpenTTD are deferred, as for the scenario and the climates (see [Deferred](#deferred)).

## Approach

- **Nothing changes until the feature is on.** Every phase keeps a scenario without Industries exactly as it is today: the same tiles, records and file. A test checks it from Phase 2 on.
- **The checkbox is turned on last.** Phases 1–6 build industries behind the request's `features.industries` while Scenario settings lists Industries as "coming soon" (`supported: false`, as the frontend already shows unsupported features). Phase 7 turns it on.
- **Follow OpenTTD's own rules exactly.** The layouts, cargo slots, production, placement checks, levelling and the state of the tiles are OpenTTD's own (`table/build_industry.h`, `table/cargo_const.h`, `DoCreateNewIndustry`, `CheckIfCanLevelIndustryPlatform`, `CheckNewIndustry_*`, `MakeIndustry`, `MakeField`). Their tests use small hand-made maps whose answers are worked out from the source.
- **Data, not code, for the industry table.** The 37 base industry types, their layouts and tile graphics come from `table/build_industry.h`, checked against it by a dev script, as the house table is.
- **Keep stages pure,** as in the scenario: kinds, sites, placement, farms and town industries are plain functions over the map's arrays and the downloaded elements, tested with synthetic maps. Only the source adapter touches the network.
- **Tuning constants in one place:** the site join distance, the search radius, the farm spacing and the like go in `src/scenario/tuning.ts`.

## Stack

No new dependencies. Suggested changes:

```
src/
  state/
    features.ts           the Industries feature (supported: false until Phase 7)
  scenario/
    industryTypes.ts      the 37 base types: climates, layouts, cargo, rates, rules, tile slopes
    cargo.ts              each climate's cargo slots (table/cargo_const.h)
    industryInput.ts      OSM elements to kinds and sites (IndustryCollector)
    industries.ts         placing sites, levelling, towns, dropped sites with reasons
    farms.ts              farms and plantations over farmland, fields and fences
    townIndustries.ts     banks, water towers, toy shops
    chunks.ts             INDY, IBLD, ITBL
    tiles.ts              MP_INDUSTRY tiles, field tiles
    sources/overpass.ts   the industries query
    size.ts               the industries download in the size check
  config/
    ScenarioSettings.svelte  the Industries checkbox and its hint
  generate/
    ScenarioResult.svelte    industries by type, sites left out
  dev/
    industries.sample.ts  reads ~/OpenTTD's build_industry.h and compares it with industryTypes.ts
```

## Phases

### 1. Industry table

- `industryTypes.ts`: for each of the 37 base types (ids 0–36), its climates, layouts (tile offsets and graphics, with the oil rig's water-check entries), produced cargo labels and rates, accepted cargo labels, its placement check (`CHECK_*`), its town behaviour (`OnlyInTown`, `Town1200More`, `OnlyNearTown`, `BuiltOnWater`, `PlantFields`); for each industry tile graphic, its refused slopes.
- `cargo.ts`: each climate's cargo slots (`table/cargo_const.h`), and a lookup from a label to the climate's slot.
- `src/dev/industries.sample.ts`, run as `npm run industries`: parses `~/OpenTTD/src/table/build_industry.h` and `cargo_const.h` and compares every field with the tables, as `npm run houses` does.
- Tests: the climates of a few types (coal mine temperate and sub-arctic, water tower sub-tropical); every layout's tiles distinct and non-negative; every produced and accepted label a cargo of each of the type's climates; bank tiles the only ones that accept slopes.

**Done when** the tests and `npm run industries` pass.

**Status (December 2026):** done.

- `scenario/industryTypes.ts`: `INDUSTRY_TYPES`, the 37 types in OpenTTD's order (`id` is the `IndustryType`), each with `climates`, `check` (`CHECK_*` in lower case), `behaviours` (the `IndustryBehaviour` names), `produced` (cargo and rate), `accepted` and `layouts` as `[x, y, gfx]` tiles; `WATER_CHECK_GFX` (255, the oil rig's water checks, the only entries with negative offsets); `refusedSlopes(gfx)` for the 175 tile graphics, steep for all but the bank tiles 58, 59, 89 and 90; `climateIndustries`, `industryType(name)`. A mixed cargo type (`MCT_…`) is kept as its labels in order of preference.
- `scenario/cargo.ts`: `CLIMATE_CARGO` (each climate's 12 slots, `null` for a void slot), `cargoSlot(climate, cargo)` resolving mixed types as `GetActiveCargoLabel` does, `INVALID_CARGO`.
- `src/dev/industries.sample.ts`, `npm run industries`: parses `build_industry.h` (the specs, the layouts and the tile specs' refused slopes), `cargo_const.h` (`_default_climate_cargo`, with numbered slots looked up in `_default_cargo`) and `cargo_type.h` (the labels), and compares them with the tables: they match. The table was written from the same source with a one-off script in `.samples/tools/`.
- Tests: the ids and a few names; each climate's count (temperate 12, sub-arctic 11, sub-tropical 13, toyland 11) and a few climates; checks and town behaviours; every layout's tiles distinct and non-negative, with water checks only in the oil rig; a cargo slot for every produced and accepted cargo in each of the type's climates; only the bank tiles accepting slopes; cargo slots and mixed types.

### 2. Industries in the file

- `tiles.ts`: `setIndustryTile(map, i, id, gfx, water)`: class 8, tropic zone kept, m1 counter 3 and stage 2 (not completed), water class, m2 the id, m3 random bits from the tile's hash, m5 and m6 bit 2 the graphics, the rest 0. `setField(map, i, farm, fieldType, fences)` for Phase 5.
- `industries.ts`: `buildIndustry(map, type, layout, origin, town, seed)`: writes the tiles and returns the record's values; `levelPlatform(map, type, layout, origin)`: OpenTTD's levelling with its one-tile margin, refusing (and changing nothing) where a corner that would change touches anything but clear land or trees, or would change by more than 1 at the margin's edge, or the margin leaves the map.
- `chunks.ts`: `INDY` (every field at version 362, with the `accepted` and `produced` struct lists and 61 history records for each produced cargo), `IBLD` (`wanted_inds` = count × 65536) and `ITBL` (every type reset), only when there are industries. `ScenarioOptions.industries`.
- `npm run testmaps` gets a fourth map: one of each temperate industry on a flat map with a town, levelled where needed.
- Tests: the tile bits; a record read back with the reader (types, cargo slots per climate, production from the hash within 0.5–1.5 × the rate, last month's history, `valid_history` 2); levelling on a slope, refused next to a road and at the map edge; the oil rig on sea with land class 0; a scenario without industries unchanged, byte for byte.

**Done when** the tests pass.

**Status (December 2026):** done.

- `map.ts`: `TileClass.industry` (8). `hash.ts`: salts for industries, their tiles' random bits, production and fields.
- `tiles.ts`: `setIndustryTile(map, i, { industry, gfx, randomBits, water })` (not completed, counter 3, stage 2, water class 3 or 0 for the sea, graphics in m5 and m6 bit 2, the tropic zone kept); `setField(map, i, { industry, type, fences })` with the fences in m3, m4 and m6.
- `industries.ts`: `Industry` (type, layout, first tile, width and height, town, seed); `layoutTiles`, `layoutExtent`; `levelPlatform(map, layout, origin)`, OpenTTD's levelling: the layout and a one-tile margin to the first tile's north corner height, refused (changing nothing) within 2 tiles of the north edges or 1 of the south ones, where a changing corner touches anything but clear land or trees (`CheckCanTerraformSurroundingTiles`, its north-west look included), or where a corner just outside the area is more than 1 from the level; `buildIndustry(map, id, { type, layout, origin, town })`, which writes the tiles (skipping water checks) and returns the industry, its location always including the first tile.
- `chunks.ts`: `ScenarioOptions.industries`; `INDY` after `CITY` with every field at version 362 (references as index + 1), `industryRecord` (random fields from the seed, production rates by `initialProductionRate`, 61 history records with last month's production 8 × the rate, accepted entries with an empty history, trailing invalid cargo slots dropped), `IBLD` and 240 `ITBL` rows; none of the three without industries.
- `npm run testmaps`: `4-industries.scn`, 128 × 128: a town with a bank, the other ten land industries of temperate on a grid (three of them levelled on a hill) and an oil rig on the sea.
- Tests: tile and field bits; levelling up and down, refused at a road and near the edges, allowed beside a road that doesn't change, refused by land more than 1 outside; the power station's second layout (no tile at its first position) and the oil rig's six tiles on the sea; records read back (fields, cargo slots in temperate, sub-arctic and sub-tropical, rates within 0.5–1.5 ×, history), every base type in each of its climates with no invalid cargo, `IBLD` and `ITBL`, and an identical file with `industries` empty or left out.

### 3. Sites from OSM

- `state/features.ts`: the Industries feature, `supported: false`; `features.industries` in the request and the URL (`features=…,industries`).
- `sources/overpass.ts`: `industriesQuery(piece, climate)`: the tags of the spec's table, areas with `out body geom`, points with their position; farmland, orchards and plantations only in the climates that use them. `fetchIndustries`, in `count` and `ScenarioCounts`.
- `size.ts`: bytes per industries element (a first guess, measured in Phase 8), `industriesMegabytes`; GeneratePanel's "Industries" row and the stage label "Downloading industries: …".
- `industryInput.ts`: `siteKind(tags)` by the spec's table (first row wins); `IndustryCollector`: areas to sites (centroid, area, tiles via `fillArea`), each once; points inside an area of their kind join it; other points of a kind within `SITE_JOIN_METRES` (1,000) of each other make one site; farmland, orchard and rubber masks for Phase 5.
- Tests: kinds for each row and the first-row rule; `landuse=industrial` and gravel quarries not sites; a well field of points joined into one site, two fields 2 km apart two sites; a point inside a works area joining it; the query per climate; the size check and its row.

**Done when** the tests pass.

**Status (December 2026):** done.

- `state/features.ts`: Industries (off, `supported: false`), so it shows as "coming soon" in **Scenario settings** and stays out of the request and the URL until Phase 7 turns it on.
- `industryInput.ts`: `SITE_KINDS`, `siteKind(tags)` (the spec's table in order, `resource`, `product` and `plant:source` split on `;`); `SITE_INDUSTRIES`, the industry each kind becomes per climate (by type name, checked against the types' climates), and `climateSiteKinds(climate)` (none in toyland); `IndustryCollector(grid)`: each element once (kinds without an industry in the climate kept, for Phase 4's `placeSites` to count); an area becomes a site with its inner tiles (`fillArea`) and its centre at the middle of its tiles (or of its outline's box when smaller than a tile); farmland, orchard and rubber areas go to `masks` instead; `sites()` joins points into an area of their kind on the same tile, then groups the other points of a kind by single linkage within `SITE_JOIN_METRES` (`tuning.ts`, measured between the points' own positions, not their tiles'), each group a site at its middle; areas come first in OSM id order, then the groups; sites outside the inner tiles are left out.
- `sources/overpass.ts`: `industryStatements(climate)` and `industriesQuery(piece, climate)` (null in toyland): `nwr` statements for the climate's kinds only (mines by `resource`, power plants by `plant:source`, every `man_made=works` where the climate has a factory and otherwise only the wanted products, `wr` for farmland and orchards or plantations), forests left out (they come with the forests download), with `out body geom`; `fetchIndustries(pieces, climate, onElements)`; `CountKinds.industries` and `ScenarioCounts.industries`.
- `size.ts`: `BYTES_PER_INDUSTRY_ELEMENT` (1,500, a guess) and `industriesMegabytes` in the total. `GeneratePanel`: the "Industries" download row and "Downloading industries: …" (`ScenarioStage` `industries`). The pipeline counts and fetches them from Phase 4.
- Tests (`industryInput.test.ts`, `overpass.test.ts`, `size.test.ts`, `GeneratePanel.test.ts`): every row and the first-row rule; industrial land, gravel and plain quarries, solar plants not sites; every kind's industries in their climates; an area site once with its tiles and centre; a well field one site and another 2 km away a second; a point joining a factory area but a well beside it not; the three masks; a site smaller than a tile; points beyond the inner tiles; the query per climate, the fetch and count (nothing in toyland); the size and the panel's row and label.

### 4. Placing site industries

- `industries.ts`: `industryFor(kind, climate)` by the spec's table; `placeSites(map, sites, climate, snowLine, towns)`: largest first (area, then OSM id); positions spiralling from the site's centre up to the site's size or `SITE_SEARCH_TILES` (8), each layout of the type; the fit rules (free land, no bridge above, not a town centre, road, water, house or industry; the oil rig on flat sea at height 0); the climate check on the first tile (forest, farm, plantation, water supply, lumber mill); levelling; the nearest town by Manhattan distance to its centre. Dropped sites counted by reason: no industry in the climate, not allowed here, no room; with no towns, none placed.
- `pipeline.ts`: the download with Industries on; the snow line moved before the industries; site industries after the roads and town centres and before the houses; houses and forests skip industry tiles; the records into `scenarioChunks`; `stats.industries` (by type) and `stats.sitesDropped` (by reason).
- Tests: a coal mine in temperate and the same site dropped in sub-tropical; a sub-arctic forest below the snow line dropped; a water supply only in the desert zone; a lumber mill only in the rainforest; a site next to a river placed on the other side of its centre; two overlapping sites, the larger placed first; the industry's town the nearest; no towns, no industries; a pipeline run with industries whose map passes `heightsValid` and whose houses and trees avoid industry tiles.

**Done when** the tests pass.

**Status (December 2026):** done.

- `industries.ts`: `placeSites(map, sites, industries, { climate, snowLine, towns })` appends to `industries` (the next id is its length) and returns the sites dropped by reason (`climate`, `notAllowed`, `noRoom`, `noTown`). Farmland, orchards and plantations are skipped (Phase 5); the rest go largest first (tiles, then OSM id), each type from `SITE_INDUSTRIES` (in `industryInput.ts`, standing in for the plan's `industryFor`). The layout's middle goes at positions spiralling out from the site's centre (nearest first, a fixed order), up to the farthest of the site's tiles or `SITE_SEARCH_TILES` (8, `tuning.ts`), each layout in turn. A position fits when every entry and a one-tile margin lie 2 tiles inside the map edges; its tiles are clear land or trees with no bridge above and not a town centre (an oil rig: plain sea, flat at height 0, water checks too); `climateAllows` passes on the first tile before levelling (`CheckNewIndustry_*`: sub-arctic forest `z ≥ snow line + 2`, farm `z + 2 < snow line`, plantation not in the desert, water supply in it, lumber mill in the rainforest); and `levelPlatform` succeeds (not for the oil rig). The town is `nearestTown` (Manhattan distance to the town's centre from the first tile, the first on a tie). A site dropped where some position had free tiles but none passed the climate rule counts as `notAllowed`, otherwise `noRoom`; with no towns every site counts as `noTown`.
- `pipeline.ts`: with Industries on, the survey counts the industries, the forests are downloaded for forest industries even with Forests off (fed to the `IndustryCollector` only in climates with forest industries), and "Downloading industries" follows the desert and rainforest download. The build (now 6 steps): the snow line and the sub-tropical zones are computed and written right after the roads and town centres, then `placeSites`, then houses and forests (which take only clear land and trees, so go round industry tiles); the industries go into `scenarioChunks`. `stats.industries` (built, by type name) and `stats.sitesDropped`. Without Industries the file is unchanged (the zones moved earlier touch only the zone bits).
- `industryInput.ts`: points are grouped by their real positions, so a well field on coarse tiles still joins up.
- Tests (`industries.test.ts`, `pipeline.test.ts`): a coal mine in temperate on its centre and dropped in sub-tropical; a sub-arctic forest kept 2 above the snow line, dropped as not allowed below; a water supply only in the desert and a lumber mill only in the rainforest; a coal mine moved off a river through its centre; of two overlapping sites the larger placed first, on the centre; the nearest town, and nothing without towns; a town centre left free and a site with no room dropped; an oil rig on open sea and not on land; farmland left to the farms. In the pipeline: a coal mine, a factory, an oil field of two wells and a forest from the forests download built on tilted land, a paper mill dropped for the climate, every industry tile still the industry's after the houses and trees, heights valid, four `INDY` records; the forests downloaded for forest industries with Forests off, planting no trees; none built without towns.

### 5. Farms, plantations and fields

- `farms.ts`: `placeFarms(map, masks, climate, snowLine, seed)`: grid points `FARM_SPACING` (32) apart, offset by the request's hash; at each point on farmland, the climate's farm (or fruit or rubber plantation) placed as a site, searching up to a quarter of the spacing, its tiles on farmland tiles; `plantFields(map, farms, mask, climate, snowLine)`: farmland tiles still clear, within 16 tiles of a farm, become fields of the nearest farm, field type from the hash, fence 3 on edges facing non-field tiles; none above the snow line − 2 in sub-arctic or in the desert in sub-tropical; no fields for plantations.
- `pipeline.ts`: farms after the site industries; fields after the forests.
- Tests: a field of farmland 100 tiles across getting farms about 32 apart; a patch smaller than a farm getting none; fields only on farmland and within 16 tiles, each owned by the nearest farm, fenced only at their outer edges; sub-arctic farms and fields only below the snow line; sub-tropical farms outside the desert, orchards as fruit plantations without fields.

**Done when** the tests pass.

**Status (December 2026):** done.

- `industries.ts`: the search of Phase 4's `placeSites` is now `placeIndustry(map, type, centre, reach, industries, options)`, with an optional `tileOk` rule for every layout tile, returning `placed`, `notAllowed` or `noRoom`.
- `farms.ts`: `placeFarms(map, masks, industries, { climate, snowLine, towns, seed })`: for each spread kind with an industry in the climate (farmland: farm, sub-tropical farm; orchard: fruit plantation; rubber: rubber plantation), grid points `FARM_SPACING` (32) apart, offset by `farmGridOffset(seed)` (the request's hash, `Salt.farms`); a point with that land use within a quarter of the spacing gets the industry as close as it fits within that reach, every tile on the land use (`placeIndustry` with `tileOk`); none without towns. `plantFields(map, industries, mask, climate, snowLine)`: farmland tiles still clear with no bridge above, within `FIELD_REACH` (16) of a `PlantFields` industry's middle on either axis, become fields of the nearest (straight distance, lower id on a tie); not where `z + 2 ≥ snow line` in sub-arctic or in the desert in sub-tropical. Fields are blocks of `FIELD_TILES` (6; `FIELD_TILES_ARCTIC` 10) with one crop from the block's hash (`Salt.fields`), fenced (`FIELD_FENCE` 3) facing non-fields and, between fields of different blocks or farms, on the north-east and north-west sides only. Returns the field tiles.
- `pipeline.ts`: farms right after the site industries (before the houses); fields after the forests, on the farmland mask; `stats.fieldTiles`.
- Tests (`farms.test.ts`, `pipeline.test.ts`): a 100-tile field getting 9–16 farms, each on farmland with its nearest neighbour 16–48 tiles away; the grid offset by the seed; no farm on a 2 × 2 patch or without towns; sub-arctic farms and fields only more than 2 below the snow line; sub-tropical farms outside the desert, orchards as fruit plantations, fields only of farms; fields only on farmland within reach, each the nearest farm's, fenced at outer edges and never twice between fields, farmland out of reach left grass; plantations without fields; a pipeline run with farmland getting farms and fields.

### 6. Town industries

- `townIndustries.ts`: `placeTownIndustries(map, area, towns, houses, climate)`: for each town, its climate's town industry if the town qualifies (temperate bank: 1,200 people or more; sub-arctic and sub-tropical bank: every town; water tower: house tiles in the desert; toy shop: every toyland town), on the nearest fitting tiles to the centre: banks on two house tiles of the town (their tiles' allowed slopes), the water tower on one house tile in the desert, the toy shop within 9 tiles of the centre on house tiles or free land (levelled); the replaced houses removed from the town's counts.
- `pipeline.ts`: after the houses.
- Tests: a temperate town of 1,000 people without a bank and one of 1,500 with one; banks on house tiles only, on a slope the bank tile accepts; a sub-tropical town with a water tower only if it has houses in the desert; a toy shop within 9 tiles; the town's house count and population after the replacement.

**Done when** the tests pass.

**Status (December 2026):** done.

- `industryTypes.ts`: `isSlopeRefused(current, refused)`, OpenTTD's rule: steep slopes always refused, a sloped tile refused by a steep `refused`, otherwise where a refused corner's two neighbouring corners aren't both raised (so bank tile 58/89 may lean up to the south-west, 59/90 to the north-east).
- `townIndustries.ts`: `townIndustryType(climate)`; `houseAt(map, i)` (a house tile's house and north tile, from its id less its part number as `placeHouse` numbers them); `placeTownIndustries(map, industries, houses, { climate, snowLine, towns })`: per town, the temperate bank only from `BANK_MIN_POPULATION` (1,200, the town's houses' population); banks and the water tower on the town's own house tiles (`OnlyInTown`, `Town1200More`), nearest the centre first (straight distance, then index), never on the centre tile or under a bridge; the water tower's climate rule (desert) on its tile; the toy shop with its first tile within `NEAR_TOWN_TILES` (9) of the centre on house tiles or clear land or trees. Every tile must suit its slope (`isSlopeRefused`); only a toy shop wholly on free land is levelled instead. The houses under the industry are removed whole (their other tiles become grass) and taken off their town's counts (houses, population, church and stadium). The industry's town is the nearest, as for every industry.
- `pipeline.ts`: town industries after the houses, before the forests, with Industries on and towns on the map; the towns' records and the result panel's counts come from the updated houses.
- Tests (`townIndustries.test.ts`, `pipeline.test.ts`): `isSlopeRefused` for the bank tiles; `houseAt` from every tile of a 2 × 2 house, and no house's later tile being a house of its own; a temperate town of 1,000 without a bank and of 1,500 with one beside the centre, its counts reduced; an arctic bank on houses 5 tiles away rather than free land nearer, on a ridge its tiles accept and refused on the other ridge; a whole 2 × 2 house removed under a bank; a water tower only once houses are in the desert, on the nearest; a toy shop on free land within 9 tiles, not on the centre, and none with no free tile; a sub-tropical pipeline run with a water tower replacing one house.

### 7. Panel and turning it on

- `state/features.ts`: Industries supported, off by default, with the spec's hint; the hint saying industries need towns while Cities and towns is off.
- `ScenarioResult.svelte`: the industry count with the most common types, and the sites left out by reason, or "No industries: OpenTTD needs a town first."
- Docs: the frontend spec's feature table, the scenario spec (the industries in the build and the file), the intent's "What we have now", CLAUDE.md.
- Tests: the checkbox and its hints; the panel lines with industries, with sites left out, and with no town.

**Done when** the tests pass, and a scenario with industries generates under `npm run dev`.

**Status (December 2026):** done, apart from the check under `npm run dev` in a browser (deferred with the other browser checks); the same pipeline was run from Node instead (below).

- `state/features.ts`: Industries supported, off by default; `FeatureDef.needs` (`{ id: 'towns', hint }`), which **Scenario settings** shows under the hint while that feature is off: "Industries need towns: OpenTTD gives every industry one." The URL and the request carry it like the others (`features=…,industries`).
- `generate/industrySummary.ts`: `industryLabel(name, count)` (`coal_mine` → coal mine(s), `oil_refinery` → oil refineries, `factory_2` → factory, `bank_tropic_arctic` → bank, works and wells unchanged), `industriesLine` ("20 industries: 12 farms, 4 coal mines, 2 power stations, 1 factory, …", the 4 most common types, then by name), `droppedLine` ("17 sites left out: 11 with no industry in this climate, 4 where the climate doesn't allow them, 2 with no room", null when none; sites left out for want of a town aren't listed).
- `ScenarioResult.svelte`, with Industries on: the industries line, "n tiles of farm fields" when there are any, and the sites left out; with no towns, "No industries: OpenTTD needs a town first."
- Docs: the frontend spec's feature row, the scenario spec (survey, downloads, the build order with the industries, the `INDY`, `IBLD` and `ITBL` chunks, out of scope), the intent's "What we have now", CLAUDE.md.
- Tests (`ScenarioSettings.test.ts`, `url.test.ts`, `industrySummary.test.ts`, `GeneratePanel.test.ts`): the checkbox on and off and its towns hint; Industries in the URL and back; labels for every type; the lines; the panel with industries, fields and sites left out, with no town, and without Industries.
- **A first real run** (Utrecht, 256 tiles, temperate, every feature on, from Node with the samples' cache): 129 s in all, the file reads back; 418 industries (379 forests, 26 banks, 7 factories, 4 power stations, a steel mill, a farm), 49 field tiles, 34,061 sites left out (3 for the climate, 34,058 with no room). Two things for Phase 8: 34,401 forest sites, 34,008 of them under 4 tiles, almost all of which find no room (so a minimum size for forest sites, the spec's open question, is needed); and only 4,357 farmland tiles of 65,536 (6.6%), so a single farm, because Dutch pasture is mostly `landuse=meadow` or `grass`, which the table leaves out. The size check guessed 6.2 MB for the industries download.

### 8. Samples and tuning

- `npm run scenarios` gets Industries on, and writes the industries into the preview (one colour for site industries, one for farms and fields, one for town industries).
- The report, for each region, size and climate: sites by kind, industries by type, sites dropped by reason; farms and field tiles; town industries; levelled corners and refused positions; the download's size against the size check's guess.
- Settle the spec's open questions on the samples: the tags (whether they catch each region's main industries), the site join distance, the farm spacing at each map size, a minimum size for forest sites, and levelling in hilly regions (Innsbruck, Cluj).
- Docs in step with what was built.

**Done when** the report is in this plan and the open questions are answered.

**Status (December 2026):** done.

- `npm run scenarios` builds the industries in every climate as the pipeline does (sites, farms, houses, town industries, forests, fields), collecting each climate's sites in turn to keep the 2048 maps within memory. The previews show site industries magenta, farms orange with their fields light orange, and town industries cyan. The report adds, per climate: industries by type, sites by kind and the sites left out by reason, farms on how much farmland with their field tiles, town industries, corners levelled and positions refused by levelling, and the industries download (elements, MB served against the size check's guess). `placeSites` and `placeFarms` take an optional `stats` to count the refused positions.
- Changes from the first run (Utrecht, 256 tiles), where 34,401 forest areas (34,008 under 4 tiles) made 34,058 sites with no room and 2.4 million refused positions, and farmland (`landuse=farmland` only) covered 6.8% of the polders and gave no farm:
  - **Forests:** `IndustryCollector` joins forest areas whose tiles touch (OSM splits one forest into many ways) and keeps the joined forests of `FOREST_SITE_MIN_HECTARES` (100 ha) or more; forest points are ignored.
  - **Meadow is farmland:** `landuse=meadow` (not `meadow=wildflower`) counts as farmland and is downloaded with it. Around Utrecht 16,735 of 17,090 meadows have no `meadow` tag and are the polders' pasture; farmland went from 6.8% to 30.5% of the map.
  - **The size check:** `BYTES_PER_INDUSTRY_ELEMENT` 2,000 (was a guess of 1,500).
- **The report** (40 km boxes, 30 km for Cluj and Hong Kong; temperate unless said; 256 / 1024 / 2048 tiles):

| Region | Industries | Farms | Forests | Sites left out (no room) | Notes |
|---|---|---|---|---|---|
| Utrecht | 75 / 384 / 1,279 | 11 / 303 / 1,192 | 9 / 14 / 19 | 23 / 7 / 6 | 24–36 factories of 42 works, 4 power stations, a steel mill, 26 banks; sub-arctic: no farms (the flat land is all within 2 of the 40% snow line), 8–10 food plants |
| Cluj | 68 / 523 / 1,848 | 39 / 469 / 1,781 | 18 / 26 / 27 | 52 / 27 / 15 | farmland 65% of the map; 10–39 factories of 54 works, many close together |
| Innsbruck | 54 / 272 / 804 | 5 / 187 / 698 | 3 / 17 / 29 | 38 / 12 / 2 | 15–25 sawmills; sub-tropical: 14–19 lumber mills where the forests make rainforest |
| Hong Kong | 25 / 44 / 60 | 0 / 2 / 17 | 0 / 1 / 1 | 26 / 13 / 11 | 2 power stations, a refinery; 5 offshore platforms, none with room for an oil rig |
| Las Vegas | 27 / 27 / 33 | 0 / 1 / 8 | 0 | 1 / 0 / 0 | 5 power stations; sub-tropical: a copper ore mine, 2–6 water towers, 1–2 water supplies |

  Toyland gets one toy shop per town and nothing else. Levelling: 29 to 20,370 corners levelled per map; hundreds of thousands of positions refused by levelling at 2048 in Cluj and Innsbruck, but few sites end with no room, so the search finds level enough land nearby. The industries download: 0.1 MB (Las Vegas) to 36.5 MB (Utrecht, 21,230 elements), 670 to 23,000 bytes an element. The whole run (5 regions, 3 sizes, 4 climates) takes 7 minutes from the cache, the industries at most 14 s of a 2048 map.

- **The open questions, answered:**
  - **The tags** catch the regions' power stations, refineries, works and sawmills; no sample has a real coal or ore mine (Las Vegas's copper mine is the only mine). `man_made=works` is common (33 to 54 per region) and most become factories where the climate has them; works that sit together share the room, so at 256 tiles only some fit. Meadow joins farmland (above). Offshore platforms in harbours (Hong Kong) find no open sea for an oil rig.
  - **The site join distance** (1 km) is kept: point sites are few in the samples (wells, shafts), and joined fields stay single sites.
  - **The farm spacing** (32 tiles) is kept: it gives each map the same density of farms per tile area at every size, as OpenTTD's industry density does, from about 11 farms on a 256-tile map of farmland country to 1,000–1,800 on a 2048 one (about 28 per 256 × 256 tiles, under OpenTTD's "normal" 55 industries of all types).
  - **Forests:** joined forests of at least 100 ha (above): 9 to 29 forest industries per region.
  - **Levelling in hills:** kept at the full platform: in Innsbruck and Cluj levelling refuses many positions, but at 1024 and 2048 tiles only 2 to 27 sites end with no room.

**Spacing (after Phase 8, December 2026).** In the generated maps industries of a type stood in rows (ten factories side by side from an industrial estate's works). `placeSites` now keeps industries of the same type `INDUSTRY_SPACING_TILES` (14, OpenTTD's "too close") apart on either axis, middle to middle (`industryMiddle`): a site whose centre is closer than that to one already placed is left out as `tooClose` (the new `SiteDrop`, "n too close to another of the same type" in the panel; `noDrops()` gives the empty counts), and the search tries only positions whose middle is far enough. Different types, farms and town industries are not spaced. On the samples (temperate; 256 / 1024 / 2048 tiles) the factories went from 24 / 35 / 36 to 16 / 24 / 28 around Utrecht, 10 / 27 / 39 to 5 / 11 / 14 around Cluj, 25 / 37 / 45 to 8 / 20 / 24 around Innsbruck, and 13 / 27 / 29 to 7 / 13 / 17 around Hong Kong, with 5 to 39 sites per map left out as too close. Tests: an estate of ten works giving two factories 14 apart, the largest site's first, with a steel mill among them kept; a coal mine moved off a river only away from its neighbour.

## Deferred

- **Checks in OpenTTD,** as for the scenario: `4-industries.scn` from `npm run testmaps` (Phase 2) and a scenario with industries in each climate loads in OpenTTD 16 in the Scenario Editor and with Play Scenario; the tiles finish building within the first seconds, power stations smoke and oil rigs get their station; industries produce, accept and grow; farms keep and plant fields; the Scenario Editor can remove and fund industries next to them.
- **Checks in a browser:** the checkbox, the progress and the result panel under `npm run dev`, with the downloads of a real region.

## Open questions that affect this plan

- **The tags, join distance, farm spacing, forest sites and levelling** (spec): settled in Phase 8 on the samples (see its status); changing them touches `industryInput.ts`, `farms.ts`, `tuning.ts` and the query only.
- **The industries download's size per element:** measured in Phase 8 (670 to 23,000 bytes by region); 2,000 bytes in the size check.
