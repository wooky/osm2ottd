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
- **File name:** the heightmap's name with a suffix: `osm2ottd-<w>x<h>-<lat>_<lng>-towns.json`, for example `osm2ottd-1024x1024-52.250_5.300-towns.json`. (While OpenTTD 15 was supported the name ended in `-towns-ottd15.json` or `-towns-ottd16.json`.)
- **Determinism:** the same request gives the same file, byte for byte, as long as the OSM data hasn't changed.

### Positions and rotation

OpenTTD reads `x` and `y` as proportions of the map's largest tile coordinates (`MaxX = SizeX − 1`, `MaxY = SizeY − 1`) and converts them to a tile by rounding down. `x` follows the heightmap's **rows** (north to south) and `y` its **columns** (west to east). The heightmap is loaded **counter clockwise**, where OpenTTD 16 founds a town at `TileXY((1 − y) × MaxX, x × MaxY)`. A town at heightmap pixel (column `c`, row `r`), on a `W × H` map, is aimed at tile `(W − 1 − c, r)` with:

- `x = (r + 0.5) / (H − 1)`
- `y = (c − 0.5) / (W − 1)`

- At other orientations (see the frontend spec's "Orientation") the town's grid cell becomes tile (`tx`, `ty`) by `cellToTile` on a `SizeX × SizeY` map, and in general `x = (ty + 0.5) / (SizeY − 1)`, `y = (SizeX − 1.5 − tx) / (SizeX − 1)`, which is the above at orientation 0 (`townCoordinates`). The heightmap made with the same orientation matches it, and the panel gives OpenTTD's map size.
- The half-tile offsets aim at the middle of the intended tile, so rounding and OpenTTD's single-precision floats can't tip a town into the next tile.
- **Only OpenTTD 16 is supported** (since its release in December 2026). Before, the app also made files for OpenTTD 15, loaded clockwise (`TileXY(x × MaxX, y × MaxY)`, so `y = (c + 0.5) / (W − 1)` and the map size `H × W`), because 15.x computes the counter-clockwise tile as `TileXY((1 − y × MaxX), …)`, a misplaced parenthesis. `1 − y × MaxX` is negative, and converting a negative float to an unsigned integer is undefined in C++, so the result depends on the build. Emulated with the game's arithmetic: on x86 builds the value wraps around into the previous row, putting every town at X + 3, Y − 1 from its target tile; on ARM builds (Apple Silicon Macs) it becomes 0, piling every town onto the map's X = 0 edge. Either way the positions are wrong, and undefined behaviour can't be compensated for reliably. 16.0 fixes it. 15's clockwise formula is correct.
- Positions are kept at least 12 tiles from every map edge, because OpenTTD refuses to found a town closer (`TownCanBePlacedHere`). So `12 ≤ c ≤ W − 13` and `12 ≤ r ≤ H − 13`, which also keeps `x` and `y` strictly between 0 and 1.

### What OpenTTD does with the file

- Towns are founded in file order. Each is founded small (`TSZ_SMALL`; a city starts with twice the houses) on its target tile. If that fails, OpenTTD tries every tile up to 16 tiles away (`SpiralTileSequence(target, 16, 0, 0)`, a radius, not the one-argument form's diameter). If all fail, it puts a sign with the town's name at the target and, at the end, reports how many towns it couldn't found.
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
   - **Map size:** `W × H`;
   - **Heightmap rotation:** **Counter clockwise**;
   - **Highest peak:** the recommended value from the heightmap step;

   then press **Generate**.
5. Open **Town Generation** from the toolbar (the town button), press **Load from file**, pick the town file, and press **Load Town Data**.
6. Do step 5 before saving: OpenTTD doesn't remember the rotation.
7. Add industries if you want them, save with **Save scenario**, and start it from the main menu with **Play Scenario**.

If OpenTTD reports towns it couldn't found, signs mark where they should have been. In low-lying regions such as the Netherlands, generating the heightmap with **Accurate coastlines** keeps polder towns on land.

## Pipeline

It runs in a Web Worker, like the heightmap, with progress and Cancel.

1. **Plan:** the tile grid (the heightmap's `mapGrid`) and the cells of the download cache that cover it (see [../caching/spec.md](../caching/spec.md)).
2. **Places:** download the box's settlements (see [Places](#places)).
3. **Size check:** count the buildings. If the download would be large, ask the player (see [User interface](#user-interface)).
4. **Buildings:** download building points cell by cell and add each to its map tile's counts. Or, if the player chose it, download land use instead, or skip this step for places only (see [Lighter alternatives for large boxes](#lighter-alternatives-for-large-boxes)).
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

A place without any name is skipped. If a place is mapped both as a node and as an area (way or relation) with the same type and name, and their centres are within 20 km, the node wins; farther apart they are two places that share a name. Places outside the box are dropped; in a box across the antimeridian, longitudes are unwrapped to match the box.

### Names

- **Native** (the default): `name`. A place with no `name` but one of the keys below uses that instead of being skipped.
- **English** (the Towns option "English names"): `name:en`, else `int_name`, else `name:latin`, else `name`. `name:en` is on about 63% of cities, 49% of towns and 24% of villages; many of the rest are spelled the same in English.
- Names are cut to 31 characters (Unicode code points, as OpenTTD counts them), at a word boundary when one is within the last 8 characters, with no trailing space or punctuation. Names that already fit are kept as they are, punctuation included.
- **Duplicates:** if two kept towns would have the same name, the less important ones get ` 2`, ` 3` and so on (cut further if needed to stay within 31 characters).
- When a town's name has letters outside the Latin, Greek and Cyrillic scripts, a note in the result panel says such names need a font that has them (OpenTTD's **Fonts** settings), or they show as boxes.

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

79% of OSM's buildings are untyped worldwide (fewer in some countries: about a quarter in central Utrecht, 54% around Düsseldorf and the Ruhr, where 14% are garages and 14% have `building:levels` or `height`). An untyped building counts as a town building with the same probability as the typed buildings in its tile: the tile's share of town buildings among its typed buildings, or, if the tile has fewer than 5 typed buildings, the share across the whole box. So a tile of farm sheds doesn't turn into a town because the sheds are untyped, and a town mapped only with `building=yes` still counts. If nothing in the box is typed, every untyped building counts. An untyped building tagged mid-rise or tall (see below) counts as a town building outright: three storeys or more is almost always housing, shops or offices.

### Is the tile a town tile?

A tile is a town tile if its town buildings reach **4 per hectare** of tile area (for example 26 on a 254 m tile, 2.6 on an 80 m tile; fractional counts from untyped buildings count). Low suburbs have 15–30 houses per hectare, so they pass easily; scattered farms don't.

**Small tiles** are measured over a neighbourhood about **100 m** across: a square of tiles centred on the tile (3 × 3 at 39 m, 5 × 5 at 20 m, 7 × 7 at 15 m; tiles of about 70 m and more are measured alone). Every count and rule in this section then applies to the neighbourhood's buildings and area. Without it, a tile smaller than the gaps between buildings is a town tile only if a building's centre happens to fall on it: on the sample regions at 2048 tiles (15–20 m), towns broke into specks (the Netherlands box went from 18% town tiles at 156 m to 9%, Cluj-Napoca and Hong Kong to 1%), one untyped building on a 15 m tile made it "44 per hectare" and so flats, and Utrecht came out smaller than Zeist. With the neighbourhood, the share of town tiles and the mix of densities stay within a point or two from 256 to 2048 tiles.

### What kind of town tile?

Each town tile gets one of three densities, which stand for OpenTTD's house types in a temperate climate (`town_land.h`):

| Density | When | OpenTTD houses it stands for | Population per house tile |
|---|---|---|---|
| **Centre** | at least 15% of the tile's known-height town buildings are tall | offices, shops and offices, tall office blocks (85–220) | 150 |
| **Flats** | otherwise, at least 30% are mid-rise or tall, or, when fewer than half of the tile's town buildings have a known height, it has 40 or more town buildings per hectare | small blocks of flats, flats (40–100) | 70 |
| **Houses** | otherwise | cottages, houses, town houses (12–30) | 18 |

- **Tall:** `building:levels` ≥ 6, or `height` ≥ 18 m.
- **Mid-rise:** `building:levels` 3–5, or `height` 9–18 m, or, with neither tag, a type that is usually mid-rise: `apartments`, `dormitory`, `terrace`, `commercial`, `retail`, `office`, `hotel`.
- "Known-height" town buildings are those that are tall, mid-rise, or typed as a town building. Untyped buildings without height tags don't vote.
- Only 6% of OSM buildings have `building:levels` and 4% `height`, which is why building types also count, and why dense tiles count as flats when little is known about their heights. Where types and heights are known they decide: terraced houses mapped one building per dwelling (as the Dutch building register does) reach 40–80 per hectare but are still houses. In Utrecht's 1920s Tuindorp the density rule alone made most tiles flats.
- `building:levels` and `height` must be plain non-negative numbers (`height` may end in `m`); anything else counts as a missing tag.

### Population

A town's target population is the sum over its town tiles of the tile's population per house tile, times **0.6**, the share of a town's tiles OpenTTD fills with houses rather than roads. Example: a town covering 120 tiles, 80 of houses, 30 of flats and 10 of centre, gets `0.6 × (80 × 18 + 30 × 70 + 10 × 150) = 3,024`.

The same town gets a bigger target on a map with smaller tiles, because it covers more tiles. That is intended: it matches how big the town looks on the map.

All constants in this section (4 per hectare, 5 typed buildings, the class thresholds, 18/70/150 and 0.6) are starting values, tuned against real regions in the plan's last phase. The distances in [Choosing towns](#choosing-towns) (1 km and 3 km) are tuned in the plan's Phase 10.

## Choosing towns

1. **Clusters:** town tiles that touch (including diagonally) form clusters.
2. **Assigning tiles:** each tile in a cluster goes to the nearest kept-type place (city, town, and village if included) in the same cluster. Distances run between tile centres, from the place's own tile; ties go to the place first in the tie-break order of step 4.
   - **A place's cluster:** the cluster its own tile is in. When its tile isn't a town tile (the `place` node is on a road, a square, a park or the Strip), the cluster of the nearest town tile within **1 km** (`SNAP_METRES`), measured between tile centres, ties going to the lower tile index. Only the cluster changes: distances still run from the place's own tile, and the town is still founded there (step 5).
   - **A cluster with no place** goes to the nearest place within **3 km** (`ORPHAN_CLUSTER_METRES`) of any of its tiles, measured from the place's tile; otherwise it is left out (an unnamed estate or an industrial park far from any town). Every place counts here, whatever its own cluster.
   - Both distances are in metres and turned into tiles for the map (at least one tile), so they mean the same land at every map size.

   **Why (December 2026):** the first rule joined a place to a cluster only through its own tile, and gave orphan clusters to places within 20 tiles. Around Las Vegas 9 of the 10 places' nodes are not on town tiles at any size, and the valley, cut by wide arterials, parking and commercial strips, falls into 650 clusters at 256 tiles and 6,500 at 2048. Twenty tiles are 3 km at 256 but 400 m at 2048, so at 2048 only about 30,000 of 700,000 town tiles had a town, and the towns' sizes followed which clusters happened to lie near their nodes: Winchester 132,755, Las Vegas 11,160, North Las Vegas 0. The 3 km keeps what 20 tiles meant at 256 tiles of about 150 m, where the rule was tuned. On the samples (plan, Phase 10) the share of town tiles with a town now holds across sizes (Utrecht 75–77%, Las Vegas 38% at 1024 and 2048), and every Las Vegas place gets land; the order of Las Vegas's towns still follows where their nodes stand, not their real areas.
3. **Targets:** each place's population is the sum of its tiles (see [Population](#population)). A place with no town tiles (too small to fill a tile at this scale) gets population 0: OpenTTD still founds it at its smallest size.
4. **Order:** by population, largest first. Ties: cities before towns before villages, then by name, then by OSM id.
5. **Positions:** the place's own tile (where its `place` node is), moved inward to stay 12 tiles from every edge.
6. **Spacing:** walking down the order, a place is kept only if its position is at least 20 tiles (Manhattan distance) from every place kept before it. A place that is too close is dropped, and its population is added to the kept place nearest to it, which is growing into the same land anyway. Nearest is by Manhattan distance, ties going to the town kept first. The kept towns are then ordered again by their merged populations, with the same tie-breaks, and that is the file's order (and the order in which duplicate names get their numbers).
7. **City flag:** `place=city`.

The result panel says how many places were dropped for spacing.

## Lighter alternatives for large boxes

For boxes too large for buildings, the player can choose one of two lighter ways instead (see [User interface](#user-interface)).

### Land use

Land use instead of buildings. It has far fewer elements (a 16 km box around Utrecht holds 194,000 buildings but only 452 land-use areas), but each area carries its full outline, so in bytes it saves less than that suggests: in the densest 0.5° piece measured (Düsseldorf and the Ruhr), land use was 18.5 MB against 34.4 MB for buildings, about half.

- **Source:** `landuse=residential`, `commercial` and `retail` ways and multipolygon relations, with geometry.
- **Town tiles:** a tile whose centre lies inside a `residential` area is a **Houses** tile; inside `commercial` or `retail`, a **Flats** tile. Where areas overlap, flats win. Inside-tests use the even-odd rule over all of an area's member ways, so multipolygons don't need assembling. A way whose ends differ is closed; of relations only `type=multipolygon` counts.
- Everything after that is the same. The result is coarser: no centres, and towns are only as complete as their land-use mapping, which varies by country.

### Places only

No buildings and no land use: the towns come from the places query alone (1.3 MB for the Netherlands box), every one with population 0, so OpenTTD founds each at its smallest size and the player grows them in the Scenario Editor if wanted.

- Choosing towns works without town tiles: order by type (cities, then towns, then villages), then by name and OSM id; the same edge clamp and 20-tile spacing, with dropped places simply left out; `city` from `place=city`.
- The result panel says that the towns have no sizes, and how to grow them in the Scenario Editor (Town Generation → **Expand all towns**, or a town's **Expand** button).

## Data sources

Everything comes from the **Overpass API**, with the same servers, retries, cache, busy handling and messages as coastlines (see the heightmap spec's "Overpass servers": a failure moves on to the next public instance, and only after all have failed does it wait 2 s, then 4 s). A request whose answer is cut short (see below) is downloaded again from the next server. OSM data is ODbL.

| Query | Form | Size |
|---|---|---|
| Places | `nwr["place"~"^(city\|town\|village)$"](S,W,N,E); out tags center;` per cell, villages always (dropped later without "Include villages"), so the same cells serve either choice | Small: 3,199 places (53 cities, 434 towns, 2,712 villages) in 1.3 MB for the Netherlands box below; 39 were relations and 3 ways |
| Size check | One request with an `out count;` per cell not yet cached, for buildings and for land use | Tiny. 40 pieces counted in 67 s. A single count over the whole box ran out of memory on the server (2 GB), so counts must be per piece |
| Buildings | `[out:csv(::lat,::lon,building,"building:levels",height;false;"\t")]; way["building"](S,W,N,E); out center;` per cell | About **30 bytes per building** (measured: 29.3 bytes over 1,175,003 buildings, 34.4 MB in 44 s, without timing out) |
| Land use | `wr["landuse"~"^(residential\|commercial\|retail)$"](S,W,N,E); out geom;` per cell (ways and relations only: a land-use node has no area) | About **1.6 KB per area** (measured: 11,578 areas in 18.5 MB), about half the bytes of buildings in a dense 0.5° piece |

- **Cells:** every download asks for the fixed world cells of the download cache that cover the box ([../caching/spec.md](../caching/spec.md)): at most 0.5° for buildings and land use, 1° for places, smaller for small boxes. Cells the cache holds aren't downloaded or counted. A building cell whose count is over 1 million buildings is downloaded as its four children, repeatedly, down to 1/128°. Empty cells aren't downloaded. Up to 16 cells go in a request, each closed by an `out count`, and each cell is added to the tile counts and dropped before the next.
- **Counting:** places come first, then the counts, 80 to a request (a building count and a land-use count per cell), only for cells not cached; counts are cached too. With no place to make a town of, nothing is counted.
- **Borders between cells:** Overpass returns every building that touches a cell, so one across a border arrives with both cells. Each cell counts only the buildings whose centre lies in it (latitude in [south, north), longitude in [west, east)), and only those on the map count at all. A place in more than one cell is kept once.
- **Cut-off answers:** each cell's answer must hold as many elements as its `out count` says, or the request fails and the next server is tried. JSON answers (places, counts, land use) also fail on an error remark, as coastlines do.
- **Size check and threshold:** the count gives the download size at 30 bytes per building. Above **100 MB** (about 3.3 million buildings) the player is asked first. A typical town or city box stays well below. Measured (December 2026): the Netherlands box (3.4–7.2° E, 51.1–53.4° N, which also takes in the Ruhr) has 15.9 million buildings, about 477 MB, in 36 non-empty 0.5° pieces, 3 of them over 1 million; the western Norway fjord box has 471,000, about 14 MB.
- **Buildings mapped as relations** (multipolygons, about 0.2% of buildings) are left out; nodes tagged `building` are left out too. Neither changes a tile's class noticeably.
- **Attribution:** "Town data © OpenStreetMap contributors, ODbL", in the result panel.

## User interface

- **No version choice:** until OpenTTD 16's release the Generate menu had two buttons, **OpenTTD 15** and **OpenTTD 16**, kept in the URL as `ottd=`. They are gone; an old link's `ottd=` is ignored.
- **Names:** a new option under Cities and towns in Features (now in the Scenario settings menu), **English names**, off by default (native names). Kept in the URL with the other options.
- **Generate town JSON** is enabled only while Cities and towns is on, with the hint "turn on Cities and towns in Scenario settings" otherwise.
- **Progress:** the same panel as the heightmap, with the stages "Finding towns", "Counting buildings", "Downloading buildings: 3 of 12 requests, 1.2 of 4 MB" (or land use; places only skips it), with what came from the download cache under it, "Measuring towns" and "Writing the file". Retries and the busy message are shown as for coastlines.
- **Large box:** when the size check is over the threshold, the panel says so, with the size of each way, and offers four choices. For example: "This area has about 16 million buildings. Downloading them needs about 480 MB from OpenStreetMap and may take a long time."
  - **Download buildings** (about 480 MB): towns sized from their buildings, as for smaller boxes.
  - **Use land use** (about 250 MB): towns sized from land-use areas; coarser, no centres.
  - **Places only** (already downloaded): the towns at their real positions, all founded at the smallest size.
  - **Cancel.**
  The land-use size comes from the size check's land-use counts at 1.6 KB per area.
- **Result:** the panel lists the number of towns, the ten largest with their populations, how many places were dropped for spacing, the file name with **Download again**, the import instructions, and the attribution. The file downloads automatically, as the heightmap does.
- **Nothing found:** a box with no cities or towns (or villages, if included) says so and downloads nothing, suggesting "Include villages".

## Changes to the heightmap step

None now. While OpenTTD 15 was supported, the version buttons switched the heightmap's import instructions, void-edge note and Highest peak simulation to the clockwise rotation as well, so that a heightmap and town file made with the same choice went together. With only OpenTTD 16, both use counter clockwise, as the heightmap step always did.

## Out of scope

- Roads between towns, industries, and any other feature. Those belong to the scenario.
- Using the heightmap to move towns off water or slopes. OpenTTD's own 16-tile search does that, and signs mark the rest.
- Wikidata labels or transliteration beyond OSM's own name tags.
- Climates other than temperate for the population figures. Sub-arctic and sub-tropical house populations are similar; the constants are tuned on temperate.

## Open questions

- **Targets OpenTTD can't reach:** a town's target grows with its tiles, as intended, but `LoadTownData` grows a town at most 1,000 rounds of 10 houses, and its own comment puts the result at about 4,900 houses on a flat map with a 3 × 3 grid (2,800 with better roads). On the sample regions the largest targets pass that well before 2048 tiles: Utrecht 21,000 at 256 tiles (156 m), 234,000 at 1024, 737,000 at 2048; Cluj-Napoca 1.3 million at 2048. Such towns stop at OpenTTD's limit after the full 1,000 rounds, which also makes loading slow. Whether to cap targets at what OpenTTD reaches, and at what value, needs the in-game measurement.

- **Tuning:** the town-tile threshold, the class thresholds and the populations per house tile, against real regions in OpenTTD 16, including whether OpenTTD actually reaches the targets.
- **Still to confirm in-game:** the positions in OpenTTD 16. The Phase 1 test pack meant for this (`dev/openttd-tests/towns/`) is not in the repository; the Phase 9 sample files (`npm run samples`) can stand in for it. The positions are already confirmed by emulating OpenTTD's arithmetic.
