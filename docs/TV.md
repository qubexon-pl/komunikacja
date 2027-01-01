# podavo.voyage on a TV

One page for every TV, `https://voyage.podavo.pl/tv` (`assets/app.tv.html`, `app.tv.js`, `app.tv.css`), and a small app per
kind of TV that only opens it. A change to the page reaches every TV with the normal deploy; the apps do not change.

## The page

- **Screens:** Start (a carousel of trips that changes every 7 seconds, then rows: trips by year of departure, latest photos,
  countries), Search (letters on the screen, or a real keyboard), Map, one trip (its photos in the carousel, then rows: photos,
  places, sights, itinerary), one sight, one photo or a slideshow. Arrows, OK and Back work everywhere, and so does a pointer
  (LG's Magic Remote, the Samsung browser) and a finger.
- **Moving around:** every row of buttons has `data-row`. Left and right stay in it, up and down go to the next one and back to the
  button it was left on (`data-grid`: the one straight above or below). `data-zone` splits a screen side by side.
- **Data:** `GET /api/tv/trips` (`src/tv.js`). The server works everything out, because older TVs cannot run the app's own
  scripts. Countries come from `app.worldmap.js` and the budget from `app.tripdash.js`. The few budget functions that live in
  `assets/app.js` (`tripCostsWithHotel`, `groundCosts`, `retCostOf`) are repeated in `src/tv.js`; `test/tv.test.js` runs both on the
  same trips and fails when they differ.
- **Look:** the website's. Signing in and messages follow the welcome page (light panel, Archivo, `welcome-journey`), the rest the
  app's blue bar, white cards and painted banners. A trip's picture comes from `app.cityart.js`, or a painted scene from
  `app.dashboard.js` when the city has none, drawn on the server and sent as `art`. `welcome-journey.webp` is `welcome-journey.svg` drawn
  once at 1920x960, because its paint filter is slow on a TV: when the SVG changes, export it again. An upright screen (a phone)
  gets one column.
- **Not on the TV:** trips other people share with you, and photos that are only on the phone (no cloud copy). An iPhone's HEIC
  photo shows its small preview, because TVs cannot open that format.
- **TVs:** the script and styles avoid what Chromium 63 lacks. That is Samsung from 2019 and LG from 2020
  ([Samsung](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html),
  [LG](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine)).

## Signing in

The TV asks `POST /api/auth/tv/start` for a code of 8 letters, shown with a QR code, and keeps a secret of its own. A phone that is
signed in opens `/tv/link?code=…` and confirms (`POST /api/auth/tv/approve`). The TV, asking `POST /api/auth/tv/claim` every 4 seconds, then
gets a normal 30-day session. The code lives 10 minutes, works once, and is useless without the TV's secret. It is a hashed row in
`mdm.OAuthState`, so there is no migration. "Wyloguj telewizor" on the TV ends the session.

## The apps

| TV | Files | Getting it onto a TV |
|---|---|---|
| Android TV, Google TV | `TvActivity.java` in the same APK as the phone app | Install `https://voyage.podavo.pl/download/voyage.apk` on the TV (for example with the Downloader app), or Google Play once the app is published there |
| LG | `tv/lg` | `npx -p @webos-tools/cli ares-package tv/lg` makes the `.ipk`. On your own TV: LG's Developer Mode app, then `ares-install`. For everyone: LG Seller Lounge |
| Samsung | `tv/samsung` | Package with the Samsung TV SDK (Tizen Studio) and your own Samsung certificate, TV in developer mode |
| Any, without an app | - | Open `voyage.podavo.pl/tv` in the TV's browser |

Limits set by the makers:

- **LG** removes apps installed through Developer Mode when its session runs out, unless it is extended
  ([LG](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app)).
- **Samsung** does not accept apps that only open a website into its store
  ([Samsung](https://developer.samsung.com/smarttv/develop/faq/hosted-applications.html)), and outside the U.S. only a Partner Seller can publish
  ([Samsung](https://developer.samsung.com/tv-seller-office/guides/membership/becoming-partner.html)). For the store, the page's files would have to be packed into the
  app, and the app would need its own way to call the server.
