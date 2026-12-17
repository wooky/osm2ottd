# Test fixtures

- `utrecht-centre.tsv`: every building in central Utrecht (52.08–52.10 N, 5.10–5.13 E), 13,361 lines, as the towns pipeline downloads them from Overpass: tab-separated latitude, longitude, `building`, `building:levels`, `height`. Downloaded December 2026 with
  `[out:csv(::lat,::lon,building,"building:levels",height;false;"\t")];way["building"](52.08,5.10,52.10,5.13);out center;`

Data © OpenStreetMap contributors, available under the Open Database License (ODbL), https://www.openstreetmap.org/copyright.
