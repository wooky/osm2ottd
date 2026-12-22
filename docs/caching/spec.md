# Caching Spec

## Purpose

This spec turns [intent.md](intent.md) into behaviour: how the downloads are cut and kept so that generating the same or a nearby selection again downloads only what isn't already cached. It changes how every output downloads its data, not what the outputs contain: the heightmap, the town JSON and the scenario stay as their own specs describe ([../heightmap/spec.md](../heightmap/spec.md), [../towns/spec.md](../towns/spec.md), [../scenario/spec.md](../scenario/spec.md)).

## Decisions taken in the intent

- Cached data is reused for 7 days (`CACHE_MAX_AGE_MS`), then downloaded again.
- The cache keeps as much as the browser allows, not a fixed 500 MB.
- Downloading more now is fine when later runs then download less.
- A feature's download covers every climate. Only selected features are downloaded.
- Elevation tiles use the browser's HTTP cache if it reliably keeps them, and the app's own cache otherwise.
- The player sees how much is to download and how much comes from the cache, both in the large-download question and while the run downloads.
- Sources: whatever caches best and still gives the outputs their data.

## Choices this spec makes

- **Fixed world cells instead of pieces of the box.** Every Overpass download asks for cells of a fixed grid of latitude and longitude, not pieces cut from the box's own edges. A moved box needs mostly the same cells.
- **Cells of several sizes, in a quadtree.** A cell's side is 1° divided by a power of two. A run picks its cell size from the box, so a small box doesn't download a large area. The cache can answer a cell from a larger cell that holds it, or from the four smaller cells inside it, so runs with different box sizes share what they downloaded.
- **One cache entry per cell and download.** It is stored under a key naming the download and the cell, not the query's text.
- **Several cells per request.** Uncached cells are batched into one request, as many as today's pieces. Each cell's answer is closed by an `out count`, so the answer can be split by cell before it is cached. That count also checks that each cell's answer is complete.
- **The run clips to the box.** It keeps only the elements in the box, whatever cells they came in, so the outputs don't depend on what was cached.
- **No narrowing by climate or map size.** The industries download asks for every climate's kinds. The desert and rainforest areas come with every scenario. Water areas come whole, whatever their size. Streets are layers by road class, so a finer map adds layers.
- **Elevation tiles go in the app's cache,** next to the Overpass cells, because the HTTP cache can't say what it holds (see [Elevation](#elevation)).
- **The size check counts only uncached cells,** and takes the cached ones' sizes from the cache.
- **Overpass stays the source.** The pre-tiled vector sources were considered and left aside (see [Sources considered](#sources-considered)).

## Cells

### The grid

- **Levels:** a cell of level *k* is 2^-k degrees on each side, from level 0 (1°) down to level 7 (about 0.008°, or 870 m north to south). Cells line up with whole multiples of their size: level *k* cell (*i*, *j*) runs from latitude *i*·2^-k to (*i*+1)·2^-k and from longitude *j*·2^-k to (*j*+1)·2^-k. Each cell holds exactly its four cells of the next level.
- **Edges:** a cell holds its south and west edges but not its north and east edges, so every point is in exactly one cell of a level. Longitudes are wrapped to [-180, 180) for cells. A box across the antimeridian needs cells on both sides, as `splitBounds` cuts it today. Latitudes stop at the Mercator limit, ±85.05°.
- **Names:** a cell is named by its level-0 cell (whole degrees of its south-west corner) and the quadrant digits down to its level (0 north-west, 1 north-east, 2 south-west, 3 south-east). For example `52,5/0312` is a level-4 cell inside the 1° cell from 52°N 5°E. A larger cell's name is a prefix of the names of the cells inside it.

### Which cells a run needs

For each download, the run takes the cells of one level that cover its area (the box, padded for coastlines as today):

- **The level** is the coarsest one whose cell side is at most half the box's shorter side in degrees (tuning `CELL_BOX_SHARE` = 1/2), but never coarser than the download's coarsest level (below) and never finer than level 6. The box then spans at least two cells each way, and the cells overhang it by at most one cell on each side. A nudge of a tenth of the box's width crosses into a new column of cells only sometimes, and then downloads a column, about half the box: on average about the share the box moved.
- **Coarsest level per download.** Today's pieces of at most 0.5° don't time out, so the heavy downloads stay at that size or smaller. The light ones use whole degrees.

| Download | Coarsest cell | Other limits |
|---|---|---|
| Places | 1° | |
| Coastlines | 1° | |
| Buildings | 0.5° | a cell of more than `MAX_PIECE_BUILDINGS` (1M) buildings is asked for as its four children, down to level 7, as `quarters` does today |
| Land use | 0.5° | |
| Main roads | 0.5° | |
| Water | 0.5° | |
| Forests | 0.5° | |
| Desert and rainforest areas | 0.5° | |
| Industries | 0.5° | |
| Town streets | 1/16° | only the cells touching a town's street box (`streetBoxes`) |

### Answering a cell from the cache

A needed cell is **covered** when, among the entries of that download younger than 7 days:

1. the cell itself is cached; or
2. a larger cell that holds it is cached; or
3. each of its four children is covered, by these same rules.

A cell that isn't covered but has some children covered is split, and only its uncovered children are downloaded, down to the finest level that has an entry inside it. Otherwise the cell is downloaded whole. So shrinking the box reuses the larger cells it already has, and growing it reuses the smaller ones.

The run reads each covering entry once, even when it covers several needed cells.

## Downloads

Each download is one query per cell, the same text for that cell in every run. Its kind name carries a version (`buildings.1`, `industries.1`, …). A change to a query bumps its version, so only that download's entries are no longer used.

| Download | What a cell's query asks for | Change from today |
|---|---|---|
| Places | `nwr["place"~"^(city\|town\|village)$"]`, `out tags center` | villages are always asked for; the run drops them when they aren't wanted |
| Coastlines | `way["natural"="coastline"]`, `out skel geom` | cells instead of 2° pieces of the padded box |
| Buildings | `way["building"]`, CSV of centre, `building`, `building:levels`, `height` | |
| Land use | residential, commercial and retail areas, `out geom` | |
| Main roads | one layer per class group (below) | |
| Water | river lines and water areas, both with `out body geom` | every water area with its geometry; no longer ids and bounding boxes first, then the large areas by id |
| Forests | as now | |
| Desert and rainforest areas | as now | downloaded for every scenario, in every climate |
| Industries | the statements of every climate's site kinds together | not narrowed to the climate |
| Town streets | one layer per class group | cells instead of boxes around each town |

- **Road layers.** Main roads and town streets are the same data, in four layers by `highway` class (each with its `_link` roads): `motorway|trunk|primary`, `secondary`, `tertiary`, and `unclassified|residential|living_street`. Main roads download the first layer for every cell of the box, and the second too when secondary roads are asked for. Town streets download the layers that `streetClasses` gives for the tile size, and that the main roads didn't already download, for the cells touching the towns. A finer map adds the layers it needs and reuses the others.
- **The nearest coastline** (`nearestQuery`, a search around one point when the box holds no coastline) isn't a cell download. It stays keyed by its query's text.

### Several cells per request

Uncached cells of one download are batched into a request, in cell order. A batch holds up to `CELL_BATCH` cells (tuning, 16) and up to `BATCH_MEGABYTES` of estimated answer (tuning, 25 MB, from the counts). Each cell's statements are followed by its output and an `out count`:

```
[out:json][timeout:180];
(…cell A…);out body geom;out count;
(…cell B…);out body geom;out count;
```

- **Splitting:** in JSON, a `count` element closes each cell's elements. In CSV (buildings), the header adds a `::count` column, and the row of a cell's `out count` has every other column empty and its total in that column (an element's row leaves that column empty; checked on overpass-api.de with `npm run cellcheck`, December 2026). A cell's answer is the elements before its count and after the previous one.
- **Checking:** a cell's answer is complete when it holds as many elements as its count says. This replaces the buildings' `INCOMPLETE_SHARE` guess with an exact check, and every download gets it. If a cell is incomplete, its batch fails as a whole, and the next try (another server, as now) asks again.
- **Storing:** each cell's answer is stored, as the text the server gave for that cell, as soon as its batch arrives and checks. A run that fails partway keeps every batch already done.
- **Memory:** a batch's answer is split and handed on cell by cell. No more than one batch's text is held at a time, as no more than one piece's text is today.

### Clipping to the box

Cells overhang the box, and an element can come in more than one cell. The run keeps an element when:

- **a point** (a node, or a CSV building or a place, both of which come as their centre) lies in the area the download is for: the box for most downloads, the padded box for coastlines. For buildings, the centre must also lie in the cell the row came in, so each building is counted once.
- **a way or relation with geometry** has a bounding box, from its geometry, that meets that area.

Ways and relations are also deduplicated by type and id, as the collectors' `seen` sets do today. The result is the same set of elements whatever cells, levels or batches it came in.

**Order:** cached and downloaded cells arrive in a different order from run to run. Every collector must give the same result whatever order its elements come in. Where one doesn't today, it sorts first, as `IndustryCollector` sorts its sites by OSM id.

**Mixed ages:** cells downloaded on different days may hold different versions of the same element, edited in between. The copy kept is the one from the cell read first: the cached cells first, then the downloaded ones, each in name order. So the output depends only on what is cached, not on timing. Data at most 7 days old is fine for a game map.

## The survey and the size check

The survey still runs before every download, but only for what isn't covered:

1. **Coverage first.** For each download the run needs, it works out the cells and which of them the cache covers, from the cache's index alone (below), without reading any answers.
2. **Counts for the rest.** The cells not covered are counted, `COUNTS_PER_REQUEST` cells a request. **Counts are cached too,** per cell and download, with the same expiry. A cell counted earlier but not downloaded (the player said no to a large download) is not counted again. For buildings, a cell over `MAX_PIECE_BUILDINGS` has its four children counted next, as today.
3. **Sizes.**
   - What comes from the cache is the sum of its entries' stored sizes, exact.
   - What is to download is estimated from the counts with the bytes-per-element constants now in use (`BYTES_PER_BUILDING`, `BYTES_PER_WATER_AREA`, …), measured again for whole cells.
   - Elevation tiles are counted the same way: the tiles needed, those cached, and `BYTES_PER_TERRARIUM_TILE` (91 KB, measured over the samples' 1,052 tiles) for the rest.
4. **The question** is asked only when what is to download is over `CONFIRM_ABOVE_MB` (100 MB). The cached part doesn't count towards it. Elevation doesn't count towards it either: it is shown in the progress and the result, but the question is about the OpenStreetMap downloads, as before.

A run with everything covered makes no survey request at all.

## The cache

### Store

One IndexedDB database, `osm2ottd-cache`, shared by every output and every worker:

- **`entries`:** `{ key, body }`. The body is a cell's answer text, a count, an elevation tile's PNG bytes as an `ArrayBuffer` (they are decoded anyway, and an `ArrayBuffer` clones everywhere a `Blob` may not), or the text answer to a query that isn't a cell download.
- **`index`:** `{ key, kind, size, fetched, used }`, small, read for coverage and eviction without loading the bodies. `fetched` is when it was downloaded, for the 7 days. `used` is when a run last read it, for eviction.
- **Keys:**
  - `cell:<kind>:<cell name>`, for example `cell:buildings.1:52,5/0312`;
  - `count:<kind>:<cell name>`;
  - `terrarium:<z>/<x>/<y>`;
  - `query:<query text>` for the rest.

  Because a cell's name extends its parent's, the entries inside a cell are a key range of `index`: one range read finds the descendants, and the few ancestors are single reads.
- **The old database,** `osm2ottd-overpass`, is deleted when the new one is first opened. Its entries are keyed by text that won't be asked for again.

### Freshness and size

- **Expiry:** an entry older than 7 days (`fetched`) doesn't cover anything, and is deleted when next seen.
- **Limit:** the browser's quota, not a fixed size. Before storing, if `navigator.storage.estimate()` shows the origin's usage above `CACHE_QUOTA_SHARE` (tuning, 80%) of its quota, entries are deleted least recently used first, until it is below. If a store fails for quota anyway, it evicts and tries once more, then goes on without storing.
- **Within a run,** no entry the run has already covered is evicted, so a run's own cells stay until it's done.
- **No cache:** where IndexedDB is missing or refused (some private windows), every cell is downloaded, as today, and the sizes show nothing from the cache. Every failure of the cache is swallowed. It saves downloads and never stops a run.
- **Persistent storage:** the app doesn't ask on its own, since some browsers show a prompt. The player can ask from the cache menu (below), which calls `navigator.storage.persist()`. That stops the browser from clearing the cache when the disk runs low.

### The dev scripts

`npm run samples` and `npm run scenarios` use the same keys with the disk cache in `.samples/cache/` (one file per key, with its time), so they reuse cells across regions and sizes too. Their expiry stays off, so tuning runs stay offline.

## Elevation

- Terrarium tiles already come on a fixed world grid (`z/x/y`), so a moved box needs mostly the same tiles.
- The S3 server sends `Last-Modified` (2017) and `ETag` but no `Cache-Control`. Browsers would keep tiles under heuristic freshness. But the HTTP cache can't be asked which tiles it holds, so the size check couldn't show what comes from the cache, and how long the browser keeps tiles is up to it.
- So the app keeps tiles itself: each tile's PNG bytes go in the cache under `terrarium:z/x/y` as they arrive, with the same expiry and eviction. Missing tiles are fetched as now, `TERRARIUM_CONCURRENCY` at a time. The tiles never change, but the 7 days apply to them too, for one rule throughout.
- The heightmap, the town JSON's terrain and the scenario all read the same tiles, so making one output after another downloads no elevation again.

## User interface

- **Large-download question:** each row shows what is to download, followed by what comes from the cache when there is some: "Buildings: about 85 MB (120 MB cached)". The total line reads "About 140 MB to download, 310 MB from the cache".
- **Progress:** "Downloading buildings: 3 of 7 requests, 40 of 85 MB" (town streets, which the size check doesn't count, show only the megabytes so far). A line under it reads "310 MB from the cache". A download that is fully cached shows "Buildings: from the cache"; elevation, counted in tiles, "Elevation from the cache: 12 of 40 tiles".
- **Result panel:** one line under the sources: "Downloaded 140 MB, 310 MB from the cache".
- **Cache menu:** the Generate menu ends with "Cached downloads: 450 MB" and two buttons:
  - **Clear** empties the cache. It is disabled during a run and while the cache is empty.
  - **Keep** asks for persistent storage. It shows "Kept" once the browser grants it, and is hidden where the browser has no `persist()`.

## Sources considered

- **Pre-tiled OSM vector tiles** (OpenMapTiles, Shortbread, Protomaps basemaps): these cache well on fixed tiles, but their schemas leave out what the outputs need, or simplify it at the zoom levels that would keep them few. That includes:
  - the building type and levels;
  - `man_made=works` with `product`;
  - `resource` on mines, `plant:source` on power plants, `industrial=*`;
  - the details of `place` (population, villages);
  - whole water and forest areas, unclipped.

  None is served for a browser-only app without a key or a host of our own. Left aside.
- **Overpass on fixed cells** gives the same caching for the data the outputs already use, from the servers already used. It is the choice.
- **Elevation** stays on Terrarium, which is already tiled.

## Out of scope

- A server, a shared cache, mirrors or prebuilt extracts.
- Caching what is computed: the terrain, the town classification, the built map.
- Working offline beyond what is cached.
- Updating cached cells in place by asking Overpass for what changed (`diff`/`adiff`). Expired cells are downloaded again whole.

## Open questions

Settled on the samples (`npm run cachecheck`, December 2026; the plan's Phase 8 has the figures):

- **Cell sizes:** half the box's shorter side, and 1/2° at most, stays. Of a first run's cells, 5% (Las Vegas) to 37% (Utrecht) lies past the box; in return a nudge of a tenth of the box downloads 0.1% to 14% of a first run, and a box grown by a fifth 1% to 32%. A first run makes 15 to 42 Overpass requests. Town streets on 1/16° cells: 0% to 16% past the box.
- **The cost of not narrowing:** 1% to 22% of a first run's cells, which a download narrowed by size and climate would have left out: water areas under a tile (3% to 25% of the water), the desert and rainforest areas outside sub-tropical, other climates' industries (1% to 12% of them). Kept: each makes changing the climate or the map size download nothing. The largest is Innsbruck's bare rock and scree, 9.4 MB of desert areas in a temperate map, a fifth of the region's download.
- **Bytes per element** for whole cells, as served: roads 1,000, water 2,600, forests 2,000, desert and rainforest 3,800, industries 2,200, buildings 30, an elevation tile 91 KB (`scenario/size.ts`, `terrarium.ts`).

Still open, in a browser only (the plan's Deferred list):

- **The quota share:** whether 80% of the quota leaves the app enough room in each browser.
