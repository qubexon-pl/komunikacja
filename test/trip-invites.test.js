"use strict";

// Sharing a trip: live search for people and invitations for people without an account (src/trip-invites.js).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createServer } = require("../src/server");
const { createTripInvites, inviteEmail, invitePage } = require("../src/trip-invites");

const ANIA = { id: "11111111-1111-4111-8111-111111111111", email: "ania@example.com", displayName: "Ania Nowak" };
const OLA = { id: "22222222-2222-4222-8222-222222222222", email: "ola@example.com", displayName: "Ola Zielińska" };
const NEW = { id: "33333333-3333-4333-8333-333333333333", email: "nowy@example.com", displayName: "Nowy" };
const TRIP = { type: "trip", tid: "trip0001", from: "Rzeszów", to: "Sztokholm", title: "Weekend <b>", flight: { day: "2027-03-05", back: "2027-03-08" } };

function memoryRepo(users = [ANIA, OLA]) {
  const invites = new Map();
  const members = new Set();
  const live = (i) => i && { ...i, live: i.expiresAt > new Date() };
  return {
    invites, members, users,
    async search(me, q, n) {
      return users.filter((u) => u.id !== me && (u.email.startsWith(q) || u.displayName.toLowerCase().split(" ").some((w) => w.startsWith(q))) && q.length >= 3)
        .slice(0, n).map((u) => ({ id: u.id, email: u.email, name: u.displayName, contact: false }));
    },
    async isRegistered(email) { return users.some((u) => u.email === email); },
    async countPeople(o, t, except) { return [...invites.values()].filter((i) => i.ownerId === o && i.tid === t && !i.claimedBy && i.email !== except).length; },
    async save({ token, ownerId, tid, email, offersLocation }) {
      const old = [...invites.values()].find((i) => i.ownerId === ownerId && i.tid === tid && i.email === email && !i.claimedBy);
      const next = { token, emailedAt: null, claimedBy: null, ownerId, tid, email, ownerName: users.find((u) => u.id === ownerId).displayName, ...old, offersLocation, expiresAt: new Date(Date.now() + 86400000) };
      invites.set(next.token, next);
      return live(next);
    },
    async emailed(token) { invites.get(token).emailedAt = new Date(); },
    async open(o, t) { return [...invites.values()].filter((i) => i.ownerId === o && i.tid === t && !i.claimedBy).map(live); },
    async remove(o, token) { if (invites.get(token)?.ownerId === o) invites.delete(token); },
    async byToken(token) { return live(invites.get(token)) || null; },
    async tokensFor(email) { return [...invites.values()].filter((i) => i.email === email && !i.claimedBy && live(i).live).map((i) => i.token); },
    async isMember(o, t, u) { return members.has(`${o}|${t}|${u}`); },
    async claim(token, u) {
      const i = live(invites.get(token));
      if (!i || i.claimedBy || !i.live || i.ownerId === u) return false;
      invites.get(token).claimedBy = u;
      members.add(`${i.ownerId}|${i.tid}|${u}`);
      return true;
    },
  };
}
function setup({ emailEnabled = true, sendEmail, sendPush, repo = memoryRepo(), trips = [TRIP] } = {}) {
  const sent = [];
  const service = createTripInvites({ repo, getFavorites: async (id) => (id === ANIA.id ? trips : []), emailEnabled: () => emailEnabled,
    sendEmail: sendEmail || (async (m) => { sent.push(m); }), sendPush, log: { error() {} } });
  return { service, repo, sent, trips };
}
const BASE = "https://voyage.example";

test("search finds registered people by name or e-mail, with a stranger's address masked", async () => {
  const { service } = setup();
  assert.deepEqual((await service.people(ANIA, "ziel")).people, [{ id: OLA.id, name: "Ola Zielińska", contact: false, email: "o***@example.com" }]);
  assert.deepEqual((await service.people(ANIA, "Ola")).people.map((p) => p.name), ["Ola Zielińska"]);
  assert.deepEqual(await service.people(ANIA, "  "), { people: [], email: "", registered: false });
  // a whole address says whether it has an account; that decides between sharing and inviting
  const exact = await service.people(ANIA, "OLA@example.com");
  assert.equal(exact.registered, true);
  assert.equal(exact.people[0].email, "ola@example.com");
  const unknown = await service.people(ANIA, "nowy@example.com");
  assert.deepEqual(unknown, { people: [], email: "nowy@example.com", registered: false });
});

test("search is limited per person", async () => {
  const { service } = setup();
  for (let i = 0; i < 120; i += 1) await service.people(ANIA, "ola");
  await assert.rejects(service.people(ANIA, "ola"), (e) => e.statusCode === 429);
  assert.equal((await service.people(OLA, "ania")).people.length, 1);
});

test("an invitation is e-mailed with its link, once an hour, and signing in with that address opens the trip", async () => {
  const { service, repo, sent } = setup();
  const { invite } = await service.create(ANIA, { tid: "trip0001", email: " Nowy@Example.com ", withLocation: true }, BASE);
  assert.equal(invite.emailed, true);
  assert.match(invite.link, /^https:\/\/voyage\.example\/invite\/[A-Za-z0-9_-]{43}$/);
  assert.equal(sent[0].to, "nowy@example.com");
  assert.ok(sent[0].text.includes(invite.link) && sent[0].subject.includes("Ania Nowak"));
  const again = await service.create(ANIA, { tid: "trip0001", email: "nowy@example.com" }, BASE);
  assert.equal(again.invite.link, invite.link); // the link already sent keeps working
  assert.equal(sent.length, 1);
  assert.deepEqual((await service.list(ANIA, "trip0001", BASE)).invites.map((i) => i.email), ["nowy@example.com"]);
  assert.equal(await service.claimForUser(OLA), 0);
  assert.equal(await service.claimForUser(NEW), 1);
  assert.ok(await repo.isMember(ANIA.id, "trip0001", NEW.id));
  assert.equal(await service.claimForUser(NEW), 0);
  assert.deepEqual((await service.list(ANIA, "trip0001", BASE)).invites, []);
});

test("without e-mail on the server, or when sending fails, the organiser still gets the link", async () => {
  const off = await setup({ emailEnabled: false }).service.create(ANIA, { tid: "trip0001", email: "nowy@example.com" }, BASE);
  assert.equal(off.invite.emailed, false);
  assert.ok(off.invite.link);
  const failing = await setup({ sendEmail: async () => { throw new Error("SMTP down"); } }).service.create(ANIA, { tid: "trip0001", email: "nowy@example.com" }, BASE);
  assert.equal(failing.invite.emailed, false);
});

test("invitations are refused for a registered address, a bad address and somebody else's trip", async () => {
  const { service } = setup();
  await assert.rejects(service.create(ANIA, { tid: "trip0001", email: "ola@example.com" }, BASE), (e) => e.statusCode === 409 && e.code === "registered");
  await assert.rejects(service.create(ANIA, { tid: "trip0001", email: "nope" }, BASE), (e) => e.statusCode === 400);
  await assert.rejects(service.create(OLA, { tid: "trip0001", email: "nowy@example.com" }, BASE), (e) => e.statusCode === 404);
});

test("a link works once, for whoever opens it first, and not after it was withdrawn or the trip removed", async () => {
  const { service, trips } = setup();
  const make = async (email) => (await service.create(ANIA, { tid: "trip0001", email }, BASE)).invite.token;
  const first = await make("nowy@example.com");
  assert.equal((await service.view(first, null)).state, "open");
  assert.equal((await service.view(first, ANIA)).state, "member"); // the organiser's own link just opens the trip
  assert.deepEqual(await service.accept(first, OLA), { state: "member", tid: "trip0001" }); // another address than invited
  assert.equal((await service.accept(first, NEW)).state, "gone");
  assert.equal((await service.view(first, OLA)).state, "member");
  const second = await make("drugi@example.com");
  await service.cancel(OLA, second); // only the organiser can withdraw
  assert.equal((await service.view(second, null)).state, "open");
  await service.cancel(ANIA, second);
  assert.equal((await service.view(second, null)).state, "gone");
  const third = await make("trzeci@example.com");
  trips.length = 0;
  assert.equal((await service.view(third, NEW)).state, "gone");
  assert.equal((await service.view("../../etc", NEW)).state, "gone");
});

test("before the migration sign-in still works and the app is told plainly what is missing", async () => {
  const missing = async () => { throw Object.assign(new Error("Invalid object name 'dbo.TripInvite'."), { number: 208 }); };
  const { service } = setup({ repo: { ...memoryRepo(), tokensFor: missing, open: missing, countPeople: missing, byToken: missing } });
  assert.equal(await service.claimForUser(NEW), 0);
  assert.deepEqual(await service.list(ANIA, "trip0001", BASE), { invites: [] });
  await assert.rejects(service.create(ANIA, { tid: "trip0001", email: "nowy@example.com" }, BASE), (e) => e.statusCode === 503 && /migrac/.test(e.message));
  assert.equal((await service.view("a".repeat(43), null)).state, "gone");
});

test("names cannot break the e-mail subject or the invitation page", () => {
  const trip = { name: "<img src=x>", route: "A → B", dates: "" };
  const html = invitePage({ state: "open", inviter: '"><script>1</script>', trip, user: null, token: "t" });
  assert.doesNotMatch(html, /<script|<img src=x/);
  assert.match(inviteEmail({ inviter: "Ania", trip, link: "https://x", lang: "en" }).text, /sign in/);
});

test("over HTTP: the link asks for sign-in, the button adds the trip, and only from this site", async (t) => {
  const { service, repo } = setup();
  const byCookie = { ania: ANIA, nowy: NEW };
  const auth = { resolveSession: async (token) => byCookie[token] || null };
  const server = createServer({ database: {}, auth, tripInvites: service });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const as = (who, extra = {}) => ({ redirect: "manual", ...extra, headers: { Cookie: `rzbus_session=${who}`, Origin: base, "Content-Type": "application/json", ...extra.headers } });
  assert.equal((await fetch(`${base}/api/trip-invites/people?q=ola`)).status, 401);
  assert.equal((await (await fetch(`${base}/api/trip-invites/people?q=ola`, as("ania"))).json()).people.length, 1);
  const body = JSON.stringify({ tid: "trip0001", email: "nowy@example.com" });
  assert.equal((await fetch(`${base}/api/trip-invites`, as("ania", { method: "POST", body, headers: { Origin: "https://evil.example" } }))).status, 403);
  const made = await fetch(`${base}/api/trip-invites`, as("ania", { method: "POST", body }));
  assert.equal(made.status, 201);
  const { token } = (await made.json()).invite;
  const page = await fetch(`${base}/invite/${token}`);
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(`/login?returnTo=${encodeURIComponent(`/invite/${token}`)}`));
  assert.equal((await fetch(`${base}/invite/${token}`, as("nowy"))).status, 200);
  assert.equal(repo.members.size, 0); // looking changes nothing
  assert.equal((await fetch(`${base}/invite/${token}`, as("nowy", { method: "POST", headers: { Origin: "https://evil.example" } }))).status, 403);
  const added = await fetch(`${base}/invite/${token}`, as("nowy", { method: "POST" }));
  assert.equal(added.status, 302);
  assert.equal(added.headers.get("location"), "/trip?id=trip0001");
  assert.equal(repo.members.size, 1);
  assert.equal((await fetch(`${base}/invite/${token}`)).status, 404);
});

test("the app never keeps an invitation page offline, and sign-in opens the invited trips", () => {
  const read = (f) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");
  assert.match(read("assets/app.sw.js"), /startsWith\('\/invite\/'\)\)\) return;/);
  assert.match(read("src/accounts.js"), /if \(onSignIn\) await onSignIn\(user\);/);
});

test("pushes: a shared trip to the person, an answer to the organiser, also when the link or the sign-in answers", async () => {
  const pushes = [];
  const { service } = setup({ emailEnabled: false, sendPush: async (ids, m) => { pushes.push([ids[0], m.title, m.body, m.url]); } });
  const member = { id: OLA.id, email: OLA.email, status: "pending" };
  assert.equal(await service.notifyShared(ANIA, "trip0001", member, "pl", BASE), false); // no e-mail on this server
  await service.notifyShared(ANIA, "trip0001", member, "pl", BASE); // shared again within the hour
  await service.notifyShared(ANIA, "trip0001", { ...member, id: NEW.id, status: "accepted" }, "pl", BASE);
  await service.notifyAnswer(OLA, ANIA.id, "trip0001", false);
  await service.notifyAnswer(OLA, ANIA.id, "removed", true);
  const about = "Weekend <b>, 05.03.2027 – 08.03.2027";
  assert.deepEqual(pushes, [
    [OLA.id, "Ania Nowak udostępnia Ci podróż", `${about}. Zobacz zaproszenie.`, "/my-trips?invites=1"],
    [ANIA.id, "Ola Zielińska odrzuca zaproszenie", about, "/trip?id=trip0001"],
  ]);
  pushes.length = 0;
  await service.create(ANIA, { tid: "trip0001", email: NEW.email }, BASE);
  assert.equal(await service.claimForUser(NEW), 1);
  const link = (await service.create(ANIA, { tid: "trip0001", email: "inny@example.com" }, BASE)).invite.token;
  await service.accept(link, OLA);
  await service.accept(link, OLA);
  await new Promise(setImmediate);
  assert.deepEqual(pushes.map((p) => p.slice(0, 2)), [[ANIA.id, "Nowy przyjmuje zaproszenie"], [ANIA.id, "Ola Zielińska przyjmuje zaproszenie"]]);
  const down = setup({ sendPush: async () => { throw new Error("down"); } });
  assert.equal(await down.service.notifyShared(ANIA, "trip0001", member, "pl", BASE), true); // the e-mail still goes out
  await down.service.notifyAnswer(OLA, ANIA.id, "trip0001", true);
});

test("over HTTP: an accepted or declined invitation reaches the organiser, a refused request does not", async (t) => {
  const answers = [];
  const tripInvites = { notifyAnswer: async (...a) => { answers.push([a[0].id, ...a.slice(1)]); } };
  let status = 200;
  const server = createServer({ database: {}, auth: { resolveSession: async () => OLA }, tripInvites,
    fetchSource: async (url, init) => Response.json({ status: JSON.parse(init.body).accept ? "accepted" : "declined" }, { status }) });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const answer = (accept) => fetch(`http://127.0.0.1:${server.address().port}/api/trips/${ANIA.id}/trip0001/respond`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accept }) });
  await (await answer(true)).json();
  await (await answer(false)).json();
  status = 404;
  await (await answer(true)).json();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(answers, [[OLA.id, ANIA.id, "trip0001", true], [OLA.id, ANIA.id, "trip0001", false]]);
});
