# Town Data Intent

## Why

A heightmap gives the player the region's land, but a region is recognized as much by its towns as by its hills. Without them, the player loads the heightmap and gets towns at random places with made-up names. Placing the real towns by hand, one by one, is slow enough that almost nobody does it.

OpenTTD can import towns from a JSON file onto a heightmap: each town has a name, a target population, whether it's a city, and a position on the map. This step produces that file for the selected box, so the real towns appear in the right places with their real names, at sizes that reflect the real ones.

It is the second output in the Generate menu, **Generate town JSON**, next to Generate heightmap. It's separate from the scenario, which bundles towns with roads and other features.

## Who it's for

The same players as the heightmap: OpenTTD players who can start a game from a heightmap. Using town data also takes OpenTTD's Scenario Editor, which fewer players know. The app shouldn't assume they know it.

## What the experience should feel like

- **One click to a file that matches the heightmap.** The player picks Generate town JSON and gets a file for exactly the selected box and map size. A heightmap and a town file made from the same selection line up: each town lands where it is on the map the player saw.
- **Part of the Towns feature.** Generate town JSON is enabled only while the Towns feature ("Cities and towns") is turned on, and it follows that feature's options. Villages come only if the player asks for them ("Include villages").
- **The towns the player expects.** The region's cities and towns are there, with their real names, in the right places. OSM says what kind of settlement each place is (city, town, village and so on; see [What OSM offers](#what-osm-offers-findings-december-2026)), and that decides which places become towns.
- **Names the player can read.** The player chooses between the **native** names (as written locally, for example 's-Hertogenbosch, München, 東京) and **English** names (Munich, Tokyo). Where a place has no English name, its native name is used.
- **Towns as big as they look on the map, not as their population says.** A town's size comes from the land it covers and what is built on it, not from its population figure. Only tiles whose real buildings make them part of a town count: houses, flats, shops, offices, schools and the like, not sheds, garages, barns or industrial halls. A town gets the population OpenTTD would have if its houses covered the same tiles the real town covers on this map, with buildings like the real ones: high-rise blocks where the real town has high-rises and apartment blocks, low houses where it has houses. So a sprawling suburb and a dense city centre come out as different as they look, and town sizes match the map's scale: the same town is bigger on a map with smaller tiles.
- **Playable before accurate.** Real towns can be packed tightly, and OpenTTD refuses to found a town right next to another. Where towns are too dense to all fit, the more important ones win. A playable map with fewer towns beats a crowded one where OpenTTD gives up on half of them.
- **Towns on land.** A town whose real position falls on water in the heightmap, or on terrain too steep to build on, should still end up somewhere sensible nearby, not be lost.
- **Works with the OpenTTD the player has.** OpenTTD 15 is the current release, so it is supported, and so is OpenTTD 16. Under Generate, the player picks their version with two buttons, **OpenTTD 15** and **OpenTTD 16**. The files and instructions follow that choice.
- **Clear instructions.** Loading town data takes several steps in the Scenario Editor, and the heightmap has to be loaded the same way it was generated for. Alongside the file, the player is told exactly what to do for their OpenTTD version, in OpenTTD's own words.
- **Visibly working.** Downloading town data takes time. The player sees progress, can cancel, and is told clearly when the data server is busy.
- **Still local.** Processing happens in the browser. The only network traffic is downloading public map data.

## Success looks like

- A player who has the heightmap can follow the instructions shown and end up with the region's real towns in OpenTTD, without leaving the app for help.
- Towns land within a few tiles of where the map on screen showed them.
- Nearly every town in the file is founded. OpenTTD reports how many towns it couldn't place, and that number is zero or close to it for typical regions.
- The towns feel right to someone who knows the region: the right places are there, and each covers about as much of the map as the real town does.
- It works in OpenTTD 15 and in OpenTTD 16.
- Generating the same selection twice gives the same file.
- A typical box is ready within about a minute when the data server isn't busy.

## Not the goal

- Roads, industries, forests or anything else besides towns. Those belong to the scenario.
- Reproducing a town's real street layout or real population. OpenTTD grows its own towns from a starting point, and the population figure in the file is only how big OpenTTD should grow it.
- A savegame or a scenario file. The output is a JSON file for OpenTTD's own town import.
- Changing the heightmap. The town file is made for the heightmap of the same selection, as that step produces it.
- Editing towns in the app (renaming, moving, resizing). The player can do that in the Scenario Editor.

## Constraints

- **Input is the `GenerateRequest`,** the same one the heightmap uses, including the Towns feature's options, plus the OpenTTD version and the choice of names. The box is a Web Mercator rectangle.
- **OpenTTD's format** (from its source, `LoadTownData` in `genworld.cpp`): a JSON array of `{ name, population, city, x, y }`. `x` and `y` are proportions of the map, strictly between 0 and 1. OpenTTD founds each town small, at the target tile or up to 16 tiles away, then grows it towards its population, with a cap on how long it tries. A town it can't found becomes a sign at the intended place.
- **Where it's loaded:** only in the Scenario Editor, from the town generation window's **Load from file** button, which reads files from OpenTTD's `heightmap` folder.
- **Rotation must match.** Where a town lands depends on the rotation chosen when the heightmap was loaded. OpenTTD 15.x computes counter-clockwise positions wrongly: `TileXY((1 - y * MaxX), …)` instead of `(1 - y) * MaxX`, which puts towns in the wrong place (a few tiles off on most PCs, at the map edge on Apple Silicon Macs). 16.0 fixes it. Counter-clockwise is the rotation osm2ottd's heightmaps use today, so for OpenTTD 15 the heightmap is loaded clockwise and the town file is made for that, which 15 computes correctly.
- **OpenTTD's sizes:** a town's population is the sum of its houses' populations, and OpenTTD's house types range from small cottages to tall office and apartment blocks, with different populations. Which houses a town actually builds is up to OpenTTD (and depends on climate and town zone), so the file can only aim at a total.
- **Browser only.** All work happens in the browser.
- **Data sources must be free, need no key, and be reachable from a browser.** Their terms and attribution must be followed. OSM town data is ODbL and must be credited.

## Open questions

The intent's earlier questions (the version buttons, measuring towns, house populations, cities, density, names and the data source) are answered in [spec.md](spec.md). What is still open is listed there.

## What OSM offers (findings, December 2026)

From [taginfo](https://taginfo.openstreetmap.org/) (worldwide tag counts) and the OSM wiki.

**Settlement types: yes, through `place=*`.** OSM has no tag for "what kind of area this is" as a whole, but every settlement has a `place` tag, normally on a node at its centre (sometimes on an area or on its boundary relation). Within a box, the place nodes tell what settlements it holds:

| `place=` | Count | Meaning (wiki guidance; varies by country) | For town data |
|---|---|---|---|
| `city` | 15,390 | Largest settlements, usually over 100,000 people | Town, likely a city |
| `town` | 116,826 | Usually 10,000–100,000 | Town |
| `village` | 1,787,394 | Usually under 10,000 | Town only with "Include villages" |
| `hamlet` | 2,147,874 | A handful of houses | Left out |
| `suburb`, `quarter`, `neighbourhood` | 164,711 / 166,258 / 558,577 | Parts of a city or town, not separate settlements | Part of the town they lie in |
| `isolated_dwelling`, `farm`, `locality` | 863,708 / 290,700 / 1,998,604 | Single farms, or named spots with no people | Left out |

- `population` is on 74% of cities, 41% of towns and 20% of villages, so it couldn't have sized towns anyway. `wikidata` is on 93%, 74% and 26%.
- Land use areas describe the land itself: `landuse=residential` (10.9 million areas), `commercial` (0.6 M), `retail` (0.4 M), `industrial` (1.5 M), `farmyard` (1.7 M). Mapping is uneven between countries.

**Building types: useful, but most buildings have none.** OSM has 717 million buildings. **79% are tagged only `building=yes`**, with no type. Types, where given:

- **Town buildings:** `house` (9.7%), `residential` (2.3%), `detached` (1.5%), `apartments` (1.1%), `semidetached_house`, `terrace`, `bungalow`; `commercial`, `retail`, `office`, `hotel`; `school`, `kindergarten`, `university`, `hospital`, `civic`, `public`; `church`, `chapel`, `mosque`.
- **Not town buildings:** `garage`/`garages`/`carport`, `shed`, `hut`, `cabin`, `roof`, `outbuilding`, `allotment_house`, `boathouse`, `static_caravan`; farm buildings (`farm_auxiliary`, `barn`, `greenhouse`, `farm`); `construction`, `ruins`. Together about 4.5% of all buildings.
- **Industry, not town:** `industrial`, `warehouse`, `manufacture`, `service`, `storage_tank`, `hangar` (about 0.6%). In OpenTTD these are industries, not houses.
- **Height:** `building:levels` is on 6.2% of buildings, `height` on 4.0%. So high-rise versus low-rise must mostly be inferred, for example from the building type (`apartments`, `office`) or from footprint size and density.
- For untyped buildings, what's around them helps: inside `landuse=residential`, `commercial` or `retail`, or close to a `place` node, a `building=yes` is most likely a town building; inside `farmyard` or `industrial`, it isn't. Very small footprints (tens of m²) are most likely sheds and garages.

**Names:** `name` holds the native name. `name:en` is on 63% of cities, 49% of towns and 24% of villages. Many places have no `name:en` because the English name is the same as the native one, which is why falling back to `name` works.

Detailed behavior is in [spec.md](spec.md). The build order is in [plan.md](plan.md).
