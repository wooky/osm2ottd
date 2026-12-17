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
  - With 15, a counter-clockwise load sends the towns off the map, as the source suggests (so the version buttons are needed).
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

### 2. Version and name settings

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

### 3. Places

In `towns/places.ts`:

- `parsePlaces(overpassJson, grid, options)`: the spec's [Places](spec.md#places). Keeps `city`, `town` and, with villages, `village`, inside the box; uses ways' and relations' centres; drops nameless places; prefers a node over an area with the same name and type. Each place keeps its type, OSM id and map tile.
- `chooseName(tags, english)`: native `name`, or `name:en`, `int_name`, `name:latin`, `name`.
- `fitName(name)`: at most 31 code points, cut at a word boundary within the last 8 when there is one, without trailing spaces or punctuation.
- `uniqueNames(towns)`: in founding order, later duplicates get ` 2`, ` 3`, refitted to 31 code points.
- Tests: each place type, a place outside the box, a box across the antimeridian, node and area duplicates, each name fallback, names of 31, 32 and 60 code points (including ones with characters outside the Basic Multilingual Plane), and three towns with the same name.

**Done when** the tests pass.

### 4. Buildings per tile

In `towns/buildings.ts` and `towns/tiles.ts`:

- `buildingKind(value)`: the spec's table: town, not town, industry, untyped.
- `heightClass(levels, height, value)`: tall, mid-rise, or unknown, with the spec's thresholds and the mid-rise types.
- `TileCounts(grid)`: per map tile, typed-town, not-town, industry, untyped, tall and mid-rise counts. `addCsv(text)` parses one piece's CSV line by line (latitude, longitude, `building`, `building:levels`, `height`), drops lines outside the box, and adds to the tile holding the point. Invalid numbers count as missing tags. Industry and not-town buildings share one counter (both only lower the town share), so there are 5 counters per tile: `Uint16Array`s that saturate at 65,535, about 170 MB at 4096². If that proves too much for a tab, the 4096 case counts in bands of rows.
- `classifyTiles(counts, grid)`: the spec's [Town tiles](spec.md#town-tiles). The untyped share per tile, or box-wide under 5 typed buildings; the threshold of 4 town buildings per hectare; the density (houses, flats, centre). Returns one byte per tile (0 for not a town tile).
- All thresholds are named constants in one place, for Phase 9.
- Tests: a tile of houses, a tile of sheds, untyped buildings among typed farm buildings and among typed houses, a box where everything is untyped, each density rule, the 40-per-hectare rule, a tile just under and just over the threshold on small and large tiles, and malformed CSV lines.

**Done when** the tests pass, and the central Utrecht CSV from the spec's measurement (13,361 buildings), kept as a test fixture, classifies its old town as centre or flats and its outskirts as houses.

### 5. Land use instead of buildings

In `towns/landuse.ts`:

- `landUseTiles(areas, grid)`: rasterizes `residential` areas as houses and `commercial`/`retail` as flats, by tile centre. Per row of tile centres, it collects the crossings of all of an area's member way segments and fills between pairs (even-odd), so multipolygons need no assembly and inner rings work. Where areas overlap, flats win over houses.
- Tests: a square, a polygon with a hole made of two member ways, a multipolygon whose outer ring is split over three ways, overlapping residential and retail, a box across the antimeridian, and an area larger than the box.

**Done when** the tests pass.

### 6. Choosing towns and writing the file

In `towns/choose.ts` and `towns/output.ts`:

- `chooseTowns(places, tiles, grid)`: the spec's [Choosing towns](spec.md#choosing-towns): clusters of touching town tiles, tile assignment to the nearest place in the cluster (or within 20 tiles), targets with the 0.6 house share, order with its tie-breaks, positions clamped 12 tiles from the edges, spacing of 20 tiles (Manhattan) with dropped towns' populations merged into the nearest kept one, and `city` from `place=city`. Returns the towns and the count dropped for spacing.
- `townCoordinates(col, row, grid, version)`: the spec's formulas for 15 (clockwise) and 16 (counter clockwise).
- `townsJson(towns, grid, version)` and `townsFileName(grid, version)`.
- Tests:
  - Coordinates: for every corner and the middle of 64×64, 512×256 and 4096×4096 maps, for both versions, OpenTTD's own formula (re-implemented in the test with single-precision rounding, `Math.fround`) lands on the intended tile. Every `x` and `y` is strictly between 0 and 1.
  - Choosing: two towns sharing a cluster, a cluster with no place, a place with no tiles, two towns 19 and 20 tiles apart, a town near the edge, ties in population.
  - Output: field order, the `osm` field, 6 decimals, identical text for identical input.

**Done when** the tests pass.

### 7. Town source

`towns/sources/overpass.ts`, a `TownSource` on the existing Overpass helpers (`fetchWithRetry`, busy handling, attribution):

- `places(box)`: the places query.
- `pieces(box)`: 0.5° × 0.5° pieces, split at 180°.
- `countBuildings(pieces)`: one request with an `out count` per piece. Pieces over 1 million buildings are split into four and counted again. Returns the pieces to download (empty ones dropped) and the estimate (buildings, MB at 30 bytes each).
- `fetchBuildings(pieces, onPiece)` and `fetchLandUse(pieces, onPiece)`: one piece at a time, handing each piece's text to the caller and keeping nothing.
- `needsConfirmation(estimate)`: above 100 MB.
- Tests with a mocked `fetch`: the queries, piece splitting and re-counting, the CSV and JSON handed over, retries, busy, abort.

**Done when** the tests pass, and the dev page (`dev/sources.html`) gets a towns check: places and buildings for a small box from a real browser, classified and printed as an ASCII map of town tiles.

### 8. Pipeline, worker and UI

- `towns/pipeline.ts` runs the spec's [Pipeline](spec.md#pipeline): places, the size check (asking when large), buildings or land use, town tiles, towns, the file. Progress as `{ stage, done, total }`. It returns the JSON text, the file name, the towns (for the panel), the number dropped and the attribution. Tested in Vitest with fake sources, like the heightmap pipeline.
- `towns/protocol.ts` and `towns/worker.ts`, like the heightmap's. The large-box question has three answers: buildings, land use, cancel.
- **Run state:** `Generation` handles both kinds of run. A run remembers its kind; the result is a heightmap result or a towns result; starting either kind during a run asks whether to cancel it. `startRun` takes the kind, and `workerRun.ts` starts the matching worker.
- **Panel:** the towns stages and their labels, the three-way question, the "nothing found" message, and the result: town count, the ten largest, the number dropped, **Download again**, the version's import instructions, the font note for native names, and the attribution.
- **Generate menu:** Generate town JSON becomes `supported`, still only while Cities and towns is on.
- Update `CLAUDE.md` and the frontend spec.

**Done when** in `npm run dev`, Generate town JSON for a real box produces a file, Cancel stops the downloads, a large box asks first, and the file loads in OpenTTD 15 and 16 on the heightmap of the same selection.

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
- **Once OpenTTD 16 is released**, the version buttons and their default may change. That touches only Phase 2's settings and the instructions.
