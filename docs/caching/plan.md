# Caching Plan

This is the build order for what [spec.md](spec.md) describes: every Overpass download cut into fixed world cells and cached one cell at a time, elevation tiles in the same cache, and the sizes shown to the player. Each phase ends with tests. Checks in a real browser (IndexedDB quotas, persistent storage, the HTTP traffic of a second run) are listed under [Deferred](#deferred), as for the other plans.

## Approach

- **Same output whatever is cached.** From Phase 4 on, a test generates each output with an empty cache, then again with a cache filled by other boxes, sizes and levels, and compares the files byte for byte. Moving from today's pieces to cells changes the outputs once (clipping to the box, all water areas, every climate's industries). Those changes are made on purpose, phase by phase, and the tests' expected values are updated with a note on why.
- **One download at a time.** The cell path is built next to today's piece path. Each phase moves some downloads over and removes the piece code it replaces. So every phase leaves the app working.
- **Keep stages pure.** Cell math, coverage, batching and answer splitting are plain functions tested without the network. Only the store touches IndexedDB, which the tests fake with `fake-indexeddb` (already a dev dependency). Only the request functions touch Overpass.
- **One store for everything.** The Overpass cells, the counts, elevation tiles and the few text-keyed queries all go through one `DownloadCache` interface. Its IndexedDB form is used in the browser, a disk form in the dev scripts, and a memory form in tests.
- **Tuning constants in one place:** `CELL_BOX_SHARE`, the coarsest levels, `CELL_BATCH`, `BATCH_MEGABYTES`, `CACHE_QUOTA_SHARE` and `BYTES_PER_TERRARIUM_TILE` go in `src/cache/tuning.ts`.

## Stack

No new dependencies. Suggested changes:

```
src/
  cache/
    cells.ts            the grid: levels, names, parents and children, the cells covering an area
    clip.ts             whether an element is in the area: points, bounding boxes, building rows
    store.ts            DownloadCache: IndexedDB store (entries, index), expiry, LRU, quota
    coverage.ts         which needed cells the cache covers, and which to download
    cellFetch.ts        batched cell requests, split at `out count`, checked, stored
    downloads.ts        each download's kind name (with version), query per cell and coarsest level
    tuning.ts           the constants above
  heightmap/sources/
    overpass.ts         overpassText keeps text-keyed queries; coastlines move to cells
    overpassCache.ts    removed; its users take DownloadCache
    terrarium.ts        tiles read from and stored in the cache
  towns/sources/overpass.ts     places, buildings, land use on cells
  scenario/sources/overpass.ts  roads and street layers, water, forests, zones, industries on cells
  scenario/size.ts, towns/…     estimates split into to-download and cached
  generate/
    GeneratePanel.svelte  sizes in the question, the progress and the result
  config/
    GenerateButton.svelte the cache line with Clear and Keep
  dev/
    sampleData.ts       the disk DownloadCache under the new keys
```

## Phases

### 1. Cells

- `cells.ts`:
  - `Cell { level, i, j }`, with `cellBounds`, `cellName` (`52,5/0312`), `parseCellName`, `parent`, `children`;
  - `cellLevel(box, coarsest)`: the spec's rule, with `CELL_BOX_SHARE` and the level 6 floor;
  - `cellsCovering(bounds, level)`: wraps longitudes to [-180, 180), splits at the antimeridian as `splitBounds` does, clamps latitude to ±85.05, and lists cells in name order.
- `clip.ts`:
  - `pointIn(area, lat, lon)`;
  - `boundsMeet(area, element)` from an element's geometry (a way's points; a relation's members' points);
  - `rowInCell(cell, lat, lon)`, half-open on the north and east edges.
- Tests:
  - names and their prefixes;
  - a cell's four children tile it exactly;
  - every point is in exactly one cell of each level, including on edges and at ±180°;
  - the level for small, medium and large boxes and at the coarsest limits;
  - a box across the antimeridian;
  - the clip rules on hand-made elements.

**Done when** the tests pass.

**Status (December 2026):** done.

- `cache/tuning.ts`:
  - `CELL_BOX_SHARE` (1/2);
  - `FINEST_BOX_LEVEL` (6) and `FINEST_LEVEL` (7);
  - `COARSEST_LEVELS`, the spec's table as levels (places and coastlines 0; buildings, land use, roads, water, forests, zones and industries 1; streets 4) and `DownloadName`.
- `cache/cells.ts`:
  - `Cell`, `cellSize`, `cellBounds`, `cellAt`, `wrapLon`;
  - `cellName`: a level-0 cell is `52,5/`, ending in the slash, so that `52,5/` is not a prefix of `52,50/…`;
  - `parseCellName`, `parent`, `children` (north-west, north-east, south-west, south-east);
  - `cellLevel(box, coarsest)`;
  - `worldRanges`, a copy of the one in `heightmap/sources/overpass.ts`, which goes when the pieces do;
  - `cellsCovering(bounds, level)`: edges included, so a box edge exactly on a cell edge takes the next cell too; the antimeridian split; latitudes clamped to `MAX_LAT`; cells in name order;
  - `compareNames`, plain code-unit order, the same as IndexedDB's.
- `cache/clip.ts`:
  - `pointIn` and `boundsMeet`, both trying each world copy for boxes across the antimeridian;
  - `elementBounds`, from a way's geometry or a relation's members' geometry, skipping gaps;
  - `elementIn`: geometry first, then a node's position or a centre; an element with neither is dropped;
  - `rowInCell`, half-open on the north and east edges.
- Tests (`cells.test.ts`, `clip.test.ts`):
  - names, including south and west of zero, round trips and malformed names;
  - prefixes match exactly the cells inside;
  - children tile their parent;
  - every point is in one cell of each level;
  - wrapping;
  - the level for 40 km, 10 km, large and tiny boxes and across the antimeridian;
  - covering, including edges on cell edges, the antimeridian, boxes east of 180 and the polar clamp;
  - the clip rules.

### 2. The store

- `store.ts`:
  - `DownloadCache` with `get(key)`, `put(key, kind, body)`, `delete`, `sizeOf(keys)` and `range(prefix)` (index rows only), plus `usage()` and `clear()`.
  - `createIndexedDbStore` on the database `osm2ottd-cache`, with the `entries` and `index` stores, `fetched` and `used` times, and the 7-day expiry. Expired entries are deleted when seen.
  - Eviction, least recently used first: it runs when `navigator.storage.estimate()` shows usage over `CACHE_QUOTA_SHARE` of the quota, and again once after a quota error on put. Keys the current run has read or pinned are never evicted.
  - The old `osm2ottd-overpass` database is deleted on first open.
  - `createMemoryStore` for tests.
- Every store failure is swallowed, as in `overpassCache.ts`, and the run goes on uncached.
- `overpassText` takes a `DownloadCache` and keys its answers `query:<text>`. `overpassCache.ts` and its tests are removed. The disk cache in `sampleData.ts` implements `DownloadCache` (one file per key, no expiry).
- Tests (fake IndexedDB):
  - put/get of text and byte bodies;
  - expiry;
  - LRU order after reads;
  - eviction under a faked `estimate()`;
  - pinned keys are kept;
  - a put that fails for quota evicts and retries once;
  - `range` finds the descendants of a cell name and nothing else;
  - the old database is deleted;
  - everything still works when `indexedDB` is missing.

**Done when** the tests pass, and every existing Overpass test passes on the new store.

**Status (December 2026):** done.

- `cache/store.ts`:
  - `Body` (`string | ArrayBuffer`), `IndexRow`, and `DownloadCache` with `get`, `put(key, kind, body)`, `delete`, `range(prefix)`, `rows(keys)`, `pin`, `usage` and `clear`;
  - the key helpers `queryKey`, `cellKey`, `countKey`, `tileKey`, and `bodySize` (UTF-8 bytes for text);
  - `createIndexedDbStore({ idb, now, estimate, maxBytes })`. Each put first drops expired entries (by the `fetched` index), then frees what is over `CACHE_QUOTA_SHARE` of `estimate()`'s quota, least recently used first (the `used` index). Without a quota it uses `FALLBACK_MAX_BYTES` (500 MB) of its own rows instead. A get marks the entry used.
  - Everything a store object has read, written or pinned is spared, so one store per worker is one run's pins.
  - A quota error on put evicts twice the entry's size and tries once more. That path isn't tested: `fake-indexeddb` has no quota.
  - `OLD_DB_NAME` is deleted on open.
  - `createMemoryStore` follows the same rules for tests.
  - `defaultDownloadCache` and `setDefaultDownloadCache` replace the old per-worker default.
  - `CACHE_MAX_AGE_MS`, `CACHE_QUOTA_SHARE` and `FALLBACK_MAX_BYTES` are in `cache/tuning.ts`.
- `heightmap/sources/overpass.ts`: `overpassText` keys answers `queryKey(query)` with kind `query`, and ignores a cached body that isn't text. `overpassCache.ts` and its tests are gone.
- `dev/diskStore.ts`: `createDiskStore(dir, queryUrl)`.
  - Queries keep the old file names (a SHA-1 of the main server's address and the request body), so `.samples/cache/` stays valid.
  - Other keys are files under `entries/`, ending in `.txt` or `.bin`, with the file time as their time.
  - Nothing expires, and queries can't be listed by `range`.
  - `sampleData.ts` uses it, and `cachedOverpassBytes` reads the row's size.
- Tests:
  - `store.test.ts`: keys and sizes; text and bytes; sharing between runs; expiry; prefix ranges, including that `52,5/` isn't a prefix of `52,50/`; rows in order with their times; least-recently-used eviction across runs; pins; the quota from `estimate()`; clear; the old database deleted; a refused database swallowed; the memory store.
  - `diskStore.test.ts`: old query files read and written; cells, tiles, range, usage and clear.
  - `overpassRequest.test.ts`: now on the memory store.

### 3. Cell requests and coverage

- `coverage.ts`: `cover(store, kind, cells)` gives, for the needed cells, the entries that cover them (the cell itself, an ancestor, or its children recursively) and the cells to download. A partly covered cell splits into its uncovered children, down to the finest level with an entry inside it. It reads only the index.
- `downloads.ts`: a `CellDownload` per download, with its kind name and version, `query(cellBounds)` (the statements and output, without the header), `format` (`json` or `csv`) and coarsest level. In this phase only the shape exists; the downloads come in Phases 4–6.
- `cellFetch.ts`:
  - `cellBatches(cells, estimates)`: batches of up to `CELL_BATCH` cells and `BATCH_MEGABYTES`, in name order;
  - `batchQuery(download, cells)`: one header, then each cell's statements, output and `out count`;
  - `splitAnswer(format, text)`: per-cell texts, split at the `count` elements in JSON or at the `::count` rows in CSV;
  - `fetchCells(download, cells, store, opts)`: requests the batches through `overpassText`, checks every cell's element count against its total (a mismatch fails the batch, and the next server is tried as now), stores each cell, and hands each cell's text to a callback in cell order;
  - covered entries are read and handed on the same way, so a consumer can't tell cached from downloaded.
- **The CSV check:** a small dev script, `npm run cellcheck`, asks a live server for two building cells in one CSV request and prints how the count rows look. If CSV can't be split, `CELL_BATCH` is 1 for CSV downloads, and the spec says so.
- Tests:
  - coverage by the cell itself, by a parent, by children, and partly (only the gaps are downloaded);
  - batches stay under both limits;
  - splitting JSON and CSV answers, including an empty cell;
  - a cell with a short answer fails its batch;
  - a second fetch of the same cells makes no request;
  - fetching after a failed batch asks only for the cells that never arrived.

**Done when** the tests pass and `npm run cellcheck` has been run once (its outcome written in this plan).

**Status (December 2026):** done.

- `cache/tuning.ts`: `CELL_BATCH` 16, `BATCH_MEGABYTES` 25.
- `cache/downloads.ts`: `CellDownload` (`name`, `kind` with its version, `format`, `header`, `query(cell bounds)`, `coarsest`); `JSON_HEADER`; `csvHeader(columns)`, which adds the `::count` column last; `cellBox`.
- `cache/coverage.ts`: `cover(store, kind, cells)` gives `{ cached, missing }`.
  - One `rows` call looks up every needed cell and its ancestors. A `range` call per cell not found finds what lies inside it, and the recursion keeps the covered children and lists the gaps.
  - The covering entries are pinned.
  - `entryCell(kind, key)` gives the cell an entry is for.
- `cache/cellFetch.ts`:
  - `cellBatches(cells, estimates)`;
  - `batchQuery(download, cells)`;
  - `splitAnswer(format, text, source)`. It rejects error pages and error remarks, and answers cut off after the last count. In CSV an element's row ends in an empty count column; a count row has only the count.
  - `fetchCells(download, cells, { store, request, estimates, onCell, onBatch })`:
    - reads the covered entries first (one gone since it was looked up is downloaded instead);
    - then requests the batches through `overpassText` with its text cache off;
    - fails a batch whose cells don't all match their counts, so the next server is tried;
    - stores each cell (JSON as `{"elements":[…]}`, CSV as its rows) and hands every cell's text on as `{ cell, text, cached }`;
    - returns the bytes read from the cache, the bytes downloaded and the requests made.
  - The spec's mixed-ages rule now reads "the cached cells first, then the downloaded ones, each in name order", which is the order `fetchCells` hands them on.
- `src/dev/cellcheck.sample.ts`, `npm run cellcheck`: two neighbouring 1/128° cells in Utrecht, in CSV (buildings) and in JSON (land use), each in one request through `fetchCells`.
  - Outcome on overpass-api.de, December 2026: CSV split into 1,914 and 1,434 rows and JSON into 34 and 116 elements, each matching its count.
  - So CSV batches like JSON, and `CELL_BATCH` stays 16 for both.
- Tests:
  - `coverage.test.ts`: no store; a cell's own entry; a larger cell, read once; children; a partly covered cell downloading only its gaps; other kinds and look-alike names ignored; expiry; pins.
  - `cellFetch.test.ts`: both batch limits; the query; JSON and CSV splitting with an empty cell; rejected answers; one request for three cells, stored and handed on; none the second time; a larger cell reused; a short cell failing its batch with nothing stored; after a failed batch only the cells that never arrived; no store; progress.

### 4. Town downloads on cells

- Places, buildings and land use become `CellDownload`s:
  - places always include villages, and the run drops them when not wanted;
  - buildings are CSV with the `::count` column;
  - a building cell over `MAX_PIECE_BUILDINGS` is replaced by its four children, using the counts, down to level 7.
- **Counts on cells.** The survey counts only the cells not covered, `COUNT_BATCH` cells a request, and stores each cell's counts under `count:<kind>:<cell>`. A run that is fully covered makes no request.
- The town pipeline clips with `clip.ts`: places by their centre in the box; buildings by their centre in the box and in their row's cell; land use by its bounds. `townPieces`, `quarters`, `INCOMPLETE_SHARE` and the piece survey go.
- The coastline download moves to cells too (1° coarsest, the padded box), keeping `nearestQuery` as a text-keyed query.
- Tests:
  - the town JSON and heightmap pipelines with fake sources give the same file from an empty cache and from caches filled by other boxes and levels;
  - a second run of the same box asks for nothing;
  - a nudged box asks only for the new column of cells;
  - a dense cell is fetched as quarters.

**Done when** the tests pass. The town JSON's expected outputs are updated where clipping changed them.

**Status (December 2026):** done.

- **`cache/`:**
  - `CellDownload` now has `statements(cell)` and `output` instead of `query`, so a count reuses the statements.
  - `boxCells(download, area)`.
  - `storeOf(cache)`: a source's own cache, or the default.
  - `COUNTS_PER_REQUEST` 80, two for each of the old 40 pieces.
  - `cache/survey.ts`: `surveyCells(items, { store, request, onProgress })`.
    - For each download it covers the run's cells from the cache. It then counts the rest: cached counts first, the others in shared requests (`countQuery`), each stored under `count:<kind>:<cell>`.
    - It replaces a cell over `maxCount` by its children, down to `FINEST_LEVEL`, and drops empty cells.
    - It gives each download's cells to fetch (the cached entries' cells and the counted cells), their counts and the cached bytes.
- **`towns/sources/overpass.ts`:**
  - `PLACES` (villages always), `BUILDINGS` (CSV with `::count`) and `LAND_USE` (`places.1`, `buildings.1`, `landUse.1`), and `townArea`.
  - `TownSource.places(grid)` keeps a place once, whatever cells it came in.
  - `count(grid)` surveys buildings (with `MAX_CELL_BUILDINGS`, 1M) and land use together.
  - `fetchBuildings(estimate, …)` and `fetchLandUse(estimate, …)` hand on each cell with its `Cell`, batched by the counts' estimated bytes.
  - `TownEstimate` has `buildingCells`, `landUseCells`, their counts, and `buildingCachedMegabytes`/`landUseCachedMegabytes`, ready for Phase 7. Its sizes count only what is to download.
  - Gone: `townPieces`, `quarters`, `MIN_PIECE_DEGREES`, `INCOMPLETE_SHARE`, `SURVEY_MAX_PIECES`, the piece queries and `survey`. `COUNT_BATCH` stays for the scenario's count until Phase 5.
- **`towns/pipeline.ts`:** asks for places, drops villages unless wanted, and only then counts. So a box with only villages counts nothing.
  - Places and counts are now two requests even for a small box, where they used to be one. A second run makes neither.
- **`towns/buildings.ts`:** `addCsv` takes a cell's bounds, half-open at the north and east as cells are (it was open at the south). A building exactly on a border now counts in the northern cell.
- **Coastlines (`heightmap/sources/overpass.ts`):**
  - `COASTLINES` (`coastlines.1`, `out skel geom`, 1° coarsest) and `coastlineArea(grid)`, the padded box.
  - `CoastlineSource.estimate(grid)` surveys the cells. `CoastlineEstimate` adds `cachedMegabytes`, `cells` and `counts`.
  - `fetchCoastlines(grid, estimate, onWay)` hands each way on once, and only if it meets the padded box.
  - Gone: `coastlinePieces`, `coastlineQuery`, `countQuery` and `MAX_PIECE_DEGREES`. `nearestQuery` stays text-keyed. `splitBounds` stays for the scenario until Phase 5.
- **`src/test/fakeOverpass.ts`:** a fake server that answers cell data, CSV and count requests from a made-up world, and records the boxes asked for.
- **Tests:**
  - `survey.test.ts`: shared requests; empty cells; cached counts; the cache's size; the request limit and progress; unreadable counts.
  - The town source: places once, villages included; the antimeridian; one count request for 32 counts; dense cells split, down to the finest level; every building once; the cache reused, the same box downloading nothing, a nudged one only its new column of four cells; a cut answer retried from the next server; land use; error remarks, busy, retries and abort.
  - Coastlines: the padded area; the cell query; the estimate; each way once, clipped; nothing downloaded the second time.
  - The town and heightmap pipelines write the same file from an empty cache and from caches filled by a larger, a smaller and a neighbouring box, with fewer requests. A second run makes none.
- **Behaviour to know:**
  - A box's edges come from Mercator and can land a hair past a cell edge (4.99999999999997° for 5°), which adds a row or column of cells. It's harmless, and the clipping keeps the outputs the same.
  - The sample scripts' disk cache holds the old piece answers under their query text. The town data is downloaded again once, under cell keys, on the next `npm run samples` or `npm run scenarios`.
  - The progress still says "pieces", now counting requests, until Phase 7.

### 5. Scenario downloads on cells

- **Road layers:** four `CellDownload`s, one per class group. Main roads take the first layer, and the second with secondary roads. Streets take the layers `streetClasses` gives, less those the main roads have, on cells of at most 1/16° that touch a town's street box (`streetBoxes`). `streetsQuery` and `STREET_BOX_BATCH` go.
- **Water:** river lines and every water area with `out body geom`, in one download. `atLeastATile`, `waterAreasQuery`, `WATER_AREA_BATCH` and `largeWaterShare` go. Small areas reach the collector, which already rasterizes or skips by size.
- **Forests**, as now, on cells.
- **Desert and rainforest areas** are downloaded for every scenario. The zones are written only in sub-tropical, as now.
- **Industries:** `industryStatements` for every climate's kinds together. `IndustryCollector` already drops kinds the climate doesn't have.
- **Order:** audit each collector (`RoadCollector`, `WaterCollector`, `ForestCollector`, `ZoneCollector`, `IndustryCollector`, and the town pipeline's tallies) for results that depend on arrival order. Sort where needed. A test feeds each one its elements in reverse and shuffled order.
- **Mixed ages:** when two cells hold different copies of one element, the first copy in name order is kept.
- Tests:
  - the byte-for-byte test of Phase 4 for scenarios, with every feature on;
  - changing only the climate, start year, rotation or snow coverage asks for nothing;
  - a finer map size asks only for the extra street layers;
  - turning a feature on asks only for that feature's cells.

**Done when** the tests pass. The scenario's expected outputs are updated where the wider downloads changed them.

**Status (December 2026):** done.

- **`scenario/sources/overpass.ts`** (rewritten):
  - `ROAD_LAYERS` (major, secondary, tertiary, minor) and `roadLayer(layer, 'roads' | 'streets')`, kinds `roads.<layer>.1`, `out body geom`. Main roads and streets share a layer's cells; only the coarsest level differs (1/2° and 1/16°). `layersFor(classes)` picks the layers.
  - `WATER` (`water.1`): river lines and every water area in one download. `FORESTS` (`forests.1`), `ZONES` (`zones.1`) and `INDUSTRIES` (`industries.1`, `industryStatements(ALL_SITE_KINDS)`, every climate's kinds; `industryStatements` now takes the kinds, not a climate).
  - `count(grid, wants)` surveys every wanted download together and returns a `ScenarioSurvey`: the counts and cached bytes per download, and each download's cells (one part per road layer). The `fetch*` calls take the survey. `fetchStreets(grid, boxes, classes, …)` fetches each layer on `streetCells(grid, boxes)`.
  - Gone: `scenarioPieces`, `PIECE_DEGREES`, `waterQuery`, `waterAreasQuery`, `WATER_AREA_BATCH`, `roadsQuery`, `streetsQuery`, `forestsQuery`, `zonesQuery`, `industriesQuery`, `scenarioCountQuery`, `CountKinds`, `WaterCounts`; `STREET_BOX_BATCH` (now `STREET_CELL_BYTES`, the batching estimate for a street cell) and the towns' `COUNT_BATCH`.
- **`waterInput.ts`:** `atLeastATile` moved here; `WaterCollector.addAreas` skips areas less than a tile across.
- **`size.ts`:** `scenarioEstimate(counts, towns, cachedBytes)`: one rate per water element (`BYTES_PER_WATER_ELEMENT`, 1.5 KB) instead of boxes and `largeWaterShare`, and no tile size. `ScenarioEstimate.cachedMegabytes` adds the cached bytes and the towns' cached buildings.
- **`pipeline.ts`:** the size check surveys roads, water, forests (with Forests, sub-tropical or Industries), zones (always) and industries; the downloads use the survey. The zones are added only in sub-tropical.
- **Order:** the collectors were audited and needed no change: `RoadCollector` sorts lines by id; `WaterCollector`, `ForestCollector` and `ZoneCollector` dedupe and OR into masks (`joinWays` sorts); `IndustryCollector` sorts by OSM id; the towns' `TileCounts` adds.
- **`src/test/fakeOverpass.ts`** knows roads (by the layer's classes), water, forests, zones and industries.
- **Tests:**
  - the source: each download's statements; one survey for every download, nothing asked when nothing is wanted; each download's elements handed on; streets per layer on the street cells; a second run from the cache asks nothing, secondary roads ask only their layer, streets on the major layer come from the roads' cells;
  - the pipeline with the real sources on the fake server: the same file from an empty cache and one filled by a larger box, and no request the third time; the same file with every download's cells and elements reversed or shuffled; no request when only the climate (all four), start year, rotation or snow coverage changes; only the minor street layer on a 256-tile map after a 64-tile one; only the industries' requests when Industries is turned on.
- **Behaviour to know:**
  - Forests are downloaded whenever Industries is on, in any climate (for forest sites), and the desert and rainforest areas in every scenario. Both count in the size check.
  - Every water area is downloaded, however small; the measurements of the scenario plan's Phase 3 put the Utrecht box's full water geometry over 59 MB in one request, so cells keep each request small. `BYTES_PER_WATER_ELEMENT` is a guess for Phase 8 to measure.
  - The town streets are still not in the size check: they are only known once the towns are chosen.
  - The sample scripts' disk cache holds the scenario data under the old piece queries; it is downloaded again, under cell keys, on the next `npm run scenarios`, which was not run for this phase.
  - The progress still says "pieces", now counting requests (or road layers when there are several), until Phase 7.

### 6. Elevation in the cache

- `terrarium.ts` reads each tile from the store under `terrarium:z/x/y`. It fetches only the missing tiles (`TERRARIUM_CONCURRENCY` at a time) and stores their PNG bytes as they arrive.
- The heightmap, town and scenario pipelines share it.
- The dev scripts keep their URL cache for tiles, or move them onto the disk store.
- Tests:
  - a second run fetches no tiles;
  - a moved box fetches only the new tiles;
  - a tile is decoded the same from the cache as from the network;
  - an expired tile is fetched again.

**Done when** the tests pass.

**Status (December 2026):** done.

- **`heightmap/sources/terrarium.ts`:** `createTerrariumSource({ deps, decodePng, cache })` (`TerrariumOptions`; the IndexedDB cache by default, none with `null`). Each tile is read from the store under `terrarium:z/x/y`; a missing one is fetched, decoded, and only then stored as its PNG bytes (an `ArrayBuffer`). A cached tile that fails to decode is deleted and fetched again. Reads and fetches both run in the `TERRARIUM_CONCURRENCY` lanes.
- **Shared:** the heightmap and scenario workers both use `createTerrariumSource()`, so one box's outputs share their tiles. (The town JSON reads no elevation.)
- **Dev scripts:** `npm run samples` and `npm run scenarios` pass `cache: null` and keep their URL cache in `.samples/cache/`, so the tiles already there aren't stored twice. `dev/sources.html` also skips the cache, as it checks the server.
- **Tests** (`terrarium.test.ts`): each tile fetched once, a second run from a new source object fetches nothing, a moved box only its new tile; the same elevations from the cache as from the network; an expired tile fetched again; a tile that fails to decode not kept, a damaged entry fetched again; no cache with `null`.
- Reading the body is now its own step, so a body cut off mid-download fails as `network` (it used to show as a decoding failure).

### 7. Sizes and the cache menu

- **Estimates.** `CoastlineEstimate`, `TownEstimate` and `ScenarioEstimate` gain, per download, `cachedMegabytes` (exact, from the index) next to the estimate of what is to download. Elevation joins them with `BYTES_PER_TERRARIUM_TILE`. `needsConfirmation` looks only at what is to download.
- **Progress.** The pipelines report bytes: requests done of all, MB downloaded of the estimate, and MB read from the cache. `ScenarioStage` and the town stages show "from the cache" for a download that is fully covered.
- **`GeneratePanel.svelte`:**
  - the question's rows: "Buildings: about 85 MB (120 MB cached)";
  - its total: "About 140 MB to download, 310 MB from the cache";
  - the progress line, and the result line "Downloaded 140 MB, 310 MB from the cache".
- **`GenerateButton.svelte`:** the menu ends with "Cached downloads: N MB", read from the store when the menu opens.
  - **Clear** calls `clear()`, and is disabled during a run.
  - **Keep** calls `navigator.storage.persist()` and shows "Kept" once granted. It is hidden without `persist()`.
- Tests:
  - estimates with a partly filled memory store;
  - the question is skipped when the cached part is large and the rest is small;
  - the panel's lines;
  - Clear empties the store and is disabled while running;
  - Keep's states with `persist` stubbed.

**Done when** the tests pass.

**Status (December 2026):** done.

- **`src/cache/progress.ts`** (new): `StageBytes` (`downloaded`, `cached`, `estimate`), `ByteProgress` (`onPiece`, `onBytes`), `downloadMeter` (a stage's requests and bytes, emitted on every change), `sumBytes`, and `requestCounter`, which counts the requests of several downloads in turn (the road layers, the street layers) as one, all known so far. Before, several parts counted parts instead of requests.
- **Bytes from the downloads:** `fetchCells` takes `onBytes` and calls it for each cell handed on (its stored size, cached or not). The town source's `places(grid, opts)` (it took a signal), `fetchBuildings`, `fetchLandUse`, the coastlines and every scenario download forward it. Terrarium's `onTile` gets each tile's size and whether it was cached, and `ElevationSource.cachedTiles(tiles)` counts the cached ones (`BYTES_PER_TERRARIUM_TILE`, 91 KB, measured on the samples' 1,052 tiles).
- **Progress:** `Progress`, `TownProgress` and `ScenarioProgress` carry `bytes` on download stages. The estimate comes from the size check (coastlines, buildings, land use, each scenario download) or from the uncached tiles (elevation); places and town streets have none.
- **Estimates:** `ScenarioEstimate.cachedByDownload` (megabytes per download besides the towns'). The coastline and town estimates already had theirs. The questions only ever looked at what is to download, as Phase 4 and 5 left them.
- **`generation.svelte.ts`:** the running state keeps each stage's latest `bytes` (`downloads`); the done state has the run's `DownloadTotals`.
- **`GeneratePanel.svelte`:** `megabytes`, the download stages' lines ("Downloading buildings: 3 of 7 requests, 40 of 85 MB", "Roads: from the cache", "Elevation from the cache: 12 of 40 tiles"), `cachedLabel` under the progress, `downloadedLabel` under every result, "(N MB cached)" after the coastline and building sizes and each scenario row (`scenarioDownloads` keeps a row with much cached and little to download), and `scenarioTotalLabel`.
- **`GenerateButton.svelte`:** the menu ends with "Cached downloads: N MB" (read when it opens), **Clear** (disabled during a run or when empty; the menu stays open) and **Keep** (hidden without `persist()`, "Kept" once granted or already persisted). The cache and `navigator.storage` are props for the tests.
- **Tests:** the meter, sums and request counter; `fetchCells`' bytes, downloaded and cached; a nudged town box's estimate (three columns cached, one to download) and the question skipped however much is cached; the scenario estimate's cached rows; Terrarium's cached-tile count and sizes; the heightmap's elevation bytes and estimate; the panel's lines, the line from the cache while running and the result's line; the menu's size, Clear (and not during a run), Keep's states, and no cache section without a cache.
- **Behaviour to know:**
  - Elevation isn't in the questions' 100 MB: they stay about the OpenStreetMap downloads. A 4096 map's tiles alone can pass 100 MB.
  - The survey's count requests aren't in the bytes (a few kilobytes), nor are `nearest` queries.
  - A stage with nothing to download and nothing cached (an empty area) reads "0 of 0 requests" for a moment, not "from the cache".
  - The menu's figure is the main thread's view of the shared IndexedDB cache; a run in a worker that is still writing isn't counted until the menu is opened again.

### 8. Samples and tuning

- `npm run samples` and `npm run scenarios` run on the disk store. `npm run cachecheck`, a new dev script, runs every sample region through these scenarios and writes a table to the report:
  - the first run;
  - the same box again;
  - nudged by a tenth of its width, east and south;
  - grown and shrunk by a fifth;
  - the next map size;
  - another climate.

  Each row gives the MB downloaded, the MB read from the cache, the requests made and the time.
- Today's piece downloads are measured on the same boxes (from the existing disk cache) to give:
  - the extra cost of all water areas;
  - the extra cost of zones in every climate;
  - the extra cost of every climate's industries;
  - the extra cost of the overhang.
- Tune `CELL_BOX_SHARE`, the coarsest levels, the street cell size, `CELL_BATCH` and `BATCH_MEGABYTES`, and remeasure the bytes-per-element constants for whole cells.
- Settle the spec's open questions on the report, and update the spec, this plan and CLAUDE.md with what was built.

**Done when** `npm run cachecheck` passes for every region, and the report shows that a second run downloads nothing and a nudge downloads roughly the share the box moved.

**Status (December 2026):** done.

- **`npm run cachecheck`** (`src/dev/cachecheck.sample.ts`): for each region, `generateScenario` with every feature and accurate coastlines on, at 1024 tiles, live, into a disk store of its own (`.samples/cachecheck/<region>/`, emptied first unless `KEEP=1`), seven runs in turn. It counts the bytes as the app's progress does, the Overpass and tile requests and the time; after the first run it measures each download's stored cells (elements, bytes each, the share past the box, the share a narrowed download would drop) and the size check's estimates against what came. Each region's section is kept in `<region>.md`, and `report.md` joins them, so regions can be run apart. It fails if the same box downloads anything or a nudge downloads more than 60% of a first run.
- **Results** (all five regions pass):

  | Region | First run | Same box | Nudged | Grown | Shrunk | 2048 tiles | Other climate |
  |---|---:|---:|---:|---:|---:|---:|---:|
  | Utrecht | 355 MB, 42 + 56 requests, 127 s | 0 | 0.5% | 1.3% | 7.0% | 4.9% | 0 |
  | Cluj | 56 MB, 15 + 25, 33 s | 0 | 13.9% | 32.3% | 11.9% | 6.7% | 0 |
  | Innsbruck | 69 MB, 21 + 49, 30 s | 0 | 1.6% | 18.6% | 5.1% | 31.8% | 0 |
  | Hong Kong | 76 MB, 20 + 56, 42 s | 0 | 0.1% | 12.2% | 0.0% | 19.3% | 0 |
  | Las Vegas | 65 MB, 16 + 36, 33 s | 0 | 1.1% | 5.2% | 26.7% | 20.5% | 0 |

  The shrunk box's download is mostly the town streets of the next layer (its tiles cross 35 m) and the finer map's the elevation tiles of the next zoom and the streets; neither is the cache's to save.
- **The cost of not narrowing** (first run, cells as stored): past the box 37% (Utrecht), 15% (Cluj), 29% (Innsbruck), 22% (Hong Kong), 5% (Las Vegas); what narrowing by size and climate would drop 7.9%, 2.3%, 21.7%, 3.9%, 0.7%. All kept (see the spec's open questions); Innsbruck's 9.4 MB of bare rock and scree as desert areas in a temperate map is the one to watch.
- **Tuning:** `CELL_BOX_SHARE`, the coarsest levels, the street cells, `CELL_BATCH` and `BATCH_MEGABYTES` stay: the requests are few and a nudge downloads little. The bytes per element were measured again for whole cells, as all the bytes downloaded over all the elements counted across the regions: roads 930 → 1,000, water 1,500 → 2,600, forests 1,700 → 2,000, desert and rainforest 1,700 → 3,800 (now its own), industries 2,000 → 2,200; buildings (30) and elevation tiles (91 KB) came within 1%. The source's batching estimates follow them.
- **`fetchCells`** now reports a download's bytes per request, as the server sent the answer (what the estimates are of), instead of each cell's compact stored size.
- **Not done as planned:** the old piece downloads weren't reconstructed to compare against. The cost of each choice is measured directly on the cells instead (elements past the box, water areas under a tile, zones outside sub-tropical, sites of other climates), which is what the comparison was for. `npm run samples` and `npm run scenarios` already ran on the disk store since Phases 4 and 5 and weren't rerun.

## Deferred

Checks that need a real browser, to do by hand:

- The IndexedDB quota and `estimate()` in Chrome, Firefox and Safari. Whether 80% is safe.
- `persist()`: Firefox's prompt, and Chrome's silent grant or refusal.
- A private window with storage refused: the run still works.
- The network panel on a second run: no Overpass requests and no tile requests.
- Clearing the cache during an idle moment, and the size shown after.

## Open questions that affect this plan

- None left outside a browser. The cell sizes and the cost of not narrowing were settled in Phase 8 (see its status and the spec's open questions).
