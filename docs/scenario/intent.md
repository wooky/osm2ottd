# Scenario Intent

## Why

The heightmap gives the player the region's land, and the town file its towns, but the player still has to put the rest together in OpenTTD's Scenario Editor: load the heightmap with the right settings, load the towns, and then draw roads, rivers and forests by hand. Most of what makes a region recognizable beyond its hills, such as the motorway between two cities, the river through the valley or the forest on the ridge, can't come along at all, because OpenTTD has no way to import it.

A scenario is the whole map in one file: terrain, towns, roads, water and trees, ready to play. This step turns the player's selection, with the features they turned on, into an OpenTTD scenario. It is the third output in the Generate menu, **Generate scenario**, next to Generate heightmap and Generate town JSON.

## Who it's for

The same players as the rest of osm2ottd: OpenTTD players who want to play a real place and aren't GIS users. The scenario is also for players who never touched a heightmap or the Scenario Editor: opening a scenario is the simplest thing OpenTTD offers.

## What the experience should feel like

- **One click to a scenario to finish in the editor.** The player picks Generate scenario and gets one file. They put it in OpenTTD's `scenario` folder and open it in the **Scenario Editor**, where they can look it over, add what osm2ottd doesn't make (industries, for example), save it and play it. It can also be started directly with **Play Scenario**. No import settings, no rotation, no second file.
- **The selected box is the map.** As with the heightmap, the box on screen becomes the whole OpenTTD map, north up, one tile for each cell of the grid the player chose, at the map size they chose.
- **The player decides what comes along.** The scenario contains the terrain, always, and each feature the player turned on in Features, with that feature's options: **Cities and towns** (villages too if asked for, native or English names), **Major roads** (secondary roads too if asked for), **Water** and **Forests**. With every feature off, the scenario is just the land.
- **Real towns, laid out like the real ones.** Towns stand where the real ones are, with their real names, covering the land the real town covers on this map. They are built by osm2ottd rather than grown by OpenTTD: houses on the tiles where the real town has buildings, dense where the real town is dense (blocks of flats and offices in a city centre, low houses in a suburb, as the town JSON step already measures), along roads that follow the real streets as far as the map's scale allows: on coarse maps, where a tile is too big for every street, only a town's main streets become roads. A main road or street is one OpenStreetMap's standard map draws orange or stronger: `highway=primary`, `trunk` or `motorway`, with their `_link` roads. These are the same roads the Major roads feature brings in between towns. A town keeps working as an OpenTTD town afterwards: it has its own name and rating, it grows and builds during the game, and the player can expand or edit it like any other.
- **Roads that connect.** Major roads follow their real routes between towns and join the towns' own streets, so road vehicles can drive from town to town on the start date. Where a road crosses water or a valley, or runs through a hill, it gets a bridge or a tunnel wherever one can be built there, which in OpenTTD means in a straight line between two suitable ends. Where none can, the road takes a detour, as long as it needs to be, rather than stopping. Keeping road vehicles able to get through matters more than staying on the real route.
- **Every road one tile wide.** A real road, from a motorway to a town street, becomes a line of single road tiles, however wide it really is. A dual carriageway is one road, not two.
- **Water where it is.** The sea comes from the terrain, as in the heightmap. Lakes and rivers above sea level, which a heightmap can't express, appear as OpenTTD water: lakes flat at their surface, rivers along their courses, at a scale that suits the map.
- **Forests where they are.** Woods and forests become trees on the tiles they cover.
- **Playable before accurate.** OpenTTD has its own rules: towns can't be founded too close together, roads can't climb every slope, water needs flat or gently sloping land. Where the real world doesn't fit those rules, the scenario bends the real world to stay playable, and doesn't produce a map OpenTTD would reject, or one that breaks as soon as the game starts.
- **The same land as the heightmap.** The scenario's terrain is the one the heightmap step makes for the same selection: the same height range, the same coastlines, the same choice of accurate coastlines. Features shape it only where they need to, such as flattening a lake.
- **Works with the OpenTTD the player has.** The scenario loads in OpenTTD 15 and in OpenTTD 16. It is written for OpenTTD 15, which 16 loads as well. Since osm2ottd writes the map itself, there is no heightmap rotation to get wrong, so the OpenTTD version buttons don't change the scenario.
- **The player picks the start year.** The configuration bar has a **Start year**, 1950 by default (OpenTTD's own default), kept in the URL with the rest of the selection. The scenario starts on 1 January of that year, and the year decides which house types its towns can be built from (see Constraints). Everything else uses the player's own new-game settings, as if they had made a new scenario; the player changes them in the Scenario Editor if they want.
- **Visibly working.** A scenario combines several downloads and takes longer than a heightmap. The player sees progress, can cancel, and is told clearly when a data server is busy, as for the other outputs. Large areas ask before a large download.
- **Still local.** Processing happens in the browser. The only network traffic is downloading public map data.

## Success looks like

- A player can go from pressing Generate scenario to the region open in OpenTTD's Scenario Editor, and from there to playing it, by following the short instructions shown, without leaving the app for help.
- OpenTTD loads the file without errors or warnings, in version 15 and in 16, and the game runs normally after the start: towns grow, road vehicles can use the roads, nothing is left in a state OpenTTD can't handle.
- Someone who knows the region recognizes it: the coast and the hills, the towns in their places and about the size they look on the map, the motorways and main roads on their routes, the big lakes and rivers, the forests.
- Every feature the player turned off is absent, and every feature turned on is there.
- Generating the same selection twice gives the same file.
- A typical box (up to 1024 × 1024 tiles) is ready within a few minutes when the data servers aren't busy, and the largest maps finish without crashing the tab.

## Not the goal

- **Railways, stations, vehicles and companies.** OpenTTD's rail belongs to a company, and a scenario starts without companies.
- **Industries,** for now; they are to be dealt with later. OpenTTD's industry types don't line up with real sites; they are still a candidate feature (see the frontend spec). Until then the player adds industries in the Scenario Editor.
- **Every street and building.** Towns are built at the map's scale, with OpenTTD's house types; small streets and individual buildings are kept only as far as the tiles allow.
- **Climates other than temperate, and NewGRFs.** The scenario uses OpenTTD's base temperate set, which every player has.
- **Replacing the other outputs.** Generate heightmap and Generate town JSON stay, for players who want OpenTTD's own generator or their own scenario work.
- **Editing in the app.** Changing the scenario is what the Scenario Editor is for.

## Constraints

- **Input is the `GenerateRequest`,** the same one the other outputs use: the box (a Web Mercator rectangle), the map size, the features with their options, accurate coastlines, the OpenTTD version and the start year (`startYear`, which only the scenario uses).
- **OpenTTD has no import for this.** Heightmaps and town data are the only things OpenTTD imports, so osm2ottd writes the scenario file itself, in OpenTTD's savegame format. That makes it responsible for everything OpenTTD would otherwise check: tile types, ownership, slopes and foundations, house types, town data, and the settings the scenario carries.
- **One file for both versions.** OpenTTD loads savegames from older versions but not newer ones. Every 15.x release (15.0 to 15.3) writes savegame version 362, and 16.0 (beta 5, December 2026: version 368) still reads it, converting as it loads. So a file in version 362 loads in every OpenTTD 15 and in 16. Writing anything newer would shut out OpenTTD 15.
- **The start year decides the houses.** A town can only be built from the house types available in its start year. On OpenTTD's default start year, 1950, only the house types available by then can stand in a town. In the temperate set (`table/town_land.h`), most of the large buildings, with 135 to 220 people each, appear only between 1957 and 1985; in 1950 the largest hold about 95 to 100. So a 1950 city centre can't be as dense as the town JSON step's "centre" tiles assume (150 per house tile), and some houses that stand in 1950 disappear from OpenTTD's choices in the 1950s and 1960s. A later start year allows denser centres.
- **OpenTTD's rules for each feature.** Among others: towns at least 12 tiles from the map edge and 20 tiles from each other; houses only of the types the climate and the scenario's start year allow; roads only on slopes they can climb, with foundations where needed; water only on flat or straight gently sloped tiles; nothing built on the void tiles at the map's edges.
- **Browser only.** All work happens in the browser, within the memory a tab can use. A 4096 × 4096 scenario holds 16 million tiles, each with several bytes of map data, written and compressed in the browser.
- **Data sources must be free, need no key, and be reachable from a browser.** Their terms and attribution must be followed: elevation as in the heightmap, OSM data (towns, roads, water, forests) under the ODbL, credited in the result panel and, where OpenTTD gives a place for it, in the file.
- **Reuse what exists.** The terrain comes from the heightmap pipeline, the towns from the town pipeline (places, names, town tiles and densities), and the downloads from the same Overpass helpers, worker and panel.

## Open questions

- **How much of the savegame to write.** Settled from the source in [spec.md](spec.md#savegame): OpenTTD starts from an empty game and reads whichever chunks the file has, so the file holds only the map, date, a few settings, the towns and empty NewGRF and GameScript lists. Still to confirm by loading test files.
- **How towns are built:** from what tile size on more than the main streets become roads (at 150 m per tile only main streets fit; at 20 m most streets would), how houses are chosen for a tile's density, and how a town's OpenTTD data (its centre, zones, ratings and statistics) is set so the town behaves normally in the game. How this relates to the town JSON step's targets, which OpenTTD's own growth often can't reach on large maps.
- **Roads:** how to fit real routes to OpenTTD's slopes (foundations, where a straight bridge or tunnel fits, and how a detour is found), where roads join towns, and who owns them.
- **Water:** which rivers are big enough to show at a given scale, how lakes at altitude are levelled into the terrain, and how rivers that climb or fall are handled (OpenTTD rivers can't step down without a slope).
- **Forests:** tree density and type for temperate, and whether to thin them on very small tiles.
- **Size and time:** how big a box and map a browser can turn into a scenario, and how long the downloads take for the larger features (OSM roads and water are much more data than places).

## What OpenTTD offers (findings, December 2026)

From OpenTTD 15.3's source and its `docs/savegame_format.md`.

- **The savegame format** is a small container (a 4-byte compression tag such as `OTTZ` for zlib, then the savegame version) around a list of chunks. The map's tiles are a few binary chunks of per-tile arrays; everything else (towns, signs, settings, and so on) is in self-describing tables, whose header names every field and its type. zlib compression is available in the browser through the existing `fflate` dependency.
- **Versions:** OpenTTD 15.0 to 15.3 all write savegame version 362 and read every older version, converting as they load. 16.0-beta5 writes 368, lists 362 as 15.0's, and reads it.
- **Start year:** `starting_year` defaults to 1950 (`CalendarTime::DEF_START_YEAR`) and may be anything from 0 to 5,000,000 (`MIN_YEAR`, `MAX_YEAR`); the Start year input uses the same limits.
- **Bridges and tunnels** are built in a straight line along one axis, between two ends on suitable slopes; a tunnel's ends must be at the same height.
- **Water** has a class: sea, canal or river. River water can lie above sea level, which is how OpenTTD's own generator makes rivers and lakes.
- **Road ownership:** a road piece can belong to a company, a town or nobody (`OWNER_NONE`). Ownerless roads need no company, which suits major roads between towns.

Detailed behavior is in [spec.md](spec.md); the build order in [plan.md](plan.md).
