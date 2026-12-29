"use strict";

/**
 * Admin → Wydajność: a performance test an admin starts from the browser (no k6, no test accounts). The same tool as
 * in Podavo Clean (react/server/perfTest.ts), with podavo.voyage's own endpoints.
 *
 * Virtual users ("VU", ≈ one open tab each) call read-only endpoints in a loop for a set time; the run measures
 * response times (p50/p95/p99), throughput, errors, the server's CPU and event-loop lag. Nothing is written: safe on
 * production, but the load is real, so it is capped (MAX_USERS, MAX_SECONDS), one run at a time, and it stops by
 * itself when most requests fail.
 *
 * Targets:
 * - "local": this server over loopback (app + database; the load generator shares this machine's CPU),
 * - "public": this app's public address (APP_BASE_URL, also Azure's front end and TLS).
 * Requests carry a per-run secret header, so the per-IP limits do not cut the test short and it is not counted as visits.
 */
const http = require("node:http");
const https = require("node:https");
const { monitorEventLoopDelay, performance } = require("node:perf_hooks");
const { randomBytes } = require("node:crypto");

const MAX_USERS = 100;
const MAX_SECONDS = 180;
const BUCKET_MS = 5000;
const HISTORY_KEY = "perf.history";
const HISTORY_MAX = 15;
const PERF_HEADER = "x-podavo-perf";

/** Ready-made load shapes; "custom" takes the numbers from the form. */
const PROFILES = {
  smoke: { users: 5, seconds: 30, rampSeconds: 5, thinkMs: 1000 },
  standard: { users: 25, seconds: 60, rampSeconds: 15, thinkMs: 500 },
  stress: { users: 60, seconds: 90, rampSeconds: 30, thinkMs: 250 },
};

/** What an open podavo.voyage tab asks for, weighted by how often it does. */
const ENDPOINTS = [
  // Komunikacja refreshes the vehicles every few seconds: the most frequent call.
  { name: "live", label: "Pojazdy na żywo (/api/live/ztm)", path: "/api/live/ztm", weight: 5 },
  { name: "page", label: "Strona (/)", path: "/", weight: 2 },
  { name: "me", label: "Sesja (/api/auth/me)", path: "/api/auth/me", weight: 2, auth: true },
  { name: "settings", label: "Ustawienia (/api/settings)", path: "/api/settings", weight: 2 },
  { name: "favorites", label: "Ulubione (/api/favorites)", path: "/api/favorites", weight: 1, auth: true },
  { name: "flights", label: "Loty (/api/flights/status)", path: "/api/flights/status", weight: 1 },
  { name: "schedule", label: "Rozkład (/api/schedule/ztm)", path: "/api/schedule/ztm?format=2", weight: 1 },
  { name: "health", label: "Baza danych (/api/health)", path: "/api/health", weight: 1 },
];

/** Validates the form (numbers are clamped, never trusted). */
function readPerfOptions(body) {
  const target = body?.target === "public" ? "public" : "local";
  const profile = typeof body?.profile === "string" && (Object.hasOwn(PROFILES, body.profile) || body.profile === "custom") ? body.profile : "smoke";
  const base = PROFILES[profile] || PROFILES.smoke;
  const num = (v, d, lo, hi) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const custom = profile === "custom";
  const users = custom ? num(body?.users, base.users, 1, MAX_USERS) : base.users;
  const seconds = custom ? num(body?.seconds, base.seconds, 10, MAX_SECONDS) : base.seconds;
  return {
    target,
    profile,
    users,
    seconds,
    rampSeconds: custom ? num(body?.rampSeconds, Math.round(seconds / 4), 0, Math.floor(seconds / 2)) : base.rampSeconds,
    thinkMs: custom ? num(body?.thinkMs, base.thinkMs, 0, 10000) : base.thinkMs,
  };
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : 0);
const r1 = (n) => Math.round(n * 10) / 10;

/** Thresholds of the verdict: p95 and error share (the same as in Podavo Clean). */
function verdictOf(p95, errorShare, requests) {
  if (!requests) return "bad";
  if (p95 <= 1000 && errorShare <= 0.01) return "ok";
  if (p95 <= 2500 && errorShare <= 0.05) return "warn";
  return "bad";
}

const summaryOf = (r) => ({
  id: r.id, status: r.status, target: r.options.target, profile: r.options.profile, users: r.options.users, seconds: r.options.seconds,
  startedAt: r.startedAt, by: r.by, requests: r.requests, errors: r.errors, rps: r.rps, p95: r.p95, p99: r.p99,
  verdict: r.verdict, ...(r.server && { cpu: r.server.cpuPercent }),
});
/** Newest first, as many as fit in one setting. */
function fitHistory(list, limit = 3900) {
  const out = list.slice(0, HISTORY_MAX);
  while (out.length > 1 && JSON.stringify(out).length > limit) out.pop();
  return out;
}

class PerfInputError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

/**
 * One GET that reads the whole answer but leaves it compressed. fetch() would unpack it, and the timetable is over 80 MB
 * unpacked: work a visitor's phone does, not the server, yet here it would take the tested server's own CPU and memory.
 */
function getCompressed(url, { headers, signal, agents }) {
  const secure = url.protocol === "https:";
  return new Promise((resolve, reject) => {
    const fail = (error) => reject(signal.aborted ? signal.reason : error);
    const req = (secure ? https : http).get(url, { headers: { "accept-encoding": "gzip", ...headers }, signal, agent: secure ? agents.https : agents.http }, (res) => {
      res.on("error", fail);
      res.on("end", () => resolve(res.statusCode));
      res.resume();
    });
    req.on("error", fail);
  });
}

/**
 * One performance tester per server. `readSetting` / `saveSetting` keep the short history (dbo.AppSetting).
 */
function createPerfTest({ readSetting = null, saveSetting = null } = {}) {
  let current = null;

  const isPerfRequest = (header) => !!current && current.result.status === "running" && header === current.secret;
  const status = () => current?.result || null;
  const stop = () => {
    if (current?.result.status !== "running") return false;
    current.stop();
    return true;
  };
  async function history() {
    if (!readSetting) return [];
    try {
      const list = await readSetting(HISTORY_KEY);
      return (Array.isArray(list) ? list : []).slice(0, HISTORY_MAX);
    } catch {
      return [];
    }
  }

  /** Starts a run in the background and returns at once; the admin page polls status(). */
  function start(opts, ctx) {
    if (current?.result.status === "running") throw new PerfInputError("Test już trwa. Poczekaj na wynik albo go zatrzymaj.");
    let base;
    try {
      base = new URL(ctx.base);
    } catch {
      throw new PerfInputError("Brak adresu do testu (ustaw APP_BASE_URL w konfiguracji serwera).");
    }
    const endpoints = ENDPOINTS;
    const secret = randomBytes(18).toString("base64url");
    const result = {
      id: `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`,
      status: "running",
      options: opts,
      base: base.origin,
      startedAt: new Date().toISOString(),
      by: ctx.by,
      elapsedMs: 0, requests: 0, errors: 0, rps: 0, p50: 0, p95: 0, p99: 0, max: 0,
      endpoints: endpoints.map((e) => ({ name: e.name, label: e.label, count: 0, errors: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0, codes: {} })),
      timeline: [],
      verdict: "pending",
    };
    const times = new Map(endpoints.map((e) => [e.name, []]));
    const all = [];
    let bucket = { requests: 0, errors: 0, times: [] };
    let active = 0;
    let stopped = false;
    const controller = new AbortController();
    const agents = { http: new http.Agent({ keepAlive: true }), https: new https.Agent({ keepAlive: true }) };
    const t0 = performance.now();
    const end = t0 + opts.seconds * 1000;
    const loop = monitorEventLoopDelay({ resolution: 20 });
    loop.enable();
    const cpu0 = process.cpuUsage();
    let rssMax = process.memoryUsage().rss;
    const totalWeight = endpoints.reduce((s, e) => s + e.weight, 0);
    const pick = () => {
      let x = Math.random() * totalWeight;
      for (const e of endpoints) if ((x -= e.weight) < 0) return e;
      return endpoints[0];
    };
    const headers = (e) => ({
      "user-agent": "podavo-perf-test",
      [PERF_HEADER]: secret,
      ...(e.auth && ctx.cookie ? { cookie: ctx.cookie } : {}),
    });

    const refresh = () => {
      const sorted = [...all].sort((a, b) => a - b);
      const elapsed = performance.now() - t0;
      result.elapsedMs = Math.round(Math.min(elapsed, opts.seconds * 1000));
      result.rps = r1(result.requests / Math.max(1, elapsed / 1000));
      result.p50 = Math.round(pct(sorted, 50));
      result.p95 = Math.round(pct(sorted, 95));
      result.p99 = Math.round(pct(sorted, 99));
      result.max = Math.round(sorted.at(-1) ?? 0);
      for (const s of result.endpoints) {
        const t = [...(times.get(s.name) || [])].sort((a, b) => a - b);
        s.count = t.length;
        s.avg = Math.round(t.reduce((a, b) => a + b, 0) / Math.max(1, t.length));
        s.p50 = Math.round(pct(t, 50));
        s.p95 = Math.round(pct(t, 95));
        s.p99 = Math.round(pct(t, 99));
        s.max = Math.round(t.at(-1) ?? 0);
      }
      const c = process.cpuUsage(cpu0);
      result.server = {
        cpuPercent: Math.round(((c.user + c.system) / 1000 / Math.max(1, elapsed)) * 100),
        loopP99Ms: r1(loop.percentile(99) / 1e6),
        loopMaxMs: r1(loop.max / 1e6),
        rssMb: Math.round(rssMax / 1048576),
      };
    };
    const tick = setInterval(() => {
      const sorted = [...bucket.times].sort((a, b) => a - b);
      result.timeline.push({ t: Math.round((performance.now() - t0) / 1000), requests: bucket.requests, errors: bucket.errors, p95: Math.round(pct(sorted, 95)), users: active });
      bucket = { requests: 0, errors: 0, times: [] };
      rssMax = Math.max(rssMax, process.memoryUsage().rss);
      refresh();
      // Most requests fail: stop instead of hammering a broken service.
      if (result.requests >= 50 && result.errors / result.requests > 0.5 && performance.now() - t0 > 10000) {
        result.note = "Zatrzymano automatycznie: ponad połowa żądań kończyła się błędem.";
        halt();
      }
    }, BUCKET_MS);
    tick.unref?.();

    const record = (e, ms, code, ok) => {
      const s = result.endpoints.find((x) => x.name === e.name);
      s.codes[code] = (s.codes[code] || 0) + 1;
      times.get(e.name).push(ms);
      all.push(ms);
      bucket.times.push(ms);
      bucket.requests++;
      result.requests++;
      if (!ok) {
        s.errors++;
        result.errors++;
        bucket.errors++;
      }
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const vu = async (i) => {
      // Users join one after another during the ramp-up.
      const delay = opts.users > 1 ? (opts.rampSeconds * 1000 * i) / opts.users : 0;
      if (delay) await sleep(delay);
      if (stopped || performance.now() >= end) return;
      active++;
      try {
        while (!stopped && performance.now() < end) {
          const e = pick();
          const begin = performance.now();
          try {
            const code = await getCompressed(new URL(e.path, base), { headers: headers(e), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), agents });
            record(e, performance.now() - begin, String(code), code < 400);
          } catch (err) {
            if (stopped) break;
            record(e, performance.now() - begin, err?.name === "TimeoutError" ? "timeout" : "error", false);
          }
          // Think time ±50 %, so the users do not move in lockstep.
          if (opts.thinkMs) await sleep(opts.thinkMs * (0.5 + Math.random()));
        }
      } finally {
        active--;
      }
    };
    function halt() {
      if (stopped) return;
      stopped = true;
      controller.abort();
      if (result.status === "running") result.status = "stopped";
    }
    current = { result, secret, stop: halt };

    const done = Promise.all(Array.from({ length: opts.users }, (_, i) => vu(i)))
      .then(() => {
        if (result.status === "running") result.status = "done";
      })
      .catch((e) => {
        result.status = "failed";
        result.note = String(e?.message ?? e).slice(0, 300);
      })
      .finally(async () => {
        clearInterval(tick);
        agents.http.destroy();
        agents.https.destroy();
        if (bucket.requests) {
          const sorted = [...bucket.times].sort((a, b) => a - b);
          result.timeline.push({ t: Math.round((performance.now() - t0) / 1000), requests: bucket.requests, errors: bucket.errors, p95: Math.round(pct(sorted, 95)), users: 0 });
        }
        refresh();
        loop.disable();
        result.endedAt = new Date().toISOString();
        result.verdict = verdictOf(result.p95, result.errors / Math.max(1, result.requests), result.requests);
        if (saveSetting) {
          try {
            await saveSetting(HISTORY_KEY, fitHistory([summaryOf(result), ...(await history())]));
          } catch (e) {
            console.error("perf history", e.message);
          }
        }
      });
    current.done = done;
    return result;
  }

  return { start, stop, status, history, isPerfRequest, finished: () => current?.done };
}

module.exports = { createPerfTest, readPerfOptions, verdictOf, fitHistory, summaryOf, PROFILES, ENDPOINTS, MAX_USERS, MAX_SECONDS, PERF_HEADER, PerfInputError };
