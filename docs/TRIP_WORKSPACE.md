# Trip workspace - saved trip dashboard and sightseeing redesign

The saved trip page (`/trip?id=…`) is a workspace with a compact destination header and four trip tabs. It replaces
the long stacked dashboard of `docs/TRIP_DASHBOARD.md`; every window, action and piece of data stays the same.

Builders: `assets/app.tripdash.js` (`PVW`, no DOM, no server) and `assets/app.tripdash.css`. The trip page in
`assets/app.js` (`twWorkspace`, `twJourneyItems`) feeds them with facts of the open trip - nothing is hardcoded.
Texts use the app's `t(pl, en)` / `L2` mechanism.

## Phases

| Phase | Status | Content |
|---|---|---|
| 1 - shared foundations | ✅ | `PVW` components (header, sticky header, tabs, readiness, tasks, primary action, journey summary, sightseeing summary, tool card, More groups, timeline), tokens reused from `--pv-*`, trip tabs. |
| 2 - trip dashboard | ✅ | Compact header, compact readiness, task list, one flights card, tool cards, Więcej groups, journey timeline tab, sightseeing as a tab. |
| 3 - sightseeing planner | ✅ | Planning progress, compact day selector, day summary, compact timeline, place details sheet, add-place sheet, free time. |
| 4 - active sightseeing | ✅ | Dedicated sightseeing mode, progress, contextual navigation, photos, replanning. |
| 5 - validation | ✅ | Layout, PL/EN, saved trips, persistence, AI proposals, incomplete data. |

## Header and tabs

* **Header** (`PVW.headerHtml`): the painted destination picture (Wikipedia photo through the paint filter, or the
  city/sea/mountain scene) as background, lower than before (168 px phone, 200 px desktop), text on a navy gradient.
  Trip name, country · dates (`12–15 czerwca 2027`), nights · people, status · countdown. A back arrow replaces
  "Moje podróże", a share icon replaces "Udostępnij", and a ⋯ menu holds rename, trip stage, edit in the planner and
  trip settings.
* **Sticky bar** (`PVW.stickyHtml`): the trip tabs stick under the top bar; once the picture scrolls away the bar also
  shows the trip name, dates and stage, so the open trip is always clear. The full picture is never sticky.
* **Tabs** (`PVW.tabsHtml`): Przegląd, Podróż, Zwiedzanie, Więcej - an underlined tablist (arrow keys, Home, End),
  visually different from the app's bottom navigation. The chosen tab is kept per trip for the browser session
  (`sessionStorage['pv-tw-tab']`). Below 600 px the tabs show only icons (overview grid, route, wallet, sheet with lines); the name
  stays as the button's `aria-label` and `title`. Wider screens show the names.

* **Colours by level** (tokens at the top of `app.ref.css`, light and dark): app bar navy, the trip (header, scrolled bar, selected
  tab) teal `--tw-trip`/`--tw-tab-*`, day headers amber `--tw-day-*`, buttons blue. Przegląd categories have their own colour and
  icon: Dojazd blue, Nocleg violet, Powrót orange, Przygotowania green (`--cat-*`).

## Przegląd

**Now:** only the essentials (`twEssentials` in `app.js`, `PVW.essentialsHtml`): home, flight (or ride), destination,
each stay, return flight, home - icon, name, date and time in one card. Times of leaving and reaching home are estimates
("ok."). A row opens its stage window. A missing stay shows "Dodaj nocleg". Below it `PVW.overviewSummaryHtml`
sums up Budżet, Plan and Dokumenty; each row opens its tab. Full lists stay in the tabs, sharing and the price alert in the ⋮ menu; what is still missing shows on the card in Moje podróże.

Earlier layout, for reference:

Order on a phone: readiness, tasks, one primary action, flights/journey, sightseeing, travel tools. During the trip
the action and sightseeing come first; after the trip the photo book, sightseeing and tools. On a computer
(≥1024 px): main column (action, journey, sightseeing) and a sticky 360 px side column (readiness, tasks, tools).

* **Readiness** (`PVW.readinessHtml`): "Gotowość podróży · 4 z 5 elementów przygotowanych", bar and percentage;
  "Sprawdź szczegóły" expands the items. One status vocabulary everywhere (`PVT.STATUS_TX`): Zaplanowane,
  Potwierdzone, Szacunek, Wymaga uzupełnienia, Opcjonalne, Nie dotyczy. Optional items never block.
* **Tasks** (`PVW.tasksHtml`): `PVD.nextActions` (facts, no AI) as compact rows - icon, title, one line, chevron,
  amber dot for journey gaps. With nothing left: "Twoja podróż jest gotowa!".
* **Primary action** (`PVW.primaryAction`): Dokończ przygotowania / Zobacz plan podróży (before), Rozpocznij /
  Kontynuuj zwiedzanie / Kontynuuj podróż (during), Stwórz fotoksiążkę (after).
* **Flights** (`PVW.journeySummaryHtml`): both directions in one card, times strongest; "Według rozkładu" only - the
  app has no real-time flight data, so nothing is labelled live. Trips by train, bus or car show "Przejazd"; a trip
  with no saved journey points to the planner. The boarding-pass details stay in the stage windows.
* **Sightseeing** (`PVW.sightsSummaryHtml`): white card with a gold edge, three metrics, "Pierwsze miejsce" before the
  trip and "Następne miejsce" during it, one link into the Zwiedzanie tab.
* **Travel tools** (`PVW.toolCardHtml`): Nocleg, Komunikacja lokalna, Mapa podróży, Budżet, Zdjęcia, Fotoksiążka;
  icon above the text, two columns on phones, three on tablets.

## Podróż

`twJourneyItems` builds one chronological timeline grouped by day: leaving home, flight or ride out, arrival,
airport transfer, the leg to the stay, check-in, each day at the destination (places planned that day, or a day
without a plan), check-out, flight or ride back, home. Each item opens the existing stage window (bottom sheet on a
phone). Missing parts say "Wymaga uzupełnienia"; leaving home is "Szacunek"; flights are "Według rozkładu".
A sightseeing day opens the Zwiedzanie tab on that day.

## Plan: one page, four numbered sections

`PVW.planSectionsHtml` draws the sections with the same headings as Przegląd. A section with nothing in it is left out and
the numbers stay in order (a shared or finished trip has no *Planuj dni*).

1. **Miejsca**: how many places are collected; opens collecting places (`#places`), with *Wróć do planu* back to the page.
2. **Planuj dni**: planned days and places without a day; opens the day planner.
3. **Zwiedzanie**: *Rozpocznij zwiedzanie* (or *Kontynuuj*) for today or the first day not marked as done, and the day cards with places only. Below 1024 px the map button is in its heading.
4. **Inne**: Loty i dojazdy (`twMovesHtml`: flights, transfers, the stay and saved city rides, day by day), Transport i okolica, Informacje o miejscu and, when the map is not beside the page, Mapa podróży.

- **Collecting places** is only about places: the list to choose from, *Zbierz wszystkie* (collects every place shown,
  with undo), own places and the chosen list. It has no way into day planning.
- **Planning days**: *Planuj dni* opens a full-screen window (`TRIPV.sheet='dayplan'`, `TRIPV.dayMode='plan'`,
  `PVP.dayPickHtml`) on the first day without places; *+ Dodaj miejsce* opens it on that day. It only adds places: tap to add,
  × to take off, move from another day. Every day looks the same there and it never shows sightseeing mode.
  *Rozpocznij / Kontynuuj zwiedzanie* is one button above the days (`PVW.exploreDay`: today, otherwise the first day with places not marked as done; when all are done it shows the last one) and opens the full day plan (`dayMode='run'`). A tapped place opens only that place (`xpPlaceOn`, `twPlaceSheet`).
- **Day cards**: amber bar with the day number, date, number of places and hours. Each place has its number and its own
  "11:00 – 12:30", from the same timeline as the full day plan (`xpDayEntries`); walks and breaks are only in that plan.
- Escape and Back close the innermost window first (`xpCloseInner`). Transport opened from the planner returns to it.

The sections below describe the planner's content; where they say "tab", it is now this window.

## Zwiedzanie

The sightseeing plan (Miejsca do zwiedzania → Plan dni, `docs/TRIP_PLAN_STEPS.md`) now lives in the tab instead of
a window over the dashboard; every former "open the plan" button switches to the tab. `xpShown()` replaces the old
"sheet is open" checks, so loading, saving and live refresh behave as before. For an archived trip the tab lists the
visited places (marked in sightseeing mode) and the rest of the plan, read-only.

### Plan dni (phase 3)

- **Planning progress** (`PVP.progressHtml`): one line "✓ N miejsc wybrano · R z D dni gotowe · Edytuj miejsca"
  instead of two large step cards; places without a day get one amber line with *Przypisz* and *Rozłóż* (AI when
  the assistant is available, otherwise the automatic split). Step 1 keeps its sub-tabs under a one-line header.
- **Day selector**: compact chips "Dzień 1 / 12 sob.", all visible up to 5 days, horizontally scrolled above that,
  sticky under the trip tabs on phones. A ready day has a check, a day with places but not ready has a dot.
- **Day summary** (`PVP.dayPanelHtml`): title, "09:00–17:58 · 5 miejsc", three metrics (sightseeing, on the way,
  free time - free time of 30 min or more is a button that plans it), conflicts, **one primary action** that follows
  the day's state (Dokończ plan dnia → Rozpocznij zwiedzanie → Kontynuuj zwiedzanie) and an icon toolbar: route map,
  transport, AI assistant (only when available), edit plan, day settings.
- **Compact timeline**: smaller markers, one-line moves, category icon and "45 min · do 09:48" per visit. When all
  walks are estimates there is one note "Czasy przejścia są orientacyjne." instead of a badge per segment; navigation
  and camera icons appear only in sightseeing mode. Tapping a place opens its details.
- **Place details** (`PVP.planPlaceSheetHtml`): category, day, photo and description when known, arrival / visit /
  getting there / area, and actions by mode (navigate, visit time, order, another day, remove; in sightseeing mode
  also photo and "visited"). Nothing is invented - no opening hours when we do not have them.
- **Add a place** (`PVP.addPlaceSheetHtml`): "+ Dodaj miejsce" opens a sheet with the reference point (last place of
  the day or the start) and tabs Moje miejsca / W pobliżu / Polecane AI. My places lists only places without a day,
  nearest first, with an estimated time and a "Daleko" warning above ~45 min on foot.
- **Free time** (`PVP.freeTimeHtml`) is a card in the day, with a proposal the user previews before saving.
- Categories: `food` is now "Posiłek"; new `sight`, `cafe`, `walk`, `rest`, `transport`.

### Tryb zwiedzania (phase 4)

`PVP.activeHtml` replaces the day summary while a day is being explored (the state lives in the plan document:
`days[day].run.started/paused/done/breaks`, `place.arrivedAt/visited/skipped`, so it survives reloads and devices).

- **Header**: "Tryb zwiedzania · Dzień 1 · sob., 12 czerwca" and ✕, which only pauses (progress kept; the day summary
  then offers *Kontynuuj zwiedzanie*). *Zakończ zwiedzanie na dziś* ends the day.
- **Progress**: bar, "2 z 5 miejsc odwiedzone · 1 pominięte" and, for today only, *Zgodnie z planem* or
  "+40 min względem planu" (the rest of the day recalculated from now vs. start + time for sightseeing).
- **Next stop card** with a status (Zaplanowane · W drodze · Na miejscu · Odwiedzone · Pominięte), planned times,
  category and the way there, and **one primary action**: *Prowadź do miejsca* while on the way (or *Jestem na
  miejscu* without a route link), *Oznacz jako odwiedzone* once there. Secondary: I am here, photo, +15 min, break,
  skip, add a place (the phase 3 sheet, from the current stop).
- **Replanning**: 15 min or more behind shows *Zaproponuj zmiany* (skip places from the end of the day, never the
  current one or a booked one, lower priority first) and, when available, *Przelicz z AI*. Both are proposals that
  change nothing until **Zastosuj zmiany**.
- **Contextual navigation** Plan · Mapa · Transport · Asystent (assistant only when available). On phones and
  tablets it replaces the app's bottom menu while the view is open; on desktop it sits at the bottom of the card.
- Planning-only elements (progress line, unassigned places, "add to the trip", own place) are hidden in this mode.

## Zapytaj o cokolwiek (Ask anything)

A chat with Pod.AI about one trip. It opens from the round *Zapytaj* button on every tab of the trip (above *Planuj* in
Plan dni) and from the same button on Moje podróże, where the traveller first picks one of their upcoming trips. `POST /api/ai/ask` (`src/city-ask.js`) gets the question, the city, the days with what is planned and
the trip's flights, stays and cities; questions that have nothing to do with the trip are declined.

Nothing is added without consent. When the answer recommends a place it ends with a question, and the place is added by its
button or by typing "tak" / "yes" (`PVX.askReply`): the app does it, the model only suggests. With several places the
traveller picks with the buttons. In a trip through several cities the chat is about the city chosen at its top.

The question field stays at the bottom of the window, above the keyboard; only the conversation scrolls. *Szukaj według
zainteresowań* opens a second window; the phone's Back button, the arrow or Escape returns from it to the chat, × closes both.

### The same button outside a trip

`assets/app.ask.js` (`PVA`, look only) and `renderPageAsk` in `assets/app.js` show it on the main pages, `POST /api/ai/page-ask`
(`src/page-ask.js`) answers. The page decides the subject and the data:

| Page | Subject | Data | Buttons on the cards |
| --- | --- | --- | --- |
| Planuj | faster, cheaper, easier | stored fares, driving time, trains and coaches (Transitous) | Do planera, Ustaw alert |
| Kierunki | where to go now | stored fares with the forecast | Do planera, Ustaw alert |
| Podróże | one trip | the trip's own chat (above) | add a place to the plan |
| Alerty | how prices move, when to book | the traveller's alerts, `dbo.FlightPriceHistory` by days before departure | Ustaw alert, Do planera |
| Komunikacja | which line, where to get on and off | Transitous | Pokaż na mapie, add to a trip in that city and days, Zaplanuj podróż |

The model is asked twice: to read places and dates from the question, then to answer from what the app found. It points at
options by id; the cards show the app's own numbers. A start address from the planner is only looked up, not sent to the model.

The painted icons are `assets/onward/icons/pod-ai-*.webp`, drawn in the `.svg` next to them. The app uses the raster files
because SVG filters painted black on some Android phones.

## Więcej

Groups: Narzędzia podróży (map, local transport, budget, about the place, packing), Wspomnienia (photos, visited
places, photo book), Ustawienia (participants and sharing, price alert, edit in the planner) and Ustawienia podróży
(name, stage, delete). "Usuń podróż" lives only there and still asks for confirmation.

The photo book opens the trip photos and says printing is coming; photos keep their trip and place links.

## Readiness investigation: "transfer planned" but "ride to the stay missing"

These were two separate journey segments, and readiness only counted one of them:

1. the airport transfer saved in the planner (`T.xfer`, e.g. the Atlas bus from DBV to Dubrovnik Pile), and
2. the leg from where that transfer ends to the stay (`PVD.stayLeg`), needed when the stay is more than ~800 m away
   and the transfer is not a taxi or pickup (e.g. Pile → Srebreno, 9 km).

`PVT.readiness` marked "Transfer z lotniska" as planned from (1), while "Co dalej?" asked to plan (2). Now both come
from the same fact (`tripStayMissing(T)`): the readiness item becomes "Dojazd do noclegu · Wymaga uzupełnienia ·
brakuje odcinka do noclegu" and opens the missing leg, on the dashboard and on the My trips cards alike.

## Validation (phase 5)

- No sideways scrolling on any tab at 320, 360, 390, 430, 768, 1024 and 1440 px, and in sightseeing mode at 320/768.
- Light, dark (also from the system setting - the workspace dark rules now follow `prefers-color-scheme` like
  `app.css`), PL and EN.
- Incomplete trip (no stay, no transfer, no return, no costs): readiness, tasks and tools show what is missing.
- The Zwiedzanie tab opens on *Plan dni* when days are already planned, also when the plan loads after the first paint.

## Known limitations

- The country under the title comes from Polish Wikipedia facts, so in English it can stay in Polish ("Chorwacja").
- Status chips in sightseeing mode keep their light colours in dark mode (they sit on the white/dark card and stay
  readable).
- The photobook action opens the trip photos; printing is not available yet.
- "W pobliżu" in the add-place sheet starts the existing nearby search; opening hours are shown only when known.


`test/trip-workspace.test.js` covers the readiness merge, statuses, dates, header, tabs, primary action per stage,
readiness/tasks/flights/sightseeing/tools/More builders, the timeline, and the app wiring (tab memory, sightseeing as
a tab, confirmed delete, no demo data in the module). `test/trip-plan-steps.test.js` covers the phase 3 progress
line, day summary, add-place sheet and place details.

## Phone layout (below 600 px)

The first screen shows the plan. The phone markup (`.is-phone`) is built only when `twPhone()` is true; wider screens keep
their markup and styles. Styles are at the end of `assets/app.ref.css`.

- **Header:** no picture. Back, the name on one line and ⋮; below, short dates, nights, people, countdown and weather.
  The full name is at the top of the ⋮ menu.
- **Sticky area (up to 150 px):** four equal tabs, and while collecting places a second row with *Wróć do planu* and the map button. When the
  tabs reach the top, a navy bar with the name and dates appears above them. The app bar scrolls away with the page (only
  a navy strip stays behind the status bar), so the tabs never slide over it.
- **Memories** are a window opened from ⋮, also during and after the trip, because a fifth tab does not fit at 360 px. On a computer
  they are a window before the trip and a tab from the departure day.
- **Tab in the address, on every screen size:** `#plan`, `#places`, `#budget`, `#documents`, `#memories`; no hash is Przegląd.
  Back returns to the previous tab.
- **Days fold.** Open by default: today during the trip, otherwise the first. The choice is kept per trip on the device
  (`podavo.trip.days`).
- **No "Zmień…" buttons in rows.** Tapping the row opens the same window; "Zmień lot" is in the flight window.
- **"Rozpocznij zwiedzanie"** as the main action in Przegląd shows only on today's day, during the trip, after arrival (`PVW.canStartDay`).
- **Bottom bar:** "Alerty" instead of "Ulubione"; the Podróże badge counts trips leaving within 30 days that are not ready.
- **PL/EN and Moje zdjęcia** are at the top of the account page; the top bar has the logo, bell and account.

## Windows of the ⋮ menu

Every option opens its own window: Edytuj podróż (`edit`: flight, stay, rides, and the planner for route and dates), Zmień nazwę
(`rename`), Etap podróży (`stage`), Zdjęcia i wspomnienia (`memories`) are trip sheets (`TP_SHEETS`); sharing, the people map, the price
alert, saving and deleting have their own. `PVD.stageHtml` says where the current stage comes from, what each stage means and changes,
and its dates. A stage set by hand lasts until the dates move the trip to the next one. A trip finished by hand keeps the stage option,
so it can be undone.

## Frozen prices, own prices and other costs in Budżet

`trip.bud` holds what the traveller fixed: `fix` (per cost group: amount, `frz` frozen or `man` typed in, and the choice it was for)
and `extra` (other costs: name, amount, currency with the NBP rate of that moment, per person or for everyone). `PVW.budgetApply`
puts them into the trip's costs. A fixed amount belongs to one choice (flights with day and time, hotel with dates, number of
people); after a change it stops counting and Budżet only reminds of it.

Prices that are not fixed: flights of saved trips are checked every 8 hours by the server (`src/trip-prices.js`), or as often as
the traveller's own price alert for that flight says. The trip page reads the stored price when it opens (`tripPriceRefresh`), asks
the airline itself when that price is too old, and saves it in the trip. A Booking.com stay is read again when the page opens
and its price is over 8 hours old (production API key only). Fuel, parking and the agent's ride prices are estimates without a live
source, so they change only when the traveller recalculates them.

**Dojazd na lotnisko** is edited item by item ("Edytuj koszty"): fuel or tickets, and parking for a trip by car. An empty field keeps
the calculated amount. Fuel can be worked out again from the driving route and today's Pb95 price; parking can be estimated by AI
(`POST /api/ai/parking`). The amounts are in `trip.bud.acc` (`PVW.withAccess`) and count for the same airport, dates, people and way of getting there.

## Ride costs in Budżet

`PVW.rideRows` adds two groups to the saved costs of a trip with a flight: **Transfer z lotniska** and **Komunikacja na
miejscu**. A fare known from the planner always wins. Missing prices show "-" until the traveller taps "Zapytaj agenta
Podavo o ceny" (`POST /api/ai/ride-costs`, `src/ride-costs-ai.js`, the Zapytaj AI route). The agent returns unit prices in
the local currency, the server converts them at NBP rates, and the app multiplies them by people, days and directions.
The answer is kept in the trip (`trip.rides`) and never changes by itself. A transfer estimate stops counting when the
airport, the ride or the stay changes.

## Sharing a trip

The "Uczestnicy podróży" window searches while typing (`GET /api/trip-invites/people?q=`): people from shared trips from the first letter, every other account from 3 letters of a name or e-mail, with the address masked. A registered person gets the usual invitation in the bell (FastAPI, `dbo.TripShare`) and an e-mail (`notifyShared` in `src/trip-invites.js`, at most one per hour for the same person and trip). Its link, `/invites`, signs the person in and opens the bell.

A whole address without an account offers "Zaproś" (`src/trip-invites.js`, `dbo.TripInvite`). The server e-mails the link when e-mail is configured (README: User sign-in); otherwise the organiser sends it with "Napisz e-mail", "Wyślij link" or "Kopiuj link". The link, `/invite/<token>`, works once and for 30 days. The trip appears in "Moje podróże" after signing in with the invited address, or after "Dodaj do moich podróży" on the link's page with any account.

There is one "Udostępnij" button. Each person then has their own "Widzi moją lokalizację" switch, which can change at any time. For people who have not answered or signed in yet it is a choice for later (`PUT /api/trip-invites/{token}` for e-mail invitations, the usual member call with `quiet:true` for accounts) and starts working when they accept.

The table comes from `database/schema.sql`: run Actions → Database migration (voyage) after the merge. Until then search works and inviting says that the migration is missing.

## Where the participants are

"Gdzie są uczestnicy" (`assets/app.where.js`) opens from the card on Przegląd, the ⋮ menu and the participants window: a full-screen map, a list of people, and for each person the address, distance left, accuracy and earlier places.

- **Now**: a device sends its position about once a minute, and only while the trip is under way and at least one person may see it. FastAPI keeps only the last position.
- **Earlier** (`src/trip-trail.js`, `dbo.TripLocationPoint`): Node adds a place at most every 15 minutes, and only 300 m or more from the last one (more when the reading is less accurate). Saving needs the traveller's own "Zapisuj historię moich miejsc" choice. A viewer sees places only from the time they were given access.
- **Deleting**: places go when the traveller stops sharing with everyone, switches history off, leaves the trip or deletes the account, and on the day after the trip.
- **App closed**: only the Android app can send then (see [MOBILE.md](./MOBILE.md)). A browser sends only while Voyage is open.
