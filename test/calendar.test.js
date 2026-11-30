"use strict";

// Trip calendar: blocked days on the account (src/calendar.js, /api/calendar) and the calendar view (assets/app.calendar.js).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once } = require("node:events");
const test = require("node:test");
const { normalizeBlocks, MAX_BLOCKS } = require("../src/calendar");
const { createServer } = require("../src/server");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const t = (pl) => pl;
function loadPVCAL() { const context = {}; vm.runInNewContext(read("assets/app.calendar.js"), context); return context.PVCAL; }

test("blocked days keep only real days in order, a known kind and a short note", () => {
  const blocks = normalizeBlocks([
    { id: "later1", from: "2026-12-24", to: "2026-12-27", kind: "off", note: "  Święta  " },
    { id: "single", from: "2026-12-05", kind: "busy", extra: 1 },
    { id: "badday", from: "2026-02-30", to: "2026-03-01" },
    { id: "backwd", from: "2026-12-10", to: "2026-12-09" },
    { id: "toolong", from: "2026-01-01", to: "2027-06-01" },
    { id: "single", from: "2026-12-06", kind: "strange" },
    "nope",
  ]);
  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks[0], { id: "single", from: "2026-12-05", to: "2026-12-05", kind: "busy" });
  assert.equal(blocks[1].kind, "off"); // an unknown kind is a day off
  assert.notEqual(blocks[1].id, "single"); // ids stay unique
  assert.deepEqual(blocks[2], { id: "later1", from: "2026-12-24", to: "2026-12-27", kind: "off", note: "Święta" });
  assert.equal(normalizeBlocks(Array.from({ length: 300 }, () => ({ from: "2026-12-01" }))).length, MAX_BLOCKS);
  assert.deepEqual(normalizeBlocks({}), []);
});

async function startServer(tt, authOverrides) {
  const auth = {
    resolveSession: async (token) => (token === "test-session" ? { id: "user-1", email: "rider@example.com", displayName: "Rider" } : null),
    revokeSession: async () => {},
    ...authOverrides,
  };
  const server = createServer({ database: {}, auth });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  tt.after(() => new Promise((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}

test("the calendar needs an account, and blocked days are cleaned before saving", async (tt) => {
  const saved = [];
  const baseUrl = await startServer(tt, {
    getCalendarBlocks: async () => [{ id: "abc123", from: "2026-12-24", to: "2026-12-26", kind: "off" }],
    saveCalendarBlocks: async (userId, blocks) => saved.push({ userId, blocks }),
  });
  const session = { Cookie: "rzbus_session=test-session" };
  assert.equal((await fetch(`${baseUrl}/api/calendar`)).status, 401);
  assert.deepEqual(await (await fetch(`${baseUrl}/api/calendar`, { headers: session })).json(), { blocks: [{ id: "abc123", from: "2026-12-24", to: "2026-12-26", kind: "off" }], shared: [] });
  const body = JSON.stringify({ blocks: [{ id: "abc123", from: "2026-12-24", to: "2026-12-26", kind: "busy", owner: "x" }, { from: "bad" }] });
  assert.equal((await fetch(`${baseUrl}/api/calendar`, { method: "PUT", headers: session, body })).status, 403);
  const put = await fetch(`${baseUrl}/api/calendar`, { method: "PUT", headers: { ...session, Origin: baseUrl }, body });
  assert.equal(put.status, 200);
  assert.deepEqual(saved, [{ userId: "user-1", blocks: [{ id: "abc123", from: "2026-12-24", to: "2026-12-26", kind: "busy" }] }]);
  assert.equal((await fetch(`${baseUrl}/api/calendar`, { method: "DELETE", headers: { ...session, Origin: baseUrl } })).status, 405);
});

test("the calendar table has the shape of Podavo Clean's busy blocks and is removed with the account", () => {
  const schema = read("database/schema.sql");
  assert.match(schema, /CREATE TABLE dbo\.CalendarBlock \(/);
  assert.match(schema, /CONSTRAINT CK_CalendarBlock_Range CHECK \(ends_on >= starts_on\)/);
  assert.match(read("src/auth.js"), /DELETE FROM dbo\.CalendarBlock WHERE user_id = @userId/);
});

test("month grid starts on Monday and covers whole weeks", () => {
  const C = loadPVCAL();
  const days = C.monthDays("2026-12"); // 1 Dec 2026 is a Tuesday
  assert.equal(days[0], "2026-11-30");
  assert.equal(days.length, 35);
  assert.equal(days.at(-1), "2027-01-03");
  assert.equal(C.monthDays("2026-03").length, 42); // 1 Mar 2026 is a Sunday
  assert.equal(C.shiftMonth("2026-12", 1), "2027-01");
  assert.equal(C.shiftMonth("2026-01", -1), "2025-12");
});

test("trips, saved plans and blocked days become calendar events across their days", () => {
  const C = loadPVCAL();
  const trips = [
    { key: "k1", tid: "trip01", title: "Lizbona", route: "Rzeszów → Lizbona", from: "2026-12-10", to: "2026-12-14", status: "booked" },
    { key: "k2", tid: "plan01", title: "Rzym", route: "Rzeszów → Rzym", from: "2026-12-12", to: "", status: "planned" },
    { key: "", tid: "shar01", title: "Ryga", from: "2026-12-20", to: "2026-12-22", status: "booked", shared: true },
  ];
  const blocks = [{ id: "off001", from: "2026-12-12", to: "2026-12-13", kind: "off", note: "Weekend" }, { id: "busy01", from: "2026-12-12", to: "2026-12-12", kind: "busy" }];
  const list = C.events(trips, blocks, t);
  assert.deepEqual([...C.onDay(list, "2026-12-12").map((e) => e.tone)], ["trip", "off", "plan", "busy"]); // by first day, then longer first
  assert.equal(list.find((e) => e.tid === "shar01").tone, "trip");
  assert.equal(list.find((e) => e.blockId === "busy01").title, "Zajęty");
  assert.deepEqual([...C.conflicts({ from: "2026-12-14", to: "2026-12-15" }, trips, blocks, t)], ["Lizbona"]);
  assert.deepEqual([...C.conflicts({ id: "off001", from: "2026-12-13", to: "2026-12-13" }, trips, blocks, t)], ["Lizbona"]); // not itself

  const html = C.render({ state: { month: "2026-12", selected: "2026-12-12", form: null }, trips, blocks, today: "2026-12-01", signedIn: true, loaded: true, t });
  assert.match(html, /data-cal-day="2026-12-12"[^>]*aria-selected="true"/);
  assert.match(html, /data-fav-open="k1"/); // own trips open from the favourites
  assert.doesNotMatch(html, /data-fav-open=""/);
  assert.match(html, /data-cal-remove="off001"/);
  assert.match(html, /Wolne dni przed Tobą: <b>2<\/b>/);
  const guest = C.render({ state: { month: "2026-12", selected: "2026-12-12" }, trips, blocks: [], today: "2026-12-01", signedIn: false, t });
  assert.match(guest, /Zaloguj się, aby blokować dni/);
  assert.doesNotMatch(guest, /data-cal-add/);
  const form = C.render({ state: { month: "2026-12", selected: "2026-12-12", form: { from: "2026-12-12", to: "2026-12-13", kind: "busy", note: "<x>", conflicts: ["Lizbona"] } }, trips, blocks, today: "2026-12-01", signedIn: true, t });
  assert.match(form, /value="busy" checked/);
  assert.match(form, /value="&lt;x&gt;"/);
  assert.match(form, /W tych dniach masz też: Lizbona/);
});

test("the calendar is a tab of Moje podróże, loaded before app.js and cached offline", () => {
  const html = read("index.html");
  assert.ok(html.indexOf("/assets/app.calendar.js") > 0 && html.indexOf("/assets/app.calendar.js") < html.indexOf("/assets/app.js\""));
  assert.ok(html.includes("/assets/app.calendar.css"));
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.calendar\.js', '\/assets\/app\.calendar\.css'/);
  const app = read("assets/app.js");
  assert.match(app, /btn\('calendar','calendar','Kalendarz','Calendar'\)/, "Kalendarz is one of the three views of Moje podróże");
  assert.match(app, /pageHash\(\)==='#calendar'\?'calendar'/);
  assert.match(app, /fetch\('\/api\/calendar',\{method:'PUT'/);
});

// Shared calendar with the other Podavo apps (src/shared-calendar.js, mdm.CalendarEvent in podavo-mdm).
const { createSharedCalendar, voyageEvents, tripDays } = require("../src/shared-calendar");

test("only booked trips and blocked days go to the shared calendar", () => {
  const favorites = [
    { type: "trip", status: "booked", tid: "trip01", from: "Rzeszów", to: "Lizbona", title: "Lizbona z Kasią", flight: { from: "RZE", to: "LIS", day: "2026-12-10", back: "2026-12-14" } },
    { type: "trip", status: "planned", tid: "plan01", from: "Katowice", to: "Rzym", flight: { from: "KTW", to: "FCO", day: "2026-12-18", back: "" } },
    { type: "trip", status: "booked", tid: "trip02", from: "Rzeszów", to: "Gdańsk", trip: { ground: { out: { day: "2027-01-05" }, back: { day: "2027-01-07" } } } },
    { type: "stop", view: "ztm", name: "Rynek" },
  ];
  const events = voyageEvents(favorites, [{ id: "blk001", from: "2026-12-24", to: "2026-12-26", kind: "off", note: "Święta" }, { id: "blk002", from: "2026-12-08", to: "2026-12-08", kind: "busy" }]);
  assert.deepEqual(events, [
    { id: "t:trip01", kind: "trip", from: "2026-12-10", to: "2026-12-14", title: "Lizbona z Kasią" },
    { id: "t:trip02", kind: "trip", from: "2027-01-05", to: "2027-01-07", title: "Rzeszów → Gdańsk" },
    { id: "b:blk001", kind: "off", from: "2026-12-24", to: "2026-12-26", title: "Święta" },
    { id: "b:blk002", kind: "busy", from: "2026-12-08", to: "2026-12-08", title: "" },
  ]);
  assert.deepEqual(tripDays({ trip: { multi: true, legs: [{ day: "2027-02-01" }, { day: "2027-02-03", arrDay: "2027-02-04" }] } }), { from: "2027-02-01", to: "2027-02-04" });
  assert.equal(tripDays({ trip: {} }), null);
});

function fakeMdm(handler) {
  const calls = [];
  const pool = { request() { const inputs = {}; return { input(name, _type, value) { inputs[name] = value; return this; }, async query(text) { calls.push({ text, inputs }); return handler(text, inputs); } }; } };
  return { pool, calls };
}

test("the shared calendar replaces this app's rows and reads only the other apps' events", async () => {
  const { pool, calls } = fakeMdm((text) => (text.startsWith("SELECT") ? { recordset: [
    { AppCode: "clean", EventId: "busy:b1", KindCode: "busy", StartsOn: new Date("2026-12-12T00:00:00Z"), EndsOn: new Date("2026-12-12T00:00:00Z"), StartTime: new Date("1970-01-01T08:00:00Z"), EndTime: new Date("1970-01-01T16:00:00Z"), Title: "Dentysta" },
    { AppCode: "clean", EventId: "job:o1", KindCode: "job", StartsOn: new Date("2026-12-15T00:00:00Z"), EndsOn: new Date("2026-12-15T00:00:00Z"), StartTime: null, EndTime: null, Title: "Mycie okien" },
    { AppCode: "other", EventId: "x", KindCode: "busy", StartsOn: new Date("2026-12-15T00:00:00Z"), EndsOn: new Date("2026-12-15T00:00:00Z"), Title: "?" },
  ] } : { recordset: [] }));
  const cal = createSharedCalendar({ mdm: pool });
  assert.equal(await cal.publish("acc-1", [{ id: "t:x", kind: "trip", from: "2026-12-10", to: "2026-12-14", title: "Lizbona" }, { id: "bad", kind: "trip", from: "2026-12-10", to: "2026-12-01" }]), true);
  assert.match(calls[0].text, /DELETE FROM mdm\.CalendarEvent WHERE AccountId = @id AND AppCode = @app/);
  assert.equal(calls[0].inputs.app, "voyage");
  assert.deepEqual(JSON.parse(calls[0].inputs.rows), [{ id: "t:x", kind: "trip", from: "2026-12-10", to: "2026-12-14", start: null, end: null, title: "Lizbona" }]);
  assert.deepEqual(await cal.others("acc-1"), [
    { app: "clean", id: "busy:b1", kind: "busy", from: "2026-12-12", to: "2026-12-12", title: "Dentysta", start: "08:00", end: "16:00" },
    { app: "clean", id: "job:o1", kind: "job", from: "2026-12-15", to: "2026-12-15", title: "Mycie okien" },
  ]);
  assert.match(calls[1].text, /AppCode <> @app/);
  assert.deepEqual(await cal.others(""), []); // no account id, no query
  assert.equal(calls.length, 2);
});

test("before the table exists in podavo-mdm the shared calendar stays quiet", async () => {
  const { pool, calls } = fakeMdm(() => { const e = new Error("Invalid object name 'mdm.CalendarEvent'."); e.number = 208; throw e; });
  const cal = createSharedCalendar({ mdm: pool, log: { warn: () => assert.fail("no warning for a missing table") } });
  assert.equal(await cal.publish("acc-1", []), false);
  assert.deepEqual(await cal.others("acc-1"), []); // not asked again for a while
  assert.equal(calls.length, 1);
});

test("Clean's events show read-only in the trip calendar, with their hours", () => {
  const C = loadPVCAL();
  const shared = [{ app: "clean", id: "busy:b1", kind: "busy", from: "2026-12-12", to: "2026-12-12", title: "Dentysta", start: "08:00", end: "16:00" }, { app: "clean", id: "job:o1", kind: "job", from: "2026-12-12", to: "2026-12-12", title: "" }];
  const html = C.render({ state: { month: "2026-12", selected: "2026-12-12" }, trips: [], blocks: [], shared, today: "2026-12-01", signedIn: true, loaded: true, t });
  assert.match(html, /tcal-chip--clean/);
  assert.match(html, /<b>Dentysta<\/b>/);
  assert.match(html, /08:00–16:00/);
  assert.match(html, /<b>Sprzątanie<\/b>/);
  assert.match(html, /href="\/api\/auth\/sso\/clean"/);
  assert.doesNotMatch(html, /data-cal-remove/); // nothing of Clean can be changed here
  assert.match(html, /Z Podavo Clean/); // in the legend only when there is something from Clean
  assert.doesNotMatch(C.render({ state: { month: "2026-12" }, trips: [], blocks: [], today: "2026-12-01", signedIn: true, t }), /Z Podavo Clean/);
  assert.deepEqual([...C.conflicts({ from: "2026-12-12", to: "2026-12-12" }, [], [], t, shared)], ["Dentysta", "Sprzątanie"]);
});

test("the calendar shows both apps by default, or only Clean / only Voyage entries", () => {
  const PVCAL = loadPVCAL();
  const trips = [{ key: "k1", tid: "t1", title: "Dubrownik", from: "2026-12-04", to: "2026-12-08", status: "booked" }];
  const blocks = [{ id: "b1", from: "2026-12-10", to: "2026-12-10", kind: "off" }];
  const shared = [{ app: "clean", id: "c1", kind: "job", from: "2026-12-05", start: "10:00", end: "12:00", title: "Sprzątanie mieszkania" }];
  const base = { trips, blocks, shared, today: "2026-11-30", signedIn: true, loaded: true, t };
  const html = (app, apps = true) => PVCAL.render({ ...base, apps, state: { month: "2026-12", selected: "2026-12-05", app } });
  const both = html(undefined);
  assert.match(both, /data-cal-app="all" aria-pressed="true"/, "Wszystko is the default");
  assert.match(both, /Tylko Clean/);
  assert.match(both, /Tylko Voyage/);
  assert.match(both, /Sprzątanie mieszkania/);
  assert.match(both, /Dubrownik/);
  const clean = html("clean");
  assert.match(clean, /data-cal-app="clean" aria-pressed="true"/);
  assert.match(clean, /Sprzątanie mieszkania/);
  assert.doesNotMatch(clean, /Dubrownik/);
  assert.doesNotMatch(clean, /tcal-dot--trip/, "legend follows the filter");
  const voyage = html("voyage");
  assert.doesNotMatch(voyage, /Sprzątanie mieszkania/);
  assert.match(voyage, /Dubrownik/);
  assert.doesNotMatch(html("clean", false), /data-cal-app/, "no switch without the Podavo group");
  assert.match(html("clean", false), /Dubrownik/, "and no filtering then");
});
