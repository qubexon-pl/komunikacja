"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const zlib = require("node:zlib");

const gzip = promisify(zlib.gzip);
const JSON_TYPE = "application/json; charset=utf-8";

// A snapshot is one prepared dataset in the database. Background jobs write them, and visitors only ever read them.
async function packSnapshot(content, type = JSON_TYPE) {
  const body = await gzip(Buffer.isBuffer(content) ? content : JSON.stringify(content));
  return { body, type, etag: `"${crypto.createHash("sha256").update(body).digest("hex").slice(0, 32)}"` };
}

const ageOf = (info, now) => now - new Date(info.fetchedAt).getTime();

const CACHE_BYTES = 64 * 1024 * 1024;

// Bodies are kept in memory while their etag is still the one in the database, so a large dataset (the ZTM timetable is
// over 11 MB compressed) is read once per change instead of once per visitor. Visitors who ask while it is being read
// wait for that one read. `current` is what `info` says now; the answer carries the etag its body was stored with.
function createSnapshotCache(snapshots, { maxBytes = CACHE_BYTES } = {}) {
  const kept = new Map(); // key → snapshot, least recently used first
  const loading = new Map(); // key → promise of a snapshot
  let bytes = 0;

  function forget(key) {
    const old = kept.get(key);
    if (!old) return;
    kept.delete(key);
    bytes -= old.body.length;
  }

  function keep(key, snapshot) {
    forget(key);
    if (snapshot.body.length > maxBytes) return;
    kept.set(key, snapshot);
    bytes += snapshot.body.length;
    while (bytes > maxBytes) forget(kept.keys().next().value);
  }

  async function read(key, current) {
    const hit = kept.get(key);
    if (hit && hit.etag === current.etag) {
      kept.delete(key);
      kept.set(key, hit);
      return { ...current, body: hit.body };
    }
    let load = loading.get(key);
    if (!load) {
      load = snapshots.load(key)
        .then((snapshot) => { if (snapshot) keep(key, snapshot); return snapshot; })
        .finally(() => loading.delete(key));
      loading.set(key, load);
    }
    return load;
  }

  return { info: (key) => snapshots.info(key), read };
}

module.exports = { ageOf, createSnapshotCache, packSnapshot };
