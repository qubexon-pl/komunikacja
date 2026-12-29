"use strict";
// Mobile layout of the trip page (below 600 px): compact header, sticky tabs with Dni | Miejsca and the map, folding days,
// the tab in the address, the Podróże badge and PL/EN in the account page. Desktop markup stays as it was.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const app = read("assets/app.js"), css = read("assets/app.ref.css"), html = read("index.html"), account = read("assets/app.account.js");
const t = (pl) => pl, en = (pl, e) => e;
const load = () => { const c = { window: {}, Intl }; c.window = c; vm.runInNewContext(read("assets/app.tripdash.js"), c); return c.PVW; };
const plain = (x) => JSON.parse(JSON.stringify(x));

test("short dates use a hyphen and a short month", () => {
  const { dateShort } = load();
  assert.equal(dateShort("2027-01-13", "2027-01-15"), "13-15 sty");
  assert.equal(dateShort("2027-01-13", "2027-01-15", "en"), "13-15 Jan");
  assert.equal(dateShort("2027-06-28", "2027-07-03"), "28 cze - 3 lip");
  assert.equal(dateShort("2026-12-30", "2027-01-02"), "30 gru 2026 - 2 sty 2027");
  assert.equal(dateShort("2027-01-13", ""), "13 sty");
  assert.equal(dateShort("", ""), "Termin do ustalenia");
});

test("phone header: no picture, name in one row with back and ⋮, full name in the menu, share only without a menu", () => {
  const { headerHtml } = load();
  const h = { phone: true, title: "Delegacja <Londyn>", shortDates: "13-15 sty", nights: 2, people: 3, pill: "za 22 dni", art: "x.svg", back: { href: "/my-trips", label: "Wróć" }, share: { attrs: "data-tp-share", label: "Udostępnij" }, menu: [{ icon: "pen", label: "Zmień nazwę", attrs: "data-dash-rename" }], menuOpen: true };
  const out = headerHtml(h, t);
  assert.match(out, /13-15 sty · 2 noce · 3 osoby<\/p><span class="tw-status">za 22 dni/);
  assert.doesNotMatch(out, /tw-art|x\.svg|tw-share/);
  assert.match(out, /role="menu"[^>]*><div class="tw-menu-name" role="presentation"><b>Delegacja &lt;Londyn&gt;<\/b>/);
  assert.match(headerHtml({ ...h, menu: null }, t), /tw-share/);
  assert.doesNotMatch(out, /data-dash-rename-form|dash-statemenu/, "rename and stage are windows, nothing opens inside the header");
  assert.match(headerHtml({ ...h, phone: false }, t), /tw-art/, "desktop keeps the picture");
});

test("phone tabs: always four icons, named for screen readers in both languages; memories never add a fifth", () => {
  const { tabsHtml } = load();
  for (const cur of ["overview", "memories"]) {
    const out = tabsHtml(cur, t, { phone: true, memories: true });
    assert.equal((out.match(/role="tab"/g) || []).length, 4);
    assert.equal((out.match(/tabindex="0"/g) || []).length, 1, "the keyboard can always enter the tabs");
    for (const [icon, name] of [["table-cells-large", "Przegląd"], ["route", "Plan"], ["wallet", "Budżet"], ["file-lines", "Dokumenty"]])
      assert.match(out, new RegExp(`aria-label="${name}" title="${name}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i></button>`));
  }
  assert.match(tabsHtml("docs", en, { phone: true }), /aria-label="Documents"/);
  assert.match(css, /\.tw \.is-phone \.tw-tabs button i\{display:inline-block/, "icons are hidden on wider screens only");
  assert.match(tabsHtml("docs", t), /<span>Dokumenty i pakowanie<\/span>/, "desktop keeps the names");
});

test("the tab lives in the address and comes back with Back", () => {
  const { tabHash, hashTab } = load();
  for (const [tab, sub, hash] of [["overview", "", ""], ["plan", "days", "#plan"], ["plan", "places", "#places"], ["budget", "", "#budget"], ["docs", "", "#documents"], ["memories", "", "#memories"]]) {
    assert.equal(tabHash(tab, sub), hash);
    if (hash) assert.deepEqual(plain(hashTab(hash)), [tab, sub]);
  }
  assert.equal(hashTab("#bogus"), null);
  const go = app.slice(app.indexOf("function goPage("), app.indexOf("// Dolny pasek:"));
  assert.ok(go.indexOf("history.pushState") < go.indexOf("setSubpage(sub);\n  }"), "the new history entry comes before the page changes the address");
});

test("days: today is open during the trip, otherwise the first two; the saved choice wins", () => {
  const { openDays } = load(), d = ["2027-01-13", "2027-01-14", "2027-01-15"];
  assert.deepEqual(plain(openDays(d, "2026-12-22")), [true, false, false]);
  assert.deepEqual(plain(openDays(d, "2027-01-15")), [false, false, true]);
  assert.deepEqual(plain(openDays(d, "2026-12-22", { "2027-01-13": 0, "2027-01-15": 1 })), [false, false, true]);
});

test("phone day: a header button that folds, status next to the title, photo as an icon; desktop days do not fold", () => {
  const { dayPlanHtml } = load();
  const day = { day: "2027-01-13", open: false, label: "Środa, 13 stycznia", right: "dzień 1 z 3", add: 'data-tw-day="2027-01-13"', rows: [{ time: "16:05", icon: "plane", title: "Lot KRK → STN", sub: "Ryanair", status: "scheduled", statusText: "Wg rozkładu", attrs: "data-x", quick: { icon: "camera", label: "Zdjęcie", attrs: "data-xp-photo" } }] };
  const out = dayPlanHtml([day], t, { phone: true });
  assert.match(out, /data-tw-dayfold="2027-01-13" aria-expanded="false" aria-controls="tw-day-0"/);
  assert.match(out, /id="tw-day-0" hidden/);
  assert.match(out, /<b>Lot KRK → STN<\/b><span class="tw-chip st-scheduled">Wg rozkładu<\/span>/);
  assert.match(out, /<span class="visually-hidden">Zdjęcie<\/span>/);
  assert.doesNotMatch(dayPlanHtml([day], t), /tw-dayfold| hidden>/);
});

test("Rozpocznij zwiedzanie on phones: only today, during the trip, after arrival", () => {
  const { canStartDay } = load(), arr = { day: "2027-01-13", time: "17:35" }, back = "2027-01-15";
  const can = (day, d, time) => canStartDay(day, { arr, back, now: { day: d, time } });
  assert.equal(can("2027-01-13", "2026-12-22", "12:00"), false, "before the trip");
  assert.equal(can("2027-01-13", "2027-01-13", "12:00"), false, "before landing");
  assert.equal(can("2027-01-13", "2027-01-13", "17:35"), true);
  assert.equal(can("2027-01-14", "2027-01-14", "08:00"), true);
  assert.equal(can("2027-01-15", "2027-01-14", "08:00"), false, "not another day");
  assert.equal(can("2027-01-20", "2027-01-20", "08:00"), false, "after the trip");
  assert.equal(canStartDay("2027-01-13", { now: { day: "2027-01-13", time: "20:00" } }), false, "no known arrival");
});

test("Podróże badge on phones counts trips that need action in the next 30 days", () => {
  const src = app.slice(app.indexOf("function tripsToFix("), app.indexOf("function navCounts("));
  const trip = (day, done, x = {}) => ({ type: "trip", status: "booked", day, done, ...x });
  const run = (items) => vm.runInNewContext(`${src};tripsToFix()`, {
    window: { PVT: {}, PVD: {} }, FAV: { items }, ymdOf: () => "2026-12-22",
    PVD: { daysBetween: (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) },
    mtVM: (f) => ({ day: f.day, readiness: f.over ? null : { done: f.done } }),
  });
  assert.equal(run([trip("2027-01-13", false), trip("2027-01-13", true), trip("2027-01-22", false), trip("2027-05-01", false), trip("2027-01-02", false, { archived: true }), trip("2026-11-01", false, { over: true }), trip("", false)]), 1);
  assert.equal(run([trip("2027-01-13", true)]), 0);
});

test("top bar and bottom bar on phones; the wide layouts keep their labels", () => {
  assert.match(html, /<span class="bn-wide">Ulubione<\/span><span class="bn-phone">Alerty<\/span>/);
  assert.match(css, /^\.bn-phone\{display:none !important\}/m);
  assert.match(read("assets/i18n.js"), /'Alerty':'Alerts'/);
  const phone = css.slice(css.indexOf(".bn-phone{display:none"));
  assert.match(phone, /@media \(max-width:599\.98px\)\{[\s\S]*\.topbar \.lang-switch\{display:none !important\}/);
  assert.match(account, /key:'quick'[\s\S]{0,300}act:'myphotos'[\s\S]{0,60}lang\]/);
  assert.match(account, /\.\.\.\(ph\?\[\]:\[lang\]\)/, "one language row");
  assert.match(app, /if\(S\.sub==='trip' && !twPhone\(\)\) twSticky\(\)/);
});

test("phones: the compact title follows the trip header, also inside Podavo's frame", () => {
  const src = app.slice(app.indexOf("function twHeadCheck(){"), app.indexOf("function twPhone(){ try"));
  const run = (bottom, scrolled, offsetTop = 0, safe = 0) => {
    let calls = 0;
    const head = { getBoundingClientRect: () => ({ bottom }) };
    const tw = { querySelector: (s) => (s === "[data-tw-sticky]" ? { previousElementSibling: head } : head), classList: { contains: () => scrolled } };
    vm.runInNewContext(`${src}; twHeadCheck();`, { S: { sub: "trip" }, document: { querySelector: (s) => (/topbar/.test(s) ? { safe: true } : tw) }, getComputedStyle: () => ({ paddingTop: safe + "px" }), window: { visualViewport: { offsetTop } }, Math, twSticky: () => { calls++; } });
    return calls;
  };
  assert.equal(run(145, true), 1, "header back on the screen: the second title goes away");
  assert.equal(run(45, true), 1);
  assert.equal(run(40, false), 1, "the tabs reach the place under the compact title: it comes");
  assert.equal(run(80, false, 0, 40), 1, "the status bar of the Android app moves that place down");
  assert.equal(run(85, false, 0, 40), 0);
  assert.equal(run(145, false), 0, "nothing changed, nothing recalculated");
  assert.equal(run(-60, true), 0);
  assert.doesNotMatch(app, /new IntersectionObserver\(\(\)=>\{ if\(S\.sub==='trip'\)/, "its margin is measured from Podavo's window, not from the frame");
});

test("sharing from the trip list opens the form at once, without the trip page", () => {
  const src = app.slice(app.indexOf("function shareTrip(id){"), app.indexOf("\n", app.indexOf("function shareTrip(id){")));
  const log = [], ctx = { TRIPV: {}, findTrip: (id) => (id === "t1" ? { tid: "t1" } : null), openPeople: (f) => log.push(f.tid), goPage: () => log.push("page") };
  vm.runInNewContext(`${src}; shareTrip("t1"); shareTrip("gone");`, ctx);
  assert.deepEqual(log, ["t1"]);
  assert.equal(ctx.TRIPV.id, "t1");
  assert.match(app, /if\(act==='share'\)\{ renderMyTrips\(\); return shareTrip\(f\.tid\)/);
  assert.match(app, /PVUI\?\.layer\.enter\('people'/, "Back closes the form");
});
