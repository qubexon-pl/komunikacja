# Plan podróży w dwóch krokach

The city's sightseeing plan is two steps instead of four tabs.

## 1. Miejsca do zwiedzania

Sub-tabs **Odkrywaj · Zapytaj Podavo AI · Moje miejsca**.

* **Odkrywaj**: Wikipedia attractions, nearby places and the whole country, as before. Each row has **Wybierz**
  (chosen rows show **Wybrane**). **Wybierz wszystkie (n)** saves every place on the list as it is shown
  (kind filter, "Pokaż więcej") to Moje miejsca, up to 120 places a plan.
* **Zapytaj Podavo AI**: the city Q&A. A suggested place is saved to Moje miejsca, without a day.
* **Moje miejsca**: one list of the chosen places, with filters, selection to remove, and the ⋯ menu (visit time,
  details, map, remove). A place already in a day plan says which day. No day groups, no "Rozplanuj na dni",
  no "Zaplanuj dni z AI" and no day actions here. **Coś spoza listy?** adds an own place (name, address or map
  link, saved without a day) or a **day trip to another city** (its own plan, as before). **Dalej: Plan dni**.

## 2. Plan dni

Day chips as before; a day marked ready gets a tick. Each day is a journey:

* Day head: date, hours, visit and travel time, free time, conflicts, the settings gear (start, end, pace, walking
  or car), and the day's three actions: **Rozpocznij zwiedzanie**, **Komunikacja lokalna** (Transport i okolica)
  and **Wygeneruj plan z AI**.
* **Skąd** (an empty day): the start, the stay by default; "Zmień" opens the day settings.
* **Dokąd / Dokąd dalej?**: the places from Moje miejsca that are not planned on any day, nearest first, each with
  an estimated walking (or driving) time and distance from the last point. Picking one adds it to the day; the
  timeline then shows the legs with times (route along streets when available, otherwise "≈ szacunek").
  A place planned on one day is never offered for another day.
* **Zmień kolejność lub usuń** opens the existing day editor (reorder, shortest order, take off the day).
* **Dzień N gotowy - dalej: Dzień N+1** marks the day ready (`plan.days[day].ready`) and opens the next day;
  on the last day it finishes the plan.

## AI for one day

"Wygeneruj plan z AI" opens the AI agent (`docs/AI_PLAN_AGENT.md`) with only that day ticked. Places planned on
other days are not sent to the agent (neither as the traveller's places nor as attractions), and when the
proposal is applied a place that is on another day stays there. Without the agent configured, the button uses
the AI day planner (`/api/ai/day-plan`, scope `day`: this day's places plus the unplanned ones).
The "Wygeneruj cały plan z AI" banner above the tabs is gone.

## "Planuj dni": numbered steps

On the plan page (`docs/TRIP_WORKSPACE.md`) section **2. Planuj dni** shows how many days are planned and how many places
have no day. **Rozpocznij zwiedzanie** at the top of section 3 opens today or the first day not marked as done (`PVW.exploreDay`): today it starts the
sightseeing mode, before the trip it only opens that day's plan. It is off until a day has a place.

**Planuj dni** (`PVP.dayPickHtml`) is the same three steps for every day:

1. **Ustawienia dnia**: hours, walking or driving, start, pace; a tap opens the settings.
2. **Wybierz miejsca**: **Ułóż dzień z Pod.AI** (the form starts from the settings of step 1, its proposal shows in this
   step) or choose places by hand; places of other days are folded.
3. **Plan dnia**: places with times. **Zmień kolejność** shows arrows; **Kolejność z Pod.AI** asks `/api/ai/day-plan`
   with `scope: "order"`. The server returns a full permutation whatever the model says (`sanitizeOrder`: bookings follow
   their times, visited places stay first). The new order is shown with what moved, and changes nothing before **Zastosuj
   kolejność**; "Cofnij" restores the day. When AI does not answer, the shortest route is proposed and labelled so.
   Without AI the button is **Najkrótsza trasa**.

Every place has an ⓘ (`openPlaceAbout`): category, visit time, description and picture from the attractions list, or
the Wikipedia article of that name near the place (`/api/places/about?exact=1`, which also tries the name in the other
language: "Natural History Museum" → "Muzeum Historii Naturalnej w Londynie"). Without an article a signed-in traveller
gets a short description from AI (`POST /api/ai/place-about`, `src/place-about-ai.js`), labelled as such. It is saved in
`dbo.DataSnapshot` (`aboutai:`) for a year and shared by everybody; only the place's name, city and coordinates are sent.

**Back and ×.** Every window opened from a place window (O miejscu, visit time, another day, the full day plan, the
order) has an arrow back to the place; Escape and the phone's Back do the same. × closes everything.

**Start and end of the day.** Step 1 shows *Skąd zaczynasz* and *Dokąd po zwiedzaniu*, step 3 has both as its first and
last row (with the way back). Each opens a window (`PVP.endPickHtml`, `data-dp-end`): the stay (default), the trip's
airport, the centre, another place, and for the end also *W ostatnim miejscu* (no way back, stored as before in
`returnHome: false`). Saved in the day's settings: `startFrom`/`startLat…` and `endAt`/`endLat…`. `xpEnds(f, c, day)`
gives both points; on the day the hotel changes the start is last night's hotel and the end is the new one. They are
used in the timeline, the route with the way back (`legs[items.length]`), Google Maps, the shortest order, the day's
fit and the Pod.AI requests (`to` for the order, `ends` for the plan agent). Tests: `test/day-ends.test.js`.
