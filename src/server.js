"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const tls = require("node:tls");
// Trust the operating system's certificates as well as Node's own: behind corporate HTTPS inspection every call to
// OpenStreetMap, Photon, PKP PLK and the rest otherwise fails with UNABLE_TO_GET_ISSUER_CERT_LOCALLY.
// (Same as starting with --use-system-ca; older Node versions without this API keep their default.)
if (typeof tls.setDefaultCACertificates === "function" && typeof tls.getCACertificates === "function") {
  try {
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates("default"), ...tls.getCACertificates("system")])]);
  } catch (error) {
    console.warn("System certificates unavailable:", error.message);
  }
}
const { createAirportTransfers } = require("./airport-transfers");
const { createCityTransit } = require("./city-transit");
const { listCities, findCity, listProviders } = require("./transport");
const { createTransportDepartures } = require("./transport-adapters");
const { createTransitous } = require("./transitous");
const { publicCities } = require("./pl-cities");
const { AGENCIES, createSnapshots, createSqlConfig, getSchedule, importedHash, readAirportFares, readAirportTransfers, readFlightFares, readFlightNetwork, readSchedule, readSetting, replaceAirportFares, replaceAirportTransfers, replaceFlightFares, appendFareHistory, readFareLeadTimes, replaceSchedule, saveFlightNetwork, saveSetting } = require("./database");
const { MAX_WALK_TARGETS, PATH_URLS, createDrivingRouter, createPathRouter, createTourRouter, createWalkTable, parsePoint, parsePoints } = require("./driving");
const { createFlightCollector, trackerDatabase } = require("./flight-collector");
const { parseWizzMap, readNetwork } = require("./flight-network");
const { createFlightStore } = require("./flights");
const { createDuffelApi } = require("./duffel-api");
const { createAlertDatabase, createPriceAlerts } = require("./price-alerts");
const { createTripPriceDatabase, createTripPrices } = require("./trip-prices");
const { createPush, createPushDatabase } = require("./push");
const { createWizzTimetable } = require("./wizz-timetable");
const { createRyanairApi } = require("./ryanair-api");
const { createHotels } = require("./hotels");
const { createTripWeather } = require("./trip-weather");
const { createDiscover } = require("./discover");
const { createKnowledge } = require("./knowledge");
const { createNearby } = require("./nearby");
const { createAttractions } = require("./attractions");
const { createCityAsk } = require("./city-ask");
const { createPageAsk } = require("./page-ask");
const { createPackingAi } = require("./packing-ai");
const { createTransferAi } = require("./transfer-ai");
const { createParkingAi } = require("./parking-ai");
const { createRideCostsAi } = require("./ride-costs-ai");
const { createPlaceAboutAi, placeOf, keyOf: placeAboutKey } = require("./place-about-ai");
const { createLlm } = require("./llm");
const { createLlmSettings } = require("./llm-settings");
const { createAiAgents } = require("./ai-agents");
const { createPlans } = require("./plans");
const { createPayments } = require("./payments");
const { createInfra } = require("./infra");
const { createAiPlanner, createPlanStore, createAnthropicClient } = require("./ai-planner");
const { createExplorePlans, summarizePlans, aggregatePlans } = require("./explore-plans");
const { createDayPlanner } = require("./day-planner");
const { createPlanAgent } = require("./plan-agent");
const { createPlaceCatalog, fromAttraction } = require("./place-catalog");
const { createPhotoApi, createPhotoRepo, photoStorageFromEnv } = require("./photos");
const { createDiscoverPlaces } = require("./discover-places");
const { createPksFares } = require("./pks-fares");
const { createRates } = require("./rates");
const { createStoredAnswers } = require("./stored");
const { createGeocoder, createStreetSuggester } = require("./geocode");
const { normalizeFavorites } = require("./favorites");
const { normalizeBlocks } = require("./calendar");
const { LIVE_SOURCES, createLiveCollector } = require("./live-data");
const { createPerfTest, readPerfOptions, PROFILES: PERF_PROFILES, MAX_USERS: PERF_MAX_USERS, MAX_SECONDS: PERF_MAX_SECONDS, PERF_HEADER } = require("./perf-test");
const { OPERATIONS_KEY, createPlkCollector, scheduleKey } = require("./plk");
const { ageOf, createSnapshotCache } = require("./snapshots");
const { compactKey, createScheduleStore } = require("./schedule");
const { createTimetableStore } = require("./timetable");
const { createAdminUsers, createSharedSettings } = require("./admin");
const { brandedEmail } = require("./email-template");
const { createInviteRepo, createTripInvites, invitePage } = require("./trip-invites");
const { createTrailRepo, createTripTrail } = require("./trip-trail");
const { AuthError, SESSION_TTL_SECONDS, createAuthService, emailStatus, isEmailConfigured, safeReturnTo } = require("./auth");
const qrcode = require("qrcode-generator");
const { tvTrips } = require("./tv");
const { driveEnabled, withDrive } = require("./travelpayouts");

const ROOT = path.resolve(__dirname, "..");
const MIME_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".jpg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
  [".ico", "image/x-icon"],
  [".webmanifest", "application/manifest+json"],
  [".apk", "application/vnd.android.package-archive"],
]);
const COMPRESSIBLE = new Set([".css", ".html", ".js", ".json", ".svg", ".webmanifest"]);
const gzipCache = new Map(); // file path → { etag, body }: compressed static files, replaced when the file changes
const GZIP_CACHE_MAX_FILE = 4 * 1024 * 1024;
const acceptsGzip = (req) => /\bgzip\b/.test(req?.headers?.["accept-encoding"] || "");
const MAX_BODY_BYTES = 100 * 1024 * 1024;
const MAX_AUTH_BODY_BYTES = 16 * 1024;
const MAX_FEED_BYTES = 50 * 1024 * 1024;
const SESSION_COOKIE = "rzbus_session";
const OAUTH_COOKIE = "rzbus_oauth_state";
const APP_PAGES = new Set(["/", "/buses", "/suburban", "/trains", "/plan", "/destinations", "/favourites", "/my-trips", "/trip"]);
// Polish addresses used before the pages got English names: saved links and bookmarks still work.
const OLD_PAGES = { "/podroz": "/plan", "/autobusy": "/buses", "/pks": "/suburban", "/pociagi": "/trains", "/kierunki": "/destinations", "/ulubione": "/favourites", "/moje-podroze": "/my-trips", "/podroz-szczegoly": "/trip", "/koncowe": "/plan", "/prywatnosc": "/privacy" };
const ADMIN_USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FAVORITES_BYTES = 512 * 1024; // saved trips carry what they looked like (up to 12 kB each)
const ANDROID_APK_PATH = "/download/voyage.apk";
const PLK_ROUTES = new Set(["schedules", "operations"]);
const PLK_KEY_SETTING = "plk_api_key";
const PLK_KEY_MAX_LENGTH = 512;
const PUBLIC_LIMITS = { placediscover: 60, streets: 120, geocode: 30, reverse: 30, feeds: 120, timetable: 20, schedule: 20, plk: 60, live: 120, flights: 120, driving: 30, path: 120, walk: 60, fuel: 30, "pks-price": 120, weather: 60, transfers: 120, "transfer-trips": 30, "transfer-options": 30, "city-plan": 30, vehicles: 120, "city-list": 60, "city-stops": 120, departures: 120, "city-lines": 60, hotels: 30, rates: 30, "transport-info": 120, "transport-departures": 120, discover: 30, places: 30, nearby: 20, attractions: 20, country: 10, payments: 10, "ai-test": 6, "tv-start": 10, "tv-claim": 60 };
const authAttempts = new Map();
const publicRequests = new Map();
const GTFS_SOURCE_PATHS = new Map([
  ["mkuran.pl", new Set(["/gtfs/rzeszow.zip"])],
  ["cdn.zbiorkom.live", new Set(["/gtfs/rzeszow.zip"])],
  ["kmrzeszow.live", new Set([
    "/gtfs/rt/gtfsrt.pb",
    "/gtfs-pks/rt/gtfsrt.pb",
    "/gtfs-pks/latest.zip",
  ])],
  ["www.mpkrzeszow.pl", new Set([
    "/gtfs/rt/gtfsrt.pb",
    "/gtfs-pks/rt/gtfsrt.pb",
    "/gtfs-pks/latest.zip",
  ])],
]);

function json(res, status, value, extra = {}) {
  const body = JSON.stringify(value);
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra };
  // Larger answers (flight lists, route lists) travel compressed.
  if (body.length > 4096 && acceptsGzip(res.req)) {
    const packed = zlib.gzipSync(body, { level: 6 });
    res.writeHead(status, { ...headers, "Content-Encoding": "gzip", Vary: "Accept-Encoding", "Content-Length": packed.length });
    res.end(packed);
    return;
  }
  res.writeHead(status, headers);
  res.end(body);
}

async function readBody(req, maxBytes = MAX_BODY_BYTES) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, maxBytes = MAX_BODY_BYTES) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

function readCookie(req, name) {
  const cookies = req.headers.cookie || "";
  for (const part of cookies.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function isSecureRequest() {
  return process.env.NODE_ENV === "production" || process.env.APP_BASE_URL?.startsWith("https://");
}

function appendCookie(res, cookie) {
  const existing = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", existing ? [...(Array.isArray(existing) ? existing : [existing]), cookie] : cookie);
}

function setSessionCookie(res, token) {
  const secure = isSecureRequest() ? "; Secure" : "";
  appendCookie(res, `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure}`);
  // The same session as a partitioned cookie (CHIPS): it is kept and sent only while Voyage is shown inside another
  // site's page - Podavo (podavo.pl/voyage) - when Voyage runs on an address of its own (podavo-voyage.azurewebsites.net).
  // The Lax cookie above never reaches such a frame, so without this Voyage could not stay signed in there.
  if (secure) appendCookie(res, `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=${SESSION_TTL_SECONDS}`);
}

function clearSessionCookie(res) {
  const secure = isSecureRequest() ? "; Secure" : "";
  appendCookie(res, `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  if (secure) appendCookie(res, `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0`);
}

function setOAuthCookie(res, state) {
  const secure = isSecureRequest() ? "; Secure" : "";
  appendCookie(res, `${OAUTH_COOKIE}=${encodeURIComponent(state)}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
}

function clearOAuthCookie(res) {
  const secure = isSecureRequest() ? "; Secure" : "";
  appendCookie(res, `${OAUTH_COOKIE}=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// The Android / iOS app signs in through FastAPI with "X-Auth-Mode: token" from its own origin. A web page elsewhere
// cannot send that header here (Node allows no cross-origin requests), so only the app and our own pages pass.
const NATIVE_ORIGINS = new Set(String(process.env.NATIVE_ORIGINS || "capacitor://localhost,https://localhost,http://localhost").split(",").map((o) => o.trim()).filter(Boolean));
const bearerToken = (req) => /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ""))?.[1] || null;
// The app sends its session as a bearer token (no cookies across origins); a website cannot send this from the app's origin.
function isNativeTokenRequest(req) {
  return NATIVE_ORIGINS.has(req.headers.origin) && (req.headers["x-auth-mode"] === "token" || !!bearerToken(req));
}

// The Android / iOS app talks to this server directly (no FastAPI in front on Azure): allow its origin for /api/ calls,
// answer the preflight, and read its bearer token as the session. Returns true when the request is fully answered.
function nativeApiAccess(req, res, pathname) {
  const origin = req.headers.origin;
  if (!NATIVE_ORIGINS.has(origin) || !pathname.startsWith("/api/")) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Accept-Language, X-Auth-Mode, Upload-Offset",
      "Access-Control-Max-Age": "600",
    });
    res.end();
    return true;
  }
  const token = bearerToken(req);
  if (token) req.headers.cookie = `${SESSION_COOKIE}=${encodeURIComponent(token)}`;
  return false;
}

// The request comes from a page of this very server, at the address the browser used (any of its host names).
function isOwnOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  return Boolean(origin && host) && (origin === `https://${host}` || origin === `http://${host}`);
}

function requireSameOrigin(req) {
  const origin = req.headers.origin;
  const configuredOrigin = process.env.APP_BASE_URL ? new URL(process.env.APP_BASE_URL).origin : `http://${req.headers.host}`;
  if (isNativeTokenRequest(req)) return;
  // The app may be opened at an address other than APP_BASE_URL (its azurewebsites.net address, which Podavo shows
  // in a frame at podavo.pl/voyage): a request from the page this server itself served is same-origin too.
  if (isOwnOrigin(req)) return;
  if (!origin || origin !== configuredOrigin) {
    throw new AuthError("Nie udało się zweryfikować źródła żądania.", 403);
  }
}

function takeAuthAttempt(req) {
  const key = clientAddress(req);
  const now = Date.now();
  const previous = authAttempts.get(key);
  if (!previous || now - previous.startedAt >= 15 * 60 * 1000) {
    authAttempts.set(key, { startedAt: now, count: 1 });
    return true;
  }
  previous.count += 1;
  return previous.count <= 15;
}

// Public endpoints call paid or fair-use services, so each visitor gets a share per minute.
// Behind the FastAPI front (TRUST_PROXY=true) every request arrives from this machine; the caller is then the first
// address in X-Forwarded-For, which only the local proxy may set.
function clientAddress(req) {
  const remote = req.socket.remoteAddress || "unknown";
  if (process.env.TRUST_PROXY === "appservice") {
    // Azure App Service: every request comes through its front end, which adds the caller's address (X-Client-IP,
    // and as the last X-Forwarded-For entry, possibly with a port). Addresses a caller wrote itself come before it.
    let ip = String(req.headers["x-client-ip"] || String(req.headers["x-forwarded-for"] || "").split(",").pop() || "").trim();
    if (/^\[.+\](:\d+)?$/.test(ip)) ip = ip.slice(1, ip.indexOf("]"));
    else if (/^[\d.]+:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
    return ip && ip.length <= 64 ? ip : remote;
  }
  if (process.env.TRUST_PROXY !== "true" || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) return remote;
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded && forwarded.length <= 64 ? forwarded : remote;
}

// Admin → Wydajność: the test's own traffic (per-run secret header) is not rate limited (set by createServer).
let isPerfTraffic = () => false;
function takePublicRequest(req, name) {
  if (isPerfTraffic(req.headers[PERF_HEADER])) return true;
  const key = `${name}|${clientAddress(req)}`;
  const now = Date.now();
  const entry = publicRequests.get(key);
  if (!entry || now - entry.startedAt >= 60 * 1000) {
    if (publicRequests.size > 10000) publicRequests.clear();
    publicRequests.set(key, { startedAt: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= PUBLIC_LIMITS[name];
}

// Administrators work in the admin panel, as in Podavo Clean: opening Voyage shows them /admin, not the traveller's
// pages. "Moje podróże" there (/admin/podroze) sets this mark and their own trips open; going back to /admin removes it.
const TRAVELLER_COOKIE = "voyage_traveller";
function markTraveller(res, on) {
  const secure = isSecureRequest();
  const value = `${TRAVELLER_COOKIE}=${on ? "1" : ""}; Path=/; HttpOnly${on ? "" : "; Max-Age=0"}`;
  appendCookie(res, `${value}; SameSite=Lax${secure ? "; Secure" : ""}`);
  if (secure) appendCookie(res, `${value}; SameSite=None; Secure; Partitioned`); // inside Podavo's frame, like the session
}
/** Only a page being opened, also through the service worker (which keeps the mode, not the destination). Its own
 *  copy of /plan and other fetches always get the page itself. */
function opensPage(req) {
  return req.method === "GET" && String(req.headers["sec-fetch-mode"] || "").toLowerCase() === "navigate";
}
const travellerPath = (value) => (APP_PAGES.has(String(value || "").split(/[?#]/)[0]) && value !== "/" ? value : "/my-trips");

function authRedirect(res, pathname, search = "") {
  res.writeHead(302, { Location: `${pathname}${search}`, "Cache-Control": "no-store" });
  res.end();
}

// The Podavo group page (podavo.pl, in the Podavo Clean app): one sign-in for every Podavo app and a card per app.
// With PODAVO_GROUP_URL set, visitors who are not signed in start there, and the account menu links back to it.
/** The page is being opened inside a frame (Podavo shows Voyage inside itself at podavo.pl/voyage). */
function inFrame(req) {
  return String(req?.headers?.["sec-fetch-dest"] || "").toLowerCase() === "iframe";
}
/**
 * Who may show Voyage inside a frame: the Podavo group address, also with / without "www.", plus any origins in
 * PODAVO_FRAME_ANCESTORS (space separated). Empty without a group address (then nobody: X-Frame-Options DENY).
 */
function frameAncestors(env = process.env) {
  const group = podavoGroupUrl(env);
  if (!group) return [];
  const out = new Set([group]);
  try {
    const u = new URL(group);
    out.add(`${u.protocol}//${u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`}${u.port ? `:${u.port}` : ""}`);
  } catch {}
  for (const o of String(env.PODAVO_FRAME_ANCESTORS || "").split(/\s+/)) if (/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)) out.add(o);
  return [...out];
}

function podavoGroupUrl(env = process.env) {
  const value = String(env.PODAVO_GROUP_URL || "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^/\s]+$/i.test(value) ? value : "";
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SCAN_DAYS = 90;
// Trips, single prices and alerts can be planned a year ahead; an admin scan still covers at most 90 days at once.
const PLAN_AHEAD_DAYS = 366;

function serveFlights(res, url, action, flights) {
  if (!flights) {
    json(res, 503, { error: "Dane o lotach są niedostępne." });
    return;
  }
  const code = (name) => (url.searchParams.get(name) || "").trim().toUpperCase();
  const date = url.searchParams.get("date") || "";
  const back = url.searchParams.get("back") || "";
  if ((date && !ISO_DAY.test(date)) || (back && !ISO_DAY.test(back))) {
    json(res, 400, { error: "Nieprawidłowa data." });
    return;
  }
  if (action !== "options") {
    json(res, 200, flights.search({ from: code("from"), to: code("to"), date }));
    return;
  }
  const origin = parsePoint(url.searchParams.get("origin"));
  const dest = parsePoint(url.searchParams.get("dest"));
  if (!origin || !dest) {
    json(res, 400, { error: "Podaj współrzędne początku i celu." });
    return;
  }
  if (back && date && back < date) {
    json(res, 400, { error: "Powrót nie może być przed wyjazdem." });
    return;
  }
  const radius = url.searchParams.get("radius") === "any" ? 5000 : Number(url.searchParams.get("radius")) || undefined;
  const prefer = (url.searchParams.get("prefer") || "").toUpperCase();
  json(res, 200, flights.options({ origin, dest, date, back, radius, prefer }));
}

// A trip search asks the airlines only about its own routes and days, and the same day of a route at most every 6 hours.
// A day of a route is asked again when its last check is more than 3 hours old (the same rule as for Wizz Air).
const TRIP_FETCH_FRESH_MS = 3 * 60 * 60 * 1000;
async function fetchTripFlights(req, res, collector, flights, asked, wizz = null, ryanair = null, duffel = null) {
  const { origin = "", dest = "", date = "", back = "", prefer = "", radius = 0 } = await readJson(req);
  const preferred = /^[A-Z]{3}$/.test(String(prefer).toUpperCase()) ? String(prefer).toUpperCase() : "";
  const from = parsePoint(origin);
  const to = parsePoint(dest);
  const today = new Date().toISOString().slice(0, 10);
  const ahead = (day) => (Date.parse(day) - Date.parse(today)) / 86400000;
  if (!from || !to || !ISO_DAY.test(date) || (back && !ISO_DAY.test(back)) || ahead(date) < -1 || ahead(back || date) > PLAN_AHEAD_DAYS || (back && back < date)) {
    json(res, 400, { error: "Nieprawidłowe miejsca lub daty podróży." });
    return;
  }
  if (!flights || (!collector && !wizz && !ryanair && !duffel)) {
    respondToRun(res, "unavailable");
    return;
  }
  const target = { scope: "trip", from: "", to: "", direction: back ? "both" : "out", start: date, end: back || date };
  // Wizz Air through its timetable: two weeks either side of the chosen days, for the routes Wizz flies.
  const wizzPairs = wizz ? flights.tripPairs({ origin: from, dest: to, prefer: preferred, radius: Number(radius) || undefined }).filter((pair) => pair.airlines.includes("WIZZ")) : [];
  const viaWizz = wizz && wizzPairs.length ? wizz.searchRoutes(wizzPairs, date, back) : "unavailable";
  // Ryanair through its fare finder and timetable (polite, see ryanair-api.js); the desktop tracker only without it.
  const ryanairPairs = ryanair ? flights.tripPairs({ origin: from, dest: to, prefer: preferred, radius: Number(radius) || undefined }).filter((pair) => pair.airlines.includes("RYANAIR")) : [];
  const viaRyanair = ryanair && ryanairPairs.length ? ryanair.searchRoutes(ryanairPairs, date, back) : "unavailable";
  // Every other airline through the fare API (duffel-api.js), from the nearest airports whoever flies between them.
  const viaDuffel = duffel ? duffel.searchRoutes(flights.apiPairs({ origin: from, dest: to, prefer: preferred, radius: Number(radius) || undefined }), date, back) : "unavailable";
  const sources = [viaWizz, viaRyanair, viaDuffel];
  const apis = sources.find((r) => r === "started") || sources.find((r) => r === "busy") || (sources.includes("fresh") ? "fresh" : "unavailable");
  const reported = { sources: { WIZZ: wizzPairs.length ? viaWizz : "none", RYANAIR: ryanairPairs.length ? viaRyanair : "none" } };
  const out = collector && !ryanair ? withoutWizz(flights.tripPairs({ origin: from, dest: to, prefer: preferred, radius: Number(radius) || undefined })) : [];
  if (!out.length) {
    if (apis === "started" || apis === "busy") respondToRun(res, apis, reported);
    else if (apis === "fresh") json(res, 200, { started: false, reason: "fresh", ...reported });
    else json(res, 200, { started: false, reason: "no-routes", ...reported });
    return;
  }
  const now = Date.now();
  for (const [key, at] of asked) if (now - at >= TRIP_FETCH_FRESH_MS) asked.delete(key);
  const key = (pair, day) => `${pair.from}|${pair.to}|${day}`;
  const jobs = [{ pairs: out, start: date, end: date }, ...(back ? [{ pairs: withoutWizz(flights.returnPairs(out)), start: back, end: back }] : [])]
    .map((job) => ({ ...job, pairs: job.pairs.filter((pair) => !asked.has(key(pair, job.start))) }))
    .filter((job) => job.pairs.length);
  const codes = (list) => [...new Set(list)].join(",");
  Object.assign(target, { from: codes(out.map((pair) => pair.from)), to: codes(out.map((pair) => pair.to)) });
  const result = jobs.length ? collector.request({ jobs, target }) : "fresh";
  if (result === "started") for (const job of jobs) for (const pair of job.pairs) asked.set(key(pair, job.start), now);
  // Either source working is enough; the planner then waits for both.
  const best = [result, apis].find((r) => r === "started") || [result, apis].find((r) => r === "busy") || (result === "fresh" || apis === "fresh" ? "fresh" : "unavailable");
  if (best === "fresh") json(res, 200, { started: false, reason: "fresh", ...reported });
  else respondToRun(res, best, reported);
}

// "Update the price" of one flight: the flight-tracker asks the airline about that route and day only.
// An explicit request may repeat a route and day after an hour, a trip search only after 6 hours.
const FARE_REFRESH_FRESH_MS = 60 * 60 * 1000;
// A date strip scrolled to days without stored prices: those days of the trip's routes are asked for (at most 5 weeks).
async function fillStripDays(req, res, flights, wizz, ryanair) {
  const { origin = "", dest = "", start = "", end = "", dir = "out", prefer = "", radius = 0 } = await readJson(req);
  const from = parsePoint(origin), to = parsePoint(dest);
  const today = new Date().toISOString().slice(0, 10);
  const ahead = (day) => (Date.parse(day) - Date.parse(today)) / 86400000;
  if (!from || !to || !ISO_DAY.test(start) || !ISO_DAY.test(end) || end < start || ahead(end) > PLAN_AHEAD_DAYS || ahead(end) < 0 || (Date.parse(end) - Date.parse(start)) / 86400000 > 35 || !["out", "back"].includes(dir)) {
    json(res, 400, { error: "Nieprawidłowy zakres dni." });
    return;
  }
  if (!flights || (!wizz && !ryanair)) { respondToRun(res, "unavailable"); return; }
  const preferred = /^[A-Z]{3}$/.test(String(prefer).toUpperCase()) ? String(prefer).toUpperCase() : "";
  const pairs = flights.tripPairs({ origin: from, dest: to, prefer: preferred, radius: Number(radius) || undefined });
  const legsOf = (airline) => pairs.filter((p) => p.airlines.includes(airline)).map((p) => (dir === "out" ? { from: p.from, to: p.to, start, end } : { from: p.to, to: p.from, start, end }));
  // Every scrolled day is asked of the airlines' APIs again (each source skips only what it answered lately), so a
  // day with an old stored price or with only one airline's price gets the other airline's current fare too.
  const results = [wizz ? wizz.fillRange(legsOf("WIZZ")) : "unavailable", ryanair ? ryanair.fillRange(legsOf("RYANAIR")) : "unavailable"];
  const sources = { WIZZ: legsOf("WIZZ").length ? results[0] : "none", RYANAIR: legsOf("RYANAIR").length ? results[1] : "none" };
  if (results.includes("started")) json(res, 202, { started: true, sources });
  else json(res, 200, { started: false, reason: results.includes("fresh") ? "fresh" : "unavailable", sources });
}

// No flight on the chosen day (nor in the two weeks around it): scan each route up to a year ahead and store the
// first month that has a flight, so the planner can suggest the very first date.
async function findFirstFlights(req, res, flights, wizz, ryanair) {
  const { origin = "", dest = "", date = "", prefer = "", radius = 0 } = await readJson(req);
  const from = parsePoint(origin), to = parsePoint(dest);
  const today = new Date().toISOString().slice(0, 10);
  if (!from || !to || !ISO_DAY.test(date) || (Date.parse(date) - Date.parse(today)) / 86400000 > PLAN_AHEAD_DAYS) {
    json(res, 400, { error: "Nieprawidłowe miejsca lub data podróży." });
    return;
  }
  if (!flights || (!wizz && !ryanair)) { respondToRun(res, "unavailable"); return; }
  const preferred = /^[A-Z]{3}$/.test(String(prefer).toUpperCase()) ? String(prefer).toUpperCase() : "";
  const pairs = flights.tripPairs({ origin: from, dest: to, prefer: preferred, radius: Number(radius) || undefined });
  const after = (date < today ? today : date);
  const results = [
    wizz && wizz.findFirst ? wizz.findFirst(pairs.filter((p) => p.airlines.includes("WIZZ")), after) : "unavailable",
    ryanair && ryanair.findFirst ? ryanair.findFirst(pairs.filter((p) => p.airlines.includes("RYANAIR")), after) : "unavailable",
  ];
  if (!pairs.length) json(res, 200, { started: false, reason: "no-routes" });
  else if (results.includes("started")) json(res, 202, { started: true });
  else json(res, 200, { started: false, reason: results.includes("fresh") ? "fresh" : "unavailable" });
}

async function refreshFare(req, res, collector, flights, asked, ryanair = null) {
  const { from = "", to = "", day = "", back = "", airline = "" } = await readJson(req);
  const code = (value) => String(value).trim().toUpperCase();
  const a = code(from);
  const b = code(to);
  const today = new Date().toISOString().slice(0, 10);
  const ahead = (value) => (Date.parse(value) - Date.parse(today)) / 86400000;
  if (!/^[A-Z]{3}$/.test(a) || !/^[A-Z]{3}$/.test(b) || a === b || !ISO_DAY.test(day) || (back && !ISO_DAY.test(back)) || ahead(day) < 0 || ahead(back || day) > PLAN_AHEAD_DAYS || (back && back < day)) {
    json(res, 400, { error: "Nieprawidłowa trasa lub data lotu." });
    return;
  }
  if (ryanair && flights && code(airline) !== "WIZZ") {
    const result = ryanair.searchRoutes([{ from: a, to: b, airlines: ["RYANAIR"] }], day, back);
    if (result === "fresh") json(res, 200, { started: false, reason: "fresh" });
    else respondToRun(res, result);
    return;
  }
  if (!collector || !flights) {
    respondToRun(res, "unavailable");
    return;
  }
  if (code(airline) === "WIZZ") {
    json(res, 200, { started: false, reason: "wizz-blocked" });
    return;
  }
  const airlines = code(airline) === "RYANAIR" ? ["RYANAIR"] : [];
  const out = withoutWizz(flights.pairsFor({ from: a, to: b, airlines }));
  if (!out.length) {
    json(res, 200, { started: false, reason: "no-routes" });
    return;
  }
  const now = Date.now();
  const key = (pair, value) => `${pair.from}|${pair.to}|${value}`;
  const jobs = [{ pairs: out, start: day, end: day }, ...(back ? [{ pairs: withoutWizz(flights.returnPairs(out)), start: back, end: back }] : [])]
    .map((job) => ({ ...job, pairs: job.pairs.filter((pair) => !(now - (asked.get(key(pair, job.start)) || 0) < FARE_REFRESH_FRESH_MS)) }))
    .filter((job) => job.pairs.length);
  if (!jobs.length) {
    json(res, 200, { started: false, reason: "fresh" });
    return;
  }
  const result = collector.request({ jobs, target: { scope: "trip", from: a, to: b, direction: back ? "both" : "out", start: day, end: back || day } });
  if (result === "started") for (const job of jobs) for (const pair of job.pairs) asked.set(key(pair, job.start), now);
  respondToRun(res, result);
}

// Fuel price used to compare driving with the train. FUEL_PRICE_PB95 / _ON / _LPG override the defaults.
const FUEL_DEFAULTS = { pb95: 6.04, on: 7.74, lpg: null, date: "2026-11-10", source: "Ministerstwo Energii - maksymalna cena detaliczna" };
function fuelPrices(env = process.env) {
  const value = (name, fallback) => {
    const number = Number(String(env[name] || "").replace(",", "."));
    return number > 0 && number < 50 ? number : fallback;
  };
  const custom = ["FUEL_PRICE_PB95", "FUEL_PRICE_ON", "FUEL_PRICE_LPG"].some((name) => env[name]);
  return {
    pb95: value("FUEL_PRICE_PB95", FUEL_DEFAULTS.pb95),
    on: value("FUEL_PRICE_ON", FUEL_DEFAULTS.on),
    lpg: value("FUEL_PRICE_LPG", FUEL_DEFAULTS.lpg),
    date: custom ? env.FUEL_PRICE_DATE || "" : FUEL_DEFAULTS.date,
    source: custom ? env.FUEL_PRICE_SOURCE || "ustawienia serwera" : FUEL_DEFAULTS.source,
  };
}

// Price alerts of the signed-in user: list, add, change, remove.
// Push (src/push.js): the browser asks for the public key, the Android app whether the server can reach it (app), then
// the device is registered or removed.
async function servePush(req, res, push, action) {
  if (action === "key" && req.method === "GET") {
    json(res, 200, { publicKey: push ? push.publicKey() : null, app: !!push?.appEnabled() });
    return;
  }
  if (req.method !== "POST" || !["subscribe", "unsubscribe", "test"].includes(action)) {
    res.setHeader("Allow", action === "key" ? "GET" : "POST");
    json(res, 405, { error: "Method not allowed." });
    return;
  }
  requireSameOrigin(req);
  if (!push || !push.enabled()) {
    if (action === "unsubscribe") json(res, 200, { ok: true });
    else json(res, 503, { error: "Powiadomienia push nie są jeszcze włączone na serwerze." });
    return;
  }
  const body = await readJson(req);
  try {
    if (action === "subscribe") await push.subscribe(req.user.id, body);
    if (action === "unsubscribe") await push.unsubscribe(req.user.id, body);
    json(res, 200, action === "test" ? await push.test(req.user.id) : { ok: true });
  } catch (error) {
    if (error.status && error.status < 500) json(res, error.status, { error: error.message });
    else throw error;
  }
}

async function serveAlerts(req, res, alerts, segments) {
  if (!alerts) {
    json(res, 503, { error: "Alerty cenowe są niedostępne na tym serwerze." });
    return;
  }
  try {
    if (segments.length === 2 && req.method === "GET") {
      json(res, 200, { alerts: await alerts.list(req.user.id) });
      return;
    }
    if (segments.length === 2 && req.method === "POST") {
      requireSameOrigin(req);
      json(res, 201, { alert: await alerts.create(req.user.id, await readJson(req)) });
      return;
    }
    if (segments.length === 3 && (req.method === "PUT" || req.method === "PATCH")) {
      requireSameOrigin(req);
      json(res, 200, { alert: await alerts.update(req.user.id, segments[2], await readJson(req)) });
      return;
    }
    if (segments.length === 3 && req.method === "DELETE") {
      requireSameOrigin(req);
      await alerts.remove(req.user.id, segments[2]);
      res.writeHead(204);
      res.end();
      return;
    }
    res.setHeader("Allow", "GET, POST, PUT, DELETE");
    json(res, 405, { error: "Method not allowed." });
  } catch (error) {
    if (error.status && error.status < 500) json(res, error.status, { error: error.message });
    else throw error;
  }
}

// Wizz Air shows the tracker's automated browser "no flights", so its prices are not scraped automatically.
// They come from the API.SH provider (if configured) and from what an administrator imports from a normal browser.
const withoutWizz = (pairs) => pairs.map((pair) => ({ ...pair, airlines: pair.airlines.filter((airline) => airline !== "WIZZ") })).filter((pair) => pair.airlines.length);

// PKS ticket price between two timetable stops (name and position), from the PKS journey planner.
async function servePksPrice(res, url, pksFares) {
  const q = (name) => url.searchParams.get(name) || "";
  const stop = (prefix) => ({ name: q(prefix).slice(0, 80), lat: Number(q(prefix + "Lat")), lon: Number(q(prefix + "Lon")) });
  const from = stop("from"), to = stop("to"), day = q("day");
  if (!from.name || !to.name || ![from.lat, from.lon, to.lat, to.lon].every(Number.isFinite) || !ISO_DAY.test(day)) {
    json(res, 400, { error: "Podaj przystanki i dzień." });
    return;
  }
  try {
    json(res, 200, await pksFares.price({ from, to, day, time: q("time").slice(0, 5), line: q("line").slice(0, 10) }));
  } catch (error) {
    json(res, error.status === 429 || error.status === 403 ? 429 : 502, { error: error.message, price: null });
  }
}

// AI sightseeing plan of a saved trip's city (src/ai-planner.js): GET the last one, POST to propose a new one.
// GET /api/ai/style and PUT /api/ai/style read and save the traveller's preferences used for it.
// "Zapytaj" in the city exploration plan (src/city-ask.js): POST a question, get an answer and places to add.
// "Z lotniska do noclegu" → "Plan AI" (src/transfer-ai.js): the airport, the hotel or centre and the arrival time in,
// ways with steps, stops (with coordinates for the map), tickets and tips out.
// Parking przy lotnisku (dojazd autem): średnia cena za dni podróży, szacunek AI.
async function serveParkingAi(req, res, parkingAi) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
  if (!parkingAi?.enabled()) { json(res, 503, { error: "AI nie jest włączone na tym serwerze." }); return; }
  try {
    requireSameOrigin(req);
    json(res, 200, await parkingAi.estimate(req.user.id, await readJson(req, 8 * 1024)));
  } catch (error) {
    const status = error.expose ? error.status : [400, 403, 413].includes(error.statusCode) ? error.statusCode : 502;
    if (status === 502 && !error.expose) console.error("Airport parking AI failed:", error.message);
    json(res, status, { error: status === 502 && !error.expose ? "AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę." : error.message });
  }
}
// Budżet podróży: ceny transferu z lotniska i komunikacji na miejscu, szacunek AI (src/ride-costs-ai.js).
async function serveRideCostsAi(req, res, rideCostsAi) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
  if (!rideCostsAi?.enabled()) { json(res, 503, { error: "AI nie jest włączone na tym serwerze." }); return; }
  try {
    requireSameOrigin(req);
    json(res, 200, await rideCostsAi.estimate(req.user.id, await readJson(req, 8 * 1024)));
  } catch (error) {
    const status = error.expose ? error.status : [400, 403, 413].includes(error.statusCode) ? error.statusCode : 502;
    if (status === 502 && !error.expose) console.error("Ride costs AI failed:", error.message);
    json(res, status, { error: status === 502 && !error.expose ? "AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę." : error.message });
  }
}
// "O miejscu" bez artykułu w Wikipedii: krótki opis miejsca od AI (src/place-about-ai.js), zapisany dla następnych osób.
async function servePlaceAboutAi(req, res, describe) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
  if (!describe) { json(res, 503, { error: "AI nie jest włączone na tym serwerze." }); return; }
  try {
    requireSameOrigin(req);
    json(res, 200, await describe(placeOf(await readJson(req, 4 * 1024)), req.user.id));
  } catch (error) {
    const status = error.expose ? error.status : [400, 403, 413].includes(error.statusCode) ? error.statusCode : 502;
    if (status === 502 && !error.expose) console.error("Place description failed:", error.message);
    json(res, status, { error: status === 502 && !error.expose ? "AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę." : error.message });
  }
}
async function serveTransferAi(req, res, transferAi) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
  if (!transferAi?.enabled()) { json(res, 503, { error: "Plan AI nie jest włączony na tym serwerze." }); return; }
  try {
    requireSameOrigin(req);
    json(res, 200, await transferAi.plan(req.user.id, await readJson(req, 32 * 1024)));
  } catch (error) {
    const status = error.expose ? error.status : [400, 403, 413].includes(error.statusCode) ? error.statusCode : 502;
    if (status === 502 && !error.expose) console.error("Airport transfer AI failed:", error.message);
    json(res, status, { error: status === 502 && !error.expose ? "AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę." : error.message });
  }
}
// "Przygotowanie do wyjazdu" → "Propozycje AI" (src/packing-ai.js): POST the trip facts, get items to add.
async function servePackingAi(req, res, packingAi) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
  if (!packingAi?.enabled()) { json(res, 503, { error: "Propozycje AI nie są włączone na tym serwerze." }); return; }
  try {
    requireSameOrigin(req);
    json(res, 200, await packingAi.suggest(req.user.id, await readJson(req, 32 * 1024)));
  } catch (error) {
    const status = error.expose ? error.status : [400, 403, 413].includes(error.statusCode) ? error.statusCode : 502;
    if (status === 502) console.error("Packing suggestions failed:", error.message);
    json(res, status, { error: status === 502 ? "AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę." : error.message });
  }
}
async function serveCityAsk(req, res, cityAsk) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
  if (!cityAsk?.enabled()) { json(res, 503, { error: "Pytania do AI nie są włączone na tym serwerze." }); return; }
  try {
    requireSameOrigin(req);
    json(res, 200, await cityAsk.ask(req.user.id, await readJson(req, 48 * 1024)));
  } catch (error) {
    const status = error.expose ? error.status : [400, 403, 413].includes(error.statusCode) ? error.statusCode : 502;
    if (status === 502) console.error("City question failed:", error.message);
    json(res, status, { error: status === 502 ? "AI jest chwilowo niedostępne. Spróbuj ponownie za chwilę." : error.message });
  }
}

// The AI agent that writes the whole sightseeing plan of a city from the form (src/plan-agent.js): POST the form,
// get a proposal (days with places in order, ideas, tips). Nothing is saved here: the app applies it to the plan.
async function servePlanAgent(req, res, planAgent) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
  if (!planAgent?.enabled()) { json(res, 503, { error: "Agent AI nie jest włączony na tym serwerze." }); return; }
  try {
    requireSameOrigin(req);
    json(res, 200, { plan: await planAgent.generate(req.user.id, await readJson(req, 128 * 1024)) });
  } catch (error) {
    const status = error.expose ? error.status : [400, 403, 413].includes(error.statusCode) ? error.statusCode : 502;
    if (status === 502) console.error("Plan agent failed:", error.message);
    json(res, status, { error: status === 502 && !error.expose ? "Agent AI jest chwilowo niedostępny. Spróbuj ponownie za chwilę." : error.message });
  }
}

// Local exploring plans of a saved trip: GET ?trip=TID lists them, PUT /:id saves one (with the version it was made
// from), DELETE /:id removes it. Answers 503 code "not-migrated" until dbo.ExplorePlan exists.
async function serveExplorePlans(req, res, url, explorePlans, segments) {
  if (!explorePlans) { json(res, 503, { error: "Plany zwiedzania są niedostępne na tym serwerze.", code: "not-migrated" }); return; }
  try {
    if (segments.length === 2 && req.method === "GET") {
      json(res, 200, { plans: await explorePlans.list(req.user.id, url.searchParams.get("trip") || "") });
      return;
    }
    if (segments.length === 3 && req.method === "PUT") {
      requireSameOrigin(req);
      const body = await readJson(req, 256 * 1024);
      json(res, 200, { plan: await explorePlans.save(req.user.id, segments[2], String(body?.trip || ""), body?.plan, body?.version) });
      return;
    }
    if (segments.length === 3 && req.method === "DELETE") {
      requireSameOrigin(req);
      await explorePlans.remove(req.user.id, segments[2]);
      json(res, 200, { ok: true });
      return;
    }
    res.setHeader("Allow", segments.length === 2 ? "GET" : "PUT, DELETE");
    json(res, 405, { error: "Method not allowed." });
  } catch (error) {
    if (error.status && error.status < 600) { json(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
    console.error("Explore plan failed:", error.message);
    json(res, 500, { error: "Nie udało się zapisać planu. Spróbuj ponownie." });
  }
}

// The trip dashboard in one request: the destination (Wikipedia article: picture for the painted hero, country, time
// zone - stored 30 days, shared by everyone) and the summary of the traveller's sightseeing plans. Each part fails on
// its own: a missing part is null and the dashboard shows what it has.
async function serveTripDashboard(req, res, url, placeInfo, explorePlans) {
  const p = (k) => (url.searchParams.get(k) || "").trim();
  const trip = p("trip"), lat = Number(p("lat")), lon = Number(p("lon")), today = /^\d{4}-\d{2}-\d{2}$/.test(p("today")) ? p("today") : new Date().toISOString().slice(0, 10);
  const [about, plans] = await Promise.all([
    placeInfo && p("name") && Number.isFinite(lat) && Number.isFinite(lon) ? placeInfo({ name: p("name").slice(0, 100), lat, lon, lang: p("lang") === "en" ? "en" : "pl" }).catch(() => null) : null,
    explorePlans && /^[a-z0-9]{6,24}$/.test(trip) ? explorePlans.list(req.user.id, trip).catch(() => null) : null,
  ]);
  json(res, 200, {
    about: about?.found ? { title: about.title, image: about.image || null, url: about.url, country: about.facts?.country || null, timeZone: about.facts?.timeZone || null } : null,
    explore: plans ? summarizePlans(plans, today) : null,
  });
}

// My Trips in one request: the sightseeing line of every trip (one query for all plans) and the destination picture
// and country for trips the device has no picture for yet (`need`, at most 12, answers stored 30 days on the server).
async function serveTripsSummary(req, res, url, placeInfo, explorePlans) {
  const need = (url.searchParams.get("need") || "").split("~").slice(0, 12).map((x) => x.split("|")).filter((x) => x.length === 4 && /^[a-z0-9]{6,24}$/.test(x[0]) && x[1] && Number.isFinite(+x[2]) && Number.isFinite(+x[3]));
  const lang = url.searchParams.get("lang") === "en" ? "en" : "pl";
  const [plans, abouts] = await Promise.all([
    explorePlans ? explorePlans.listAll(req.user.id).catch(() => null) : null,
    Promise.all(need.map(([tid, name, lat, lon]) => (placeInfo ? placeInfo({ name: name.slice(0, 100), lat: +lat, lon: +lon, lang }).catch(() => null) : null).then((a) => [tid, a]))),
  ]);
  const explore = {};
  if (plans) { const by = new Map(); for (const p of plans) (by.get(p.trip) || by.set(p.trip, []).get(p.trip)).push(p); for (const [tid, list] of by) explore[tid] = aggregatePlans(list); }
  const art = {};
  for (const [tid, a] of abouts) if (a?.found) art[tid] = { image: a.image || null, country: a.facts?.country || null, timeZone: a.facts?.timeZone || null, url: a.url || null };
  json(res, 200, { explore: plans ? explore : null, art });
}

async function serveAiPlan(req, res, url, aiPlanner, segments, cityAsk = null, planAgent = null, aiAgents = null, pageAsk = null) {
  if (segments.length === 3 && segments[2] === "status" && req.method === "GET") {
    json(res, 200, { enabled: !!aiPlanner?.enabled(), ask: !!cityAsk?.enabled(), pageAsk: !!pageAsk?.enabled(), agent: !!planAgent?.enabled(), ...(aiAgents && { names: aiAgents.names() }) });
    return;
  }
  if (!aiPlanner) {
    json(res, 503, { error: "Plan od AI nie jest włączony na tym serwerze." });
    return;
  }
  try {
    if (segments.length === 3 && segments[2] === "style") {
      if (req.method === "GET") {
        json(res, 200, { style: await aiPlanner.styleOf(req.user.id) });
        return;
      }
      if (req.method === "PUT") {
        requireSameOrigin(req);
        const { style } = await readJson(req, 16 * 1024);
        json(res, 200, { style: await aiPlanner.saveStyle(req.user.id, style) });
        return;
      }
      res.setHeader("Allow", "GET, PUT");
      json(res, 405, { error: "Method not allowed." });
      return;
    }
    if (segments.length === 3 && segments[2] === "city-plan-fit") {
      if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
      requireSameOrigin(req);
      json(res, 200, await aiPlanner.fit(req.user.id, await readJson(req, 8 * 1024)));
      return;
    }
    if (segments.length === 3 && segments[2] === "city-plan") {
      if (req.method === "GET") {
        json(res, 200, { plan: await aiPlanner.saved(req.user.id, { tid: url.searchParams.get("tid") || "", city: url.searchParams.get("city") || "" }) });
        return;
      }
      if (req.method === "POST") {
        requireSameOrigin(req);
        json(res, 200, { plan: await aiPlanner.generate(req.user.id, await readJson(req, 32 * 1024)) });
        return;
      }
      res.setHeader("Allow", "GET, POST");
      json(res, 405, { error: "Method not allowed." });
      return;
    }
    json(res, 404, { error: "Not found." });
  } catch (error) {
    if (error.expose) {
      if (error.status >= 500) console.warn("AI plan failed:", error.message);
      json(res, error.status, { error: error.message });
      return;
    }
    // Anything else (the Claude API, the database) is logged here and not shown to the traveller.
    console.error("AI plan failed:", error.status || "", error.message);
    json(res, 502, { error: "Plan od AI jest chwilowo niedostępny. Spróbuj ponownie za chwilę." });
  }
}

// A signed-in user's own settings, such as the airports and airlines chosen on the destinations map.
async function servePreferences(req, res, auth) {
  if (req.method === "GET") {
    json(res, 200, { preferences: auth.getPreferences ? await auth.getPreferences(req.user.id) : {} });
    return;
  }
  if (req.method === "PUT") {
    requireSameOrigin(req);
    const { preferences = {} } = await readJson(req, 64 * 1024);
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
      json(res, 400, { error: "Nieprawidłowe ustawienia." });
      return;
    }
    await auth.savePreferences(req.user.id, preferences);
    json(res, 200, { saved: true });
    return;
  }
  res.setHeader("Allow", "GET, PUT");
  json(res, 405, { error: "Method not allowed." });
}

// extra: e.g. { sources: { RYANAIR: "started", WIZZ: "unavailable" } }, so the app knows which airline was really asked
// and does not count days as checked when one of them did not answer (paused after HTTP 429, switched off).
function respondToRun(res, result, extra = {}) {
  if (result === "unavailable") json(res, 503, { error: "Na tym serwerze nie działa pobieranie lotów.", ...extra });
  else if (result === "busy") json(res, 409, { error: "Loty są już pobierane.", ...extra });
  else json(res, 202, { started: true, ...extra });
}

async function serveDriving(res, url, drive) {
  const from = parsePoint(url.searchParams.get("from"));
  const to = parsePoint(url.searchParams.get("to"));
  if (!from || !to) {
    json(res, 400, { error: "Podaj współrzędne początku i celu." });
    return;
  }
  try {
    json(res, 200, { route: await drive(from, to) });
  } catch (error) {
    console.error("Driving route failed:", error.message);
    json(res, 502, { error: "Wyznaczanie trasy jest chwilowo niedostępne." });
  }
}

async function servePath(res, url, findPath) {
  const mode = url.searchParams.get("mode");
  const from = parsePoint(url.searchParams.get("from"));
  const to = parsePoint(url.searchParams.get("to"));
  if (!Object.hasOwn(PATH_URLS, mode || "") || !from || !to) {
    json(res, 400, { error: "Podaj rodzaj trasy oraz współrzędne początku i celu." });
    return;
  }
  try {
    json(res, 200, { points: await findPath(mode, from, to) });
  } catch (error) {
    console.error("Route path failed:", error.message);
    json(res, 502, { error: "Wyznaczanie trasy jest chwilowo niedostępne." });
  }
}

// to: up to 25 stops as lat,lon;lat,lon. Answers metres on foot, null where no path was found.
async function serveWalk(res, url, walkDistances) {
  const from = parsePoint(url.searchParams.get("from"));
  const targets = String(url.searchParams.get("to") || "").split(";").filter(Boolean).map(parsePoint);
  if (!from || !targets.length || targets.length > MAX_WALK_TARGETS || targets.some((p) => !p)) {
    json(res, 400, { error: `Podaj punkt startu i do ${MAX_WALK_TARGETS} przystanków.` });
    return;
  }
  try {
    json(res, 200, { meters: await walkDistances(from, targets) });
  } catch (error) {
    console.error("Walking distances failed:", error.message);
    json(res, 502, { error: "Wyznaczanie dojścia jest chwilowo niedostępne." });
  }
}

// A file's version: its size and modification time, the same pair as its ETag.
const fileVersion = (stats) => `${stats.size.toString(36)}-${Math.round(stats.mtimeMs).toString(36)}`;
const ASSET_REF = /\b(src|href)="(\/assets\/[^"?#]+\.(?:js|css))"/g;
/** The page with ?v=<version> on each of its own scripts and styles. A few dozen stat calls per page load, so an edited
 *  file gets a new address at once (also under `npm run dev`). */
function versionedPage(filePath, root, addCode = (html) => html) {
  const raw = addCode(fs.readFileSync(filePath, "utf8"));
  const body = Buffer.from(raw.replace(ASSET_REF, (all, attr, ref) => {
    try { return `${attr}="${ref}?v=${fileVersion(fs.statSync(path.resolve(root, `.${ref}`)))}"`; } catch { return all; }
  }));
  return { body, hash: crypto.createHash("sha1").update(body).digest("base64url").slice(0, 20) };
}

function serveStatic(res, pathname, root, search = "", partnerLinks = true) {
  if (Object.hasOwn(OLD_PAGES, pathname)) {
    res.writeHead(301, { Location: OLD_PAGES[pathname] + (search || "") });
    res.end();
    return;
  }
  const isLoginPage = pathname === "/login" || pathname === "/sso"; // /sso: a sign-in ticket from the Podavo group page
  // Welcome page for visitors who are not signed in (also at "/" for them, see the request handler).
  const isWelcomePage = pathname === "/welcome";
  const isPrivacyPage = pathname === "/privacy"; // privacy and cookies, open to everyone
  const isAdminPage = pathname === "/admin"; // only reached through the admin check in the request handler
  const isAppPage = APP_PAGES.has(pathname);
  // Trips on a TV, moved around with the remote (assets/app.tv.js), and the phone's page that signs the TV in.
  const isTvPage = pathname === "/tv" || pathname === "/tv/link";
  const isLoginAsset = pathname === "/assets/login.css" || pathname === "/assets/login.js" || pathname === "/assets/i18n.js";
  const isLogo = /^\/assets\/logo(-\d+)?\.png$/.test(pathname); // the app logo, in the sizes it is used
  // The app's fonts (assets/app.fonts.css); the version is in each name, so a file never changes under its address.
  const isFont = /^\/assets\/fonts\/[a-z0-9-]+\.woff2$/.test(pathname);
  // Bootstrap, Leaflet, Font Awesome, the map drawing libraries and others, served from here so the app opens without outside CDNs (a CDN
  // that did not answer left the page blank). The version is in the directory name, so these files never change either.
  const isVendor = /^\/assets\/vendor\/[a-z-]+-\d+\.\d+\.\d+\/(?:(?:css|images|webfonts)\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:css|js|png|woff2)$/i.test(pathname);
  // ON/WARD brand pack: logos, icons, banners, illustrations, tokens and PWA icons (not its guide or manifest notes)
  const isBrand = /^\/assets\/onward\/(logos|icons|banners|page-banners|decorations|illustrations|weather|map|png|css)\/[a-z0-9-]+\.(svg|png|webp|css)$/.test(pathname)
    || /^\/assets\/onward\/i18n\/(pl-PL|en-GB)\.json$/.test(pathname)
    || pathname === "/assets/email/header.jpg" // the picture in the e-mails (src/email-template.js)
    || pathname === "/assets/hero.svg" || pathname === "/assets/manifest.webmanifest";
  // The service worker must live at the site root to cover every page.
  const isServiceWorker = pathname === "/sw.js";
  // The Android app (built and signed by CI, copied into download/ at deploy time) for the "Install app" button.
  const isAndroidApp = pathname === ANDROID_APK_PATH;
  if (!isAppPage && !isLoginPage && !isWelcomePage && !isPrivacyPage && !isAdminPage && !isTvPage && !isServiceWorker && !isAndroidApp && !pathname.startsWith("/assets/")) {
    json(res, 404, { error: "Not found." });
    return;
  }
  if (pathname.startsWith("/assets/") && !isLoginAsset && !isLogo && !isBrand && !isFont && !isVendor && !pathname.startsWith("/assets/app.")) {
    json(res, 404, { error: "Not found." });
    return;
  }
  const requestedPath = isAppPage ? "/index.html" : isLoginPage ? "/login.html" : isWelcomePage ? "/welcome.html" : isPrivacyPage ? "/privacy.html" : isAdminPage ? "/admin.html" : isTvPage ? (pathname === "/tv" ? "/assets/app.tv.html" : "/assets/app.tvlink.html") : isServiceWorker ? "/assets/app.sw.js" : pathname;
  const filePath = path.resolve(root, `.${requestedPath}`);
  if (!filePath.startsWith(`${root}${path.sep}`)) {
    json(res, 403, { error: "Forbidden." });
    return;
  }
  if (!isLoginPage && !isAppPage && !isWelcomePage && !isPrivacyPage && !isAdminPage && !isAndroidApp && !filePath.startsWith(`${path.resolve(root, "assets")}${path.sep}`)) {
    json(res, 404, { error: "Not found." });
    return;
  }
  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) {
      json(res, 404, { error: "Not found." });
      return;
    }
    const ext = path.extname(filePath);
    // Pages name each script and style with its version (?v=…), so the browser keeps those files for good and opens
    // the app without asking the server about each of them first (≈50 requests on every start before).
    // Travelpayouts Drive runs other people's code, so sign-in (/login, /sso with its ticket) and /admin stay without it.
    // Neither do the pages of someone signed in (src/travelpayouts.js), so those two kinds of page depend on the cookie.
    const drivePage = isAppPage || isWelcomePage;
    const signedIn = drivePage && Boolean(res.req && readCookie(res.req, SESSION_COOKIE));
    const page = ext === ".html" ? versionedPage(filePath, root, drivePage ? (html) => (partnerLinks ? withDrive(html, signedIn) : html) : undefined) : null;
    // The browser keeps the file and only asks whether it changed (304), so reloads are quick but edits show at once.
    const etag = page ? `W/"${page.hash}"` : `W/"${fileVersion(stats)}"`;
    // A versioned script or style (?v= equal to the file's current version) never changes under that address.
    const versioned = isFont || isVendor || pathname.startsWith("/assets/") && new URLSearchParams(search).get("v") === fileVersion(stats);
    const base = {
      "Content-Type": MIME_TYPES.get(ext) || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      // One Podavo app: the Podavo group page (PODAVO_GROUP_URL) may show podavo.voyage inside itself (podavo.pl/voyage);
      // nobody else may frame it.
      ...(frameAncestors().length ? { "Content-Security-Policy": `frame-ancestors 'self' ${frameAncestors().join(" ")}` } : { "X-Frame-Options": "DENY" }),
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": versioned ? "public, max-age=31536000, immutable" : "no-cache",
      ETag: etag,
      // "/" is the welcome page or the app depending on the sign-in cookie, and so is the Travelpayouts code in the pages.
      Vary: drivePage ? "Accept-Encoding, Cookie" : "Accept-Encoding",
      ...(isAndroidApp ? { "Content-Disposition": 'attachment; filename="podavo-voyage.apk"', "Content-Length": stats.size } : {}),
    };
    if (res.req?.headers?.["if-none-match"] === etag) {
      res.writeHead(304, base);
      res.end();
      return;
    }
    if (page) {
      const send = (body, encoded) => { res.writeHead(200, { ...base, ...(encoded ? { "Content-Encoding": "gzip" } : {}), "Content-Length": body.length }); res.end(body); };
      if (!acceptsGzip(res.req)) { send(page.body, false); return; }
      const cacheKey = signedIn ? `${filePath}#signed-in` : filePath;
      const cached = gzipCache.get(cacheKey);
      if (cached && cached.etag === etag) { send(cached.body, true); return; }
      zlib.gzip(page.body, { level: 9 }, (zipError, body) => {
        if (zipError) { json(res, 500, { error: "Unable to serve the requested file." }); return; }
        gzipCache.set(cacheKey, { etag, body });
        send(body, true);
      });
      return;
    }
    const gzip = COMPRESSIBLE.has(ext) && stats.size > 1024 && acceptsGzip(res.req);
    // 10c: a file's compressed bytes are kept in memory until it changes, instead of gzipping app.js (750 KB) on every load.
    const packed = gzip && stats.size <= GZIP_CACHE_MAX_FILE ? gzipCache.get(filePath) : null;
    if (packed && packed.etag === etag) {
      res.writeHead(200, { ...base, "Content-Encoding": "gzip", "Content-Length": packed.body.length });
      res.end(packed.body);
      return;
    }
    if (gzip && stats.size <= GZIP_CACHE_MAX_FILE) {
      fs.readFile(filePath, (readError, raw) => {
        if (readError) { json(res, 500, { error: "Unable to serve the requested file." }); return; }
        zlib.gzip(raw, { level: 9 }, (zipError, body) => {
          if (zipError) { json(res, 500, { error: "Unable to serve the requested file." }); return; }
          gzipCache.set(filePath, { etag, body });
          res.writeHead(200, { ...base, "Content-Encoding": "gzip", "Content-Length": body.length });
          res.end(body);
        });
      });
      return;
    }
    res.writeHead(200, gzip ? { ...base, "Content-Encoding": "gzip" } : base);
    const streams = gzip ? [fs.createReadStream(filePath), zlib.createGzip({ level: 6 }), res] : [fs.createReadStream(filePath), res];
    pipeline(...streams).catch(() => {
      if (!res.headersSent) json(res, 500, { error: "Unable to serve the requested file." });
    });
  });
}

async function googleLogin(req, res, auth, url) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const baseUrl = process.env.APP_BASE_URL;
  if (!clientId || !clientSecret || !baseUrl) {
    json(res, 503, { error: "Logowanie przez Google nie jest skonfigurowane." });
    return;
  }
  const state = crypto.randomBytes(32).toString("base64url");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const app = url.searchParams.get("app");
  if (app !== null && !APP_CHALLENGE.test(app)) {
    json(res, 400, { error: "Nieprawidłowe żądanie logowania." });
    return;
  }
  const returnTo = app ? `${APP_STATE}${app}` : safeReturnTo(url.searchParams.get("returnTo"));
  await auth.saveOAuthState(state, verifier, returnTo);
  setOAuthCookie(res, state);

  const redirectUri = `${baseUrl.replace(/\/+$/, "")}/api/auth/google/callback`;
  const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorization.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    // In the app the person always picks the account, so nothing signs in without a tap.
    ...(app ? { prompt: "select_account" } : {}),
  }).toString();
  authRedirect(res, authorization.toString());
}

// The Android app signs in with Google in the phone's browser (Google refuses its sign-in page inside an app), so the
// APK needs no Google client id and no registered signing key. /api/auth/google?app=<challenge> starts it; at the end
// this page opens the app with a single-use code (accounts.js, createAppCode). The link names the app's package, so
// Android gives it to no other app. The button is for browsers that open an app only after a tap.
const APP_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const APP_STATE = "app:";
function returnToApp(req, res, challenge, values) {
  const link = `intent://signin?${new URLSearchParams({ ...values, c: challenge })}#Intent;scheme=pl.podavo.voyage;package=pl.podavo.voyage;end`;
  const english = /^\s*en\b/i.test(String(req.headers["accept-language"] || ""));
  const [lang, title, text, button] = english
    ? ["en", "Back to the app", "If the app does not open by itself, tap the button.", "Open podavo.voyage"]
    : ["pl", "Wracamy do aplikacji", "Jeśli aplikacja nie otworzy się sama, naciśnij przycisk.", "Otwórz podavo.voyage"];
  const nonce = crypto.randomBytes(16).toString("base64");
  const href = link.replace(/&/g, "&amp;");
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
  });
  res.end(`<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · podavo.voyage</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:12px;padding:24px;box-sizing:border-box;background:#F4F7FB;color:#14233D;font-family:system-ui,sans-serif;text-align:center}h1{margin:0;font-size:1.5rem}p{margin:0;color:#5A6B82}a{margin-top:8px;padding:14px 22px;border-radius:10px;background:#173B70;color:#fff;font-weight:700;text-decoration:none}</style></head>
<body><h1>${title}</h1><p>${text}</p><a id="open" href="${href}">${button}</a><script nonce="${nonce}">location.href = document.getElementById("open").href;</script></body></html>`);
}

async function googleCallback(req, res, auth, url) {
  const returnedState = url.searchParams.get("state");
  const known = constantTimeEqual(readCookie(req, OAUTH_COOKIE), returnedState);
  clearOAuthCookie(res);
  const state = known ? await auth.consumeOAuthState(returnedState) : null;
  const app = state?.returnTo?.startsWith(APP_STATE) ? state.returnTo.slice(APP_STATE.length) : null;
  const failed = () => (app ? returnToApp(req, res, app, { error: "google" }) : authRedirect(res, "/login", "?error=google_signin_failed"));
  const code = url.searchParams.get("code");
  if (!state || !code || url.searchParams.has("error")) return failed();
  try {
    const profile = await googleProfile(state, code);
    if (app) return returnToApp(req, res, app, { code: await auth.createAppCode(profile, app) });
    const result = await auth.signInWithGoogle(profile);
    setSessionCookie(res, result.session.token);
    authRedirect(res, safeReturnTo(state.returnTo));
  } catch (error) {
    if (!(error.statusCode < 500)) console.error("Google sign-in failed:", error.message);
    failed();
  }
}

/** Trades Google's code for the signed-in person: { subject, email, displayName }. */
async function googleProfile(state, code) {
  const baseUrl = process.env.APP_BASE_URL.replace(/\/+$/, "");
  const redirectUri = `${baseUrl}/api/auth/google/callback`;
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: state.codeVerifier,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!tokenResponse.ok) throw new AuthError("Nie udało się dokończyć logowania przez Google.", 401);
  const token = await tokenResponse.json();
  if (!token.access_token) throw new AuthError("Google zwróciło nieprawidłową odpowiedź.", 401);

  const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!profileResponse.ok) throw new AuthError("Nie udało się dokończyć logowania przez Google.", 401);
  const profile = await profileResponse.json();
  if (profile.email_verified !== true || !profile.sub || !profile.email) {
    throw new AuthError("Użyj konta Google ze zweryfikowanym adresem e-mail.", 401);
  }

  return { subject: profile.sub, email: profile.email, displayName: profile.name };
}

// A QR code as one SVG path, a unit square per dark module.
function qrPath(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  let d = "";
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return { size, d };
}

// Sign-in, the Podavo family way (accounts in podavo-mdm): an e-mail code first, an optional password, Google.
// The Android / iOS app gets the session as a token in the body (X-Auth-Mode: token) and sends it back as a bearer token.
async function handleAuth(req, res, url, auth, photos = null) {
  const route = url.pathname;
  const attempt = () => {
    if (takeAuthAttempt(req)) return true;
    json(res, 429, { error: "Zbyt wiele prób. Spróbuj ponownie za 15 minut." });
    return false;
  };
  const signedIn = (result, status = 200) => {
    setSessionCookie(res, result.session.token);
    const user = { ...result.user, canAdminister: isAppAdmin(result.user) };
    // The app keeps the session itself (secure storage) and sends it back as a bearer token.
    json(res, status, isNativeTokenRequest(req) ? { user, token: result.session.token } : { user });
  };
  const me = () => auth.resolveSession(readCookie(req, SESSION_COOKIE));
  if (route === "/api/auth/config" && req.method === "GET") {
    json(res, 200, {
      googleEnabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.APP_BASE_URL),
      // Android app: where its Google sign-in starts, in the phone's browser. On APP_BASE_URL, because Google comes back
      // there and the state cookie must be on the same address (the app itself may use the azurewebsites.net one).
      googleAppUrl: process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.APP_BASE_URL
        ? `${process.env.APP_BASE_URL.replace(/\/+$/, "")}/api/auth/google` : null,
      // The iOS app signs in natively and only needs ID tokens issued for a client id the server accepts.
      googleNativeEnabled: Boolean(process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_NATIVE_CLIENT_IDS?.trim()),
      emailEnabled: isEmailConfigured(),
      codeLogin: true,
      family: "podavo",
      groupUrl: podavoGroupUrl() || null,
    });
    return true;
  }
  if (route === "/api/auth/me" && req.method === "GET") {
    const user = await me();
    json(res, 200, { user: user && { ...user, canAdminister: isAppAdmin(user) } });
    return true;
  }
  // 1. "Send me a code": the main way in, and how a new account is made.
  if (route === "/api/auth/code" && req.method === "POST") {
    requireSameOrigin(req);
    if (!attempt()) return true;
    const sent = await auth.startEmailLogin(await readJson(req, MAX_AUTH_BODY_BYTES));
    json(res, 202, sent);
    return true;
  }
  // 2. The code from the e-mail: signs in (the first time it also creates the Podavo account).
  if (route === "/api/auth/verify" && req.method === "POST") {
    requireSameOrigin(req);
    if (!attempt()) return true;
    signedIn(await auth.verifyEmailLogin(await readJson(req, MAX_AUTH_BODY_BYTES)), 201);
    return true;
  }
  // Password, for accounts that set one.
  if (route === "/api/auth/login" && req.method === "POST") {
    requireSameOrigin(req);
    if (!attempt()) return true;
    signedIn(await auth.loginWithPassword(await readJson(req, MAX_AUTH_BODY_BYTES)));
    return true;
  }
  if (route === "/api/auth/password") {
    const user = await me();
    if (!user) { json(res, 401, { error: "Zaloguj się, aby kontynuować." }); return true; }
    if (req.method === "GET") { json(res, 200, await auth.passwordStatus(user)); return true; }
    requireSameOrigin(req);
    if (!attempt()) return true;
    const body = await readJson(req, MAX_AUTH_BODY_BYTES);
    if (req.method === "PUT") { json(res, 200, await auth.setPassword(user, body.password, body.currentPassword, readCookie(req, SESSION_COOKIE))); return true; }
    if (req.method === "DELETE") { json(res, 200, await auth.removePassword(user, body.currentPassword)); return true; }
    json(res, 405, { error: "Metoda niedozwolona." });
    return true;
  }
  if (route === "/api/auth/account/delete" && req.method === "POST") {
    requireSameOrigin(req);
    if (!attempt()) return true;
    await readJson(req, MAX_AUTH_BODY_BYTES);
    const user = await me();
    if (!user) { json(res, 401, { error: "Zaloguj się, aby kontynuować." }); return true; }
    await auth.startAccountDeletion(user);
    json(res, 200, { codeSent: true });
    return true;
  }
  if (route === "/api/auth/account/delete/confirm" && req.method === "POST") {
    requireSameOrigin(req);
    if (!attempt()) return true;
    const user = await me();
    if (!user) { json(res, 401, { error: "Zaloguj się, aby kontynuować." }); return true; }
    const { code } = await readJson(req, MAX_AUTH_BODY_BYTES);
    // The rows go with the account, so the photo files are listed first and deleted once the code was right.
    const files = photos ? await photos.filesOf(user.id) : [];
    await auth.confirmAccountDeletion(user, code);
    if (files.length) await photos.deleteFiles(files);
    clearSessionCookie(res);
    json(res, 200, { deleted: true });
    return true;
  }
  if (route === "/api/auth/logout" && req.method === "POST") {
    requireSameOrigin(req);
    await auth.revokeSession(readCookie(req, SESSION_COOKIE));
    clearSessionCookie(res);
    json(res, 200, { signedOut: true });
    return true;
  }
  // Single sign-on from the Podavo group page: /sso (the login page) posts the ticket it got in the URL fragment.
  if (route === "/api/auth/sso" && req.method === "POST") {
    // The page that posts this is served from whatever address the group page sent the browser to (TIDY_VOYAGE_URL),
    // which may differ from APP_BASE_URL (custom domain vs azurewebsites.net): accept this server's own host too.
    // No attempt limit: a ticket is 32 random bytes and works once, and the shared limit would lock out sign-ins.
    if (!isOwnOrigin(req)) requireSameOrigin(req);
    const { token } = await readJson(req, MAX_AUTH_BODY_BYTES);
    signedIn(await auth.acceptHandoff(token));
    return true;
  }
  // The way back to the group page (and Podavo Clean), signed in: a single-use ticket in the fragment, never in logs.
  if (route === "/api/auth/sso/clean" && req.method === "GET") {
    const group = podavoGroupUrl();
    if (!group) { json(res, 404, { error: "Strona Podavo nie jest skonfigurowana." }); return true; }
    const raw = url.searchParams.get("dalej") || "/";
    const next = raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\") ? raw : "/";
    const user = await me().catch(() => null);
    if (!user) { authRedirect(res, `${group}${next}`); return true; }
    const ticket = await auth.createHandoff(user, "clean");
    authRedirect(res, `${group}/sso#${new URLSearchParams({ t: ticket, dalej: next })}`);
    return true;
  }
  if (route === "/api/auth/google" && req.method === "GET") {
    await googleLogin(req, res, auth, url);
    return true;
  }
  // Android: the code the browser handed to the app after Google (returnToApp), with the app's own secret.
  if (route === "/api/auth/google/app" && req.method === "POST") {
    requireSameOrigin(req);
    if (!attempt()) return true;
    signedIn(await auth.signInWithAppCode(await readJson(req, MAX_AUTH_BODY_BYTES)));
    return true;
  }
  // A TV: it shows a code (and the same as a QR picture), a signed-in phone approves it at /tv/link, the TV gets its own session.
  if (route.startsWith("/api/auth/tv/") && req.method === "POST") {
    requireSameOrigin(req);
    const step = route.slice("/api/auth/tv/".length);
    if (step === "start" || step === "claim") {
      if (!takePublicRequest(req, `tv-${step}`)) { json(res, 429, { error: "Zbyt wiele zapytań. Odczekaj minutę." }); return true; }
      if (step === "start") {
        const made = await auth.startTvSignIn();
        // The address the TV itself opened: requireSameOrigin has checked it.
        const link = `${new URL(req.headers.origin).origin}/tv/link`;
        json(res, 201, { ...made, link, qr: qrPath(`${link}?code=${made.code}`) });
        return true;
      }
      const claimed = await auth.claimTvSignIn(await readJson(req, MAX_AUTH_BODY_BYTES));
      if (claimed.state === "ok") signedIn(claimed); else json(res, 200, { state: claimed.state });
      return true;
    }
    if (step === "approve") {
      const user = await me();
      if (!user) { json(res, 401, { error: "Zaloguj się, aby kontynuować." }); return true; }
      if (!attempt()) return true;
      json(res, 200, await auth.approveTvSignIn(user, (await readJson(req, MAX_AUTH_BODY_BYTES)).code));
      return true;
    }
  }
  // iOS: the phone's Google sign-in hands over an ID token, checked against Google's keys.
  if (route === "/api/auth/google/native" && req.method === "POST") {
    requireSameOrigin(req);
    if (!attempt()) return true;
    const { idToken } = await readJson(req, MAX_AUTH_BODY_BYTES);
    signedIn(await auth.signInWithGoogleToken(idToken));
    return true;
  }
  if (route === "/api/auth/google/callback" && req.method === "GET") {
    try {
      await googleCallback(req, res, auth, url);
    } catch (error) {
      console.error("Google sign-in failed:", error.message);
      clearOAuthCookie(res);
      authRedirect(res, "/login", "?error=google_signin_failed");
    }
    return true;
  }
  return false;
}

// Every visitor request ends here: it reads the database and never reaches an outside service.
async function serveSnapshot(req, res, prepared, key, maxAgeMs = Infinity) {
  const info = key ? await prepared?.info(key) : null;
  const unavailable = () => json(res, 503, { error: "Dane są chwilowo niedostępne." });
  if (!info || ageOf(info, Date.now()) > maxAgeMs) {
    unavailable();
    return;
  }
  const headersOf = (x) => ({ ETag: x.etag, "Cache-Control": "no-cache", "X-Fetched-At": new Date(x.fetchedAt).toISOString(), "X-Content-Type-Options": "nosniff" });
  if (req.headers["if-none-match"] === info.etag) {
    res.writeHead(304, headersOf(info));
    res.end();
    return;
  }
  const snapshot = await prepared.read(key, info);
  if (!snapshot) {
    unavailable();
    return;
  }
  res.writeHead(200, { ...headersOf(snapshot), "Content-Type": snapshot.type, "Content-Encoding": "gzip", "Content-Length": snapshot.body.length });
  res.end(snapshot.body);
}

async function serveTimetable(req, res, agency, timetables) {
  const feed = await timetables?.get(agency);
  if (!feed) {
    json(res, 503, { error: "Rozkład jest chwilowo niedostępny." });
    return;
  }
  const headers = { ETag: feed.etag, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" };
  if (req.headers["if-none-match"] === feed.etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, { ...headers, "Content-Type": "application/zip", "Content-Length": feed.buffer.length });
  res.end(feed.buffer);
}

function configuredAdmins() {
  return (process.env.ADMIN_EMAILS || "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
}

function isAppAdmin(user) {
  return Boolean(user && (user.isAdmin || configuredAdmins().includes(String(user.email).toLowerCase())));
}

// Settings an administrator set for everyone. Anyone may read them (the app needs them before sign-in); only an
// administrator changes them, and the change reaches every user the next time the app asks (within a minute).
// The Travelpayouts switch in /admin → Ustawienia ("partner", on unless an administrator turned it off). When the
// setting cannot be read soon, the page goes out without the code: it must neither wait nor ignore a switch set to off.
async function partnerLinksOn(sharedSettings) {
  if (!driveEnabled()) return false;
  if (!sharedSettings) return true;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, 1000, null); });
  const shared = await Promise.race([sharedSettings.get().catch(() => null), late]);
  clearTimeout(timer);
  return Boolean(shared) && shared.settings.partner !== false;
}

async function serveSharedSettings(req, res, sharedSettings) {
  if (req.method === "GET") {
    const shared = sharedSettings ? await sharedSettings.get() : { settings: {}, updatedAt: null, updatedBy: null };
    res.setHeader("Cache-Control", "no-cache");
    json(res, 200, req.user && isAppAdmin(req.user) ? shared : { settings: shared.settings, updatedAt: shared.updatedAt });
    return;
  }
  if (req.method !== "PUT") {
    res.setHeader("Allow", "GET, PUT");
    json(res, 405, { error: "Method not allowed." });
    return;
  }
  if (!isAppAdmin(req.user)) {
    json(res, 403, { error: "Ustawienia dla wszystkich zmienia tylko administrator." });
    return;
  }
  if (!sharedSettings) {
    json(res, 503, { error: "Wspólne ustawienia nie są skonfigurowane na tym serwerze." });
    return;
  }
  requireSameOrigin(req);
  const { settings } = await readJson(req);
  json(res, 200, await sharedSettings.set(settings, req.user));
}

// The admin page's list of people and their administrator rights.
/** This app's public address (APP_BASE_URL), for "przez internet"; empty when it is not https. */
function publicOrigin() {
  try {
    const u = new URL(process.env.APP_BASE_URL || process.env.APP_URL || "");
    return u.protocol === "https:" ? u.origin : "";
  } catch {
    return "";
  }
}

async function servePerf(req, res, segments, perf) {
  if (!isAppAdmin(req.user)) {
    json(res, 403, { error: "Ta część jest tylko dla administratorów." });
    return;
  }
  if (!perf) {
    json(res, 503, { error: "Test wydajności nie jest dostępny na tym serwerze." });
    return;
  }
  const action = segments[3] || "";
  if (req.method === "GET" && !action) {
    json(res, 200, {
      current: perf.status(),
      history: await perf.history(),
      profiles: PERF_PROFILES,
      limits: { users: PERF_MAX_USERS, seconds: PERF_MAX_SECONDS },
      targets: { local: true, public: !!publicOrigin() },
    });
    return;
  }
  if (req.method === "POST" && (action === "start" || action === "stop")) {
    requireSameOrigin(req);
    if (action === "stop") {
      json(res, 200, { stopped: perf.stop() });
      return;
    }
    const opts = readPerfOptions(await readJson(req));
    const base = opts.target === "public" ? publicOrigin() : `http://127.0.0.1:${req.socket.localPort}`;
    const token = readCookie(req, SESSION_COOKIE);
    try {
      json(res, 202, perf.start(opts, { base, cookie: token ? `${SESSION_COOKIE}=${encodeURIComponent(token)}` : undefined, by: req.user.displayName || req.user.email }));
    } catch (error) {
      json(res, error.status || 500, { error: error.message });
    }
    return;
  }
  res.setHeader("Allow", "GET, POST");
  json(res, 405, { error: "Method not allowed." });
}

async function serveAdminUsers(req, res, url, segments, adminUsers) {
  if (!isAppAdmin(req.user)) {
    json(res, 403, { error: "Ta część jest tylko dla administratorów." });
    return;
  }
  if (!adminUsers) {
    json(res, 503, { error: "Lista użytkowników nie jest dostępna na tym serwerze." });
    return;
  }
  const fromConfig = new Set(configuredAdmins());
  const mark = (user) => ({ ...user, isAdmin: user.isAdmin || fromConfig.has(String(user.email).toLowerCase()), fromConfig: fromConfig.has(String(user.email).toLowerCase()) });
  if (segments.length === 3 && req.method === "GET") {
    const result = await adminUsers.list({ query: url.searchParams.get("q") || "", limit: url.searchParams.get("limit") || 100 });
    json(res, 200, { ...result, users: result.users.map(mark), me: req.user.id });
    return;
  }
  if (segments.length === 4 && req.method === "PUT") {
    requireSameOrigin(req);
    const userId = segments[3];
    if (!ADMIN_USER_ID.test(userId)) {
      json(res, 400, { error: "Nieprawidłowy identyfikator użytkownika." });
      return;
    }
    const { isAdmin } = await readJson(req);
    if (typeof isAdmin !== "boolean") {
      json(res, 400, { error: "Podaj, czy osoba ma być administratorem." });
      return;
    }
    if (!isAdmin && userId.toLowerCase() === String(req.user.id).toLowerCase()) {
      json(res, 409, { error: "Nie możesz odebrać uprawnień samemu sobie. Poproś o to innego administratora." });
      return;
    }
    const updated = await adminUsers.setAdmin(userId, isAdmin);
    if (!updated) {
      json(res, 404, { error: "Nie ma takiego użytkownika." });
      return;
    }
    json(res, 200, { user: mark(updated) });
    return;
  }
  res.setHeader("Allow", segments.length === 3 ? "GET" : "PUT");
  json(res, 405, { error: "Method not allowed." });
}

// Paid plans, payments, the model connection and the infrastructure report (src/plans.js, src/payments.js,
// src/llm-settings.js, src/infra.js). Everything under /api/admin/… is for administrators only.
const methodNotAllowed = (res, allow) => { res.setHeader("Allow", allow); json(res, 405, { error: "Method not allowed." }); };
function planError(res, error) {
  if (error?.name !== "PlanError") throw error;
  json(res, error.statusCode || 400, { error: error.message, ...(error.plan && { plan: error.plan }) });
}
// What answers now, for "Połączenie z modelem": the model, else the Foundry agent from "Agenci AI", else nothing.
function activeModel(llm, aiAgents) {
  if (llm?.enabled?.()) return { provider: llm.provider?.() || "none", label: llm.label?.() || "-", model: llm.model() };
  const shared = aiAgents?.fallback?.();
  if (shared) return { provider: "foundry-agent", label: shared.label, model: shared.model };
  return { provider: llm?.provider?.() || "none", label: llm?.label?.() || "-", model: "" };
}

async function servePlans(req, res, url, segments, { plans, payments, llmSettings, llm, infra, aiAgents, agentFeatures }) {
  const [, area, what, extra] = segments;
  try {
    if (area === "plan" && segments.length === 2) {
      if (req.method !== "GET") return methodNotAllowed(res, "GET");
      json(res, 200, { plan: await plans.summary(req.user), payments: Boolean((await payments?.status())?.configured) });
      return;
    }
    if (area === "payments" && segments.length === 2) {
      if (req.method !== "POST") return methodNotAllowed(res, "POST");
      requireSameOrigin(req);
      if (!takePublicRequest(req, "payments")) { json(res, 429, { error: "Za dużo prób. Spróbuj za minutę." }); return; }
      const body = await readJson(req);
      json(res, 200, await payments.start(req.user, body, { ip: clientAddress(req), origin: requestOrigin(req) }));
      return;
    }
    if (area === "payments" && segments.length === 3) {
      if (req.method !== "GET") return methodNotAllowed(res, "GET");
      json(res, 200, { payment: await payments.read(what, req.user, isAppAdmin(req.user)), plan: await plans.summary(req.user) });
      return;
    }
    // ----- administrators -----
    if (!isAppAdmin(req.user)) { json(res, 403, { error: "Ta część jest tylko dla administratorów." }); return; }
    const write = req.method === "PUT" || req.method === "POST";
    if (write) requireSameOrigin(req);
    if (what === "pricing" && segments.length === 3) {
      if (req.method === "GET") json(res, 200, { pricing: await plans.readPricing() });
      else if (req.method === "PUT") { const body = await readJson(req); json(res, 200, { pricing: await plans.savePricing(body.pricing ?? body, req.user) }); }
      else methodNotAllowed(res, "GET, PUT");
      return;
    }
    if (what === "user-limit" && segments.length === 3) {
      if (req.method === "GET") json(res, 200, await plans.userLimitState());
      else if (req.method === "PUT") { const { limit } = await readJson(req); json(res, 200, await plans.setUserLimit(limit, req.user)); }
      else methodNotAllowed(res, "GET, PUT");
      return;
    }
    if (what === "payu" && segments.length === 3) {
      if (!payments) { json(res, 503, { error: "Płatności nie są dostępne na tym serwerze." }); return; }
      if (req.method === "GET") json(res, 200, await payments.status());
      else if (req.method === "PUT") json(res, 200, await payments.saveConfig(await readJson(req), req.user));
      else methodNotAllowed(res, "GET, PUT");
      return;
    }
    if (what === "payments" && segments.length === 3) {
      if (req.method !== "GET") return methodNotAllowed(res, "GET");
      json(res, 200, await payments.list({ limit: url.searchParams.get("limit") || 200 }));
      return;
    }
    if (what === "llm" && segments.length === 3) {
      if (!llmSettings) { json(res, 503, { error: "Ustawienia AI nie są dostępne na tym serwerze." }); return; }
      if (req.method === "GET") json(res, 200, { llm: llmSettings.view(), active: activeModel(llm, aiAgents) });
      else if (req.method === "PUT") { const saved = await llmSettings.set(await readJson(req), req.user); json(res, 200, { llm: saved, active: activeModel(llm, aiAgents) }); }
      else methodNotAllowed(res, "GET, PUT");
      return;
    }
    if (what === "llm" && extra === "test" && segments.length === 4) {
      if (req.method !== "POST") return methodNotAllowed(res, "POST");
      const shared = !llm?.enabled() ? aiAgents?.fallback?.() : null;
      if (!llm?.enabled() && !shared) { json(res, 409, { error: "Model nie jest skonfigurowany. Ustaw dostawcę poniżej albo agenta Foundry w „Agenci AI”." }); return; }
      if (shared) {
        const started = Date.now();
        try {
          const answer = await aiAgents.askShared({ name: "connection_test", system: "Answer with JSON only.", user: "Reply with ok=true and the word 'Podavo' in word.", timeoutMs: 60000,
            schema: { type: "object", properties: { ok: { type: "boolean" }, word: { type: "string" } }, required: ["ok", "word"], additionalProperties: false } });
          json(res, 200, { ok: answer?.ok === true, ms: Date.now() - started, provider: shared.label, model: shared.model });
        } catch (error) {
          json(res, 200, { ok: false, ms: Date.now() - started, provider: shared.label, model: shared.model, error: String(error.message || error).slice(0, 300) });
        }
        return;
      }
      const started = Date.now();
      try {
        const answer = await llm.askJson({ name: "connection_test", system: "Answer with JSON only.", user: "Reply with ok=true and the word 'Podavo' in word.", maxTokens: 200, effort: "low", timeoutMs: 30000,
          schema: { type: "object", properties: { ok: { type: "boolean" }, word: { type: "string" } }, required: ["ok", "word"], additionalProperties: false } });
        json(res, 200, { ok: answer?.ok === true, ms: Date.now() - started, provider: llm.label(), model: llm.model() });
      } catch (error) {
        json(res, 200, { ok: false, ms: Date.now() - started, provider: llm.label(), model: llm.model(), error: String(error.message || error).slice(0, 300) });
      }
      return;
    }
    if (what === "ai-agents" && segments.length === 3) {
      if (!aiAgents) { json(res, 503, { error: "Agenci AI nie są dostępni na tym serwerze." }); return; }
      if (req.method === "GET") json(res, 200, { ...aiAgents.report(llm), model: { label: llm?.label?.() || "-", model: llm?.enabled?.() ? llm.model() : "", enabled: Boolean(llm?.enabled?.()) } });
      else if (req.method === "PUT") { const body = await readJson(req, 32 * 1024); await aiAgents.set(body.agents, req.user, body.foundry); json(res, 200, aiAgents.report(llm)); }
      else methodNotAllowed(res, "GET, PUT");
      return;
    }
    if (what === "ai-agents" && extra === "test" && segments.length === 4) {
      if (req.method !== "POST") return methodNotAllowed(res, "POST");
      if (!aiAgents) { json(res, 503, { error: "Agenci AI nie są dostępni na tym serwerze." }); return; }
      if (!takePublicRequest(req, "ai-test")) { json(res, 429, { error: "Za dużo sprawdzeń. Spróbuj za minutę." }); return; }
      const { agent } = await readJson(req);
      json(res, 200, await aiAgents.test(String(agent || ""), { ...agentFeatures, llm }));
      return;
    }
    if (what === "infra" && segments.length === 3) {
      if (req.method !== "GET") return methodNotAllowed(res, "GET");
      if (!infra) { json(res, 503, { error: "Analiza infrastruktury nie jest dostępna na tym serwerze." }); return; }
      json(res, 200, await infra.report());
      return;
    }
    json(res, 404, { error: "Not found." });
  } catch (error) {
    planError(res, error);
  }
}
function requestOrigin(req) {
  if (process.env.APP_BASE_URL) return new URL(process.env.APP_BASE_URL).origin;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || (req.socket.encrypted ? "https" : "http");
  return `${proto}://${req.headers.host}`;
}

// The saved key is never sent back: an administrator can replace it but not read it.
async function servePlkKey(req, res, plk) {
  if (!isAppAdmin(req.user)) {
    json(res, 403, { error: "Klucz może zmienić tylko administrator." });
    return;
  }
  if (!plk) {
    json(res, 503, { error: "Pociągi nie są skonfigurowane na tym serwerze." });
    return;
  }
  if (req.method === "GET") {
    json(res, 200, await plk.status());
    return;
  }
  if (req.method !== "PUT") {
    res.setHeader("Allow", "GET, PUT");
    json(res, 405, { error: "Method not allowed." });
    return;
  }
  requireSameOrigin(req);
  const { key } = await readJson(req);
  const value = typeof key === "string" ? key.trim() : "";
  if (!value || value.length > PLK_KEY_MAX_LENGTH) {
    json(res, 400, { error: "Wklej klucz API PKP PLK." });
    return;
  }
  try {
    if (await plk.setKey(value)) json(res, 200, { saved: true });
    else json(res, 422, { error: "PKP PLK odrzuciło ten klucz. Sprawdź, czy jest poprawny." });
  } catch (error) {
    console.error("Rail key could not be saved:", error.message);
    json(res, 502, { error: "Nie udało się sprawdzić ani zapisać klucza. Spróbuj ponownie." });
  }
}

async function proxyGtfsSource(res, url, fetchSource = fetch) {
  const sourceValue = url.searchParams.get("url");
  if (!sourceValue || sourceValue.length > 2048) {
    json(res, 400, { error: "A valid GTFS source URL is required." });
    return;
  }
  let source;
  try {
    source = new URL(sourceValue);
  } catch {
    json(res, 400, { error: "A valid GTFS source URL is required." });
    return;
  }
  const allowedPaths = GTFS_SOURCE_PATHS.get(source.hostname.toLowerCase());
  if (source.protocol !== "https:" || source.username || source.password || !allowedPaths?.has(source.pathname)) {
    json(res, 403, { error: "This GTFS source is not allowed." });
    return;
  }
  source.hash = "";
  const upstream = await fetchSource(source, {
    headers: { Accept: "application/octet-stream, application/zip" },
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  if (!upstream.ok) {
    json(res, 502, { error: `GTFS source returned HTTP ${upstream.status}.` });
    return;
  }
  const contentLength = Number(upstream.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_FEED_BYTES) {
    json(res, 413, { error: "GTFS source exceeds the 50 MB limit." });
    return;
  }
  const bytes = Buffer.from(await upstream.arrayBuffer());
  if (bytes.length === 0) {
    json(res, 502, { error: "GTFS source returned an empty response." });
    return;
  }
  if (bytes.length > MAX_FEED_BYTES) {
    json(res, 413, { error: "GTFS source exceeds the 50 MB limit." });
    return;
  }
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": bytes.length,
    "Cache-Control": "private, max-age=60",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(bytes);
}

// Przekazuje zapytanie do serwera FastAPI (API_UPSTREAM, domyślnie http://127.0.0.1:8000) razem z ciasteczkiem sesji.
// Bez działającego FastAPI odpowiada jasnym komunikatem zamiast 404.
// Upload-Offset: zdjęcia z podróży wysyłane są kawałkami i FastAPI sprawdza, od którego bajtu jest dany kawałek.
const FORWARD_HEADERS = ["cookie", "content-type", "accept", "accept-language", "origin", "authorization", "user-agent", "upload-offset"];
const PHOTO_CHUNK_BYTES = 4 * 1024 * 1024; // photo_chunk_bytes w api/app/config.py
/** Returns { status, sent, answer } (the bodies as buffers), or null when FastAPI did not answer. */
async function forwardToApi(req, res, url, fetchSource = fetch, maxBody = 64 * 1024) {
  const upstream = (process.env.API_UPSTREAM || "http://127.0.0.1:8000").replace(/\/+$/, "");
  const headers = {};
  for (const name of FORWARD_HEADERS) if (req.headers[name]) headers[name] = req.headers[name];
  // FastAPI knows only APP_BASE_URL. A page this server itself served at its other address (azurewebsites.net, shown at
  // podavo.pl/voyage) is same-origin too, as in requireSameOrigin; any other origin goes on unchanged and is refused.
  if (process.env.APP_BASE_URL && isOwnOrigin(req)) headers.origin = new URL(process.env.APP_BASE_URL).origin;
  headers["x-forwarded-for"] = clientAddress(req);
  const body = ["GET", "HEAD"].includes(req.method) ? undefined : await readBody(req, maxBody);
  let answer;
  try {
    answer = await fetchSource(upstream + url.pathname + url.search, { method: req.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(15000) });
  } catch {
    json(res, 503, { error: "Udostępnianie i zdjęcia z podróży wymagają serwera API (FastAPI). Uruchom aplikację poleceniem: npm run dev:all", code: "api-offline" });
    return null;
  }
  const bytes = Buffer.from(await answer.arrayBuffer());
  res.writeHead(answer.status, {
    "Content-Type": answer.headers.get("content-type") || "application/json; charset=utf-8",
    "Content-Length": bytes.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(bytes);
  return { status: answer.status, sent: body, answer: bytes };
}

/** After FastAPI added a registered person to a trip: tell them (e-mail and push, src/trip-invites.js). The share was already answered. */
async function tellSharedTrip(req, tid, forwarded, auth, tripInvites) {
  const { member } = JSON.parse(forwarded.answer.toString("utf8"));
  const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE));
  const sent = JSON.parse(forwarded.sent.toString("utf8"));
  if (sent.quiet === true) return; // only the location choice of a waiting invitation was changed
  if (user) await tripInvites.notifyShared(user, tid, member, sent.lang, publicBaseUrl(req));
}

/** After FastAPI saved a person's answer to an invitation: a push to the organiser. */
async function tellAnswer(req, ownerId, tid, forwarded, auth, tripInvites) {
  const { status } = JSON.parse(forwarded.answer.toString("utf8"));
  const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE));
  if (user) await tripInvites.notifyAnswer(user, ownerId, tid, status === "accepted");
}

/** After FastAPI accepted something about a person's location: keep or delete its history (src/trip-trail.js).
 *  segments: api, trips, owner, trip, location | location-sharing | members, [person]. */
async function followLocation(req, segments, forwarded, auth, tripTrail) {
  const [, , ownerId, tid, what, personId] = segments;
  const body = (bytes) => { try { return JSON.parse(bytes.toString("utf8")); } catch { return null; } };
  const position = req.method === "PUT" && what === "location" && segments.length === 5;
  const switched = req.method === "PUT" && what === "location-sharing" && segments.length === 5;
  if (req.method === "DELETE" && what === "members" && segments.length === 6) { await tripTrail.forget(personId, ownerId, tid); return; }
  if (!(position && body(forwarded.sent)?.history === true) && !(switched && body(forwarded.answer)?.sharing === false)) return;
  const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE));
  if (!user) return;
  if (position) await tripTrail.record(user.id, ownerId, tid, body(forwarded.sent));
  else await tripTrail.forget(user.id, ownerId, tid);
}

// /api/admin/email: whether the server can send e-mail (GET) and a test message to the signed-in administrator (POST …/test).
const emailTests = new Map(); // administrator → when they last sent a test
async function serveAdminEmail(req, res, segments, auth) {
  if (!isAppAdmin(req.user)) { json(res, 403, { error: "Ta część jest tylko dla administratorów." }); return; }
  if (req.method === "GET" && segments.length === 3) { json(res, 200, emailStatus()); return; }
  if (req.method !== "POST" || segments[3] !== "test") { json(res, 405, { error: "Method not allowed." }); return; }
  requireSameOrigin(req);
  if (Date.now() - (emailTests.get(req.user.id) || 0) < 20000) { json(res, 429, { error: "Poczekaj chwilę przed kolejnym testem." }); return; }
  emailTests.set(req.user.id, Date.now());
  try {
    await auth.sendNotice({ to: req.user.email, subject: "Testowy e-mail - podavo.voyage", ...brandedEmail({ baseUrl: publicBaseUrl(req), title: "E-maile działają", preheader: "Wiadomość testowa z panelu administratora.",
      paragraphs: ["To wiadomość testowa z panelu administratora podavo.voyage. Tak samo wychodzą zaproszenia do podróży, kody i alerty cenowe."] }) });
    json(res, 200, { sentTo: req.user.email });
  } catch (error) {
    console.error("Test e-mail failed:", error.message);
    json(res, 502, { error: `Nie udało się wysłać: ${error.message}` });
  }
}

async function serveTour(res, url, tour) {
  const mode = url.searchParams.get("mode");
  const points = parsePoints(url.searchParams.get("pts"));
  if (!Object.hasOwn(PATH_URLS, mode || "") || !points) {
    json(res, 400, { error: "Podaj rodzaj trasy (pieszo lub autem) i od 2 do 26 punktów." });
    return;
  }
  try {
    const result = await tour(mode, points);
    if (!result) { json(res, 404, { error: "Nie znaleźliśmy trasy między tymi miejscami." }); return; }
    json(res, 200, result);
  } catch (error) {
    console.error("Tour route failed:", error.message);
    json(res, 502, { error: "Wyznaczanie trasy jest chwilowo niedostępne." });
  }
}

/** The address people open the app at, for links that leave it (invitations). */
function publicBaseUrl(req) {
  return (process.env.APP_BASE_URL || `http://${req.headers.host}`).replace(/\/+$/, "");
}

// /api/trip-invites: people to share a trip with (?q= while typing) and invitations for people without an account.
async function serveTripInvites(req, res, url, segments, tripInvites) {
  if (!tripInvites) { json(res, 503, { error: "Zaproszenia są niedostępne na tym serwerze.", code: "invites-off" }); return; }
  try {
    if (req.method === "GET" && segments.length === 3 && segments[2] === "people") { json(res, 200, await tripInvites.people(req.user, url.searchParams.get("q"))); return; }
    if (req.method === "GET" && segments.length === 2) { json(res, 200, await tripInvites.list(req.user, url.searchParams.get("tid"), publicBaseUrl(req))); return; }
    requireSameOrigin(req);
    if (req.method === "POST" && segments.length === 2) { json(res, 201, await tripInvites.create(req.user, await readJson(req, 4 * 1024), publicBaseUrl(req))); return; }
    if (req.method === "PUT" && segments.length === 3) { json(res, 200, await tripInvites.setLocation(req.user, segments[2], (await readJson(req, 1024)).withLocation === true)); return; }
    if (req.method === "DELETE" && segments.length === 3) { json(res, 200, await tripInvites.cancel(req.user, segments[2])); return; }
    json(res, 405, { error: "Method not allowed." });
  } catch (error) {
    if (!error.statusCode) throw error;
    json(res, error.statusCode, { error: error.message, ...(error.code ? { code: error.code } : {}) });
  }
}

// /api/trip-trail?owner=&tid=&user=: where a participant has been; /api/trip-trail/sharing: the trips on which I show my
// location; DELETE: my whole history.
async function serveTripTrail(req, res, url, segments, tripTrail) {
  if (!tripTrail) { json(res, 503, { error: "Historia lokalizacji jest niedostępna na tym serwerze.", code: "trail-off" }); return; }
  const q = url.searchParams;
  try {
    if (req.method === "GET" && segments.length === 3 && segments[2] === "sharing") { json(res, 200, await tripTrail.sharing(req.user)); return; }
    if (req.method === "GET" && segments.length === 2) { json(res, 200, await tripTrail.read(req.user, q.get("owner"), q.get("tid"), q.get("user"))); return; }
    if (req.method === "DELETE" && segments.length === 2) { requireSameOrigin(req); json(res, 200, await tripTrail.forgetAll(req.user)); return; }
    json(res, 405, { error: "Method not allowed." });
  } catch (error) {
    if (!error.statusCode) throw error;
    json(res, error.statusCode, { error: error.message, ...(error.code ? { code: error.code } : {}) });
  }
}

// /invite/<token>: the page behind an invitation link. Opening it changes nothing; the button (POST) adds the trip.
async function serveInvitePage(req, res, token, auth, tripInvites) {
  const post = req.method === "POST";
  if (!post && req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, POST"); json(res, 405, { error: "Method not allowed." }); return; }
  const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE)).catch(() => null);
  if (post) {
    requireSameOrigin(req);
    if (!user) { authRedirect(res, `/login?returnTo=${encodeURIComponent(`/invite/${token}`)}`); return; }
  }
  const view = !tripInvites ? { state: "gone" } : post ? await tripInvites.accept(token, user) : await tripInvites.view(token, user);
  if (view.state === "member") { authRedirect(res, `/trip?id=${encodeURIComponent(view.tid)}`); return; }
  const lang = /^\s*pl\b/i.test(req.headers["accept-language"] || "pl") ? "pl" : "en";
  const body = Buffer.from(invitePage(view, lang));
  const frames = frameAncestors();
  res.writeHead(view.state === "gone" ? 404 : 200, {
    "Content-Type": "text/html; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin", Vary: "Cookie, Accept-Language",
    "Content-Security-Policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors ${frames.length ? `'self' ${frames.join(" ")}` : "'none'"}`,
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

/** The app's shared model for features without their own agent card: the model set in Admin → AI → Połączenie,
 *  or, when none is set, the shared Foundry agent (the first agent card with a Foundry agent). */
function sharedModel(llm, aiAgents) {
  const viaAgent = () => !llm?.enabled?.() && !!aiAgents?.fallback?.();
  return {
    enabled: () => !!(llm?.enabled?.() || aiAgents?.fallback?.()),
    askJson: (ask) => (viaAgent() ? aiAgents.askShared(ask) : llm.askJson(ask)),
  };
}

function createServer({ database, auth, fetchSource = fetch, geocode = createGeocoder({ fetchSource }), suggestStreets = createStreetSuggester({ fetchSource }), timetables = null, snapshots = null, plk = null, flights = null, collector = null, drive = createDrivingRouter({ fetchSource }), findPath = createPathRouter({ fetchSource }), tour = createTourRouter({ fetchSource }), walkDistances = createWalkTable({ fetchSource }), alerts = null, fareRates = createRates({ fetchSource }), wizz = null, pksFares = createPksFares({ fetchSource }), tripWeather = createTripWeather({ fetchSource, reverseName: typeof geocode?.reverse === "function" ? async (lat, lon) => (await geocode.reverse(lat, lon))?.locality || null : null }), transfers = null, cityTransit = null, ryanair = null, duffel = null, hotels = createHotels({ fetchSource }), aiPlanner = null, explorePlans = null, dayPlanner = null, placeCatalog = null, push = null, knowledge = createKnowledge({ fetchSource }), nearbyPlaces = createNearby({ fetchSource }), cityAttractions = createAttractions({ fetchSource }), cityAsk = null, pageAskOf = null, packingAi = null, transferAi = null, parkingAi = null, placeAboutAi = null, rideCostsAi = null, planAgent = null, sharedSettings = null, adminUsers = null, plans = null, payments = null, llmSettings = null, llm = null, infra = null, aiAgents = null, photos = null, perf = null, tripInvites = null, tripTrail = null, staticRoot = ROOT }) {
  if (perf) isPerfTraffic = (header) => perf.isPerfRequest(header);
  // Database first: geocoding, driving routes, paths, walking times, weather, hotel and PKS prices are read from the
  // stored answers and only asked from the outside service when nothing fresh is stored.
  const keep = createStoredAnswers(snapshots);
  const prepared = snapshots && createSnapshotCache(snapshots);
  const DAY_MS = 86400000;
  const reverseGeocode = typeof geocode?.reverse === "function" ? geocode.reverse : null;
  geocode = keep.wrap("geo", 30 * DAY_MS, geocode, (q, o) => [String(q || "").trim().toLowerCase(), !!o?.world], (v) => !!v?.places?.length);
  drive = keep.wrap("drive", 30 * DAY_MS, drive, (a, b) => [a, b]);
  findPath = keep.wrap("path", 30 * DAY_MS, findPath, (m, a, b) => [m, a, b], (v) => Array.isArray(v) && v.length > 1);
  tour = keep.wrap("tour3", 30 * DAY_MS, tour, (m, pts) => [m, pts], (v) => Array.isArray(v?.points) && v.points.length > 1);
  walkDistances = keep.wrap("walk", 30 * DAY_MS, walkDistances, (a, t) => [a, t], (v) => Array.isArray(v) && v.length > 0);
  if (tripWeather?.forecast) tripWeather = { ...tripWeather, forecast: keep.wrap("wx", 3 * 3600000, tripWeather.forecast.bind(tripWeather), (q) => [Number(q?.lat).toFixed(2), Number(q?.lon).toFixed(2), q?.from, q?.to], (v) => !!v?.days?.length) };
  if (hotels?.search) hotels = { ...hotels, search: keep.wrap("hotel", 6 * 3600000, hotels.search.bind(hotels), (q) => [q], (v) => v?.configured !== false && !v?.sandbox && Array.isArray(v?.hotels) && v.hotels.length > 0) };
  if (pksFares?.price) pksFares = { ...pksFares, price: keep.wrap("pksp", 30 * DAY_MS, pksFares.price.bind(pksFares), (q) => [q], (v) => v?.price != null) };
  const eurRate = keep.wrap("fx", 12 * 3600000, async (code) => { const v = await fareRates(10000, code); return v ? v / 10000 : null; }, (code) => [code]);
  const transitClient = createTransitous({ fetchSource });
  const airportTransfers = transfers || createAirportTransfers({ transitous: transitClient, toPln: fareRates, geocode, snapshots, drive });
  const city = cityTransit || createCityTransit({ transitous: transitClient, store: snapshots });
  const transportDepartures = createTransportDepartures({ snapshots, city });
  const discovery = createDiscover({ flights, weather: tripWeather });
  // The chat outside a trip answers from the same data as the pages themselves, stored answers first.
  const pageAsk = pageAskOf?.({
    flights, geocode, drive, alerts,
    discover: (q) => createDiscover({ flights, weather: tripWeather, weatherFor: 16 }).discover(q),
    suggest: typeof suggestStreets?.places === "function" ? suggestStreets.places : null,
    transit: (q) => city.plan(q),
  }) || null;
  // 7a: places around a point (OpenStreetMap), kept 14 days; an empty answer is not kept.
  const placesNearby = nearbyPlaces?.nearby ? keep.wrap("osm", 14 * DAY_MS, nearbyPlaces.nearby, (q) => [q.lat.toFixed(3), q.lon.toFixed(3), q.radius, [...q.cats].sort().join(","), q.lang], (v) => v?.places?.length > 0) : null;
  // 6a: place facts kept for 30 days; "not found" too, for a day, so a miss is not asked again at once.
  const placeInfo = knowledge?.about ? keep.wrap("know", 30 * DAY_MS, knowledge.about, (q) => [String(q.name).trim().toLowerCase(), q.lat.toFixed(2), q.lon.toFixed(2), q.lang, ...(q.exact ? ["exact"] : [])], (v) => v?.found === true) : null;
  // A description written by AI for a place Wikipedia does not have: kept for a year, shared by everybody.
  const describePlace = placeAboutAi?.describe ? keep.wrap("aboutai", 365 * DAY_MS, placeAboutAi.describe, placeAboutKey, (v) => v?.found === true) : null;
  // Attractions of a city from Wikipedia, kept for 30 days under the lookup's version; a thin answer (under 5) is not kept.
  const attractionList = cityAttractions?.list ? keep.wrap(`wikiat${cityAttractions.version || 2}`, 30 * DAY_MS, cityAttractions.list, (q) => [q.lat.toFixed(2), q.lon.toFixed(2), q.radius, q.lang, String(q.title).toLowerCase()], (v) => v?.attractions?.length >= 5) : null;
  // Attractions of the whole country (day trips), kept for 30 days; an empty answer is not kept.
  const countryList = cityAttractions?.country ? keep.wrap(`wikict${cityAttractions.version || 2}`, 30 * DAY_MS, cityAttractions.country, (q) => [q.lat.toFixed(1), q.lon.toFixed(1), q.lang, String(q.title).toLowerCase()], (v) => v?.attractions?.length > 0) : null;
  // Stage 7: discovery around a point from the shared catalogue first, OpenStreetMap when needed (guarded).
  const discoverPlaces = nearbyPlaces?.nearby ? createDiscoverPlaces({ catalog: placeCatalog, nearby: nearbyPlaces.nearby }) : null;
  const catalogue = (records) => { if (placeCatalog && records.length) placeCatalog.upsert(records).catch((e) => console.warn("Place catalogue:", e.message)); };
  const root = path.resolve(staticRoot);
  const tripAsked = new Map(); // route and day → when a trip search last asked the airlines
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      if (nativeApiAccess(req, res, url.pathname)) return;

      if (url.pathname.startsWith("/api/auth/")) {
        if (await handleAuth(req, res, url, auth, photos)) return;
        json(res, 404, { error: "Authentication endpoint not found." });
        return;
      }

      // Udostępnianie podróży żyje w FastAPI; gdy aplikację otwiera się przez Node, te zapytania idą dalej do FastAPI.
      if (segments[0] === "api" && segments[1] === "trips") {
        const forwarded = await forwardToApi(req, res, url, fetchSource);
        if (forwarded?.status === 201 && req.method === "POST" && segments.length === 4 && segments[3] === "members" && tripInvites) {
          tellSharedTrip(req, segments[2], forwarded, auth, tripInvites).catch((error) => console.error("Shared trip notice:", error.message));
        }
        if (forwarded?.status === 200 && req.method === "POST" && segments.length === 5 && segments[4] === "respond" && tripInvites) {
          tellAnswer(req, segments[2], segments[3], forwarded, auth, tripInvites).catch((error) => console.error("Trip answer notice:", error.message));
        }
        if (forwarded?.status === 200 && tripTrail) followLocation(req, segments, forwarded, auth, tripTrail).catch((error) => console.error("Trip location history:", error.message));
        return;
      }
      // Zdjęcia z podróży: Node answers them itself (src/photos.js); only Node is deployed to Azure. Without a photo API
      // (tests, local setups that run FastAPI) they still go on to FastAPI.
      if (segments[0] === "api" && segments[1] === "photos") {
        if (!photos) { await forwardToApi(req, res, url, fetchSource, PHOTO_CHUNK_BYTES + 64 * 1024); return; }
        req.user = await auth.resolveSession(readCookie(req, SESSION_COOKIE));
        if (!req.user) { json(res, 401, { error: "Zaloguj się, aby kontynuować." }); return; }
        if (req.method !== "GET") requireSameOrigin(req);
        if (await photos(req, res, segments, url, req.user, json)) return;
        json(res, 404, { error: "API endpoint not found." });
        return;
      }

      if (segments[0] === "api") {
        // What the "Install app" button offers on Android: the Google Play listing once ANDROID_STORE_URL is set
        // (Azure app setting), otherwise the APK that the deploy put in download/.
        if (segments[1] === "android-app" && segments.length === 2 && req.method === "GET") {
          const store = /^https:\/\/play\.google\.com\//.test(process.env.ANDROID_STORE_URL || "") ? process.env.ANDROID_STORE_URL : null;
          const apk = fs.existsSync(path.resolve(root, `.${ANDROID_APK_PATH}`));
          res.setHeader("Cache-Control", "no-cache");
          json(res, 200, { store, apk: apk ? ANDROID_APK_PATH : null });
          return;
        }
        if (segments[1] === "health" && req.method === "GET") {
          await database.health();
          // photos: where cloud photo copies go (adls, local or off), so the deploy's health check shows it.
          json(res, 200, { status: "ok", database: "connected", ...(photos ? { photos: photos.storage } : {}) });
          return;
        }
        const publicRoute = req.method === "GET" && (
          (segments[1] === "streets" && segments.length === 2)
          || (segments[1] === "geocode" && segments.length === 2)
          || (segments[1] === "geocode" && segments.length === 3 && segments[2] === "reverse")
          || (segments[1] === "feeds" && segments[2] === "fetch" && segments.length === 3)
          || (segments[1] === "timetable" && segments.length === 3 && AGENCIES.has(segments[2]))
          || (segments[1] === "schedule" && segments.length === 3 && AGENCIES.has(segments[2]))
          || (segments[1] === "plk" && segments.length === 3 && PLK_ROUTES.has(segments[2]))
          || (segments[1] === "live" && segments.length === 3 && Object.hasOwn(LIVE_SOURCES, segments[2]))
          || (segments[1] === "flights" && (segments.length === 2 || (segments.length === 3 && ["options", "status", "network"].includes(segments[2]))))
          || (segments[1] === "driving" && segments.length === 2)
          || (segments[1] === "path" && segments.length === 2)
          || (segments[1] === "tour" && segments.length === 2)
          || (segments[1] === "walk" && segments.length === 2)
          || (segments[1] === "fuel" && segments.length === 2)
          || (segments[1] === "pks-price" && segments.length === 2)
          || (segments[1] === "weather" && (segments.length === 2 || (segments.length === 3 && segments[2] === "now")))
          || (segments[1] === "airport-transfers" && (segments.length === 2 || (segments.length === 3 && ["connections", "options"].includes(segments[2]))))
          || (segments[1] === "transit" && segments.length === 3 && ["plan", "vehicles", "cities", "stops", "departures", "lines"].includes(segments[2]))
          || (segments[1] === "hotels" && segments.length === 2)
          || (segments[1] === "rates" && segments.length === 2)
          || (segments[1] === "discover" && segments.length === 2)
          || (segments[1] === "places" && segments.length === 3 && ["about", "nearby", "attractions", "country", "discover"].includes(segments[2]))
          || (segments[1] === "transport" && ((segments.length === 3 && ["cities", "providers", "departures"].includes(segments[2])) || (segments.length === 4 && segments[2] === "cities")))
        ) ? (segments[1] === "feeds" ? "feeds"
          : segments[1] === "places" ? (segments[2] === "nearby" ? "nearby" : segments[2] === "discover" ? "placediscover" : segments[2] === "attractions" ? "attractions" : segments[2] === "country" ? "country" : "places")
          : segments[1] === "transport" ? (segments[2] === "departures" ? "transport-departures" : "transport-info")
          : segments[1] === "airport-transfers" ? (segments[2] === "options" ? "transfer-options" : segments[2] ? "transfer-trips" : "transfers")
          : segments[1] === "geocode" && segments[2] === "reverse" ? "reverse"
          : segments[1] === "transit" ? ({ plan: "city-plan", cities: "city-list", stops: "city-stops", departures: "departures", lines: "city-lines" }[segments[2]] || "vehicles")
          : segments[1]) : null;
        if (publicRoute && !takePublicRequest(req, publicRoute)) {
          json(res, 429, { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." });
          return;
        }
        if (publicRoute === "schedule") {
          await serveSnapshot(req, res, prepared, url.searchParams.get("format") === "2" ? compactKey(segments[2]) : `schedule:${segments[2]}`);
          return;
        }
        if (publicRoute === "timetable") {
          await serveTimetable(req, res, segments[2], timetables);
          return;
        }
        if (publicRoute === "live") {
          await serveSnapshot(req, res, prepared, `live:${segments[2]}`, LIVE_SOURCES[segments[2]].maxAgeMs);
          return;
        }
        if (publicRoute === "plk") {
          await serveSnapshot(req, res, prepared, segments[2] === "operations" ? OPERATIONS_KEY : scheduleKey(url.searchParams.get("date")));
          return;
        }
        if (publicRoute === "flights" && segments[2] === "status") {
          const a = collector ? collector.status() : { available: false, running: false };
          // The admin panel reads the tracker; a trip search waits for both.
          const w = wizz ? wizz.status() : { available: false, running: false };
          const r = ryanair ? ryanair.status() : { available: false, running: false };
          const d = duffel ? duffel.status() : { available: false, running: false };
          const progress = { done: (w.progress?.done || 0) + (r.progress?.done || 0) + (d.progress?.done || 0), total: (w.progress?.total || 0) + (r.progress?.total || 0) + (d.progress?.total || 0) };
          json(res, 200, { ...a, available: a.available || w.available || r.available || d.available, running: a.running || w.running || r.running || d.running, tracker: a, wizz: w, ryanair: r, duffel: d, progress });
          return;
        }
        if (publicRoute === "flights" && segments[2] === "network") {
          // The route network changes about once a week (it is refreshed and stored in the database), so browsers may keep it
          // for an hour and then only ask whether it changed.
          const network = flights ? flights.network() : { airports: [], routes: [] };
          const etag = network.updatedAt ? `"net-${Date.parse(network.updatedAt) || 0}-${network.routes.length}"` : null;
          if (etag && req.headers["if-none-match"] === etag) {
            res.writeHead(304, { ETag: etag, "Cache-Control": "public, max-age=3600" });
            res.end();
            return;
          }
          json(res, 200, network, etag ? { ETag: etag, "Cache-Control": "public, max-age=3600" } : {});
          return;
        }
        if (publicRoute === "flights") {
          serveFlights(res, url, segments[2], flights);
          return;
        }
        if (publicRoute === "transfers") {
          try {
            json(res, 200, await airportTransfers.lookup((url.searchParams.get("codes") || "").split(",")));
          } catch (error) {
            json(res, 502, { error: error.message, transfers: [] });
          }
          return;
        }
        if (publicRoute === "transfer-trips") {
          try {
            const q = (name) => url.searchParams.get(name) || "";
            json(res, 200, await airportTransfers.connections({ code: q("code"), lat: Number(q("lat")), lon: Number(q("lon")), time: q("time"), dir: q("dir") || "from", label: q("label") }));
          } catch (error) {
            json(res, [400, 404].includes(error.status) ? error.status : 502, { error: error.message, trips: [] });
          }
          return;
        }
        if (publicRoute === "transfer-options") {
          try {
            const q = (name) => url.searchParams.get(name) || "";
            json(res, 200, await airportTransfers.options({ code: q("code"), lat: q("lat") === "" ? NaN : Number(q("lat")), lon: q("lon") === "" ? NaN : Number(q("lon")), time: q("time"), label: q("label"), dir: q("dir") || "from" }));
          } catch (error) {
            json(res, [400, 404].includes(error.status) ? error.status : 502, { error: error.message, options: [] });
          }
          return;
        }
        if (publicRoute === "rates") {
          // How many złoty one unit of a currency costs (NBP table A), so prices can also be shown in EUR.
          const code = String(url.searchParams.get("currency") || "EUR").toUpperCase();
          if (!/^[A-Z]{3}$/.test(code)) { json(res, 400, { error: "Nieprawidłowa waluta." }); return; }
          try { json(res, 200, { currency: code, pln: await eurRate(code) }); }
          catch (error) { json(res, 502, { error: "Kurs walut jest chwilowo niedostępny.", currency: code, pln: null }); }
          return;
        }
        if (publicRoute === "hotels") {
          try {
            const q = (name) => url.searchParams.get(name) || "";
            if (q("link") === "1" && hotels.link) { json(res, 200, hotels.link({ lat: Number(q("lat")), lon: Number(q("lon")), checkin: q("checkin"), checkout: q("checkout"), adults: Number(q("adults")) || 1, city: q("city").slice(0, 80) })); return; }
            json(res, 200, await hotels.search({ lat: Number(q("lat")), lon: Number(q("lon")), checkin: q("checkin"), checkout: q("checkout"), adults: Number(q("adults")) || 1, city: q("city").slice(0, 80) }));
          } catch (error) {
            if (error.detail) console.warn("Hotels:", error.message, error.detail);
            json(res, [400, 429].includes(error.status) ? error.status : 502, { error: error.message, hotels: [] });
          }
          return;
        }
        // Phase 4b: departures from Rzeszów's imported timetable and PKP PLK in the shared Departure model.
        if (publicRoute === "placediscover") {
          try {
            if (!discoverPlaces) throw Object.assign(new Error("Odkrywanie miejsc jest niedostępne."), { status: 503 });
            const p = (name) => url.searchParams.get(name) || "";
            json(res, 200, await discoverPlaces.discover({ lat: p("lat") ? Number(p("lat")) : NaN, lon: p("lon") ? Number(p("lon")) : NaN, radiusKm: Number(p("radius")) || 2, cats: p("cats") ? p("cats").split(",").slice(0, 10) : [], lang: p("lang") === "en" ? "en" : "pl", refresh: p("refresh") === "1" }));
          } catch (error) {
            json(res, [400, 503].includes(error.status) ? error.status : 502, { error: error.status ? error.message : "Odkrywanie miejsc jest chwilowo niedostępne.", places: [] });
          }
          return;
        }
        if (publicRoute === "nearby") {
          try {
            if (!placesNearby) throw Object.assign(new Error("Miejsca w okolicy są niedostępne."), { status: 503 });
            const p = (name) => url.searchParams.get(name) || "";
            const cats = p("cats") ? p("cats").split(",").slice(0, 10) : undefined;
            json(res, 200, await placesNearby({ lat: p("lat") ? Number(p("lat")) : NaN, lon: p("lon") ? Number(p("lon")) : NaN, radius: Number(p("radius")) || 1500, cats: cats || ["museum", "sight", "view", "park", "food", "cafe", "nightlife"], lang: p("lang") === "en" ? "en" : "pl" }));
          } catch (error) {
            json(res, [400, 503, 504].includes(error.status) ? error.status : 502, { error: error.message, places: [] });
          }
          return;
        }
        if (publicRoute === "country") {
          try {
            if (!countryList) throw Object.assign(new Error("Atrakcje kraju są niedostępne."), { status: 503 });
            const p = (name) => url.searchParams.get(name) || "";
            json(res, 200, await countryList({ title: p("title").slice(0, 120), lat: p("lat") ? Number(p("lat")) : NaN, lon: p("lon") ? Number(p("lon")) : NaN, lang: p("lang") === "en" ? "en" : "pl" }));
          } catch (error) {
            json(res, [400, 503].includes(error.status) ? error.status : 502, { error: error.status === 400 || error.status === 503 ? error.message : "Wikidata jest chwilowo niedostępna.", attractions: [] });
          }
          return;
        }
        if (publicRoute === "attractions") {
          try {
            if (!attractionList) throw Object.assign(new Error("Atrakcje z Wikipedii są niedostępne."), { status: 503 });
            const p = (name) => url.searchParams.get(name) || "";
            const answer = await attractionList({ name: p("name").slice(0, 100), title: p("title").slice(0, 120), lat: p("lat") ? Number(p("lat")) : NaN, lon: p("lon") ? Number(p("lon")) : NaN, radius: Number(p("radius")) || 10000, lang: p("lang") === "en" ? "en" : "pl" });
            catalogue((answer?.attractions || []).map((x) => fromAttraction(x, answer.lang || "pl")).filter(Boolean));
            json(res, 200, answer);
          } catch (error) {
            json(res, [400, 503].includes(error.status) ? error.status : 502, { error: error.status === 400 || error.status === 503 ? error.message : "Wikipedia jest chwilowo niedostępna.", attractions: [] });
          }
          return;
        }
        if (publicRoute === "places") {
          try {
            if (!placeInfo) throw Object.assign(new Error("Informacje o miejscach są niedostępne."), { status: 503 });
            const p = (name) => url.searchParams.get(name) || "";
            json(res, 200, await placeInfo({ name: p("name").slice(0, 100), lat: p("lat") ? Number(p("lat")) : NaN, lon: p("lon") ? Number(p("lon")) : NaN, lang: p("lang") === "en" ? "en" : "pl", ...(p("exact") === "1" && { exact: true }) }));
          } catch (error) {
            json(res, error.status === 400 || error.status === 503 ? error.status : 502, { error: error.message, found: false });
          }
          return;
        }
        if (publicRoute === "discover") {
          try {
            const p = (name) => url.searchParams.get(name) || "";
            const origin = parsePoint(p("origin"));
            if (!origin) throw Object.assign(new Error("Podaj współrzędne początku."), { status: 400 });
            if ((p("from") && !ISO_DAY.test(p("from"))) || (p("to") && !ISO_DAY.test(p("to")))) throw Object.assign(new Error("Nieprawidłowa data."), { status: 400 });
            const nights = Number(p("nights") || 0);
            if (!Number.isInteger(nights) || nights < 0 || nights > 30) throw Object.assign(new Error("Liczba nocy: 0–30."), { status: 400 });
            json(res, 200, await discovery.discover({ origin, radius: p("radius") === "any" ? 600 : Number(p("radius")) || 300, from: p("from"), to: p("to"), nights, limit: Number(p("limit")) || 40 }));
          } catch (error) {
            json(res, error.status || 502, { error: error.message, destinations: [] });
          }
          return;
        }
        if (publicRoute === "transport-departures") {
          const q = (name) => url.searchParams.get(name) || "";
          try {
            const result = await transportDepartures.departures({ provider: q("provider"), stop: q("stop"), time: q("time"), limit: q("limit") });
            if (result.unavailable) json(res, 503, { error: "Rozkład jest chwilowo niedostępny.", departures: [] });
            else json(res, 200, result);
          } catch (error) {
            json(res, [400, 404].includes(error.status) ? error.status : 502, { error: error.status ? error.message : "Odjazdy są chwilowo niedostępne.", departures: [] });
            if (!error.status) console.warn("Transport departures:", error.message);
          }
          return;
        }
        // Phase 4a: what each city and provider offers (docs/PODAVO_REFACTOR.md). Static descriptions, no provider is asked.
        if (publicRoute === "transport-info") {
          if (segments[2] === "providers") { json(res, 200, { providers: listProviders() }); return; }
          if (segments.length === 3) { json(res, 200, { cities: listCities() }); return; }
          const city = findCity(segments[3] || "");
          if (!city) { json(res, 404, { error: "Nie znamy tego miasta." }); return; }
          json(res, 200, { city });
          return;
        }
        if (publicRoute === "city-list") {
          json(res, 200, { cities: publicCities(), source: "Transitous" });
          return;
        }
        if (publicRoute === "city-lines") {
          try {
            json(res, 200, await city.lines({ city: url.searchParams.get("city") || "" }));
          } catch (error) {
            json(res, error.status === 400 ? 400 : 502, { error: error.message, lines: [] });
          }
          return;
        }
        if (publicRoute === "city-stops" || publicRoute === "departures") {
          try {
            const q = (name) => url.searchParams.get(name) || "";
            json(res, 200, publicRoute === "city-stops"
              ? await city.stops({ city: q("city"), q: q("q") })
              : await city.departures({ stop: q("stop"), time: q("time") }));
          } catch (error) {
            json(res, error.status === 400 ? 400 : 502, { error: error.message, stops: [], departures: [] });
          }
          return;
        }
        if (publicRoute === "city-plan" || publicRoute === "vehicles") {
          try {
            const q = (name) => url.searchParams.get(name) || "";
            json(res, 200, publicRoute === "city-plan"
              ? await city.plan({ from: q("from"), to: q("to"), time: q("time"), zone: q("zone"), arriveBy: q("arriveBy") === "1" })
              : await city.vehicles({ min: q("min"), max: q("max"), zoom: q("zoom") }));
          } catch (error) {
            json(res, error.status === 400 ? 400 : 502, { error: error.message, trips: [], vehicles: [] });
          }
          return;
        }
        if (publicRoute === "weather") {
          try {
            const n = (name) => Number(url.searchParams.get(name));
            if (segments[2] === "now") {
              if (!tripWeather?.current) throw Object.assign(new Error("Pogoda niedostępna."), { status: 503 });
              json(res, 200, await tripWeather.current({ lat: n("lat"), lon: n("lon") }));
              return;
            }
            json(res, 200, await tripWeather.forecast({ lat: n("lat"), lon: n("lon"), from: url.searchParams.get("from") || "", to: url.searchParams.get("to") || "" }));
          } catch (error) {
            json(res, error.status === 400 ? 400 : 502, { error: error.message, days: [] });
          }
          return;
        }
        if (publicRoute === "pks-price") {
          await servePksPrice(res, url, pksFares);
          return;
        }
        if (publicRoute === "fuel") {
          json(res, 200, fuelPrices());
          return;
        }
        if (publicRoute === "driving") {
          await serveDriving(res, url, drive);
          return;
        }
        if (publicRoute === "path") {
          await servePath(res, url, findPath);
          return;
        }
        if (publicRoute === "tour") {
          await serveTour(res, url, tour);
          return;
        }
        if (publicRoute === "walk") {
          await serveWalk(res, url, walkDistances);
          return;
        }
        if (segments[1] === "streets" && segments.length === 2 && req.method === "GET") {
          const query = url.searchParams.get("q")?.trim() || "";
          if (query.length < 2 || query.length > 80) {
            json(res, 400, { error: "Wpisz od 2 do 80 znaków." });
            return;
          }
          try {
            // Optional "near=lat,lon" biases suggestions to another city (the city planner of a trip's destination).
            const near = (url.searchParams.get("near") || "").split(",").map(Number);
            const bias = near.length === 2 && near.every(Number.isFinite) ? near : null;
            if (typeof suggestStreets.places === "function") {
              const places = await suggestStreets.places(query, bias);
              json(res, 200, { suggestions: places.map((place) => place.label), places });
            } else {
              json(res, 200, { suggestions: await suggestStreets(query, bias) });
            }
          } catch (error) {
            // Photon down or slow: the address search (Nominatim) still gives exact addresses as suggestions.
            console.warn("Street suggestions failed, using the address search instead:", error.message);
            try {
              const { places: found } = await geocode(query);
              const places = found.slice(0, 6).map((place) => ({ label: place.label, point: place.points?.[0] || null }));
              json(res, 200, { suggestions: places.map((place) => place.label), places });
            } catch (fallbackError) {
              console.error("Address search failed too:", fallbackError.message);
              json(res, 502, { error: "Podpowiedzi ulic są chwilowo niedostępne." });
            }
          }
          return;
        }
        if (segments[1] === "geocode" && segments[2] === "reverse" && segments.length === 3 && req.method === "GET") {
          const lat = Number(url.searchParams.get("lat"));
          const lon = Number(url.searchParams.get("lon"));
          if (!url.searchParams.get("lat") || !url.searchParams.get("lon") || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
            json(res, 400, { error: "Podaj położenie." });
            return;
          }
          if (!reverseGeocode) {
            json(res, 503, { error: "Wyszukiwarka adresów jest chwilowo niedostępna." });
            return;
          }
          try {
            const place = await reverseGeocode(lat, lon);
            json(res, place ? 200 : 404, place ? { place } : { error: "Nie znaleziono adresu w tym miejscu." });
          } catch (error) {
            console.error("Reverse geocoding failed:", error.message);
            json(res, 502, { error: "Wyszukiwarka adresów jest chwilowo niedostępna." });
          }
          return;
        }
        if (segments[1] === "geocode" && segments.length === 2 && req.method === "GET") {
          const query = url.searchParams.get("q")?.trim() || "";
          if (query.length < 2 || query.length > 120) {
            json(res, 400, { error: "Wpisz od 2 do 120 znaków." });
            return;
          }
          try {
            json(res, 200, await geocode(query, { world: url.searchParams.get("scope") === "world" }));
          } catch (error) {
            console.error("Street search failed:", error.message);
            json(res, 502, { error: "Wyszukiwarka ulic jest chwilowo niedostępna." });
          }
          return;
        }
        if (segments[1] === "feeds" && segments[2] === "fetch" && segments.length === 3 && req.method === "GET") {
          await proxyGtfsSource(res, url, fetchSource);
          return;
        }
        if (segments[1] === "settings" && segments.length === 2 && req.method === "GET") {
          req.user = await auth.resolveSession(readCookie(req, SESSION_COOKIE)).catch(() => null);
          await serveSharedSettings(req, res, sharedSettings);
          return;
        }
        // PayU's notifications: signed with the second key, no session.
        if (segments[1] === "payu" && segments[2] === "notify" && segments.length === 3 && req.method === "POST") {
          if (!payments) { json(res, 404, { error: "Not found." }); return; }
          const raw = (await readBody(req, 64 * 1024)).toString("utf8");
          const taken = await payments.notify(raw, req.headers["openpayu-signature"]).catch((error) => { console.error("PayU notification:", error.message); throw error; });
          json(res, taken ? 200 : 400, taken ? { ok: true } : { error: "Bad signature." });
          return;
        }
        // Prices and the promotion, for the welcome page and the app before sign-in.
        if (segments[1] === "pricing" && segments.length === 2 && req.method === "GET") {
          if (!plans) { json(res, 404, { error: "Not found." }); return; }
          const { updatedBy, ...pricing } = await plans.readPricing();
          json(res, 200, { pricing });
          return;
        }
        req.user = await auth.resolveSession(readCookie(req, SESSION_COOKIE));
        if (!req.user) {
          json(res, 401, { error: "Zaloguj się, aby kontynuować." });
          return;
        }
        infra?.countUser(req.user.id);
        if (plans && (segments[1] === "plan" || segments[1] === "payments" || (segments[1] === "admin" && ["pricing", "user-limit", "payu", "payments", "llm", "infra", "ai-agents"].includes(segments[2])))) {
          await servePlans(req, res, url, segments, { plans, payments, llmSettings, llm, infra, aiAgents, agentFeatures: { planAgent, cityAsk, dayPlanner } });
          return;
        }
        if (segments[1] === "flights" && segments[2] === "fill" && segments.length === 3) {
          if (req.method !== "POST") {
            res.setHeader("Allow", "POST");
            json(res, 405, { error: "Method not allowed." });
            return;
          }
          requireSameOrigin(req);
          await fillStripDays(req, res, flights, wizz, ryanair);
          return;
        }
        if (segments[1] === "flights" && segments[2] === "first" && segments.length === 3) {
          if (req.method !== "POST") {
            res.setHeader("Allow", "POST");
            json(res, 405, { error: "Method not allowed." });
            return;
          }
          requireSameOrigin(req);
          await findFirstFlights(req, res, flights, wizz, ryanair);
          return;
        }
        if (segments[1] === "flights" && segments[2] === "trip" && segments.length === 3) {
          if (req.method !== "POST") {
            res.setHeader("Allow", "POST");
            json(res, 405, { error: "Method not allowed." });
            return;
          }
          requireSameOrigin(req);
          await fetchTripFlights(req, res, collector, flights, tripAsked, wizz, ryanair, duffel);
          return;
        }
        if (segments[1] === "trip-invites" && segments.length <= 3) {
          await serveTripInvites(req, res, url, segments, tripInvites);
          return;
        }
        if (segments[1] === "trip-trail" && segments.length <= 3) {
          await serveTripTrail(req, res, url, segments, tripTrail);
          return;
        }
        if (segments[1] === "preferences" && segments.length === 2) {
          await servePreferences(req, res, auth);
          return;
        }
        // The trips for the TV page, already worked out (src/tv.js).
        if (segments[1] === "tv" && segments[2] === "trips" && segments.length === 3 && req.method === "GET") {
          const [favorites, tours, pictures] = await Promise.all([auth.getFavorites(req.user.id),
            explorePlans ? explorePlans.listAll(req.user.id).catch(() => []) : [],
            photos?.allOf ? photos.allOf(req.user.id).catch((error) => { console.error("TV photos:", error.message); return []; }) : []]);
          const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
          json(res, 200, { name: req.user.displayName, ...tvTrips({ favorites, plans: tours, photos: pictures, today, lang: url.searchParams.get("lang") === "en" ? "en" : "pl" }) });
          return;
        }
        if (segments[1] === "trips-summary" && segments.length === 2 && req.method === "GET") {
          await serveTripsSummary(req, res, url, placeInfo, explorePlans);
          return;
        }
        if (segments[1] === "trip-dashboard" && segments.length === 2 && req.method === "GET") {
          await serveTripDashboard(req, res, url, placeInfo, explorePlans);
          return;
        }
        if (segments[1] === "explore-plans" && segments.length <= 3) {
          await serveExplorePlans(req, res, url, explorePlans, segments);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "day-plan") {
          if (req.method !== "POST") { res.setHeader("Allow", "POST"); json(res, 405, { error: "Method not allowed." }); return; }
          if (!dayPlanner?.enabled()) { json(res, 503, { error: "Planowanie z AI nie jest włączone na tym serwerze." }); return; }
          try {
            requireSameOrigin(req);
            json(res, 200, { plan: await dayPlanner.plan(req.user.id, await readJson(req, 96 * 1024)) });
          } catch (error) {
            json(res, error.status && error.status < 600 ? error.status : 500, { error: error.expose || (error.status && error.status < 500) ? error.message : "Nie udało się ułożyć planu." });
          }
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "plan-agent") {
          await servePlanAgent(req, res, planAgent);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "parking") {
          await serveParkingAi(req, res, parkingAi);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "ride-costs") {
          await serveRideCostsAi(req, res, rideCostsAi);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "place-about") {
          await servePlaceAboutAi(req, res, describePlace);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "transfer") {
          await serveTransferAi(req, res, transferAi);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "packing") {
          await servePackingAi(req, res, packingAi);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "ask") {
          await serveCityAsk(req, res, cityAsk);
          return;
        }
        // The same chat on Planuj, Kierunki, Alerty and Komunikacja (src/page-ask.js): the page decides what it knows.
        if (segments[1] === "ai" && segments.length === 3 && segments[2] === "page-ask") {
          await serveCityAsk(req, res, pageAsk);
          return;
        }
        if (segments[1] === "ai" && segments.length === 3) {
          await serveAiPlan(req, res, url, aiPlanner, segments, cityAsk, planAgent, aiAgents, pageAsk);
          return;
        }
        if (segments[1] === "alerts" && segments.length <= 3) {
          await serveAlerts(req, res, alerts, segments);
          return;
        }
        if (segments[1] === "push" && segments.length === 3) {
          await servePush(req, res, push, segments[2]);
          return;
        }
        if (segments[1] === "flights" && segments[2] === "ryanair-time" && segments.length === 3) {
          if (req.method !== "POST") {
            res.setHeader("Allow", "POST");
            json(res, 405, { error: "Method not allowed." });
            return;
          }
          requireSameOrigin(req);
          if (!ryanair) {
            json(res, 503, { error: "Zapytania do Ryanair są wyłączone." });
            return;
          }
          const { from = "", to = "", time = "" } = await readJson(req);
          try {
            json(res, 200, await ryanair.priceForTime({ from: String(from).toUpperCase(), to: String(to).toUpperCase(), time: String(time) }));
          } catch (error) {
            json(res, error.status && error.status < 600 ? error.status : 502, { error: error.message });
          }
          return;
        }
        if (segments[1] === "flights" && segments[2] === "wizz-time" && segments.length === 3) {
          if (req.method !== "POST") {
            res.setHeader("Allow", "POST");
            json(res, 405, { error: "Method not allowed." });
            return;
          }
          requireSameOrigin(req);
          if (!wizz) {
            json(res, 503, { error: "Zapytania do Wizz Air są wyłączone." });
            return;
          }
          const { from = "", to = "", time = "" } = await readJson(req);
          try {
            json(res, 200, await wizz.priceForTime({ from: String(from).toUpperCase(), to: String(to).toUpperCase(), time: String(time) }));
          } catch (error) {
            json(res, error.status && error.status < 600 ? error.status : 502, { error: error.message });
          }
          return;
        }
        if (segments[1] === "flights" && segments[2] === "fare" && segments.length === 3) {
          if (req.method !== "POST") {
            res.setHeader("Allow", "POST");
            json(res, 405, { error: "Method not allowed." });
            return;
          }
          requireSameOrigin(req);
          await refreshFare(req, res, collector, flights, tripAsked, ryanair);
          return;
        }
        if (segments[1] === "settings" && segments.length === 2) {
          await serveSharedSettings(req, res, sharedSettings);
          return;
        }
        // Admin → Wydajność: read-only load test started from the browser (src/perf-test.js), as in Podavo Clean.
        if (segments[1] === "admin" && segments[2] === "perf" && segments.length <= 4) {
          await servePerf(req, res, segments, perf);
          return;
        }
        if (segments[1] === "admin" && segments[2] === "email" && segments.length <= 4) {
          await serveAdminEmail(req, res, segments, auth);
          return;
        }
        if (segments[1] === "admin" && segments[2] === "users" && (segments.length === 3 || segments.length === 4)) {
          await serveAdminUsers(req, res, url, segments, adminUsers);
          return;
        }
        if (segments[1] === "settings" && segments[2] === "plk-key" && segments.length === 3) {
          await servePlkKey(req, res, plk);
          return;
        }
        if (segments[1] === "calendar" && segments.length === 2) {
          if (!auth.getCalendarBlocks) {
            json(res, 503, { error: "Kalendarz jest niedostępny." });
            return;
          }
          if (req.method === "GET") {
            // Events of the other Podavo apps (Clean) come with it; publishing here also fills the shared calendar
            // for people whose trips were saved before it existed.
            const [blocks, shared] = await Promise.all([auth.getCalendarBlocks(req.user.id), auth.readSharedCalendar ? auth.readSharedCalendar(req.user).catch(() => []) : []]);
            auth.publishSharedCalendar?.(req.user).catch(() => {});
            json(res, 200, { blocks, shared });
            return;
          }
          if (req.method === "PUT") {
            requireSameOrigin(req);
            const { blocks } = await readJson(req, 64 * 1024);
            const saved = normalizeBlocks(blocks);
            await auth.saveCalendarBlocks(req.user.id, saved);
            auth.publishSharedCalendar?.(req.user).catch(() => {});
            json(res, 200, { blocks: saved });
            return;
          }
          res.setHeader("Allow", "GET, PUT");
          json(res, 405, { error: "Method not allowed." });
          return;
        }
        if (segments[1] === "favorites" && segments.length === 2) {
          if (req.method === "GET") {
            json(res, 200, { favorites: await auth.getFavorites(req.user.id) });
            return;
          }
          if (req.method === "PUT") {
            requireSameOrigin(req);
            const { favorites } = await readJson(req, MAX_FAVORITES_BYTES);
            const saved = normalizeFavorites(favorites);
            // Paid plans: each newly saved trip needs a place in the person's plan (402 with the plan otherwise).
            if (plans) {
              try { await plans.admitTrips(req.user, await auth.getFavorites(req.user.id), saved); }
              catch (error) { planError(res, error); return; }
            }
            await auth.saveFavorites(req.user.id, saved);
            auth.publishSharedCalendar?.(req.user).catch(() => {}); // booked trips are part of the shared calendar
            json(res, 200, { favorites: saved });
            return;
          }
          res.setHeader("Allow", "GET, PUT");
          json(res, 405, { error: "Method not allowed." });
          return;
        }
        if (segments[1] === "gtfs" && segments.length === 3 && AGENCIES.has(segments[2])) {
          const agency = segments[2];
          if (req.method === "GET") {
            const sourceKey = url.searchParams.get("sourceKey");
            if (!sourceKey) {
              json(res, 400, { error: "sourceKey is required." });
              return;
            }
            const schedule = await database.getSchedule(agency, sourceKey);
            if (!schedule) {
              json(res, 404, { error: "No current schedule matches this source." });
              return;
            }
            json(res, 200, schedule);
            return;
          }
          if (req.method === "POST") {
            if (!req.user.isAdmin) {
              json(res, 403, { error: "Administrator access is required to import shared schedules." });
              return;
            }
            const payload = await readJson(req);
            await database.replaceSchedule(agency, payload);
            json(res, 201, { saved: true });
            return;
          }
          res.setHeader("Allow", "GET, POST");
          json(res, 405, { error: "Method not allowed." });
          return;
        }
        json(res, 404, { error: "API endpoint not found." });
        return;
      }

      if (segments[0] === "invite" && segments.length === 2) {
        await serveInvitePage(req, res, segments[1], auth, tripInvites);
        return;
      }
      // The link in the "shared a trip with you" e-mail: sign in first, then Moje podróże opens with the invitations.
      if (url.pathname === "/invites") {
        const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE)).catch(() => null);
        authRedirect(res, user ? "/my-trips?invites=1" : `/login?returnTo=${encodeURIComponent("/invites")}`);
        return;
      }
      if (infra && req.method === "GET" && ["/", "/plan", "/welcome"].includes(url.pathname) && !isPerfTraffic(req.headers[PERF_HEADER])) infra.countVisit(clientAddress(req));
      if (APP_PAGES.has(url.pathname) && opensPage(req) && readCookie(req, SESSION_COOKIE) && !readCookie(req, TRAVELLER_COOKIE)) {
        const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE)).catch(() => null);
        if (isAppAdmin(user)) {
          const wanted = url.pathname + url.search;
          authRedirect(res, ["/", "/plan"].includes(url.pathname) ? "/admin" : `/admin?${new URLSearchParams({ dalej: wanted })}`);
          return;
        }
      }
      // Visitors who are not signed in start on the welcome page; signed-in users go straight to the app.
      if (url.pathname === "/") {
        const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE)).catch(() => null);
        // The Podavo group page is the start: sign in there once, then pick podavo.voyage (it comes back through /sso).
        const group = podavoGroupUrl();
        // Inside Podavo's frame the group page cannot be shown (it may not be framed): Voyage's sign-in page tells Podavo instead.
        if (!user && group && inFrame(req)) {
          serveStatic(res, "/login", root, url.search);
          return;
        }
        if (!user && group) {
          res.writeHead(302, { Location: `${group}/`, "Cache-Control": "no-store", Vary: "Cookie" });
          res.end();
          return;
        }
        // A server package without welcome.html (it was once left out of the deploy zip) shows the app, not a 404.
        const hasWelcome = !user && fs.existsSync(path.join(root, "welcome.html"));
        serveStatic(res, hasWelcome ? "/welcome" : "/", root, url.search, await partnerLinksOn(sharedSettings));
        return;
      }
      // The admin page: sign in first, and only administrators get it (everyone else goes back to the app).
      if (url.pathname === "/admin" || url.pathname === "/admin/podroze") {
        const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE)).catch(() => null);
        if (!user) {
          authRedirect(res, `/login?returnTo=${encodeURIComponent("/admin")}`);
          return;
        }
        if (!isAppAdmin(user)) {
          authRedirect(res, "/plan");
          return;
        }
        const travel = url.pathname === "/admin/podroze";
        markTraveller(res, travel);
        if (travel) {
          authRedirect(res, travellerPath(url.searchParams.get("dalej")));
          return;
        }
        serveStatic(res, url.pathname, root, url.search);
        return;
      }
      // One sign-out for the Podavo family: Voyage signs out, then Podavo Clean (podavo.pl/wyloguj) does too and shows
      // the one sign-in page (podavo.pl/zaloguj). Coming from there (z=clean), straight to that page. A top-level GET, so it works across sites.
      if (url.pathname === "/wyloguj" && (req.method === "GET" || req.method === "HEAD")) {
        await auth.revokeSession(readCookie(req, SESSION_COOKIE)).catch(() => {});
        clearSessionCookie(res);
        const group = podavoGroupUrl();
        authRedirect(res, !group ? "/login" : url.searchParams.get("z") === "clean" ? `${group}/zaloguj` : `${group}/wyloguj`);
        return;
      }
      if (url.pathname === "/login") {
        const user = await auth.resolveSession(readCookie(req, SESSION_COOKIE));
        if (user) {
          authRedirect(res, safeReturnTo(url.searchParams.get("returnTo")));
          return;
        }
        // One sign-in page for the Podavo family: the group page signs in, then opens Voyage at returnTo (no second
        // sign-in). Trip invitations too: podavo.pl brings the person back also while podavo.voyage is closed there.
        const group = podavoGroupUrl();
        // Inside Podavo's frame: stay on this page (app.embed.js asks Podavo to sign in again), no group page in the frame.
        const next = safeReturnTo(url.searchParams.get("returnTo"));
        if (group && !inFrame(req)) {
          authRedirect(res, `${group}/zaloguj?${new URLSearchParams({ aplikacja: "voyage", ...(next !== "/" ? { dalej: next } : {}) })}`);
          return;
        }
        serveStatic(res, url.pathname, root, url.search);
        return;
      }
      if (url.pathname === "/assets/login.css" || url.pathname === "/assets/login.js") {
        serveStatic(res, url.pathname, root, url.search);
        return;
      }
      // Approving a TV needs the phone's own session; sign-in comes back here with the code.
      if (url.pathname === "/tv/link" && !(await auth.resolveSession(readCookie(req, SESSION_COOKIE)).catch(() => null))) {
        authRedirect(res, `/login?returnTo=${encodeURIComponent(url.pathname + url.search)}`);
        return;
      }
      const drivePage = APP_PAGES.has(url.pathname) || url.pathname === "/welcome";
      serveStatic(res, url.pathname, root, url.search, drivePage && await partnerLinksOn(sharedSettings));
    } catch (error) {
      if (res.headersSent) {
        res.destroy(error);
        return;
      }
      const status = error.statusCode || (error instanceof TypeError ? 400 : 500);
      if (status >= 500) console.error("Request failed:", error.message);
      json(res, status, { error: status >= 500 ? "Nie udało się wykonać żądania." : error.message });
    }
  });
}

// Networks that inspect HTTPS (such as Zscaler) re-sign traffic with a root that only the OS trusts.
function trustSystemCertificates() {
  if (typeof tls.getCACertificates !== "function" || typeof tls.setDefaultCACertificates !== "function") return;
  tls.setDefaultCACertificates([...new Set([...tls.getCACertificates("default"), ...tls.getCACertificates("system")])]);
}

async function main() {
  trustSystemCertificates();
  const sql = require("mssql");
  const pool = await new sql.ConnectionPool(createSqlConfig()).connect();
  // A dropped database connection must not take the whole server down (an "error" nobody listens for does); the pool opens a new one.
  pool.on("error", (error) => console.error("Database connection:", error.message));
  const settingsStore = { readSetting: (key) => readSetting(pool, key), saveSetting: (key, value) => saveSetting(pool, key, value) };
  const plans = createPlans({ pool, ...settingsStore });
  const payments = createPayments({ pool, plans, ...settingsStore });
  const llmSettings = createLlmSettings({ read: settingsStore.readSetting, save: settingsStore.saveSetting });
  llmSettings.start();
  const llm = createLlm({ settings: llmSettings });
  const aiAgents = createAiAgents({ read: settingsStore.readSetting, save: settingsStore.saveSetting });
  aiAgents.start();
  const infra = createInfra();
  const auth = createAuthService(pool, { admitNewUser: (email) => plans.assertRoomForNewUser(email), onSignIn: (user) => tripInvites.claimForUser(user) });
  const tripInvites = createTripInvites({ repo: createInviteRepo(pool), getFavorites: (userId) => auth.getFavorites(userId), sendEmail: (message) => auth.sendNotice(message), emailEnabled: () => isEmailConfigured(),
    sendPush: (userIds, message) => push.send(userIds, message) });
  const tripTrail = createTripTrail({ repo: createTrailRepo(pool) });
  tripTrail.start();
  const timetables = createTimetableStore();
  timetables.start();
  const snapshots = createSnapshots(pool);
  const schedules = createScheduleStore({
    timetables,
    snapshots,
    database: {
      importedHash: (agency) => importedHash(pool, agency),
      read: (agency) => readSchedule(pool, agency),
      replace: (agency, payload) => replaceSchedule(pool, agency, payload),
    },
  });
  schedules.start();
  const plk = createPlkCollector({ snapshots, readKey: () => readSetting(pool, PLK_KEY_SETTING), saveKey: (value) => saveSetting(pool, PLK_KEY_SETTING, value) });
  plk.start();
  const live = createLiveCollector({ snapshots });
  live.start();
  const trackerDir = process.env.FLIGHT_TRACKER_DIR;
  const flights = createFlightStore({
    file: process.env.FLIGHT_FARES_FILE || (trackerDir ? trackerDatabase(trackerDir) : ""),
    database: {
      readFares: (day) => readFlightFares(pool, day),
      replaceFares: (rows) => replaceFlightFares(pool, rows),
      appendHistory: (rows) => appendFareHistory(pool, rows),
      readNetwork: () => readFlightNetwork(pool),
      saveNetwork: (network) => saveFlightNetwork(pool, network),
    },
  });
  flights.start();
  const collector = createFlightCollector({
    flights,
    updateNetwork: async ({ force = false } = {}) => {
      if (force || flights.networkIsStale()) await flights.saveNetwork(await readNetwork({ previous: flights.network(), wizz: async () => parseWizzMap(await wizz.readMap()) }));
    },
  });
  // Wizz Air timetable: the working API version is found at start and remembered in the database.
  const wizz = createWizzTimetable({ flights, toPln: createRates(), readVersion: () => readSetting(pool, "wizz-api-version").then((r) => r?.value || null), saveVersion: (v) => saveSetting(pool, "wizz-api-version", v) });
  wizz.start();
  const push = createPush({ db: createPushDatabase(pool) });
  push.start();
  // One Ryanair lookup for the whole app: trip searches and price alerts share its queue and its answers.
  const ryanair = createRyanairApi({ flights, toPln: createRates() });
  const alerts = createPriceAlerts({ db: createAlertDatabase(pool), flights, collector, sources: { RYANAIR: ryanair, WIZZ: wizz }, sendEmail: (message) => auth.sendNotice(message), sendPush: push.enabled() ? push.priceAlert : null });
  alerts.start();
  // Flights of saved trips whose price is not frozen: checked again every 8 hours.
  const tripPrices = createTripPrices({ db: createTripPriceDatabase(pool), flights, sources: { RYANAIR: ryanair, WIZZ: wizz } });
  tripPrices.start();
  const transitous = createTransitous();
  // Lines of every city with city transport are collected into the database a minute after start and every 6 hours.
  const cityTransit = createCityTransit({ transitous, store: snapshots });
  const sweepLines = () => cityTransit.refreshAllLines().catch((error) => console.warn("City lines:", error.message));
  const linesStart = setTimeout(sweepLines, 60 * 1000);
  const linesTimer = setInterval(sweepLines, 6 * 3600 * 1000);
  linesStart.unref?.(); linesTimer.unref?.();
  const transfers = createAirportTransfers({
    snapshots,
    transitous,
    toPln: createRates(),
    geocode: createGeocoder(),
    drive: createDrivingRouter(),
    database: {
      read: () => readAirportTransfers(pool),
      replace: (rows) => replaceAirportTransfers(pool, rows),
      readFares: () => readAirportFares(pool),
      replaceFares: (rows) => replaceAirportFares(pool, rows),
      readSetting: (key) => readSetting(pool, key),
      saveSetting: (key, value) => saveSetting(pool, key, value),
    },
  });
  transfers.ready().catch((error) => console.warn("Airport transfers could not load:", error.message));
  const server = createServer({
    auth,
    perf: createPerfTest({
      readSetting: async (key) => { const row = await readSetting(pool, key); try { return row?.value ? JSON.parse(row.value) : null; } catch { return null; } },
      saveSetting: (key, value) => saveSetting(pool, key, JSON.stringify(value)),
    }),
    push,
    tripInvites,
    tripTrail,
    sharedSettings: createSharedSettings({ read: (key) => readSetting(pool, key), save: (key, value) => saveSetting(pool, key, value) }),
    adminUsers: createAdminUsers(pool),
    transfers,
    cityTransit,
    timetables,
    snapshots,
    plk,
    flights,
    collector,
    alerts,
    wizz,
    ryanair,
    duffel: process.env.DUFFEL_ACCESS_TOKEN ? createDuffelApi({ flights, toPln: createRates() }) : null,
    aiPlanner: createAiPlanner({
      client: createAnthropicClient(),
      store: createPlanStore(pool),
      getFavorites: (userId) => auth.getFavorites(userId),
      getPreferences: (userId) => auth.getPreferences(userId),
      savePreferences: (userId, preferences) => auth.savePreferences(userId, preferences),
      forecast: (() => { const weather = createTripWeather(); return (q) => weather.forecast(q); })(),
      places: (() => { const osm = createNearby(); return (q) => osm.nearby(q); })(),
    }),
    plans,
    payments,
    llmSettings,
    llm,
    infra,
    aiAgents,
    cityAsk: createCityAsk({ llm: aiAgents.wrap(llm, "ask") }),
    pageAskOf: (sources) => createPageAsk({ ...sources, llm: aiAgents.wrap(llm, "ask"), leadTimes: (from, to) => readFareLeadTimes(pool, from, to).catch((error) => { console.error("Price history by lead time:", error.message); return null; }) }),
    // Dojazd z lotniska: ta sama droga do AI co „Zapytaj” i lista pakowania (karta „Zapytaj AI”: jej agent Foundry, model
    // z Admin → AI albo wspólny agent). Wspólny agent to zwykle agent planu zwiedzania, który oczekuje narzędzi aplikacji,
    // więc sam nie odpowiadał na prośbę o plan dojazdu (AI jest chwilowo niedostępne).
    transferAi: (() => { const geo = createGeocoder(); return createTransferAi({ llm: aiAgents.wrap(llm, "ask"), locate: async (q) => { const r = await geo(q, { world: true }); const p = r?.places?.[0]?.points?.[0]; return Array.isArray(p) ? p : null; }, toPln: createRates() }); })(),
    parkingAi: createParkingAi({ llm: aiAgents.wrap(llm, "ask") }),
    placeAboutAi: createPlaceAboutAi({ llm: aiAgents.wrap(llm, "ask") }),
    rideCostsAi: createRideCostsAi({ llm: aiAgents.wrap(llm, "ask"), toPln: createRates() }),
    packingAi: createPackingAi({ llm: aiAgents.wrap(llm, "ask"), forecast: (() => { const weather = createTripWeather(); return (q) => weather.forecast(q); })() }),
    planAgent: createPlanAgent({
      llm: aiAgents.wrap(llm, "agent"),
      nearby: (() => { const osm = createNearby(); return (q) => osm.nearby(q); })(),
      forecast: (() => { const weather = createTripWeather(); return (q) => weather.forecast(q); })(),
    }),
    explorePlans: createExplorePlans(pool),
    dayPlanner: createDayPlanner({ llm: aiAgents.wrap(llm, "day") }),
    placeCatalog: createPlaceCatalog(pool),
    photos: (() => {
      let storage = null;
      try { storage = photoStorageFromEnv(); } catch (error) { console.error("Photo storage:", error.message); }
      console.log(`Photo storage: ${storage ? storage.kind : "off"}`);
      return createPhotoApi({ repo: createPhotoRepo(pool), storage, getFavorites: (userId) => auth.getFavorites(userId), readBody });
    })(),
    database: {
      health: async () => pool.request().query("SELECT 1 AS ok"),
      getSchedule: (agency, sourceKey) => getSchedule(pool, agency, sourceKey),
      replaceSchedule: (agency, payload) => replaceSchedule(pool, agency, payload),
    },
  });
  const port = Number(process.env.PORT || 3000);
  // HOST=127.0.0.1 keeps Node reachable only through the FastAPI front on the same machine.
  const host = process.env.HOST || undefined;
  server.listen(port, host, () => console.log(`Komunikacja is listening on http://${host || "localhost"}:${port}`));
  const close = () => server.close(async () => {
    timetables.stop();
    schedules.stop();
    plk.stop();
    live.stop();
    flights.stop();
    alerts.stop();
    tripPrices.stop();
    clearTimeout(linesStart); clearInterval(linesTimer);
    await pool.close();
    process.exit(0);
  });
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Unable to start the application:", error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  sharedModel, createServer, proxyGtfsSource, readJson, frameAncestors, inFrame };
