# Podavo.voyage: desktop UX and UI modernization

Working notes for the brief "Podavo.voyage - Desktop UX and UI Modernization". The audit and the plan are kept as a shared document in the project; this file is the copy that travels with the code. It follows [PODAVO_REFACTOR.md](./PODAVO_REFACTOR.md), whose shell, sheets and stepper this work builds on.

## Principles

- Plain JavaScript, Bootstrap, Leaflet and Capacitor stay; no new frontend dependencies.
- Every API, data model and render function is reused. Desktop layouts are added at 1024 px and wider with media queries, and where columns need different markup, with a wrapper rendered only on desktop around the same render functions. The phone layout keeps its own code path.
- Nothing fabricated: prices, weather, opening hours and history appear only from stored or fetched data.
- One PR per phase, each with screenshots at 1366, 1440, 1920 and 2560 px and at 390 px for the phone.

## Phases

| Phase | Scope |
| --- | --- |
| 1 | Tokens, layout modes, shell sizes, workspace grid and context panel, status label, empty state, weather chip |
| 2 | Planuj homepage sections, compact search summary and transport comparison, Kierunki map workspace |
| 3 | Moje podróże dashboard, Trip Control Center |
| 4 | Sightseeing workspace, journey timeline (statuses, safe dates) |
| 5 | Wspomnienia, photo book editor, Ulubione and price alerts |
| 6 | Admin workspace and operational monitoring |
| 7 | Responsive, accessibility, performance and regression pass |

## Phase 1: design system and desktop shell

**Palette.** Today's Podavo colours stay (navy #173B70, blue #2878D0, gold #F2B84B, background #F4F7FB, border #E2E9F2, success #199B70, error #DC5555); the brief's hex values were not adopted, by the owner's choice. Gold stays reserved for AI help, inspiration and travel highlights; state uses green, amber and red with an icon or words.

**Depth.** `--shadow-soft` and `--shadow-lift` now resolve to two lighter steps, `--pv-shadow-1` and `--pv-shadow-2`.

**Layout modes.**

| Mode | Width | Shell |
| --- | --- | --- |
| phone | below 768 | unchanged: top bar 56 px, bottom bar |
| tablet | 768–1023 | unchanged: page tabs in the top bar |
| compact | 1024–1439 | top bar 60 px, sidebar 232 px or 72 px collapsed, page padding 24 px, context panels open as drawers |
| standard | 1440–1919 | page padding 32 px, context panel (340 px) docked next to the page |
| expanded | 1920 and wider | content limit 1600 px (was 1360), context panel 360 px; the planner's search form keeps 1360 px |

**Workspace grid.** `<div class="pv-ws has-ctx"><div class="pv-ws-main">…</div><aside class="pv-ws-ctx" id="…" aria-label="…">…</aside></div>`. On phones and tablets the panel follows the page. On compact desktop it is hidden and a `.pv-ws-ctx-btn` with `data-pv-ctx="<aside id>"` opens it with `PVUI.context.open`, which moves the panel's own nodes into a drawer and back when it closes, so listeners, scroll position and filters are kept and nothing is fetched twice. From 1440 px it is docked on the right and sticky under the top bar. Pages adopt it from Phase 2.

**Drawers.** Desktop side sheets are `--pv-drawer-w`, between 380 and 480 px.

**Shared pieces** in `assets/app.ui.js`: `PVUI.status(kind, text)` (ok, warn, error, info, ai, muted: icon and words) and `PVUI.empty({img|icon, title, text, action})`.

**Weather.** On desktop the weather card left the sidebar. A compact chip in the top bar (icon, temperature, place) opens the same card under it; Escape or a click outside closes it. Phones keep the card in the header. It is the same `#wx` element, so `renderWeather()` and its controls are unchanged.

**Checks.** `scripts/check-layout.mjs` now also measures 1366, 1920 and 2560 px. `test/desktop-shell.test.js` covers the tokens, modes, sizes and shared pieces.

## Phase 2a: Planuj homepage sections

Under the journey search form, from 1024 px, `assets/app.home.js` (`PVH`) renders sections that appear only when they have data:

| Section | Source |
| --- | --- |
| Kontynuuj planowanie | the traveller's upcoming saved trips (Moje podróże and Ulubione), up to 4 |
| Ostatnie wyszukiwania | the last 6 planner searches, kept in this browser (`podavo.recentSearches`), with a Clear button |
| Gdzie jest teraz ciepło? | `/api/discover` destinations whose stored flight days have an Open-Meteo forecast with a maximum of 15 °C or more, warmest first |
| Okazje z Twojej okolicy | the cheapest stored fares from airports within 300 km of home (the same answer, places already shown as warm left out) |
| Weekend w Europie | `/api/discover` with return flights out on the coming Friday or Saturday for 2 nights, European countries only |
| Odkrywaj Polskę | stored domestic flights from the same answer |

Each price card says one way or return and per person, and each row of cards says where prices come from and when the newest was collected. Choosing a card fills the search form (as Kierunki does); a recent search fills the form and asks for a new date when the old one has passed. Two `/api/discover` calls are made once per home location and day, on desktop only. When a search shows results the sections give way to them; with sections on screen the empty planner's picture is hidden.

## Phase 2b: search results

- **Compact search summary** (from 1024 px). After a search, the planner folds into one line: route, date, one way or return, people, transport modes, and **Zmień wyszukiwanie**, which opens the full form again. A new search folds it again. `renderPlanSum()` runs from `updateBanner()`, so the summary follows the "Wyniki wyszukiwania" header and clears with Resetuj. Multi-stop trips and phones keep the full form.
- **Transport comparison** (from 768 px). `compareModes(P,R)` adds one card per mode that has results: walk, bus, train, plane and car. Each card shows the time and cost already computed: train ticket estimate, flight price including the airport transfer, and car fuel. A missing figure shows "-". "Najszybciej" compares door-to-door times only, so flight time alone never wins it. Clicking a card scrolls to that mode's results. The row hides when only one mode has results, and at flight steps 2 and later.
- The flight cost panel ("Lotniska", "Koszt lotów") already sat to the right of the flight list, so the flight step kept it.

## Phase 2c: Kierunki map workspace

The workspace was already in place: the toolbar (search, airlines, departure airports), the list on the left, the map, and the destination card. Selecting on the map or in the list already marked both. This phase adds:

- **Price limit** ("Cena do": any, 100, 200, 300, 500 or 800 zł) in the list header. It filters the list and the map markers and is remembered between visits. A destination with no stored fare never passes a limit, so nothing is shown at a price we don't have.
- **List and map in sync, both ways:** a destination picked on the map scrolls the list (only the list) to its row, and pointing at a row, or focusing it with the keyboard, highlights its marker.
- **Fits the screen** (from 992 px): the list and the map share one height, `clamp(460px, 100vh − 380px, 860px)`, so the workspace and the map controls are visible without scrolling the page.
- **Destination card:** while it is open, the map style switch and the hint step aside. On a long card, "Zaplanuj podróż" stays in view at the bottom.

Not done here: filters for temperature and trip length. The map's route data has no weather or stay length; the "Lista z cenami" view already filters by stay length. Airport alias normalisation is a server change and gets its own PR.

## Phase 3a: Moje podróże

- From 1024 px, **01 Moje podróże** comes first and **02 Moje zdjęcia** (the photo tile and storage) follows it. The order is set with CSS `order`, and the desktop numbers come from `data-num-desktop`. Phones keep today's order and numbering. The photo tile moves into Wspomnienia in Phase 5.
- **Groups:** W ciągu 30 dni (the trip under way first, then those starting within 30 days), then Pozostałe (later or without a date). Zakończone and Archiwum are folded below. Inside these three, trips are grouped by year of departure (`PVT.byYear`), trips without a date last. `PVT.group` returns them as `soon`, `later`, `completed` and `archived`; what is missing shows as a chip on each card. `#archive` opens both folded groups.
- **Nowa podróż** sits beside the Karty / Lista / Kalendarz tabs and opens the planner (from 768 px; on phones the tabs need the row, and Planuj is in the bottom bar).
- The cards were already in place: picture, name, dates, nights, people (when more than one), countdown, readiness chip and the next action.

## Phase 3b: trip control centre

The trip overview already had most of what the brief asks for: the illustrated header, which folds into a sticky bar with the title, dates and status; tabs; readiness with its missing items; tasks; journey stages; sightseeing; and tools. This phase adds **W skrócie** (`PVW.contextHtml`), a card beside the tasks from 1024 px. Each row appears only when there is data:
- **Participants:** the number of people, plus who the trip is shared with or the owner's name. It opens sharing.
- **Budget:** the trip's cost total. Shown only when the trip has costs. It opens the cost sheet.
- **Price alert:** on or off, with the last price checked. It opens the alert.
- **Weather at the destination:** today during the trip, otherwise the departure day. Within the forecast horizon `wxChip` shows the forecast; further out it says when the forecast becomes available, and with no data the row hides.

## Phase 4a: journey timeline

- **Invalid Date fix.** The "leave home" time is stored in seconds, but the Podróż timeline sliced its digits as if they were a date, which showed "Invalid Date". It now reads both seconds and "YYYY-MM-DDTHH:MM". `fmtTs` (journey stages) handles both forms as well. `validDay` accepts only real calendar days, so 30 February is rejected. `longDay` and `PVW.dateRange` show **Termin do ustalenia** / "Date to be set" for a missing or broken date. A broken return date is dropped, leaving the departure day alone.
- **Days fold.** Each day is a `<details>` showing its number of items and how many need filling in. A folded day stays folded while the page is open.
- **Statuses.** Items from past days are marked **Zakończone** during and after the trip (unless something is still missing). The other statuses stay: Szacunek, Według rozkładu, Zaplanowane, Wymaga uzupełnienia and Opcjonalne.
- **Split view** (from 1200 px). A sticky column beside the timeline (`PVW.journeyAsideHtml`) shows the count of each status in words, a list of items to fill in (same actions as the timeline) and Mapa podróży. Event details already open in the right-hand drawer.

## Phase 4b: sightseeing workspace

From 1360 px, the **Plan dni** tab of a city shows three columns instead of the two-step flow (choose places, then plan the days). Phones, tablets and laptops narrower than 1360 px keep the two steps.
- **Left: places** (`PVP.wsSideHtml`). The left column has two parts:
  - **Wybrane bez dnia** lists the chosen places that have no day yet, each with its visit time. Pressing + adds a place to the open day. This is the same save as "Dodaj miejsce" (`PVP.assignMany`).
  - **Okolica** is today's attraction list (`PVX.attrListHtml`) in a compact form. It keeps its category chips, its Obowiązkowe/Polecane badges, the Wikipedia/Wikidata attribution and "Wybierz wszystkie". Choosing a place saves it to My places, as in step 1.
  - The column stays in view while you scroll.
- **Centre and right:** the day selector, the day summary and the timeline, with the map beside them. These are unchanged.
- From 1680 px the page widens to 1480 px so that all three columns have room.
- "Wróć do szukania miejsc" is hidden because the list is already on screen. The Okolica tab still opens the full list.

Not done here:
- **Drag and drop between the columns.** Editing the day already reorders places by dragging, and the keyboard alternative is "Edytuj plan".
- **An attraction drawer.** Attraction details still open in today's dialog.
- **AI plans as proposals.** "Planuj z AI" already shows a proposal that changes nothing until it is applied.

## Phase 5a: Wspomnienia (photos)

From 1024 px, the gallery (Moje zdjęcia, `/my-trips#photos`) gets a column beside the photos:
- **Wszystkie zdjęcia** shows every photo, grouped by trip and then by day, as before.
- **Miejsca na zdjęciach** groups photos by the place name saved with each one. Places with the most photos come first, and photos without a place name come last. It appears only when at least one photo has a place name.
- **Albumy podróży** has one entry per trip, with its dates and photo count. An entry shows only that trip's photos.
- **Miejsce w chmurze** shows the free cloud space (the same calculation as the tile on Moje podróże).

Selecting, saving, deleting and the full-screen viewer work as before. "Zaznacz wszystkie" and the viewer follow the view that is open. Phones and tablets keep the single list.

Not done here:
- **Photo map.** Photos have no saved coordinates, only a place name, so a map would have to guess positions.
- **Visited places.** These stay in the trip's sightseeing plan.
- **The photo book editor.** It needs a decision about printing and gets its own PR.
## Phase 5b: Ulubione price alerts

Each price alert card now shows the following. The numbers come from `PVT.alertFacts`, using only what the server sent with the alert.
- **Header:** the trip name, the route, the dates, one way or return, and the airline.
- **Status chip:** Cena osiągnięta, Obserwujemy, Brak ceny or Termin minął. Each has an icon as well as a colour.
- **Teraz:** today's cheapest price.
- **Poprzednio:** the price before the last change, taken from the alert's price history.
- **Twój limit:** the limit you set.
- **Do limitu:** how far the price is above or below the limit.
- **Chart:** only when the price has changed at least once. No price points are invented.
- **When it was checked and the next check:** the next check is the last check plus how often the alert runs. It is not shown after the travel day, because the server stops checking then.
- **Change since the alert was set**, and whether a notification was sent.
- **Kup bilet:** the carrier's booking link, as before.

The pencil still opens the alert window for editing. From 1024 px the cards sit in an even grid with at least 400 px per card. On phones the four numbers wrap 2×2.
## Phase 5c: Fotoksiążka (photo book editor)

On a computer (from 1024 px), "Fotoksiążka" on a trip opens the editor (`assets/app.photobook.js`, `PVBook`). On phones the button still opens the trip's photos, as before.
- **Left:** page thumbnails. You can add a page, move it up or down, or delete it. Buttons do the moving, so no drag and drop is needed there.
- **Centre:** a two-page spread, with the cover shown on its own. The dashed line is the safe margin. The trip's photos sit in a strip below.
  - To place a photo, drag it into a frame.
  - With the keyboard, choose a frame and then press a photo.
  - Pressing a photo with no frame chosen fills the next empty frame.
- **Right:** settings for the page and for printing.
  - Page kind: photos, destination illustration, visited places or journey map.
  - Layout: 1, 2, 3 or 4 photos, or a photo with text.
  - Caption or title.
  - Format: A4 landscape, A4 portrait, 21 × 21 cm, 30 × 30 cm, or a custom size taken from the printer's requirements.
  - Bleed, safe margin, export resolution (150, 200 or 300 dpi) and a minimum resolution for warnings.
- **New book:** the cover (title and first photo), the illustration (when the city has one), then the photos four to a page in the order they were taken. Next come the visited places, which are the places in the sightseeing plan that were visited or planned for a day, with their Wikipedia descriptions. Last is the journey map.
- **Journey map:** schematic. It shows home, the destination and the sightseeing places with their positions on a plain background. No map tiles are printed.
- **PDF export:** every page is drawn at the chosen resolution, with the bleed around it. The PDF sets MediaBox = BleedBox (trim plus bleed) and TrimBox (the trim). Photos are cropped to fill their frames. Whole photos come from this device or the cloud. After the export, the panel lists every frame below the minimum resolution. If only a preview of a photo is available, the list says so. No new dependencies: the PDF is written in `pdfParts`.
- **Saving:** the book is kept on this device, one per trip, in `podavo.book.<trip id>`. No server change.
