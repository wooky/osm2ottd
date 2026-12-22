# Industries Intent

## Why

Industries are half of OpenTTD's game. Towns give passengers and mail; industries give the cargo chains (coal to the power station, wood to the sawmill, grain and livestock to the factory and goods back to the towns) that most players build their networks around. A scenario without industries can't really be played until the player places them all by hand in the Scenario Editor, or lets the editor scatter random ones that have nothing to do with the region.

The scenario already rebuilds a real region's land, water, roads, towns and forests, in the climate the player chose. This step adds its industries: the region's real mines, quarries, power stations, refineries, factories, farms and the rest, turned into the OpenTTD industries of that climate, where they really are. A player who knows the region should find the coal mines and the power stations where they expect them, so that the routes they build follow the region's real freight.

## Who it's for

The same players as the scenario: OpenTTD players who want to play a real place, aren't GIS users, and expect the map to play like a normal OpenTTD map of the climate they picked, with industries they can serve from the first day.

## What we have now

- **Industries are built** (December 2026, `docs/industries/plan.md` Phases 1–7): **Industries** in **Scenario settings → Features** (off by default) turns real sites into the climate's industries, spreads farms over the farmland with their fields, gives each qualifying town its town industry, and the result panel counts them and the sites left out. Tuning on the samples (Phase 8) and the checks in OpenTTD are still to come.
- **Before this work** the scenario wrote no industries, the scenario spec left them out ("to be dealt with later") and told the player to add them in the Scenario Editor, and the frontend spec listed **Industries** only as a candidate feature, with open questions on how real sites map to OpenTTD types and what to do with sites that match nothing.
- **The climate is in place** (`docs/climate/`): the file has the landscape, the sub-arctic snow line and the sub-tropical desert and rainforest zones, which decide where some industries may stand.
- **Towns, roads, water and forests** are built from OSM, each its own feature in **Scenario settings**; buildings OSM tags as industrial (`industrial`, `warehouse`, `manufacture` and others) are already left out of towns.
- **The heightmap and the town JSON** carry no industries: OpenTTD places random ones when the player starts a game from a heightmap, and that stays so.

## What the experience should feel like

- **One more feature.** **Industries** is a checkbox in **Scenario settings → Features**, like the others, and only Generate scenario uses it.
- **Real industries only, where they are.** Each industry comes from a real site on the map: a mine, a quarry, a power station, an oil field, a refinery, a works. A site becomes **one** OpenTTD industry of the matching type, however large it is, standing where the site is and laid out as OpenTTD lays that type out. The app adds no industries the map doesn't have: a region with few real industries gets few.
- **Farms spread over the farmland.** Farms are the exception to "one per site", since farmland covers whole regions in fields: farms are placed evenly over the real farmland, a set distance apart, so the countryside has them where it is really farmed and none elsewhere.
- **One town industry per town, as in the game.** Banks (in towns of 1,200 people or more in temperate; inside towns in sub-arctic and sub-tropical), sub-tropical water towers and toyland toy shops are placed as OpenTTD places them: at most one of each type per town, in or near the towns that qualify.
- **The climate's industries only.** A sub-arctic scenario has only sub-arctic industries, a sub-tropical one only sub-tropical ones, and so on. A real site whose kind has no industry in the chosen climate is dropped: there is no coal mine in a sub-tropical scenario, and nothing becomes something else. Toyland, which nothing in OSM resembles, gets only its town industry, the toy shops.
- **Placed as OpenTTD would allow.** Industries respect the rules the climate gives them: in sub-tropical, water supplies in the desert and lumber mills in the rainforest; in sub-arctic, forests above the snow line and farms below it; oil rigs on the sea. A site that can't meet its type's rule in this scenario is dropped too.
- **Every matched industry kept.** Chains are not completed or trimmed: a power station whose coal mines are outside the box, or a mine with no power station in it, stays as it is. The player finishes the chains in the Scenario Editor if they want to.
- **Fits with the rest of the scenario.** Industries don't cut through towns, roads, rivers or lakes; they take land the way the other features do, by a fixed order of priority.
- **Finished in the Scenario Editor.** As for the rest of the scenario, the player is expected to open the file in the **Scenario Editor**, look it over and save it before playing. There they add what the region lacks (with **Fund new industry**, one at a time or many at random), complete chains, and remove what they don't want. The industries the app writes work from the first day all the same: they produce, accept cargo, grow and close as OpenTTD's own do, so the file can also be played straight away.
- **Shown in the result.** The result panel counts the industries by type, and how many real sites were left out and why.

## Success looks like

- OpenTTD 16 loads a scenario with industries, in each climate, without errors or warnings, and the industries produce and accept cargo as normal from the first month.
- Someone who knows the region finds its main industrial sites (the big power stations, mines, quarries, refineries and ports of industry) as OpenTTD industries in the right places.
- Every industry in the file belongs to the chosen climate and stands where OpenTTD's own rules for that type and climate would let it.
- Where a region has both ends of a chain, a player can build a profitable freight route between real industries without adding any.
- Generating the same selection twice gives the same file.

## Not the goal

- **Filling the map up.** The app doesn't add industries the region doesn't have, to reach a density or to complete a chain; the player does that in the Scenario Editor if they want to.
- **Stand-ins.** A site whose kind isn't in the chosen climate is dropped, not turned into the nearest industry of that climate.
- **Every real business.** Only sites that match an OpenTTD industry's role are used; shops, offices and small workshops are not industries.
- **Real sizes or outputs.** An OpenTTD industry is a few tiles (a 2 × 2 water supply to a 5 × 5 forest) and produces what OpenTTD gives its type; a large real site becomes one industry of the normal size, not a bigger one.
- **NewGRF industries** and industry sets (FIRS, ECS and others). Only the base industries of the four climates, which every player has.
- **Industries in the heightmap or the town JSON.** Those stay without industries; OpenTTD places random ones when a game starts from a heightmap.
- **Stations, rails or vehicles** serving the industries. The player builds the network.
- **Simulating the economy.** Production rates, closures and new industries over time are OpenTTD's, set as for an industry it builds itself.

## Constraints

- **Input is the `GenerateRequest`,** whose `features` gets an `industries` entry, used only by the scenario; the frontend spec's tentative **Industries** row becomes real.
- **The savegame version stays 15's (362).** Industries are the `INDY` chunk (one record per industry) and `MP_INDUSTRY` map tiles; base industries need no NewGRF mapping (`IIDS`, `TIDS`). Every value has to be one OpenTTD would itself write for an industry it built, so the game recomputes nothing wrongly after loading.
- **OpenTTD's rules for each type** (`table/build_industry.h`, `industry_cmd.cpp`): which climates it belongs to, its layouts, the slopes and ground it may stand on, and its placement check (desert, rainforest, snow line, sea, low land, inside or near a town).
- **Downloads through Overpass,** as for the other features: one more query per piece, counted in the size check and shown in the large-download question and the progress.
- **Runs in the browser,** in the scenario's worker, with the other features; no backend.
- **Deterministic,** as the rest of the scenario: the same request gives the same industries.
- **AGPL-3.0,** as the project.

## Decisions (December 2026)

- **Source:** real sites only; nothing is added to fill the map up.
- **No match in the climate:** the site is dropped.
- **Chains:** every matched industry is kept as it is, whether or not its chain is complete on the map.
- **Size:** one industry for each site.
- **Farms:** distributed evenly within the real farm fields, a set distance apart (to be defined).
- **Town industries:** one per town, as in the game.
- **Where the player finishes:** the Scenario Editor, as for the whole scenario.

## Open questions

The spec's "Choices this spec makes" takes a default for each of these, to be checked on the samples.

- **How far apart farms are.** For reference, a farm OpenTTD builds tries 50 fields of 4 to 7 tiles a side (8 to 11 in sub-arctic) anywhere within 16 tiles of itself, so its fields reach about 33 × 33 tiles; farms about that far apart would have fields that don't overlap. Whether the spacing is fixed in tiles, follows the map scale, or depends on how much of the land around is farmland; and how small a patch of farmland gets no farm.
- **What a farm stands on and what counts as farm fields.** Farms on `landuse=farmland` (and `farmyard`, `orchard`, `meadow`?), sub-tropical plantations on `orchard` and `plantation`; and whether the real fields become OpenTTD farm fields of the nearest farm, or the farms plant their own around them, as on a new map.
- **What a site is.** A mapped area (a quarry, a works, a power plant) is one site. Single-point features, oil wells above all (`man_made=petroleum_well`, 347,000 points, often in fields of hundreds), need a rule: one industry per well would put dozens of oil wells side by side.
- **Which town gets a town industry.** OpenTTD doesn't give every qualifying town one; whether each qualifying town gets one, whether real banks and water towers decide which towns and where, or OpenTTD's own chances are copied.
- **Which OSM tags make which industry,** and how much of each the map has in practice (see [What OSM offers](#what-osm-offers-findings-december-2026)). To be measured on the sample regions.
- **Sites too close together.** Two sites whose industries would overlap, or that break OpenTTD's spacing (one of a type per town, 14 tiles from a conflicting type): keep both where they fit, keep the larger, or ignore OpenTTD's spacing, which a loaded file isn't held to.
- **Forests.** The **Forests** feature already plants the region's woods as trees. Which forests count as a forest industry's site (managed `landuse=forest` only?) and how many industries a large forest gives, given one industry per site.
- **Priority against other features.** Whether an industry gives way to roads, water and towns, or they to it, where they overlap.

## What OpenTTD offers (findings, December 2026)

From `~/OpenTTD` (`table/build_industry.h`, `industry_cmd.cpp`):

| Climate | Industries |
|---|---|
| Temperate | coal mine, power station, sawmill, forest, oil refinery, oil rig, factory, steel mill, farm, oil wells, iron ore mine, bank |
| Sub-arctic | coal mine, power station, forest, oil refinery, printing works, farm, oil wells, food processing plant, paper mill, gold mine, bank |
| Sub-tropical | oil refinery, copper ore mine, oil wells, food processing plant, bank, diamond mine, fruit plantation, rubber plantation, water supply, water tower, factory, farm, lumber mill |
| Toyland | cotton candy forest, candy factory, battery farm, cola wells, toy shop, toy factory, plastic fountains, fizzy drink factory, bubble generator, toffee quarry, sugar mine |

- **Placement rules by climate:** a sub-arctic forest only at least 2 above the snow line, a sub-arctic farm only more than 2 below it; a water supply and a water tower only in the desert; fruit and rubber plantations, the sub-tropical factory and farm only outside it; a lumber mill only in the rainforest (and it cuts the trees around it); a bubble generator only at height 4 or lower; an oil rig only on the sea near the map's edge (an oil refinery too, except in the Scenario Editor). A bank (temperate) only in a town of 1,200 people or more; the sub-arctic and sub-tropical bank and the water tower only inside a town; a toy shop only near one.
- **Years:** OpenTTD places oil rigs at random only from 1960, and oil wells only up to 1950; neither limit applies to industries in a loaded file.
- **Spacing:** OpenTTD builds at most one industry of a type per town (the closest town; the setting "multiple industries per town" lifts it), and keeps some types at least 14 tiles from the types they conflict with. Again only for industries it builds itself.
- **Size:** two to five tiles a side (a water tower 1 tile, a forest or plantation 5 × 4 or 5 × 5), each type with one to four fixed layouts.
- **How many:** OpenTTD's own map generation places 10 (very low), 25 (low), 55 (normal) or 80 (high) industries per 256 × 256 tiles, scaled by map area. Loading a scenario adds none; during the game OpenTTD may open new ones and close old ones, as the player's settings say. The Scenario Editor's **Fund new industry** window can place any type, or many at random.
- **In the file:** each industry is an `INDY` record (type, location and size, the town it is near, production and acceptance per cargo, founding date, random bits and more) and its tiles are `MP_INDUSTRY` tiles holding the industry's id and the tile's graphics and construction stage.

## What OSM offers (findings, December 2026)

From taginfo (all of OSM, December 2026), the tags that look like OpenTTD industries:

| Real site | OSM tags (count) | Could become |
|---|---|---|
| Industrial land | `landuse=industrial` (1.5 M), `man_made=works` (245 k), with `industrial=*` (oil 140 k, grinding mill 35 k, wellsite 26 k, factory 22 k, sawmill 3.8 k, mine 4.4 k, refinery 640, steelworks 60, paper mill 200) and `product=*` | factory, steel mill, refinery, sawmill, paper mill, food processing plant, printing works |
| Power stations | `power=plant` (170 k; `plant:source=` solar 116 k, hydro 16 k, wind 12 k, gas 6 k, coal 3 k, oil 1.4 k, nuclear 300) | power station (fossil fuel ones at least) |
| Quarries and mines | `landuse=quarry` (256 k, `resource=` aggregate, coal 8.5 k, gold 4.9 k, iron ore 3.8 k, copper 800 and more), `man_made=mineshaft` (19 k), `man_made=adit` (24 k), `industrial=mine` | coal, iron ore, copper ore, gold and diamond mines |
| Oil | `man_made=petroleum_well` (347 k, mostly single wells), `industrial=oil`/`wellsite`, `man_made=offshore_platform` (4 k) | oil wells, oil rig |
| Farming | `landuse=farmland` (12 M), `landuse=farmyard` (1.7 M), `landuse=orchard` (1.9 M), `landuse=plantation` (6 k), `landuse=greenhouse_horticulture` (127 k) | farm, fruit and rubber plantations |
| Forestry | `landuse=forest` (6.2 M), `craft=sawmill` (10 k) | forest, lumber mill |
| Water | `man_made=water_works` (47 k), `man_made=water_tower` (171 k) | water supply, water tower |
| Banks | `amenity=bank` (315 k) | bank |

- Mapping is uneven: industrial land is mostly untyped `landuse=industrial`, the kind of industry often only in a name or a building tag; the resource a quarry digs is mapped on only about a fifth of them.
- Nothing in OSM looks like toyland's industries.
