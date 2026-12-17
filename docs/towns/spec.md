# Town Data Spec

## Purpose

This step turns a `GenerateRequest` into a JSON file that OpenTTD's Scenario Editor loads onto a heightmap made from the same request, with **Load from file** in its Town Generation window. Each real city and town in the box becomes an OpenTTD town with its real name, at its real position, with a target population taken from the land it covers and the buildings on it. See [intent.md](intent.md) for why it exists.

The facts about OpenTTD below come from the source of OpenTTD 15.3 (`genworld.cpp` `LoadTownData`, `town_cmd.cpp`, `heightmap.cpp`, `table/town_land.h`, `table/settings/world_settings.ini`) and of 16.0-beta1 and later. They have not been checked in-game yet.

## Input

The step uses these parts of `GenerateRequest`:

| Field | Use |
|---|---|
| `bounds`, `projection`, `map` | The area and the tile grid, the same as the heightmap's (one map tile per heightmap pixel). |
| `features.towns` | Must be present: Generate town JSON is enabled only while the Towns feature is on. Its options: `includeVillages` (villages become towns too) and `englishNames` (new; see [Names](#names)). |
| `openttd` | New: `15` or `16`, chosen with the version buttons (see [User interface](#user-interface)). It decides the rotation and the coordinates. |

`accurateCoastlines` and the other features are ignored. Like the heightmap, this step needs nothing but the request, so the two files can be generated in either order.

## Output

### The file

A JSON array of towns, in founding order (most important first; see [Choosing towns](#choosing-towns)):

```json
[
  { "name": "Utrecht", "population": 31480, "city": true, "x": 0.512345, "y": 0.401872, "osm": "node/44768049" },
  { "name": "Amersfoort", "population": 9120, "city": false, "x": 0.498203, "y": 0.533410, "osm": "node/44757612" }
]
```

- `name` (string), `population` (integer, 0 or more), `city` (boolean), `x` and `y` (numbers strictly between 0 and 1): the fields OpenTTD reads. All five are required; a missing or mistyped field makes OpenTTD reject the whole file.
- `osm`: the OSM element the town came from. OpenTTD ignores fields it doesn't read. It lets a player trace a town back to OSM.
- UTF-8, no byte order mark. Numbers `x` and `y` are written with 6 decimals.
- **File name:** the heightmap's name with a suffix: `osm2ottd-<w>x<h>-<lat>_<lng>-towns-ottd<version>.json`, for example `osm2ottd-1024x1024-52.250_5.300-towns-ottd15.json`. The version is in the name because the file only works with that version's rotation.
- **Determinism:** the same request gives the same file, byte for byte, as long as the OSM data hasn't changed.

### Positions and rotation

OpenTTD reads `x` and `y` as proportions of the map's largest tile coordinates (`MaxX = SizeX − 1`, `MaxY = SizeY − 1`) and converts them to a tile by rounding down. In both rotations, `x` follows the heightmap's **rows** (north to south) and `y` its **columns** (west to east). A town at heightmap pixel (column `c`, row `r`), on a `W × H` map, gets:

| Version | Heightmap rotation | OpenTTD's formula | Tile | `x` | `y` |
|---|---|---|---|---|---|
| 16 | Counter clockwise | `TileXY((1 − y) × MaxX, x × MaxY)` | `(W − 1 − c, r)` | `(r + 0.5) / (H − 1)` | `(c − 0.5) / (W − 1)` |
| 15 | Clockwise | `TileXY(x × MaxX, y × MaxY)` | `(r, c)` | `(r + 0.5) / (H − 1)` | `(c + 0.5) / (W − 1)` |

- The half-tile offsets aim at the middle of the intended tile, so rounding and OpenTTD's single-precision floats can't tip a town into the next tile.
- **Why OpenTTD 15 uses clockwise:** 15.x computes the counter-clockwise tile as `TileXY((1 − y × MaxX), …)`, a misplaced parenthesis that sends every town off the map. 16.0 fixes it. 15's clockwise formula is correct.
- **The same PNG works for both rotations.** Loading it clockwise instead of counter clockwise turns the map by 90° in OpenTTD; it doesn't mirror it. Only the import instructions change (see [Changes to the heightmap step](#changes-to-the-heightmap-step)).
- With clockwise rotation, OpenTTD's map is `H` tiles along X and `W` along Y, so the map size to choose is `H × W` (see [Import instructions](#import-instructions)).
- Positions are kept at least 12 tiles from every map edge, because OpenTTD refuses to found a town closer (`TownCanBePlacedHere`). So `12 ≤ c ≤ W − 13` and `12 ≤ r ≤ H − 13`, which also keeps `x` and `y` strictly between 0 and 1.

### What OpenTTD does with the file

- Towns are founded in file order. Each is founded small (`TSZ_SMALL`; a city starts with twice the houses) on its target tile. If that fails, OpenTTD tries every tile up to 16 tiles away. If all fail, it puts a sign with the town's name at the target and, at the end, reports how many towns it couldn't found.
- Founding fails on water, on a slope, on a non-empty tile, within 12 tiles of the map edge, and **within 20 tiles (Manhattan distance) of an existing town**.
- A name must be **shorter than 32 characters and unique**, or founding fails on every tile.
- After founding, each town is grown 10 houses at a time until it reaches its `population`, gives up after 10 failed attempts, or after 1,000 rounds.
- `city: true` towns grow twice as fast during the game.
- Loading a heightmap in the Scenario Editor creates no towns or industries, so the file starts from an empty map.
- The rotation used for the town positions is the current `heightmap_rotation` setting, which is **not saved** in scenarios or savegames. So the town file must be loaded right after the heightmap, before saving.

### Import instructions

Shown in the result panel, filled in with the real values, for the chosen version:

1. Put the heightmap (`.png`) and the town file (`.json`) in OpenTTD's `heightmap` folder.
2. From the main menu, open **Scenario Editor**.
3. In the toolbar's file menu, choose **Load heightmap** and pick the heightmap.
4. In the heightmap window, set:
   - **Map size:** `W × H` for OpenTTD 16, `H × W` for OpenTTD 15;
   - **Heightmap rotation:** **Counter clockwise** for 16, **Clockwise** for 15;
   - **Highest peak:** the recommended value from the heightmap step;

   then press **Generate**.
5. Open **Town Generation** from the toolbar (the town button), press **Load from file**, pick the town file, and press **Load Town Data**.
6. Do step 5 before saving: OpenTTD doesn't remember the rotation.
7. Add industries if you want them, save with **Save scenario**, and start it from the main menu with **Play Scenario**.

If OpenTTD reports towns it couldn't found, signs mark where they should have been. In low-lying regions such as the Netherlands, generating the heightmap with **Accurate coastlines** keeps polder towns on land.

## Pipeline

It runs in a Web Worker, like the heightmap, with progress and Cancel.

1. **Plan:** the tile grid (the heightmap's `mapGrid`) and the query pieces.
2. **Places:** download the box's settlements (see [Places](#places)).
3. **Size check:** count the buildings. If the download would be large, ask the player (see [User interface](#user-interface)).
4. **Buildings:** download building points piece by piece and add each to its map tile's counts. Or, if the player chose it, download land use instead (see [Land use instead of buildings](#land-use-instead-of-buildings)).
5. **Town tiles:** classify every map tile (see [Town tiles](#town-tiles)).
6. **Towns:** assign town tiles to places, add up populations, choose and order the towns, and compute positions (see [Choosing towns](#choosing-towns)).
7. **Write:** the JSON file, handed to the page for download.

## Places

**Source:** OSM `place=*`, on nodes, ways and relations (ways and relations use their centre). Only places inside the box count.

| `place=` | Becomes a town |
|---|---|
| `city` | Yes, with `city: true` |
| `town` | Yes |
| `village` | Only with "Include villages" |
| everything else (`hamlet`, `suburb`, `quarter`, `neighbourhood`, `isolated_dwelling`, `farm`, `locality`, …) | No. Their buildings still count towards the town they belong to. |

A place without any name is skipped. If a place is mapped both as a node and as an area with the same name, the node wins.

### Names

- **Native** (the default): `name`.
- **English** (the Towns option "English names"): `name:en`, else `int_name`, else `name:latin`, else `name`. `name:en` is on about 63% of cities, 49% of towns and 24% of villages; many of the rest are spelled the same in English.
- Names are cut to 31 characters (Unicode code points, as OpenTTD counts them), at a word boundary when one is within the last 8 characters, with no trailing space or punctuation.
- **Duplicates:** if two kept towns would have the same name, the less important ones get ` 2`, ` 3` and so on (cut further if needed to stay within 31 characters).
- With native names, a note in the result panel says that names in scripts other than Latin, Greek and Cyrillic need a font that has them (OpenTTD's **Fonts** settings), or they show as boxes.

## Town tiles

A map tile is part of a town if enough of its real buildings are town buildings. Each building counts in the tile that holds its centre point.

### Building kinds

From the `building=*` value:

| Kind | Values |
|---|---|
| **Town** | `house`, `detached`, `semidetached_house`, `terrace`, `bungalow`, `residential`, `apartments`, `dormitory`, `commercial`, `retail`, `supermarket`, `office`, `hotel`, `school`, `kindergarten`, `college`, `university`, `hospital`, `civic`, `public`, `government`, `townhall`, `train_station`, `church`, `chapel`, `cathedral`, `mosque`, `temple`, `synagogue`, `shrine` |
| **Not town** | `garage`, `garages`, `carport`, `shed`, `hut`, `cabin`, `roof`, `outbuilding`, `allotment_house`, `boathouse`, `houseboat`, `static_caravan`, `farm_auxiliary`, `barn`, `stable`, `cowshed`, `greenhouse`, `farm`, `construction`, `ruins`, `wall`, `bunker`, `container`, `tent`, `toilets`, `transformer_tower` |
| **Industry** | `industrial`, `warehouse`, `manufacture`, `service`, `hangar`, `depot`, `storage_tank`, `silo` |
| **Untyped** | `yes`, and any value not listed |

79% of OSM's buildings are untyped worldwide (much fewer in some countries; about a quarter in central Utrecht). An untyped building counts as a town building with the same probability as the typed buildings in its tile: the tile's share of town buildings among its typed buildings, or, if the tile has fewer than 5 typed buildings, the share across the whole box. So a tile of farm sheds doesn't turn into a town because the sheds are untyped, and a town mapped only with `building=yes` still counts.

### Is the tile a town tile?

A tile is a town tile if its town buildings reach **4 per hectare** of tile area (for example 26 on a 254 m tile, 2.6 on an 80 m tile; fractional counts from untyped buildings count). Low suburbs have 15–30 houses per hectare, so they pass easily; scattered farms don't.

### What kind of town tile?

Each town tile gets one of three densities, which stand for OpenTTD's house types in a temperate climate (`town_land.h`):

| Density | When | OpenTTD houses it stands for | Population per house tile |
|---|---|---|---|
| **Centre** | at least 15% of the tile's known-height town buildings are tall | offices, shops and offices, tall office blocks (85–220) | 150 |
| **Flats** | otherwise, at least 30% are mid-rise or tall, or the tile has 40 or more town buildings per hectare | small blocks of flats, flats (40–100) | 70 |
| **Houses** | otherwise | cottages, houses, town houses (12–30) | 18 |

- **Tall:** `building:levels` ≥ 6, or `height` ≥ 18 m.
- **Mid-rise:** `building:levels` 3–5, or `height` 9–18 m, or, with neither tag, a type that is usually mid-rise: `apartments`, `dormitory`, `terrace`, `commercial`, `retail`, `office`, `hotel`.
- "Known-height" town buildings are those that are tall, mid-rise, or typed as a town building. Untyped buildings without height tags don't vote.
- Only 6% of OSM buildings have `building:levels` and 4% `height`, which is why building types also count, and why dense tiles count as flats.

### Population

A town's target population is the sum over its town tiles of the tile's population per house tile, times **0.6**, the share of a town's tiles OpenTTD fills with houses rather than roads. Example: a town covering 120 tiles, 80 of houses, 30 of flats and 10 of centre, gets `0.6 × (80 × 18 + 30 × 70 + 10 × 150) = 3,024`.

The same town gets a bigger target on a map with smaller tiles, because it covers more tiles. That is intended: it matches how big the town looks on the map.

All constants in this section (4 per hectare, 5 typed buildings, the class thresholds, 18/70/150 and 0.6) are starting values, tuned against real regions in the plan's last phase.

## Choosing towns

1. **Clusters:** town tiles that touch (including diagonally) form clusters.
2. **Assigning tiles:** each tile in a cluster goes to the nearest kept-type place (city, town, and village if included) inside the same cluster. A cluster with no such place goes to the nearest one within 20 tiles of the cluster's nearest tile, measured from the place's tile; otherwise it is left out (an unnamed estate or an industrial park).
3. **Targets:** each place's population is the sum of its tiles (see [Population](#population)). A place with no town tiles (too small to fill a tile at this scale) gets population 0: OpenTTD still founds it at its smallest size.
4. **Order:** by population, largest first. Ties: cities before towns before villages, then by name, then by OSM id.
5. **Positions:** the place's own tile (where its `place` node is), moved inward to stay 12 tiles from every edge.
6. **Spacing:** walking down the order, a place is kept only if its position is at least 20 tiles (Manhattan distance) from every place kept before it. A place that is too close is dropped, and its population is added to the kept place nearest to it, which is growing into the same land anyway.
7. **City flag:** `place=city`.

The result panel says how many places were dropped for spacing.

## Land use instead of buildings

For boxes too large for buildings, the player can choose land use instead (see [User interface](#user-interface)). It is much lighter: a 16 km box around Utrecht holds 194,000 buildings but only 452 land-use areas.

- **Source:** `landuse=residential`, `commercial` and `retail` ways and multipolygon relations, with geometry.
- **Town tiles:** a tile whose centre lies inside a `residential` area is a **Houses** tile; inside `commercial` or `retail`, a **Flats** tile. Inside-tests use the even-odd rule over all of an area's member ways, so multipolygons don't need assembling.
- Everything after that is the same. The result is coarser: no centres, and towns are only as complete as their land-use mapping, which varies by country.

## Data sources

Everything comes from the **Overpass API** (`https://overpass-api.de/api/interpreter`), with the same retries, busy handling and messages as coastlines (3 attempts, waiting 2 s and 4 s; "busy" after three busy answers). OSM data is ODbL.

| Query | Form | Size |
|---|---|---|
| Places | `nwr["place"~"^(city\|town\|village)$"](S,W,N,E); out tags center;` | Small (hundreds of places) |
| Size check | One request with an `out count;` per piece | Tiny, but counting can take a while |
| Buildings | `[out:csv(::lat,::lon,building,"building:levels",height;false;"\t")]; way["building"](S,W,N,E); out center;` per piece | About **30 bytes per building** (measured: 13,361 buildings in central Utrecht in 400 KB) |
| Land use | `nwr["landuse"~"^(residential\|commercial\|retail)$"](S,W,N,E); out geom;` per piece | Much smaller than buildings |

- **Pieces:** the box is split into pieces of at most 0.5° × 0.5°, split at 180° like coastlines. A piece whose count is over 1 million buildings is split into four, repeatedly. Empty pieces aren't downloaded. Pieces download one at a time and are added to the tile counts and dropped before the next.
- **Size check and threshold:** the count gives the download size at 30 bytes per building. Above **100 MB** (about 3.3 million buildings) the player is asked first. A typical town or city box stays well below; a 1024-tile map of the whole Netherlands (about 10 million buildings, about 300 MB) doesn't.
- **Buildings mapped as relations** (multipolygons, about 0.2% of buildings) are left out; nodes tagged `building` are left out too. Neither changes a tile's class noticeably.
- **Attribution:** "Town data © OpenStreetMap contributors, ODbL", in the result panel.

## User interface

- **The version buttons:** the Generate menu has two buttons, **OpenTTD 15** and **OpenTTD 16**, as a choice between the two (one is always selected). It applies to everything in the menu: the town file's positions and the heightmap's import instructions. The default is **OpenTTD 15**, the current release. The choice is kept in the URL (`ottd=15` or `ottd=16`) like the other settings.
- **Names:** a new option under Cities and towns in Features, **English names**, off by default (native names). Kept in the URL with the other options.
- **Generate town JSON** is enabled only while Cities and towns is on, with the hint "turn on Cities and towns in Features" otherwise.
- **Progress:** the same panel as the heightmap, with the stages "Finding towns", "Counting buildings", "Downloading buildings: 3 of 12 pieces" (or land use), "Measuring towns" and "Writing the file". Retries and the busy message are shown as for coastlines.
- **Large box:** when the size check is over the threshold, the panel says so, for example "This area has about 10 million buildings. Downloading them needs about 300 MB from OpenStreetMap and may take a long time." and offers **Download buildings**, **Use land use instead** (faster, coarser) and **Cancel**.
- **Result:** the panel lists the number of towns, the ten largest with their populations, how many places were dropped for spacing, the file name with **Download again**, the import instructions for the chosen version, and the attribution. The file downloads automatically, as the heightmap does.
- **Nothing found:** a box with no cities or towns (or villages, if included) says so and downloads nothing, suggesting "Include villages".

## Changes to the heightmap step

The version buttons affect the heightmap too, so a heightmap and town file made with the same choice go together:

- Its import instructions use the version's rotation: **Counter clockwise** for 16, **Clockwise** for 15, and for 15 the map size `H × W`.
- The void-edge note follows the rotation: with clockwise loading, OpenTTD makes the image's **north row and west column** void (counter clockwise: north row and east column).
- The recommended Highest peak simulates OpenTTD's slope fixing in the version's rotation.
- The PNG itself is the same for both versions.

## Out of scope

- Roads between towns, industries, and any other feature. Those belong to the scenario.
- Using the heightmap to move towns off water or slopes. OpenTTD's own 16-tile search does that, and signs mark the rest.
- Wikidata labels or transliteration beyond OSM's own name tags.
- Climates other than temperate for the population figures. Sub-arctic and sub-tropical house populations are similar; the constants are tuned on temperate.

## Open questions

- **Tuning:** the town-tile threshold, the class thresholds and the populations per house tile, against real regions in OpenTTD 15 and 16, including whether OpenTTD actually reaches the targets.
- **Counting speed:** whether `out count` on buildings is fast enough for large boxes, or the size check should estimate from fewer, smaller counts.
- **Once OpenTTD 16 is released:** whether to keep the version buttons and which version to default to.
- **Still to confirm in-game:** the positions in both rotations, the clockwise map size, and that the PNG loaded clockwise is turned, not mirrored.
