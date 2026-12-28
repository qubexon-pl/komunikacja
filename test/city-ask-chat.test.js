"use strict";

// Zapytaj Pod.AI as a short chat: about one place the answer tells a bit about it and suggests a trip day, minutes
// and a tip; only days of the trip are kept, odd minutes are dropped.
const assert = require("node:assert/strict");
const test = require("node:test");
const { createCityAsk, SCHEMA } = require("../src/city-ask");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const load = (file, name) => { const ctx = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "assets", file), "utf8"), ctx); return ctx[name]; };

const llm = (raw, seen) => ({ enabled: () => true, model: () => "m", label: () => "l", askJson: async (ask) => { seen.push(JSON.parse(ask.user)); seen.system = ask.system; return raw; } });

test("a place gets a suggested day, minutes and a tip; the model sees the days with what is planned", async () => {
  const seen = [];
  const ask = createCityAsk({ llm: llm({ answer: "Notting Hill to kolorowa dzielnica… Dodać na czwartek?", places: [
    { id: "", name: "Notting Hill", why: "kolorowe domy", lat: 51.509, lon: -0.196, day: "2027-01-14", minutes: 90, tip: "rano, potem Hyde Park" },
    { id: "", name: "Gdzieś", why: "", lat: null, lon: null, day: "2030-01-01", minutes: 5000, tip: "" }] }, seen) });
  const r = await ask.ask("u", { question: "Czy warto zobaczyć Notting Hill?", city: "Londyn", history: [{ q: "a", a: "b" }],
    days: [{ date: "2027-01-14", planned: ["Hyde Park"] }, { date: "bad", planned: [] }] });
  assert.equal(r.places[0].day, "2027-01-14"); assert.equal(r.places[0].minutes, 90); assert.equal(r.places[0].tip, "rano, potem Hyde Park");
  assert.equal(r.places[1].day, undefined, "not a trip day"); assert.equal(r.places[1].minutes, undefined);
  assert.equal(JSON.stringify(seen[0].tripDaysPlan), JSON.stringify([{ date: "2027-01-14", planned: ["Hyde Park"] }]));
  assert.equal(seen[0].earlier.length, 1);
  assert.match(seen.system, /end the answer with one short question whether to add it to the plan/);
});

test("the schema asks for day, minutes and tip", () => {
  assert.deepEqual(SCHEMA.properties.places.items.required, ["id", "name", "why", "lat", "lon", "day", "minutes", "tip"]);
});

test("trip page: the Zapytaj button opens the Pod.AI chat; a suggestion adds the place to the suggested day", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8"), ex = fs.readFileSync(path.join(__dirname, "..", "assets", "app.explore.js"), "utf8");
  assert.match(app, /class="xa-fab xa-fab-ask" data-xp-chat-open/);
  assert.match(app, /\$\{tab==='plan'&&cityBox&&!locked&&TRIPV\.sheet!=='dayplan'\?askLayerHtml\(f, sub\):''\}/, "in the whole Plan tab: Miejsca and Dni");
  assert.match(app, /if\(k==='dayplan'\) return [^\n]*askLayerHtml\(f,'days'\)/, "and over the full-screen day planner");
  assert.match(app, /days:\(\(\)=>\{ const pl=window\.PVP&&!f\.shared\?expPlan\(f,localKey\(c\)\):null; return xpTripDays\(f\)\.map\(d=>\(\{date:d\.value, planned:/);
  assert.match(app, /if\(day\) PVP\.assign\(plan, mine\.id, day\);/);
  assert.match(app, /const \[hi,pi,day\]=b\.dataset\.xpAskAdd\.split\(':'\); xpAskAdd\(f,\+hi,\+pi,day\|\|''\);/);
  assert.match(ex, /data-xp-ask-add="\$\{hi\}:\$\{pi\}:\$\{esc\(p\.day\)\}"/);
});

test("ask anything: the saved trip goes to the model in short, unknown fields are left out", async () => {
  const seen = [];
  const ask = createCityAsk({ llm: llm({ answer: "Lądujesz o 08:10.", places: [] }, seen) });
  await ask.ask("u", { question: "O której ląduję?", city: "Londyn", trip: { title: "Londyn", people: 2, home: "ul. Domowa 1",
    out: { day: "2027-01-14", from: "Kraków", to: "Londyn Stansted", dep: "06:35", arr: "08:10", airline: "Ryanair" }, ret: null,
    stays: [{ name: "Hilton", address: "Edgware Road", from: "2027-01-14", to: "2027-01-17" }, {}], cities: ["Londyn"] } });
  assert.deepEqual(seen[0].trip, { title: "Londyn", people: 2, outbound: { day: "2027-01-14", from: "Kraków", to: "Londyn Stansted", departs: "06:35", arrives: "08:10", carrier: "Ryanair" },
    stays: [{ name: "Hilton", address: "Edgware Road", checkIn: "2027-01-14", checkOut: "2027-01-17" }], cities: ["Londyn"] });
  await ask.ask("u", { question: "Czy warto?", city: "Londyn", trip: "x" });
  assert.equal(seen[1].trip, undefined);
  assert.match(seen.system, /as long as it relates to this trip/);
  assert.match(seen.system, /Never say that you added, moved or removed anything/);
});

test("a typed yes or no is recognised; a real question is not", () => {
  const { askReply } = load("app.explore.js", "PVX");
  for (const q of ["tak", "Tak!", "Tak, dodaj", "tak, poproszę", "yes", "Yes please", "ok", "yes, add it to the plan", "dodaj do planu"]) assert.equal(askReply(q), "yes", q);
  for (const q of ["nie", "No.", "nie, dzięki", "no thanks"]) assert.equal(askReply(q), "no", q);
  for (const q of ["", "tak, a ile to kosztuje?", "nie lubię muzeów, co innego?", "dodaj Hyde Park", "ok, and where to eat?", "okolica hotelu"]) assert.equal(askReply(q), "", q);
});

test("Planuj: the card needs an upcoming trip, keeps the chosen one and escapes titles", () => {
  const PVH = load("app.home.js", "PVH"), t = (pl) => pl;
  assert.equal(PVH.askHtml([], { t }), "");
  const html = PVH.askHtml([{ tid: "a", title: "Rzym", day: "2027-01-02", back: "" }, { tid: "b", title: "<b>Londyn</b>", day: "2027-01-14", back: "2027-01-17" }], { t, sel: "b" });
  assert.match(html, /Zapytaj o cokolwiek/);
  assert.match(html, /<option value="b" selected>&lt;b&gt;Londyn&lt;\/b&gt; · 14 sty – 17 sty</);
  assert.match(html, /data-plan-ask/);
});

test("chat window: the question stays at the bottom, the asked question shows while waiting, places come as cards", () => {
  const X = load("app.explore.js", "PVX"), t = (pl) => pl;
  const first = X.askHtml({ chat: true, t, more: "<i>more</i>" });
  assert.match(first, /W czym pomóc\?[\s\S]*data-xp-ask-ex=[\s\S]*<i>more<\/i><\/div><div class="xc-foot"><form/);
  const wait = X.askHtml({ chat: true, t, busy: true, pending: "<b>Gdzie?</b>", more: "more" });
  assert.match(wait, /&lt;b&gt;Gdzie\?&lt;\/b&gt;[\s\S]*xp-typing/);
  assert.doesNotMatch(wait, /W czym pomóc|data-xp-ask-ex/);
  const got = X.askHtml({ chat: true, t, dayLabel: (d) => d, thread: [{ q: "a", a: "b", places: [{ id: "", name: "Muzeum", day: "2027-01-15", minutes: 120, tip: "rano" }] }] });
  assert.match(got, /xp-sugg-meta[\s\S]*2027-01-15[\s\S]*ok\. 2 godz\.[\s\S]*rano[\s\S]*data-xp-ask-add="0:0:2027-01-15"/);
});

test("Zapytaj o miejsca: Back returns to the chat, the page under it changes only after Szukaj miejsc", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");
  assert.match(app, /if\(askOpen\(\)\) PVUI\.layer\.enter\('ask', askBack\); else PVUI\.layer\.leave\('ask'\);/, "the phone's Back button closes the window, not the trip");
  assert.match(app, /XP\.aiMoreOpen=''; XP\.chatOpen=more\|\|''; renderTripPage\(\);/);
  assert.match(app, /data-xp-ai-more-back aria-label=/);
  assert.match(app, /\[data-xp-ai-more\]'\)\)\{ XP\.chatOpen=''; XP\.aiMoreOpen=tidOf\(f\);(?:(?!xpOpenPlaces).)*return true; \}/);
});
