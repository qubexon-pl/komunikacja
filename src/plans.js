"use strict";

// Paid plans, as in Podavo Clean (tidy/react/src/data/pricing.ts, server/userLimit.ts), set by administrators in /admin:
//
//   - "Limit użytkowników": how many accounts podavo.voyage takes (100, 1000, … or no limit). When it is reached, new
//     people cannot start using Voyage; everyone who already has an account signs in as usual. Admins never count.
//   - "Jak zarabia Voyage": either voluntary support or a subscription, never both. Support (promoFree, the default) means
//     everything is free and Konto offers "Wesprzyj Voyage" with the PayPal.Me name set here; switching to the
//     subscription turns the support button off.
//   - Prices: a monthly subscription (default 10 zł, includes 2 trips a month) or one trip at a time (default 10 zł),
//     a number of free trips for everyone (default 1).
//
// What counts is a trip saved to the account (a "trip" favourite). Each new trip id takes one entitlement, kept in
// dbo.TripEntitlement: removing a trip does not give it back, and saving the same trip again costs nothing. Trips the
// account had before plans existed never need one. Settings live in dbo.AppSetting ('pricing', 'userLimit').
const sql = require("mssql");

const DEFAULT_PRICING = Object.freeze({ promoFree: true, promoNote: "", paypal: "miasikkuba", monthlyFee: 10, monthlyTrips: 2, tripFee: 10, freeTrips: 1 });
const MAX_PRICE = 10000;
const MAX_TRIPS = 50;
const USER_LIMIT_MAX = 1000000;
const USER_LIMIT_FULL = "Podavo Voyage przyjmuje teraz ograniczoną liczbę użytkowników i limit kont został osiągnięty. Spróbuj ponownie później.";
const PAYWALL = "Wykorzystałeś podróże w swoim planie. Wybierz abonament albo opłać tę podróż, aby ją zapisać.";

class PlanError extends Error {
  constructor(message, statusCode = 400, extra = {}) { super(message); this.name = "PlanError"; this.statusCode = statusCode; Object.assign(this, extra); }
}

// The PayPal.Me name for voluntary support; a pasted link or @name is accepted too, empty = no support button.
function paypalName(value, strict) {
  const name = typeof value === "string" ? value.trim().replace(/^(https?:\/\/)?(www\.)?(paypal\.me|paypal\.com\/paypalme)\//i, "").replace(/^@|\/$/g, "") : "";
  if (/^[A-Za-z0-9]{0,20}$/.test(name)) return name;
  if (strict) throw new PlanError("Nazwa PayPal.Me ma do 20 liter i cyfr, np. z adresu paypal.me/nazwa.");
  return "";
}

// Clean prices from any input; strict = throw a readable message instead of falling back.
function normalizePricing(v, strict = false) {
  const o = v && typeof v === "object" ? v : {};
  const price = (x, fallback, label) => {
    const n = Number(x ?? fallback);
    if (Number.isFinite(n) && n >= 0 && n <= MAX_PRICE) return Math.round(n * 100) / 100;
    if (strict) throw new PlanError(`${label}: podaj kwotę od 0 do ${MAX_PRICE} zł.`);
    return fallback;
  };
  const count = (x, fallback, label) => {
    const n = Number(x ?? fallback);
    if (Number.isInteger(n) && n >= 0 && n <= MAX_TRIPS) return n;
    if (strict) throw new PlanError(`${label}: podaj liczbę od 0 do ${MAX_TRIPS}.`);
    return fallback;
  };
  const d = DEFAULT_PRICING;
  return {
    promoFree: o.promoFree === undefined ? d.promoFree : o.promoFree === true,
    promoNote: typeof o.promoNote === "string" ? o.promoNote.trim().slice(0, 120) : "",
    paypal: o.paypal === undefined ? d.paypal : paypalName(o.paypal, strict),
    monthlyFee: price(o.monthlyFee, d.monthlyFee, "Abonament miesięczny"),
    monthlyTrips: count(o.monthlyTrips, d.monthlyTrips, "Podróże w abonamencie"),
    tripFee: price(o.tripFee, d.tripFee, "Opłata za podróż"),
    freeTrips: count(o.freeTrips, d.freeTrips, "Darmowe podróże"),
  };
}

// "0", "", missing or malformed = no limit.
function parseUserLimit(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}
function checkUserLimit(input) {
  if (input === null || input === undefined || input === "" || input === 0 || input === "0") return null;
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > USER_LIMIT_MAX) throw new PlanError("Limit użytkowników: liczba od 1 do 1 000 000 albo „bez limitu”.");
  return n;
}

const tripIds = (favorites) => new Set((Array.isArray(favorites) ? favorites : []).filter((f) => f?.type === "trip" && f.id).map((f) => String(f.id)));

// The trips of `after` that need an entitlement: not in `before` (the saved list) and not entitled already.
function newTrips(before, after, entitled) {
  const old = tripIds(before);
  return [...tripIds(after)].filter((id) => !old.has(id) && !entitled.has(id));
}

// Where each new trip's entitlement comes from, in order: promotion/exempt, free trips, the subscription's trips this
// month, paid single trips. Returns { grants: [{ tripId, source }], missing } - missing > 0 means the save is refused.
function allocate(ids, { pricing, exempt = false, usage }) {
  const grants = [];
  let free = Math.max(0, pricing.freeTrips - usage.free);
  let sub = usage.subscriptionActive ? Math.max(0, pricing.monthlyTrips - usage.subThisPeriod) : 0;
  let credits = Math.max(0, usage.credits);
  let missing = 0;
  for (const tripId of ids) {
    if (pricing.promoFree) grants.push({ tripId, source: "promo" });
    else if (exempt) grants.push({ tripId, source: "exempt" });
    else if (free > 0) { free--; grants.push({ tripId, source: "free" }); }
    else if (sub > 0) { sub--; grants.push({ tripId, source: "sub" }); }
    else if (credits > 0) { credits--; grants.push({ tripId, source: "credit" }); }
    else missing++;
  }
  return { grants, missing };
}

// What the person sees about their plan ("Twój plan" in the app, paywall).
function planSummary({ pricing, exempt = false, usage }) {
  return {
    promoFree: pricing.promoFree,
    promoNote: pricing.promoNote,
    exempt,
    prices: { monthlyFee: pricing.monthlyFee, monthlyTrips: pricing.monthlyTrips, tripFee: pricing.tripFee, freeTrips: pricing.freeTrips },
    freeLeft: Math.max(0, pricing.freeTrips - usage.free),
    subscriptionUntil: usage.subscriptionUntil || null,
    subscriptionLeft: usage.subscriptionActive ? Math.max(0, pricing.monthlyTrips - usage.subThisPeriod) : 0,
    credits: Math.max(0, usage.credits),
  };
}

// The plans store on Azure SQL. readSetting/saveSetting are src/database.js's (key → { value, updatedAt } | null).
function createPlans({ pool, readSetting, saveSetting, adminEmails = process.env.ADMIN_EMAILS || "", cacheMs = 10000, now = Date.now }) {
  const admins = new Set(String(adminEmails).split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
  const isExempt = (user) => Boolean(user && (user.isAdmin || admins.has(String(user.email || "").toLowerCase())));
  const cache = new Map();
  async function setting(key) {
    const hit = cache.get(key);
    if (hit && now() - hit.at < cacheMs) return hit.row;
    let row = null;
    try { row = await readSetting(key); } catch (error) { console.warn(`plans: ${key} not readable -`, error.message); }
    cache.set(key, { at: now(), row });
    return row;
  }
  const parse = (row) => { try { return row ? JSON.parse(row.value) : null; } catch { return null; } };

  async function readPricing() {
    const row = await setting("pricing");
    const stored = parse(row);
    return { ...normalizePricing(stored?.pricing), updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null, updatedBy: stored?.updatedBy || null };
  }
  async function savePricing(input, user) {
    const pricing = normalizePricing(input, true);
    await saveSetting("pricing", JSON.stringify({ pricing, updatedBy: String(user?.displayName || user?.email || "") }));
    cache.delete("pricing");
    return readPricing();
  }

  async function countUsers() {
    const r = await pool.request().query(`SELECT COUNT(*) AS n FROM dbo.AppUser WHERE is_admin = 0`);
    return r.recordset[0].n;
  }
  async function userLimitState() {
    const row = await setting("userLimit");
    const stored = parse(row);
    return { limit: parseUserLimit(stored?.limit), count: await countUsers(), updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null, updatedBy: stored?.updatedBy || null };
  }
  async function setUserLimit(input, user) {
    const limit = checkUserLimit(input);
    await saveSetting("userLimit", JSON.stringify({ limit: limit || 0, updatedBy: String(user?.displayName || user?.email || "") }));
    cache.delete("userLimit");
    return userLimitState();
  }
  // Called before a new person's first row in dbo.AppUser is written (admins pass).
  async function assertRoomForNewUser(email) {
    if (admins.has(String(email || "").toLowerCase())) return;
    const limit = parseUserLimit(parse(await setting("userLimit"))?.limit);
    if (limit !== null && (await countUsers()) >= limit) throw new PlanError(USER_LIMIT_FULL, 403);
  }

  async function usageOf(userId) {
    const r = await pool.request().input("u", sql.UniqueIdentifier, userId).query(`
      SELECT subscription_until, trip_credits FROM dbo.UserPlan WHERE user_id = @u;
      SELECT trip_id, source, created_at FROM dbo.TripEntitlement WHERE user_id = @u;`);
    const plan = r.recordsets[0][0];
    const rows = r.recordsets[1];
    const until = plan?.subscription_until ? new Date(plan.subscription_until) : null;
    const active = Boolean(until && until.getTime() > now());
    const periodStart = until ? new Date(until) : null;
    if (periodStart) periodStart.setUTCMonth(periodStart.getUTCMonth() - 1);
    const used = (source) => rows.filter((x) => x.source === source);
    return {
      entitled: new Set(rows.map((x) => String(x.trip_id))),
      usage: {
        free: used("free").length,
        subscriptionActive: active,
        subscriptionUntil: until ? until.toISOString() : null,
        subThisPeriod: active ? used("sub").filter((x) => new Date(x.created_at) >= periodStart).length : 0,
        credits: Math.max(0, (plan?.trip_credits || 0) - used("credit").length),
      },
    };
  }
  async function summary(user) {
    const [pricing, { usage }] = await Promise.all([readPricing(), usageOf(user.id)]);
    return planSummary({ pricing, exempt: isExempt(user), usage });
  }

  // Before favourites are saved: every new trip gets its entitlement, or the save is refused with 402.
  async function admitTrips(user, before, after) {
    const { entitled, usage } = await usageOf(user.id);
    const ids = newTrips(before, after, entitled);
    if (!ids.length) return [];
    const pricing = await readPricing();
    const { grants, missing } = allocate(ids, { pricing, exempt: isExempt(user), usage });
    if (missing) throw new PlanError(PAYWALL, 402, { plan: planSummary({ pricing, exempt: isExempt(user), usage }) });
    for (const g of grants) {
      await pool.request().input("u", sql.UniqueIdentifier, user.id).input("t", sql.NVarChar(200), g.tripId).input("s", sql.VarChar(10), g.source)
        .query(`IF NOT EXISTS (SELECT 1 FROM dbo.TripEntitlement WHERE user_id = @u AND trip_id = @t)
                  INSERT INTO dbo.TripEntitlement (user_id, trip_id, source) VALUES (@u, @t, @s);`);
    }
    return grants;
  }

  // A completed payment: a month of subscription (from today or from the end of the current one) or one more trip.
  async function grant(userId, kind, request = pool.request()) {
    const q = kind === "subscription"
      ? `UPDATE dbo.UserPlan SET subscription_until = DATEADD(month, 1, CASE WHEN subscription_until > SYSUTCDATETIME() THEN subscription_until ELSE SYSUTCDATETIME() END), updated_at = SYSUTCDATETIME() WHERE user_id = @u;
         IF @@ROWCOUNT = 0 INSERT INTO dbo.UserPlan (user_id, subscription_until, trip_credits) VALUES (@u, DATEADD(month, 1, SYSUTCDATETIME()), 0);`
      : `UPDATE dbo.UserPlan SET trip_credits = trip_credits + 1, updated_at = SYSUTCDATETIME() WHERE user_id = @u;
         IF @@ROWCOUNT = 0 INSERT INTO dbo.UserPlan (user_id, subscription_until, trip_credits) VALUES (@u, NULL, 1);`;
    await request.input("u", sql.UniqueIdentifier, userId).query(q);
  }

  return { readPricing, savePricing, userLimitState, setUserLimit, assertRoomForNewUser, summary, admitTrips, grant, isExempt };
}

module.exports = { DEFAULT_PRICING, PlanError, USER_LIMIT_FULL, allocate, checkUserLimit, createPlans, newTrips, normalizePricing, parseUserLimit, planSummary };
