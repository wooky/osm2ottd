# Heightmap Plan

This is the order for building what [spec.md](spec.md) describes. It replaces the Generate stub (`src/generate/stub.ts`) with a pipeline that turns a `GenerateRequest` into a heightmap PNG. Each phase ends with something that can be checked: tests for the pure stages, then a file that OpenTTD imports.

## Approach

- **Verify before building.** Several facts the spec depends on come from reading OpenTTD's source, not from running it. The data sources' terms and cross-origin support are also unconfirmed. Phase 1 checks these first, because a wrong assumption there would change the later phases.
- **Keep stages pure.** Planning, decoding, resampling, sea classification, height mapping and PNG encoding are plain TypeScript functions on numbers and typed arrays. They have no DOM, worker, network or Svelte dependencies, so they run and are tested in Vitest like `src/geo/`.
- **Put data sources behind interfaces.** The pipeline asks an `ElevationSource` for decoded elevation tiles and a `CoastlineSource` for coastline segments. If an open question changes the provider, only one adapter changes.
- **Keep the worker and the UI thin.** The worker only receives a request, runs the pipeline and posts progress and the result. A generation store on the main thread holds the run's state. The panel only reads that store and draws it.
- **Make determinism structural.** Results must not depend on the order in which downloads finish. Stages write into fixed positions, and sums are exact (see Phase 4). The PNG encoder uses fixed settings.

## Stack

| Concern | Choice |
|---|---|
| Worker | Vite module worker: `new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })` |
| PNG encoding | Own chunk writer (IHDR, tEXt, IDAT, IEND, CRC-32) with [fflate](https://github.com/101arrowz/fflate) for zlib (MIT). It gives the same bytes in every browser, unlike `CompressionStream` |
| Elevation PNG decoding | `createImageBitmap` with `colorSpaceConversion: 'none'` and `premultiplyAlpha: 'none'`, drawn to an `OffscreenCanvas`. Phase 7 checks in a real browser that no colour management changes the RGB values. If it does, use a pure-JS PNG decoder instead |
| Coastlines | Overpass API JSON (`out skel geom`), parsed with `JSON.parse`. No library needed |
| Tests | Vitest on the pure stages, with synthetic fixtures. No test touches the network |

All new dependencies are compatible with AGPL-3.0.

Suggested source layout:

```
src/
  heightmap/
    tiles.ts        map tile centers, elevation zoom, covering tile list (plan stage)
    terrarium.ts    RGB to elevation
    resample.ts     one elevation per map tile (mean or bilinear)
    coastline.ts    coastline segments to a sea mask (crossings, fallback)
    heights.ts      grey values and recommended H
    png.ts          8-bit greyscale PNG with text chunks
    fetch.ts        limited concurrency, retries, abort, FetchError
    sources/        ElevationSource (Terrarium) and CoastlineSource (Overpass)
    pipeline.ts     runs the stages, reports progress, honours an AbortSignal
    worker.ts       Web Worker entry: messages in, pipeline, messages out
  generate/
    generation.svelte.ts  run state (idle, running, done, failed), start and cancel
    GeneratePanel.svelte  progress, preview, import instructions, errors
```

## Phases

### 1. Verify assumptions

This phase writes no product code. It answers questions so that the later phases rest on facts. Write the answers into the spec as they are found.

- **OpenTTD**, using a few hand-made PNGs (a gradient, a grey-0 border, an asymmetric marker in one corner):
  - a PNG with the same size as the map imports one pixel per tile;
  - with counter-clockwise rotation, image column 0 is the map's west edge and row 0 is its north edge;
  - grey-0 tiles become sea;
  - which row and column turn into void under free-form edges;
  - the exact labels and allowed range of the heightmap height setting.
- **Elevation source:** check Terrarium's terms for browser use, its CORS headers, and whether decoded RGB values survive `createImageBitmap` unchanged. Decide on the source, or pick the alternative.
- **Sea source:** pick a service that gives ocean polygons for any box. Check its terms, CORS headers, maximum zoom, and whether a tile fully inside the sea carries a polygon.

**Done when** the spec's open questions about OpenTTD behaviour and data sources are answered, or explicitly parked with a fallback.

**Status (December 2026):** done, except the in-game check. The findings are in the spec.
- **OpenTTD:** the behaviour was read from the 15.3 source and the dialog labels were confirmed. Importing the three test images in-game is still to do.
- **Elevation:** Terrain Tiles, fetched directly from S3.
- **Sea/land:** OSM coastlines from the Overpass API. OpenFreeMap was rejected over its terms.
- **Still to check in a real browser:** that `createImageBitmap` leaves Terrarium RGB values unchanged. This is checked in Phase 7.

### 2. Tile geometry

Write these functions in `heightmap/tiles.ts`, with unit tests:

- `mapGrid(request)`: the box in Mercator space, with the map's size and the size of one tile.
- `tileCenter(grid, col, row)`: the Web Mercator point at the center of a map tile.
- `elevationZoom(grid, maxZoom)`: the lowest zoom whose pixels are no larger than the smaller side of a map tile, capped at `maxZoom`.
- `coveringTiles(rect, zoom, marginPx)`: the source tiles that cover the box, grown by a margin in source pixels. Columns wrap modulo 2^zoom, and each tile keeps its unwrapped column for placement, so a box across the antimeridian gets tiles from both sides. The order is fixed: north to south, then west to east.
- `planElevationTiles(request, maxZoom)`: the three together, with a one-pixel margin at the zoom cap for bilinear sampling.

**Done when** the tests cover the zoom cap, a box across the antimeridian, a box near the Mercator latitude limit, and 64 and 4096 tile maps. The tile count for 4096×4096 must stay between 289 and 1,089 (see the spec).

**Status:** done.

### 3. PNG encoder

- `encodeGreyscalePng(pixels, width, height, text)` writes an 8-bit greyscale PNG. Every row uses the Sub filter, and deflate runs at level 9. Text goes in tEXt chunks, or in UTF-8 iTXt when a value isn't Latin-1.
- Test it by decoding the output again: the pixels and text must match, and two encodings of the same input must give identical bytes.

**Done when** the tests pass and a synthetic gradient made with this encoder imports in OpenTTD as expected.

**Status:** built and tested. An independent decoder (Python's PIL) reads its output, text included. A 4096×4096 encode takes about 2.6 s in Node. The OpenTTD import of a ramp made with it is still to do, together with Phase 1's test images.

### 4. Elevation decode and resampling

In `heightmap/resample.ts`:

- `decodeTerrarium(rgba)` returns elevation in units of 1/256 m as integers: `(R × 256 + G) × 256 + B − 32768 × 256`. Integers keep the sums in the next step exact.
- `createResampler(grid, zoom, tiles)` picks the case from the pixel and tile sizes. It returns an object with `add(tile, elevations)` and `finish()`, which gives one elevation in metres per map tile.
  - **Mean case** (pixels no larger than map tiles): each source pixel adds into the map tile containing its center. Sums are `Int32` (a guard rejects zooms that could overflow) and counts are `Uint16`. A tile is dropped once added, so memory is bounded by the map (about 100 MB for 4096², including the output). Because the sums are integers, the result doesn't depend on arrival order.
  - **Bilinear case** (zoom cap reached): the covering tiles are assembled into one mosaic and sampled at each tile center.
  - Both cases require every tile of the cover, exactly once, before `finish()`. A missing download can never be filled in silently.
- `fillGaps(values, known, width, height)` fills map tiles that got no pixel center through rounding at exact alignment. It uses the mean of known neighbours, one ring at a time.
- Test both cases on synthetic tiles: constant, linear ramp, a tile seam, and an antimeridian seam.

**Done when** the tests pass. A ramp must stay a ramp across tile seams in both cases.

**Status:** done. Both cases reproduce a linear ramp across source-tile seams and the antimeridian to within Terrarium's 1/256 m, and give identical output in any arrival order. The worst case for 4096×4096 (1,056 tiles at zoom 8) resamples in about 1.4 s in Node.

### 5. Sea mask from coastlines

Implement [Classifying from coastlines](spec.md#classifying-from-coastlines) in `heightmap/coastline.ts`:

- `wayToTileCoords(grid, way)`: projects an Overpass way into map-tile coordinates. Each point is shifted by a whole turn of longitude if that brings it nearer the box, which lines ways up with a box across the antimeridian.
- `CrossingIndex`: takes coastline ways in map-tile coordinates and keeps, per row and per column, the crossing positions and which side is sea. Crossings use a half-open rule, so a vertex on a line counts once. It never holds the segments themselves, so each Overpass piece can be added and then dropped. Duplicate ways from overlapping pieces are harmless.
- `seaMask(index)`: classifies tiles from row crossings, then column crossings, then from classified tiles in the same row or column. It returns `null` if the box has no crossings at all.
- `sideOfNearest(ways, point)`: the side of a point relative to the nearest segment, for the no-crossings fallback. When the nearest point is a vertex joining two segments (in the same way or in two ways), the turn there decides.
- `resolveUniformSide(...)`: the spec's step 4 (mean elevation, then nearest coastline within 20 km and 200 km, then depth). It takes the coastline query as a function, so it is tested without a network.
- Tests with hand-built coastlines:
  - a straight coast in each of the four directions;
  - a bay and a peninsula;
  - an island ring inside the box, and one that only touches some rows;
  - a coast that crosses only columns;
  - a box across the antimeridian;
  - a coastline that runs exactly through a row of tile centers;
  - a box with no crossings, in both fallback cases.

**Done when** the tests pass.

**Status:** done. As a check on real Overpass data:
- A small Dutch coast box classifies as expected.
- Western Norway (1 million points, 1024×1024 map) classifies in about 150 ms in Node, with the fjords intact.

### 6. Heights

- `toGrey(elevations, sea)`: sea gives 0. Land maps linearly from the lowest land elevation (grey 1) to the highest (grey 255), rounded half up. If all land has one elevation, it gets 1. If there is no land, every tile is 0.
- `recommendedHeight(elevations, sea, metresPerTile)`: an OpenTTD height level is half a tile's width, so a true-scale height is `2 × relief / metresPerTile` levels. The recommendation is that value times an exaggeration factor, rounded and clamped to `[H_MIN, H_MAX]`. Start with an exaggeration of 2 and `H_MIN` = 16. `H_MAX` is 255, OpenTTD's limit for Highest peak. The constants are tuned in Phase 9.
- `landRange(elevations, sea)`: the lowest and highest land elevation, shared by both.
- Test the edge cases above, and that the result is monotonic: higher ground never gets a lower grey value.

**Done when** the tests pass.

**Status:** done, in `heightmap/heights.ts`. Grey values are computed as `1 + ⌊(e − min) × 254 / span + 0.5⌋`, multiplying before dividing, so exact halves round up reliably. Example recommendations with the starting constants:
- Netherlands (512 tiles at 160 m, 50 m relief): 16, the minimum.
- Alps (1024 tiles at 100 m, 3,500 m relief): 140.
- Western Norway (1024 tiles at 215 m, 2,000 m relief): 37.
- Himalaya (4096 tiles at 500 m, 8,000 m relief): 64.

Phase 9 replaced this rule: it is now only the upper limit (`scaleLimit`), and `recommendedHeight` simulates OpenTTD's import to choose `H`.

### 7. Fetching and sources

- `fetch.ts`: run requests with a concurrency limit, retry failed requests with backoff, and cancel everything through an `AbortSignal`. When a request finally fails, the whole run fails with a message naming the source and the reason.
- **Elevation adapter:** Terrarium tiles from S3, at most 6 at a time, retried twice (0.5 s, then 1 s).
- **Coastline adapter** (Overpass):
  - Splits the padded box into pieces of at most 2° × 2°, and in two at 180° if needed.
  - Queries the pieces one at a time and adds each piece's segments to the `CrossingIndex`.
  - `estimateCoastline(box)`: runs the `out count` queries and returns the estimated MB and time, for the size check.
  - Attempts each query 3 times with exponential backoff (2 s, then 4 s), for busy answers (429, 502, 504) and other failures alike. If the last attempt is busy, it fails with a `busy` error and the "try again in a moment" message.
  - Runs the around-queries for the no-crossings fallback.
- Each adapter has a fixed attribution text.
- Test with a mocked `fetch`: concurrency limit, retries, abort, the final error message, and the split into pieces.

**Done when** the tests pass, and from a dev page:
- both adapters fetch real data;
- a decoded Terrarium tile matches the values decoded outside the browser.

**Status:** done. Browser checks (December 2026):
- **Terrarium:** PASS. The browser decodes tile 10/525/337 exactly as Pillow does.
- **Overpass:**
  - The Haarlem box downloaded from the browser and classified correctly (sea in the west, 49%).
  - A 2-way download took 45 s: the server was queueing requests, which the size estimate can't predict.
  - The following Dead Sea query got 502 and showed the busy message, as designed at the time. Busy answers have since been retried: 3 attempts in all.
- **Files:**
  - `heightmap/fetch.ts`: `FetchError` with a kind (`busy`, `http`, `network`, `aborted`, `invalid`), `fetchWithRetry` and `runLimited`.
  - `heightmap/sources/terrarium.ts`: `createTerrariumSource`, with PNG decoding injected (browser: `createImageBitmap` and `OffscreenCanvas`).
  - `heightmap/sources/overpass.ts`: `coastlinePieces`, the queries, `createOverpassSource` (`estimate`, `fetchPieces`, `nearest`) and `needsConfirmation`.
- **Size estimate:** one `out count` query over the union of all pieces, so ways shared by two pieces are counted once. The constants come from the western Norway measurement.
- **Overpass errors:** an answer whose `remark` reports an error (timeout, memory) fails as "too large for the server".
- **Live Overpass from Node:** it rejects Node's default `User-Agent` with 406, as it does curl's. With a generic one it answered 502 "at capacity" on every try (even `/api/status`), so the busy path was exercised live but a full download wasn't.
- **Dev page:** `dev/sources.html` (open `/dev/sources.html` under `npm run dev`) runs both checks in a real browser:
  - The Terrarium check compares tile 10/525/337 with values decoded by Python and Pillow.
  - The Overpass check downloads a small Haarlem box, prints its sea mask, and expects no coastline within 20 km of the Dead Sea.
  - The page isn't part of the production build.

### 8. Pipeline, worker and UI

- `pipeline.ts` runs the stages in order. It reports progress as `{ stage, done, total }` and returns the PNG bytes, the recommended `H` and the file name. A test runs it in Vitest with fake sources, so no worker is needed.
- `worker.ts` passes messages through and transfers the PNG's `ArrayBuffer` to the page.
- `generation.svelte.ts` holds the run's state and starts or cancels runs. Each run uses the request it started with.
- `GeneratePanel.svelte` shows the progress and a Cancel button. On success it shows a preview (an `<img>` of the PNG), starts the download, and shows the import instructions and attribution. On failure it shows the message and a Try again button, with the "try again in a moment" wording for a `busy` error. Pressing Generate during a run asks whether to cancel it.
- The pipeline pauses after the size check when the estimate passes the threshold. The panel asks the player to Continue or Cancel, and the worker waits for the answer.
- Make `GenerateButton`'s default action start a run. Remove `generate/stub.ts` and update `CLAUDE.md`.

**Done when** Generate in `npm run dev` produces a heightmap for a real box, Cancel stops the downloads, and a failed tile shows an error and downloads nothing.

**Status:** built and tested in jsdom. The browser check above is still to do.
- **Pipeline order:** plan, coastline size check (asking the player if large), coastline download, elevation download, classify, heights, encode. Coastlines go before elevation, so a busy Overpass fails the run before any elevation is downloaded.
- **Coastlines are optional** (added after the phase was built): the request's `accurateCoastlines`, set by the "Accurate coastlines" checkbox in the top bar (off by default, kept in the URL as `coastlines=accurate|fast`). When it is off, the pipeline skips the size check and the coastline download, makes sea of every tile at or below 0 m (`heights.ts`, `seaFromElevation`), and credits only the elevation source.
- **Protocol** (`heightmap/protocol.ts`): one worker per run. Cancel terminates it, which also aborts its downloads. The worker asks the page about a large download and waits for the answer. Retries are reported (`fetchWithRetry`'s `onRetry`), so the panel can say "busy, trying again in 4 s (attempt 2 of 3)". During coastline stages it also notes that the server can be slow.
- **Run state** (`generate/generation.svelte.ts`): the class `Generation` takes the run factory as a dependency (`startWorkerRun` in the app, fakes in tests). Reports from a cancelled or replaced run are ignored. The preview's object URL is released when the panel closes or a new run starts.
- **PNG metadata:** `Title`, `Software` (`osm2ottd <version>`), `Description` (import settings), `Copyright` (attribution), and `osm2ottd request` (the request as JSON).
- **Stub:** `generate/stub.ts` is removed. `GenerateButton` still accepts an `onGenerate` prop, which its tests use.

### 9. Tune and check end to end

- Generate the spec's sample regions (Netherlands, Alps, Norwegian fjords, Himalaya) at a few map sizes and import them in OpenTTD with the recommended `H`.
- Measure coastline download size and time for the largest boxes along the fjords. Check the size estimate against them and set the threshold for asking the player.
- Tune the exaggeration factor and `H_MIN` until flat regions aren't one flat plane and mountains read as mountains without turning into walls.
- Check the intent's success criteria: generation takes about a minute for 1024×1024 or smaller, coastlines are within 1–2 tiles, and running twice gives the same file.
- Update the spec with the final formula and with what was learned.

**Done when** the sample regions play well with the recommended `H`, and the docs match what was built.

**Status:** tuned and checked outside the game; playing the sample regions in OpenTTD is still to do. Measurements are in the spec's "Tuning measurements".
- **Method:** a temporary harness ran the real `generateHeightmap` in Node (Terrarium, and Overpass for accurate coastlines) for the four sample regions at 256, 1024 and 2048 tiles. Each result was imported in a simulation of OpenTTD 15.3 (height formula, rotation and `FixSlopes`, from `heightmap.cpp`), measured, and rendered as a hillshade.
- **Finding:** the starting rule (twice true scale) let `FixSlopes` lower 56–72% of mountain land, which renders as ramps and streaks. Streaks start at about 10–16% trimmed.
- **New rule** (`heights.ts`): `recommendedHeight` simulates the import and bisects for the highest `H` that trims at most 10% of land (`MAX_TRIMMED_SHARE`). It is limited above by the old rule (`scaleLimit`, `EXAGGERATION` 2), and below by `H_MIN` 16, which was kept. The TypeScript picks match the simulation in all nine cases. Choosing `H` costs about 0.1 s at 1024 tiles and 2 s at 4096.
- **Success criteria:** the same request gives byte-identical files. Elevation-only runs take under 3 s in Node up to 2048 tiles, so a browser run is bound by its download (30–50 tiles, 3–7 MB, at 1024). The two coastline modes agree within about a tile along real coast. Elevation-only turned 24% of the Netherlands box (the polders) into sea, which accurate coastlines fix, as intended.
- **Coastline threshold:** kept at 100 MB or 2 minutes (see the spec's "Coastline queries"). Accurate coastlines can take minutes when Overpass is busy, beyond the intent's "about a minute"; the player opts into that.
- **Still to do by hand:** import the sample regions in OpenTTD with the recommended `H` and play them, and import the Phase 1 test images.

## Deferred

- **Caching downloaded tiles** across runs (for example with the Cache API), so moving the box slightly doesn't download everything again.
- **Automated browser tests** for the worker and the panel, together with the frontend's.
- **Scenarios**, including the Water, towns, roads and forests features. They build on this pipeline's tile geometry, fetching and worker.

## Open questions that affect this plan

None left. The recommended `H` formula was settled in Phase 9. Confirming OpenTTD's behaviour in-game (Phase 1) is still open, but it doesn't block any phase.
