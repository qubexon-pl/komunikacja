"use strict";

// "O miejscu": the article under the other language's name, the saved AI description when there is none, the window in
// front of the place window, and the way back from every window opened from a place.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once } = require("node:events");
const { createKnowledge } = require("../src/knowledge");
const { createPlaceAboutAi, placeOf } = require("../src/place-about-ai");
const { createServer } = require("../src/server");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const LONG = "Muzeum Historii Naturalnej w Londynie gromadzi okazy botaniczne, zoologiczne i paleontologiczne.";
const fakeLlm = (answer, asked = []) => ({ enabled: () => true, askJson: async (q) => { asked.push(q); if (answer instanceof Error) throw answer; return answer; } });

test("a place saved under its English name finds the Polish article", async () => {
  const fetchSource = async (url) => {
    if (url.includes("list=geosearch")) return ok({ query: { geosearch: url.includes("//en.") ? [{ title: "Natural History Museum, London" }] : [{ title: "Muzeum Historii Naturalnej w Londynie" }] } });
    if (url.includes("prop=langlinks")) { assert.match(url, /\/\/en\..*lllang=pl/); return ok({ query: { pages: { 1: { langlinks: [{ lang: "pl", "*": "Muzeum Historii Naturalnej w Londynie" }] } } } }); }
    if (url.includes("/page/summary/")) { assert.match(decodeURIComponent(url), /pl\.wikipedia.*Muzeum_Historii_Naturalnej_w_Londynie/); return ok({ title: "Muzeum Historii Naturalnej w Londynie", extract: LONG }); }
    return ok({ query: { pages: {} } });
  };
  const k = createKnowledge({ fetchSource }), q = { name: "Natural History Museum", lat: 51.4967, lon: -0.1764 };
  assert.equal((await k.about({ ...q, exact: true })).extract, LONG);
  assert.equal((await k.about(q)).found, false, "cities are looked up as before");
});

test("one place is never shortened to a general word", async () => {
  const fetchSource = async (url) => ok(url.includes("list=geosearch") ? { query: { geosearch: [{ title: "Muzeum" }] } } : { query: { pages: {} } });
  assert.equal((await createKnowledge({ fetchSource }).about({ name: "Muzeum Nieznane", lat: 1, lon: 1, exact: true })).found, false);
});

test("AI description: only the place is sent; an unknown place stays without one", async () => {
  const asked = [], ai = createPlaceAboutAi({ llm: fakeLlm({ known: true, short: "muzeum", description: LONG }, asked) });
  const r = await ai.describe(placeOf({ name: " Natural  History Museum ", city: "Londyn", lat: 51.49, lon: -0.17, note: "sekret" }), "u1");
  assert.equal(r.found, true); assert.equal(r.ai, true); assert.equal(r.extract, LONG);
  assert.deepEqual(JSON.parse(asked[0].user), { name: "Natural History Museum", city: "Londyn", lat: 51.49, lon: -0.17, lang: "pl" });
  const unsure = createPlaceAboutAi({ llm: fakeLlm({ known: false, short: "", description: LONG }) });
  assert.equal((await unsure.describe(placeOf({ name: "Coś" }), "u1")).found, false);
  await assert.rejects(createPlaceAboutAi({ llm: fakeLlm(new Error("down")) }).describe(placeOf({ name: "Coś" }), "u1"), { status: 502 });
  assert.throws(() => placeOf({ name: "" }), { status: 400 });
});

test("the description is saved: the next person gets it without asking AI again", async () => {
  const asked = [], saved = new Map();
  const snapshots = { read: async (k) => saved.get(k) || null, save: async (k, { body }) => { saved.set(k, body); }, info: async () => null, load: async () => null };
  const start = async () => {
    const server = createServer({ database: {}, snapshots, auth: { resolveSession: async () => ({ id: "u1", email: "a@example.com" }) }, placeAboutAi: createPlaceAboutAi({ llm: fakeLlm({ known: true, short: "muzeum", description: LONG }, asked) }) });
    server.listen(0, "127.0.0.1"); await once(server, "listening"); return server;
  };
  for (let i = 0; i < 2; i += 1) { // a new server each time: the memory is empty, the database is not
    const server = await start(), base = `http://127.0.0.1:${server.address().port}`;
    try {
      const r = await fetch(`${base}/api/ai/place-about`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, Cookie: "session=x" }, body: JSON.stringify({ name: "Natural History Museum", city: "Londyn", lat: 51.4967, lon: -0.1764 }) });
      assert.equal(r.status, 200); assert.equal((await r.json()).extract, LONG);
    } finally { server.close(); }
  }
  assert.equal(asked.length, 1);
  assert.ok([...saved.keys()].some((k) => k.startsWith("aboutai:")));
});

test("windows: in front of the place window, with an arrow back and ×", () => {
  const ctx = { URLSearchParams, encodeURIComponent };
  for (const f of ["assets/app.ui.js", "assets/app.explore.js", "assets/app.places.js"]) vm.runInNewContext(read(f), ctx);
  const { PVUI, PVP } = ctx;
  assert.match(PVUI.sheetHtml({ id: "a", title: "Big Ben", back: true }), /data-pv-back aria-label="Wróć"[\s\S]*data-pv-close/);
  assert.doesNotMatch(PVUI.sheetHtml({ id: "a", title: "Big Ben" }), /data-pv-back/);
  assert.match(PVP.withBack(PVP.minSheetHtml({ id: "b", name: "Big Ben", min: 30 })), /data-mp-back aria-label="Wróć"[\s\S]*data-mp-close/);
  const html = PVP.placeAboutHtml({ name: "X", kind: "museum", extract: LONG, ai: true });
  assert.match(html, /Opis przygotowało AI/); assert.doesNotMatch(html, /CC BY-SA/);
  const over = +/\.pv-over\{ z-index:(\d+) !important/.exec(read("assets/app.shell.css"))[1], modal = +/\.xp-modal\{position:fixed; inset:0; z-index:(\d+)/.exec(read("assets/app.explore.css"))[1];
  assert.ok(over > modal);
});
