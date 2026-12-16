# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

The repository is at its initial commit: it contains only `README.md` and `LICENSE`. There is no source code, build system, test suite, or tooling yet. When these are added, update this file with the build/lint/test commands (including how to run a single test) and a description of the architecture.

## Project goal (from README)

osm2ottd is an OpenStreetMap → OpenTTD map converter that runs locally in the user's browser. Planned features:

- Selecting a region of the world map
- Converting that region into a heightmap OpenTTD can import
- Selectively adding cities, roads, and other landmarks to the generated map

"Runs locally from your browser" implies a client-side application: processing should happen in the browser rather than on a backend server.

## License

AGPL-3.0. New source files and dependencies must be compatible with it.
