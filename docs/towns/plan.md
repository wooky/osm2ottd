# Town Data Plan

This is the order for building what [spec.md](spec.md) describes: **Generate town JSON**, a file of real towns for OpenTTD's Scenario Editor (**Load from file**), plus the OpenTTD version choice it needs. Each phase ends with something that can be checked: tests for the pure stages, then a file that OpenTTD loads.

## Approach

- **Verify before building.** The spec's OpenTTD facts were read from the source of 15.3 and 16, not observed, and the Overpass sizes come from one city. Phase 1 checks the facts that would change the design: the town positions in both rotations, and whether Overpass can count and deliver buildings for large boxes.
- **Reuse the heightmap's foundations.** The tile grid (`heightmap/tiles.ts`), fetching with retries and abort (`heightmap/fetch.ts`), the Overpass pieces and busy handling (`heightmap/sources/overpass.ts`), the run state and the panel already exist. Code moves into a shared place only when a second user needs it, not before.
- **Keep stages pure.** Parsing places, counting buildings per tile, classifying tiles, choosing towns and writing the JSON are plain TypeScript on numbers and typed arrays, tested in Vitest with synthetic data. Only the source adapter touches the network.
- **Bound memory by the map, not the data.** Buildings arrive as CSV, piece by piece. Each piece is parsed line by line into per-tile counters and dropped, so a box with millions of buildings needs only a few counters per map tile.
- **Make determinism structural.** Per-tile counts don't depend on arrival order. Every ordering (places, towns, duplicates) has a full tie-break ending in the OSM id.

## Stack

| Concern | Choice |
|---|---|
| Worker | A second Vite module worker, `towns/worker.ts`, one per run like the heightmap's |
| Places and land use | Overpass JSON (`out tags center`, `out geom`), parsed with `JSON.parse` |
| Buildings | Overpass CSV (`out center`, tab-separated, no header), parsed line by line. No library needed |
| Counts | Overpass `out count`, one statement per piece in a single request |
| JSON output | `JSON.stringify` with fixed key order; `x` and `y` written with 6 decimals |
| Tests | Vitest with synthetic fixtures. No test touches the network |

No new dependencies.

Suggested source layout:

```
src/
  towns/
    places.ts       Overpass places to settlements: type, name choice, truncation, duplicates
    buildings.ts    building kinds, CSV line parsing, per-tile counters
    tiles.ts        town tiles and densities from the counters (and from land use)
    landuse.ts      land-use areas to town tiles (even-odd fill per row)
    choose.ts       clusters, assignment, targets, order, spacing, positions
    output.ts       coordinates per OpenTTD version, JSON text, file name
    sources/overpass.ts  TownSource: places, counts, building pieces, land-use pieces
    pipeline.ts     runs the stages, reports progress, honours an AbortSignal
    protocol.ts     worker messages
    worker.ts       Web Worker entry
  generate/
    generation.svelte.ts  run state, now for heightmap and town runs
    GeneratePanel.svelte  progress, questions, results and instructions for both
```

## Phases

### 1. Verify assumptions

This phase writes no product code. Write the answers into the spec as they are found.

- **OpenTTD 15 and 16, in-game**, with a hand-made heightmap (a flat plateau with an asymmetric marker in one corner) and a hand-written town file with four towns near the corners and one in the middle:
  - With 16 and counter-clockwise rotation, and with 15 and clockwise rotation, each town is founded on the tile the spec's formulas aim at.
  - With 15, a counter-clockwise load misplaces the towns as the emulation predicts (so the version buttons are needed).
  - The same PNG loaded clockwise is turned by 90°, not mirrored, and the map size to choose is `H × W`.
  - A town 11 tiles from the edge, two towns 19 tiles apart, a 32-character name and a duplicate name each fail as the source says, leaving a sign.
  - The labels and steps in the spec's import instructions, in the Scenario Editor.
  - Whether the town file must really be loaded before saving (the rotation isn't saved).
  - Roughly how close towns get to their target `population`, for a few targets from 500 to 50,000.
- **Overpass:**
  - The places query, on a box with cities, towns and villages mapped as nodes and as areas.
  - How long `out count` on buildings takes for a city box, a regional box (the Netherlands at about 260 km) and a sparse one (western Norway), and whether one request with an `out count` per 0.5° piece is faster than one union count.
  - Bytes per building and download time for the building CSV on a few pieces, including a piece of about 1 million buildings (does it time out?).
  - The land-use query's size for the same boxes.
- **Fonts:** how OpenTTD 15 shows a town name in Chinese or Arabic script with its default settings.

**Done when** each item above is confirmed or the spec is changed to match what was found.

**Status (December 2026):** the checks that can run outside the game are done; the in-game checks are packed and waiting.
- **Positions, emulated:** OpenTTD's town-placement arithmetic, compiled in C with single-precision floats and the file's 6-decimal values, lands every town on its intended tile, for both versions, at every allowed position on every map size from 64 to 4096 (111,440 positions).
- **The 15.x bug, emulated:** with x86 builds, the counter-clockwise formula wraps around and puts each town at X + 3, Y − 1 from its target; with ARM builds (Apple Silicon) it gives 0 and piles towns on the map edge. It is undefined behaviour, so it can't be compensated for. Clockwise for 15 stands. The spec's wording was corrected (it had said "off the map").
- **In-game test pack:** `dev/openttd-tests/towns/` was to hold two heightmaps, town files for 15 and 16, the expected probe tiles, and a README with the steps and what to report. It covers the positions (exact, through signs left by probe towns aimed into a lake), turned versus mirrored, the name rules, whether the rotation is saved, growth towards targets from 500 to 50,000, and four non-Latin names. **Still to run, in OpenTTD 15 and 16.** (December 2026, Phase 9: the pack is not in the repository or its history; it has to be made again, or the Phase 9 sample files used instead.)
- **Overpass** (December 2026, from Node with a generic `User-Agent`; most first attempts got 502 and the retry succeeded):
  - Places for the Netherlands box: 3,199 places, 1.3 MB, 92 s.
  - A single `out count` over that box ran out of server memory; one request with 40 per-piece counts took 67 s. Per-piece counting is the only way.
  - Buildings: 15.9 million in the Netherlands box (about 477 MB), 471,000 in the fjord box (about 14 MB). The densest 0.5° piece (1.18 million buildings) downloaded as CSV in 44 s, 34.4 MB, 29.3 bytes per building, without timing out.
  - Land use for that piece: 11,578 areas, 18.5 MB, only about half the bytes of its buildings. So the large-box question now offers both lighter ways: land use, and places only (no sizes).
- **Not done:** the fonts check (in the test pack) and the land-use count for the whole Netherlands box (Overpass stayed busy, and the piece measurement already answered the question).

### 2. Version and name settings

> **Superseded (December 2026):** OpenTTD 16 is released and the version setting below has been removed; only OpenTTD 16 is supported. The name setting stays.

The settings the spec adds, end to end in the frontend, before any town code:

- `GenerateRequest` gets `openttd: 15 | 16`. The selection store holds it, the URL keeps it as `ottd=15|16` (default 15), and `request.ts` copies it.
- The Generate menu gets the two version buttons, **OpenTTD 15** and **OpenTTD 16**, as a choice above the outputs, reachable with the keyboard. The menu's tests cover the choice and that it ends up in the request.
- The Towns feature gets the option **English names** (`englishNames`), off by default, kept in the URL with the other options.
- **Heightmap step** (the spec's "Changes to the heightmap step"):
  - `heights.ts`: `importHeights` and `recommendedHeight` take the rotation, so the slope-fixing simulation scans the map as OpenTTD will.
  - The panel's import instructions use the version's rotation, map size order and void edges.
  - The PNG's `Description` text names the rotation.
- Update the frontend spec's configuration and URL sections, and `CLAUDE.md`.

**Done when** check, lint and tests pass, and a heightmap generated for OpenTTD 15 shows clockwise instructions with the map size `H × W`.

**Status (December 2026):** built.

- `src/state/openttd.ts` holds the versions (default 15) and each version's rotation. The selection store, the URL (`ottd=`) and the request carry `openttd`.
- The Generate menu has the two version buttons (`menuitemradio`) above the outputs; arrow keys reach them, and opening the menu still focuses the first output.
- The Towns feature has **English names** (`englishNames`, off), and its description now says towns are sized from their buildings.
- `heights.ts`: `importHeights`, `trimmedShare` and `recommendedHeight` take the rotation; `mapDimensions` gives OpenTTD's map size for it. A test checks that a clockwise import equals a counter-clockwise import of the turned image.
- The pipeline simulates the version's rotation and names the version, map size and rotation in the PNG's `Description`. The result panel's instructions show the version, the map size in its order, the rotation and the void column (west for clockwise).
- **Still to check by hand:** a heightmap made for OpenTTD 15 and loaded clockwise in 15 looks right and loses its north row and west column.

### 3. Places

In `towns/places.ts`:

- `parsePlaces(overpassJson, grid, options)`: the spec's [Places](spec.md#places). Keeps `city`, `town` and, with villages, `village`, inside the box; uses ways' and relations' centres; drops nameless places; prefers a node over an area with the same name and type. Each place keeps its type, OSM id and map tile.
- `chooseName(tags, english)`: native `name`, or `name:en`, `int_name`, `name:latin`, `name`.
- `fitName(name)`: at most 31 code points, cut at a word boundary within the last 8 when there is one, without trailing spaces or punctuation.
- `uniqueNames(towns)`: in founding order, later duplicates get ` 2`, ` 3`, refitted to 31 code points.
- Tests: each place type, a place outside the box, a box across the antimeridian, node and area duplicates, each name fallback, names of 31, 32 and 60 code points (including ones with characters outside the Basic Multilingual Plane), and three towns with the same name.

**Done when** the tests pass.

**Status (December 2026):** built, in `src/towns/places.ts` with 20 tests.

- `Place` holds the type, OSM type and id, the fitted name, the map tile (`col`, `row`) and the Mercator point (unwrapped like the grid, for the distances in Phase 6).
- A node replaces an area of the same type and name only within 20 km (`SAME_PLACE_METRES`), so two far-apart places that share a name both stay.
- With native names, a place with no `name` falls back to `name:en`, `int_name` or `name:latin` rather than being dropped.
- `parsePlaces` sorts its result by OSM type and id, so it doesn't depend on the response order. `comparePlaces` is the founding-order tie-break (type, name, OSM id) for Phase 6 and for places only.

### 4. Buildings per tile

In `towns/buildings.ts` and `towns/tiles.ts`:

- `buildingKind(value)`: the spec's table: town, not town, industry, untyped.
- `heightClass(levels, height, value)`: tall, mid-rise, or unknown, with the spec's thresholds and the mid-rise types.
- `TileCounts(grid)`: per map tile, typed-town, not-town, industry, untyped, tall and mid-rise counts. `addCsv(text)` parses one piece's CSV line by line (latitude, longitude, `building`, `building:levels`, `height`), drops lines outside the box, and adds to the tile holding the point. Invalid numbers count as missing tags. Industry and not-town buildings share one counter (both only lower the town share), so there are 5 counters per tile: `Uint16Array`s that saturate at 65,535, about 170 MB at 4096². If that proves too much for a tab, the 4096 case counts in bands of rows.
- `classifyTiles(counts, grid)`: the spec's [Town tiles](spec.md#town-tiles). The untyped share per tile, or box-wide under 5 typed buildings; the threshold of 4 town buildings per hectare; the density (houses, flats, centre). Returns one byte per tile (0 for not a town tile).
- All thresholds are named constants in one place, for Phase 9.
- Tests: a tile of houses, a tile of sheds, untyped buildings among typed farm buildings and among typed houses, a box where everything is untyped, each density rule, the 40-per-hectare rule, a tile just under and just over the threshold on small and large tiles, and malformed CSV lines.

**Done when** the tests pass, and the central Utrecht CSV from the spec's measurement (13,361 buildings), kept as a test fixture, classifies its old town as centre or flats and its outskirts as houses.

**Status (December 2026):** built, in `src/towns/buildings.ts`, `tiles.ts`, `grid.ts` (where points fall on the grid, tile areas per row) and `tuning.ts` (every constant), with 41 tests including places.

- **Five counters, as planned**, but split differently: `town`, `other` (not town and industry), `untyped`, and `tall` and `mid` among the `town` buildings. An untyped building tagged mid-rise or tall goes into `town`, so every `town` building is a "known-height" one and no sixth counter is needed. The spec says so now.
- **The density rule changed.** With the spec's rule, nearly every tile of central Utrecht and of Tuindorp (1920s terraced houses, no mid-rise buildings) came out as flats: the Dutch building register maps each terraced house as its own building, 40–80 per hectare. The 40-per-hectare rule now applies only where fewer than half of a tile's town buildings have a known height (`FLATS_DENSITY_MAX_KNOWN_SHARE`), as a fallback for untyped areas. The spec is updated.
- **Utrecht fixture** (`src/towns/fixtures/utrecht-centre.tsv`, re-downloaded, the same 13,361 buildings, ODbL note alongside): on about 100 m tiles, over 80% of the town tiles within 500 m of the Dom are flats or centre, most town tiles on the terraced west edge are houses, and the office towers by the station are centre. 164 buildings fall outside the box (Overpass returns ways that cross it; their centres lie outside).
- Tile areas use each row's latitude, since Mercator tiles shrink towards the poles.
- Memory is as planned (about 168 MB of counters at 4096²); counting in bands is left for Phase 8 if a tab struggles.

### 5. Land use and places only

In `towns/landuse.ts`:

- `landUseTiles(areas, grid)`: rasterizes `residential` areas as houses and `commercial`/`retail` as flats, by tile centre. Per row of tile centres, it collects the crossings of all of an area's member way segments and fills between pairs (even-odd), so multipolygons need no assembly and inner rings work. Where areas overlap, flats win over houses.
- Tests: a square, a polygon with a hole made of two member ways, a multipolygon whose outer ring is split over three ways, overlapping residential and retail, a box across the antimeridian, and an area larger than the box.

**Done when** the tests pass.

**Status (December 2026):** built, in `src/towns/landuse.ts` with 10 tests.

- `landUseTiles(json, grid, out?)` adds one Overpass response into a tile array (the same bytes as `classifyTiles`), so pieces of a large box add up in one array; an area that comes in two pieces fills the same tiles twice.
- Ways are closed if their ends differ. Of relations, only `type=multipolygon` counts, and of its members only ways, whatever their role. Overpass gaps (`null` points) split a line.
- Each line is unwrapped point to point, then shifted by whole turns to lie nearest the box, so areas across the antimeridian work.
- **Places only** needs no code of its own here: it is choosing towns without town tiles, which Phase 6 does (its tests include it).
- **Real data:** the Ruhr piece from Phase 1 (11,578 areas, 18.5 MB) fills a 512 × 512 grid in 83 ms; 24% of its tiles become town tiles.

### 6. Choosing towns and writing the file

In `towns/choose.ts` and `towns/output.ts`:

- `chooseTowns(places, tiles, grid)`: the spec's [Choosing towns](spec.md#choosing-towns): clusters of touching town tiles, tile assignment to the nearest place in the cluster (or within 20 tiles), targets with the 0.6 house share, order with its tie-breaks, positions clamped 12 tiles from the edges, spacing of 20 tiles (Manhattan) with dropped towns' populations merged into the nearest kept one, and `city` from `place=city`. Returns the towns and the count dropped for spacing.
- `townCoordinates(col, row, grid, version)`: the spec's formulas for 15 (clockwise) and 16 (counter clockwise).
- `townsJson(towns, grid, version)` and `townsFileName(grid, version)`.
- Tests:
  - Coordinates: for every corner and the middle of 64×64, 512×256 and 4096×4096 maps, for both versions, OpenTTD's own formula (re-implemented in the test with single-precision rounding, `Math.fround`) lands on the intended tile. Every `x` and `y` is strictly between 0 and 1.
  - Choosing: places only (no town tiles at all: ordered by type, population 0), two towns sharing a cluster, a cluster with no place, a place with no tiles, two towns 19 and 20 tiles apart, a town near the edge, ties in population.
  - Output: field order, the `osm` field, 6 decimals, identical text for identical input.

**Done when** the tests pass.

**Status (December 2026):** built, in `src/towns/choose.ts` and `output.ts` with 30 tests.

- `chooseTowns(places, tiles | undefined, grid)` returns `{ towns, dropped }`; each `Town` has its fitted, unique name, population, `city`, the clamped pixel (`col`, `row`) and `osm` (`node/123`). `undefined` tiles is places only.
- **Distances run between tile centres** (the place's tile, not its exact point), so they are exact and a tie is a real tie, broken by the founding-order tie-break (type, name, OSM id). Mercator points made distances depend on rounding noise.
- **Order after merging:** spacing walks the order by the places' own populations; once dropped places' populations are merged into their nearest kept town (Manhattan, ties to the town founded first), the kept towns are sorted again, so the file is largest first. Duplicate names get their numbers in that final order.
- Nearest-place search uses a 16-tile bucket index when a cluster holds more than 16 places; spacing uses a hash of 20-tile cells. A 4096² map, 35% town tiles in one giant cluster, with 3,200 places, takes about 1.2 s.
- `ORPHAN_CLUSTER_TILES` (20) is in `tuning.ts`; `EDGE_TILES` (12) and `SPACING_TILES` (20) are OpenTTD's and live in `choose.ts`.
- **Coordinates:** OpenTTD's scaling, re-implemented with `Math.fround`, lands on the intended tile at the corners and middle of 64², 512 × 256 and 4096² for both versions, and at every allowed pixel of 512 × 256.
- `townsJson` writes one town per line (`[]` when empty); `townsFileName` reuses `heightmapFileName`.

### 7. Town source

`towns/sources/overpass.ts`, a `TownSource` on the existing Overpass helpers (`fetchWithRetry`, busy handling, attribution):

- `places(box)`: the places query.
- `pieces(box)`: 0.5° × 0.5° pieces, split at 180°.
- `countBuildings(pieces)`: one request with an `out count` per piece for buildings and one for land-use areas. Pieces over 1 million buildings are split into four and counted again. Returns the pieces to download (empty ones dropped) and the estimates for buildings (MB at 30 bytes each) and land use (MB at 1.6 KB per area).
- `fetchBuildings(pieces, onPiece)` and `fetchLandUse(pieces, onPiece)`: one piece at a time, handing each piece's text to the caller and keeping nothing.
- `needsConfirmation(estimate)`: above 100 MB.
- Tests with a mocked `fetch`: the queries, piece splitting and re-counting, the CSV and JSON handed over, retries, busy, abort.

**Done when** the tests pass, and the dev page (`dev/sources.html`) gets a towns check: places and buildings for a small box from a real browser, classified and printed as an ASCII map of town tiles.

**Status (December 2026):** built, in `src/towns/sources/overpass.ts` with 17 tests (and one more for `addCsv`); the dev page has a **Check towns** button.

- **Shared with coastlines:** `heightmap/sources/overpass.ts` now exports `splitBounds` (a box to pieces, split at 180°), `overpassRequest` and `overpassJson` (retries, busy handling, error remarks), `bbox` and `fmt`. The town source passes its own source name ("Town data") and busy message.
- `TownSource`: `places(grid, includeVillages)`, `count(pieces)`, `fetchBuildings(pieces, onData)` and `fetchLandUse(pieces, onData)`, all with progress and an `AbortSignal`. `count` returns the pieces to download for each way (empty ones dropped, in map order after splitting), the totals and the sizes in MB; `needsConfirmation` is buildings over 100 MB.
- **Changes from the plan:** the places query asks for villages only when they are included (they were 85% of the Netherlands' places); land use is queried as `wr`, not `nwr`; counts go 40 pieces to a request rather than all in one; `TileCounts.addCsv` takes the piece, so a building across a piece border counts once; a CSV piece much shorter than its count fails the run, since CSV can't carry Overpass's error remark.
- **Real data** (from Node with a generic `User-Agent`, December 2026), the dev page's 7 × 7 km box around Amersfoort on 64 × 64 tiles: places 43 s, counts 50 s, buildings 36 s (67,640 buildings, 1.9 MB, 28.4 bytes each, one busy retry), land use 37 s. Amersfoort (city) and Leusden come out as towns, Stoutenburg is dropped for spacing; from buildings Amersfoort gets 22,853 and Leusden 4,376, from land use 10,200 and 5,339. Most of the time was Overpass's queue, not the download: for a box this small, the whole run took about 2½ minutes, beyond the intent's minute. Phase 8 should keep that in mind (for example skipping the count for small boxes); Phase 9 measures it properly. The buildings map shows flats scattered through Amersfoort's suburbs, for Phase 9's tuning.
- **Still to check by hand:** the dev page's button in a real browser (the code is the same as the Node run, but CORS and the browser's own `User-Agent` are untested for these queries).

### 8. Pipeline, worker and UI

- `towns/pipeline.ts` runs the spec's [Pipeline](spec.md#pipeline): places, the size check (asking when large), buildings, land use or neither, town tiles, towns, the file. Progress as `{ stage, done, total }`. It returns the JSON text, the file name, the towns (for the panel), the number dropped and the attribution. Tested in Vitest with fake sources, like the heightmap pipeline.
- `towns/protocol.ts` and `towns/worker.ts`, like the heightmap's. The large-box question has four answers: buildings, land use, places only, cancel.
- **Run state:** `Generation` handles both kinds of run. A run remembers its kind; the result is a heightmap result or a towns result; starting either kind during a run asks whether to cancel it. `startRun` takes the kind, and `workerRun.ts` starts the matching worker.
- **Panel:** the towns stages and their labels, the four-way question with each way's size, the "nothing found" message, and the result: town count, the ten largest, the number dropped, **Download again**, the version's import instructions, the font note for native names, and the attribution.
- **Generate menu:** Generate town JSON becomes `supported`, still only while Cities and towns is on.
- Update `CLAUDE.md` and the frontend spec.

**Done when** in `npm run dev`, Generate town JSON for a real box produces a file, Cancel stops the downloads, a large box asks first, and the file loads in OpenTTD 15 and 16 on the heightmap of the same selection.

**Status (December 2026):** built; the in-browser and in-game checks are still to do.

- `towns/pipeline.ts` (`generateTowns`, 8 tests with a fake source), `protocol.ts` and `worker.ts`, like the heightmap's. Stages: `places`, `count`, `buildings` or `land-use`, `towns` (town tiles and choosing), `write`. A box with no places stops after the places query and returns no towns and no file, without counting buildings.
- **Run state:** `Generation.start(kind, request)`; the state carries the run's kind (`output`), and results carry `kind: 'heightmap' | 'towns'`. The large-download question is one `question` field (`coastline` or `towns`), answered with `answer('continue' | sizing)` or `answer(null)` to cancel; in the worker, cancelling terminates it, so the pipeline's `chooseLarge` only ever gets a way. A run with no towns has no file: nothing is downloaded and **Download again** isn't shown. `workerRun.ts` starts the matching worker; both are bundled.
- **Panel:** "Generating town file", the town stage labels, a busy note ("can take a few minutes when it's busy, even for a small area"), the four-way question with each way's size, and `TownsResult.svelte`: the count, the ten largest with populations (none for places only), the drops, the file name with **Download again**, the steps for the version (including the heightmap's file name, and "the value shown when you generated the heightmap" for Highest peak, since a town run doesn't know it), the places-only and signs notes, and the attribution.
- **Font note:** shown only when a name has letters outside Latin, Greek and Cyrillic, rather than whenever native names are on, so a Dutch box doesn't get it. The spec says so now.
- **Generate menu:** Generate town JSON is supported, still only while Cities and towns is on.
- **Still to check by hand:** in `npm run dev`, a real box produces a file, Cancel stops the downloads, a large box asks first; and the file loads in OpenTTD 15 and 16 on the heightmap of the same selection.

### 9. Tune and check end to end

- Generate heightmaps and town files for sample regions, at 256, 1024 and 2048 tiles:
  - the Netherlands (dense, well-typed buildings, polders);
  - a mostly untyped region (for example parts of Eastern Europe or South America);
  - a mountain region with towns in valleys (the Alps);
  - a high-rise city (for example Hong Kong or New York).
- Load them in OpenTTD 15 (clockwise) and 16 (counter clockwise). Check how many towns fail to found and why, whether towns sit on their real positions, and whether their sizes look like the real towns on the map.
- Tune the town-tile threshold, the density thresholds, the populations per house tile and the house share. Check whether OpenTTD reaches the targets, and whether flats and centres actually appear in the right towns.
- Measure counting and downloading for the large boxes, and set the size threshold.
- Check the intent's success criteria: nearly every town founded, towns within a few tiles of the map, the same file for the same request, about a minute for a typical box when Overpass isn't busy.
- Update the spec with the final constants and what was learned.

**Done when** the sample regions load with nearly all their towns, at sizes that look right, in both versions, and the docs match what was built.

**Status (December 2026):** the checks outside the game are done; the in-game half is waiting.

- **Sample tool:** `npm run samples` (`src/dev/samples.sample.ts`, its own Vitest config so `npm test` never runs it) runs the real heightmap and town pipelines from Node for four regions (`SAMPLES=nl,cluj,alps,hk`) at 256, 1024 and 2048 tiles (`SIZES=`), and writes the PNG, the town files for 15 and 16 and a report to `.samples/out/<region>/`. Every download is cached in `.samples/cache/` (110 MB for the four regions), so reruns after a change to `tuning.ts` are offline and take seconds. The report gives per size and version: Highest peak, stage times, whether a rerun gives the same bytes, towns and drops, towns aimed at sea and with no land within 16 tiles, the 15 largest towns, building type shares and town-tile density shares.
- **Regions** (square boxes): Utrecht and Amersfoort (40 km; 922,000 buildings, 43% untyped), Cluj-Napoca (30 km; 56,000, 67% untyped), Innsbruck (40 km; 85,000, 77% untyped), Hong Kong (30 km; 83,000, 27% of town buildings tall).
- **Determinism:** every region, size and version gave identical bytes on a rerun.
- **Fixed: small tiles.** At 2048 tiles (15–20 m) towns broke into specks and dense-looking flats (see the spec's "Is the tile a town tile?"). Tiles under about 70 m are now measured over a neighbourhood about 100 m across (`SAMPLE_METRES`, `sampleRadius` in `tiles.ts`). The town-tile share now holds across sizes (Netherlands 18.4%, 17.9%, 17.5%; Cluj 4.9%, 4.7%, 4.9%; Hong Kong 5.3%, 4.8%, 5.1%), and so does the density mix.
- **Faster: places and counts in one request** for boxes of up to 4 pieces (`TownSource.survey`). With Overpass at capacity, every request waited about 40 s whatever it asked for: places alone 43–44 s, places and counts together 44–49 s, so a small box saves 30–35 s. A small box still took about 90 s from scratch (places and counts, then buildings), above the intent's minute; how long it takes when the server isn't busy is still to measure.
- **Water:** with elevation-only sea, 1–2 of the 26 Dutch towns aim at a sea tile, all with land within 16 tiles, so OpenTTD should still found them.
- **Cluj-Napoca:** the 30 km box has one town; the places around it (Florești and others, some larger than many towns) are `village`s in OSM. Include villages is the answer there; nothing to change.
- **Size threshold:** kept at 100 MB; no sample region came near it (the Netherlands box measured in Phase 1 is still the reference: 477 MB).
- **Found, for the in-game check:** targets grow past what OpenTTD can reach (Utrecht 737,000 at 2048 tiles; see the spec's open questions).
- **OpenTTD automation:** `LoadTownData` can only be started from the GUI, and a game script can't stand in for it (in a game, new houses count only when finished and a founded city isn't enlarged, unlike in the Scenario Editor). A build of OpenTTD 15.3 from source with a small test hook (load a town file once the editor's heightmap is generated, print the towns and signs, save a minimap, quit) would run the whole check headless with `-v null`. Not pursued (December 2026): no patched OpenTTD; the in-game checks are done by hand in the Steam build.
- **Still to do in-game**, in OpenTTD 15 (clockwise) and 16 (counter clockwise), with the sample files: how many towns fail to found and why, whether they sit on their real positions, whether they reach their targets and how long loading takes for large targets, whether flats and centres appear in the right towns; then tune the populations per tile and the house share, and decide on capping targets.

## Deferred

- **Wikidata names**, for places without an English name in OSM.
- **Moving towns off water** using the heightmap's sea mask, instead of relying on OpenTTD's 16-tile search.
- **Other climates'** house populations.
- **Caching** places and buildings across runs.
- **Scenarios**, which add roads and the other features on top of this step's towns.

## Open questions that affect this plan

These come from [spec.md](spec.md):

- **Counting speed** affects Phase 7. If `out count` on buildings is too slow for large boxes, the size check estimates from a sample of pieces instead.
- **Tuning** affects Phases 4 and 9. Phase 4 sets up the rules; Phase 9 fixes the constants.
- **OpenTTD 16 was released** (December 2026), and the version buttons were removed: only OpenTTD 16 is supported, with the heightmap loaded counter clockwise. Phase 2's version setting, the clockwise import and `src/state/openttd.ts` are gone; the in-game checks below need only OpenTTD 16.
