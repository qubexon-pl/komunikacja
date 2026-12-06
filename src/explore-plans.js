"use strict";

// Local exploring plans (docs/LOCAL_EXPLORING.md, stage 1): one document per plan, kept in dbo.ExplorePlan instead of
// inside the saved trip (a saved trip is limited to 60 kB and 20 items per list, a collection of places is not).
// A trip can hold several plans (one per city by default; "Plan B" later). The document comes from the browser, so it
// is cleaned here: known fields, short strings, finite numbers, bounded lists. Writes carry the version they were made
// from; a write over a newer version is refused (409) so two devices never silently overwrite each other.

const sql = require("mssql");

const MAX_PLANS_PER_TRIP = 12;
const MAX_PLACES = 120;
const MAX_DAYS = 31;
const MAX_DOC = 200 * 1024;
const ID = /^[a-z0-9]{6,24}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const PRIORITY = new Set(["must", "pref", "opt"]);
const MODES = new Set(["walk", "transit", "car", "taxi", "bike", "ferry"]);
const PACE = new Set(["easy", "normal", "fast"]);
const START = new Set(["home", "centre", "custom"]);

const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const num = (value, min, max) => (Number.isFinite(+value) && value !== "" && value !== null && +value >= min && +value <= max ? +value : null);
const coord = (lat, lon) => {
  const a = num(lat, -90, 90), b = num(lon, -180, 180);
  return a === null || b === null ? null : { lat: Math.round(a * 1e5) / 1e5, lon: Math.round(b * 1e5) / 1e5 };
};
const url = (value) => (/^https:\/\/[^\s"'<>]{4,400}$/.test(value || "") ? value : "");

function placeOf(p) {
  if (!p || typeof p !== "object" || !ID.test(p.id || "") || !text(p.name)) return null;
  const out = { id: p.id, name: text(p.name, 120) };
  const at = coord(p.lat, p.lon);
  if (at) Object.assign(out, at);
  for (const [k, max] of [["wiki", 120], ["key", 120], ["kind", 30], ["note", 400], ["desc", 400], ["area", 80], ["from", 10], ["fromName", 120]]) {
    const v = text(p[k], max);
    if (v) out[k] = v;
  }
  for (const k of ["url", "img"]) if (url(p[k])) out[k] = p[k];
  const min = num(p.min, 5, 600);
  if (min !== null) out.min = Math.round(min);
  out.priority = PRIORITY.has(p.priority) ? p.priority : "pref";
  out.day = DAY.test(p.day || "") ? p.day : "";
  const order = num(p.order, 0, 10000);
  if (out.day && order !== null) out.order = Math.round(order);
  if (p.fixed && typeof p.fixed === "object" && DAY.test(p.fixed.day || "") && TIME.test(p.fixed.time || "")) out.fixed = { day: p.fixed.day, time: p.fixed.time };
  if (p.visited === true) { out.visited = true; const at = num(p.visitedAt, 0, 9e15); if (at !== null) out.visitedAt = Math.round(at); }
  if (p.skipped === true) out.skipped = true;
  if (p.custom === true) out.custom = true;
  // A place with its own plan (e.g. another town): one stop in the day, with its own ordered list of stops.
  if (p.sub && typeof p.sub === "object") {
    const stops = [];
    for (const x of Array.isArray(p.sub.stops) ? p.sub.stops : []) {
      if (!x || !ID.test(x.id || "") || !text(x.name) || stops.some((y) => y.id === x.id)) continue;
      const stop = { id: x.id, name: text(x.name, 120) }, at2 = coord(x.lat, x.lon);
      if (at2) Object.assign(stop, at2);
      for (const [k, max] of [["wiki", 120], ["kind", 30]]) { const v = text(x[k], max); if (v) stop[k] = v; }
      const m = num(x.min, 5, 480);
      stop.min = m === null ? 60 : Math.round(m);
      stops.push(stop);
      if (stops.length === 20) break;
    }
    out.sub = { stops };
  }
  const from = coord(p.fromLat, p.fromLon);
  if (from) { out.fromLat = from.lat; out.fromLon = from.lon; }
  // Per-stretch choices of the day editor: how to get to this place (walk / car / public transport) and a public
  // transport connection chosen in "Transport i okolica" (times, stages and source kept as found).
  if (["walk", "car", "transit"].includes(p.legMode)) out.legMode = p.legMode;
  if (p.ride && typeof p.ride === "object" && TIME.test(p.ride.dep || "") && TIME.test(p.ride.arr || "")) {
    const steps = (Array.isArray(p.ride.steps) ? p.ride.steps : []).slice(0, 8).map((x) => ({ kind: text(x?.kind, 12), line: text(x?.line, 20), from: text(x?.from, 80), to: text(x?.to, 80), dep: TIME.test(x?.dep || "") ? x.dep : "", arr: TIME.test(x?.arr || "") ? x.arr : "" }));
    out.ride = { dep: p.ride.dep, arr: p.ride.arr, minutes: Math.round(num(p.ride.minutes, 1, 600) ?? 0), steps, source: text(p.ride.source, 60) || "Komunikacja", from: text(p.ride.from, 80), to: text(p.ride.to, 80) };
  }
  const added = num(p.added, 0, 9e15);
  if (added !== null) out.added = Math.round(added);
  return out;
}

// Day settings: the same fields for the trip defaults and for one day's own settings (only what was set).
function settingsOf(s) {
  if (!s || typeof s !== "object") return {};
  const out = {};
  if (TIME.test(s.start || "")) out.start = s.start;
  if (TIME.test(s.end || "")) out.end = s.end;
  const budget = num(s.budget, 30, 900);
  if (budget !== null) out.budget = Math.round(budget);
  if (START.has(s.startFrom)) out.startFrom = s.startFrom;
  if (START.has(s.endAt)) out.endAt = s.endAt;
  for (const k of ["startName", "endName", "title"]) { const v = text(s[k], 120); if (v) out[k] = v; }
  const st = coord(s.startLat, s.startLon);
  if (st) { out.startLat = st.lat; out.startLon = st.lon; }
  const en = coord(s.endLat, s.endLon);
  if (en) { out.endLat = en.lat; out.endLon = en.lon; }
  if (typeof s.returnHome === "boolean") out.returnHome = s.returnHome;
  if (Array.isArray(s.modes)) { const m = [...new Set(s.modes.filter((x) => MODES.has(x)))]; if (m.length) out.modes = m; }
  if (s.mode === "walk" || s.mode === "car") out.mode = s.mode;
  const walkKm = num(s.maxWalkKm, 0.5, 40);
  if (walkKm !== null) out.maxWalkKm = walkKm;
  if (PACE.has(s.pace)) out.pace = s.pace;
  if (typeof s.meal === "boolean") out.meal = s.meal;
  const mealMin = num(s.mealMin, 15, 180);
  if (mealMin !== null) out.mealMin = Math.round(mealMin);
  if (typeof s.rest === "boolean") out.rest = s.rest;
  if (typeof s.stepFree === "boolean") out.stepFree = s.stepFree;
  // "Dokończ plan dnia": the day is marked ready (cleared again when the day is cleared).
  if (s.ready === true) out.ready = true;
  const transport = num(s.transportBudget, 0, 100000);
  if (transport !== null) out.transportBudget = Math.round(transport);
  // Sightseeing mode of the day: when it started and the extra breaks taken (after which place, how long).
  if (s.run && typeof s.run === "object") {
    const run = {};
    const started = num(s.run.started, 0, 9e15);
    if (started !== null) run.started = Math.round(started);
    if (Array.isArray(s.run.breaks)) {
      const breaks = s.run.breaks.filter((b) => b && (b.after === "_start" || ID.test(b.after || "")) && num(b.min, 5, 240) !== null).slice(0, 12).map((b) => ({ after: b.after, min: Math.round(b.min) }));
      if (breaks.length) run.breaks = breaks;
    }
    if (s.run.done === true) run.done = true;
    if (Object.keys(run).length) out.run = run;
  }
  return out;
}

function normalizePlan(doc) {
  if (!doc || typeof doc !== "object") return null;
  const seen = new Set(), places = [];
  for (const p of Array.isArray(doc.places) ? doc.places : []) {
    const place = placeOf(p);
    if (!place || seen.has(place.id)) continue;
    seen.add(place.id);
    places.push(place);
    if (places.length === MAX_PLACES) break;
  }
  const days = {};
  if (doc.days && typeof doc.days === "object") {
    for (const [day, s] of Object.entries(doc.days).slice(0, MAX_DAYS)) if (DAY.test(day)) { const v = settingsOf(s); if (Object.keys(v).length) days[day] = v; }
  }
  const out = { city: text(doc.city, 120), title: text(doc.title, 80), places, days, defaults: settingsOf(doc.defaults) };
  if (/^[A-Za-z_]+\/[A-Za-z_\-]+(\/[A-Za-z_\-]+)?$/.test(doc.tz || "")) out.tz = doc.tz;
  if (doc.migrated === true) out.migrated = true;
  return JSON.stringify(out).length <= MAX_DOC ? out : null;
}

const conflict = () => Object.assign(new Error("Plan zmienił się na innym urządzeniu. Wczytaj go ponownie."), { status: 409 });
const bad = (message) => Object.assign(new Error(message), { status: 400 });
// Before `npm run db:migrate` the table does not exist: the API says so and the app keeps plans on the device.
const missing = (error) => /Invalid object name 'dbo\.ExplorePlan'/i.test(error?.message || "");
const notMigrated = () => Object.assign(new Error("Plany zwiedzania czekają na aktualizację bazy danych."), { status: 503, code: "not-migrated" });

function createExplorePlans(pool) {
  const run = async (fn) => { try { return await fn(); } catch (error) { if (missing(error)) throw notMigrated(); throw error; } };
  const rowOf = (r) => ({ id: r.plan_id, trip: r.trip_tid, version: r.version, updatedAt: new Date(r.updated_at).toISOString(), ...JSON.parse(r.doc) });
  return {
    async list(userId, tripTid) {
      if (!ID.test(tripTid || "")) throw bad("Nieprawidłowa podróż.");
      return run(async () => {
        const r = await pool.request().input("userId", sql.UniqueIdentifier, userId).input("trip", sql.VarChar(24), tripTid)
          .query("SELECT plan_id, trip_tid, doc, version, updated_at FROM dbo.ExplorePlan WHERE user_id = @userId AND trip_tid = @trip ORDER BY updated_at;");
        return r.recordset.map(rowOf);
      });
    },
    // Every plan of a user in one query (the trip list: no query per trip).
    async listAll(userId) {
      return run(async () => {
        const r = await pool.request().input("userId", sql.UniqueIdentifier, userId)
          .query("SELECT TOP 600 plan_id, trip_tid, doc, version, updated_at FROM dbo.ExplorePlan WHERE user_id = @userId;");
        return r.recordset.map(rowOf);
      });
    },
    async save(userId, planId, tripTid, input, version) {
      if (!ID.test(planId || "") || !ID.test(tripTid || "")) throw bad("Nieprawidłowy plan.");
      const doc = normalizePlan(input);
      if (!doc) throw bad("Plan jest nieprawidłowy albo za duży.");
      return run(async () => {
        const r = await pool.request()
          .input("userId", sql.UniqueIdentifier, userId).input("planId", sql.VarChar(24), planId).input("trip", sql.VarChar(24), tripTid)
          .input("doc", sql.NVarChar(sql.MAX), JSON.stringify(doc)).input("version", sql.Int, Number.isInteger(version) ? version : 0)
          .input("max", sql.Int, MAX_PLANS_PER_TRIP)
          .query(`
            SET XACT_ABORT ON; BEGIN TRAN;
            DECLARE @current INT = (SELECT version FROM dbo.ExplorePlan WITH (UPDLOCK, SERIALIZABLE) WHERE user_id = @userId AND plan_id = @planId);
            IF @current IS NULL
            BEGIN
              IF (SELECT COUNT(*) FROM dbo.ExplorePlan WHERE user_id = @userId AND trip_tid = @trip) >= @max
                SELECT -2 AS version;
              ELSE
              BEGIN
                INSERT INTO dbo.ExplorePlan (user_id, plan_id, trip_tid, doc, version) VALUES (@userId, @planId, @trip, @doc, 1);
                SELECT 1 AS version;
              END
            END
            ELSE IF @current <> @version SELECT -1 AS version;
            ELSE
            BEGIN
              UPDATE dbo.ExplorePlan SET doc = @doc, trip_tid = @trip, version = @current + 1, updated_at = SYSUTCDATETIME() WHERE user_id = @userId AND plan_id = @planId;
              SELECT @current + 1 AS version;
            END
            COMMIT;`);
        const v = r.recordset[0]?.version;
        if (v === -1) throw conflict();
        if (v === -2) throw bad(`Jedna podróż może mieć do ${MAX_PLANS_PER_TRIP} planów zwiedzania.`);
        return { id: planId, trip: tripTid, version: v, ...doc };
      });
    },
    async remove(userId, planId) {
      if (!ID.test(planId || "")) throw bad("Nieprawidłowy plan.");
      return run(async () => {
        await pool.request().input("userId", sql.UniqueIdentifier, userId).input("planId", sql.VarChar(24), planId)
          .query("DELETE FROM dbo.ExplorePlan WHERE user_id = @userId AND plan_id = @planId;");
      });
    },
  };
}

// What the trip dashboard shows about the sightseeing plans of a trip (all cities together): places collected, days
// with a plan, places without a day, today's places and the next place of today's (or the next) planned day.
function summarizePlans(plans, today = "") {
  const places = (plans || []).flatMap((p) => (Array.isArray(p.places) ? p.places : []));
  const days = [...new Set(places.filter((x) => x.day).map((x) => x.day))].sort();
  const todayList = places.filter((x) => x.day === today && !x.skipped).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const nextDay = todayList.length ? today : days.find((d) => d > today) || "";
  const pending = places.filter((x) => x.day === nextDay && !x.visited && !x.skipped).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return {
    collected: places.length,
    plannedDays: days.length,
    unassigned: places.filter((x) => !x.day).length,
    today: todayList.length,
    todayDone: todayList.some((x) => x.visited),
    next: pending[0]?.name || "",
    nextDay,
  };
}

// The trip list's sightseeing line (same rule as PVT.exploreAgg in the browser): plans with content, unique places
// (one place in two plans counts once), entries on days and days with a plan.
function aggregatePlans(plans) {
  const ps = (plans || []).filter((p) => p && Array.isArray(p.places)), ids = new Set(), days = new Set();
  let entries = 0;
  for (const p of ps) for (const x of p.places) {
    ids.add(x.key || x.wiki || `${String(x.name || "").toLowerCase().trim()}|${x.lat != null ? (+x.lat).toFixed(3) : ""}|${x.lon != null ? (+x.lon).toFixed(3) : ""}`);
    if (x.day) { entries += 1; days.add(x.day); }
  }
  return { plans: ps.filter((p) => p.places.length || Object.keys(p.days || {}).length).length, places: ids.size, entries, days: days.size };
}

module.exports = { MAX_PLACES, MAX_PLANS_PER_TRIP, createExplorePlans, normalizePlan, settingsOf, summarizePlans, aggregatePlans };
