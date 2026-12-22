# Industries Spec

## Purpose

This spec turns [intent.md](intent.md) into behaviour: how the scenario output turns a region's real industrial sites into OpenTTD's base industries of the chosen climate. It changes the scenario only; the heightmap and the town JSON stay without industries.

Facts about OpenTTD come from its 15.0 source (`~/OpenTTD`, tag 15.0); the scenario is written in 15's savegame version (362), which 16 loads (see [../scenario/spec.md](../scenario/spec.md)). The climate's snow line and desert and rainforest zones are those of [../climate/spec.md](../climate/spec.md).

## Input

- **`features.industries`:** a new feature, `{}` when on, with no options. Off by default, like Forests. Kept in the URL in `features=` with the others (`industries`).
- The climate, start year and towns come from the request as now.

## Decisions taken in the intent

- Real sites only: the app adds no industries to fill the map up or complete a chain.
- A site whose kind has no industry in the chosen climate is dropped; nothing becomes a stand-in.
- Every matched industry is kept as it is, whether or not its chain is complete on the map.
- One industry for each site.
- Farms are spread evenly within the real farm fields, a set distance apart.
- One town industry per town, as in the game.
- The player is expected to finish the scenario in the Scenario Editor, where they can add, remove and move industries.

## Choices this spec makes

Where the intent left the details open, this spec takes these, to be checked on the samples (see [Open questions](#open-questions)):

- **A site** is one OSM area (way or multipolygon). Points (oil wells, mine shafts) inside an area of the same kind belong to it; other points of the same kind within **1 km** of each other make one site together (an oil field of 200 wells is one oil wells industry).
- **Farms** are about **32 tiles** apart, the distance at which neighbouring farms' fields (which OpenTTD plants up to 16 tiles from the farm) don't overlap, and the real farmland around each farm becomes its fields.
- **Town industries:** every town that meets the type's rule gets one, as close to its centre as it fits.
- **Priority:** water, roads, bridges and town centres keep their tiles; an industry takes its tiles before the houses and forests, which give way to it.
- **Placement rules:** OpenTTD's rules for the climate (desert, rainforest, snow line, sea, town) apply; its map-edge rule for refineries and oil rigs and its one-industry-of-a-type-per-town rule don't, as in the Scenario Editor, which a loaded file isn't held to either.
- **Spacing:** two industries of the same type from sites stand at least **14 tiles** apart on either axis, middle to middle (OpenTTD's own distance for industries "too close"). Real sites cluster: an industrial estate of ten works would otherwise be a row of ten factories. Sites are placed largest first, so of a cluster the largest site keeps its industry and the others are left out as "too close". Different types may stand closer; farms keep their own grid, and town industries their towns.

## Output

### Which industry a site becomes

A site's tags give its **kind**; the climate decides which industry, if any, that kind becomes. A dash means the site is dropped in that climate.

| Kind | OSM tags | Temperate | Sub-arctic | Sub-tropical | Toyland |
|---|---|---|---|---|---|
| Coal | `landuse=quarry`, `man_made=mineshaft`, `man_made=adit` or `industrial=mine` with `resource=coal` or `lignite` | coal mine | coal mine | – | – |
| Iron ore | the same, `resource=iron_ore` | iron ore mine | – | – | – |
| Copper | the same, `resource=copper` | – | – | copper ore mine | – |
| Gold | the same, `resource=gold` | – | gold mine | – | – |
| Diamonds | the same, `resource=diamond` or `diamonds` | – | – | diamond mine | – |
| Power station | `power=plant` with `plant:source` coal, lignite, gas, oil, diesel, nuclear, biomass, biogas or waste | power station | power station | – | – |
| Oil field | `man_made=petroleum_well`; `industrial=wellsite` or `well_cluster` | oil wells | oil wells | oil wells | – |
| Offshore platform | `man_made=offshore_platform` on the sea | oil rig | – | – | – |
| Refinery | `industrial=refinery`; `man_made=works` with `product` oil, fuel or petroleum | oil refinery | oil refinery | oil refinery | – |
| Steelworks | `industrial=steelworks`; `man_made=works` with `product=steel` | steel mill | – | – | – |
| Paper mill | `industrial=paper_mill`; `man_made=works` with `product=paper` | – | paper mill | – | – |
| Printing works | `industrial=printing`; `man_made=works` with `product` printing or newspapers | – | printing works | – | – |
| Food plant | `industrial=food_industry`, `slaughterhouse`, `dairy` or `brewery`; `man_made=works` with `product` food, dairy, meat or beer | – | food processing plant | food processing plant | – |
| Sawmill | `industrial=sawmill`, `craft=sawmill` | sawmill | – | lumber mill (in the rainforest) | – |
| Factory | `man_made=works` or `industrial=factory` not matching a row above | factory | – | factory | – |
| Forest | `landuse=forest` areas, joined where they touch, of 100 ha or more | forest | forest (2 above the snow line) | – | – |
| Farmland | `landuse=farmland`, `landuse=farmyard`, `landuse=meadow` (not `meadow=wildflower`) | farms | farms (below the snow line) | farms (outside the desert) | – |
| Orchard | `landuse=orchard`; `landuse=plantation` without `crop=rubber` | – | – | fruit plantations | – |
| Rubber | `landuse=plantation` with `crop=rubber` | – | – | rubber plantations | – |
| Water works | `man_made=water_works` | – | – | water supply (in the desert) | – |

- A site matching more than one row takes the first.
- `landuse=industrial` without a kind, quarries for anything else (gravel, sand, stone, clay and so on), solar, wind and hydro power and other industrial land are not sites: OpenTTD has nothing like them, and they aren't counted.
- Farmland, orchards and plantations are spread (see [Farms](#farms)); every other kind is one industry per site.
- **Town industries** come from the towns, not from sites (see [Town industries](#town-industries)).
- **Toyland** has no industry from a site: only its town industry, the toy shop.

### Placing a site's industry

Sites are placed largest first (by area, then OSM id, so the result is the same every time). For each:

1. **Where:** the industry's tiles go as close as they fit to the site's centre (an area's centroid, or the middle of its points), trying each of the type's layouts (`table/build_industry.h`) at positions spiralling out from the centre, up to the site's own size or **8 tiles** (tuning), whichever is larger.
2. **What fits:**
   - every tile of the layout, and a one-tile margin round it, is inside the map and not a void edge tile;
   - every layout tile is land the industry may clear: grass, rough land, rocks, desert, snow or trees, not under a bridge, and not a town centre, road, water, house or another industry's tile; an oil rig's tiles are the opposite: flat sea at height 0 (its "water check" tiles too);
   - the type's climate rule holds on the layout's first tile, as `CheckNewIndustry_*` checks it: a sub-arctic forest at least 2 above the snow line, a sub-arctic farm more than 2 below it; a water supply in the desert zone, plantations and the sub-tropical farm and factory outside it; a lumber mill in the rainforest zone;
   - the land can be levelled (below).
3. **Levelled:** OpenTTD stands every base industry tile on flat land (only bank tiles may slope), and when it builds one it levels a platform with a one-tile margin round it to the height of the first tile's north corner (`CheckIfCanLevelIndustryPlatform`, `construction.industry_platform` 1). The scenario does the same: every corner of the layout's tiles and of the margin goes to that height. The position is refused if a corner that would change touches a tile other than clear land or trees, or would change by more than 1 at the margin's outer edge; the next position is tried.
4. **Spacing:** a site whose centre is within 14 tiles of an industry of its type already placed is dropped as "too close"; otherwise only positions whose middle is at least 14 tiles from every such industry are tried.
5. **Dropped:** a site with no position that fits is dropped and counted as "no room".

A site's tiles that the industry doesn't use stay as they are: grass, or trees if the Forests feature plants them.

### Farms

Farms (and sub-tropical plantations) spread over the land use instead of one per site:

- **The farmland:** every tile whose centre lies in a farmland area (or orchard, or rubber plantation) is a farmland tile, as forests are rasterised (`fillArea`).
- **Spacing:** candidate farm spots lie on a square grid **32 tiles** apart (tuning, `FARM_SPACING`), offset from the map's corner by the request's hash. At each grid point with farmland, the farm is placed as in [Placing](#placing-a-sites-industry), searching up to a quarter of the spacing from the point, with the farm's tiles on farmland tiles.
- A grid point with no fitting spot gets no farm, so a patch of farmland much smaller than the spacing usually gets none, and one of a few hundred metres on a fine map gets at most one.
- **Fields:** farmland tiles that are still clear land when the build ends, within 16 tiles of a farm (OpenTTD's field reach), become fields of the nearest farm (`MakeField`). Fields are the blocks of a grid 6 tiles across (10 in sub-arctic, about the size of OpenTTD's own fields), each with one crop (field type 0 to 8) from its hash; fences (fence 3, as OpenTTD plants them in sub-arctic and sub-tropical) go on the edges facing tiles that aren't fields, and between two fields on the north-east and north-west sides only, so no edge has two. Sub-arctic fields only more than 2 below the snow line, sub-tropical ones only outside the desert, as `PlantFarmField` plants them. Orchard and plantation tiles get no fields: plantations have none in OpenTTD.

### Town industries

Each town gets at most one of its climate's town industry, placed after the houses, on the tiles nearest the town centre where the type's rule allows:

| Climate | Industry | Which towns | Where |
|---|---|---|---|
| Temperate | bank (2 tiles) | towns of 1,200 people or more (the population of their houses) | on two house tiles of the town |
| Sub-arctic, sub-tropical | bank (2 tiles) | every town | on two house tiles of the town |
| Sub-tropical | water tower (1 tile) | towns with house tiles in the desert zone | on a house tile in the desert |
| Toyland | toy shop (2 × 2) | every town | within 9 tiles of the centre, on house tiles or free land |

- The houses the industry replaces are removed, and the town's house counts with them (OpenTTD counts the population again on load).
- Bank tiles may stand on the slopes OpenTTD allows them (`slopes_refused` SLOPE_E and SLOPE_S); the water tower and toy shop on flat land, levelled as above when they stand on free land.
- A town with no fitting spot gets none.

### Industries and towns

- **Each industry's town** is the town nearest its first tile by Manhattan distance to the town's centre, as `ClosestTownFromTile` finds it.
- **No towns:** OpenTTD can't have an industry without a town (its name needs one). With no town on the map (Cities and towns off, or none in the box), no industry is placed and the result says why.

### Industry records

Each industry is written as OpenTTD writes one it built at map generation (`DoCreateNewIndustry` with `_generating_world`), in the `INDY` chunk, ids from 0 in placing order:

| Field | Value |
|---|---|
| `location` | the layout's first tile, and the width and height of its tiles |
| `town` | see above |
| `neutral_station` | none (an oil rig gets its station from OpenTTD, below) |
| `type`, `selected_layout` | the type (0–36, `table/build_industry.h`), the layout's index + 1 |
| `prod_level` | 16 (`PRODLEVEL_DEFAULT`) |
| `counter`, `random_colour`, `random` | from the industry's hash (0–4095, 0–15, 16 bits), where OpenTTD uses `Random()` |
| `owner`, `founder` | `OWNER_NONE` (0x10) |
| `exclusive_supplier`, `exclusive_consumer` | 0xFF |
| `last_prod_year`, `construction_date` | the start year, 1 January of the start year |
| `construction_type` | 2 (map generation) |
| `was_cargo_delivered`, `ctlflags` | 0 |
| `psa`, `text` | none, empty |
| `produced` | one entry per produced cargo slot of the type, the cargo as the climate's cargo slot; `rate` the type's production rate times 0.5 to 1.5 from the hash (OpenTTD's smooth economy, the default); `waiting` 0; 61 history records, all 0 except last month's production, rate × 8 |
| `accepted` | one entry per accepted cargo slot, all 0 |
| `valid_history` | 2 (last month only) |

The industry-builder chunks are written as OpenTTD leaves them after generating a map (`IBLD` with `wanted_inds` = the number of industries × 65536, `ITBL` with every type reset), so it opens new industries during the game at the usual pace. The NewGRF mapping chunks (`IIDS`, `TIDS`) are left out: base industries need none.

### Industry tiles

Each tile of an industry is an `MP_INDUSTRY` tile as OpenTTD's map generation leaves it, just before it finishes building:

- type byte: class 8, tropic zone kept;
- m1: not completed (bit 7 clear), water class 3 (land) or 0 (sea, for an oil rig), construction counter 3, construction stage 2;
- m2: the industry's id; m3: random bits from the tile's hash; m4, m7, m8: 0;
- m5 and m6 bit 2: the tile's graphics (`gfx`) from the layout; the rest of m6: 0.

On the first tile loop after loading (in the Scenario Editor too, within a few seconds) OpenTTD completes each tile itself: it sets the completed bit, starts the power stations' smoke and the toyland animations, and builds an oil rig's station. So the file needs no animated-tile list and no oil-rig station.

## Pipeline

The scenario pipeline ([../scenario/spec.md](../scenario/spec.md#pipeline)) gains:

- **Download:** with Industries on, one more download on cells, after the forests: the areas and points of the tags in [the table](#which-industry-a-site-becomes) for every climate's kinds together, with `out body geom`, so that changing the climate downloads nothing; the kinds the climate doesn't have are left out as "no industry in this climate". The forests are downloaded too, in any climate, for forest sites. Counted in the survey and the size check (bytes per element to measure), listed as "Industries" in the large-download question, and shown as "Downloading industries".
- **Build,** after the roads and town centres, which may change heights, and the climate's snow line and zones:
  1. site industries, largest first, levelling their land;
  2. farms and plantations;
  3. houses (as now, on the tiles the industries left);
  4. town industries, replacing houses;
  5. forests (as now, skipping industry tiles);
  6. fields, on the farmland still clear;
  7. snow and desert ground (as now; industry tiles have none).
- The snow line is computed from the heights before the industries level their land, and kept.

## User interface

- **Scenario settings → Features:** an **Industries** checkbox, off by default, with the hint "Real mines, power stations, factories, farms and other industries that the climate has. Others are left out." When Cities and towns is off, the hint says industries need towns.
- **Progress:** "Downloading industries", with its requests.
- **Result panel:** the number of industries, the most common types ("12 farms, 4 coal mines, 2 power stations, …"), and the sites left out and why: "17 sites left out: 11 with no industry in this climate, 4 where the climate doesn't allow them, 2 with no room." Sites left out for spacing read "n too close to another of the same type". With no town, "No industries: OpenTTD needs a town first."
- **Import instructions** as now: the player opens the file in the Scenario Editor, where **Fund new industry** adds more, one at a time or at random.

## Out of scope

- Adding industries the map doesn't have, to fill the map or complete chains.
- Stand-in industries for kinds the climate doesn't have; toyland industries other than toy shops.
- NewGRF industries and industry sets.
- Stations, rails and vehicles.
- Industries in the heightmap or the town JSON.

## Open questions

Settled on the samples (`docs/industries/plan.md`, Phase 8):

- **The tags** catch the samples' power stations, refineries, works and sawmills. `landuse=meadow` (not `meadow=wildflower`) counts as farmland, since most pasture is tagged so.
- **The site join distance** stays at 1 km.
- **The farm spacing** stays at 32 tiles, the same density of farms per tile area at every map size.
- **Forests:** forest areas that touch are joined, and only forests of 100 ha or more become forest industries.
- **Levelling in hills** keeps the full platform: few sites end with no room in Innsbruck and Cluj.
