# Heightmap Spec

## Purpose

This step turns a `GenerateRequest` (see `src/generate/request.ts`) into a greyscale image that OpenTTD can import as a heightmap. It also tells the player which OpenTTD settings to use when importing. It runs entirely in the browser and replaces the Generate stub. See [intent.md](intent.md) for why it exists.

## Input

The step uses only these fields of `GenerateRequest`:

| Field | Use |
|---|---|
| `bounds` | Area to cover. West is in [-180, 180). East may pass 180, for a box across the antimeridian. |
| `projection` | Always `EPSG:3857`. Tile columns and rows are equal steps in Web Mercator, not in latitude. |
| `map.width`, `map.height` | Image size in pixels (one pixel per tile). |
| `accurateCoastlines` | How sea and land are decided: from OSM coastlines (`true`) or from elevation alone (`false`, the default). See [Sea and land](#sea-and-land). |

`features` is ignored, including Water. Features are used only when building scenarios, so the same box and map size always give the same terrain. (The full request, features included, is still recorded in the metadata.)

## Output

### The image

- **Format:** PNG, 8-bit greyscale, one channel, no alpha. This is the highest depth OpenTTD's loader keeps: it reduces 16-bit PNGs to 8 bits and drops alpha on load.
- **Size:** exactly OpenTTD's map size: `map.width` × `map.height` pixels, or `map.height` × `map.width` when the orientation is turned 1 or 3 quarters. OpenTTD maps an image of the same size as the map one pixel to one tile, with no rescaling or padding.
- **Orientation:** at the default orientation (0), an ordinary north-up raster: row 0 is the north edge of the box and column 0 is the west edge. At other orientations the image is that raster turned so that OpenTTD's counter-clockwise import puts x and y where the box's arrows point (pixel (`c'`, `r'`) becomes tile (`W' − 1 − c'`, `r'`) on a `W' × H'` image; `orientImage` in `src/geo/orientation.ts`, see the frontend spec's "Orientation"). The elevation, sea and land are computed on the north-up grid and the image is turned last.
- **Pixel values:**
  - `0` means sea. OpenTTD treats grey 0 as sea level.
  - `1`–`255` mean land, rising with elevation. OpenTTD maps grey `g ≥ 1` to height `1 + (g − 1) × H / 255` (integer division), where `H` is the **Highest peak** setting chosen at import. `H` ranges from 1 to 255 and defaults to 30. If the player has set a fixed maximum map height, `H` can't go above it.
- **Metadata:** PNG text chunks record the full `GenerateRequest` as JSON, the elevation and coastline data attribution, and the app version. A heightmap can then always be traced back to the selection that made it.
- **Determinism:** the same request and the same source data give byte-identical files. The encoder settings are fixed and nothing depends on time or randomness.
- **File name:** `osm2ottd-<width>x<height>-<lat>_<lng>.png`, using the box center rounded to 3 decimals, with `-turn<q>` added for an orientation `q` other than 0. For example: `osm2ottd-512x256-51.800_4.625.png`, or `osm2ottd-512x256-51.800_4.625-turn1.png`.

### Import instructions

When the file is ready, the result panel shows the exact OpenTTD steps:

1. Put the file in OpenTTD's `heightmap` folder:
   - Windows: `Documents\OpenTTD\heightmap`
   - macOS: `~/Documents/OpenTTD/heightmap`
   - Linux: `~/.local/share/openttd/heightmap`
2. In OpenTTD, choose **Play Heightmap** and select the file.
3. Set:
   - **Map size:** the image's size: X = `map.width`, Y = `map.height` at orientations 0 and 2, swapped at 1 and 3.
   - **Heightmap rotation:** Counter clockwise (OpenTTD's default), which makes the image's width map X. Until OpenTTD 16 was released (December 2026) the app also offered OpenTTD 15, loaded clockwise because 15.x places loaded towns wrongly on counter-clockwise maps; that choice is gone, and only OpenTTD 16 is supported.
   - **Highest peak:** the recommended value `H` (see [Height mapping](#height-mapping)), with a one-line explanation of what it controls.

   These are the labels in OpenTTD 15.3, unchanged in 16. The heightmap dialog has no map-edge choice; edges are decided as described under [Sea and land](#sea-and-land).

The panel also shows the data attribution and a **Download again** button.

## Pipeline

The pipeline runs in a Web Worker, so the page stays responsive. Each stage reports progress, and the whole run can be cancelled, which aborts any requests still in flight.

1. **Plan:** choose the elevation zoom level and list the elevation tiles that cover the box.
2. **Fetch:** download the elevation tiles, and the coastline data if accurate coastlines are on (see [Data sources](#data-sources)). Elevation tiles download a few at a time, with retries. Coastline queries run first, one at a time, after a size check that may ask the player first (see [Coastline queries](#data-sources)). With accurate coastlines off, nothing is fetched from Overpass.
3. **Decode:** turn elevation tiles into metres.
4. **Resample:** compute one elevation per map tile.
5. **Classify:** mark each map tile as sea or land.
6. **Map heights:** turn elevations into grey values 1–255 for land and 0 for sea, and compute the recommended `H`.
7. **Encode:** write the PNG with its metadata, then hand it to the page for download.

### Elevation zoom and resampling

- **Zoom level:** the elevation zoom is the lowest one whose pixels are no larger than one map tile, capped at the source's maximum zoom (15 for Terrarium tiles).
  - Map tiles and elevation pixels are both equal steps in Web Mercator, so this is one calculation for the whole box. It doesn't vary with latitude.
  - It also limits the download. An elevation pixel is between half a tile and a whole tile wide, depending on the box's size. So a map needs between (W/256 + 1) × (H/256 + 1) and (2W/256 + 1) × (2H/256 + 1) source tiles: 289 to 1,089 for 4096×4096, roughly 30–100 MB of Terrarium PNGs.
  - At the zoom cap, the cover is grown by one source pixel on every side, so bilinear sampling near the box edge has neighbours.
- **When a map tile covers several elevation pixels,** its elevation is their mean.
- **When an elevation pixel is larger than a map tile** (the zoom cap was reached), use bilinear interpolation at the tile's center, so small boxes come out smooth instead of blocky.
- **Antimeridian:** tile column indices wrap modulo 2^zoom, so a box across the antimeridian fetches tiles from both sides.
- **Missing data:** a tile that fails after its retries fails the whole run, with a message naming the problem. The step never produces a heightmap with holes. A source "no data" value is treated as sea if the coastline data says sea, and otherwise as the nearest valid elevation.

## Sea and land

OpenTTD makes grey 0 sea, so sea and land must be decided before heights are assigned. The player chooses how, with the **Accurate coastlines** setting:

- **Off (the default): elevation only.** A map tile is sea if its elevation is at or below 0 m. Nothing is downloaded besides elevation, so it's fast and never waits on Overpass. But elevation alone gets some places wrong:
  - Land below sea level, as in Dutch polders or around the Dead Sea, has elevation ≤ 0 and becomes sea.
  - The Terrarium sources fill some lakes with 0, the same as the sea, so those become sea too.
  - Low, flat shores are fuzzy at the resampled resolution.
- **On: OSM coastlines.** A map tile is sea if OSM coastline data puts its center in the sea. Everything else is land. See [Classifying from coastlines](#classifying-from-coastlines). This is right for the places above, but the coastline download can be slow and large, and depends on a server that is often busy.

Rules in both modes:

- **Sea tiles get grey 0. Land tiles get at least 1,** whatever their elevation, so land never floods.
- **Lakes and rivers stay land** at their surface elevation. A heightmap can only show water at sea level. Drawing lakes and rivers is a job for the Water feature in scenarios.
- **The sea is always written as 0.** The Water feature doesn't change this.

### Classifying from coastlines

OSM draws every coastline (`natural=coastline`) with **land on its left and sea on its right**. The Caspian Sea is mapped as coastline; other lakes are not. So a tile center's side can be read from a nearby coastline crossing. Ocean polygons never need to be assembled.

1. **Crossings along rows:** project all coastline segments into map-tile coordinates. For each row of tile centers, find where segments cross it. A segment heading north has land to its west and sea to its east; a segment heading south is the reverse. Each tile center takes the side given by the nearest crossing to its west, or, if there is none, the nearest crossing to its east.
2. **Crossings along columns:** a row with no crossings is all sea or all land. Its tiles take their side from crossings along their column instead (a segment heading east has land to its north).
3. **Remaining tiles:** a row with no crossings is uniform, and so is a column with none. A tile left over takes the side of any tile already classified in its row or its column.
4. **No crossings at all:** the whole box is one side, chosen in this order:
   - **Land** if the box's mean elevation is above 0 m. This covers almost every inland box, at no extra cost.
   - Otherwise, **the side of the nearest coastline:** query coastlines within 20 km of the box center, then 200 km. The center takes the side of the nearest segment. This gets polder interiors and the Dead Sea basin (land) and the middle of the North Sea (sea) right.
   - Otherwise (no coastline within 200 km) **sea** if the elevation at the center is below −200 m, else land.

OSM coastline errors only affect the tiles near them. Islands smaller than a tile may be missed.

### Map edges

**Map edges** (from OpenTTD 15.3's source, `GreyscaleToMapHeights`):

- **With free-form edges on** (OpenTTD's default), tiles with map X = 0 or Y = 0 become void. With counter-clockwise rotation, image pixel (column `c`, row `r`) becomes tile (`W − 1 − c`, `r`). So the player loses the image's **north row and east column**. On screen these are the map's north-west and north-east edges. On the world map they are the two box edges away from the most positive corner: north and east at orientation 0, south and east at 1, south and west at 2, north and west at 3, and the panel names them.
- **With free-form edges off** (left over if the player last generated a random map with "all water" edges), the two outermost tiles on every side become sea instead.
- After loading, OpenTTD turns free-form edges off for the game if every map edge is flat sea, which gives infinite water.
- The import instructions mention the lost row and column. The image is not padded to avoid it, because that would break one pixel per tile.

## Height mapping

The app chooses the height range. The player can't adjust it (see the intent).

- **Grey values use the full range for land.** The lowest land elevation in the box maps to grey 1 and the highest to 255, linearly. This keeps as much detail as 8 bits allow. How tall the terrain actually is in-game is set by `H` at import, not by the grey values.
- **The recommended `H` sets the steepness.** After import, OpenTTD's `FixSlopes` lowers every tile that stands 2 or more levels above a neighbour to 1 above it, scanning the map once from the north corner and once back. A little of this is harmless. When much of the land is lowered, steep terrain turns into straight ramps and streaks along the scan direction, and peaks are cut down. So `H` is chosen by simulating the import:
  - **The rule:** the highest `H` at which `FixSlopes` lowers at most **10%** of the land tiles. The app runs OpenTTD's import (height formula, counter-clockwise rotation and `FixSlopes`, as in 15.3's `heightmap.cpp`) on the finished image and bisects over `H`.
  - **Upper limit: twice true scale.** An OpenTTD height level is half a tile's width, so true scale is `2 × relief / metres per tile` levels. `H` never goes above twice that, so gentle terrain, where slope fixing has nothing to trim, isn't exaggerated into hills.
  - **Floor: 16,** so flat regions don't come out as one plane. The floor wins even when terrain is too steep for it (for example the Alps on a 256-tile map, where 16 already trims 8%).
  - The value is clamped to OpenTTD's limit of 255.
  - Why a share of trimmed tiles, not a fixed exaggeration: how much `H` the terrain can take depends on its slopes at the map's resolution, not on its relief. The same Alps box can take `H` 16 at 256 tiles, 49 at 1024 and 89 at 2048, while its relief is the same. See the measurements below.
- **Smoothing:** no smoothing is applied beyond the resampling above. OpenTTD's own slope fixing handles the rest.

### Tuning measurements (December 2026)

Square boxes, generated by the real pipeline from Terrarium data (elevation only), then imported in a simulation of OpenTTD 15.3 (`FixSlopes` included). "Trimmed" is the share of land tiles `FixSlopes` lowers; "flat" is the share of land tiles whose four corners are level.

| Region (box width) | Map | m per tile | Old rule (2 × true scale) | New `H` | Trimmed | Flat |
|---|---|---|---|---|---|---|
| Netherlands (260 km) | 256 | 1,015 | 16 | 16 | 2% | 69% |
| Netherlands | 1024 | 254 | 16 | 16 | 0.1% | 90% |
| Alps, Valais (130 km) | 256 | 507 | 34 | 16 | 8% | 25% |
| Alps | 1024 | 127 | 137 | 49 | 10% | 31% |
| Alps | 2048 | 63 | 255 | 89 | 10% | 33% |
| Norwegian fjords (220 km) | 256 | 859 | 16 | 16 | 29% | 20% |
| Norwegian fjords | 1024 | 215 | 44 | 26 | 10% | 45% |
| Himalaya, Everest (160 km) | 256 | 624 | 53 | 28 | 10% | 23% |
| Himalaya | 1024 | 156 | 217 | 81 | 10% | 29% |

- With the old rule, mountain maps had 56–72% of their land trimmed, an average of up to 6.5 levels, and only 9–27% flat land. Rendered, they were ramps and streaks.
- Rendered hillshades showed streaks starting between 10% and 16% trimmed (Alps at `H` 64 = 25%, fjords at `H` 32 = 16%), and none below about 10% (Alps at `H` 48 = 9%, fjords at `H` 24 = 7%).
- A floor of 24 instead of 16 shows the Dutch hills a little more, but would trim a third of the Alps at 256 tiles, so the floor stays at 16.
- Running the same request twice gives byte-identical files.
- Time, run in Node with a fast connection: 0.5 s for 1024 tiles and 2.7 s for 2048 (elevation only), of which choosing `H` takes 0.1 s and 0.5 s. At 4096 tiles, choosing `H` takes about 2 s. In a browser the elevation download dominates: 30–50 tiles (3–7 MB) for a 1024-tile map.

## Data sources

Requirements, from the intent:
- free, with no account or API key;
- reachable from a browser (cross-origin requests allowed);
- terms that allow this use;
- attribution that can be shown.

| Need | Candidate | Notes |
|---|---|---|
| Elevation | **Terrain Tiles** (Terrarium PNG), fetched directly from `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` | Web Mercator 256 px tiles, zoom 0–15. Decode: `(R × 256 + G + B / 256) − 32768` metres. Land data comes from SRTM, national datasets and others; the sea from ETOPO1 bathymetry. |
| Sea/land (accurate coastlines only) | **Overpass API**, public instances in turn (see [Overpass servers](#overpass-servers)) | OSM `natural=coastline` ways, queried per bounding box: `[out:json][timeout:180];way["natural"="coastline"](S,W,N,E);out skel geom;`. `skel` drops tags; `geom` gives coordinates. ODbL. |

**Elevation tiles** are kept in the download cache ([../caching/spec.md](../caching/spec.md#elevation)) under `terrarium:z/x/y`, as the PNG bytes the server sent, for 7 days. Only the tiles it doesn't hold are fetched, so the heightmap, town JSON and scenario of one box, and a slightly moved box, share them. A tile that fails to decode isn't kept; a kept one that fails is fetched again.

**Coastline queries** (only with accurate coastlines on):
- The query box is the selection padded by 2 tiles. A box across the antimeridian is split in two at 180°.
- The padded box is covered by the fixed world cells of the download cache ([../caching/spec.md](../caching/spec.md)), at most 1° each. Cells the cache holds aren't downloaded. Requests run one at a time, up to 16 cells each, and each cell's ways are turned into crossings and dropped before the next. A way in more than one cell is used once, and only ways that meet the padded box are used.
- **Size check:** before downloading, one cheap request (an `out count;` per cell not cached) counts the coastline ways. Western Norway measured about 1.7 KB and 33 points per way. If the estimate passes 100 MB or 2 minutes, the app asks the player before going on (see [User interface](#user-interface)). Below that it doesn't ask. A whole fjord box of about 220 km (the measurement above) estimates to about 50–60 MB, so only larger boxes along very indented coasts ask. The estimate predicts data volume, not the server's queue: in Phase 9 a Netherlands box at 1024 tiles needed only 4.6 MB, yet took 5 minutes (68 s for the size check, 234 s for the pieces), with busy retries. Two attempts at the fjord box during Phase 9 both ended busy after three attempts.
- **Busy server:** HTTP 429, 502 or 504 means Overpass is busy. A busy answer, a network failure, an answer that can't be read (a busy server sometimes answers 200 with an HTML error page) or an error remark (a timeout or memory limit) moves straight on to the next server. Only when every server has failed does the query wait, 2 s and then 4 s, before going round the servers again: three rounds in all. If the last attempt is busy, the run stops and tells the player to try again in a moment; other failures end the run with their own message. A malformed query (HTTP 400) fails at once. All Overpass requests (coastlines, town data, scenario data) work this way.
- <a id="overpass-servers"></a>**Overpass servers** (`OVERPASS_ENDPOINTS` in `src/heightmap/sources/overpass.ts`), all with world coverage, no key and CORS, tried in this order, starting from the one that answered last (checked December 2026, policies from the OSM wiki's list of instances):
  1. VK Maps, `https://maps.vk.com/osm/tools/overpass/api/interpreter`: "feel free to use our services in any project", no request limits. About 10 s a query.
  2. Private.coffee (formerly kumi.systems), `https://overpass.private.coffee/api/interpreter`: no rate limit, asks to be told in advance about large-scale use. Its database was down when checked (an HTML error page with status 200).
  3. `https://overpass.openstreetmap.fr/api/interpreter`, now running overpass-rust: answers matched the main instance element for element, and a million-building CSV took 5 s. Its (older) wiki policy asks projects to stay under about 1,000 queries a day.
  4. The main instance, `https://overpass-api.de/api/interpreter`, last: its policy says it is for the OSM community and "strongly discourages" use by websites and apps that only use OSM data.
- **Cache:** answers are kept in the download cache (`src/cache/store.ts`, IndexedDB, see [../caching/spec.md](../caching/spec.md)) under their query for 7 days, the least recently used dropped first when storage runs short, so a run that failed partway and is tried again doesn't download again what already arrived. A cached answer is checked like a downloaded one, and dropped if it fails. Without IndexedDB (Node, tests) nothing is cached; the sample scripts keep their own cache on disk.
- Coordinates finer than a tile are wasted, but Overpass can't simplify. The data volume tracks the length of coastline, not the box's area.

**Findings (December 2026):**

- **Terrain Tiles** (chosen for elevation, fetched directly from S3):
  - Sends `Access-Control-Allow-Origin: *`, and needs no key or account.
  - The PNGs have no colour-profile chunks (`gAMA`, `iCCP`, `sRGB`), so browsers should decode them unchanged. This is still to be checked in a real browser.
  - The "EC2 resources only" sentence is a note in the docs' "Additional Amazon S3 Endpoints" section. It is about networking efficiency, and the same page suggests putting your own CDN in front. It is not a prohibition. No other public endpoint is offered.
  - No license of its own: each underlying source's terms apply. 3DEP, SRTM and GMTED2010 are public domain with a credit request. GMTED2010 asks that modifications be described.
  - A Dutch coastal tile (z10) is 97% below 0 m, sea and polders alike, which confirms that elevation alone can't separate them.
- **Overpass API** (chosen for sea/land):
  - Sends `Access-Control-Allow-Origin: *`. Its error page says the public endpoint "is intended for browser-based and human-operated tools", which fits this app.
  - The main instance sometimes answers 502 "at capacity" and asks for retries with exponential backoff. The alternative instance tried (`overpass.private.coffee`) was broken, so there was no fallback instance at first; since December 2026 queries go to several public instances in turn (see [Overpass servers](#overpass-servers)), with the main instance last.
  - It rejects curl's default `User-Agent` with 406. Browsers send their own, so this only affects scripts.
  - Under load, even tiny queries can wait in the server's queue: a 2-way download from the browser took 45 s. The size estimate predicts data volume, not server load.
  - Volume: western Norway (60–62°N, 4.5–7.5°E, about 220 × 220 km of fjords, the worst case) returned 1.0 million points: 71 MB of JSON, about 53 MB without tags, 15 MB gzipped. It took 38 s. A small Dutch coast box returned at once.
- **OpenFreeMap** (`tiles.openfreemap.org/planet`), considered and rejected:
  - Technically a good fit: it sends `Access-Control-Allow-Origin: *`, and its `water` layer has class `ocean` separate from `lake` and `river`. A tile fully in the sea carries one ocean polygon covering the whole tile, from z0 to z14. The IJsselmeer is `lake`, not `ocean`.
  - **Its terms likely rule this use out.** The ToS forbids collecting data "in automated ways", except offline downloads of at most 3,000 tiles and 50 MB, with at most 4 parallel requests and a unique `User-Agent`. Chrome doesn't let a page set `User-Agent`. Coastal tiles carry every layer and are 140–350 KB at z14, so a large box can pass 50 MB. Using it would need permission from OpenFreeMap (info@openfreemap.org).

**Attribution** shown in the result panel and written into the PNG metadata:
- Elevation: "Terrain Tiles: ETOPO1 terrain data, U.S. National Oceanic and Atmospheric Administration. 3DEP, GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey," plus the regional sources' lines (EU-DEM, Canada, Australia, Norway and others) from the [Terrain Tiles attribution list](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). The metadata also notes that the data was resampled and rescaled, as GMTED2010 asks.
- Sea, when accurate coastlines are on: "Coastline data © OpenStreetMap contributors, ODbL", via the Overpass API. Without them, only the elevation attribution is shown and written.

## User interface

- **Accurate coastlines** is a checkbox in the top bar, off by default and kept in the URL like the other settings. Its tooltip says it uses OpenStreetMap coastlines to tell sea from land: slower, but right for low coasts, polders and land below sea level, while without it everything at or below 0 m becomes sea.
- **Generate heightmap** (in the top bar's Generate menu) starts the pipeline and opens a panel over the map with:
  - the current stage and progress, for example "Downloading elevation: 37 of 120 tiles, 3.4 of 11 MB" ("Elevation from the cache: …" when the download cache holds every tile), with "N MB from the cache" under it once anything came from the cache;
  - while a download is being retried, why and when, for example "Coastline data: the server is busy. Trying another server (attempt 2 of 12)." or, after every server has failed, "… Trying again in 4 s (attempt 9 of 12).";
  - a **Cancel** button.
- **On success,** the panel shows a preview of the heightmap, starts the download, and shows the import instructions, ending with "Downloaded 14 MB, 30 MB from the cache."
- **Large coastal box:** if the size check says the coastline download will be large, the panel says so before downloading it. For example: "This area has a lot of coastline. Generating needs about 300 MB from OpenStreetMap and may take 5 minutes." (with "(40 MB cached)" after the size when the cache holds some of it; only what is to download counts towards the 100 MB) It offers **Continue** and **Cancel**. Nothing large is downloaded until the player agrees.
- **On failure,** the panel shows what went wrong and a **Try again** button. A failed run downloads nothing.
- **Overpass busy** after three rounds over every server: the message reads "The OpenStreetMap coastline server is busy right now. Try again in a moment."
- **While generating,** the selection and settings can still be changed, but the run continues with the request it started with. Choosing Generate heightmap again asks whether to cancel the current run.

## Out of scope

- Placing towns, roads, forests, rivers or lakes.
- Producing scenarios or savegames.
- Letting the player choose the height range or relief exaggeration.
- Hand-editing the terrain.

## Open questions

- **Still to confirm in-game:** the behaviour above was read from OpenTTD 15.3's source (`heightmap.cpp`, `landscape.cpp`, `water_cmd.cpp`, `genworld_gui.cpp`), not observed. Importing three test images (orientation, sea border, ramp) would confirm it.

## Notes for later steps

- **OpenTTD can import town data** with a heightmap: **Load Town Data** reads a JSON array of `{ name, population, city, x, y }`, with `x` and `y` as 0–1 proportions of the map, from the `heightmap` folder (`LoadTownData` in `genworld.cpp`). The Towns feature can then ship as a JSON file next to the heightmap instead of needing a scenario. Its coordinates depend on the heightmap rotation. OpenTTD 15.x computes counter-clockwise positions wrongly (`TileXY((1 - y * MaxX), ...)`), and 16.0 fixes it (`(1 - y) * MaxX`). The loader is only in the Scenario Editor's town window (**Load from file**). Designed in [../towns/spec.md](../towns/spec.md), whose section "Changes to the heightmap step" once made this step follow a chosen OpenTTD version; with only OpenTTD 16 supported, both load the heightmap counter clockwise.
