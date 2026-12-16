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

`features` is ignored, including Water. Features are used only when building scenarios, so the same box and map size always give the same terrain. (The full request, features included, is still recorded in the metadata.)

## Output

### The image

- **Format:** PNG, 8-bit greyscale, one channel, no alpha. This is the highest depth OpenTTD's loader keeps: it reduces 16-bit PNGs to 8 bits and drops alpha on load.
- **Size:** exactly `map.width` × `map.height` pixels. OpenTTD maps an image of the same size as the map one pixel to one tile, with no rescaling or padding.
- **Orientation:** an ordinary north-up raster. Row 0 is the north edge of the box and column 0 is the west edge.
- **Pixel values:**
  - `0` means sea. OpenTTD treats grey 0 as sea level.
  - `1`–`255` mean land, rising with elevation. OpenTTD maps grey `g ≥ 1` to height `1 + (g − 1) × H / 255`, where `H` is the heightmap height setting chosen at import.
- **Metadata:** PNG text chunks record the full `GenerateRequest` as JSON, the elevation and coastline data attribution, and the app version. A heightmap can then always be traced back to the selection that made it.
- **Determinism:** the same request and the same source data give byte-identical files. The encoder settings are fixed and nothing depends on time or randomness.
- **File name:** `osm2ottd-<width>x<height>-<lat>_<lng>.png`, using the box center rounded to 3 decimals. For example: `osm2ottd-512x256-51.800_4.625.png`.

### Import instructions

When the file is ready, the result panel shows the exact OpenTTD steps:

1. Put the file in OpenTTD's `heightmap` folder:
   - Windows: `Documents\OpenTTD\heightmap`
   - macOS: `~/Documents/OpenTTD/heightmap`
   - Linux: `~/.local/share/openttd/heightmap`
2. In OpenTTD, choose **Play Heightmap** and select the file.
3. Set:
   - **Map size:** X = `map.width`, Y = `map.height`.
   - **Heightmap rotation:** counter-clockwise (OpenTTD's default). With this rotation the image's width becomes map X. Clockwise would swap X and Y.
   - **Heightmap height:** the recommended value `H` (see [Height mapping](#height-mapping)), with a one-line explanation of what it controls.

The panel also shows the data attribution and a **Download again** button.

## Pipeline

The pipeline runs in a Web Worker, so the page stays responsive. Each stage reports progress, and the whole run can be cancelled, which aborts any requests still in flight.

1. **Plan:** choose the elevation zoom level and list the elevation tiles that cover the box.
2. **Fetch:** download the elevation tiles and the coastline data (see [Data sources](#data-sources)). Requests run a few at a time, with retries.
3. **Decode:** turn elevation tiles into metres.
4. **Resample:** compute one elevation per map tile.
5. **Classify:** mark each map tile as sea or land.
6. **Map heights:** turn elevations into grey values 1–255 for land and 0 for sea, and compute the recommended `H`.
7. **Encode:** write the PNG with its metadata, then hand it to the page for download.

### Elevation zoom and resampling

- **Zoom level:** the elevation zoom is the lowest one whose pixels are no larger than one map tile, capped at the source's maximum zoom (15 for Terrarium tiles).
  - Map tiles and elevation pixels are both equal steps in Web Mercator, so this is one calculation for the whole box. It doesn't vary with latitude.
  - It also limits the download: about one elevation pixel per map tile means at most about (W/256 + 1) × (H/256 + 1) source tiles. A 4096×4096 map needs about 300 tiles.
- **When a map tile covers several elevation pixels,** its elevation is their mean.
- **When an elevation pixel is larger than a map tile** (the zoom cap was reached), use bilinear interpolation at the tile's center, so small boxes come out smooth instead of blocky.
- **Antimeridian:** tile column indices wrap modulo 2^zoom, so a box across the antimeridian fetches tiles from both sides.
- **Missing data:** a tile that fails after its retries fails the whole run, with a message naming the problem. The step never produces a heightmap with holes. A source "no data" value is treated as sea if the coastline data says sea, and otherwise as the nearest valid elevation.

## Sea and land

OpenTTD makes grey 0 sea, so sea and land must be decided before heights are assigned. Elevation alone can't do it:
- Land below sea level, as in Dutch polders or around the Dead Sea, has elevation ≤ 0.
- The Terrarium sources fill lakes with 0, the same as the sea.

Rules:

- **A map tile is sea if** coastline data puts its center in the sea. Everything else is land.
- **Sea tiles get grey 0. Land tiles get at least 1,** whatever their elevation, so land never floods.
- **Lakes and rivers stay land** at their surface elevation. A heightmap can only show water at sea level. Drawing lakes and rivers is a job for the Water feature in scenarios.
- **The sea is always written as 0.** The Water feature doesn't change this.

**Map edges:** if the image's border isn't all sea, OpenTTD uses free-form edges and turns the first row and first column of tiles into void. The player loses one row and one column of tiles, on the north and east edges with counter-clockwise rotation (this needs checking in-game). The import instructions mention this. The image is not padded to avoid it, because that would break one pixel per tile.

## Height mapping

The app chooses the height range. The player can't adjust it (see the intent).

- **Grey values use the full range for land.** The lowest land elevation in the box maps to grey 1 and the highest to 255, linearly. This keeps as much detail as 8 bits allow. How tall the terrain actually is in-game is set by `H` at import, not by the grey values.
- **The recommended `H` sets the steepness.** OpenTTD lets neighbouring tiles differ by at most one height level, and smooths anything steeper. So `H` is chosen from the box's relief relative to tile size:
  - **Mountainous areas:** high enough that mountains read as mountains.
  - **Flat areas:** low enough that they don't turn into cliffs, but never below a minimum, so they don't come out as one flat plane.
  - The value is clamped to OpenTTD's allowed range.
  - The plan gives a starting formula, which is tuned against real regions (see [plan.md](plan.md) and the open questions).
- **Smoothing:** no smoothing is applied beyond the resampling above. OpenTTD's own slope fixing handles the rest.

## Data sources

Requirements, from the intent:
- free, with no account or API key;
- reachable from a browser (cross-origin requests allowed);
- terms that allow this use;
- attribution that can be shown.

| Need | Candidate | Notes |
|---|---|---|
| Elevation | Terrain Tiles (Terrarium PNG), `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` | Web Mercator 256 px tiles, zoom 0–15. Decode: `(R × 256 + G + B / 256) − 32768` metres. Land data comes from SRTM, national datasets and others; the sea from ETOPO1 bathymetry. **Concern:** the docs say the S3 tiles are "meant for efficient networking with EC2 resources only". Browser use needs confirming before relying on it. |
| Sea/land | OSM coastline-derived ocean polygons, for example from a free OpenMapTiles-schema vector tile service | Must give ocean polygons, not lakes, for the box. The candidate's terms of use need checking. |

Attribution for whichever sources are used is shown in the result panel and written into the PNG metadata. Terrarium attribution depends on the underlying sources (USGS, NOAA ETOPO1, Copernicus EU-DEM and others).

## User interface

- **Generate** (in the top bar) starts the pipeline and opens a panel over the map with:
  - the current stage and progress, for example "Downloading elevation: 37 of 120 tiles";
  - a **Cancel** button.
- **On success,** the panel shows a preview of the heightmap, starts the download, and shows the import instructions.
- **On failure,** the panel shows what went wrong and a **Try again** button. A failed run downloads nothing.
- **While generating,** the selection and settings can still be changed, but the run continues with the request it started with. Pressing Generate again asks whether to cancel the current run.

## Out of scope

- Placing towns, roads, forests, rivers or lakes.
- Producing scenarios or savegames.
- Letting the player choose the height range or relief exaggeration.
- Hand-editing the terrain.

## Open questions

- **Elevation source:** is browser use of the Terrain Tiles S3 bucket acceptable despite the "EC2 only" note? If not, what is the alternative: another tile host, or Copernicus GLO-30 GeoTIFFs read in the browser?
- **Sea/land source:** which service gives ocean polygons for any box, free and usable from a browser?
- **Recommended `H` formula:** how much vertical exaggeration, and what minimum for flat regions? This needs tuning against sample regions: Netherlands, Alps, Norwegian fjords, Himalaya.
- **To verify in OpenTTD:**
  - the exact UI labels for the heightmap rotation and height settings;
  - which edges become void under free-form edges;
  - that grey-0 tiles become sea as expected.
