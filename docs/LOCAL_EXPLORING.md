# Local exploring — inspection and migration plan

Goal: turn the city sheet's sightseeing plan into **Discover → Collect → Assign to days → Configure → Optimise → Explore**,
inside Voyage, reusing what already works. Delivered in stages; each stage ships on its own and keeps user data.

## 1. What exists today (inspected)

| Area | Where | State |
|---|---|---|
| Attractions | `src/attractions.js` (Wikipedia + Wikidata, page views), `/api/places/attractions` | Works. Answers stored 30 days in `dbo.DataSnapshot` via `src/stored.js` (database first, shared by all users). No per-place table. |
| Nearby POIs | `src/nearby.js` (OSM/Overpass, opening hours) | Used by the AI planner only. |
| Destination facts | `src/knowledge.js` | Wikipedia/Wikidata, stored 30 days. |
| Routing | `src/driving.js`: `/api/path`, `/api/tour` (OSRM foot/car, ferry steps flagged), `/api/walk` | Works, stored 30 days. |
| Public transport | `src/transitous.js`, `src/city-transit.js`, `src/airport-transfers.js`, Komunikacja screens | Works for journeys; not yet used inside a day plan. |
| AI | `src/ai-planner.js` (`dbo.TripAiPlan`, Anthropic), `src/city-ask.js` | City plan generation and Q&A exist. |
| Plan storage | `trip.explore` inside the saved trip JSON (`dbo.UserFavorites`) | One group per city/day. Saved-trip snapshot limits: 60 kB, 20 items per list, depth 8 — too small for a collection. |
| UI | `assets/app.explore.js` (PVX: lists, plan, map html), `assets/app.js` (`xp*` handlers) | Tabs Atrakcje / Mój plan / Dojazdy; day chips, route map (Leaflet + OpenFreeMap via `pickBaseLayer`), Google Maps embed. |
| Maps | Leaflet everywhere (`TRIPMAP`, `XPMAP`, picker), OpenFreeMap vector style via `app.mapstyle.js` | Several separate instances. |

## 2. Data model

**User plan (new, stage 1)** — `dbo.ExplorePlan (user_id, plan_id, trip_tid, doc JSON, version, created_at, updated_at)`.
One document per plan (default: one per city of a trip; up to 12 per trip):

```
{ city, title, tz?, defaults:{…settings}, days:{ 'YYYY-MM-DD': {…settings, title} },
  places:[{ id, name, lat, lon, wiki|key, kind, min, priority:'must'|'pref'|'opt', note, fixed:{day,time},
            day:''|'YYYY-MM-DD', order, visited, skipped, custom, from… }] }
```

Settings: `start, end, budget, startFrom/startLat/startLon/startName, endAt…, returnHome, mode, modes[], maxWalkKm,
pace, meal/mealMin, rest, stepFree, transportBudget`. Day settings override trip defaults.

**Shared catalogue (stage 4)** — `dbo.Place (place_key PK: 'wd:Q…' | 'osm:node/…' | 'geo:lat,lon:name', lat, lon,
category, image, visit_min, opening_hours, price, accessibility, source_url, source, fetched_at, refreshed_at)` and
`dbo.PlaceText (place_key, lang, name, description)`. Filled from the attraction/nearby answers already stored;
user plans reference `key` and keep their own priority/notes/duration.

## 3. Migration of existing data

* No server-side rewrite. The app reads `trip.explore`; when a city has no plan document it builds one
  (`PVP.fromGroups`): every place keeps its day, order, start point and day settings; day trips stay as they are.
* The document is saved to `dbo.ExplorePlan` (signed in) or the device (`localStorage`), then mirrored back to
  `trip.explore` (`PVP.toGroups`), so the map, routes, trip stages and older app versions keep working.
* Before `npm run db:migrate` the API answers `503 not-migrated`; the app keeps plans on the device and says so.
* Deleting an account deletes its plans (`src/auth.js`).

## 4. Stages

| Stage | Scope | Acceptance criteria covered |
|---|---|---|
| **1 — this PR** | Plan document + `dbo.ExplorePlan` + `/api/explore-plans` (versioned, 409 on conflict), device copy, migration. Tabs **Odkrywaj / Moje miejsca / Plan dni** (Komunikacja reachable from the day). Collection without dates: priority, duration, notes, reservation day+time, visited, remove. Assign / move between days / reorder; "Rozplanuj na dni" (nearby places together, time-aware, preview first). Day head: time window, total incl. travel + meal + return, free time, conflicts (too long, late for a booking, booking on another day, >20 stops). **Day settings modal** with trip defaults. "Ułóż najkrótszą kolejność" (preview, bookings respected). Save status. | 1, 2, 3, 4 (times; start place), 6, 9 (never moved silently), 10 |
| 2 | **Timeline as the main view**: segments with mode, times, distance, source, verified/unverified; ferry as its own segment (never walk); public transport from Transitous/Komunikacja per segment; end location / return; breaks as items; timeline ↔ map selection sync; desktop split view (list left, map right); drag-and-drop on desktop. | 4 (end place), 7, 8, 12, 13 |
| 3 | **Hybrid planner**: LLM proposes groups, durations and explanations from the collection; the deterministic optimiser orders and checks feasibility (opening hours where known, bookings, time window); plan all days / one day / remaining part of a day; conflicts with proposed fixes; diff preview before replacing. | 5, 9 |
| 4 | **Shared catalogue** (`dbo.Place`), freshness indicator + "Odśwież informacje", TTL, request dedup, per-provider rate limit, retry with backoff, circuit breaker, stale-if-error. Discovery by accommodation, current location (permission), radius, categories incl. restaurants/shopping/beaches (OSM), custom place from address / pin / map link. | 11, 15 |
| 5 | **Rozpocznij zwiedzanie**: current/next activity, navigate, visited / skip / extend / break / add unexpected, replan the rest keeping what's done; offline copy of the day. | 14 |
| 6 | **One map component** (MapLibre GL with OpenFreeMap; clustering, numbered markers, per-mode route styles, UI-aware fitting, selection, location, full screen); replace Leaflet instances one by one. Painted destination illustrations for discovery. | 13 (polish) |

## 5. Risks and decisions

* Two copies of the plan (document and `trip.explore` mirror) are intentional until every screen reads the document;
  the document is the source of truth, the mirror is rebuilt from it.
* Conflicts between devices: last writer must hold the current version; on 409 the newer server copy wins and the
  user is told. Device-only edits made offline are pushed on the next save.
* Nothing is invented: travel times come from OSRM (verified geometry) or are marked "≈"; boat timetables, prices
  and opening hours are shown only from a source, otherwise as "unverified" with a lookup link.
* The 20-stops-per-day limit of the map mirror stays; the plan can hold more and warns.
