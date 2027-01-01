"use strict";

// Flying home from another airport than the one landed at (in to Luton, home from Stansted): the ride to that airport is
// planned on its own, with timetables and Pod.AI, and used in the leave time and the budget.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createTransferAi } = require("../src/transfer-ai");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const app = read("assets/app.js");
const plain = (x) => JSON.parse(JSON.stringify(x));
const fn = (name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf("\n}\n", app.indexOf(`function ${name}(`)) + 3);

const ctx = (() => {
  const c = { Intl, URLSearchParams, xpLang: () => "pl", LEGP: new Map(), L2: (pl) => pl, legZone: () => "Europe/London", hotelPoint: (T, d) => c.hotelOn(T, d), tidOf: () => "t", XFER: new Map() };
  c.window = c;
  vm.runInNewContext(read("assets/app.tripdash.js"), c);
  vm.runInNewContext(read("assets/app.dashboard.js"), c);
  const block = app.slice(app.indexOf("const RET_BEFORE=120"), app.indexOf("async function retAiAsk("));
  const line = (start) => app.slice(app.indexOf(start), app.indexOf("\n", app.indexOf(start)));
  vm.runInNewContext([line("const XMODE="), line("const XAI_MODE="), line("const isRide="), line("const rideName="), line("const ptOf="), line("function addDays("), fn("addClock"), fn("hotelOn"), block, fn("retCostOf"), fn("tripReturnPlan"),
    "this.api={retDiffers, tripRetCtx, tripRetRide, retLeave, retRidePick, retRideAi, retAiKey, retCostOf, tripReturnPlan, RXAI, ROPT, retOptKey, retRideOpt};"].join("\n"), c);
  return c;
})();
const A = ctx.api;
const trip = (x = {}) => ({ out: { from: "KRK", to: "LTN", day: "2027-01-13", dep: "10:00", arr: "11:30" }, ret: { from: "STN", to: "KRK", fromLabel: "Londyn Stansted (STN)", day: "2027-01-16", dep: "15:00", arr: "18:20", fromPoint: [51.885, 0.235] },
  hotel: { name: "Hilton", lat: 51.52, lon: -0.17 }, xfer: { name: "Thameslink", kind: "rail", minutes: 80, pln: 90 }, ...x });

test("only another airport asks for its own ride; the choice holds for that airport and that stay", () => {
  assert.equal(A.tripRetCtx(trip({ ret: { from: "LTN", day: "2027-01-16", dep: "15:00" } }), {}), null, "same airport: the same way back, as before");
  const T = trip(), c = A.tripRetCtx(T, {});
  assert.equal(c.code, "STN"); assert.deepEqual(plain(c.from.at), [51.52, -0.17]);
  const OPTS = { options: [{ id: "taxi", kind: "taxi", name: "Taxi", minutes: 75, transfers: 0, alight: "London Stansted Airport", fare: { text: "about £110", pln: 620 }, timetable: false }] };
  A.ROPT.set(A.retOptKey(c), OPTS);
  assert.equal(A.retRidePick(c, "gone"), null);
  T.retXfer = plain(A.retRidePick(c, "taxi"));
  assert.equal(A.tripRetRide(T).kind, "taxi");
  assert.equal(A.tripRetRide({ ...T, ret: { ...T.ret, from: "LGW" } }), null, "another airport");
  assert.equal(A.tripRetRide({ ...T, hotel: { name: "Ibis" } }), null, "another hotel");
  assert.equal(A.tripRetCtx(trip({ stopHotels: [{ key: "dest2", name: "Ibis", checkin: "2027-01-15" }] }), {}).from.name, "Ibis", "from the last stay");
});

test("leave time: the ride to the return airport, never the arrival transfer; a timetable connection keeps its departure", () => {
  const T = trip();
  assert.equal(A.tripReturnPlan(T).leave, null, "80 min from Luton says nothing about Stansted");
  const c = A.tripRetCtx(T, {});
  const SE = { id: "se", kind: "rail", line: "Stansted Express", agency: "Greater Anglia", name: "Stansted Express", lines: [{ kind: "metro", line: "Circle" }, { kind: "rail", line: "Stansted Express" }], minutes: 58, transfers: 1, walkMin: 3, board: { name: "Edgware Road", at: [51.52, -0.167], walkMin: 3 }, alight: "Stansted Airport", departures: ["11:25", "11:55"], leave: { clock: "11:52" }, arrive: { clock: "12:50" },
    fare: { text: "£21-23", pln: 107 }, ticketUrl: "https://www.stanstedexpress.com", timetable: true, steps: [{ kind: "walk", minutes: 3 }, { kind: "metro", line: "Circle", from: "Edgware Road", to: "Liverpool Street" }, { kind: "rail", line: "Stansted Express", from: "Liverpool Street", to: "Stansted Airport" }] };
  A.ROPT.set(A.retOptKey(c), { options: [SE] });
  T.retXfer = plain(A.retRidePick(c, "se"));
  const card = plain(A.retRideOpt(T.retXfer));
  for (const k of ["id", "kind", "name", "lines", "minutes", "walkMin", "alight", "departures", "ticketUrl", "timetable"]) assert.deepEqual(card[k], SE[k].map && k === "lines" ? SE.lines.map((l) => ({ ...l, color: "", textColor: "" })) : SE[k], `the saved ride shows the same card: ${k}`);
  assert.deepEqual(card.board, SE.board); assert.equal(card.fare.pln, 107);
  assert.equal(T.retXfer.by, "2027-01-16T13:00"); assert.equal(T.retXfer.board, "Edgware Road"); assert.equal(T.retXfer.alight, "Stansted Airport");
  assert.deepEqual(plain(A.tripReturnPlan(T).leave), { day: "2027-01-16", clock: "11:52", minutes: 58 });
  T.ret.dep = "18:00";
  assert.equal(A.tripReturnPlan(T).leave.clock, "15:02", "the flight moved: counted from the ride's length");
  T.ret.dep = "02:30"; T.retXfer = { ...T.retXfer, dep: "23:20", by: "2027-01-16T00:30" };
  assert.deepEqual(plain(A.tripReturnPlan(T).leave), { day: "2027-01-15", clock: "23:20", minutes: 58 }, "the evening before");
  assert.equal(A.tripReturnPlan(trip({ ret: { ...trip().ret, from: "LTN" } })).leave.clock, "11:40", "same airport: unchanged");
});

test("a Pod.AI option is saved with its stops, steps and slower time", () => {
  const T = trip(), c = A.tripRetCtx(T, {});
  A.RXAI.set(A.retAiKey(c), { data: { options: [{ title: "Metro + Stansted Express", minMinutes: 65, maxMinutes: 80, cost: "ok. £25", pln: 122, steps: [{ mode: "metro", from: "Edgware Road", to: "Liverpool Street", line: "Circle", direction: "Aldgate", minutes: 18, toAt: [51.51, -0.08] }, { mode: "rail", from: "Liverpool Street", to: "Stansted Airport", line: "Stansted Express", minutes: 48, toAt: [51.885, 0.235] }] }] } });
  const R = T.retXfer = plain(A.retRideAi(c, 0));
  assert.equal(R.ai, true); assert.equal(R.pln, 122); assert.equal(A.retRideOpt(R).lines.length, 2); assert.equal(A.retRideOpt(R).ai, true); assert.equal(R.minutes, 80); assert.equal(R.transfers, 1); assert.equal(R.steps[0].headsign, "Aldgate"); assert.deepEqual(R.path[0].at, [51.51, -0.08]);
  assert.equal(A.tripReturnPlan(T).leave.clock, "11:40");
});

test("budget: the arrival transfer counts once and the ride to the other airport is its own row", () => {
  const T = trip(), rows = (x) => plain(ctx.PVW.rideRows(x, { people: 3, open: true, back: A.retCostOf(x) }, (pl) => pl));
  let [there, back] = rows(T);
  assert.equal(there.value, 270); assert.equal(there.hint, "w jedną stronę"); assert.equal(back.value, null); assert.match(back.label, /Na lotnisko STN/); assert.equal(back.group, "Transfer na lotnisko");
  T.rides = { back: { pln: 120, per: "person", key: A.retCostOf(T).key } };
  assert.equal(rows(T)[1].value, 360);
  T.retXfer = { airport: "STN", place: "Hilton", kind: "rail", name: "Stansted Express", pln: 107 };
  assert.equal(rows(T)[1].value, 321, "the chosen card's price, per person");
  T.retXfer = { airport: "STN", place: "Hilton", kind: "taxi", name: "Taxi", pln: 620 };
  assert.equal(rows(T)[1].value, 620, "one taxi for three");
  T.retXfer = plain(A.retRidePick(A.tripRetCtx(T, {}), "skip"));
  assert.equal(rows(T)[1].value, 0, "someone drives");
  const same = trip({ ret: { ...trip().ret, from: "LTN" } });
  assert.deepEqual(rows(same).slice(0, 2).map((r) => [r.group, r.value]), [["Transfer z lotniska", 270], ["Transfer na lotnisko", 270]], "same airport: the same price each way");
});

test("own prices: each way has its own; an amount from before the split still covers both ways", () => {
  const { budgetApply, budgetKey, rideKey, rideRows } = ctx.PVW, id = (pl) => pl;
  const T = trip({ ret: { ...trip().ret, from: "LTN" }, xfer: { name: "DART", kind: "rail" } });
  const costs = () => ({ people: 3, rows: rideRows(T, { people: 3, open: true, back: A.retCostOf(T) }, id) });
  const get = (g) => plain(budgetApply(costs(), T, id)).rows.find((r) => r.group === g);
  const fix = (v, k) => ({ v, man: 1, key: budgetKey(k, T, [], 3) });
  T.bud = { fix: { transferBack: fix(300, "transferBack") } };
  assert.equal(get("Transfer na lotnisko").value, 300); assert.equal(get("Transfer z lotniska").value, null);
  T.bud = { fix: { transfer: { v: 650, man: 1, key: `3|${rideKey(T)}` } } };
  let r = plain(budgetApply(costs(), T, id));
  assert.equal(r.total, 650, "not counted twice"); assert.equal(r.included.transferBack, true);
  assert.match(get("Transfer z lotniska").label, /tam i z powrotem/); assert.match(get("Transfer na lotnisko").hint, /w cenie transferu/);
  T.bud = { fix: { transfer: fix(320, "transfer") } };
  r = plain(budgetApply(costs(), T, id));
  assert.equal(r.total, 320); assert.equal(get("Transfer na lotnisko").value, null, "a new amount is one way, the other still needs a price");
});

test("the server plans the way to the airport: from the hotel, ending at the terminal, kept apart from the way in", async () => {
  const asked = [], step = (from, to, mode = "rail") => ({ mode, from, to, line: "", direction: "", minutes: 20, howto: "", fromLat: null, fromLon: null, toLat: null, toLon: null });
  const llm = { enabled: () => true, model: () => "m", label: () => "t", askJson: async (q) => { asked.push(q); return { summary: "", options: [{ title: "x", minMinutes: 60, maxMinutes: 70, cost: "", steps: [step("Hilton", "Liverpool Street", "metro"), step("Liverpool Street", "Stansted")] }], tickets: [], tips: [] }; } };
  const ai = createTransferAi({ llm }), body = { airport: { code: "STN", city: "Londyn", lat: 51.885, lon: 0.235 }, target: { kind: "hotel", name: "Hilton", lat: 51.52, lon: -0.17 } };
  const back = await ai.plan("u", { ...body, direction: "to-airport", departure: "2027-01-16T15:00" });
  assert.deepEqual(back.options[0].steps[0].fromAt, [51.52, -0.17]); assert.deepEqual(back.options[0].steps[1].toAt, [51.885, 0.235]);
  const q = JSON.parse(asked[0].user);
  assert.equal(q.start.name, "Hilton"); assert.equal(q.departure, "2027-01-16T15:00"); assert.equal(q.destination, undefined); assert.match(asked[0].system, /flight home/);
  const there = await ai.plan("u", { ...body, arrival: "2027-01-13T15:00" });
  assert.equal(asked.length, 2, "the other direction is another question"); assert.deepEqual(there.options[0].steps[0].fromAt, [51.885, 0.235]);
  await ai.plan("u", { ...body, direction: "to-airport", departure: "2027-01-16T06:00" });
  assert.equal(asked.length, 3, "an early flight needs a night plan");
});

test("wired in the Powrót window, the planner's last step, the saved trip and the map", () => {
  assert.match(app, /flightBox\(T\.ret,'Powrót','ret'\)\+price\+swap\+tripRetHtml\(T,f\)\)/);
  assert.match(app, /\$\{C\?retRideHtml\(C, R, \{map:false, auto:true/);
  assert.match(app, /\.\.\.\(RR\?\{retXfer:RR\}:\{\}\)/);
  assert.match(app, /'stayXfer','retXfer','explore'\]/, "clearing it in the planner clears it in the trip");
  assert.match(app, /P\.retPick=\(R\.tid&&FAV\.items\.find/);
  assert.match(app, /direction:'to-airport'/);
  assert.match(app, /compact:true, redraw/, "the trip page shows the chosen card only");
  assert.match(app, /if\(retDep && retDiffers\(T\.out,T\.ret\)\)/);
});

test("budget: separate tickets there and back are side by side, the return in its own colour", () => {
  assert.match(app, /link\(o,L2\('Kup lot tam','Buy outbound'\),'buy2'\), \.\.\.link\(r,L2\('Kup powrót','Buy return'\),'buy2 back'\)/);
  const html = ctx.PVW.budgetHtml({ rows: [{ group: "Loty", label: "x", value: 1 }], total: 1 }, { actions: { Loty: [{ icon: "ticket", label: "Kup powrót", href: "https://x.pl", cls: "buy2 back" }] } });
  assert.match(html, /<a class="tw-bact buy2 back" href="https:\/\/x\.pl"/);
  assert.match(read("assets/app.ref.css"), /a\.tw-bact\.back\{background:#0F766E/);
});

test("the way to the airport is shown on the same cards as the way from it", () => {
  const step = app.slice(app.indexOf("function cityStep("), app.indexOf("function skipCard(")), ride = app.slice(app.indexOf("function retRideHtml("), app.indexOf("function tripRetHtml("));
  assert.match(step, /csCards\(d, \{sort:P\.csSort/); assert.match(ride, /csCards\(d, \{sort:RCS\.sort[^}]*back:true, attr:'rcs'/); assert.match(ride, /csCard\(o,\{picked:true, back:true, attr:'rcs'/);
  const c = { L2: (pl) => pl, esc: (x) => String(x ?? ""), fmtDuration: (m) => `${m} min`, routeSteps: () => "", CS_OPEN: new Set() };
  const line = (start) => app.slice(app.indexOf(start), app.indexOf("\n", app.indexOf(start)));
  vm.runInNewContext([line("const XMODE="), line("const CS_SORTS="), line("const lineChip="), fn("fareText"), fn("walkTo"), fn("csCards"), fn("csCard"), "this.csCards=csCards;"].join("\n"), c);
  const o = (id, x) => ({ id, kind: "bus", line: id, name: id, agency: "", lines: [{ kind: "bus", line: id }], minutes: 60, transfers: 0, walkMin: 5, board: { name: "Marble Arch", at: [51.51, -0.16], walkMin: 5 }, alight: "Stansted Airport", steps: [], timetable: true, ticketUrl: "https://x.pl", departures: [], fare: null, ...x });
  const d = { wanted: { clock: "13:00" }, airport: { lat: 1, lon: 2, name: "STN" }, options: [o("A6", { fare: { text: "£12", pln: 60 }, departures: ["09:10", "10:10"] }), o("SE", { minutes: 50, fare: { text: "£22", pln: 107 }, departures: ["11:25", "11:55"] })] };
  const back = c.csCards(d, { back: true, attr: "rcs", start: { lat: 51.52, lon: -0.17, name: "Londyn", place: "Hilton" }, goal: { lat: 51.885, lon: 0.235 }, picked: "SE" }), cards = back.cards.split("<article").slice(1);
  assert.match(cards[0], /Najtaniej[\s\S]*ok\. 60 zł[\s\S]*Gdzie iść: <b>Marble Arch<\/b> · 5 min pieszo<small>wysiadasz: Stansted Airport[\s\S]*Odjazdy[\s\S]*data-rcs-pick="A6"[\s\S]*Wybierz[\s\S]*Bilety/);
  assert.match(cards[1], /Najszybciej[\s\S]*Najpóźniejsze wyjście[\s\S]*Wybrano/); assert.doesNotMatch(back.cards, /od terminalu|Najbliższy odjazd/);
  assert.match(cards[0], /origin=51\.52,-0\.17&destination=51\.51,-0\.16&travelmode=walking/, "walk from the hotel to the stop"); assert.match(cards[0], /destination=51\.885,0\.235&travelmode=transit/);
  const there = c.csCards(d, { picked: null });
  assert.match(there.cards, /5 min pieszo od terminalu/); assert.match(there.cards, /data-cs-pick="A6"/); assert.match(there.cards.split("<article")[1], /Najbliższy odjazd/, "from the airport the next departure wins");
});

test("an AI price becomes złoty only when it is one clear amount per person", async () => {
  const { costOf } = require("../src/transfer-ai");
  assert.deepEqual(costOf("około £17-23/os."), { amount: 20, currency: "GBP" }); assert.deepEqual(costOf("od £9.90 + £2.80"), { amount: 12.7, currency: "GBP" }); assert.deepEqual(costOf("od £13,50 za osobę"), { amount: 13.5, currency: "GBP" }); assert.deepEqual(costOf("25 zł"), { amount: 25, currency: "PLN" });
  for (const x of ["", "£5 lub £10", "£5 + €3", "zależy od dnia"]) assert.equal(costOf(x), null, x);
});
