"use strict";
/* Where a trip's participant has been: the history behind the "Gdzie są uczestnicy" map.

   The live position (dbo.TripLocation, one row per person and trip) is saved by FastAPI, once a minute. After FastAPI
   accepts a position this module keeps a thin history of it (dbo.TripLocationPoint):
     - a new place at most every 15 minutes, and only when the person is at least 300 m from the last one,
     - while the person stays there, only the place's "until" time moves on, so a stay is one row.
   Rules, the same as for the live position:
     - nothing is recorded unless the person's own device says so (history: true), which it does only after asking,
     - it is visible to the person and to those they show their location to, from the moment they allowed it,
     - it is deleted when they stop sharing, leave the trip or switch history off, and the day after the trip. */
const sql = require("mssql");

const EVERY_MS = 15 * 60 * 1000;
const MIN_METRES = 300;
const MAX_ACCURACY = 1000; // a rougher fix says too little about where somebody was
const EXTEND_MS = 5 * 60 * 1000; // how often a stay's "until" is written
const CLEAN_MS = 60 * 60 * 1000;
const MAX_POINTS = 3000; // 30 days of a place every 15 minutes
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class TrailError extends Error {
  constructor(message, statusCode, code = "") { super(message); this.name = "TrailError"; this.statusCode = statusCode; this.code = code; }
}
const missingTable = (error) => error?.number === 208 || /Invalid object name/i.test(error?.message || "");

function metres(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** What a position means for the history: "add" a place, "stay" (still at the last one) or "skip". */
function trailStep(last, point, now) {
  if (point.accuracy > MAX_ACCURACY) return "skip";
  if (!last) return "add";
  if (metres(last, point) < Math.max(MIN_METRES, point.accuracy || 0)) return "stay";
  return now - last.at >= EVERY_MS ? "add" : "skip";
}

/* ---------- database ---------- */
function createTrailRepo(pool) {
  const id = sql.UniqueIdentifier;
  const who = (ownerId, tid, userId) => pool.request().input("o", id, ownerId).input("t", sql.VarChar(24), tid).input("u", id, userId);
  const LIVE = "l.sharing = 1 AND l.until > SYSUTCDATETIME()";
  return {
    async last(ownerId, tid, userId) {
      const r = await who(ownerId, tid, userId).query(`SELECT TOP (1) point_id, lat, lon, arrived_at, seen_at FROM dbo.TripLocationPoint
        WHERE owner_user_id = @o AND trip_id = @t AND user_id = @u ORDER BY arrived_at DESC, point_id DESC;`);
      const p = r.recordset[0];
      return p ? { id: p.point_id, lat: Number(p.lat), lon: Number(p.lon), at: p.arrived_at.getTime(), seen: p.seen_at.getTime() } : null;
    },
    // Only while the person is sharing: a position in flight when they switch it off leaves nothing behind.
    async add(ownerId, tid, userId, { lat, lon, accuracy }, at) {
      const r = await who(ownerId, tid, userId).input("lat", sql.Decimal(9, 6), lat).input("lon", sql.Decimal(9, 6), lon)
        .input("acc", sql.Int, accuracy == null ? null : Math.round(accuracy)).input("at", sql.DateTime2(0), new Date(at))
        .query(`INSERT INTO dbo.TripLocationPoint (owner_user_id, trip_id, user_id, lat, lon, accuracy_m, arrived_at, seen_at)
          OUTPUT inserted.point_id
          SELECT @o, @t, @u, @lat, @lon, @acc, @at, @at FROM dbo.TripLocation l
          WHERE l.owner_user_id = @o AND l.trip_id = @t AND l.user_id = @u AND ${LIVE};`);
      return r.recordset[0]?.point_id ?? null;
    },
    async stay(pointId, at) {
      const r = await pool.request().input("p", sql.BigInt, pointId).input("at", sql.DateTime2(0), new Date(at))
        .query("UPDATE dbo.TripLocationPoint SET seen_at = @at WHERE point_id = @p;");
      return r.rowsAffected[0] > 0;
    },
    /** From when `viewerId` may see `userId` on this trip (a Date), or null. Oneself: from the beginning. */
    async allowedFrom(ownerId, tid, userId, viewerId) {
      const r = await who(ownerId, tid, userId).input("v", id, viewerId).query(`
        SELECT CASE WHEN @u = @v THEN CAST('2000-01-01' AS DATETIME2(0)) ELSE g.created_at END AS since
        FROM dbo.TripLocation l
        LEFT JOIN dbo.TripLocationViewer g ON g.owner_user_id = l.owner_user_id AND g.trip_id = l.trip_id AND g.user_id = l.user_id AND g.viewer_user_id = @v
        WHERE l.owner_user_id = @o AND l.trip_id = @t AND l.user_id = @u AND ${LIVE}
          AND (@v = @o OR EXISTS (SELECT 1 FROM dbo.TripShare s WHERE s.owner_user_id = @o AND s.trip_id = @t AND s.member_user_id = @v AND s.status = 'accepted'));`);
      return r.recordset[0]?.since || null;
    },
    async points(ownerId, tid, userId, since) {
      const r = await who(ownerId, tid, userId).input("since", sql.DateTime2(0), since).input("n", sql.Int, MAX_POINTS)
        .query(`SELECT TOP (@n) lat, lon, accuracy_m, arrived_at, seen_at FROM dbo.TripLocationPoint
          WHERE owner_user_id = @o AND trip_id = @t AND user_id = @u AND seen_at >= @since ORDER BY arrived_at DESC, point_id DESC;`);
      return r.recordset.reverse().map((p) => ({ lat: Number(p.lat), lon: Number(p.lon), accuracy: p.accuracy_m, at: p.arrived_at, until: p.seen_at }));
    },
    /** Trips on which this person shows their location to somebody now. */
    async sharing(userId) {
      const r = await pool.request().input("u", id, userId)
        .query(`SELECT l.owner_user_id, l.trip_id, l.until, l.recorded_at FROM dbo.TripLocation l WHERE l.user_id = @u AND ${LIVE};`);
      return r.recordset.map((x) => ({ owner: String(x.owner_user_id).toLowerCase(), tid: x.trip_id, until: x.until, at: x.recorded_at }));
    },
    async forget(ownerId, tid, userId) {
      await who(ownerId, tid, userId).query("DELETE FROM dbo.TripLocationPoint WHERE owner_user_id = @o AND trip_id = @t AND user_id = @u;");
    },
    async forgetAll(userId) {
      await pool.request().input("u", id, userId).query("DELETE FROM dbo.TripLocationPoint WHERE user_id = @u;");
    },
    async clean() {
      await pool.request().query(`DELETE p FROM dbo.TripLocationPoint p WHERE NOT EXISTS (SELECT 1 FROM dbo.TripLocation l
        WHERE l.owner_user_id = p.owner_user_id AND l.trip_id = p.trip_id AND l.user_id = p.user_id AND ${LIVE});`);
    },
  };
}

/* ---------- what the server calls ---------- */
function createTripTrail({ repo, now = Date.now, log = console }) {
  const lasts = new Map(); // "owner|trip|person" → their last place, so most positions need no query
  const keyOf = (ownerId, tid, userId) => `${ownerId}|${tid}|${userId}`.toLowerCase();
  const quiet = (what, error) => { if (!missingTable(error)) log.error(`Trip location history (${what}):`, error.message); };
  const check = (ownerId, tid, userId) => {
    if (!UUID.test(ownerId || "") || !UUID.test(userId || "") || typeof tid !== "string" || !tid || tid.length > 24) throw new TrailError("Nie znaleziono tej podróży.", 404);
  };

  /** A position FastAPI has just accepted. Never fails: the live position is already saved. */
  async function record(userId, ownerId, tid, body) {
    try {
      if (body?.history !== true) return "off";
      check(ownerId, tid, userId);
      const point = { lat: Number(body.lat), lon: Number(body.lon), accuracy: Number.isFinite(body.accuracy) ? Math.max(0, body.accuracy) : null };
      const key = keyOf(ownerId, tid, userId);
      const at = now();
      if (lasts.size > 5000) lasts.clear();
      if (!lasts.has(key)) lasts.set(key, await repo.last(ownerId, tid, userId));
      const last = lasts.get(key);
      const step = trailStep(last, point, at);
      if (step === "add") {
        const pointId = await repo.add(ownerId, tid, userId, point, at);
        if (pointId == null) lasts.delete(key); else lasts.set(key, { id: pointId, lat: point.lat, lon: point.lon, at, seen: at });
      } else if (step === "stay" && at - last.seen >= EXTEND_MS) {
        if (await repo.stay(last.id, at)) last.seen = at; else lasts.delete(key); // deleted meanwhile: start again
      }
      return step;
    } catch (error) { quiet("saving", error); return "error"; }
  }

  async function forget(userId, ownerId, tid) {
    try {
      check(ownerId, tid, userId);
      lasts.delete(keyOf(ownerId, tid, userId));
      await repo.forget(ownerId, tid, userId);
    } catch (error) { quiet("deleting", error); }
  }

  /** The person switched their history off: everything recorded about them goes. */
  async function forgetAll(user) {
    for (const key of [...lasts.keys()]) if (key.endsWith(`|${user.id.toLowerCase()}`)) lasts.delete(key);
    try { await repo.forgetAll(user.id); } catch (error) { if (!missingTable(error)) throw error; }
    return { removed: true };
  }

  async function read(viewer, ownerId, tid, userId) {
    check(ownerId, tid, userId);
    const since = await repo.allowedFrom(ownerId, tid, userId, viewer.id);
    if (!since) throw new TrailError("Ta osoba nie pokazuje Ci swojej lokalizacji.", 404, "not-shared");
    try {
      const points = await repo.points(ownerId, tid, userId, since);
      // A stay that began before the viewer was allowed starts, for them, when they were.
      return { ready: true, points: points.map((p) => ({ ...p, at: p.at < since ? since : p.at })) };
    } catch (error) { if (missingTable(error)) return { ready: false, points: [] }; throw error; }
  }

  const sharing = async (user) => ({ trips: await repo.sharing(user.id) });

  const clean = () => repo.clean().catch((error) => quiet("cleaning", error));
  function start() { clean(); setInterval(clean, CLEAN_MS).unref(); }

  return { record, forget, forgetAll, read, sharing, clean, start };
}

module.exports = { TrailError, createTrailRepo, createTripTrail, metres, trailStep };
