"use strict";

const sql = require("mssql");

// One calendar for every Podavo app: mdm.CalendarEvent in the shared accounts database podavo-mdm
// (database/mdm/CalendarEvent.sql). Each app keeps only its own rows there (AppCode), replaces them whenever its
// calendar changes, and reads the other apps' rows to show them read-only. podavo.voyage writes booked trips and
// blocked days; Podavo Clean writes agreed cleanings and private events. Before the table exists in podavo-mdm
// nothing is written and nothing is read, and the app works as before.

const APP = "voyage";
const KINDS = new Set(["trip", "off", "busy", "job"]);
const APPS = new Set(["voyage", "clean"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const MAX_EVENTS = 300;
const MISSING_TABLE = 208; // "Invalid object name": the migration has not been applied yet

const day = (value) => (typeof value === "string" && DAY.test(value) ? value : "");
const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

// First and last day of a saved trip, from its flight or, for a trip without a plane, from its stages
// (the same rules as groundDates and savedFlight in assets/app.js).
function tripDays(f) {
  if (f.flight && day(f.flight.day)) return { from: f.flight.day, to: day(f.flight.back) || f.flight.day };
  const legs = f.trip && f.trip.multi && Array.isArray(f.trip.legs) ? f.trip.legs : null;
  if (legs && legs.length && day(legs[0].day)) {
    const last = legs[legs.length - 1];
    const end = day(last.arrDay) || day(last.day);
    return { from: legs[0].day, to: end > legs[0].day ? end : legs[0].day };
  }
  const g = f.trip && f.trip.ground;
  if (g && g.out && day(g.out.day)) {
    const stages = Array.isArray(g.legs) && g.legs.length ? g.legs : [g.out];
    const end = day(g.back && g.back.day) || day(g.roundBack) || day(stages[stages.length - 1].day);
    return { from: g.out.day, to: end > g.out.day ? end : g.out.day };
  }
  const m = /^f:[A-Z]+\|[^|]*\|[A-Z]{3}\|[A-Z]{3}\|(\d{4}-\d{2}-\d{2})/.exec(f.id || "");
  return m ? { from: m[1], to: m[1] } : null;
}

// What podavo.voyage shares: the traveller's own trips ("Moje podróże") and the days they blocked.
// Plans still in the favourites are not shared: they are not decided yet.
function voyageEvents(favorites, blocks) {
  const out = [];
  for (const f of Array.isArray(favorites) ? favorites : []) {
    if (!f || f.type !== "trip" || f.status !== "booked") continue;
    const days = tripDays(f);
    if (!days) continue;
    out.push({ id: `t:${f.tid || f.id}`.slice(0, 60), kind: "trip", from: days.from, to: days.to, title: text(f.title, 200) || text(`${f.from} → ${f.to}`, 200) });
  }
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b || !day(b.from)) continue;
    out.push({ id: `b:${b.id}`.slice(0, 60), kind: b.kind === "busy" ? "busy" : "off", from: b.from, to: day(b.to) || b.from, title: text(b.note, 200) });
  }
  return out.slice(0, MAX_EVENTS);
}

// A row of another app, as the browser gets it: whole days, and hours when the event has them.
function fromRow(r) {
  const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const hm = (t) => (t == null ? "" : t instanceof Date ? t.toISOString().slice(11, 16) : String(t).slice(0, 5));
  const event = { app: r.AppCode, id: r.EventId, kind: r.KindCode, from: iso(r.StartsOn), to: iso(r.EndsOn), title: r.Title || "" };
  const start = hm(r.StartTime), end = hm(r.EndTime);
  if (TIME.test(start) && TIME.test(end)) Object.assign(event, { start, end });
  return event;
}

const missingTable = (error) => error && (error.number === MISSING_TABLE || /Invalid object name 'mdm\.CalendarEvent'/i.test(error.message || ""));

/** mdm: a pool for podavo-mdm, or a function that returns one (a promise is fine). */
function createSharedCalendar({ mdm, app = APP, log = console } = {}) {
  const pool = async () => (typeof mdm === "function" ? mdm() : mdm);
  let missingSince = 0; // after "no such table", ask again in ten minutes rather than on every save
  const skip = () => missingSince && Date.now() - missingSince < 600000;

  async function publish(accountId, events) {
    if (!accountId || skip()) return false;
    const rows = (events || []).filter((e) => KINDS.has(e.kind) && day(e.from) && day(e.to) >= e.from).map((e) => ({
      id: e.id, kind: e.kind, from: e.from, to: e.to, start: TIME.test(e.start || "") ? e.start : null, end: TIME.test(e.end || "") ? e.end : null, title: e.title || null,
    }));
    try {
      await (await pool()).request()
        .input("id", sql.VarChar(40), accountId).input("app", sql.VarChar(16), app)
        .input("rows", sql.NVarChar(sql.MAX), JSON.stringify(rows))
        .query(`
          SET XACT_ABORT ON;
          BEGIN TRANSACTION;
          DELETE FROM mdm.CalendarEvent WHERE AccountId = @id AND AppCode = @app;
          INSERT INTO mdm.CalendarEvent (AccountId, AppCode, EventId, KindCode, StartsOn, EndsOn, StartTime, EndTime, Title)
            SELECT @id, @app, j.id, j.kind, j.[from], j.[to], j.[start], j.[end], j.title
            FROM OPENJSON(@rows) WITH (id VARCHAR(60) '$.id', kind VARCHAR(12) '$.kind', [from] DATE '$.from', [to] DATE '$.to',
              [start] TIME(0) '$.start', [end] TIME(0) '$.end', title NVARCHAR(200) '$.title') AS j;
          COMMIT TRANSACTION;`);
      missingSince = 0;
      return true;
    } catch (error) {
      if (missingTable(error)) { missingSince = Date.now(); return false; }
      log.warn?.("Shared calendar not published:", error.message);
      return false;
    }
  }

  async function others(accountId) {
    if (!accountId || skip()) return [];
    try {
      const r = await (await pool()).request()
        .input("id", sql.VarChar(40), accountId).input("app", sql.VarChar(16), app)
        .query(`SELECT AppCode, EventId, KindCode, StartsOn, EndsOn, StartTime, EndTime, Title FROM mdm.CalendarEvent
                WHERE AccountId = @id AND AppCode <> @app AND EndsOn >= DATEADD(day, -400, CAST(SYSUTCDATETIME() AS date))
                ORDER BY StartsOn, EventId`);
      missingSince = 0;
      return r.recordset.filter((row) => APPS.has(row.AppCode) && KINDS.has(row.KindCode)).map(fromRow);
    } catch (error) {
      if (missingTable(error)) { missingSince = Date.now(); return []; }
      log.warn?.("Shared calendar not read:", error.message);
      return [];
    }
  }

  return { publish, others };
}

module.exports = { createSharedCalendar, voyageEvents, tripDays, fromRow };
