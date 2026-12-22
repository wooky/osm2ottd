# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

osm2ottd is an OpenStreetMap → OpenTTD map converter that runs entirely in the browser (no backend). The user selects a region on a world map, and it is converted into an OpenTTD heightmap, optionally with towns, major roads and other features.

## Commands

```bash
npm run dev          # Vite dev server
npm run build        # production build to dist/
npm run check        # type check: svelte-check (app) + tsc (config files)
npm run lint         # ESLint + Prettier check
npm run format       # Prettier write
npm test             # Vitest, single run
npm run test:watch   # Vitest, watch mode

# single test file / single test by name
npx vitest run src/App.test.ts
npx vitest run src/App.test.ts -t "renders the app title"
```

Run `check`, `lint` and `test` before considering a change done.

## Stack and conventions

- Svelte 5 (runes) + TypeScript (strict) on Vite. Plain Svelte, not SvelteKit.
- Tests live next to the code as `src/**/*.test.ts` and run in jsdom. Component tests use `@testing-library/svelte`; its `svelteTesting()` Vite plugin makes Svelte resolve to its browser build and cleans up the DOM after each test. jsdom gaps (e.g. `ResizeObserver`) are stubbed in `src/test-setup.ts`. Leaflet initializes in jsdom but loads no tiles, so visual and interaction behavior has to be checked in a real browser (`npm run dev`).
- Prettier: no semicolons, single quotes, trailing commas, 100 columns. Markdown is excluded from Prettier.

## Design docs

The frontend is designed in `docs/frontend/`. Read these before working on it:

- `intent.md`: why it exists, who it's for, what success looks like
- `spec.md`: layout, how the selection box and grid behave, the feature selection, the state model
- `plan.md`: the phased build order, intended `src/` layout and architecture rules. In short: keep geometry in pure TypeScript in `src/geo/`; keep one selection store as the source of truth; during a drag, Leaflet moves the box itself and the store is updated at drag end or throttled; the frontend stops at a `GenerateRequest`.

Geometry conventions (`src/geo/`): box math runs in normalized Web Mercator space (x, y ∈ [0, 1], y grows southward), so the aspect ratios and sizes there match what's on screen. Aspect = tiles wide / tiles high. Longitudes are kept unwrapped like Leaflet's (`west < east`, either may be beyond ±180), so boxes can cross the antimeridian.

All ten phases of the frontend plan are built. The frontend ends at `GenerateRequest` (`src/generate/request.ts`). The Generate button is a menu (`src/config/GenerateButton.svelte`) of heightmap, town JSON and scenario. Each starts a run of that kind (`src/generate/generation.svelte.ts`, one run at a time): its pipeline (`src/heightmap/pipeline.ts`, `src/towns/pipeline.ts` or `src/scenario/pipeline.ts`) runs in a Web Worker (`worker.ts` next to it, one per run, started by `workerRun.ts`, terminated to cancel), and `GeneratePanel.svelte` (with `TownsResult.svelte` for towns and `ScenarioResult.svelte` for scenarios) shows progress, the large-download question, the result and import instructions. `__APP_VERSION__` (from package.json, defined in `vite.config.ts`) goes into the PNG metadata. Items still open are in the plan's "Deferred" section and the spec's "Open questions".

The heightmap step (the first part of the conversion pipeline) is designed in `docs/heightmap/` (`intent.md`, `spec.md`, `plan.md`) and all nine phases of its plan are built (the plan marks what is still to check by hand, in a browser and in OpenTTD). In short: the pipeline's stages are pure TypeScript in `src/heightmap/`, data sources sit behind adapters, everything runs in a Web Worker, and the heightmap ignores `features`, which are only for scenarios. Sea and land come from elevation alone unless the request asks for `accurateCoastlines`, which fetches OSM coastlines from Overpass. The recommended "Highest peak" is chosen by simulating OpenTTD's import (`FixSlopes` included) in `heights.ts`.

The town JSON output (Generate town JSON, for OpenTTD's Scenario Editor **Load from file**) is being designed in `docs/towns/` (`intent.md`, `spec.md`, `plan.md` with 9 phases; Phase 1 done except the in-game checks; Phases 2–8 done, code in `src/towns/` with all tuning constants in `tuning.ts`; Phase 9's checks outside the game done, the in-game half waiting). `npm run samples` (`src/dev/samples.sample.ts`, `vitest.samples.config.ts`) runs the pipelines from Node for sample regions and writes PNGs, town files, scenarios with every feature on and a report to `.samples/out/`, caching every download in `.samples/cache/` (gitignored), so tuning reruns are offline. Only OpenTTD 16 is supported (released December 2026): every output assumes the heightmap is loaded counter clockwise. The OpenTTD 15 option (clockwise, because 15.x places towns wrongly on counter-clockwise heightmaps) and its `ottd=` URL parameter were removed. The scenario's start year (`startYear` in the selection, request and URL `year=`, default 1950, limits in `src/state/startYear.ts`) is a number input in the config bar's **Scenario settings** menu (`src/config/ScenarioSettings.svelte`), with the climate, the sub-arctic snow coverage and the Features checklist. The map orientation (`orientation` in the selection and request, URL `turn=`, quarter turns 0–3, math in `src/geo/orientation.ts`) is set by the config bar's **Rotate** button; x and y arrows at the box's most positive corner show it, and every output turns with it (the heightmap image via `orientImage`, grid cells to tiles via `cellToTile`/`cellTile`).

The scenario output (Generate scenario: one `.scn` file with terrain, real towns built by osm2ottd, major roads, water and forests, written in OpenTTD's savegame format in the browser) is being designed in `docs/scenario/` (`intent.md`, `spec.md`, `plan.md` with 12 phases; Phases 1–11 done, and Phase 12's tuning on the samples, its checks in OpenTTD and browsers waiting: the start year, the savegame writer in `src/scenario/` with `savegame/` for the container and chunk encodings, Phase 3's measurements, the terrain in `terrain.ts` and `map.ts`, lakes and rivers in `water.ts` from OSM via `waterInput.ts`, main roads in `roads.ts` via `roadInput.ts`, bridges, tunnels and detours in `crossings.ts` with `bridges.ts` and `detours.ts`, and towns (their land from the town pipeline's `findTowns`, streets, centres and houses) in `towns.ts` with the house table in `houses.ts`, forests in `forests.ts`, and the pipeline `generateScenario` in `pipeline.ts` (one size check for every download in `size.ts`) with its worker in `worker.ts`, which `workerRun.ts` starts for a `scenario` run, both downloaded by `sources/overpass.ts`; constants to tune are in `src/scenario/tuning.ts`, and OSM areas and lines go onto the grid with `src/geo/raster.ts`, which the town JSON's land use shares). `npm run testmaps` writes four hand-made test scenarios to `.samples/scenarios/` for loading in OpenTTD, and `npm run scenarios` writes a scenario and a colour preview PNG for each sample region, size and climate, with what the scenario builds so far (regions and the caching fetch are in `src/dev/sampleData.ts`). Checks in OpenTTD are deferred for now (the plan's Deferred section lists what waits): a phase is done when its tests pass.

Climates other than temperate are being designed in `docs/climate/` (`intent.md`, `spec.md`, `plan.md` with 8 phases; all 8 phases done. Phase 1: `climate` and `snowCoverage` in the selection, URL `climate=`/`snow=` and request (`src/state/climate.ts`), `landscape` and `snow_line_height` in the file (`src/scenario/climate.ts`); Phase 2 done: every climate's houses in `src/scenario/houses.ts`, checked against `~/OpenTTD`'s `table/town_land.h` by `npm run houses`; Phase 3 done: the snow line (`src/scenario/snowLine.ts`), above- and below-snow houses, town growth goals; Phase 4 done: snow on the ground (`src/scenario/ground.ts`); Phase 5 done: desert and rainforest zones from OSM (`src/scenario/zones.ts`) and desert ground; Phase 6 done: each climate's trees (`treeRange` in `src/scenario/climate.ts`); Phase 7 done: all four climates selectable in **Scenario settings**, with **Snow coverage** shown for sub-arctic, and the result panel's climate, snow line and desert/rainforest lines; Phase 8 done: `npm run scenarios` builds every climate (`CLIMATES=`) with colour previews, Las Vegas added as the sub-tropical sample, and the open questions settled on the report; the checks in a browser and OpenTTD waiting). Industries for the scenario are being designed in `docs/industries/` (`intent.md`, `spec.md` and `plan.md` with 8 phases; Phase 1 done: the 37 base industry types in `src/scenario/industryTypes.ts` and each climate's cargo slots in `src/scenario/cargo.ts`, checked against `~/OpenTTD` by `npm run industries`; Phase 2 done: industry and field tiles in `tiles.ts`, levelling and `buildIndustry` in `src/scenario/industries.ts`, the `INDY`, `IBLD` and `ITBL` chunks; Phase 3 done: the Industries feature listed as coming soon, sites from OSM in `src/scenario/industryInput.ts` (`siteKind`, `IndustryCollector`), `industriesQuery`/`fetchIndustries` and the size check's Industries row; Phase 4 done: `placeSites` in `industries.ts` places each site's industry, and the pipeline downloads and builds them before the houses and forests; Phase 5 done: farms and plantations spread over the farmland and fields in `src/scenario/farms.ts`; Phase 6 done: each town's bank, water tower or toy shop in `src/scenario/townIndustries.ts`, replacing houses; Phase 7 done: Industries is a supported feature in **Scenario settings** (with a hint while towns are off) and the result panel's industry lines come from `src/generate/industrySummary.ts`; Phase 8 done: `npm run scenarios` builds and reports industries in every climate, forests joined and kept from 100 ha, meadow counted as farmland, the open questions settled; the checks in a browser and OpenTTD waiting).

Caching of downloads across generations (so that generating the same or a slightly moved selection again downloads little) is being designed in `docs/caching/` (`intent.md` written with the user's decisions; `spec.md` written: fixed world cells in a quadtree for every Overpass download, one cache entry per cell, batched requests split at `out count`, clipping to the box, elevation tiles in the app's cache, sizes shown; `plan.md` with 8 phases; Phase 1 done: the cell grid in `src/cache/cells.ts`, the clip rules in `src/cache/clip.ts`, constants in `src/cache/tuning.ts`; Phase 2 done: the `DownloadCache` store in `src/cache/store.ts` with quota eviction, and its disk form in `src/dev/diskStore.ts`; Phase 3 done: coverage in `src/cache/coverage.ts`, batched cell requests split at `out count` in `src/cache/cellFetch.ts`, `CellDownload` in `src/cache/downloads.ts`, and `npm run cellcheck`, which checks the splitting on a live server; Phase 4 done: places, buildings, land use and coastlines download on cells, counted by `src/cache/survey.ts`, with `src/test/fakeOverpass.ts` as the tests' server).

`dev/sources.html` is a development-only page (open `/dev/sources.html` under `npm run dev`) that checks the heightmap and town data sources from a real browser. Vite's production build only includes `index.html`. Overpass rejects Node's and curl's default `User-Agent` with 406, so scripts that query it need their own. Every Overpass request (`overpassText`/`overpassJson` in `src/heightmap/sources/overpass.ts`) tries the public servers in `OVERPASS_ENDPOINTS` in turn and caches checked answers in the download cache (`src/cache/store.ts`, IndexedDB `osm2ottd-cache`, keyed `query:<text>`); the sample scripts swap in a disk cache (`src/dev/diskStore.ts`).

When a plan phase is finished, keep these docs in step with what was actually built.

## License

AGPL-3.0. New source files and dependencies must be compatible with it.
