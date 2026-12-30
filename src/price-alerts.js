"use strict";

// Price alerts: a signed-in user picks a flight (route, days and departure times), the most they want to pay, and how
// often the price should be checked. The server asks the airlines about due alerts on that schedule, compares the price
// of exactly those flights with the limit after every check and tells the user when it is reached. Alerts without
// departure times (set before times were kept) follow the day's cheapest ticket.

const { appBaseUrl, brandedEmail } = require("./email-template");

const ALERT_EVERY_HOURS = [3, 6, 12, 24, 72, 168];
const MAX_ALERTS_PER_USER = 20;
const MAX_DAYS_AHEAD = 366;
// Often, so a check comes within two minutes of its time (it used to slip up to ten, each time further from the hour
// the app promised). A tick without due alerts reads only the database.
const TICK_MS = 2 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000; // an airline that did not answer is asked again after this
const IATA = /^[A-Z]{3}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

class AlertError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const isoDay = (date) => date.toISOString().slice(0, 10);
const dayValue = (value) => (value instanceof Date ? isoDay(value) : value ? String(value).slice(0, 10) : null);
const money = (value) => (value == null ? null : Math.round(Number(value) * 100) / 100);

function toAlert(row) {
  return {
    id: String(row.alert_id).toLowerCase(),
    userId: row.user_id ? String(row.user_id).toLowerCase() : undefined,
    from: String(row.from_airport).trim(),
    to: String(row.to_airport).trim(),
    day: dayValue(row.depart_day),
    back: dayValue(row.return_day),
    outTime: String(row.depart_time || "").trim(),
    backTime: String(row.return_time || "").trim(),
    backFrom: String(row.return_from || "").trim(),
    backTo: String(row.return_to || "").trim(),
    backAirline: row.return_airline || "",
    airline: row.airline || "",
    maxPrice: money(row.max_price_pln),
    everyHours: row.every_hours,
    label: row.label || "",
    lastPrice: money(row.last_price_pln),
    lastCheckedAt: row.last_checked_at ? new Date(row.last_checked_at).toISOString() : null,
    lastScanAt: row.last_scan_at ? new Date(row.last_scan_at).toISOString() : null,
    notifiedPrice: money(row.notified_price_pln),
    notifiedAt: row.notified_at ? new Date(row.notified_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    firstPrice: money(row.first_price_pln),
    firstPriceAt: row.first_price_at ? new Date(row.first_price_at).toISOString() : null,
    email: row.email || undefined,
  };
}

// The flights an alert follows. The return may leave from another airport than the outbound landed at (KRK → LTN, back
// STN → KRK), land elsewhere or be sold by another airline; empty return fields mean the way back with the same airline.
function alertLegs(alert) {
  const legs = [{ leg: "out", from: alert.from, to: alert.to, day: alert.day, time: alert.outTime || "", airline: alert.airline || "" }];
  if (alert.back) legs.push({ leg: "back", from: alert.backFrom || alert.to, to: alert.backTo || alert.from, day: alert.back, time: alert.backTime || "", airline: alert.backAirline || alert.airline || "" });
  return legs;
}

// Checks what a user typed; the same rules apply whether the alert comes from a flight card or a saved trip.
function validateAlert(input, today) {
  const code = (value) => String(value || "").trim().toUpperCase();
  const from = code(input.from);
  const to = code(input.to);
  const day = String(input.day || "");
  const back = String(input.back || "");
  const line = (value) => (["RYANAIR", "WIZZ"].includes(code(value)) ? code(value) : "");
  const airline = line(input.airline);
  // Kept only where they differ from the plain way back.
  const backFrom = back && code(input.backFrom) !== to ? code(input.backFrom) : "";
  const backTo = back && code(input.backTo) !== from ? code(input.backTo) : "";
  const backAirline = back && line(input.backAirline) !== airline ? line(input.backAirline) : "";
  const maxPrice = Number(String(input.maxPrice ?? "").replace(",", "."));
  const everyHours = Number(input.everyHours);
  const ahead = (value) => (Date.parse(value) - Date.parse(today)) / 86400000;
  if (!IATA.test(from) || !IATA.test(to) || from === to) throw new AlertError("Wybierz lotnisko wylotu i przylotu.");
  if ((backFrom && !IATA.test(backFrom)) || (backTo && !IATA.test(backTo)) || (backFrom || to) === (backTo || from)) throw new AlertError("Wybierz lotnisko powrotu.");
  if (!ISO_DAY.test(day) || ahead(day) < 0 || ahead(day) > MAX_DAYS_AHEAD) throw new AlertError("Podaj datę wylotu w ciągu najbliższego roku.");
  if (back && (!ISO_DAY.test(back) || back < day || ahead(back) > MAX_DAYS_AHEAD)) throw new AlertError("Data powrotu nie może być wcześniejsza niż data wylotu.");
  const outTime = String(input.outTime || "").trim();
  const backTime = back ? String(input.backTime || "").trim() : "";
  if ((outTime && !CLOCK.test(outTime)) || (backTime && !CLOCK.test(backTime))) throw new AlertError("Nieprawidłowa godzina lotu.");
  if (!(maxPrice >= 1 && maxPrice <= 100000)) throw new AlertError("Podaj cenę od 1 do 100 000 zł.");
  if (!ALERT_EVERY_HOURS.includes(everyHours)) throw new AlertError("Wybierz, jak często sprawdzać cenę.");
  return { from, to, day, back: back || null, outTime, backTime, backFrom, backTo, backAirline, airline, maxPrice: Math.round(maxPrice * 100) / 100, everyHours, label: String(input.label || "").trim().slice(0, 200) };
}

/* ---------- Azure SQL ---------- */
function createAlertDatabase(pool) {
  const sql = require("mssql");
  // The price trail needs the schema update (npm run migrate); until then alerts work as before without it.
  let trail = true;
  const noTrail = (error) => { if (/Invalid (column|object) name/i.test(error.message)) trail = false; else console.error("Price alert trail:", error.message); };
  // The departure times and the return's own route need schema updates too. Without them an alert is still saved, with
  // what the table can hold; it is tried again on every write, so they are kept as soon as the update has run.
  // write(req, columns) runs the statement with those optional columns. strict: null instead of leaving out what is set.
  async function withOptional(alert, write, { strict = false } = {}) {
    const times = { depart_time: ["outTime", sql.Char(5), alert.outTime], return_time: ["backTime", sql.Char(5), alert.backTime] };
    const route = { return_from: ["backFrom", sql.Char(3), alert.backFrom], return_to: ["backTo", sql.Char(3), alert.backTo], return_airline: ["backAirline", sql.VarChar(16), alert.backAirline] };
    let noTimes = false;
    for (const columns of [{ ...times, ...route }, times, {}]) {
      if (noTimes && columns === times) continue;
      if (strict && (columns !== times ? !columns.return_from : Object.values(route).some(([, , value]) => value))) return null;
      const req = pool.request();
      for (const [name, type, value] of Object.values(columns)) req.input(name, type, value || null);
      try {
        return await write(req, Object.entries(columns).map(([column, [name]]) => ({ column, param: `@${name}` })));
      } catch (error) {
        if (!Object.keys(columns).length || !/Invalid column name '(depart_time|return_(time|from|to|airline))'/i.test(error.message)) throw error;
        console.error("Price alerts: run the database migration to keep the chosen flights' times and return route.");
        noTimes = /'(depart|return)_time'/i.test(error.message);
      }
    }
  }
  return {
    // The alert's price changes, oldest first (the last 60 per alert).
    async history(ids) {
      if (!trail || !ids.length) return new Map();
      try {
        const req = pool.request();
        ids.forEach((id, i) => req.input(`a${i}`, sql.UniqueIdentifier, id));
        const result = await req.query(`
          SELECT alert_id, price_pln, checked_at FROM (
            SELECT alert_id, price_pln, checked_at, ROW_NUMBER() OVER (PARTITION BY alert_id ORDER BY checked_at DESC) AS n
            FROM dbo.PriceAlertPrice WHERE alert_id IN (${ids.map((_, i) => `@a${i}`).join(",")})) x
          WHERE n <= 60 ORDER BY checked_at;`);
        const out = new Map();
        for (const row of result.recordset) {
          const id = String(row.alert_id).toLowerCase();
          if (!out.has(id)) out.set(id, []);
          out.get(id).push({ price: money(row.price_pln), at: new Date(row.checked_at).toISOString() });
        }
        return out;
      } catch (error) {
        noTrail(error);
        return new Map();
      }
    },
    async list(userId) {
      const result = await pool.request().input("userId", sql.UniqueIdentifier, userId)
        .query("SELECT * FROM dbo.PriceAlert WHERE user_id = @userId ORDER BY depart_day, created_at;");
      return result.recordset.map(toAlert);
    },
    async count(userId) {
      const result = await pool.request().input("userId", sql.UniqueIdentifier, userId)
        .query("SELECT COUNT(*) AS n FROM dbo.PriceAlert WHERE user_id = @userId;");
      return result.recordset[0].n;
    },
    async create(userId, alert) {
      const result = await withOptional(alert, (req, extra) => req
        .input("userId", sql.UniqueIdentifier, userId)
        .input("from", sql.Char(3), alert.from)
        .input("to", sql.Char(3), alert.to)
        .input("day", sql.Date, alert.day)
        .input("back", sql.Date, alert.back)
        .input("airline", sql.VarChar(16), alert.airline || null)
        .input("maxPrice", sql.Decimal(10, 2), alert.maxPrice)
        .input("everyHours", sql.Int, alert.everyHours)
        .input("label", sql.NVarChar(200), alert.label || null)
        .query(`
          INSERT INTO dbo.PriceAlert (user_id, from_airport, to_airport, depart_day, return_day, airline, max_price_pln, every_hours, label${extra.map((x) => `, ${x.column}`).join("")})
          OUTPUT INSERTED.*
          VALUES (@userId, @from, @to, @day, @back, @airline, @maxPrice, @everyHours, @label${extra.map((x) => `, ${x.param}`).join("")});`));
      return toAlert(result.recordset[0]);
    },
    // Limit, schedule and name of one of the user's alerts; a new limit clears the "already notified" mark.
    async update(userId, id, change) {
      const result = await pool.request()
        .input("userId", sql.UniqueIdentifier, userId)
        .input("id", sql.UniqueIdentifier, id)
        .input("maxPrice", sql.Decimal(10, 2), change.maxPrice)
        .input("everyHours", sql.Int, change.everyHours)
        .input("label", sql.NVarChar(200), change.label || null)
        .query(`
          UPDATE dbo.PriceAlert SET
            notified_price_pln = CASE WHEN max_price_pln = @maxPrice THEN notified_price_pln ELSE NULL END,
            notified_at = CASE WHEN max_price_pln = @maxPrice THEN notified_at ELSE NULL END,
            max_price_pln = @maxPrice, every_hours = @everyHours, label = COALESCE(@label, label)
          OUTPUT INSERTED.*
          WHERE alert_id = @id AND user_id = @userId;`);
      return result.recordset[0] ? toAlert(result.recordset[0]) : null;
    },
    // The alert follows another flight of its days: what was read for the previous one (prices, their trail, the
    // "already notified" mark) is about a different ticket, so it goes, and the new flight is checked right away.
    async retime(userId, id, change) {
      const result = await withOptional(change, (req, extra) => req
        .input("userId", sql.UniqueIdentifier, userId)
        .input("id", sql.UniqueIdentifier, id)
        .input("airline", sql.VarChar(16), change.airline || null)
        .query(`
          UPDATE dbo.PriceAlert SET ${extra.map((x) => `${x.column} = ${x.param}, `).join("")}airline = @airline,
            last_price_pln = NULL, last_checked_at = NULL, last_scan_at = NULL, first_price_pln = NULL, first_price_at = NULL,
            notified_price_pln = NULL, notified_at = NULL
          WHERE alert_id = @id AND user_id = @userId;
          IF @@ROWCOUNT > 0 DELETE FROM dbo.PriceAlertPrice WHERE alert_id = @id;`), { strict: true });
      return !!result;
    },
    async remove(userId, id) {
      const result = await pool.request().input("userId", sql.UniqueIdentifier, userId).input("id", sql.UniqueIdentifier, id)
        .query("DELETE FROM dbo.PriceAlert WHERE alert_id = @id AND user_id = @userId;");
      return result.rowsAffected[0] > 0;
    },
    // Alerts still worth checking, with the address to notify.
    async active(today) {
      const result = await pool.request().input("today", sql.Date, today).query(`
        SELECT a.*, u.email FROM dbo.PriceAlert a JOIN dbo.AppUser u ON u.user_id = a.user_id
        WHERE a.depart_day >= @today;`);
      return result.recordset.map(toAlert);
    },
    async checked(id, price) {
      await pool.request().input("id", sql.UniqueIdentifier, id).input("price", sql.Decimal(10, 2), price)
        .query("UPDATE dbo.PriceAlert SET last_price_pln = @price, last_checked_at = SYSUTCDATETIME() WHERE alert_id = @id;");
      if (!trail) return;
      try {
        await pool.request().input("id", sql.UniqueIdentifier, id).input("price", sql.Decimal(10, 2), price).query(`
          UPDATE dbo.PriceAlert SET first_price_pln = @price, first_price_at = SYSUTCDATETIME() WHERE alert_id = @id AND first_price_pln IS NULL AND @price IS NOT NULL;
          INSERT INTO dbo.PriceAlertPrice (alert_id, price_pln) VALUES (@id, @price);`);
      } catch (error) {
        noTrail(error);
      }
    },
    async scanned(ids) {
      for (const id of ids) {
        await pool.request().input("id", sql.UniqueIdentifier, id)
          .query("UPDATE dbo.PriceAlert SET last_scan_at = SYSUTCDATETIME() WHERE alert_id = @id;");
      }
    },
    async notified(id, price) {
      await pool.request().input("id", sql.UniqueIdentifier, id).input("price", sql.Decimal(10, 2), price)
        .query("UPDATE dbo.PriceAlert SET notified_price_pln = @price, notified_at = SYSUTCDATETIME() WHERE alert_id = @id;");
    },
  };
}

/* ---------- Checking prices ---------- */
// The price of the alert's flights (an alert without times: the day's cheapest); a round trip needs both directions.
function alertPrice(flights, alert) {
  const [out, back] = alertLegs(alert).map(({ from, to, day, airline, time }) => flights.cheapest({ from, to, day, airline, ...(time ? { time } : {}) }));
  if (!out) return null;
  if (!alert.back) return { price: out.pricePln, out, back: null };
  return back ? { price: Math.round((out.pricePln + back.pricePln) * 100) / 100, out, back } : null;
}

// Why a followed flight has no price: each leg on its own. A leg with a price shows it; one without says so and, when
// the airline sells another flight that day, names it (the departure may have been moved since the alert was set).
function legPrices(flights, alert) {
  return alertLegs(alert).map(({ leg, from, to, day, time, airline }) => {
    const ask = { from, to, day, airline };
    const own = flights.cheapest({ ...ask, ...(time ? { time } : {}) });
    const any = !own && time ? flights.cheapest(ask) : null, clock = String(any?.departure || "").slice(11, 16);
    return { leg, day, time, price: own?.pricePln ?? null, other: any && any.priceType !== "list" && clock && clock !== time ? { time: clock, price: any.pricePln } : null };
  });
}

// What the app shows with an alert: today's price of its flights, when it was read and which airline sells it.
function withPrice(alert, found, flights) {
  const read = [found?.out?.collectedAt, found?.back?.collectedAt].filter(Boolean).map((at) => new Date(at).getTime()).filter(Number.isFinite);
  return {
    ...alert,
    email: undefined,
    currentPrice: found?.price ?? null,
    priceAirline: found ? alert.airline || found.out.airline || "" : "",
    priceCheckedAt: read.length ? new Date(Math.min(...read)).toISOString() : null,
    reached: found ? found.price <= alert.maxPrice : false,
    ...(found || !flights ? {} : { legs: legPrices(flights, alert) }),
  };
}

// A user hears about a price once; a later, lower price is worth another message.
const shouldNotify = (alert, price) => price != null && price <= alert.maxPrice && (alert.notifiedPrice == null || price < alert.notifiedPrice);

function noticeEmail(alert, found, appUrl) {
  const fmt = (day) => day.split("-").reverse().join(".");
  const leg = (label, day, price) => `${label}: ${fmt(day)}${price.departure ? " o " + price.departure.slice(11) : ""} · ${price.pricePln} zł`;
  const listPrice = found.out.priceType === "list" || found.back?.priceType === "list";
  return {
    subject: `Cena na celu: ${alert.from} → ${alert.to} ${found.price} zł - podavo.voyage`,
    ...brandedEmail({
      baseUrl: appUrl, title: "Cena lotu mieści się w Twoim limicie", preheader: `${alert.from} → ${alert.to} za ${found.price} zł`,
      highlight: { label: "Cena teraz", value: `${found.price} zł` },
      card: { title: `${alert.from} → ${alert.to}`, lines: [leg("Wylot", alert.day, found.out), found.back && leg(`Powrót${alert.backFrom || alert.backTo ? ` ${alert.backFrom || alert.to} → ${alert.backTo || alert.from}` : ""}`, alert.back, found.back), `Twój limit: ${alert.maxPrice} zł`] },
      button: { label: "Zobacz alerty", url: `${appUrl}/favourites` },
      note: [listPrice && "Wizz Air podaje najtańszy lot dnia; cenę konkretnego lotu potwierdź u przewoźnika.", "Cena może się zmienić w każdej chwili. Sprawdź ją u przewoźnika przed zakupem."].filter(Boolean),
    }),
  };
}

// sources: the airlines' own price lookups ({ RYANAIR, WIZZ } with fillRange, the ones trip searches use). Due alerts
// ask them for their exact days; the browser tracker (collector) is only a fallback, it runs only where it is installed.
function createPriceAlerts({ db, flights, collector = null, sources = {}, sendEmail = null, sendPush = null, now = () => new Date(), tickMs = TICK_MS, appUrl = appBaseUrl() }) {
  let timer = null;
  let ticking = false;
  const tried = new Map(); // alert id → when a due alert was last asked about; one that got no answer waits RETRY_MS

  // An alert for chosen flights: the price of each departure on its own. The day's lookup prices only the cheapest one.
  // A leg without a known time is asked about by its day. True when every leg got an answer from an airline that sells it.
  async function askFlights(alert) {
    const legs = alertLegs(alert), answered = new Set();
    for (const airline of ["RYANAIR", "WIZZ"]) {
      const source = sources[airline];
      if (!source?.priceForTime) continue;
      try {
        for (const leg of legs.filter((x) => !x.airline || x.airline === airline)) {
          const { from, to, day, time } = leg;
          if (time) {
            const answer = await source.priceForTime({ from, to, time: `${day}T${time}` });
            // Not sold at that time: read the day too, so the alert can say what the airline flies instead.
            if (answer && !answer.found) source.fillRange?.([{ from, to, start: day, end: day }]);
          }
          else if (!["started", "fresh"].includes(source.fillRange?.([{ from, to, start: day, end: day }]))) continue;
          answered.add(leg);
        }
      } catch (error) {
        console.error(`Price alert ${airline}:`, error.message);
      }
    }
    return answered.size === legs.length;
  }

  async function tick() {
    if (ticking) return { checked: 0, notified: 0, scanned: 0 };
    ticking = true;
    try {
      const today = isoDay(now());
      const alerts = await db.active(today);
      let notified = 0;
      for (const alert of alerts) {
        const found = alertPrice(flights, alert);
        const price = found?.price ?? null;
        // The check time follows the stored price: a new price, or the same price read again by the airline since the
        // last record. Before, an unchanged price never moved last_checked_at, so a working alert looked stopped.
        const readAt = Math.min(...[found?.out?.collectedAt, found?.back?.collectedAt].filter(Boolean).map((at) => Date.parse(at)).filter(Number.isFinite));
        const reread = Number.isFinite(readAt) && (!alert.lastCheckedAt || readAt > Date.parse(alert.lastCheckedAt));
        if (price !== alert.lastPrice || (price != null && reread)) await db.checked(alert.id, price);
        if (shouldNotify(alert, price) && ((sendEmail && alert.email) || sendPush)) {
          // Email and, on devices that allowed it, a push notification; either one counts as the user being told.
          let told = false;
          if (sendEmail && alert.email) {
            try {
              await sendEmail({ to: alert.email, ...noticeEmail(alert, found, appUrl) });
              told = true;
            } catch (error) {
              console.error("Price alert email failed:", error.message);
            }
          }
          if (sendPush) {
            const report = await sendPush(alert, price).catch(() => null);
            if (report?.sent) told = true;
          }
          if (told) {
            await db.notified(alert.id, price);
            notified += 1;
          }
        }
      }
      // Due alerts ask the airlines again; the tracker runs one collection at a time.
      const at = now().getTime();
      const due = alerts.filter((alert) => (!alert.lastScanAt || at - Date.parse(alert.lastScanAt) >= alert.everyHours * 3600000) && at - (tried.get(alert.id) ?? -Infinity) >= RETRY_MS);
      for (const alert of due) tried.set(alert.id, at);
      let scanned = 0;
      // 1) The airlines' own price lookups: the flight out and back on the alert's days. The answer arrives in the
      //    background; the next tick (every few minutes) reads it and sends the notice.
      const asked = [];
      for (const alert of due) {
        if (alert.outTime || alert.backTime) {
          if (await askFlights(alert)) asked.push(alert);
          continue;
        }
        const legs = alertLegs(alert), answered = new Set();
        for (const airline of ["RYANAIR", "WIZZ"]) {
          const source = sources[airline], own = legs.filter((x) => !x.airline || x.airline === airline);
          if (!source?.fillRange || !own.length) continue;
          try {
            const result = source.fillRange(own.map(({ from, to, day }) => ({ from, to, start: day, end: day })));
            if (result === "started" || result === "fresh") for (const leg of own) answered.add(leg);
          } catch (error) {
            console.error(`Price alert ${airline}:`, error.message);
          }
        }
        if (answered.size === legs.length) asked.push(alert);
      }
      if (asked.length) {
        await db.scanned(asked.map((alert) => alert.id));
        for (const alert of asked) tried.delete(alert.id);
        scanned += asked.length;
      }
      // 2) The browser tracker, where it is installed, for alerts no lookup could take.
      const rest = due.filter((alert) => !asked.includes(alert));
      if (rest.length && collector && collector.status().available !== false && !collector.status().running) {
        const jobs = [];
        for (const alert of rest) {
          // Wizz Air is not scraped automatically (its site shows the automated browser no flights); Ryanair is.
          for (const { from, to, day, airline } of alertLegs(alert)) {
            if (airline === "WIZZ") continue;
            const pairs = flights.pairsFor({ from, to, airlines: ["RYANAIR"] });
            if (pairs.length) jobs.push({ pairs, start: day, end: day });
          }
        }
        if (jobs.length) {
          const days = jobs.map((job) => job.start).sort();
          const result = collector.request({ jobs, target: { scope: "alerts", from: [...new Set(rest.map((a) => a.from))].join(","), to: [...new Set(rest.map((a) => a.to))].join(","), direction: "both", start: days[0], end: days[days.length - 1] } });
          if (result === "started") {
            await db.scanned(rest.map((alert) => alert.id));
            scanned += rest.length;
          }
        }
      }
      return { checked: alerts.length, notified, scanned };
    } catch (error) {
      console.error("Price alerts:", error.message);
      return { checked: 0, notified: 0, scanned: 0, error: error.message };
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(tick, tickMs);
    timer.unref?.();
    setTimeout(tick, 60 * 1000).unref?.();
  }

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  // What the API offers a signed-in user; each alert carries its current price.
  async function list(userId) {
    const alerts = await db.list(userId);
    const trail = db.history ? await db.history(alerts.map((a) => a.id)) : new Map();
    return alerts.map((alert) => ({ ...withPrice(alert, alertPrice(flights, alert), flights), history: trail.get(alert.id) || [] }));
  }

  async function create(userId, input) {
    const alert = validateAlert(input, isoDay(now()));
    if ((await db.count(userId)) >= MAX_ALERTS_PER_USER) throw new AlertError(`Możesz mieć najwyżej ${MAX_ALERTS_PER_USER} alertów cenowych.`);
    const saved = await db.create(userId, alert);
    // The price on the day the alert is set is its starting point ("from 517 zł").
    const found = alertPrice(flights, saved);
    if (found) {
      await db.checked(saved.id, found.price);
      Object.assign(saved, { lastPrice: found.price, firstPrice: found.price, firstPriceAt: now().toISOString() });
    }
    return { ...withPrice(saved, found, flights), history: found ? [{ price: found.price, at: now().toISOString() }] : [] };
  }

  // Changing an alert: the most to pay, how often to check, its name, and which flights of its days it follows (the return
  // also from another airport). The outbound route and days stay; a new trip needs a new alert.
  async function update(userId, id, input) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new AlertError("Nie znaleziono alertu.", 404);
    const current = (await db.list(userId)).find((alert) => alert.id === String(id).toLowerCase());
    if (!current) throw new AlertError("Nie znaleziono alertu.", 404);
    const checked = validateAlert({ ...current, back: current.back || "", maxPrice: input.maxPrice ?? current.maxPrice, everyHours: input.everyHours ?? current.everyHours, label: input.label ?? current.label,
      outTime: input.outTime ?? current.outTime, backTime: input.backTime ?? current.backTime, airline: input.airline ?? current.airline,
      backFrom: input.backFrom ?? current.backFrom, backTo: input.backTo ?? current.backTo, backAirline: input.backAirline ?? current.backAirline }, current.day);
    if (["outTime", "backTime", "airline", "backFrom", "backTo", "backAirline"].some((k) => checked[k] !== (current[k] || ""))) await db.retime(userId, current.id, checked);
    const saved = await db.update(userId, current.id, { maxPrice: checked.maxPrice, everyHours: checked.everyHours, label: checked.label });
    if (!saved) throw new AlertError("Nie znaleziono alertu.", 404);
    return withPrice(saved, alertPrice(flights, saved), flights);
  }

  async function remove(userId, id) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new AlertError("Nie znaleziono alertu.", 404);
    if (!(await db.remove(userId, id))) throw new AlertError("Nie znaleziono alertu.", 404);
  }

  return { create, list, remove, start, stop, tick, update };
}

module.exports = { ALERT_EVERY_HOURS, AlertError, MAX_ALERTS_PER_USER, alertPrice, createAlertDatabase, createPriceAlerts, noticeEmail, shouldNotify, validateAlert };
