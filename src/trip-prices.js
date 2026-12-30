"use strict";

// Prices of the flights in saved trips. Every flight still ahead whose price the traveller has not frozen (or typed in)
// is asked about again every 8 hours, each departure on its own. The answer goes to the shared fares, where the trip
// page reads it; the saved trip itself is written only by the traveller's app, so the two never overwrite each other.
// A flight followed by the traveller's own price alert is left to that alert and its schedule.

const EVERY_HOURS = 8;
const RETRY_MS = 60 * 60 * 1000;
const TICK_MS = 30 * 60 * 1000;
const MAX_PER_TICK = 40;
const IATA = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

// The legs of one user's trips worth asking about. alerts: that user's price alerts.
function tripLegs(favorites, alerts, today) {
  let items;
  try {
    items = typeof favorites === "string" ? JSON.parse(favorites) : favorites;
  } catch {
    return [];
  }
  const out = [];
  for (const f of Array.isArray(items) ? items : []) {
    const T = f?.type === "trip" ? f.trip : null, fix = T?.bud?.fix?.flights;
    if (!T?.out || fix?.frz || fix?.man) continue;
    const back = T.ret?.day || "";
    const watched = alerts.some((a) => a.from === T.out.from && a.to === T.out.to && a.day === T.out.day && (a.back || "") === back
      && (!a.outTime || (a.outTime === T.out.dep && (a.backTime || "") === (T.ret?.dep || "")))
      // An alert whose return is another route or airline does not ask about this trip's return.
      && (!T.ret || ((a.backFrom || a.to) === T.ret.from && (a.backTo || a.from) === T.ret.to && (!(a.backAirline || a.airline) || !T.ret.airline || (a.backAirline || a.airline) === T.ret.airline))));
    if (watched) continue;
    for (const leg of [T.out, T.ret]) {
      if (leg && IATA.test(leg.from) && IATA.test(leg.to) && DAY.test(leg.day) && leg.day >= today && CLOCK.test(leg.dep) && leg.airline)
        out.push({ airline: leg.airline, from: leg.from, to: leg.to, day: leg.day, time: leg.dep });
    }
  }
  return out;
}

function createTripPriceDatabase(pool) {
  const sql = require("mssql");
  return {
    async trips() {
      const result = await pool.request().query("SELECT user_id, favorites FROM dbo.UserFavorites WHERE favorites LIKE '%\"type\":\"trip\"%';");
      return result.recordset.map((r) => ({ userId: String(r.user_id).toLowerCase(), favorites: r.favorites }));
    },
    // Read with SELECT *: the departure times need a schema update that may not have run yet (see price-alerts.js).
    async alerts(today) {
      const result = await pool.request().input("today", sql.Date, today).query("SELECT * FROM dbo.PriceAlert WHERE depart_day >= @today;");
      const day = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : "");
      return result.recordset.map((r) => ({ userId: String(r.user_id).toLowerCase(), from: String(r.from_airport).trim(), to: String(r.to_airport).trim(),
        day: day(r.depart_day), back: day(r.return_day), outTime: String(r.depart_time || "").trim(), backTime: String(r.return_time || "").trim(),
        backFrom: String(r.return_from || "").trim(), backTo: String(r.return_to || "").trim(), airline: r.airline || "", backAirline: r.return_airline || "" }));
    },
  };
}

function createTripPrices({ db, flights, sources = {}, now = Date.now, tickMs = TICK_MS, everyHours = EVERY_HOURS }) {
  const asked = new Map(); // answered or tried: key → the time it may be asked again
  let timer = null, first = null, ticking = false;

  async function tick() {
    if (ticking) return { asked: 0 };
    ticking = true;
    let count = 0;
    try {
      const today = new Date(now()).toISOString().slice(0, 10);
      const [users, alerts] = await Promise.all([db.trips(), db.alerts(today)]);
      const legs = new Map();
      for (const { userId, favorites } of users)
        for (const leg of tripLegs(favorites, alerts.filter((a) => a.userId === userId), today)) legs.set(Object.values(leg).join("|"), leg);
      for (const key of asked.keys()) if (!legs.has(key)) asked.delete(key);
      const stopped = new Set(); // an airline that refused is left alone until the next tick
      for (const [key, leg] of legs) {
        const source = sources[leg.airline];
        if (count >= MAX_PER_TICK) break;
        if (!source?.priceForTime || stopped.has(leg.airline) || now() < (asked.get(key) || 0)) continue;
        const read = Date.parse(flights.cheapest(leg)?.collectedAt || "");
        if (now() - read < everyHours * 3600000) continue;
        count += 1;
        try {
          await source.priceForTime({ from: leg.from, to: leg.to, time: `${leg.day}T${leg.time}` });
          asked.set(key, now() + everyHours * 3600000);
        } catch (error) {
          asked.set(key, now() + RETRY_MS);
          stopped.add(leg.airline);
          console.error(`Trip prices ${leg.airline}:`, error.message);
        }
      }
    } catch (error) {
      console.error("Trip prices:", error.message);
    } finally {
      ticking = false;
    }
    return { asked: count };
  }

  function start() {
    if (timer) return;
    timer = setInterval(tick, tickMs);
    timer.unref?.();
    first = setTimeout(tick, 3 * 60 * 1000);
    first.unref?.();
  }
  function stop() {
    clearInterval(timer);
    clearTimeout(first);
    timer = null;
  }
  return { start, stop, tick };
}

module.exports = { createTripPriceDatabase, createTripPrices, tripLegs, EVERY_HOURS };
