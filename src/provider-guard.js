"use strict";

// Calls to outside data providers (Wikipedia, OpenStreetMap…) through one guard each (stage 7): at most N calls a
// minute, the same request in flight is shared, a failed call is retried with growing pauses, and after several
// failures in a row the provider is left alone for a while (circuit breaker) so a broken service does not slow every
// page down. Callers then answer from what the database already has.

function createProviderGuard(name, { perMinute = 30, retries = 2, backoffMs = 400, failures = 4, openMs = 60000, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const calls = [], inFlight = new Map();
  let failed = 0, openUntil = 0;
  const unavailable = (why) => Object.assign(new Error(`${name}: ${why}`), { status: 503, provider: name, unavailable: true });
  async function attempt(fn) {
    let lastError;
    for (let i = 0; i <= retries; i += 1) {
      try { const value = await fn(); failed = 0; return value; } catch (error) {
        lastError = error;
        if (error?.status && error.status < 500 && error.status !== 429) break; // our request is wrong: no retry
        if (i < retries) await sleep(backoffMs * 2 ** i);
      }
    }
    failed += 1;
    if (failed >= failures) openUntil = now() + openMs;
    throw lastError;
  }
  async function run(key, fn) {
    if (now() < openUntil) throw unavailable("temporarily switched off after repeated failures");
    if (inFlight.has(key)) return inFlight.get(key);
    const t = now();
    while (calls.length && t - calls[0] > 60000) calls.shift();
    if (calls.length >= perMinute) throw unavailable("too many requests this minute");
    calls.push(t);
    const p = attempt(fn).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  }
  return { run, state: () => ({ name, open: now() < openUntil, failed, recent: calls.length }) };
}

module.exports = { createProviderGuard };
