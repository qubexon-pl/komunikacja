"use strict";

// Online payments through PayU (REST API v2.1), ported from Podavo Clean (tidy/react/server/payu.ts) without the saved
// card and automatic renewal. What is paid: a month of the subscription, or one trip (prices from src/plans.js).
//
//   1. POST /api/payments { kind: "subscription" | "trip" } saves a dbo.Payment row and creates a PayU order with
//      notifyUrl = <app>/api/payu/notify and continueUrl = <app>/plan?platnosc=<id>. The browser goes to PayU.
//   2. PayU POSTs status changes to /api/payu/notify, signed with md5(body + second key). A wrong signature gets 400.
//   3. COMPLETED (once): the month or the trip is added to dbo.UserPlan (plans.grant), in the same transaction.
//   4. Back in the app, GET /api/payments/<id> also asks PayU directly while the payment is not final.
//
// Configuration: in /admin → Płatności (dbo.AppSetting 'payu', secrets never sent back), or the environment, which
// the panel overrides field by field: PAYU_POS_ID, PAYU_CLIENT_ID, PAYU_CLIENT_SECRET, PAYU_SECOND_KEY,
// PAYU_BASE_URL (default sandbox https://secure.snd.payu.com; production https://secure.payu.com), PAYU_NOTIFY_URL.
// The app's address comes from VOYAGE_APP_URL or APP_BASE_URL (else the request's own address).
const crypto = require("node:crypto");
const sql = require("mssql");
const { PlanError } = require("./plans");

const SANDBOX = "https://secure.snd.payu.com";
const PRODUCTION = "https://secure.payu.com";
const STATUSES = new Set(["NEW", "PENDING", "WAITING_FOR_CONFIRMATION", "COMPLETED", "CANCELED"]);
const FINAL = new Set(["COMPLETED", "CANCELED"]);
const SECRET_FIELDS = ["clientSecret", "secondKey"];

const grosze = (zl) => String(Math.round(Number(zl) * 100));
const field = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// The admin's PayU settings, cleaned. Empty secret fields keep the saved ones (the panel never sees them).
function normalizePayu(input, previous = {}) {
  const o = input && typeof input === "object" ? input : {};
  const out = {
    posId: field(o.posId, 20),
    clientId: field(o.clientId, 40),
    mode: o.mode === "production" ? "production" : "sandbox",
  };
  if (out.posId && !/^\d{1,20}$/.test(out.posId)) throw new PlanError("Id punktu płatności (pos_id) to liczba z panelu PayU.");
  if (out.clientId && !/^[\w-]{1,40}$/.test(out.clientId)) throw new PlanError("client_id ma nieprawidłowy format.");
  for (const key of SECRET_FIELDS) {
    const v = field(o[key], 80);
    if (v && !/^[\w-]{6,80}$/.test(v)) throw new PlanError("Klucz PayU ma nieprawidłowy format.");
    out[key] = o[`${key}Clear`] === true ? "" : v || previous[key] || "";
  }
  return out;
}

function signatureValid(rawBody, header, secondKey) {
  if (!header || !secondKey) return false;
  const parts = Object.fromEntries(String(header).split(";").map((kv) => kv.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k.trim().toLowerCase(), v.trim()]));
  const algorithm = String(parts.algorithm || "MD5").toUpperCase().replace("-", "");
  const hash = algorithm === "MD5" ? "md5" : algorithm === "SHA256" ? "sha256" : null;
  if (!hash || !parts.signature) return false;
  const expected = Buffer.from(crypto.createHash(hash).update(rawBody + secondKey, "utf8").digest("hex"));
  const given = Buffer.from(String(parts.signature).toLowerCase());
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function createPayments({ pool, plans, readSetting, saveSetting, env = process.env, fetchSource = fetch, now = Date.now }) {
  let saved = null;
  let savedAt = 0;
  async function stored() {
    if (saved && now() - savedAt < 30000) return saved;
    let value = {};
    try { const row = await readSetting("payu"); value = row ? JSON.parse(row.value).payu || {} : {}; } catch { value = {}; }
    saved = value; savedAt = now();
    return saved;
  }
  async function config() {
    const s = await stored();
    const e = (k) => String(env[k] || "").trim();
    const baseUrl = (s.mode ? (s.mode === "production" ? PRODUCTION : SANDBOX) : e("PAYU_BASE_URL") || SANDBOX).replace(/\/$/, "");
    return {
      posId: s.posId || e("PAYU_POS_ID"),
      clientId: s.clientId || e("PAYU_CLIENT_ID"),
      clientSecret: s.clientSecret || e("PAYU_CLIENT_SECRET"),
      secondKey: s.secondKey || e("PAYU_SECOND_KEY"),
      baseUrl,
      notifyUrl: e("PAYU_NOTIFY_URL"),
      appUrl: (e("VOYAGE_APP_URL") || e("APP_BASE_URL")).replace(/\/$/, ""),
    };
  }
  const configured = (c) => Boolean(c.posId && c.clientId && c.clientSecret && c.secondKey);

  // For the admin panel: what is set, never the secrets.
  async function status() {
    const c = await config();
    const s = await stored();
    return {
      configured: configured(c),
      sandbox: !/\/\/secure\.payu\.com$/.test(c.baseUrl),
      posId: c.posId, clientId: c.clientId,
      hasClientSecret: Boolean(c.clientSecret), hasSecondKey: Boolean(c.secondKey),
      fromPanel: Boolean(s.posId || s.clientId || s.clientSecret || s.secondKey),
      mode: s.mode || (/\/\/secure\.payu\.com$/.test(c.baseUrl) ? "production" : "sandbox"),
    };
  }
  async function saveConfig(input, user) {
    const payu = normalizePayu(input, await stored());
    await saveSetting("payu", JSON.stringify({ payu, updatedBy: String(user?.displayName || user?.email || "") }));
    saved = null; token = null;
    return status();
  }

  let token = null;
  async function accessToken(c) {
    if (token && token.until > now() && token.clientId === c.clientId) return token.value;
    const res = await fetchSource(`${c.baseUrl}/pl/standard/user/oauth/authorize`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret }),
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.access_token) throw new Error(`PayU OAuth ${res.status}`);
    token = { value: body.access_token, clientId: c.clientId, until: now() + Math.max(60, Number(body.expires_in) || 3600) * 1000 - 60000 };
    return token.value;
  }
  async function payuFetch(c, path, init = {}, retry = true) {
    const res = await fetchSource(`${c.baseUrl}${path}`, {
      ...init, redirect: "manual", signal: AbortSignal.timeout(20000),
      headers: { authorization: `Bearer ${await accessToken(c)}`, "content-type": "application/json", accept: "application/json" },
    });
    if (res.status === 401 && retry) { token = null; return payuFetch(c, path, init, false); }
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: res.status, body };
  }

  // POST /api/payments → { paymentId, redirectUri }.
  async function start(user, { kind } = {}, { ip = "127.0.0.1", origin = "" } = {}) {
    if (kind !== "subscription" && kind !== "trip") throw new PlanError("Wybierz abonament albo jedną podróż.");
    const c = await config();
    if (!configured(c)) throw new PlanError("Płatności online nie są jeszcze włączone. Spróbuj później.", 503);
    const pricing = await plans.readPricing();
    if (pricing.promoFree) throw new PlanError("Teraz wszystko jest za darmo, nic nie trzeba opłacać.", 409);
    const amount = kind === "subscription" ? pricing.monthlyFee : pricing.tripFee;
    if (!(amount > 0)) throw new PlanError("Ta opcja jest bezpłatna.", 409);
    const id = crypto.randomUUID();
    const app = c.appUrl || origin;
    await pool.request().input("id", sql.UniqueIdentifier, id).input("u", sql.UniqueIdentifier, user.id).input("k", sql.VarChar(16), kind)
      .input("a", sql.Decimal(10, 2), amount).query("INSERT INTO dbo.Payment (payment_id, user_id, kind, amount, status) VALUES (@id, @u, @k, @a, 'NEW');");
    const description = kind === "subscription" ? `Podavo Voyage: abonament na miesiąc (${pricing.monthlyTrips} podróże)` : "Podavo Voyage: jedna podróż";
    const [firstName, ...rest] = String(user.displayName || "").trim().split(/\s+/);
    const order = {
      notifyUrl: c.notifyUrl || `${app}/api/payu/notify`,
      continueUrl: `${app}/plan?platnosc=${id}`,
      customerIp: ip, merchantPosId: c.posId, description, currencyCode: "PLN", totalAmount: grosze(amount), extOrderId: id,
      buyer: { email: user.email, ...(firstName && { firstName }), ...(rest.length && { lastName: rest.join(" ") }), language: "pl", extCustomerId: user.id },
      products: [{ name: description, unitPrice: grosze(amount), quantity: "1" }],
    };
    let answer;
    try { answer = await payuFetch(c, "/api/v2_1/orders", { method: "POST", body: JSON.stringify(order) }); }
    catch (error) { answer = { status: 0, body: null, error }; }
    const code = String(answer.body?.status?.statusCode || "");
    const ok = [200, 201, 302].includes(answer.status) && (code === "SUCCESS" || code.startsWith("WARNING_CONTINUE")) && answer.body?.redirectUri;
    if (!ok) {
      console.error(`payu order ${id}: HTTP ${answer.status} ${code} ${answer.error?.message || ""}`.trim());
      await setStatus(id, "CANCELED");
      throw new PlanError("PayU nie przyjął płatności. Spróbuj ponownie za chwilę.", 502);
    }
    await pool.request().input("id", sql.UniqueIdentifier, id).input("o", sql.VarChar(64), String(answer.body.orderId || "").slice(0, 64))
      .query("UPDATE dbo.Payment SET provider_order_id = NULLIF(@o, ''), updated_at = SYSUTCDATETIME() WHERE payment_id = @id;");
    return { paymentId: id, redirectUri: answer.body.redirectUri };
  }

  async function setStatus(id, status) {
    await pool.request().input("id", sql.UniqueIdentifier, id).input("s", sql.VarChar(32), status)
      .query("UPDATE dbo.Payment SET status = @s, updated_at = SYSUTCDATETIME() WHERE payment_id = @id AND status NOT IN ('COMPLETED', 'CANCELED');");
  }
  // COMPLETED is applied once: the row moves to COMPLETED and the plan grows in one transaction.
  async function apply(id, status) {
    if (status !== "COMPLETED") return setStatus(id, status);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const r = await new sql.Request(tx).input("id", sql.UniqueIdentifier, id).query(`
        UPDATE dbo.Payment SET status = 'COMPLETED', completed_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
        OUTPUT inserted.user_id, inserted.kind WHERE payment_id = @id AND status <> 'COMPLETED';`);
      const row = r.recordset[0];
      if (row) await plans.grant(String(row.user_id).toLowerCase(), row.kind, new sql.Request(tx));
      await tx.commit();
    } catch (error) { await tx.rollback().catch(() => {}); throw error; }
  }

  // POST /api/payu/notify. false = refused (bad signature), true = taken (also when there is nothing to do).
  async function notify(rawBody, header) {
    const c = await config();
    if (!configured(c) || !signatureValid(rawBody, header, c.secondKey)) return false;
    let o;
    try { o = JSON.parse(rawBody)?.order; } catch { return false; }
    if (!o?.extOrderId || !STATUSES.has(String(o.status))) return true;
    if (!/^[0-9a-f-]{36}$/i.test(String(o.extOrderId))) return true;
    const r = await pool.request().input("id", sql.UniqueIdentifier, String(o.extOrderId))
      .query("SELECT payment_id, amount, provider_order_id FROM dbo.Payment WHERE payment_id = @id;");
    const p = r.recordset[0];
    if (!p) return true;
    if ((p.provider_order_id && o.orderId && p.provider_order_id !== o.orderId) || (o.totalAmount && String(o.totalAmount) !== grosze(p.amount)) || (o.merchantPosId && String(o.merchantPosId) !== c.posId)) {
      console.warn(`payu notify ${o.extOrderId}: order does not match, ignored`);
      return true;
    }
    await apply(p.payment_id, String(o.status));
    return true;
  }

  const view = (p) => ({ id: String(p.payment_id).toLowerCase(), kind: p.kind, amount: Number(p.amount), status: p.status,
    createdAt: new Date(p.created_at).toISOString(), ...(p.completed_at && { completedAt: new Date(p.completed_at).toISOString() }) });
  const asked = new Map();
  // GET /api/payments/<id>: only the payer (or an admin). Not final yet: PayU is asked directly, at most every 5 s.
  async function read(id, user, isAdmin = false) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new PlanError("Nie znaleziono płatności.", 404);
    const load = async () => (await pool.request().input("id", sql.UniqueIdentifier, id).query("SELECT * FROM dbo.Payment WHERE payment_id = @id;")).recordset[0];
    let p = await load();
    if (!p || (String(p.user_id).toLowerCase() !== String(user.id).toLowerCase() && !isAdmin)) throw new PlanError("Nie znaleziono płatności.", 404);
    if (!FINAL.has(p.status) && p.provider_order_id && now() - (asked.get(id) || 0) > 5000) {
      asked.set(id, now());
      if (asked.size > 1000) asked.clear();
      try {
        const c = await config();
        const { status, body } = await payuFetch(c, `/api/v2_1/orders/${encodeURIComponent(p.provider_order_id)}`, { method: "GET" });
        const o = body?.orders?.[0];
        if (status === 200 && o && STATUSES.has(o.status) && o.extOrderId === String(p.payment_id).toLowerCase() && String(o.totalAmount) === grosze(p.amount)) {
          await apply(p.payment_id, o.status);
          p = await load();
        }
      } catch (error) { console.warn(`payu order status ${id}:`, error.message); }
    }
    return view(p);
  }

  // Admin → Płatności: the newest payments with the payer, and totals.
  async function list({ limit = 200 } = {}) {
    const r = await pool.request().input("n", sql.Int, Math.min(Math.max(Number(limit) || 200, 1), 1000)).query(`
      SELECT TOP (@n) p.payment_id, p.kind, p.amount, p.status, p.provider_order_id, p.created_at, p.completed_at, u.email, u.display_name
      FROM dbo.Payment p LEFT JOIN dbo.AppUser u ON u.user_id = p.user_id ORDER BY p.created_at DESC;
      SELECT COUNT(*) AS paid, ISNULL(SUM(amount), 0) AS total,
             ISNULL(SUM(CASE WHEN completed_at >= DATEADD(day, -30, SYSUTCDATETIME()) THEN amount END), 0) AS last30
      FROM dbo.Payment WHERE status = 'COMPLETED';
      SELECT COUNT(*) AS subscribers FROM dbo.UserPlan WHERE subscription_until > SYSUTCDATETIME();`);
    const t = r.recordsets[1][0] || {};
    return {
      payments: r.recordsets[0].map((p) => ({ ...view(p), orderId: p.provider_order_id || null, email: p.email || null, name: p.display_name || null })),
      totals: { paid: t.paid || 0, total: Number(t.total || 0), last30: Number(t.last30 || 0), subscribers: r.recordsets[2][0]?.subscribers || 0 },
    };
  }

  return { status, saveConfig, start, notify, read, list };
}

module.exports = { createPayments, normalizePayu, signatureValid };
