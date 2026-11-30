# coimbatore.map.json / coimbatore.places.json — data licence

Both files are **Derivative Databases** produced by `tools/mapbuild` from OpenStreetMap data
(extract `tamil_nadu` from download.openstreetmap.fr, file dated 2026-11-29, downloaded 2026-12-01).

**© OpenStreetMap contributors.** Available under the **Open Database License (ODbL) 1.0**:
https://opendatacommons.org/licenses/odbl/1-0/ — attribution: https://www.openstreetmap.org/copyright

These derivative databases (road centrelines, classes, lane counts, one-way flags, signal positions, verified
reference locations, generated courses, place names, sign positions) are likewise made available under ODbL 1.0.
Buildings, vehicles and all other visuals in the game are original procedural content, not OSM data.

The destination is anchored on OSM way 171990123 "KGISL India Land" (India Land Tech Park / CHIL SEZ). OpenStreetMap
has no element named "Hexaware" in Coimbatore, so the office position inside the campus is NOT surveyed; the in-game
gate is the nearest public-road node to that campus polygon.

Reproduce: `npm run map:extract:cbe` (needs the PBF in `tools/mapbuild/data/raw/`) then `npm run map:build:cbe`.
