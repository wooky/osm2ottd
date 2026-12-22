# Frontend Spec

## Purpose

The frontend is a single-page Svelte app for choosing a rectangle of the world on an OpenStreetMap map and setting how it should be converted into an OpenTTD map. Everything runs in the browser, with no backend.

## Layout

```
┌──────────────────────────────────────────────────────────────┐
│ Configuration bar                                            │
│ [Width▾] [Height▾] [Features▾] [Accurate coastlines ☐]       │
│ [Start year 1950] [Grid ☑] [Search…] [Generate ▾]            │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│                 OpenStreetMap (fills the rest)               │
│                                                              │
│            ┌────┬────┬────┬────┐                             │
│            ├────┼────┼────┼────┤  ← selection box            │
│            ├────┼────┼────┼────┤    resizable, draggable,    │
│            └────┴────┴────┴────┘    with a grid overlay      │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

- **Configuration bar** sits at the top of the page. It is one compact row that wraps if needed, and it should stay small so the map gets most of the screen.
- **Map** fills the rest of the viewport and can be panned and zoomed like any slippy map.
- **Selection box** is drawn on the map in geographic coordinates, so it stays on the same place when the user pans or zooms.

## Selection box

- **Moving and resizing:** drag the body to move the box, and drag its corner or edge handles to resize it.
- **Aspect ratio:** the box keeps the ratio of the chosen map width to height. For example, a 512×256 map gives a box twice as wide as it is tall. When the user changes a dimension in the configuration bar, the box keeps its center and its on-screen area, and adjusts its shape. For example, going from 256×256 to 512×256 makes the box wider and shorter, not just wider.
- **Grid:** lines inside the box show how the region is split into OpenTTD tiles.
  - Drawing one line per tile is too dense for large maps, so the grid adapts. It shows tile lines when they are at least a few pixels apart on screen. Otherwise it falls back to coarser divisions, such as every 8, 16, 32 or 64 tiles.
  - The grid can be turned on and off from the configuration bar.
- **Axes:** two arrows labelled **x** and **y** start at the box's most positive corner (where OpenTTD's tile x and y are largest) and point the way x and y grow. They follow the box while it is dragged, and turn with the orientation. See [Orientation](#orientation).
- **Readout:** a small label on or next to the box shows the real-world size, for example "≈ 41 km × 20 km", and the resulting size of one tile in metres.
- **Projection:** the box is a rectangle in Web Mercator, which matches the map the user sees. The fact that real-world scale changes with latitude matters for the conversion step, not for drawing the box.
- **Initial state:** the box appears centered in the current view and takes up a moderate part of it.

## Configuration bar (initial set)

| Control | Values | Notes |
|---|---|---|
| Map width | 64, 128, …, 4096 | OpenTTD map sides are powers of two |
| Map height | 64, 128, …, 4096 | |
| Scenario settings | menu button | A drop-down of settings for **Generate scenario**: **Start year**, **Climate** and the **Features** checklist (see below). Generate town JSON also uses the Cities and towns options |
| Accurate coastlines | on/off, off by default | Decide sea and land from OpenStreetMap coastlines instead of elevation alone. Slower, and depends on a busy server, but gets polders, land below sea level and low coasts right. See the heightmap spec's "Sea and land" |
| Rotate | button | Turns OpenTTD's axes a further 90° clockwise on the world map, through four orientations. The button names where x and y point (for example "x west, y south"), and the arrows on the box show it. See [Orientation](#orientation) |
| Grid overlay | on/off | |
| Location search | free text | Lists the matching places (up to 5, each with its kind, e.g. city or river). Picking one jumps the map there (zooming in no further than level 12) and re-places the selection box in the middle of the new view. Nothing moves until a match is picked, even when there is only one |
| Generate | menu button | Opens a menu of outputs: **Generate heightmap** (a greyscale PNG for Play Heightmap), **Generate town JSON** (towns for OpenTTD's Load Town Data, used with a heightmap) and **Generate scenario**. An output not built yet is shown disabled, labelled "coming soon" (none now). Generate scenario needs no feature (with every feature off it is the land and the sea). Generate town JSON is enabled only while the Cities and towns feature is on; otherwise it is disabled with the hint "turn on Cities and towns in Scenario settings". Choosing an output starts a run, shown in the generation panel (only one run at a time; starting another asks whether to cancel the current one). The button is disabled, with the reason as its tooltip, until a selection exists. The menu works with the keyboard: arrow keys move between items, Escape closes it |

Heightmap settings will be added to this bar later, as the conversion features are built.

## Orientation

The box is a north-up rectangle on the world map, but in OpenTTD the map can lie any of four ways. The orientation is the number of quarter turns, clockwise on the world map, of OpenTTD's axes (`src/geo/orientation.ts`):

| Turns | +x points | +y points | Most positive corner | OpenTTD map size | Void edges |
|---|---|---|---|---|---|
| 0 (default) | west | south | south-west | width × height | north row, east column |
| 1 | north | west | north-west | height × width | south row, east column |
| 2 | east | north | north-east | width × height | south row, west column |
| 3 | south | east | south-east | height × width | north row, west column |

- OpenTTD draws tile (0, 0) at the top of its view, x running down-left and y down-right, so turn 0 shows the box as on the world map, turned 45°. The other turns show it turned a further 90° each. None mirrors it.
- Every output follows it: the heightmap image is turned so that OpenTTD's counter-clockwise import gives these axes (so turns 1 and 3 swap its width and height), the town file's positions are computed for it, and the scenario is written with it.
- The map size in the configuration bar stays the box's width and height on the world map; the import instructions give OpenTTD's size.
- The void edges are x = 0 and y = 0, the two edges away from the most positive corner; the heightmap panel names them.

## Feature selection

### Scenario settings menu

The settings that only make sense for a scenario are grouped in one drop-down, **Scenario settings**, so the bar keeps to what every output uses:

- **Start year:** a whole number, 1950 by default. 1950 and the limits (0 to 5,000,000) are OpenTTD's own. A value outside them, or not a whole number, is put back to the previous year. See `docs/scenario/intent.md`.
- **Climate:** Temperate (the default), Sub-arctic, Sub-tropical or Toyland. See `docs/climate/spec.md`.
- **Snow coverage:** shown only while Sub-arctic is chosen: 0% to 100% in steps of 10, 40% by default (OpenTTD's own), with the hint "Share of the land above the snow line, as in OpenTTD's new-game settings." Its value is kept while another climate is chosen.
- **Features:** the checklist below, with its "n of 4" count.

The terrain (heightmap) is always generated. On top of it, the user chooses which real-world features to include. The **Features** control is a dropdown that opens a checklist, which keeps the configuration bar compact. When closed, it shows a summary such as "Features: 3 of 5".

| Feature | Default | OSM source | In OpenTTD |
|---|---|---|---|
| Cities and towns | on | `place=city/town` (optionally `village`); option **English names** (off) | Towns, sized from their buildings |
| Major roads | on | `highway=motorway/trunk/primary` (optionally `secondary`) | Road pieces between towns |
| Water | on | `natural=water`, `waterway=river` | Lakes and rivers above sea level (the sea comes from the terrain, so it is always there) |
| Forests | off | `landuse=forest`, `natural=wood` | Tree tiles |
| Industries | off | mines, power plants, works, oil wells, farmland and more (`docs/industries/spec.md`) | The climate's matching OpenTTD industry; sites with none are left out |

"Other landmarks" is still loosely defined, so the last three rows are candidates. Each one is in the spec only if the conversion step can map it to something OpenTTD supports. Industries are built as designed in `docs/industries/`: a real site becomes the climate's industry of the same kind, or is left out; farms spread over farmland, and each qualifying town gets its town industry. Their hint says they need towns while Cities and towns is off.

Features apply only to scenarios. A plain heightmap ignores them. The sea is part of the terrain, so it is in the heightmap whether or not Water is on.

Railways are deliberately left out. In OpenTTD every piece of rail belongs to a company, so a map can't be generated with ownerless track.

- Some features have a level-of-detail option, such as whether towns include villages or roads include secondary roads. That option appears as a sub-option under its checkbox.
- A feature the converter does not support yet is shown disabled, labelled "coming soon", rather than hidden.
- **Optional preview:** while a feature is checked, its OSM data is drawn lightly inside the selection box, so the user can see what will be included. This is only worth doing if the data has to be fetched for the conversion anyway.

## State

The selection state is the single source of truth. It holds:

- the bounds as `{north, south, east, west}`. Longitudes are not wrapped, so a box across the antimeridian is stored as, for example, west 170 and east 190
- the map width and height in tiles
- the enabled features and their detail options
- whether to use accurate coastlines
- the display options

The map overlay and the configuration bar both read from this state and write back to it. The box, map size, features, the coastline choice, the start year, the orientation, the climate and the snow coverage are kept in the URL's query string, so a selection can be bookmarked or shared, for example `?box=4,51.5,5.25,52.1&size=512x256&features=towns,roads,water&detail=towns.includeVillages&coastlines=fast&year=1950&turn=1&climate=arctic&snow=60` (`coastlines=accurate` turns accurate coastlines on, `turn=` is the orientation, left out at 0, `climate=` is `arctic`, `tropic` or `toyland`, left out for temperate, and `snow=` is the snow coverage, left out at 40). The files are made for OpenTTD 16; the OpenTTD 15 option and its `ottd=` parameter were removed when 16 was released, and an old link's `ottd=` is ignored. Opening such a link frames the box on the map. A missing or invalid part falls back to the default. The grid setting is not saved.

## Out of scope for this document

- Fetching OSM data and elevation data
- Generating the heightmap and the OpenTTD output
- Downloading or exporting the result

## Open questions

- Should "Lock aspect" ever be off, so the box can be any shape and the map dimensions are inferred from it? Or should the box always follow the chosen dimensions?
- Is there a minimum or maximum real-world size for the region? A very large area at 64×64 tiles would make each tile kilometres wide.
- Should the box be rotatable, or always aligned north-up?
- Which candidate features (water, forests, industries) are worth supporting, and are there others to add?
- Should industries be included? Answered in `docs/industries/`: yes, real sites only, mapped by kind to the climate's base industries, and dropped when the climate has no match.
- How should town size be chosen when OSM population data is missing?
