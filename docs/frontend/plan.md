# Frontend Plan

This is the order for building what [spec.md](spec.md) describes. Each phase ends with something that runs and can be checked in the browser. Later phases build on earlier ones but don't rework them.

## Approach

- **Keep the geometry pure.** Bounds math, resizing that keeps the aspect ratio, grid spacing, and real-world distances live in plain TypeScript functions with no Svelte or Leaflet. Most of the logic that can go wrong is here, and it is easy to unit test.
- **Keep components thin.** Components turn user input into state updates and turn state into pixels. The map overlay and the configuration bar never talk to each other directly. Both go through the selection state.
- **Let Leaflet handle live dragging.** While the user drags or resizes the box, the box and grid update through Leaflet directly. The new bounds are written to the selection state when the drag ends, or at most a few times a second during it, not on every mouse movement. This keeps dragging smooth, and the rest of the app only reacts to settled positions.
- **Treat conversion as a boundary.** The frontend's job ends when it produces a `GenerateRequest` object. The conversion pipeline is a separate piece of work, so Generate called a stub until that pipeline existed. It now starts a heightmap run (see `docs/heightmap/plan.md`) or a town run (see `docs/towns/plan.md`).

## Stack

| Concern | Choice |
|---|---|
| Build and dev server | Vite, Svelte 5, TypeScript (strict). Plain Svelte, not SvelteKit: the app is a single page with no routing or server |
| Map | Leaflet used directly, set up in a Svelte action or `$effect`, with the standard OSM tile layer. No wrapper library. MapLibre is an alternative if vector tiles become useful |
| State | A `Selection` store in a `.svelte.ts` module using runes (`$state`, `$derived`), changed only through named update functions |
| Unit tests | Vitest |
| Component tests | `@testing-library/svelte` on Vitest |
| Lint and format | ESLint (typescript-eslint, eslint-plugin-svelte), Prettier with prettier-plugin-svelte |
| Type check | `svelte-check` |

Suggested source layout:

```
src/
  geo/        pure geometry and projection helpers (no Svelte)
  state/      selection store (.svelte.ts), types, update functions, URL sync
  map/        Leaflet map, selection box, grid overlay
  config/     configuration bar and its controls
  generate/   GenerateRequest type, and (since the heightmap step) the run state and its panel
```

## Phases

### 1. Scaffold

- Create the app at the repo root with `npm create vite@latest -- --template svelte-ts`.
- Add ESLint, Prettier and Vitest, with `npm` scripts: `dev`, `build`, `check` (svelte-check), `lint`, `test`.
- Add one placeholder test so CI-style runs are wired up from the start.
- Update the root `CLAUDE.md` with the commands, including how to run a single test.

**Done when** `npm run dev`, `npm run build`, `npm run check`, `npm run lint` and `npm test` all succeed.

### 2. Page shell and map

- Lay out the page as a fixed-height top bar (empty for now) and a map that fills the rest of the viewport.
- Add the OSM tile layer with its required attribution, and a sensible starting view.

**Done when** the map pans and zooms smoothly and resizes with the window.

### 3. Selection state and geometry

- Define the types for `Selection` (bounds, map width and height, features, display options).
- Write these functions in `geo/`, with unit tests:
  - `resizeKeepingAspect(bounds, handle, dragPoint, aspect)`: resize from any corner or edge while keeping the ratio, in Web Mercator space
  - `setDimensions(bounds, w, h)`: change the shape around the same center, keeping the on-screen area
  - `realWorldSize(bounds, tilesWide, tilesHigh)`: width and height in metres, plus metres per tile
  - `centerOn(bounds, center)`: move the box, keeping its size
  - `gridStep(tilesAcross, pixelsAcross, minSpacingPx = 8)`: the smallest power-of-two tile step whose lines are at least N px apart
  - `initialBounds(viewport, aspect, fill = 0.5)`: a box centered in the view
- Add the selection store and its update functions (`initialize`, `moveTo`, `resize`, `setDimensions`, `toggleFeature`, `setFeatureOption`, `setGrid`). `bounds` is `null` until the map reports its viewport and `initialize` places the box. The store is provided to components through Svelte context (`setSelection` / `getSelection`).

**Done when** the geometry functions pass their tests, including edge cases: extreme aspect ratios, high latitudes, and the antimeridian if it applies.

### 4. Selection box

- Draw the box on the map from `Selection.bounds`.
- Add drag-to-move on the body, and resize handles on the corners and edges that use `resizeKeepingAspect`.
- Turn off map dragging while the box is being dragged, then turn it back on.
- During a drag, move the Leaflet layers directly and commit to the store only at drag end, or throttled to a few times a second (see Approach).
- Show the size readout from `realWorldSize`.

**Done when** the box stays attached to the same place while panning and zooming, keeps its aspect ratio under every handle, and the readout updates live.

### 5. Grid overlay

- Draw grid lines inside the box at the step chosen by `gridStep`. Use SVG to start, and move to canvas if it gets slow at 4096 tiles.
- Recompute on zoom and on resize.

**Done when** the grid never turns into a solid block at any zoom level, and switches step cleanly as you zoom.

### 6. Configuration bar: size and display

- Add width and height selects (64–4096, powers of two), wired to `setDimensions`.
- Add the grid on/off toggle.

**Done when** changing a dimension reshapes the box around its center, and the grid toggle works.

### 7. Feature selection

- Build a Features dropdown with a checklist, a summary label ("Features: 3 of 4" until industries are settled), and sub-options for level of detail.
- Define the features as data (id, label, default, sub-options, `supported` flag), so adding, removing or disabling one is a data change only. Unsupported features render disabled as "coming soon".
- Start with towns, major roads, water and forests. Add industries only once the open question in the spec is settled.

**Done when** toggles and sub-options update the state, and the defaults match the spec.

### 8. Location search

- Add a search box that geocodes through Nominatim and moves the map to the result.
- Follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/): search only on submit (no autocomplete), send at most 1 request per second, and identify the app properly.

**Done when** searching a place name moves the map there, and errors and empty results are shown to the user.

### 9. URL sync

- Mirror the selection (bounds, dimensions, features) into the query string, and restore it on load.
- Debounce updates while dragging, and use `replaceState` so the browser history doesn't fill up.

**Done when** reloading the page restores the exact same selection.

### 10. Generate boundary

- Define `GenerateRequest`, which is built from `Selection`.
- Wire the Generate button to a stub that logs or downloads the request as JSON. Disable the button when the selection is invalid.

**Done when** Generate produces a correct `GenerateRequest` for the current selection.

## Deferred

- **Automated browser tests** (e.g. Playwright). Until these exist, map interactions such as dragging, resizing and zooming are checked by hand with `npm run dev`. Unit and jsdom tests cover the logic but not how it looks or feels.
- **Feature preview on the map.** This needs the OSM data-fetching layer (likely Overpass) that the conversion step will build. Do it after that exists, and reuse its fetch.
- **Heightmap settings in the configuration bar.** Add these once the conversion step defines which settings it takes.

## Open questions that affect this plan

These come from [spec.md](spec.md):

- **Aspect lock** affects phases 3–4. The plan assumes the box always follows the chosen dimensions. A free-form mode would add a second resize path.
- **Minimum and maximum region size** affects phases 3–4 and 10. Limits would be clamped in the geometry layer and checked before Generate.
- **Rotation** affects phases 3–5. The plan assumes the box is always north-up. Rotation would change most of the geometry layer, so it should be settled before phase 3.
- **Industries** affects phase 7 only, and is a data change.
