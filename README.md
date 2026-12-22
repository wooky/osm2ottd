# osm2ottd
OpenStreetMap to OpenTTD map converter, running locally from your browser. Features include:
* Ability to select a region of world map
* Converting the region to a heightmap that can be used by OpenTTD
* Selectively add cities, roads, and other landmarks to your map

## Data

Maps are built from:
* [OpenStreetMap](https://www.openstreetmap.org/copyright) data, © OpenStreetMap contributors, under the ODbL, through the public Overpass API servers.
* Elevation from [Terrain Tiles](https://registry.opendata.aws/terrain-tiles) (ETOPO1, SRTM, 3DEP, GMTED2010 and the regional sources listed [here](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)).
* Dry regions for sub-tropical scenarios from the Köppen–Geiger map for 1991–2020: Beck, H. E., T. R. McVicar, N. Vergopolan, A. Berg, N. J. Lutsko, A. Dufour, Z. Zeng, X. Jiang, A. I. J. M. van Dijk and D. G. Miralles, *High-resolution (1 km) Köppen-Geiger maps for 1901–2099 based on constrained CMIP6 projections*, Scientific Data 10, 724 (2023), [doi:10.1038/s41597-023-02549-6](https://doi.org/10.1038/s41597-023-02549-6), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `src/scenario/data/aridity.png` is derived from it (reduced to 0.1° cells holding the share of desert climate; see `src/dev/aridity.sample.ts`).
