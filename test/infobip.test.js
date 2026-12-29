"use strict";

// E-mail through Infobip (src/infobip.js), who is e-mailed when a trip is shared, and the admin's e-mail check.
const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { emailStatus, isEmailConfigured, createAuthService } = require("../src/auth");
const { codeEmail } = require("../src/accounts");
const { namedSender, sendInfobipEmail } = require("../src/infobip");
const { brandedEmail } = require("../src/email-template");
const { createServer } = require("../src/server");
const { createTripInvites } = require("../src/trip-invites");

const ENV = { INFOBIP_BASE_URL: "https://x.api.infobip.com/", INFOBIP_API_KEY: "test-key", INFOBIP_EMAIL_SENDER: "noreply@podavo.pl", AUTH_CODE_PEPPER: "p".repeat(32) };
const MESSAGE = { to: "ola@example.com", subject: "Temat", text: "Tekst", html: "<p>Tekst</p>" };
const REF = "@Microsoft.KeyVault(VaultName=v;SecretName=s)";
const answer = (status, body) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const accepted = { messages: [{ messageId: "m1", status: { groupName: "PENDING", name: "PENDING_ACCEPTED" } }] };

test("Infobip gets the message in its v4 format; the log hides the address", async () => {
  const calls = [];
  const lines = [];
  const fetchSource = async (url, options) => { calls.push({ url, options }); return answer(200, accepted)(); };
  await sendInfobipEmail(ENV, MESSAGE, { fetchSource, log: { log: (line) => lines.push(line) } });
  assert.equal(calls[0].url, "https://x.api.infobip.com/email/4/messages");
  assert.equal(calls[0].options.headers.Authorization, "App test-key");
  assert.deepEqual(JSON.parse(calls[0].options.body), { messages: [{ destinations: [{ to: [{ destination: "ola@example.com" }] }], sender: "Podavo <noreply@podavo.pl>", content: { subject: "Temat", text: "Tekst", html: "<p>Tekst</p>" } }] });
  assert.match(lines[0], /o\*\*\*@example\.com/);
  assert.doesNotMatch(lines[0], /ola@/);
  await sendInfobipEmail({ ...ENV, INFOBIP_EMAIL_API_KEY: "mail-key" }, MESSAGE, { fetchSource, log: { log() {} } });
  assert.equal(calls[1].options.headers.Authorization, "App mail-key");
});

test("the sender is shown as Podavo, unless the setting has its own name", () => {
  assert.equal(namedSender("noreply@podavo.pl"), "Podavo <noreply@podavo.pl>");
  assert.equal(namedSender("Biuro <biuro@podavo.pl>"), "Biuro <biuro@podavo.pl>");
  assert.equal(namedSender(""), "");
});

test("a refusal is an error, also when Infobip answers 200", async () => {
  const send = (fetchSource) => sendInfobipEmail(ENV, MESSAGE, { fetchSource, log: { log() {} } });
  await assert.rejects(send(answer(200, { messages: [{ status: { groupName: "REJECTED", name: "REJECTED_SENDER", description: "Bad sender" } }] })), /REJECTED_SENDER - Bad sender/);
  await assert.rejects(send(answer(401, { requestError: { serviceException: { text: "Invalid login details" } } })), /Infobip 401: Invalid login details/);
  await assert.rejects(send(answer(502, "Bad gateway")), /Infobip 502: Bad gateway/);
  await assert.rejects(send(async () => { throw new Error("offline"); }), /no connection \(offline\)/);
});

test("Infobip comes before SMTP; missing settings and an unread Key Vault secret keep it off", () => {
  const smtp = { SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p", SMTP_FROM: "f" };
  assert.equal(emailStatus({ ...ENV, ...smtp }).provider, "infobip");
  assert.equal(emailStatus({ ...ENV, INFOBIP_API_KEY: "", ...smtp }).provider, "smtp");
  assert.equal(isEmailConfigured(ENV), true);
  assert.equal(isEmailConfigured({ ...ENV, AUTH_CODE_PEPPER: "" }), false);
  const unread = emailStatus({ ...ENV, INFOBIP_API_KEY: REF });
  assert.equal(unread.enabled, false);
  assert.equal(unread.settings.find((s) => s.name === "INFOBIP_API_KEY").state, "unresolved");
  assert.doesNotMatch(JSON.stringify(emailStatus(ENV)), /test-key|x\.api|noreply/); // names and states only
});

test("the sign-in service delivers through Infobip when it is configured", async (t) => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, options) => { bodies.push(JSON.parse(options.body)); return answer(200, accepted)(); });
  t.mock.method(console, "log", () => {});
  await createAuthService({}, { emailConfig: ENV, accounts: {} }).sendNotice(MESSAGE);
  assert.equal(bodies[0].messages[0].content.html, MESSAGE.html);
  await assert.rejects(createAuthService({}, { emailConfig: {}, accounts: {} }).sendNotice(MESSAGE), (e) => e.statusCode === 503);
});

test("the e-mail escapes every value and has the same content as text", () => {
  const { html, text } = brandedEmail({ baseUrl: "https://v.example", title: "<script>x</script>", card: { title: "A & B", lines: [false, "\"dates\""] }, button: { label: "Go", url: "https://v.example/invites" } });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /A &#38; B/);
  assert.match(text, /A & B\n"dates"/);
  assert.match(text, /https:\/\/v\.example\/invites/);
});

test("a code e-mail shows the code on its own line, in colour, and copies as one number", () => {
  for (const purpose of ["login", "delete"]) {
    const { subject, html, text } = codeEmail("012345", purpose, "https://v.example");
    assert.match(html.replace(/<[^>]+>/g, ""), /\n012345\n/); // no space or cell between the two coloured halves
    assert.match(html, /<span style="color:#1F63B3">012<\/span><span style="color:#C8492B[^"]*">345<\/span>/);
    assert.match(html, /src="https:\/\/v\.example\/assets\/email\/header\.jpg"/);
    assert.match(text, /^Twój kod .*: 012345$/m);
    assert.match(subject, purpose === "delete" ? /usunięcia konta/ : /logowania/);
  }
});

test("the picture in the e-mails is served without signing in", async () => {
  await withServer({}, async (base) => {
    const picture = await request(`${base}/assets/email/header.jpg`, { guest: true });
    assert.equal(picture.status, 200);
    assert.equal(picture.headers["content-type"], "image/jpeg");
  });
});

/* ---------- sharing with a registered person ---------- */
const ANIA = { id: "11111111-1111-4111-8111-111111111111", email: "ania@example.com", displayName: "Ania Nowak" };
const TRIP = { type: "trip", tid: "trip0001", from: "Rzeszów", to: "Sztokholm", title: "Weekend", flight: { day: "2027-03-05", back: "2027-03-08" } };
const OLA = { id: "2", name: "Ola", email: "ola@example.com", status: "pending" };
function invites(options = {}) {
  const sent = [];
  const clock = { t: 1e12 };
  const service = createTripInvites({ repo: {}, getFavorites: async () => [TRIP], emailEnabled: () => true, sendEmail: async (m) => { sent.push(m); }, now: () => clock.t, log: { error() {} }, ...options });
  return { service, sent, clock };
}
const BASE = "https://voyage.example";

test("a registered person gets one e-mail while the invitation waits, at most once an hour", async () => {
  const { service, sent, clock } = invites();
  assert.equal(await service.notifyShared(ANIA, "trip0001", OLA, "pl", BASE), true);
  assert.equal(sent[0].to, "ola@example.com");
  assert.match(sent[0].subject, /^Ania Nowak udostępnia Ci podróż: Weekend/);
  assert.match(sent[0].text, /Rzeszów → Sztokholm\n05\.03\.2027 – 08\.03\.2027/);
  assert.match(sent[0].html, /href="https:\/\/voyage\.example\/invites"/);
  assert.equal(await service.notifyShared(ANIA, "trip0001", OLA, "pl", BASE), false);
  clock.t += 3600001;
  assert.equal(await service.notifyShared(ANIA, "trip0001", OLA, "en", BASE), true);
  assert.match(sent[1].subject, /has shared a trip with you/);
});

test("no e-mail to someone already on the trip, without an address, for another trip or without e-mail; a failure is quiet", async () => {
  const { service, sent } = invites();
  assert.equal(await service.notifyShared(ANIA, "trip0001", { ...OLA, status: "accepted" }, "pl", BASE), false);
  assert.equal(await service.notifyShared(ANIA, "trip0001", { ...OLA, email: "x@konto.podavo" }, "pl", BASE), false);
  assert.equal(await service.notifyShared(ANIA, "other", OLA, "pl", BASE), false);
  assert.equal(sent.length, 0);
  assert.equal(await invites({ emailEnabled: () => false }).service.notifyShared(ANIA, "trip0001", OLA, "pl", BASE), false);
  assert.equal(await invites({ sendEmail: async () => { throw new Error("down"); } }).service.notifyShared(ANIA, "trip0001", OLA, "pl", BASE), false);
});

async function withServer(options, run) {
  const server = createServer({ database: {}, ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); }
}
const authFor = (user, sendNotice = async () => {}) => ({ resolveSession: async (token) => (token ? user : null), sendNotice });
const request = (url, options = {}) => new Promise((resolve, reject) => {
  const req = http.request(url, { method: options.method || "GET", headers: { Cookie: options.guest ? "" : "rzbus_session=x", ...options.headers } }, (res) => {
    let body = ""; res.on("data", (c) => { body += c; }); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on("error", reject); req.end(options.body);
});

test("the server e-mails after FastAPI added the person, and only then", async () => {
  const { service, sent } = invites();
  let status = 201;
  const fetchSource = async () => new Response(JSON.stringify(status === 201 ? { member: OLA } : { detail: "no" }), { status });
  await withServer({ auth: authFor(ANIA), tripInvites: service, fetchSource }, async (base) => {
    const share = () => request(`${base}/api/trips/trip0001/members`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: OLA.email, lang: "en" }) });
    status = 404;
    assert.equal((await share()).status, 404);
    status = 201;
    assert.deepEqual(JSON.parse((await share()).body), { member: OLA });
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /has shared a trip/);
    // the link in it
    assert.equal((await request(`${base}/invites`, { guest: true })).headers.location, "/login?returnTo=%2Finvites");
    assert.equal((await request(`${base}/invites`)).headers.location, "/my-trips?invites=1");
  });
});

test("only an administrator sees the e-mail settings and sends a test", async () => {
  const sent = [];
  const admin = { ...ANIA, id: "a1", isAdmin: true };
  await withServer({ auth: authFor(ANIA) }, async (base) => { assert.equal((await request(`${base}/api/admin/email`)).status, 403); });
  await withServer({ auth: authFor(admin, async (m) => { sent.push(m); }) }, async (base) => {
    assert.equal(JSON.parse((await request(`${base}/api/admin/email`)).body).settings.length, 4);
    const post = (origin) => request(`${base}/api/admin/email/test`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" });
    assert.equal((await post("https://evil.example")).status, 403);
    assert.equal((await post(base)).status, 200);
    assert.equal(sent[0].to, admin.email);
    assert.equal((await post(base)).status, 429);
  });
  await withServer({ auth: authFor({ ...admin, id: "a2" }, async () => { throw new Error("Infobip 401: Invalid login details"); }) }, async (base) => {
    const failed = await request(`${base}/api/admin/email/test`, { method: "POST", headers: { Origin: base }, body: "{}" });
    assert.equal(failed.status, 502);
    assert.match(failed.body, /Invalid login details/);
  });
});
