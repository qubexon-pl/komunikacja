"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createServer } = require("../src/server");
const { DEFAULT_PRICING, PlanError, allocate, checkUserLimit, newTrips, normalizePricing, parseUserLimit, planSummary } = require("../src/plans");
const { normalizePayu, signatureValid } = require("../src/payments");
const { createLlmSettings, llmEnv, normalizeLlm } = require("../src/llm-settings");
const { createLlm } = require("../src/llm");
const { advise, targets, upgrade } = require("../src/infra");

const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const trip = (id) => ({ type: "trip", view: "podroz", id, from: "Rzeszów", to: "Rzym", name: id });

test("prices: free for now by default, 10 zł a month for 2 trips or 10 zł a trip, impossible values refused", () => {
  assert.deepEqual(normalizePricing(null), { ...DEFAULT_PRICING });
  assert.equal(DEFAULT_PRICING.promoFree, true);
  assert.equal(DEFAULT_PRICING.monthlyFee, 10);
  assert.equal(DEFAULT_PRICING.monthlyTrips, 2);
  assert.equal(DEFAULT_PRICING.tripFee, 10);
  assert.deepEqual(normalizePricing({ promoFree: false, monthlyFee: "19.999", tripFee: 7, freeTrips: 0, monthlyTrips: 3, promoNote: "  x " }),
    { promoFree: false, promoNote: "x", paypal: DEFAULT_PRICING.paypal, monthlyFee: 20, monthlyTrips: 3, tripFee: 7, freeTrips: 0 });
  assert.throws(() => normalizePricing({ monthlyFee: -1 }, true), /Abonament/);
  assert.throws(() => normalizePricing({ freeTrips: 1.5 }, true), /Darmowe/);
  assert.equal(normalizePricing({ monthlyFee: -1 }).monthlyFee, 10);
});

test("user limit: a whole number or no limit", () => {
  assert.equal(parseUserLimit("0"), null);
  assert.equal(parseUserLimit(""), null);
  assert.equal(parseUserLimit(1000), 1000);
  assert.equal(checkUserLimit(null), null);
  assert.equal(checkUserLimit("250"), 250);
  assert.throws(() => checkUserLimit(-3), PlanError);
  assert.throws(() => checkUserLimit(2.5), /Limit/);
});

test("only new trips need a place in the plan; earlier ones and ones paid before are free", () => {
  const before = [trip("a"), { type: "line", view: "ztm", id: "1", name: "1" }];
  assert.deepEqual(newTrips(before, [trip("a"), trip("b"), trip("c")], new Set(["c"])), ["b"]);
  assert.deepEqual(newTrips(before, [], new Set()), []);
});

test("new trips use free ones, then the subscription's month, then single paid trips; the rest are refused", () => {
  const pricing = normalizePricing({ promoFree: false, freeTrips: 1, monthlyTrips: 2 });
  const usage = { free: 0, subscriptionActive: true, subThisPeriod: 1, credits: 1 };
  const r = allocate(["a", "b", "c", "d"], { pricing, usage });
  assert.deepEqual(r.grants.map((g) => g.source), ["free", "sub", "credit"]);
  assert.equal(r.missing, 1);
  assert.deepEqual(allocate(["a"], { pricing: normalizePricing({}), usage: { free: 9, credits: 0 } }).grants, [{ tripId: "a", source: "promo" }]);
  assert.deepEqual(allocate(["a"], { pricing, exempt: true, usage: { free: 9, credits: 0 } }).grants, [{ tripId: "a", source: "exempt" }]);
  const s = planSummary({ pricing, usage: { free: 1, subscriptionActive: false, subThisPeriod: 0, credits: 2 } });
  assert.equal(s.freeLeft, 0);
  assert.equal(s.subscriptionLeft, 0);
  assert.equal(s.credits, 2);
});

test("PayU: only notifications signed with the second key are taken; saved keys stay when the field is left empty", () => {
  const body = JSON.stringify({ order: { extOrderId: "x", status: "COMPLETED" } });
  const md5 = crypto.createHash("md5").update(body + "second").digest("hex");
  assert.equal(signatureValid(body, `sender=checkout;signature=${md5};algorithm=MD5;content=DOCUMENT`, "second"), true);
  assert.equal(signatureValid(body, `sender=checkout;signature=${md5};algorithm=MD5`, "other"), false);
  assert.equal(signatureValid(body, undefined, "second"), false);
  const kept = normalizePayu({ posId: "300746", clientId: "300746", clientSecret: "", secondKey: "" }, { clientSecret: "oldsecret1", secondKey: "oldsecond1" });
  assert.deepEqual(kept, { posId: "300746", clientId: "300746", mode: "sandbox", clientSecret: "oldsecret1", secondKey: "oldsecond1" });
  assert.equal(normalizePayu({ secondKeyClear: true }, { secondKey: "oldsecond1" }).secondKey, "");
  assert.throws(() => normalizePayu({ posId: "abc" }), /pos_id/);
});

test("the model chosen in the panel replaces the server's settings; automatic keeps them; the key never goes back", async () => {
  assert.equal(llmEnv({ provider: "auto" }), null);
  assert.deepEqual(llmEnv(normalizeLlm({ provider: "foundry", endpoint: "my-foundry", model: "claude-opus-5-5" })), { VOYAGE_FOUNDRY_RESOURCE: "my-foundry", VOYAGE_FOUNDRY_DEPLOYMENT: "claude-opus-5-5" });
  assert.deepEqual(llmEnv(normalizeLlm({ provider: "off" })), {});
  assert.throws(() => normalizeLlm({ provider: "azure-openai", endpoint: "https://x.openai.azure.com" }), /wdrożenia/);
  assert.throws(() => normalizeLlm({ provider: "claude" }), /klucz/);
  assert.throws(() => normalizeLlm({ provider: "foundry", endpoint: "http://plain.example" }), /https/);

  const rows = new Map();
  const settings = createLlmSettings({ read: async (k) => rows.get(k) || null, save: async (k, v) => { rows.set(k, { value: v, updatedAt: new Date() }); } });
  const llm = createLlm({ env: { VOYAGE_OPENAI_API_KEY: "sk-env", VOYAGE_OPENAI_MODEL: "gpt-env" }, settings });
  assert.equal(llm.provider(), "openai");
  const view = await settings.set({ provider: "claude", apiKey: "sk-ant-secret", model: "claude-opus-5-5" }, { email: "boss@example.invalid" });
  assert.equal(view.hasApiKey, true);
  assert.equal("apiKey" in view, false);
  assert.equal(llm.provider(), "claude");
  assert.equal(llm.model(), "claude-opus-5-5");
  await settings.set({ provider: "claude", apiKey: "", model: "claude-opus-5-5" }, {});
  assert.equal(settings.current().apiKey, "sk-ant-secret", "an empty key field keeps the saved key");
  await settings.set({ provider: "off" }, {});
  assert.equal(llm.enabled(), false);
  await settings.set({ provider: "auto" }, {});
  assert.equal(llm.provider(), "openai");
});

test("infrastructure: the app's own Azure names, and plain advice", () => {
  const t = targets({ WEBSITE_OWNER_NAME: "sub-123+rg-komunikacja-plc-PolandCentralwebspace", WEBSITE_RESOURCE_GROUP: "rg-komunikacja-plc", WEBSITE_SITE_NAME: "podavo-voyage", AZURE_SQL_SERVER: "sql-voyage.database.windows.net", AZURE_SQL_DATABASE: "voyage" });
  assert.equal(t.subscription, "sub-123");
  assert.equal(t.app, "/subscriptions/sub-123/resourceGroups/rg-komunikacja-plc/providers/Microsoft.Web/sites/podavo-voyage");
  assert.equal(t.db, "/subscriptions/sub-123/resourceGroups/rg-komunikacja-plc/providers/Microsoft.Sql/servers/sql-voyage/databases/voyage");
  assert.match(advise({ plan: { sku: "B1", cpuAvg: 85, cpuMax: 99, memAvg: 50 } })[0].text, /B2/);
  assert.match(advise({ plan: { sku: "B1", cpuAvg: 10, cpuMax: 30, memAvg: 40 } })[0].text, /wystarcza/);
  // One verdict per plan: short spikes on a quiet plan are not an "upgrade" next to a "no change needed".
  const spikes = advise({ plan: { sku: "B2", cpuAvg: 17, cpuMax: 98, memAvg: 50 } });
  assert.equal(spikes.filter((x) => x.resource === "plan").length, 1);
  assert.equal(spikes[0].level, "info");
  assert.match(spikes[0].text, /nie jest potrzebna/);
  assert.doesNotMatch(spikes[0].text, /Rozważ/);
  // Never recommend the plan it already runs on.
  const busy = advise({ plan: { sku: "B2", cpuAvg: 85, cpuMax: 99, memAvg: 90 } });
  assert.equal(busy.length, 1);
  assert.equal(busy[0].level, "warn");
  assert.match(busy[0].text, /Rozważ B3/);
  assert.doesNotMatch(busy[0].text, /Rozważ B2/);
  assert.match(upgrade("S1"), /^S2/);
  assert.match(upgrade("P3v3"), /skalowanie/);
  assert.match(advise({ database: { status: "Paused", freeLimit: true, freeLimitBehavior: "AutoPause" } })[0].text, /darmowego limitu/);
});

// ----- the server, with the plans store replaced by a small in-memory one -----
const users = {
  admin: { id: "11111111-1111-4111-8111-111111111111", email: "boss@example.invalid", displayName: "Boss", isAdmin: true },
  rider: { id: "33333333-3333-4333-8333-333333333333", email: "rider@example.invalid", isAdmin: false },
};
async function start(t) {
  const saved = new Map();
  const state = { pricing: normalizePricing({ promoFree: false, freeTrips: 1 }), limit: null, entitled: new Set() };
  const plans = {
    readPricing: async () => ({ ...state.pricing, updatedAt: null, updatedBy: null }),
    savePricing: async (input) => { state.pricing = normalizePricing(input, true); return { ...state.pricing, updatedAt: "2026-12-01T08:00:00.000Z" }; },
    userLimitState: async () => ({ limit: state.limit, count: 3 }),
    setUserLimit: async (v) => { state.limit = checkUserLimit(v); return { limit: state.limit, count: 3 }; },
    summary: async () => planSummary({ pricing: state.pricing, usage: { free: state.entitled.size, subscriptionActive: false, subThisPeriod: 0, credits: 0 } }),
    async admitTrips(user, before, after) {
      const ids = newTrips(before, after, state.entitled);
      const { grants, missing } = allocate(ids, { pricing: state.pricing, usage: { free: state.entitled.size, subscriptionActive: false, subThisPeriod: 0, credits: 0 } });
      if (missing) throw new PlanError("Wykorzystałeś podróże w swoim planie.", 402, { plan: await plans.summary(user) });
      grants.forEach((g) => state.entitled.add(g.tripId));
    },
  };
  const auth = {
    resolveSession: async (token) => users[token] || null,
    getFavorites: async (id) => saved.get(id) || [],
    saveFavorites: async (id, list) => { saved.set(id, list); },
  };
  const server = createServer({ database: {}, auth, plans, payments: { status: async () => ({ configured: false }) } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const as = (who, url, method = "GET", body) => fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", Origin: base, Cookie: `rzbus_session=${who}` }, body: body && JSON.stringify(body) });
  return { as, state, saved };
}

test("saving a trip beyond the plan is refused with 402 and the plan; the trips already saved stay", async (t) => {
  const { as, saved } = await start(t);
  const first = await as("rider", "/api/favorites", "PUT", { favorites: [trip("a")] });
  assert.equal(first.status, 200, "the one free trip");
  const second = await as("rider", "/api/favorites", "PUT", { favorites: [trip("a"), trip("b")] });
  assert.equal(second.status, 402);
  const body = await second.json();
  assert.match(body.error, /planie/);
  assert.equal(body.plan.prices.tripFee, 10);
  assert.equal(saved.get(users.rider.id).length, 1);
  const plan = await (await as("rider", "/api/plan")).json();
  assert.equal(plan.payments, false);
  assert.equal((await as("rider", "/api/favorites", "PUT", { favorites: [trip("a"), { type: "line", view: "ztm", id: "1", name: "1" }] })).status, 200, "other favourites save as before");
});

test("prices and the user limit are for administrators; everyone reads the prices", async (t) => {
  const { as, state } = await start(t);
  assert.equal((await as("rider", "/api/admin/pricing")).status, 403);
  assert.equal((await as("rider", "/api/admin/user-limit", "PUT", { limit: 5 })).status, 403);
  const put = await as("admin", "/api/admin/pricing", "PUT", { pricing: { promoFree: true, monthlyFee: 12 } });
  assert.equal(put.status, 200);
  assert.equal(state.pricing.monthlyFee, 12);
  assert.equal((await as("admin", "/api/admin/pricing", "PUT", { pricing: { tripFee: -4 } })).status, 400);
  const limit = await as("admin", "/api/admin/user-limit", "PUT", { limit: 100 });
  assert.deepEqual(await limit.json(), { limit: 100, count: 3 });
  const pub = await (await as("nobody", "/api/pricing")).json();
  assert.equal(pub.pricing.promoFree, true);
  assert.equal("updatedBy" in pub.pricing, false);
});

test("the admin page has the new sections and the app loads the plan window", () => {
  const html = read("admin.html");
  for (const id of ["tab-plans", "tab-ai", "tab-infra", "ulPreset", "prPromo", "puSecond", "llmProvider", "infraBody"]) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(read("index.html"), /\/assets\/app\.plans\.js/);
  assert.match(read("assets/app.sw.js"), /\/assets\/app\.plans\.js/);
  assert.match(read("database/schema.sql"), /CREATE TABLE dbo\.TripEntitlement/);
});
