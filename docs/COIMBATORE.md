# CODE REDLINE — Coimbatore edition

Second city for the same game, built the same way as Hexa Battlegrounds' "Operation Coimbatore": the same
OpenStreetMap elements, the same destination campus, one codebase. Everything except the map is unchanged — one world,
30 squads × 4 roles, the Redline Director, five levels, pit stops, Hexaware Gate, Welcome Convoy, scoring, letters.

## How to run it
**The host chooses the city on the host dashboard** (`/host` → "City for this event" → Chennai / Coimbatore) any time
before START. The choice is saved with the event, squads' earlier start-location picks are cleared, and the server
rebuilds its one world on the chosen map in a few seconds (phones reconnect by themselves and keep their squad and
seat). After START the city is locked. Projector and phones follow automatically.

`MAP` only sets the default for a brand-new event:

```
EVENT_NAME="Hexa Racing Grounds Coimbatore" MAP=coimbatore bash .devcontainer/start-server.sh
```

- `MAP=chennai` (default) or `MAP=coimbatore`. Any other value stops the server (no silent fallback to the wrong city).
- **The stored choice wins.** Once an event exists, its saved city is used on every restart; a different `MAP` is
  ignored (logged). Only the host dashboard changes it, and only before START.
- A Chennai event and a Coimbatore event can share one database: each server lists and accepts only its own start
  locations, and never disables the other city's.
- The web app needs no setting: it loads the map the server announces (`/api/event` → `map`). Each city is its own
  lazy chunk (Coimbatore ≈ 0.84 MB, 270 KB gzipped).
- Offline look at the roads on a phone (no server): `/test-drive?map=coimbatore&auto=1&q=medium`
  (`&course=mettupalayam` etc. picks another course's final approach; `&bench=180` records frame times).

## Geography (© OpenStreetMap contributors, ODbL 1.0)
| Item | Value |
|---|---|
| Extract | `tamil_nadu` from download.openstreetmap.fr, file dated 29 Nov 2026; bbox 10.90–11.34 N, 76.80–77.16 E |
| Roads | motorway → tertiary (+ links): 21,347 nodes, 22,278 edges; signals and fuel-station positions from OSM |
| Destination anchor | OSM way 171990123 **"KGISL India Land"** (India Land Tech Park / CHIL SEZ, Keeranatham) — 11.10318 N, 76.98754 E |
| Gate | nearest public-road node to that campus outline, 143 m from its centre |
| Scale | uniform **95.6 %** (Chennai is 85 %); chosen so the longest natural route (Mettupalayam) = the 30-min reference target |

**Not verified:** OpenStreetMap has no element named "Hexaware" in Coimbatore, so the office's position inside the
campus is not surveyed (Battlegrounds made the same choice for "Tower D"). No campus-internal roads, buildings or
entrances are modelled. Buildings along the roads are procedural, not real-world replicas. No Hexaware logo is used.

### Start locations (all verified against exact OSM elements; 6 squads each = 42 places for 30 squads)
| Start | OSM element | Straight-line to gate | Natural drive | Course (reference car) | Disclosed route via |
|---|---|---|---|---|---|
| Gandhipuram | n295998158 (place=suburb) | 9.7 km | 12.1 min | 30.0 min · 29.1 km | Ukkadam → Coimbatore Airport |
| Coimbatore Junction | n13326713960 (railway stop) | 12.0 km | 13.6 min | 30.1 min · 25.5 km | Gandhipuram → Singanallur |
| Coimbatore Airport | w128979883 (terminal building) | 9.8 km | 15.5 min | 30.0 min · 29.7 km | Thudiyalur → Saravanampatti |
| Ukkadam | n803691379 (place=suburb) | 12.7 km | 14.7 min | 29.3 min · 28.0 km | Singanallur → Coimbatore Airport |
| Thudiyalur | n247429168 (place=suburb) | 5.6 km | 9.8 min | 29.8 min · 29.9 km | junction of Sitra–Kurumbapalayam Road × Avinashi Road |
| Sulur | n803091162 (place=town) | 17.3 km | 27.6 min | 30.0 min · 31.7 km | Keeranatham |
| Mettupalayam | n249984401 (place=town) | 23.2 km | 30.0 min | 30.0 min · 30.0 km | — (direct) |

Route normalisation is the same disclosed rule as Chennai: shorter natural routes are extended through named real
places until every course takes the reference car ≈ 30 min (all seven are within 29.3–30.1 min; the test allows ±10 %).
10 checkpoints per course at equal fractions of reference time; identical maximum driving score from every start.
New for this map: candidate courses that run back along themselves for more than 12 % of their length are rejected
(worst accepted course: 8 %), and via-only places (Singanallur, Annur, Saravanampatti, Keeranatham) widen the choice.

- **Service stations:** 11, every one at a real OSM `amenity=fuel` position (5–44 m away), generic names
  ("Redline Service — <road>"), two per course inside its service-window bands.
- **Area names and signs:** 65 real OSM place names along the courses; 162 roadside signs (blue place boards, green
  "Hexaware · India Land  N km" direction signs before every checkpoint). Example (Sulur course): Papampatti Pirivu →
  Ondipudur → Singanallur → Ramanathapuram → PN Palayam → Siddhapudur → Ganapathy → Sivanandhapuram → Saravanampatti →
  Keeranatham. OSM spells one suburb "Sarvanampatti"; the sign shows OSM's spelling.
- **Spawn grids** are placed on the first straight stretch of each course (≤ 400 m in), clear of junctions, slots
  ≥ 7.5 m apart.

## What changed in the code
| Part | Where |
|---|---|
| Extract (bbox, pinned OSM ids) | `tools/mapbuild/extract.py`, `places.py` — third argument `coimbatore` |
| Graph, starts, courses, stations, spawn grids | `tools/mapbuild/src/build.ts` (`CITY_DEFS`), `src/places.ts` |
| Map data | `packages/shared/src/map/coimbatore.map.json`, `coimbatore.places.json`, entry `@redline/shared/map/coimbatore` |
| City labels (text only) | `CITY_LABELS` / `cityLabels()` in `packages/shared/src/map/types.ts` |
| Server | `MAP` parsing (`config.ts`), stored-city resolution, `GET/POST /api/host/city`, shared-catalogue isolation (`app.ts`, `registration.ts`); in-process world rebuild (`index.ts`) |
| Web | host city picker (`pages/Host.tsx`), `useWorldMap`, projector title, host/racer attribution line, `/test-drive?map=coimbatore`, credits |
| Bots | `tools/loadtest` follows the server's map; `eventtest.ts --map coimbatore` |
| Tests | `apps/server/test/coimbatore.test.ts` (13 tests) |

Rebuild: put `tamil_nadu.osm.pbf` in `tools/mapbuild/data/raw/`, `pip install osmium`, then
`npm run map:extract:cbe && npm run map:build:cbe`. The Chennai files are not touched by these commands.

## Tested
See `docs/PROGRESS.md` (2026-12-01) for the numbers of this build.

## Not done / needs the organiser
- **No real phone has driven the Coimbatore map yet.** Run `/test-drive?map=coimbatore&auto=1&bench=180&q=medium` on
  the cheapest phone expected, and one 10–20 person rehearsal on a `… TEST` event name with `MAP=coimbatore`.
- Browser (Playwright) tests could not run in the build environment (no browser download); they run in GitHub Actions
  on push. They cover the Chennai/test maps; there is no Coimbatore-specific browser test yet.
- The realistic "vertical slice" (`/slice`, `/benchmark`) is still the OMR stretch in Chennai. The Coimbatore game
  scene uses the same streamed engine (roads, signs, vegetation, traffic) but has no hand-tuned Coimbatore landmarks
  (no India Land towers, flyovers or airport models).
- Trivia/bluff prompts are city-neutral except one Chennai general-knowledge line (Marina Beach); no
  Coimbatore-specific question bank was written.
- Venue network in Coimbatore, the server host for event day, and approved branding are open exactly as in
  `docs/READINESS.md`.
