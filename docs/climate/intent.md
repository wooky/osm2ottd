# Climate Intent

## Why

OpenTTD has four climates: **temperate**, **sub-arctic**, **sub-tropical** and **toyland**. Each comes with its own landscape, houses, trees, cargoes and industries. A real region often suits one of them better than temperate: Norway or the Alps under snow, Arizona or the Sahel as desert, a tropical coast with rainforest. Players also pick a climate for the game it gives, not only the look: sub-arctic towns above the snow line need food to grow, desert towns need food and water, and every climate has its own industry chains.

Today a scenario is always temperate. The **Scenario settings** menu lists all four climates, but only Temperate can be chosen. This step makes the other three real, so that the player's climate choice shapes the whole scenario. It also prepares for industries (to be designed in `docs/industries/`), which depend on the climate more than anything else does.

## Who it's for

The same players as the scenario: OpenTTD players who want to play a real place, aren't GIS users, and expect the map to behave like a normal OpenTTD map of the climate they picked.

## What we have now

This was the starting point; the [plan](plan.md) has since built all four climates (Phases 1–7), and its Phase 8 tunes them on the samples.

- **The menu:** **Scenario settings** (`src/config/ScenarioSettings.svelte`) has a **Climate** list: Temperate, and Sub-arctic, Sub-tropical and Toyland marked "coming soon", which can't be chosen. The climate is not kept in the selection, the `GenerateRequest` or the URL. *Now:* all four can be chosen, with **Snow coverage** for sub-arctic, and both are kept in the selection, the request and the URL (`climate=`, `snow=`).
- **The file:** the scenario's settings chunk fixes `game_creation.landscape` to 0, temperate (`src/scenario/chunks.ts`). No snow line height or tropic zones are written. *Now:* the landscape is the climate's, sub-arctic gets its snow line height (`src/scenario/snowLine.ts`) and snow on the ground (`ground.ts`), and sub-tropical its desert and rainforest zones from OSM (`zones.ts`) with desert ground.
- **Houses:** the house table (`src/scenario/houses.ts`) has only OpenTTD's temperate base-set houses, with their years, populations, sizes and town zones. *Now:* every climate's houses, sub-arctic's above and below the snow line.
- **Trees:** forests use only the 12 temperate tree types (`TEMPERATE_TREE_TYPES` in `src/scenario/tiles.ts`, which rejects any other type), on grass. *Now:* each climate's trees (`treeRange` in `src/scenario/climate.ts`), none in the desert.
- **Towns:** every town record's growth goals (`goal`) are 0, which is right for temperate only. *Now:* sub-arctic towns above the snow line need food, sub-tropical towns in the desert food and water, as OpenTTD sets them.
- **Terrain, water and roads** don't depend on the climate, except as noted below.
- **The result panel** shows the climate, the sub-arctic snow line and the sub-tropical desert and rainforest tiles.
- **The heightmap and the town JSON** don't carry a climate: the player picks one in OpenTTD when they load the heightmap, and OpenTTD handles the rest.

## What the experience should feel like

- **The player picks the climate.** In **Scenario settings**, the Climate list offers all four, Temperate by default. The choice is kept in the URL with the rest of the selection, and only Generate scenario uses it. The app neither chooses nor suggests a climate from the region; any region can be played in any climate.
- **A map that looks like its climate.** A sub-arctic scenario has snow above the snow line and the sub-arctic houses and trees. A sub-tropical one has desert, rainforest and the sub-tropical houses, trees and cacti. Toyland has toyland houses and trees. Nothing from another climate appears.
- **The player sets the snow line.** For sub-arctic, Scenario settings asks for the **Snow coverage**, as OpenTTD's own new-game dialog does: the share of the land above the snow line, 0% to 100% in steps of 10, 40% by default (OpenTTD's default). The scenario turns it into a snow line height on its own terrain, the way OpenTTD does for a map it generates, so the high ground is white and the lowlands aren't. The setting is kept in the URL and shown only while Sub-arctic is chosen.
- **Desert and rainforest from the map.** In sub-tropical, desert and rainforest are where OpenStreetMap maps them: desert on sand, bare ground and other desert land cover, rainforest in the forests the map marks as tropical or rain forest. OpenTTD's own rule (desert away from water and high ground) is not used. A region with no desert or rainforest on the map gets none, so a temperate region played as sub-tropical is mostly normal land.
- **Towns that play like OpenTTD towns of that climate.** Their houses come from the climate's set and the start year, as today for temperate. A town is as dense in every climate: the town step's densities (people per town tile in a centre, a suburb, and so on) stay the same, and each climate's houses are chosen to reach them. Above the snow line, sub-arctic towns are built from the houses OpenTTD builds there. Towns get the same growth requirements OpenTTD gives a town it founds itself: food in winter above the snow line for sub-arctic, food and water in the desert for sub-tropical.
- **Snow already on the map.** Above the snow line, the scenario writes snowy ground and snowy ground under trees, with the density OpenTTD would give it, so the map looks right in the Scenario Editor straight away instead of waiting for the game to run. If the writer can't write snow correctly on some kind of tile, it leaves that tile to OpenTTD, which adds the snow itself as the game runs.
- **Real names in every climate.** Towns keep their real names, chosen as they are now (native or English), in toyland too.
- **Forests of the climate's trees.** Woods and forests use the climate's tree types: sub-arctic trees, snowy where above the snow line; in sub-tropical, rainforest trees in the rainforest, sub-tropical trees elsewhere, and cacti only in the desert; toyland trees in toyland.
- **Everything else unchanged.** Terrain, sea, lakes, rivers, roads, bridges and town layouts are the same in every climate. Switching climate doesn't move anything.
- **Ready for industries.** The climate decides which industries exist and where some of them can go (a water supply in the desert, a lumber mill in the rainforest, a sub-arctic forest above the snow line and a farm below it), so the climate's zones must be in the file before industries are added.

## Success looks like

- OpenTTD 16 loads a scenario in each of the four climates without errors or warnings, shows the climate's landscape, and runs normally after the start: towns grow (given the cargo their climate asks for), trees and snow behave, and the Scenario Editor offers the climate's own houses, trees and industries.
- Someone who knows the region recognizes it in every climate: the same land, water, roads and towns.
- In sub-arctic, the snow covers about the share of the land the player asked for, on the high ground, and is visible in the Scenario Editor as soon as the file is opened; in sub-tropical, desert and rainforest are where the map has them.
- Every house and tree in the file belongs to the chosen climate, and every town's growth requirements match what OpenTTD would have given it.
- Generating the same selection twice gives the same file.

## Not the goal

- **Choosing or suggesting the climate.** The player picks it; the app gives no hint from the region.
- **Climate-specific densities or names.** Towns are as dense, and named the same, in every climate.
- **OpenTTD's generated desert.** Desert and rainforest come only from the map.
- **Climate in the heightmap or the town JSON.** The player picks the climate in OpenTTD's own dialog for those, and OpenTTD does the rest.
- **NewGRFs,** including climate-changing or house and tree sets, and a variable snow line through the year (which only NewGRFs provide). Every player has the base graphics for all four climates.
- **Industries.** Designed separately, on top of this.
- **Realistic snow or desert.** OpenTTD's snow is one line at one height, and its desert one zone. The goal is a map that suits the region, not a climate model.

## Constraints

- **Input is the `GenerateRequest`,** which gets a `climate` field next to `startYear`, both only used by the scenario.
- **The savegame version stays 15's (362).** Everything climate needs is already in that version: the `landscape` setting, the snow line height, the tropic zone of each tile, snowy and desert ground, and every climate's base houses and trees.
- **OpenTTD's rules for each climate,** which the writer has to follow because OpenTTD doesn't check them on load:
  - Houses only from the climate's set; in sub-arctic, from the above-snow-line set when the house stands above the snow line, and the below-snow-line set otherwise.
  - Tree types only from the climate's range, and in sub-tropical only in the right zone: rainforest trees in the rainforest, cacti in the desert, sub-tropical trees in neither.
  - The tropic zone only on non-void tiles.
- **What OpenTTD keeps up for itself, and what it doesn't.** In sub-arctic, OpenTTD adds and removes snow on clear and tree tiles from the snow line as the game runs, so snow the writer gets wrong is corrected over time, but the snow line itself must be right. The tropic zones are never recomputed after a map is made: the writer must set desert and rainforest itself. Town growth goals are set when OpenTTD founds a town, so a town the scenario builds must carry them.
- **Snow coverage works on the scenario's heights.** The snow line is a tile height, and the scenario's heights come from the heightmap step's Highest peak, so the coverage is turned into a height after the terrain is made, as OpenTTD does (`CalculateCoverageLine`).
- **Browser only, deterministic, free data,** as for the rest of the scenario. Any extra OSM data (desert, sand, rainforest areas) comes from the same Overpass helpers and is credited the same way.
- **Reuse what exists.** The terrain, water, roads and town layouts stay as they are. The climate changes the house table, the tree types, the ground, the tropic zones, the town records and the settings chunk.

## Decisions (December 2026)

- **Snow line:** the player's choice, as snow coverage in Scenario settings.
- **Desert and rainforest:** from the map (OSM land cover). Added December 2026: in a dry region, from a climate map, open land OSM doesn't map as green is desert too, towns included (Las Vegas came out mostly green from OSM alone).
- **Climate:** chosen by the player, with no suggestions.
- **House densities:** the same in every climate.
- **Snow:** written into the file wherever the writer knows how to write it.
- **Town names:** unchanged in every climate.

## Open questions

All answered by the spec and the plan's Phase 8; kept here as they were asked.

- **Which OSM tags make desert and rainforest.** Candidates for desert: `natural=sand`, `natural=bare_rock`, `natural=scree`, `natural=desert`, `landcover=sand`; for rainforest: forests (`natural=wood`, `landuse=forest`) with `leaf_type=broadleaved` and `leaf_cycle=evergreen`, `wood=rainforest`, and mangroves (`wetland=mangrove`). How much of a tile has to be covered, and whether small patches are dropped at coarse scales, as for forests.
- **How each climate's houses reach the town step's densities.** The other sets have different populations, sizes and years, and toyland's are quite different; some densities may need the closest the set can do.
- **Snow on every kind of tile.** Clear and tree tiles have snowy ground in the savegame; houses, roads and other tiles draw snow from their height alone. To confirm from the source which tiles need anything written.
- **Desert ground.** Whether desert-zone clear tiles should also be written as desert ground (OpenTTD's tile loop turns them into it over time), so the desert shows in the editor straight away, like the snow.
- **The coverage on the scenario's heights.** OpenTTD computes the snow line over the whole map, sea included in the count; the scenario's terrain is the same, but its lakes and flattened land differ slightly from a plain heightmap.

## What OpenTTD offers (findings, December 2026)

From OpenTTD 15.0's source (`~/OpenTTD`, tag 15.0), unchanged in what matters here in 16.

- **The climate** is `game_creation.landscape`: 0 temperate, 1 sub-arctic, 2 sub-tropical, 3 toyland. A scenario carries it in its settings chunk, which the writer already writes.
- **The snow line** is `game_creation.snow_line_height`, a tile height. For a generated map it comes from `snow_coverage` (`CalculateCoverageLine`, at least 2; `landscape.cpp`). `GetSnowLine()` returns it unless a NewGRF sets a snow line table. Clear tiles at or above it become snowy in the tile loop (`TileLoopClearAlps`), with a density that rises one step per height above it, up to 3, and lose their snow below it. Tree tiles get snowy ground the same way.
- **Tropic zones** are 2 bits of each tile's type byte (`SetTropicZone`, `tile_map.h`): normal, desert or rainforest, never set on void tiles. OpenTTD's generator (`CreateDesertOrRainForest`) makes a tile desert when every tile in a small area around it is below the desert line (from `desert_coverage`, `landscape.cpp`) and none of them is water, then runs the tile loop (which turns desert-zone clear tiles into desert ground), then makes a tile rainforest when no tile around it is desert ground. Planting rainforest trees in the Scenario Editor also marks the zone. Nothing recomputes the zones later.
- **Houses:** OpenTTD's base set (`table/town_land.h`) holds 110 house types. Each carries climate flags: temperate, sub-arctic above the snow line, sub-arctic below it, sub-tropical, and toyland (`HouseZone`, `house.h`). A town in sub-arctic picks from the above-snow set when the house's highest corner is above `HighestSnowLine()` (`town_cmd.cpp`).
- **Town growth goals:** when OpenTTD founds a town, sub-arctic sets the food goal to `TOWN_GROWTH_WINTER`, and sub-tropical sets the food and water goals to `TOWN_GROWTH_DESERT` (`town.h`, `town_cmd.cpp`). A town above the snow line with more than 90 people, or in the desert with more than 60, then grows only while it receives that cargo.
- **Trees** (`tree_map.h`): temperate types 0–11, sub-arctic 12–19, rainforest 20–26, cactus 27, sub-tropical 28–31, toyland 32–40. Ground under trees can be grass, rough, shore, snow or desert, or snow on rough. In sub-tropical, OpenTTD only plants rainforest trees in the rainforest zone (outside the editor), cacti in the desert, and sub-tropical trees in the normal zone.
- **Industries** each belong to one or more climates (`table/build_industry.h`): for example coal mines and power stations in temperate and sub-arctic, oil wells in temperate and sub-tropical, and toyland's own set. Some depend on the climate's zones (`CheckNewIndustry_*`, `industry_cmd.cpp`): in sub-arctic, forests only at least 2 heights above the snow line and farms at least 2 below it; in sub-tropical, water supplies and water towers only in the desert, lumber mills only in the rainforest, and plantations anywhere but the desert.

The behaviour is detailed in [spec.md](spec.md).
