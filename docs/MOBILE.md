# podavo.voyage on web, Android and iOS

One frontend (the existing pages in `index.html`, `login.html` and `assets/`) runs in the browser, as an installable PWA
and inside native Android/iOS apps built with Capacitor. All three call the same API.

## Architecture

```
 Browser / PWA ──┐                 ┌── Azure SQL (Entra ID, Managed Identity)
 Android app  ───┼──► FastAPI (api/) ┤
 iOS app      ───┘   public, HTTPS   ├── ADLS Gen2 "trip-photos" (private, Managed Identity)
                                     └──► Node server (src/) on 127.0.0.1 - endpoints not yet moved to FastAPI
```

**FastAPI (`api/`)** is the public entry point. It serves directly:

| Area | Endpoints |
|---|---|
| Sign-in | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/config`, `GET /api/auth/google` + `/callback` (web), `POST /api/auth/google/app` (Android, Node only), `POST /api/auth/google/native` (iOS) |
| User data | `GET/PUT /api/favorites` (incl. saved trips and itineraries), `GET/PUT /api/preferences` |
| Photos | `POST /api/photos`, `GET /api/photos?tripId=`, `GET /api/photos/{id}`, `PUT /api/photos/{id}/content`, `GET /api/photos/{id}/file`, `DELETE /api/photos/{id}`; sharing: `GET /api/photos/shared`, `GET /api/photos/people?trips=`, `POST /api/photos/share`, `DELETE /api/photos/{id}/shares/{me\|userId}` |
| Health | `GET /api/health` |

Every other request (pages, timetables, live buses, trains, flights, weather, transfers, e-mail-code sign-up/reset/delete)
is passed to the Node server, which keeps running on the same machine until each module is ported. Both use the same
tables (`AppUser`, `AuthSession`, …) and the same session token, so a user signed in through FastAPI is signed in for
Node too.

**Users and sessions.** Google only proves identity: the first Google sign-in creates an app user with its own id
(`AppUser.user_id`) and links it in `ExternalIdentity`. Sessions are 32 random bytes; only their SHA-256 is stored.
The web gets the session as an `HttpOnly; Secure; SameSite=Lax` cookie (state-changing requests must come from the app
origin). The apps get the same token in the response body, keep it in the Keychain / Android Keystore
(`capacitor-secure-storage-plugin`) and send `Authorization: Bearer …`. Requests from the apps' web views
(`capacitor://localhost`, `https://localhost`) are the only cross-origin calls CORS allows.

**Photos.** `POST /api/photos` checks that the trip is one of the caller's own saved trips or a trip shared with
them that they accepted, then the app sends 4 MB
chunks with `Upload-Offset`. A chunk at the wrong offset gets `409` with the offset the server has; after a dropped
connection the app asks `GET /api/photos/{id}` and continues. The first bytes must match the declared image type
(JPEG, PNG, WebP, HEIC). Files are stored at `<userId>/<tripId>/<photoId>.<ext>`, become readable only after the
last chunk, and are served only to their owner (`Cache-Control: private`) and to the people the owner shared the photo with
(`private, no-store`). A photo always belongs to the account of the person who added it, also on a trip shared by
someone else. Only people with an account can receive photos. Metadata is in `dbo.TripPhoto`, shares are in
`dbo.TripPhotoShare`.

**Offline.**
- Web/PWA: `/sw.js` caches the app shell and libraries and keeps the signed-in user's own data (account, favourites
  with saved trips, photos, trip weather) readable offline. Live data and map tiles are not cached. The user cache is
  cleared at logout.
- Apps: pages and libraries ship inside the app (`www/`, built by `scripts/build-web.mjs`; libraries are in `assets/vendor/`, no CDN needed).
- Both: saved trips are kept in local storage; changes made offline are marked pending and sent when the connection
  returns. Photos wait in IndexedDB and upload when online.

**Device features** (in `assets/app.native.js`, inactive on the web): Google sign-in (Android: in the
phone's browser, see below; iOS: `@capgo/capacitor-social-login`), camera and gallery (`@capacitor/camera`), GPS with the native permission prompt
(`@capacitor/geolocation`), native share sheet (`@capacitor/share`), Google Maps links opened in the Maps app
(`@capacitor/app-launcher`; every itinerary "Google Maps / directions" link carries the destination and travel mode),
Android back button (closes a dialog or menu, then goes back, then exits), status bar, splash screen and keyboard.

## Configuration

`.env` (development) or App Service settings (Azure). Secrets stay on the server; the apps get only public values.

| Setting | Used by | Notes |
|---|---|---|
| `AZURE_SQL_SERVER`, `AZURE_SQL_DATABASE` | FastAPI, Node | Entra ID only; no SQL passwords |
| `AZURE_CLIENT_ID` | FastAPI, Node | client id of a user-assigned Managed Identity (omit for system-assigned) |
| `APP_BASE_URL` | FastAPI, Node | public HTTPS address, e.g. `https://onward.example.com` |
| `NODE_UPSTREAM` | FastAPI | default `http://127.0.0.1:3000` |
| `HOST=127.0.0.1`, `TRUST_PROXY=true` | Node | Node reachable only through FastAPI; per-user rate limits use `X-Forwarded-For` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | FastAPI (web sign-in) | Web client from Google Cloud |
| `GOOGLE_NATIVE_CLIENT_IDS` | FastAPI | comma-separated iOS client ids (accepted ID-token audiences) |
| `ADMIN_EMAILS` | FastAPI, Node | |
| `PHOTO_STORAGE=adls`, `ADLS_ACCOUNT_URL`, `ADLS_FILE_SYSTEM` | Node (`src/photos.js`, the deployed photo API), FastAPI | e.g. `https://<account>.dfs.core.windows.net`, `trip-photos`; without them photos go to `.cache/photos` (development only) |
| `NATIVE_ORIGINS` | FastAPI | default `capacitor://localhost,https://localhost,http://localhost` |
| `PODAVO_VAPID_PUBLIC_KEY`, `PODAVO_VAPID_PRIVATE_KEY`, `PODAVO_VAPID_SUBJECT` | Node | push in browsers (`npm run push:keys`) |
| `PODAVO_FCM_SERVICE_ACCOUNT` | Node | push to the Android app, see *Push in the Android app* |
| `ONWARD_API_BASE`, `GOOGLE_IOS_CLIENT_ID` | app build | public values written into the app by `npm run web:build` |
| `ONWARD_API_BASE` | GitHub repository variable | used by the CI APK build (without `ONWARD_API_BASE` CI asks Azure for the app's address) (Settings → Secrets and variables → Actions → Variables) |

## One-time setup

1. **Database** – create the photo tables (adds `dbo.TripPhoto` and `dbo.TripPhotoShare`): `npm run db:migrate`.
   Then, as an Entra admin of the database, run `database/fastapi-permissions.sql` for the identity that runs FastAPI
   (only the table rights FastAPI uses - no roles, no DDL).
2. **Photo storage** – the deployed Node server answers `/api/photos` itself (`src/photos.js`); without
   `ADLS_ACCOUNT_URL` in Azure the cloud copy is off (503, photos stay on the phone). `/api/health` shows `"photos": "adls"`
   once it is on. a StorageV2 account with *hierarchical namespace* enabled, a private file system
   `trip-photos` (no public access, shared-key access disabled), and the role **Storage Blob Data Contributor** on the
   **storage account** for FastAPI's Managed Identity, so the API can create one container (`u-<user guid>`) per user.
   With the role only on `trip-photos` uploads still work, but photos go to `trip-photos/users/u-<user guid>/…` and the
   API logs a warning. Locally your own Azure sign-in needs the same role.
3. **Google Cloud** (OAuth consent screen + OAuth clients in the same project):
   - *Web*: authorized redirect URI `https://<APP_BASE_URL>/api/auth/google/callback` → `GOOGLE_CLIENT_ID`/`SECRET`.
   - *Android*: nothing. The app signs in through the *Web* client in the phone's browser.
   - *iOS*: bundle id `app.podavo.voyage`; put its id in `GOOGLE_IOS_CLIENT_ID` and its reversed form
     (`com.googleusercontent.apps.<id>`) in `ios/App/App/Info.plist` instead of `REPLACE_WITH_IOS_CLIENT_ID`.
   - Add the iOS client id to `GOOGLE_NATIVE_CLIENT_IDS` on the server.
4. **App id** – Android: `pl.podavo.voyage`, like the other Podavo apps (`android/app/build.gradle`,
   `capacitor.config.json`, the sign-in link in `AndroidManifest.xml`, `src/server.js` and `assets/app.native.js`, the Play
   upload in the build workflow, and Firebase). Up to December 2026 it was `app.podavo.voyage`, which is still the name of
   the Java package. iOS: the Xcode project still has `app.podavo.voyage`. Neither can change after the first store upload.

## Running

```bash
# backend (two processes; in Azure run both in one App Service / container, FastAPI on the public port)
HOST=127.0.0.1 TRUST_PROXY=true npm start                # Node on :3000
cd api && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt
npm run api:dev                                          # FastAPI on :8000 → open http://localhost:8000/plan

npm run test:all                                         # Node tests + FastAPI tests (no Azure needed)
```

Simplest locally: `npm run dev:all` starts both (Node on :3000, FastAPI on :8000). Keep opening
http://localhost:3000 - Node passes `/api/trips/*` (trip sharing, locations) on to FastAPI
(`API_UPSTREAM`, default `http://127.0.0.1:8000`). With only `npm start`, the trip page says that
sharing needs FastAPI.

Production start command for FastAPI: `uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --workers 2`
(working directory `api/`, ODBC Driver 18 installed - included in the App Service Python images).

## Building the apps

```bash
ONWARD_ENV=production ONWARD_API_BASE=https://onward.example.com npm run cap:sync   # builds www/ and copies it into both apps
npm run android:open      # Android Studio (bundles JDK 21 and Android SDK 36 that the build needs)
npm run ios:open          # Xcode on a Mac
```

- **Android / Google Play**: create an upload key (`keytool -genkeypair -v -keystore onward-upload.jks -keyalg RSA
  -keysize 2048 -validity 10000 -alias onward`), write `android/keystore.properties` (`storeFile`, `storePassword`,
  `keyAlias`, `keyPassword`; not in git), set `VERSION_CODE`/`VERSION_NAME` (higher than the last upload), then
  `npm run android:release` → `android/app/build/outputs/bundle/release/app-release.aab`. Enrol in Play App Signing.
  Store listing needs a privacy policy URL and the Data safety form
  (location, photos, e-mail address, account id).
- **iOS / App Store**: on a Mac with Xcode, open `ios/App/App.xcodeproj`, set the Team and bundle id under *Signing &
  Capabilities*, replace the Google URL scheme in `Info.plist`, raise the version, *Product → Archive*, upload with
  Organizer. App Store Connect needs the privacy details (location, photos, contact info, identifiers) and a demo
  account for review.
- Debug against a local backend: the app must reach the API over the network - use the computer's LAN address or a
  dev tunnel with HTTPS for `ONWARD_API_BASE` (Android emulator: `http://10.0.2.2:8000` works only in debug builds
  with cleartext allowed).

## Installing the Android app without Google Play

Every merge to `main` builds an APK in CI and deploys it with the website to Azure at `/download/voyage.apk` (GitHub only
hands it from the build to the deploy and drops it after a day). On an Android
phone the **Zainstaluj aplikację** button opens a short guide with a *Pobierz aplikację* link to that file (also from
the browser version added to the Home Screen); other platforms keep the PWA install. The native app asks for location
and camera through Android's own permissions.

To sign it with a fixed key (so new versions install over the old one), add four repository secrets
(Settings → Secrets and variables → Actions → Secrets):

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | the keystore file in base64: `base64 -w0 onward-upload.jks` (macOS: `base64 -i onward-upload.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | the key alias, e.g. `onward` |
| `ANDROID_KEY_PASSWORD` | the key password (leave out if it is the same as the keystore password) |

Create the keystore once with the `keytool` command below and keep it safe; the same key can later be the Play upload
key. Without these secrets CI builds a debug APK: it installs, but each build has a different key, so updating means
uninstalling the old app first. `versionCode` is the CI run number.

## Google sign-in on Android

The app opens `<APP_BASE_URL>/api/auth/google?app=<challenge>` in the phone's browser, so neither a Google client id nor
the APK's signing key matters. After Google, the server shows a short page that opens the app with a code
(`pl.podavo.voyage://signin?code=…`). `POST /api/auth/google/app` trades it, together with the secret behind the
challenge, for a session. The code is stored hashed in `mdm.OAuthState`, works once and expires after 5 minutes.

## Push in the Android app

The web view of the app has no Web Push, so the APK uses Firebase Cloud Messaging: `@capacitor/push-notifications` in the
app (`assets/app.push.js`), `src/fcm.js` on the server. The messages are the same as in the browser (`src/push.js`).

- **App**: `android/app/google-services.json`, project `podavogroup`, with only the `pl.podavo.voyage` entry. These are
  public values, readable in every APK. Without the file, or with another app id in it, the build still works and the app
  says that push is not available (`push` in `assets/app.config.js`).
- **Server**: `PODAVO_FCM_SERVICE_ACCOUNT` in Azure, a secret. To make it: Google Cloud, project `podavogroup` → *IAM &
  Admin → Service accounts* → create `voyage-push` with only the role **Firebase Cloud Messaging API Admin** → *Keys → Add
  key → JSON*. Paste the whole content of the file as the value, then delete the file. Without it the card is hidden in the app.
- A phone is a row in `dbo.PushSubscription` with the endpoint `fcm:<token>`; no new table. Firebase makes the token only
  after the person turns notifications on, and it is deleted when they turn them off or sign out.
- iOS has no push yet: it needs an Apple push key and the *Push Notifications* capability.

## Location with the app closed (Android)

`TripTrackerService` is a foreground service of type `location` that keeps sending the position of a shared trip after the
app is swiped away. It starts only from the open app, after the traveller agrees, and shows a permanent notification with
"Zatrzymaj". It does not use `ACCESS_BACKGROUND_LOCATION`. After a phone restart, or when the system stops it, sending
resumes when the app is opened. Battery savers of some phone makers may stop it. The iOS app has no equivalent yet.

Google Play asks for a *Foreground service* declaration (type: location, with a short video of the feature), and the Data
safety form must say that location is collected in the background, stored and shown to people the user picks.

## Google Play

CI builds a signed bundle (`.aab`) next to the APK whenever the signing secrets above are set. To publish:

1. Create a Google Play developer account (one-off fee) at play.google.com/console and verify your identity.
2. *Create app*: name podavo.voyage, app, free. Fill in *App content*: privacy policy URL, Data safety (location,
   photos, e-mail address, account id), content rating, target audience, ads (none), and the store listing
   (icon 512×512, feature graphic 1024×500, at least 2 phone screenshots, short and full description).
3. *Test and release → Setup → App signing*: keep Google-managed signing; the key in `ANDROID_KEYSTORE_BASE64` is the
   **upload key**.
4. First upload by hand (Play requires it): run *Build and deploy* on `main`, download the `play-bundle` artifact
   (kept 1 day), and upload `voyage.aab` to *Internal testing*. Add yourself as a tester.
5. Automatic uploads: in Google Cloud create a service account with a JSON key, invite its e-mail in Play Console
   (*Users and permissions*, release permissions for this app), and save the JSON as the repository secret
   `PLAY_SERVICE_ACCOUNT_JSON`. Each merge then sends the bundle to the `internal` track as a draft. Optional repository
   variables: `PLAY_TRACK` (`internal`, `alpha`, `beta`, `production`) and `PLAY_RELEASE_STATUS` (`completed` once the
   app has passed its first review).
6. After the app is live, set the Azure app setting `ANDROID_STORE_URL` to
   `https://play.google.com/store/apps/details?id=pl.podavo.voyage`: the install button on Android then opens Google Play
   instead of the APK. People with the sideloaded APK uninstall it once (Play signs the app with its own key).

## Still to do

- Port the remaining Node modules to FastAPI (timetables, live data, trains, flights, transfers, weather, e-mail
  codes); until then FastAPI forwards them and Node must run next to it.
- Deleting an account (still on Node) removes the user's photo rows through the foreign key, but not the files in
  ADLS; port account deletion to FastAPI or add a storage lifecycle/cleanup job before launch.
- Real-device testing of camera, Google sign-in and back-button flows on Android and iOS.
