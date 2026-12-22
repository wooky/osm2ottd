# Caching Intent

## Why

Every output starts with downloads, and they are most of the wait. A scenario of a busy 40 km box downloads tens to hundreds of megabytes from OpenStreetMap: buildings for the towns, roads, water, forests, industries and the rest. It also downloads elevation tiles. The public Overpass servers are slow and often busy, so a scenario can take minutes before anything is built.

Players rarely generate a box once. They generate, look at the result, and try again: they nudge the box to take in a town at the edge, grow or shrink it, change the map size, rotate it, turn a feature on, pick another climate or start year, or make the heightmap and then the scenario of the same place. Most of the data for the second run is the same as for the first. Today almost all of it is downloaded again as soon as the box moves at all. That costs the player minutes each time, and it costs the free public servers load we should spare them.

This step makes repeated generations of the same or a nearby selection download only what they don't already have.

## Who it's for

The same players as the rest of the app: people who make OpenTTD maps of real places, who iterate on a selection until it looks right, and who don't know or care which server data comes from. The public data services matter here too, the Overpass servers above all: the app runs entirely in the browser, so every player's downloads go straight to them.

## What we have now

- **Overpass answers are cached, by query text.** Every Overpass request (`overpassText`/`overpassJson` in `src/heightmap/sources/overpass.ts`) goes through an `OverpassCache`. In the browser that is IndexedDB (`src/heightmap/sources/overpassCache.ts`), one per worker. It stores each checked answer under its exact query, for 7 days (`CACHE_MAX_AGE_MS`), dropping the oldest past 500 MB (`CACHE_MAX_BYTES`). It was made so that a run that fails partway doesn't download again what already arrived, and so that rerunning the same box is quick. The sample scripts swap in a disk cache (`src/dev/sampleData.ts`).
- **So the same selection, generated again within a week, mostly downloads nothing from Overpass.** This holds when nothing that goes into a query changed: the box, the features, and for some queries the map size and climate.
- **Every query's area comes from the exact box.** The town and scenario downloads split the box into pieces of at most 0.5° (`splitBounds` from the box's own edges: `townPieces`, `scenarioPieces`), and each query carries its piece's bounding box to 7 decimals. Coastlines pad the box first. Town streets are asked for in boxes around each town. Moving the box by a single pixel changes every piece, so every query is new text and nothing is found in the cache, although most of the data is the same.
- **Some queries depend on more than the area:**
  - the map size: which water areas are large enough to download whole (`atLeastATile`, then by id in batches), and which street classes a town needs;
  - the climate: the industries query asks only for the climate's kinds, and sub-tropical adds the desert and rainforest download;
  - the features: each feature is its own query. Turning a feature on downloads only that feature, but its query still depends on the box.
- **The surveys are downloads too.** The places, the building and land-use counts, and the scenario's counts run before every generation to size the downloads and ask about large ones. They are cached the same way and miss the same way.
- **Elevation tiles are not cached by the app.** Terrarium tiles (`src/heightmap/sources/terrarium.ts`) come from a public S3 bucket on a fixed world grid of tiles (`z/x/y`), so a nearby box needs mostly the same tiles. But the app keeps none of them. The server sends no `Cache-Control` header (only `Last-Modified` and `ETag`), so whether the browser's own HTTP cache keeps them is up to the browser.
- **Nothing that is computed is kept,** only downloaded answers. The terrain, the town classification and the built map are made again every run. That is quick next to the downloads.
- **The player sees nothing of this.** The large-download question counts everything a run needs, including what is already cached. Progress says "Downloading buildings: 3 of 12 pieces" even when the pieces come from the cache.

## What the experience should feel like

- **Generating again is quick.** Generating the same selection again, with or without changes that don't touch the data (start year, rotation, snow coverage, file type), downloads nothing it already has. It finishes in the time the build takes.
- **Small moves download a little.** Nudging the box, growing it a little, or shrinking it downloads only the part of the area that wasn't covered before, roughly in proportion to how much new land the box takes in. Shrinking the box, or moving it back to where it was, downloads nothing.
- **Changing the map size reuses the data.** Going from 1024 to 2048 tiles for the same box uses the data already downloaded wherever the data doesn't depend on the tile size. Only what the finer map needs in addition is downloaded, such as smaller streets in towns or smaller lakes.
- **Turning a feature on downloads only that feature;** turning one off downloads nothing.
- **The outputs share their data.** Making the heightmap, the town JSON and the scenario of the same box downloads the elevation, the buildings and the other data once between them.
- **Switching climate downloads nothing.** Each selected feature's data is downloaded for every climate at once, so trying the same box in another climate reuses it all.
- **A failed run resumes.** If the servers fail partway, trying again picks up where the run stopped, as it does today.
- **The player sees the sizes.** The large-download question and the progress show how much is to download and how much comes from the cache. The question is asked only when what still has to be downloaded is large, so a box that is mostly cached isn't held up by a question about hundreds of megabytes it won't fetch.
- **The data stays reasonably fresh.** Cached data is reused for 7 days, then downloaded again, so edits to OpenStreetMap appear in later runs.
- **As much as the browser allows.** The cache keeps as much as the browser lets it. When it's full, the data least likely to be wanted again goes first. If the browser refuses storage (private windows, full disk), generation still works without the cache, as it does today.

## Success looks like

- Generating the same selection twice in a row downloads nothing from Overpass and no elevation tiles the second time.
- Moving the box by a tenth of its width and generating again downloads about a tenth of the first run's data, not all of it.
- Going from the heightmap to the scenario of the same box downloads no elevation again. Going from the town JSON to the scenario downloads no buildings, places or land use again.
- Changing only the start year, rotation, snow coverage or climate downloads nothing.
- The outputs are exactly what they would be with an empty cache: the same file for the same selection and data, whatever was cached.
- The large-download question appears only when the data still to download is large.

## Not the goal

- **A server or a shared cache.** The app has no backend, and this doesn't add one. Each player's cache is their own browser's.
- **Hosting or mirroring OpenStreetMap or elevation data,** or prebuilt extracts. (Other data sources, such as vector tiles, are a separate question; see the open questions.)
- **Caching computed results** (terrain, town classification, the built map) unless measurements show the build itself is a real wait. The downloads are the cost.
- **Working offline** beyond what happens to be cached.
- **Always the newest data.** Data a few days old is fine for a game map.

## Constraints

- **Browser only.** Storage is IndexedDB (or the Cache API), shared by the app's workers, with quotas the browser sets, and it may be refused or cleared by the browser at any time. The pipelines run in a Web Worker, one per run.
- **The same output for the same input.** What goes into a map must not depend on what was cached, how the box was cut into pieces, or the order data arrived in. Today the collectors already ignore an element seen twice (`seen` sets by element id), and the outputs must stay byte for byte the same.
- **Overpass's terms and limits:** a custom User-Agent from Node, at most a few requests at a time, queries that don't time out (pieces of at most about 0.5°, 180 s). Splitting the world into smaller, fixed pieces means more requests; they must stay few enough and large enough that the servers aren't hit harder than now.
- **The size check needs counts before downloading,** and those come from the servers too. A cache that knows what it holds could answer part of the question itself.
- **Memory.** Large boxes already peak near what a browser tab allows (690 MB at 4096 tiles in Node). The cache must not keep whole downloads in memory as well.
- **The dev scripts** (`npm run samples`, `npm run scenarios`) use the same sources with a disk cache, and should get the same benefit.

## Decisions (December 2026)

- **Freshness:** keep the default expiry: cached data is reused for 7 days (`CACHE_MAX_AGE_MS`), then downloaded again.
- **Size:** cache as much as possible. The limit follows what the browser grants rather than a fixed 500 MB, and the app may ask for persistent storage so the browser doesn't clear it under pressure.
- **Download more now to download less later.** Fetching data outside the box, or more than this run needs, is fine when it makes later runs reuse it. Examples: fixed world pieces that overhang the box, and water areas of every size whatever the map size.
- **The climate doesn't narrow a download, but the features do.** A feature's download covers every climate (all industry kinds, the desert and rainforest areas), so switching climate downloads nothing more. Only selected features are downloaded: with Industries off, no industries download, whatever the climate.
- **Elevation tiles:** rely on the browser's HTTP cache where it reliably keeps them; otherwise keep them in the app's own cache.
- **Show the sizes.** The player sees how much will be downloaded and how much comes from the cache: in the large-download question, and while the run downloads.
- **Sources:** whatever improves caching. The spec picks how the data is cut and where it comes from: fixed world tiles for the Overpass queries, or pre-tiled sources where they cache better and still give the data the outputs need.

## Open questions

- **The tile grid:** the size of the fixed world pieces for each download, so that a small box needs few requests, a large box isn't slower than now, and the servers get no more requests than they can take.
- **How the size check counts** what is cached against what is still to download, without a separate survey of the cache.
- **Pre-tiled sources:** which ones exist in the browser without a backend (for example OSM vector tiles, or Protomaps-style extracts), whether they carry the tags the outputs use (buildings, places, roads, water, land use, industries), and their terms.
- **Persistent storage:** whether asking for it (a browser prompt in some browsers) is worth it, and when to ask.
- **Clearing:** where the player can see the cache's size and clear it.
