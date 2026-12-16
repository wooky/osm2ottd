# Heightmap Plan

This is the order for building what [spec.md](spec.md) describes. It replaces the Generate stub (`src/generate/stub.ts`) with a pipeline that turns a `GenerateRequest` into a heightmap PNG. Each phase ends with something that can be checked: tests for the pure stages, then a file that OpenTTD imports.

## Approach

- **Verify before building.** Several facts the spec depends on come from reading OpenTTD's source, not from running it. The data sources' terms and cross-origin support are also unconfirmed. Phase 1 checks these first, because a wrong assumption there would change the later phases.
- **Keep stages pure.** Planning, decoding, resampling, sea classification, height mapping and PNG encoding are plain TypeScript functions on numbers and typed arrays. They have no DOM, worker, network or Svelte dependencies, so they run and are tested in Vitest like `src/geo/`.
- **Put data sources behind interfaces.** The pipeline asks an `ElevationSource` for decoded elevation tiles and a `SeaSource` for sea polygons. If an open question changes the provider, only one adapter changes.
- **Keep the worker and the UI thin.** The worker only receives a request, runs the pipeline and posts progress and the result. A generation store on the main thread holds the run's state. The panel only reads that store and draws it.
- **Make determinism structural.** Results must not depend on the order in which downloads finish. Stages write into fixed positions, and sums are exact (see Phase 4). The PNG encoder uses fixed settings.

## Stack

| Concern | Choice |
|---|---|
| Worker | Vite module worker: `new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })` |
| PNG encoding | Own chunk writer (IHDR, tEXt, IDAT, IEND, CRC-32) with [fflate](https://github.com/101arrowz/fflate) for zlib (MIT). It gives the same bytes in every browser, unlike `CompressionStream` |
| Elevation PNG decoding | `createImageBitmap` with `colorSpaceConversion: 'none'` and `premultiplyAlpha: 'none'`, drawn to an `OffscreenCanvas`. Phase 1 checks that no colour management changes the RGB values. If it does, use a pure-JS PNG decoder instead |
| Sea polygons | If the source is an OpenMapTiles-schema vector tile service: [@mapbox/vector-tile](https://github.com/mapbox/vector-tile-js) and [pbf](https://github.com/mapbox/pbf) (both BSD-3) |
| Tests | Vitest on the pure stages, with synthetic fixtures. No test touches the network |

All new dependencies are compatible with AGPL-3.0.

Suggested source layout:

```
src/
  heightmap/
    tiles.ts        map tile centers, elevation zoom, covering tile list (plan stage)
    terrarium.ts    RGB to elevation
    resample.ts     one elevation per map tile (mean or bilinear)
    sea.ts          ocean polygons to a sea mask
    heights.ts      grey values and recommended H
    png.ts          8-bit greyscale PNG with text chunks
    fetch.ts        limited concurrency, retries, abort
    sources/        ElevationSource and SeaSource adapters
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

### 2. Tile geometry

Write these functions in `heightmap/tiles.ts`, with unit tests:

- `tileCenter(request, col, row)`: the Web Mercator point at the center of a map tile.
- `elevationZoom(bounds, width, maxZoom)`: the lowest zoom whose pixels are no larger than one map tile, capped at `maxZoom`.
- `coveringTiles(bounds, zoom)`: the source tiles that cover the box. Columns wrap modulo 2^zoom, so a box across the antimeridian gets tiles from both sides.

**Done when** the tests cover the zoom cap, a box across the antimeridian, a box near the Mercator latitude limit, and 64 and 4096 tile maps. The tile count for 4096×4096 must be about 300, as the spec says.

### 3. PNG encoder

- `encodeGreyscalePng(pixels, width, height, text)` writes an 8-bit greyscale PNG with tEXt chunks, using filter type 0 or 1 per row (fixed, not chosen adaptively) and a fixed deflate level.
- Test it by decoding the output again: the pixels and text must match, and two encodings of the same input must give identical bytes.

**Done when** the tests pass and a synthetic gradient made with this encoder imports in OpenTTD as expected.

### 4. Elevation decode and resampling

- `decodeTerrarium(rgba)` returns elevation in units of 1/256 m as integers: `(R × 256 + G) × 256 + B − 32768 × 256`. Integers keep the sums in the next step exact.
- `resample(...)` produces one elevation per map tile:
  - **Mean case** (several source pixels per map tile): each decoded tile adds into per-map-tile sums and counts as soon as it arrives, and is then dropped. Memory is then bounded by the map, not the download. Because the sums are integers, the result doesn't depend on arrival order.
  - **Bilinear case** (zoom cap reached): the box is small at that point, so the covering tiles are assembled into one mosaic and sampled at each tile center.
- Test both cases on synthetic tiles: constant, linear ramp, a tile seam, and an antimeridian seam.

**Done when** the tests pass. A ramp must stay a ramp across tile seams in both cases.

### 5. Sea mask

- `seaMask(polygons, request)` marks each map tile whose center falls in an ocean polygon. Use a scanline fill over the map's rows in Web Mercator, with even-odd filling so that holes (islands) work.
- Polygons come from the source per source tile and are clipped to it. Each source tile only fills the map-tile centers inside its own extent, so buffered edges are never counted twice.
- The `SeaSource` adapter keeps only the ocean class (not lakes) and converts tile coordinates to Web Mercator.

**Done when** tests pass for a half-sea box, an island with a hole, a polygon that touches a tile edge, and a box across the antimeridian.

### 6. Heights

- `toGrey(elevations, sea)`: sea gives 0. Land maps linearly from the lowest land elevation (grey 1) to the highest (grey 255), rounded half up. If all land has one elevation, it gets 1. If there is no land, every tile is 0.
- `recommendedHeight(elevations, sea, metresPerTile)`: an OpenTTD height level is half a tile's width, so a true-scale height is `2 × relief / metresPerTile` levels. The recommendation is that value times an exaggeration factor, rounded and clamped to `[H_MIN, H_MAX]`. Start with an exaggeration of 2 and `H_MIN` = 16. `H_MAX` is OpenTTD's limit from Phase 1. The constants are tuned in Phase 9.
- Test the edge cases above, and that the result is monotonic: higher ground never gets a lower grey value.

**Done when** the tests pass.

### 7. Fetching and sources

- `fetch.ts`: run at most 6 requests at a time, retry a failed request twice with a backoff (0.5 s, then 1 s), and cancel everything through an `AbortSignal`. When a request finally fails, the whole run fails with a message naming the source and the reason.
- Adapters for the sources chosen in Phase 1, with a fixed attribution text each.
- Test with a mocked `fetch`: concurrency limit, retries, abort, and the final error message.

**Done when** the tests pass, and both adapters fetch real tiles from a dev page.

### 8. Pipeline, worker and UI

- `pipeline.ts` runs the stages in order. It reports progress as `{ stage, done, total }` and returns the PNG bytes, the recommended `H` and the file name. A test runs it in Vitest with fake sources, so no worker is needed.
- `worker.ts` passes messages through and transfers the PNG's `ArrayBuffer` to the page.
- `generation.svelte.ts` holds the run's state and starts or cancels runs. Each run uses the request it started with.
- `GeneratePanel.svelte` shows the progress and a Cancel button. On success it shows a preview (an `<img>` of the PNG), starts the download, and shows the import instructions and attribution. On failure it shows the message and a Try again button. Pressing Generate during a run asks whether to cancel it.
- Make `GenerateButton`'s default action start a run. Remove `generate/stub.ts` and update `CLAUDE.md`.

**Done when** Generate in `npm run dev` produces a heightmap for a real box, Cancel stops the downloads, and a failed tile shows an error and downloads nothing.

### 9. Tune and check end to end

- Generate the spec's sample regions (Netherlands, Alps, Norwegian fjords, Himalaya) at a few map sizes and import them in OpenTTD with the recommended `H`.
- Tune the exaggeration factor and `H_MIN` until flat regions aren't one flat plane and mountains read as mountains without turning into walls.
- Check the intent's success criteria: generation takes about a minute for 1024×1024 or smaller, coastlines are within 1–2 tiles, and running twice gives the same file.
- Update the spec with the final formula and with what was learned.

**Done when** the sample regions play well with the recommended `H`, and the docs match what was built.

## Deferred

- **Caching downloaded tiles** across runs (for example with the Cache API), so moving the box slightly doesn't download everything again.
- **Automated browser tests** for the worker and the panel, together with the frontend's.
- **Scenarios**, including the Water, towns, roads and forests features. They build on this pipeline's tile geometry, fetching and worker.

## Open questions that affect this plan

These come from [spec.md](spec.md):

- **Elevation source** affects Phases 1, 4 and 7. If Terrarium can't be used, the adapter and the decoder change, and the rest stays. A GeoTIFF source such as Copernicus GLO-30 would also need a TIFF decoder and its own tile planning in Phase 2.
- **Sea source** affects Phases 1, 5 and 7. A non-vector-tile source (for example GeoJSON) changes the adapter and the parsing. The scanline rasterizer stays.
- **The recommended `H` formula** affects Phases 6 and 9. Phase 6 sets up the formula's shape. Phase 9 fixes its constants.
