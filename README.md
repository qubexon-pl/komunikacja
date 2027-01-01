# Komunikacja - Rzeszów

Three-tier web application for Rzeszów public transport:

1. **Frontend** - `index.html` and `assets/` provide the map, timetable search, vehicle status, train board, and settings.
2. **Backend** - `src/server.js` serves the UI and transit data to everyone, keeps favourites on accounts, and exposes authentication, health, and GTFS APIs. Public endpoints that call outside services are rate limited per visitor.
3. **Database** - Azure SQL stores user accounts, provider identities, hashed sessions, and the static GTFS timetable in normalized relational tables. Live vehicle positions remain transient and are refreshed from the public GTFS-Realtime feeds.

## Pages

The app has one page per transport category: `/autobusy` (ZTM, also served at `/`), `/pks`, and `/pociagi`. Each has its own map, statistics, late list, search, and journey planner. `/koncowe` shows the terminal stops of all three categories on one map; a stop counts when at least 15% of a line direction's trips over the next seven days end there. Typing a destination there lists the termini of lines that pass near it, which is the direction to travel, and the nearest terminus. Bus and PKS planners use only that category's stops and lines; the train planner finds direct connections from the PKP PLK data. Tabs switch pages without reloading the timetable. Weather refreshes every 45 minutes.

## Other Polish cities

Every transport page names the selected city in its header. Until a city is chosen by hand, the app picks the city with city transport nearest the device (the location the weather widget uses). Each category has three tabs: "Szukaj połączenia", "Rozkład jazdy" and "Linie"; favourites have their own page. Trains show the stations of the selected city ("Wszystkie stacje: Warszawa", then each station) and, under "Linie", the destinations of today's trains from the city.

The city picker on the transport pages lists Rzeszów, which has the full pages above, and 48 other Polish cities with city transport (Warszawa, Kraków, Łódź, Wrocław, Poznań, Gdańsk, Gdynia, Szczecin, Bydgoszcz, Lublin, Białystok, Katowice and the GZM, Toruń, Kielce and more; the list is in [`assets/app.cities.js`](./assets/app.cities.js), read by both the browser and the server). For them "Komunikacja miejska" shows a journey planner with trams, buses and metro moving on the map, and "Rozkład jazdy" shows departures from a stop for any day and hour, filtered by line, with live delays where the operator publishes them, and "Linie" lists every line of the city, with the vehicles on their way in the next half hour. The map of the city page is hidden until "Pokaż mapę" is pressed. Trains work for every town with a station, as before.

These cities come from [Transitous](https://transitous.org), which already imports each operator's open GTFS feed and its GTFS-Realtime delays, so no feed download, database import or API key is needed. The server asks Transitous one request at a time and keeps answers (stop searches for an hour, departures for 30 seconds, journeys for 10 minutes, vehicles for a minute). Endpoints: `/api/transit/cities`, `/api/transit/stops?city=<id>&q=<text>`, `/api/transit/departures?stop=<id>&time=<local>`, `/api/transit/lines?city=<id>`, plus the existing `/api/transit/plan` and `/api/transit/vehicles`. Transitous has no list of routes, so lines are collected from the vehicles on their way: each city is asked in tiles (a single box over a big city such as Kraków is refused with HTTP 422, and such a box is asked again in quarters), and every line seen is stored in `dbo.DataSnapshot` (`city-lines:<city>`) with the day it was last seen. A sweep through every city runs a minute after start and every 6 hours; lines not seen for three weeks are dropped. To add a city, check that its operator is in Transitous' [`feeds/pl.json`](https://github.com/public-transport/transitous/blob/main/feeds/pl.json) and add a row to `assets/app.cities.js`.

## Timetables

The server downloads each timetable once a day into `.cache/timetables` (or `TIMETABLE_CACHE_DIR`). When the feed changes it is imported into Azure SQL in one transaction, so a failed import keeps the previous timetable. The app loads it from `/api/schedule/<agency>?format=2`, a brief compressed copy built from the database once per import (`compactSchedule` in `src/schedule.js`); `/api/schedule/<agency>` keeps the full copy for installed app versions that do not know the brief one. If the database has no copy, `/api/timetable/<agency>` serves the downloaded file instead. Custom timetable addresses from Ustawienia are fetched directly.

Bus and PKS pages list every departure from a stop for today or the next six days, 20 per page, and open on the page with the next departure. The train board lists today's trains, 15 per page. The journey planner has earlier and later buttons to move beyond its search window.

## Street search

"Jak dojechać" accepts a street, with or without a house number, as well as a stop or station name. The server checks the address with OpenStreetMap's public Nominatim service through `/api/geocode`, at most one request per second and with a 24-hour cache. Nominatim does not allow search-as-you-type, so live suggestions come from the Photon service through `/api/streets` and the chosen address is still checked with Nominatim when the form is submitted. The planner then compares several stops near each address and counts the estimated walk. On the trip planner page the "Skąd?" field takes only addresses (no stops or map places), and its location button fills in the street and house number where the person is, from Nominatim's reverse search through `/api/geocode/reverse?lat=&lon=`. Heavier traffic would need a self-hosted or paid geocoder.

## Flights and European cities

Trips by plane are planned between any two places: a Polish address, or a city anywhere in Europe (typed by name, such as "Zurych", "Lizbona" or "Ryga", or by airport code). The planner looks for flights from the airports nearest the start (within the chosen radius) to the airports within 200 km of the destination, and ranks them by the whole journey, including the trip to and from the airport. In a multi-stop trip each stage can start abroad, for example Barcelona to Rome.

Cities with several airports are listed in `src/airport-cities.js` (London: Heathrow, Gatwick, Stansted, Luton, City and Southend; Paris, Rome, Milan, Stockholm, Oslo, Brussels, Barcelona and others). A destination within 60 km of such a city's centre is searched at every one of its airports, and the planner suggests "Londyn – wszystkie lotniska". When none of the destination's airports has a direct flight from the airports within the radius, the planner offers the nearest airports that do, with their distance.

Airports come from the built-in list in `src/airports.js`, which covers the capitals and main holiday and business airports of Europe, and from the route lists of Ryanair and Wizz Air, refreshed weekly. Fares come from three sources:

1. **Ryanair** through its public fare finder and timetable (`src/ryanair-api.js`). No key is needed; `RYANAIR_API=off` turns it off.
2. **Wizz Air** through its timetable (`src/wizz-timetable.js`). No key is needed.
3. **Every other airline** (LOT, Lufthansa, Swiss, SAS, KLM, Air France, easyJet and others) through the [Duffel](https://duffel.com) flights API (`src/duffel-api.js`), including flights with one change. It needs `DUFFEL_ACCESS_TOKEN`; without it this source is off and only Ryanair and Wizz Air are searched. A `duffel_test_` token returns Duffel's sample airline only, so use a live token for real fares. Searches are free up to Duffel's search-to-booking ratio and billed per search beyond it, so each trip search asks about at most four routes, and the same route and day only once every three hours. Ryanair and Wizz Air offers from Duffel are ignored. These fares are kept in memory for six hours and open in Google Flights, which links to the airline's own booking.

## Accommodation

The planner's last step, before saving, has a Nocleg section for the destination; a trip in stages gets one for each city where the traveller spends a night. It offers three ways to add a stay, and the chosen one is saved with the trip and shown on the trip page, map and costs:

- **Search in the app** through LiteAPI (`src/liteapi.js`, `/api/hotels`) when `LITEAPI_KEY` is set: the 100 hotels nearest to the place are asked for prices and the 20 cheapest are listed. A sandbox key gives test data, marked as such in the app. With `LITEAPI_SITE` (the account's white-label booking site) hotel links open there with the dates filled in; every hotel also has a "Znajdź na Booking.com" link that searches Booking.com for that hotel by name, and the Booking.com search for the whole destination stays below the list.
- **Search in the app** without that key, through the Booking.com Demand API (`src/hotels.js`, `/api/hotels`). It needs `BOOKING_API_KEY` and `BOOKING_AFFILIATE_ID` from the Booking.com Affiliate Partner Centre, which Booking.com grants only to approved Managed Affiliate Partners. It uses the sandbox until `BOOKING_API_BASE` points to production.
- **Search on Booking.com** with the place, dates and number of people filled in. With `BOOKING_AFFILIATE_ID` set (even without an API key) these are affiliate deep links (`aid`, plus `label`, default `voyage-planner`), so bookings made from them are credited to the partner.
- **Add by hand**: name, address (placed on the map), price and booking link.

## Affiliate links (Travelpayouts Drive)

The server adds the Travelpayouts Drive code (`src/travelpayouts.js`, project 627364) to the app pages and `/welcome` on the public site, for visitors who are not signed in. Signed-in people get pages without it, because with offers on, Drive sends the HTML of the pages it sees to Travelpayouts, and theirs shows trips and bookings; `TRAVELPAYOUTS_DRIVE=all` adds it for them too. It is left out of `/login`, `/sso`, `/admin`, local development and the Android/iOS apps. Drive's features (link switching, offers, previews) are set in the Travelpayouts account. An administrator turns it on and off in `/admin` → Ustawienia → Linki partnerskie (shared setting `partner`); `TRAVELPAYOUTS_DRIVE=off` in the app settings removes the code whatever the switch says. Signed-out visitors to `/` are redirected to `podavo.pl`, so use `https://voyage.podavo.pl/plan` when Travelpayouts has to find the code.

The code waits as `text/plain` until the visitor agrees in the partner links question (`assets/app.consent.js`); a refusal is remembered for 6 months.

## Privacy and cookies

`/privacy` (`privacy.html`, `/privacy.html` in the apps) lists the data, recipients, retention and cookies in Polish and English, and changes the consents for partner links and for Google Maps. Google Maps (the embedded route map and the Google base map) loads only after the person agrees, as [Google's EEA terms](https://cloud.google.com/terms/maps-platform/eea) 3.2.2 and 4.1 ask. The fonts are served from `assets/fonts`, not from Google. Update both languages when the app starts storing or sending something new. Use `https://voyage.podavo.pl/privacy` as the privacy policy URL in Google Play and App Store Connect. Deleting an account also deletes the person's photo files.

## Welcome page and app tour

Visitors who are not signed in land on a welcome page (`welcome.html`, served at `/` for them and always at `/welcome`); signed-in users get the app at `/` as before, and `/plan` always opens the app. The guided tour (`assets/app.tour.js`, same walk-through as in Podavo Clean) is offered once per device on the first visit, and can be reopened from the `?` button in the top bar, from the Konto menu, or with `/plan?tour=1`. It opens the pages it talks about, and shows the plan on the person's own nearest trip when there is one. Change its steps and their English texts (`assets/i18n.js`) when a page it points at changes.

## Podavo group page and single sign-on

The Podavo group page is `podavo.pl`, served by the Podavo Clean app (`qubexon-pl/tidy`): one sign-in for every Podavo app (the shared `podavo-mdm` accounts) and a card per app. Set `PODAVO_GROUP_URL=https://podavo.pl` here to make it the start of podavo.voyage:

- Visitors who are not signed in are sent from `/` to the group page. `/welcome`, `/login` and `/plan` still open directly, and the Android/iOS apps are unchanged.
- The group page's podavo.voyage card opens `/sso#t=<ticket>&dalej=<path>`. The ticket is an `mdm.Session` row for app `voyage` that lives two minutes. `POST /api/auth/sso` takes it once (the row is deleted; a normal 30-day session token is refused) and starts a normal Voyage session.
- **One sign-in page:** `/login` sends the browser to the one Podavo sign-in page (`/zaloguj?aplikacja=voyage&dalej=<returnTo>`). After signing in there, or straight away when already signed in, it opens Voyage through `/sso`. Trip invitations (`/invite/<token>`, `/invites`) go the same way; podavo.pl lets invited people through also while podavo.voyage is closed there (`inviteApps` in its `/api/auth/config`). On the website Voyage shows no form of its own: when a ticket fails, its page has only the button to podavo.pl. The Android/iOS apps keep their built-in sign-in.
- **One sign-out:** "Wyloguj" (and the hour-without-activity sign-out on a computer) opens `/wyloguj`, which ends the Voyage session and goes on to `podavo.pl/wyloguj`, which signs out of Podavo Clean and shows the sign-in page `podavo.pl/zaloguj` (never the group page). Signing out on podavo.pl comes the other way, through `/wyloguj?z=clean`.
- The way back: "Aplikacje Podavo" in the account menu, and "Wszystkie aplikacje Podavo" on the login page, open `GET /api/auth/sso/clean`, which writes a ticket for app `clean` and opens `podavo.pl/sso#t=…`, so the person stays signed in.

On the Podavo Clean side set `TIDY_VOYAGE_URL` to this app's address (for example `https://voyage.podavo.pl`), which makes the voyage card live. Without `PODAVO_GROUP_URL` nothing changes: `/` shows the welcome page.

## Smart TV

`/tv` shows the trips on a TV, moved around with the remote: the map of all trips, each trip with its dates, people, budget and places, and its photos. Signing in is a QR code for the phone. Apps for Android TV, LG and Samsung open the same page; see [`docs/TV.md`](./docs/TV.md).

## Trip calendar and the shared Podavo calendar

"Moje podróże" has a Kalendarz tab (`/my-trips#calendar`): booked and shared trips, dated plans from the favourites, and days the traveller blocks as a day off or busy (`dbo.CalendarBlock`, `GET/PUT /api/calendar`).

The calendar is shared with Podavo Clean through `mdm.CalendarEvent` in podavo-mdm ([`database/mdm/CalendarEvent.sql`](./database/mdm/CalendarEvent.sql), applied in the podavo-mdm project). Each app replaces only its own rows and shows the other app's rows read-only. Voyage writes booked trips and blocked days whenever favourites or blocked days are saved, and when the calendar opens (`src/shared-calendar.js`); `GET /api/calendar` also returns Clean's agreed cleanings and private events as `shared`. Plans still in the favourites are not shared. Until the table exists nothing is written or read and the calendar works on its own.

## Admin page and shared settings

Administrators open `/admin`. As in Podavo Clean, an administrator who opens Voyage lands there, not on the traveller's pages; **Moje podróże** in the panel (`/admin/podroze`) opens their own trips until they go back to the panel or close the browser (cookie `voyage_traveller`). The Android/iOS apps carry their own pages, so this does not apply there. Everyone else is sent back to the app, and visitors who are not signed in to the login page. A person is an administrator when `dbo.AppUser.is_admin` is set or their e-mail is in `ADMIN_EMAILS`; the page lets an administrator grant or remove the first (not their own, and not for addresses in `ADMIN_EMAILS`).

Settings that used to live in each browser (data sources, map tiles, thresholds, trains, weather, demo mode) are now set once on the admin page and apply to every user, on the web and in the apps. The server keeps only the values that differ from the defaults in [`assets/app.defaults.js`](./assets/app.defaults.js), as one row of `dbo.AppSetting` (`app_settings`), served by `GET /api/settings` and changed by `PUT /api/settings` (administrators only). Open tabs pick up a change within five minutes or when they come back into view. The PKP PLK key is replaced on the same page.

On a computer (mouse or touchpad), the app and the admin page sign the user out after an hour without activity, with a warning two minutes before. Administrators can change the time or turn it off under Sesja. Phones and the Android/iOS apps stay signed in.

### User limit, paid plans, AI connection and infrastructure

These sections follow Podavo Clean (`tidy/react/server/userLimit.ts`, `pricing.ts`, `payu.ts`, `infra.ts`). Run `npm run db:migrate` first: it adds `dbo.UserPlan`, `dbo.TripEntitlement` and `dbo.Payment`.

- **Użytkownicy → Limit użytkowników** (`/api/admin/user-limit`, `dbo.AppSetting` `userLimit`): how many people may start using Voyage (no limit by default). At the limit, a person without a Voyage account cannot sign in; everyone who already has one signs in as usual. Admins are not counted and never stopped.
- **Plany i płatności** (`/api/admin/pricing`, public read at `/api/pricing`; [`src/plans.js`](./src/plans.js)): one choice between voluntary support and a subscription, never both. Support (`promoFree`, the default) keeps everything free and shows "Wesprzyj Voyage" in Konto and as a heart in the top bar ([`assets/app.support.js`](./assets/app.support.js)) with a PayPal.Me link and BLIK marked as coming soon; it is not shown in the iOS app. The subscription turns that button off and uses these prices: a monthly subscription (10 zł, 2 trips a month), one trip at a time (10 zł) and free trips to start with (1). Each new trip saved to an account takes one place in the plan, in this order: free, subscription month, paid single trips. Trips saved before payments were switched on, and trips saved during the promotion, stay free. Admins never pay. When nothing is left, `PUT /api/favorites` answers 402 and the app shows "Zapisz kolejną podróż" with both options ([`assets/app.plans.js`](./assets/app.plans.js)).
- **PayU** ([`src/payments.js`](./src/payments.js)): the four keys from the PayU panel (pos_id, client_id, client_secret, second key) and sandbox or production, set on the page (secrets are never sent back) or as `PAYU_POS_ID`, `PAYU_CLIENT_ID`, `PAYU_CLIENT_SECRET`, `PAYU_SECOND_KEY`, `PAYU_BASE_URL`. PayU calls `POST /api/payu/notify` (set `VOYAGE_APP_URL` or `APP_BASE_URL` to the public address); the person comes back to `/plan?platnosc=<id>`. The page lists every payment with totals. Automatic monthly renewal from a saved card (Clean's `PAYU_RECURRING`) is not ported yet: the subscription is paid again each month.
- **AI** (`/api/admin/llm`, [`src/llm-settings.js`](./src/llm-settings.js)): the model every AI feature uses (city "Zapytaj", the day planner, the sightseeing AI agent): Microsoft Foundry (Claude), Azure OpenAI, OpenAI API, Claude API, or off. "Automatycznie" keeps the `VOYAGE_*` / `TIDY_*` App Service settings described below. The key is stored, never shown; empty Foundry / Azure OpenAI keys mean the managed identity. "Sprawdź połączenie" asks the model a one-line question. New AI code gets the shared client as `llm` in `createServer` (`llm.askJson({ name, system, user, schema })`).
- **AI → Agenci AI** (`/api/admin/ai-agents`, [`src/ai-agents.js`](./src/ai-agents.js)): as in Clean, each AI feature (the sightseeing plan agent, "Zapytaj", the day planner) has a name travellers see, an on/off switch, a time limit and optional extra instructions added to its prompt (`dbo.AppSetting` `aiAgents`). The page shows each agent's calls, errors, average time and last error since the app started, and "Sprawdź agenta" runs the real feature once on a Kraków sample (the plan agent with its tools) and names the failing step.
- **Microsoft Foundry agents** ([`src/foundry-agent.js`](./src/foundry-agent.js)), as Clean calls `podavo-moderator` and `podavo-clean-estimator`: in Agenci AI set the Foundry project (`https://{resource}.services.ai.azure.com/api/projects/{project}`, or `FOUNDRY_PROJECT_ENDPOINT`) and, on an agent's card, the Foundry agent's name and optional version (e.g. `podavo-voyage-trip`, `1`). That feature then calls the agent through the Responses API (`{project}/agents/{name}/endpoint/protocols/openai/responses`, falling back to `{project}/openai/v1/responses` with `agent_reference` on 404) and sends the app's rules and JSON schema as a developer message, so the agent's own instructions in Foundry can stay short. Sign-in: `FOUNDRY_TENANT_ID` + `FOUNDRY_CLIENT_ID` + `FOUNDRY_CLIENT_SECRET` (the same service principal as Clean), else a key (`FOUNDRY_AGENT_API_KEY` or the panel), else the web app's managed identity with "Azure AI User" on the project. A Foundry prompt agent cannot call the app's tools mid-answer, so for the sightseeing plan the app runs `list_attractions`, `search_places` and `get_weather` first and sends the results as data; instead of the agent calling `check_day`, the server orders and times each day itself (as it already does for every plan).
- **Infrastruktura** (`/api/admin/infra`, [`src/infra.js`](./src/infra.js)): the App Service plan's CPU and memory, the app's requests, 5xx errors and response time, and the Azure SQL database over the last 24 hours, with plain advice on whether a bigger plan is worth it, plus visitors counted by the app. It reads Azure Monitor, which never wakes the database; give the web app's managed identity "Monitoring Reader" and "Reader" on `rg-komunikacja-plc` once:

  ```
  az role assignment create --assignee <principalId of podavo-voyage> --role "Monitoring Reader" --scope /subscriptions/<sub>/resourceGroups/rg-komunikacja-plc
  az role assignment create --assignee <principalId of podavo-voyage> --role "Reader" --scope /subscriptions/<sub>/resourceGroups/rg-komunikacja-plc
  ```

  On App Service the subscription, group and app name are read from the platform's own settings; elsewhere set `VOYAGE_AZURE_SUBSCRIPTION` (and `VOYAGE_SQL_RESOURCE_GROUP` if the database is in another group).

## Database design

The schema in [`database/schema.sql`](./database/schema.sql) separates agencies, routes, stops, services, service calendars, service exceptions, trips, stop times, shapes, shape points, and feed import metadata. Account data is separated into users, local credentials, external identities, sessions, and short-lived email challenges; pending registrations are stored separately and do not create an account before email verification. Composite primary and foreign keys keep IDs scoped to their agency and enforce the timetable relationships. The source URL is represented in storage only by a SHA-256 hash.

## Database migrations from GitHub

Schema changes are applied by GitHub Actions, so no computer with `az login` is needed:

- **Not automatic:** "Build and deploy" does not touch the databases. After a merge that changes `database/`, run the migration by hand (below, or `npm run db:migrate` on a computer with access).
- **By hand:** GitHub → Actions → "Database migration" → Run workflow, and pick `voyage` (`database/schema.sql`), `mdm` (`database/mdm/CalendarEvent.sql` in podavo-mdm) or `both`.

The workflow ([`db-migrate.yml`](./.github/workflows/db-migrate.yml)) signs in as the `github-tidy-deploy` app registration (OIDC, no stored secrets), reads the database addresses from the web app's settings, opens the SQL firewall for the runner's IP only and closes it again. One-time setup, done by an Entra admin of each SQL server (Azure portal → the database → Query editor):

```sql
-- Voyage database
CREATE USER [github-tidy-deploy] FROM EXTERNAL PROVIDER;
ALTER ROLE db_ddladmin ADD MEMBER [github-tidy-deploy];
ALTER ROLE db_datareader ADD MEMBER [github-tidy-deploy];
ALTER ROLE db_datawriter ADD MEMBER [github-tidy-deploy];

-- podavo-mdm (schema mdm only)
CREATE USER [github-tidy-deploy] FROM EXTERNAL PROVIDER;
GRANT CREATE TABLE TO [github-tidy-deploy];
GRANT ALTER, SELECT, INSERT, UPDATE, DELETE, REFERENCES ON SCHEMA::mdm TO [github-tidy-deploy];
```

The app also needs a role that may change the firewall (Contributor or SQL Server Contributor) on both SQL servers. Without it the run warns and still tries, which works only if the server already allows the runner.

## Azure SQL

The development database is `komunikacja` on `datateamserverdev.database.windows.net` in the `Data Team Subscription` (`rg_dataengineering_we_dev_001`, West Europe, Basic tier).

Authentication uses Microsoft Entra Default credentials: Azure CLI credentials for local development and managed identity when hosted in Azure. No SQL passwords are stored in the repository.

1. Install Node.js 20 or newer and run `npm install`.
2. Sign in with an identity that has database access:

   ```powershell
   az login --subscription "Data Team Subscription"
   ```

3. Copy `.env.example` to `.env` and set `AZURE_SQL_SERVER` and `AZURE_SQL_DATABASE` if they differ from the development defaults.
4. Apply the idempotent schema and start the application:

   ```powershell
   npm run db:migrate
   npm start
   ```

5. Open `http://localhost:3000`. Check database connectivity at `/api/health`.

The Azure SQL server firewall must allow the client or hosting environment. Do not add a broad firewall rule; request a narrowly scoped rule for the required egress IP if connectivity is blocked.

## User sign-in

Accounts are optional: guests can use every transit feature. Favourites are saved in the browser for guests and on the account after signing in, so run `npm run db:migrate` to create the favourites table.

The app supports verified email/password registration and Google sign-in. New local accounts are created only after the user enters the emailed verification code. Password-reset codes expire after 10 minutes and changing a password revokes existing sessions. Account deletion requires a signed-in session and an emailed confirmation code; it removes the account's credentials, provider identities, and sessions. Google accounts require a Google-verified email. Shared GTFS imports are restricted to administrator accounts.

E-mails (codes, trip invitations, shared trips, price alerts) go through Infobip with the same settings as Podavo Clean: `INFOBIP_BASE_URL`, `INFOBIP_API_KEY` and `INFOBIP_EMAIL_SENDER` (`src/infobip.js`), plus `AUTH_CODE_PEPPER` (below). On Azure the deploy adds the missing ones; the key is a Key Vault reference (`infobip-api-key`). Admin → Klucze i e-mail shows what is set and sends a test message. All e-mails share one design (`src/email-template.js`); its picture is loaded from `APP_BASE_URL/assets/email/header.jpg`.

Without Infobip, e-mails are sent through any SMTP account, or through SendGrid. For a free setup, turn on 2-Step Verification for a Gmail account, create an App Password, and set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER` and `SMTP_FROM` to the address, and `SMTP_PASS` to the App Password. SMTP is used instead of SendGrid when both are configured.

The database stores only an HMAC of each short-lived code, and code attempts and resend frequency are limited. Azure Communication Services Email was not selected for new deployments because Microsoft has announced its retirement by September 30, 2028; its Azure-managed domains also have fixed sending limits. To enable registration, recovery, and account deletion:

1. Create a SendGrid account, enable two-factor authentication, and authenticate a sender identity/domain. This repository does not create the provider account or verify a domain. Single Sender Verification is suitable for testing; domain authentication is recommended for production.
2. Create a restricted API key with only **Mail Send** access, then set `SENDGRID_API_KEY` and `SENDGRID_FROM_EMAIL`. Keep the API key in `.env` for local development or a secret store such as Azure Key Vault when hosted.
3. Set `AUTH_CODE_PEPPER` to a persistent random secret of at least 32 characters. For example, generate one locally in PowerShell:

   ```powershell
   [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
   ```

For local development without SendGrid, set `AUTH_EMAIL_CONSOLE=true` to print codes to the server console instead of sending them; `AUTH_CODE_PEPPER` is still required, and the setting is ignored when `NODE_ENV=production`.

Restart the app after configuring these values. The registration and recovery options remain unavailable in the login page until the SendGrid settings and code pepper are present. SendGrid's documented free trial is limited to 100 emails per day for 60 days; ongoing use requires a paid plan.

1. Copy `.env.example` to `.env`. Configure `APP_BASE_URL` to the exact origin you use to open the app (for local development, `http://localhost:3000`).
2. To enable Google sign-in, create a Google OAuth **Web application** client and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Register this exact authorized redirect URI in Google Cloud:

   ```text
   http://localhost:3000/api/auth/google/callback
   ```

   For deployment, use the HTTPS app origin instead. Restart the server after changing OAuth settings.
3. Set `ADMIN_EMAILS` to a comma-separated list of trusted, Google-verified administrator email addresses **before** those users first sign in with Google. Local email/password registrations never receive administrator privileges. Only admins can import or replace shared transit schedules.
4. Configure SendGrid as described above if local registration, password recovery, or account deletion should be enabled.
5. Run `npm run db:migrate` again to create the account, identity, session, and email-challenge tables, then run `npm start` and open `/login`.

Google credentials and `ADMIN_EMAILS` are secrets/configuration: do not commit them. For production, store them in Azure App Service settings or Key Vault, use HTTPS, and grant the app identity least-privilege database access.

## AI sightseeing plan

On a saved trip's page, each city's sightseeing section has a **Plan od AI** box. The traveller sets their preferences once (interests, pace, budget, how much they like to walk, a free-text note about themselves) and can add a wish for this trip only. The server (`src/ai-planner.js`) then builds the context from the database and asks Claude for a day-by-day plan:

- the preferences, saved in `UserPreference` under `travelStyle` and reused for every later trip;
- the trip itself from `UserFavorites`: dates, arrival time, hotel, people, and the places already in its sightseeing plan (not repeated);
- the traveller's other saved trips and the places they planned there, as a hint of what they like;
- the Open-Meteo forecast for the stay, so rainy days get indoor places.

Claude (`claude-opus-5-5`, structured JSON output, with Anthropic's server-side fallback if a request is declined) returns real places with approximate positions, times, a reason tied to the preferences, tips and typical prices, in Polish. Positions more than 60 km from the city are dropped. Each place has a **Dojazd** button that fills the city transport planner from the previous place (or the hotel) half an hour before the proposed time, so the ride can be added to the trip as before. The last plan per trip and city is stored in `dbo.TripAiPlan`; each user can ask for 8 plans an hour.

To enable it:

1. Create an API key in the Claude Console (console.anthropic.com → API keys) and set `ANTHROPIC_API_KEY` in `.env` locally, or as an App Service application setting (better: a Key Vault reference) on Azure. Without it the box is hidden and nothing else changes.
2. Optionally set `AI_PLAN_MODEL` to another Claude model id.
3. Run `npm run db:migrate` to create `TripAiPlan`.

A plan uses roughly 3–6k input and 2–4k output tokens, about $0.05–0.10 at Opus 5.5 prices.

### City sightseeing route, Wikipedia attractions and "Zapytaj AI"

The **Plan zwiedzania** window of a trip shows, for each city:

- **About the city** from Wikipedia and Wikidata (`/api/places/about`): summary, picture, population, country, elevation, time zone, website.
- **Attractions from Wikipedia** (`GET /api/places/attractions?name=&lat=&lon=&lang=`, `src/attractions.js`): articles with coordinates within 10 km of the centre (MediaWiki geosearch), kept when Wikidata says they are a museum, church, castle, monument, park, square or notable building, or a listed heritage site. Each has its short description, the first sentences of the article, a picture and a link; they are ranked by Wikipedia page views of the last 30 days, or by distance. Answers are kept for 30 days in `StoredAnswer`. Only the city name and coordinates leave the server.
- **My sightseeing route**: attractions added with one click and places added by hand (with address suggestions; a place not found on the map is kept without a distance). The order is changed with the arrows or with **Ułóż najkrócej** (nearest neighbour + 2-opt from the stay). Between consecutive places and in total it shows the straight-line distance and an estimated walking time (1.25 × the straight line at 4.8 km/h), plus **Dojazd** (city transport planner) and a walking route in Google Maps. The route is saved in the trip as `explore: [{city, items}]`, up to 20 places per city.
- **Zapytaj AI** (`POST /api/ai/ask`, `src/city-ask.js`): a question about the city, its attractions or the route, answered from the Wikipedia data and the route; recommended attractions can be added to the route. 20 questions per user per hour.

The model is set up exactly as in Podavo Clean (`src/llm.js`, a port of Clean's `llm.ts`): each setting is read under a `VOYAGE_*` name, or under the `TIDY_*` name Clean uses, so Clean's App Service settings can be copied as they are. Order: Claude in Microsoft Foundry (`*_FOUNDRY_RESOURCE` or `*_FOUNDRY_BASE_URL`, `*_FOUNDRY_DEPLOYMENT`, optional `*_FOUNDRY_API_KEY`, else managed identity), Azure OpenAI (`*_AZURE_OPENAI_ENDPOINT`, `*_AZURE_OPENAI_DEPLOYMENT`, optional key), the OpenAI API (`*_OPENAI_API_KEY`, `*_OPENAI_MODEL`), the Claude API (`*_ANTHROPIC_API_KEY` or `ANTHROPIC_API_KEY`). With none of them the box is hidden.

## Local checks

```powershell
npm test
```
