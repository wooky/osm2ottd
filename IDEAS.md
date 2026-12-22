# Ideas

Possible features, collected December 2026. Where an idea is already listed as deferred or open in a design doc, the doc is named.

## Map content (scenario)

- **Canals.** OSM `waterway=canal` lines as OpenTTD canal tiles, which the Scenario Editor itself can build. The water download already fetches canal lines, so this is mostly a build step.
- **Tram lines.** OSM tram tracks as tram tiles on the roads. The Scenario Editor has trams, so a scenario can hold them.
- **Signs.** Names of peaks, lakes, rivers, islands and landmarks as OpenTTD signs. Cheap, and makes a real map much easier to recognise.
- **Objects.** Real lighthouses and transmitter towers as OpenTTD's own objects of those kinds.
- **Road side by region** (`docs/scenario/plan.md`, Deferred). Left-hand traffic for the UK, Japan, Hong Kong and others, set from the box's location.
- **Moving towns off water** (`docs/towns/plan.md`, Deferred). Use the sea mask instead of relying on OpenTTD's 16-tile search.
- **Town size when OSM has no population** (`docs/frontend/spec.md`, Open questions).

## Bigger scope

- **Railways.** OpenTTD needs a company to own track, and a scenario has none. Real rail lines would mean writing a playable savegame with a company, its money and its track: a substantial new output, but probably the most requested.
- **Stations and airports** run into the same ownership problem.

## Frontend and usability

- **A colour preview of the scenario** in the result panel. `npm run scenarios` already renders one, so this mainly reuses existing code.
- **Feature preview on the map** (`docs/frontend/plan.md`, Deferred). Show roads, water and towns over the box before generating, from the cached cells.
- **Generate everything at once.** One run producing the heightmap, the town JSON and the scenario as a zip.
- **Region size limits and a free-aspect box** (`docs/frontend/spec.md`, Open questions).
- **English names from Wikidata** for places without an English name in OSM (`docs/towns/plan.md`, Deferred).
- **Offline use:** an installable app (a PWA, with a service worker), now that downloads are cached.

## Quality

- **Automated browser tests** (for example Playwright), deferred in `docs/frontend/plan.md` and `docs/heightmap/plan.md`. Nothing in the browser is tested automatically yet.
- **The deferred checks in OpenTTD 16 and in a browser** for scenarios, climates, industries and caching (each plan's Deferred section). None of the generated scenarios has been loaded in the game yet.
- **Town land from OSM boundaries** (`docs/towns/plan.md`, Deferred): sprawling regions like Las Vegas get town sizes from where their place nodes stand, not their real areas (Summerlin South comes out larger than the city of Las Vegas). Giving town tiles to the place whose administrative or census boundary holds them would fix the order and cover the land between nodes.

## Suggested order

1. The OpenTTD checks. Every feature above adds to files that have never been opened in the game, and a format mistake found now is cheaper than one found later.
2. Canals, signs and the scenario preview: the best value for the effort.
3. The rest as wanted. Each would start with an intent doc in `docs/<feature>/`, as the caching and industries designs did.
