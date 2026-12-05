# Adaptive trip dashboard — design and combined roadmap

> The saved trip page is now the trip workspace (tabs Przegląd, Podróż, Zwiedzanie, Więcej): see `docs/TRIP_WORKSPACE.md`. This document describes the data and lifecycle it still uses.

The saved trip page becomes a dashboard that changes with the trip. It reuses every existing window of the trip page
(stages, stay, map, costs, photos, price alert, about the place, people) and the Local Exploring module
(`docs/LOCAL_EXPLORING.md`); nothing is removed, less relevant parts move down.

## Inspected before building

* Trip page: `renderTripPage` → `paintTripPage` (head + horizontal stage strip `tripFlow`/`groundFlow` + `tripTools`
  buttons, sheets for details). Trip data is the saved snapshot in `dbo.UserFavorites` (`f.trip`).
* Destination knowledge: `/api/places/about` (Wikipedia/Wikidata: picture, country, time zone), stored 30 days.
* Sightseeing plans: `dbo.ExplorePlan` (stage 1 of Local Exploring) and the `trip.explore` mirror.
* Illustrations: `assets/onward/illustrations/*` (text-free ones reused), banners with text are not used.

## What is in it (`assets/app.dashboard.js`, `assets/app.dashboard.css`)

| Part | Behaviour |
|---|---|
| Hero | Destination picture from the city's Wikipedia article (cached on the server 30 days) with a painted SVG filter; without a picture a painted scene (sea / mountains / city) drawn the same way every time for that destination. Editable trip name, destination and country, dates, nights, people, countdown or "day N of M", stage chip. |
| Stage | `PLANNING` (not saved as my trip), `PRE_DEPARTURE`, `DEPARTURE_DAY`, `IN_PROGRESS`, `RETURN_DAY`, `COMPLETED` from the dates at the destination (UTC offset from Wikidata, else the device). Manual correction from the chip; it holds until the date-based stage moves on (stored as `trip.dash`). |
| Co dalej? | One prominent action + up to three rows, chosen from facts: add stay, plan airport transfer, collect places, assign places to days, price alert, check the journey (≤7 days), leave home at…, start/continue sightseeing, get ready to go home, add photos. No AI. |
| Journey | Boarding-pass card: codes, cities, times, carrier, data status — *Wg rozkładu* (timetable), *Szacunek* (estimate: leaving home), *Brak danych*. "Cały przebieg podróży" expands the existing stages vertically (weather chips live there). Opens itself on departure and return days. |
| Plan zwiedzania | Illustrated feature card: places saved, days with a plan, unassigned, next place; *Zaplanuj zwiedzanie* / *Zobacz plan* / *Rozpocznij* / *Kontynuuj zwiedzanie* — opens the Local Exploring tabs. |
| Secondary | Compact tinted cards: Nocleg, Komunikacja, Mapa podróży, Budżet. |
| Supporting | Rows: price alert, trip photos, about the place, edit in planner, delete. |
| Order | Sections reorder by stage (journey first before/at departure and return, sightseeing first during the trip). |
| Layout | Phone: one compact column. Desktop ≥1024 px: hero on top, main column (Co dalej?, journey, sightseeing) and a sticky 340 px sidebar (cards, more). The generic page header is hidden on the dashboard. |
| Data | `GET /api/trip-dashboard?trip&name&lat&lon&lang&today` — destination + sightseeing summary in one request (each part may be null). Guests: `/api/places/about`. Maps, photos, weather details stay lazy (only in their sheets). |

Semantic tokens (`--pv-*`): navy `#173B65`, gold `#F4C75E`, exploring `#FFF5DE`, stay `#EAF2FA`, navigation
`#EAF3EB`, budget `#F4EFE8`, memories `#F1EDF8`, alerts `#FCEDE5`, each with a dark-ink pair and dark-theme values.

## Combined roadmap (dashboard + Local Exploring)

| # | Done / next | Content |
|---|---|---|
| 1 | ✅ #112 | Local Exploring stage 1: plan document, Moje miejsca, Plan dni, day settings, migration. |
| 2 | ✅ this PR | Trip dashboard: hero, lifecycle, Co dalej?, journey card, exploring card, tiers, tokens, desktop layout, summary endpoint. |
| 3 | ✅ #114 | Day timeline with multimodal segments (walk / bus / ferry / car) and verification status, timeline ↔ map sync, desktop split view; dashboard "today" card shows the current and next activity from it. |
| 4 | ✅ #114 | Rozpocznij zwiedzanie (execution mode: visited / skip / extend / break / replan the rest), offline day copy; dashboard *Kontynuuj* resumes it. |
| 5 | ✅ #116 | Hybrid AI planner (LLM proposes, optimiser checks), plan all days / one day / rest of today, diff before replacing. |
| 6 | ✅ #115 | Preparation: packing checklist and documents (new small per-trip lists), checkout reminder on return day, final expenses and visited places on completion (memories). |
| 7 | ✅ #117 | Shared place catalogue (`dbo.Place`), freshness + refresh, provider limits/backoff/circuit breakers; discovery filters (radius, location, categories, custom places). |
| 8 | ✅ #118 | One MapLibre map component across the app (clustering, per-mode route styles, selection), lazy everywhere. |
| 9 | ✅ #119 | **My Trips collection**: views Karty / Lista / Kalendarz (remembered; calendar = existing PVCAL), groups W trakcie / Nadchodzące / Archiwum from the dashboard lifecycle, nearest/active trip with gold accent + countdown, TripCard (painted art, dates, nights, people, compact transport, aggregated sightseeing line, readiness chip, contextual action, ⋯ menu: edit, share, duplicate, archive, delete with confirmation), deterministic TripReadinessService (`PVT.readiness`, also shown on the dashboard), shared destination artwork cache (`PVD.artGet/artPut`), one `GET /api/trips-summary` (all plans in one query + missing artwork). |
| 10 | ✅ #120 | **Targeted Local Exploring refinement**: "Edytuj plan dnia" (compact itinerary editor, drag-and-drop, per-stop ⋯ menu, compact transport rows with a detail sheet, sticky Anuluj / Zapisz zmiany) and "Transport i okolica" (tabs Komunikacja — reusing the Komunikacja planner — and W okolicy — cache-first nearby places with refresh, compact inline errors, skeletons). |
| 11 | ✅ this PR | **Moje miejsca redesign**: compact header (city, country · Zwiedzanie, info icon → population etc. in "O mieście"), three/four tabs always in one row, compact rows with category icons and full names, groups Nieprzypisane / Dzień N (date, count, visit time only), Wszystkie / Nieprzypisane / Filtry (day, kind, duration, sort by name/time/date added; kept across sections), "Zaznacz" bulk mode (assign/move/unassign/remove, confirmation only for removal), ⋯ menu per place (day, visit time, info, map, unassign, remove), undo toasts, save status only while saving or on error, desktop two columns with a days overview and drag-and-drop. |
