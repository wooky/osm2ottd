# Frontend Intent

## Why

OpenTTD players who want a map of a real place have to put together a heightmap themselves, with outside tools and a lot of trial and error. osm2ottd lets them choose a real-world area and turn it into a playable OpenTTD map. The frontend is where the player makes those choices.

## Who it's for

OpenTTD players who know what a scenario or heightmap is but aren't GIS users. They should never need to think about projections, elevation datasets or OSM tags.

## What the experience should feel like

- **Map first.** The world map is the main thing on screen. Players find their area by panning and zooming, the same way they would in any web map.
- **What you see is what you get.** The box on the map is the OpenTTD map. Its shape matches the map's dimensions, and its grid shows roughly how the real terrain will be divided into tiles. The player can judge the scale and detail before generating anything.
- **The player decides what comes along.** Terrain is always included. Major roads, cities and other landmarks are each opt-in, so a player can start with an empty landscape or a fully populated one.
- **Settings stay out of the way.** The settings sit in a compact bar at the top. The defaults are sensible, so a player can draw a box and generate a map right away.
- **Local and private.** Everything runs in the browser. There are no accounts and no server, and nothing is uploaded.

## Success looks like

- A first-time player can go from opening the page to a selected region with the size they want in under a minute, without reading instructions.
- Players can see the trade-off between map size and the area covered: a bigger area at the same map size means coarser tiles.

## Not the goal

- A general-purpose GIS or map-editing tool
- Editing terrain or map features by hand in the browser
- Sharing or hosting generated maps online

Detailed behavior is in [spec.md](spec.md). The build order is in [plan.md](plan.md).
