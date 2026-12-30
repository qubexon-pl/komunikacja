"use strict";

// Sharing a trip shows what the app is doing: a progress bar with the current step in the people window and in the bell.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "..", "assets/app.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const cut = (from, to) => { const a = app.indexOf(from), b = app.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return app.slice(a, b); };

/** The sharing code with a fake server. answers: { registered, post: { ok, body } | Error }. */
function setup(answers) {
  const log = [], said = [], shown = [];
  const ctx = {
    L2: (pl) => pl, setTimeout: () => 0, clearTimeout() {}, xpLang: () => "pl", CSS: { escape: String }, URLSearchParams,
    PEOPLE: { sending: false, open: true }, PEOPLE_EL: { querySelector: () => null, querySelectorAll: () => [], addEventListener: (type, fn) => { ctx[type] = fn; } },
    document: { getElementById: () => null }, TRIPV: { id: "t" }, findTrip: () => ({ tid: "t", trip: {} }), closeInviteList() {},
    isEmail: (s) => s.includes("@"), findPeople: async (email) => ({ email, registered: answers.registered }),
    loadShared: async () => {}, refreshPeople: async () => { log.push("refresh"); },
    fetch: async (url) => { log.push(url); if (answers.post instanceof Error) throw answers.post; return { ok: answers.post.ok, json: async () => answers.post.body }; },
  };
  vm.createContext(ctx);
  vm.runInContext(cut("const PEOPLE_BUSY=new Set()", "// Wynik udostępniania: pod polem") + cut("// Udostępnienie podróży z paskiem postępu", "PEOPLE_EL.addEventListener('input'")
    + cut("PEOPLE_EL.addEventListener('submit'", "// Propozycja AI na liście miejsc"), ctx);
  ctx.drawShareBusy = (box, x) => { const s = x && x.total ? `${x.step}/${x.total}` : x ? "…" : "off"; if (shown.at(-1) !== s) shown.push(s); };
  ctx.sayInvite = (text, ok) => said.push([ok, text]);
  const submit = async (value) => {
    const input = { value, dataset: {} };
    ctx.submit({ preventDefault() {}, target: { closest: () => ({ querySelector: () => input }) } });
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  };
  return { ctx, log, said, shown, submit };
}

test("an address without an account: three steps, then the bar goes away", async () => {
  const s = setup({ registered: false, post: { ok: true, body: { invite: { token: "k", emailed: true } } } });
  await s.submit("nowy@example.com");
  assert.deepEqual(s.shown, ["…", "1/3", "2/3", "3/3", "off"]);
  assert.deepEqual(s.log, ["/api/trip-invites", "refresh"]);
  assert.equal(s.said[0][0], true);
  assert.equal(s.ctx.PEOPLE.sending, false);
});

test("a person with an account goes through the same three steps", async () => {
  const s = setup({ registered: true, post: { ok: true, body: { member: { id: "o", name: "Ola", status: "pending" } } } });
  await s.submit("ola@example.com");
  assert.deepEqual(s.shown, ["…", "1/3", "2/3", "3/3", "off"]);
  assert.match(s.said[0][1], /Wysłano zaproszenie do: Ola/);
});

test("a refusal and a lost connection end the progress and say why", async () => {
  for (const [post, text] of [[{ ok: false, body: { error: "Za dużo osób." } }, "Za dużo osób."], [new TypeError("offline"), "Brak połączenia."]]) {
    const s = setup({ registered: true, post });
    await s.submit("ola@example.com");
    assert.equal(s.shown.at(-1), "off");
    assert.deepEqual(s.said, [[false, text]]);
    assert.equal(s.ctx.PEOPLE.sending, false);
  }
});

test("the bar has its place in the people window and in the invitation card", () => {
  assert.match(html, /id="peopleBusy" hidden/);
  assert.match(app, /data-invite-busy hidden/);
});
