"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");
const JSZip = require("jszip");
const { sourceHash, validateSchedulePayload } = require("../src/database");
const { parseFeed } = require("../src/gtfs-import");
const { compactSchedule, createScheduleStore } = require("../src/schedule");

const EMPTY = { importedAt: "2026-12-01T00:00:00.000Z", routes: [{ id: "1" }], trips: [], stops: [], stopTimes: [], calendar: [], calendarDates: [], shapes: [] };

async function sampleZip() {
  const zip = new JSZip();
  zip.file("routes.txt", "route_id,route_short_name,route_long_name,route_type,route_color\n1_18,18,,3,DD3300\n");
  zip.file("stops.txt", "﻿stop_id,stop_name,stop_lat,stop_lon\n1,\"Dworzec, Główny\",50.04,22.00\n2,Lwowska,50.03,22.02\n");
  zip.file("trips.txt", "trip_id,route_id,service_id,trip_headsign,direction_id,shape_id\nt1,1_18,s1,Pienińska,1,sh1\nt2,gone,s1,Nie,0,sh1\n");
  zip.file("stop_times.txt", "trip_id,stop_sequence,stop_id,arrival_time,departure_time\nt1,1,1,20:05:00,20:05:30\nt1,2,2,25:10:00,\nt2,1,1,08:00:00,08:00:00\n");
  zip.file("shapes.txt", "shape_id,shape_pt_sequence,shape_pt_lat,shape_pt_lon\nsh1,2,50.03,22.02\nsh1,1,50.04,22.00\n");
  zip.file("calendar_dates.txt", "service_id,date,exception_type\ns1,20261105,1\n");
  return zip.generateAsync({ type: "nodebuffer" });
}

test("a feed becomes a schedule the database accepts", async () => {
  const payload = await parseFeed(await sampleZip(), "ztm", "gtfs:test");
  assert.doesNotThrow(() => validateSchedulePayload("ztm", payload));
  assert.equal(payload.routes[0].color, "#DD3300");
  assert.equal(payload.stops[0].name, "Dworzec, Główny");
  assert.deepEqual(payload.trips.map((trip) => trip.id), ["t1"]);
  assert.deepEqual(payload.stopTimes.map((row) => [row.sequence, row.arrival_seconds, row.departure_seconds]), [[1, 72300, 72330], [2, 90600, 90600]]);
  assert.deepEqual(payload.shapes[0].points, [[50.04, 22.0], [50.03, 22.02]]);
  assert.deepEqual(payload.calendarDates, [{ service_id: "s1", date: "20261105", exception_type: 1 }]);
});

test("PKS IDs are prefixed so they cannot clash with ZTM", async () => {
  const payload = await parseFeed(await sampleZip(), "pks", "gtfs:test");
  assert.equal(payload.routes[0].id, "pks:1_18");
  assert.equal(payload.trips[0].service, "pks:s1");
  assert.equal(payload.stopTimes[0].stop_id, "pks:1");
  assert.doesNotThrow(() => validateSchedulePayload("pks", payload));
});

function memorySnapshots() {
  const saved = new Map();
  return { saved, info: async (key) => saved.get(key) || null, save: async (key, snapshot) => { saved.set(key, snapshot); } };
}

function fakes({ stored = null, etag = '"v1"' } = {}) {
  const calls = { replace: 0, read: 0, parse: 0 };
  let hash = stored;
  const snapshots = memorySnapshots();
  return {
    calls,
    saved: snapshots.saved,
    store: createScheduleStore({
      snapshots,
      agencies: ["ztm"],
      timetables: { get: async () => ({ buffer: Buffer.from("zip"), etag }) },
      parse: async (buffer, agency, sourceKey) => { calls.parse += 1; return { sourceKey, stopTimes: [] }; },
      database: {
        importedHash: async () => hash,
        replace: async (agency, payload) => { calls.replace += 1; hash = sourceHash(payload.sourceKey); },
        read: async () => { calls.read += 1; return EMPTY; },
      },
    }),
  };
}

test("a new feed is imported once and its compressed copy stored", async () => {
  const { store, calls, saved } = fakes();
  assert.equal(saved.size, 0);
  await store.sync();
  await store.sync();
  assert.deepEqual(calls, { replace: 1, read: 1, parse: 1 });
  const copy = saved.get("schedule:ztm");
  assert.deepEqual(JSON.parse(zlib.gunzipSync(copy.body)), EMPTY);
  assert.deepEqual(JSON.parse(zlib.gunzipSync(saved.get("schedule2:ztm").body)), compactSchedule(EMPTY));
  assert.match(copy.etag, /^"[a-f0-9]{32}"$/);
});

test("after a restart an unchanged feed is read back without importing again", async () => {
  const { store, calls, saved } = fakes({ stored: sourceHash('gtfs:"v1"') });
  await store.sync();
  await store.sync();
  assert.deepEqual(calls, { replace: 0, read: 1, parse: 0 });
  assert.ok(saved.has("schedule:ztm"));
});

test("a database that only has the full copy gets the brief one after the update", async () => {
  const { store, calls, saved } = fakes({ stored: sourceHash('gtfs:"v1"') });
  saved.set("schedule:ztm", { etag: '"old"' });
  await store.sync();
  assert.deepEqual(calls, { replace: 0, read: 1, parse: 0 });
  assert.ok(saved.has("schedule2:ztm"));
});

// The app's own readers of both formats, run on empty maps.
function appMaps(reader, feed) {
  const source = fs.readFileSync(path.join(__dirname, "..", "assets/app.js"), "utf8");
  const code = source.slice(source.indexOf("function unpackSchedule(feed){"), source.indexOf("async function loadGtfsFeed("));
  const names = ["routes", "trips", "stops", "stopTimes", "cal", "calDates", "shapes"];
  const GT = Object.fromEntries(names.map((name) => [name, new Map()]));
  new Function("GT", "feed", `${code}\n${reader}(feed);`)(GT, JSON.parse(JSON.stringify(feed)));
  return GT;
}

test("the app reads the same timetable from the brief copy as from the full one", async () => {
  const stop = (id, lat) => ({ id, name: `Stop ${id}`, code: "", lat, lon: 22.01, agency: "pks" });
  const trip = (id, shape) => ({ id, route: "pks:1", service: "pks:s", headsign: "Rynek", dir: 1, shape, block: null, brigade: "2" });
  const call = (trip_id, sequence, stop_id, arrival_seconds, departure_seconds = arrival_seconds) => ({ trip_id, sequence, stop_id, arrival_seconds, departure_seconds });
  const full = {
    importedAt: "2026-12-01T00:00:00.000Z",
    routes: [{ id: "pks:1", short: "1", long: "", color: "#DD3300", text: null, type: 3, agency: "pks" }],
    stops: [stop("pks:a", 50.01), stop("pks:b", 50.02), stop("pks:c", 50.03)],
    trips: [trip("t1", "sh1"), trip("t2", "sh2"), trip("t3", null), trip("no-times", null)],
    stopTimes: [
      call("t1", 1, "pks:a", 3600), call("t1", 2, "pks:b", 3700, 3730), call("t1", 5, "pks:c", 3900),
      call("t2", 5, "pks:c", 90300), call("t2", 1, "pks:a", 90000), call("t2", 2, "pks:b", 90100, 90130), // out of order, after midnight
      call("t3", 0, "pks:c", 0), call("t3", 1, "pks:c", 60),
    ],
    calendar: [{ service_id: "pks:s", days: [true, true, true, true, true, false, false], start: "20261201", end: "20261231" }],
    calendarDates: [{ service_id: "pks:s", date: "20261224", exception_type: 2 }, { service_id: "pks:s", date: "20261227", exception_type: 1 }],
    shapes: [{ id: "sh1", points: [[50.01, 22.01], [50.02, 22.00999], [50.03, 22.01]] }, { id: "sh2", points: [[50.01, 22.01], [50.02, 22.00999], [50.03, 22.01]] }],
  };
  const brief = compactSchedule(full);
  assert.deepEqual(appMaps("unpackSchedule", brief), appMaps("hydrateGtfsFeed", full));
  assert.equal(brief.patterns.length, 2, "t1 and t2 share a pattern");
  assert.equal(brief.lines.length, 1, "both shapes share a line");
  assert.throws(() => compactSchedule({ ...full, stops: [] }), /missing from the timetable/);
});

test("a failed import leaves the app running without a database copy", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const snapshots = memorySnapshots();
  const store = createScheduleStore({
    snapshots,
    agencies: ["ztm"],
    timetables: { get: async () => ({ buffer: Buffer.from("zip"), etag: '"v1"' }) },
    parse: async () => ({ stopTimes: [] }),
    database: { importedHash: async () => null, replace: async () => { throw new Error("database busy"); }, read: async () => ({}) },
  });
  await store.sync();
  assert.equal(snapshots.saved.size, 0);
  assert.equal(errors.mock.callCount(), 1);
});
