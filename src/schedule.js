"use strict";

const { sourceHash } = require("./database");
const { parseFeed } = require("./gtfs-import");
const { packSnapshot } = require("./snapshots");

const CHECK_MS = 60 * 60 * 1000;

const DEGREES = 1e5; // shape points are kept to about a metre

// The same timetable, written briefly for the app: over 80 MB of JSON becomes about 4 MB. Trips that call at the same
// stops with the same gaps share one pattern and differ in their start time; trips along the same street share one line.
//   patterns: [stop index, sequence step, seconds since the previous arrival, seconds standing, …] for each stop
//   lines:    [lat, lon, …], the first point in 1/100000 of a degree and the others as steps from the one before
//   trips:    [id, route, service, headsign, dir, shape id, block, brigade, pattern index or -1, first arrival]
//   shapes:   [id, line index]
// assets/app.js (unpackSchedule) reads it.
function compactSchedule(schedule) {
  const indexer = () => {
    const seen = new Map(), list = [];
    return { list, add(values) { const key = values.join(); let i = seen.get(key); if (i === undefined) { i = list.push(values) - 1; seen.set(key, i); } return i; } };
  };
  const stopIndex = new Map(schedule.stops.map((stop, i) => [stop.id, i]));
  const calls = new Map();
  for (const row of schedule.stopTimes) {
    if (!stopIndex.has(row.stop_id)) throw new Error(`Stop ${row.stop_id} is missing from the timetable.`);
    const list = calls.get(row.trip_id);
    if (list) list.push(row); else calls.set(row.trip_id, [row]);
  }
  const patterns = indexer(), lines = indexer();
  const trips = schedule.trips.map((trip) => {
    const rows = (calls.get(trip.id) || []).sort((a, b) => a.sequence - b.sequence);
    const pattern = [];
    let sequence = 0, arrival = rows[0]?.arrival_seconds ?? 0;
    for (const row of rows) {
      pattern.push(stopIndex.get(row.stop_id), row.sequence - sequence, row.arrival_seconds - arrival, row.departure_seconds - row.arrival_seconds);
      sequence = row.sequence;
      arrival = row.arrival_seconds;
    }
    return [trip.id, trip.route, trip.service, trip.headsign, trip.dir, trip.shape, trip.block, trip.brigade, rows.length ? patterns.add(pattern) : -1, rows[0]?.arrival_seconds ?? 0];
  });
  const shapes = schedule.shapes.map((shape) => {
    const line = [];
    let lat = 0, lon = 0;
    for (const point of shape.points) {
      const y = Math.round(point[0] * DEGREES), x = Math.round(point[1] * DEGREES);
      line.push(y - lat, x - lon);
      lat = y;
      lon = x;
    }
    return [shape.id, lines.add(line)];
  });
  return { format: 2, importedAt: schedule.importedAt, routes: schedule.routes, stops: schedule.stops, trips, patterns: patterns.list, shapes, lines: lines.list, calendar: schedule.calendar, calendarDates: schedule.calendarDates };
}

const compactKey = (agency) => `schedule2:${agency}`;

// The database is the source of truth. Visitors get compressed copies prepared once per import, also kept there: the
// brief one for the app, and the full one for installed app versions that only know that format (and transport-adapters).
function createScheduleStore({ database, snapshots, timetables, parse = parseFeed, agencies = ["ztm", "pks"] }) {
  let queue = Promise.resolve();
  let timer = null;

  async function buildCopy(agency) {
    const schedule = await database.read(agency);
    await snapshots.save(`schedule:${agency}`, await packSnapshot(schedule));
    await snapshots.save(compactKey(agency), await packSnapshot(compactSchedule(schedule)));
  }

  async function sync(agency) {
    const stored = await database.importedHash(agency);
    const feed = await timetables.get(agency);
    if (feed) {
      const sourceKey = `gtfs:${feed.etag}`;
      if (stored !== sourceHash(sourceKey)) {
        const started = Date.now();
        const payload = await parse(feed.buffer, agency, sourceKey);
        await database.replace(agency, payload);
        console.log(`Timetable ${agency} stored in the database: ${payload.stopTimes.length} stop times in ${Math.round((Date.now() - started) / 1000)} s.`);
        await buildCopy(agency);
        return;
      }
    }
    if (stored && !(await snapshots.info(`schedule:${agency}`) && await snapshots.info(compactKey(agency)))) await buildCopy(agency);
  }

  function syncAll() {
    for (const agency of agencies) {
      queue = queue.then(() => sync(agency)).catch((error) => console.error(`Timetable ${agency} database sync failed:`, error.message));
    }
    return queue;
  }

  function start() {
    syncAll();
    timer = setInterval(syncAll, CHECK_MS);
    timer.unref();
  }

  function stop() {
    clearInterval(timer);
  }

  return { start, stop, sync: syncAll };
}

module.exports = { compactKey, compactSchedule, createScheduleStore };
