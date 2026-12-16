# Heightmap Intent

## Why

Picking a region is only useful if it turns into something the player can load and play. The heightmap is the core of that: it gives OpenTTD the shape of the land (coasts, valleys, hills and mountains), and everything else, such as towns and roads, sits on top of it. This step takes the frontend's `GenerateRequest` and produces a heightmap the player can import into OpenTTD.

## Who it's for

The same players as the frontend: OpenTTD players who know how to start a game from a heightmap but don't know, and shouldn't need to know, where elevation data comes from or how it's processed.

## What the experience should feel like

- **One click to a file.** The player presses Generate and gets a heightmap image, ready to import, that covers exactly the selected box. No extra steps, accounts or uploads.
- **One pixel per tile.** The image's resolution matches the grid the player selected: a 512×256 map gives a 512×256 image. OpenTTD then has nothing to rescale, and what the grid showed is what gets imported.
- **As much height detail as OpenTTD can take.** The image uses the highest bit depth OpenTTD's heightmap import reads, so no height detail is lost to the file format.
- **Visibly working.** Fetching and processing elevation data takes time, especially for big maps. The player sees progress and can cancel. Generating doesn't freeze the page.
- **Recognizable.** Once imported, the player should recognize the region: coastlines in the right places, mountains where the mountains are, valleys and plains where they belong.
- **Playable before accurate.** OpenTTD has only a limited number of height levels and gentle slopes, while real terrain ranges from flat polders to alpine peaks. The heightmap compresses real relief into something good to build on. Flat regions shouldn't come out as one featureless plane, and mountain regions shouldn't come out as walls of steep slopes. Faithful elevation in metres is not the goal.
- **Sea is sea, land is land.** In OpenTTD, the lowest height becomes water. Real sea must come out as water, and land must never flood just because it lies at or below sea level, as in the Netherlands or around the Dead Sea.
- **Clear import instructions.** Alongside the file, the player is told the OpenTTD settings to use when importing it (such as map size and height-related settings), so the first import comes out right.
- **Still local.** Processing happens in the browser. The only network traffic is downloading public elevation (and, where needed, coastline) data.

## Success looks like

- A player can go from pressing Generate to a game in OpenTTD without leaving the app for help, by following the instructions shown.
- A typical map (up to 1024×1024) is ready within about a minute on an ordinary connection, and the largest maps finish without crashing the tab.
- Coastlines land within a tile or two of where the map on screen showed them.
- Generating the same selection twice gives the same file.
- Players in both flat and mountainous regions find the result worth playing without hand-tuning.

## Not the goal

- Placing towns, roads, forests or other features. These are handled in separate steps, which also read the `features` part of the request.
- Rivers and lakes above sea level. A heightmap can't express them, so they belong with the features.
- Producing a ready-made OpenTTD scenario or savegame. The output is a heightmap for OpenTTD's own import.
- Using the feature selection. Features, including Water, apply only to scenarios. The heightmap depends only on the box and the map size.
- Survey-grade accuracy, or terrain editing in the app.
- Elevation data that needs an account, an API key or a paid plan.
- Letting the player choose the height range, meaning which real elevations map to OpenTTD's lowest and highest levels. The app decides this. Exposing it as a setting is out of scope.

## Constraints

- **Input is the `GenerateRequest`,** and nothing else from the frontend. The box is a Web Mercator rectangle, so tile columns and rows are evenly spaced in that projection, not in latitude.
- **Browser only.** All work happens in the browser, within the memory a tab can use. A 4096×4096 map is 16 million samples.
- **Data sources must be free, need no key, and be reachable from a browser** (they must allow cross-origin requests). Their terms and attribution must be followed.

## Open questions

- Which elevation dataset, and is its resolution good enough for small boxes, where a tile can be only a few metres across?
- Where does the land/sea boundary come from: elevation alone, or OSM coastline data? Elevation alone floods land that lies below sea level.
- How should the app choose the height range and how much to exaggerate or compress relief, so that both flat and mountainous regions play well?

Detailed behavior is in [spec.md](spec.md). The build order is in [plan.md](plan.md).
