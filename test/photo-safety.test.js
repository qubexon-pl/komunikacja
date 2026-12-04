"use strict";
// Every trip photo must have a durable copy (phone gallery/files or the cloud), never only the browser's storage.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const photos = fs.readFileSync(path.join(__dirname, "..", "assets", "app.photos.js"), "utf8");

test("a browser camera shot is the only photo that counts as at risk until it is saved or in the cloud", () => {
  assert.match(photos, /const atRisk = \(p, saved\) => p\.source === 'camera-web' && p\.cloud !== 'done' && !saved\.has\(p\.id\);/);
  // The app's camera saves to the gallery, gallery picks are originals: both are stored as 'device'.
  assert.match(photos, /source: source === 'camera-web' \? 'camera-web' : 'device'/);
  assert.match(photos, /take\.dataset\.photoTake === 'camera' && !isNative\(\) \? 'camera-web' : take\.dataset\.photoTake === 'camera' \? 'camera-app' : 'device'/);
  assert.match(photos, /phone\(\) && !isNative\(\) \? 'camera-web' : phone\(\) \? 'camera-app' : 'device'/);
});

test("a browser camera shot is never downloaded on its own (Chrome would show its download popup)", () => {
  // The only call that saves a photo without its own tap is the notice's "save all", which the traveller taps.
  assert.equal(photos.match(/await saveToPhone\(/g).length, 1);
  assert.match(photos, /for\(const p of list\) await saveToPhone\(p, \{ quiet: true \}\);/);
  assert.match(photos, /if\(source === 'camera-app' && deviceSaveOn\(\)\) note\(t\('Zapisano w galerii urządzenia\.'/);
  // The gallery switch is offered only in the app, where saving is quiet.
  assert.match(photos, /const deviceRow = isNative\(\)/);
});

test("photo tiles say a photo is saved in the gallery instead of offering a download button, and saving can be turned off", () => {
  assert.doesNotMatch(photos, /data-photo-save=/);
  assert.doesNotMatch(photos, /fa-download/);
  assert.match(photos, /Zapisano w galerii urządzenia/);
  assert.match(photos, /data-photo-device/);
  assert.match(photos, /const DEVICE_KEY = 'pv\.photos\.toDevice'/);
  const native = fs.readFileSync(path.join(__dirname, "..", "assets", "app.native.js"), "utf8");
  assert.match(native, /saveToGallery: source === 'camera' && .*'pv\.photos\.toDevice'\) !== '0'/);
});

test("photos at risk are announced, can be saved in one go, and leaving the page asks first", () => {
  assert.match(photos, /data-photo-secure/);
  assert.match(photos, /role="alert"/);
  assert.match(photos, /addEventListener\('beforeunload', \(e\) => \{ if\(riskIds\.size\)/);
});

test("a photo the browser refuses to store is kept in memory instead of disappearing", () => {
  assert.match(photos, /try\{ await putLocal\(p\); \}catch\(e\)\{ stored = false;/);
  assert.match(photos, /volatile\.set\(item\.id, item\)/);
});

test("photo grids show cloud photos from their small preview, never the full photo", () => {
  assert.match(photos, /window\.fetch\(`\/api\/photos\/\$\{id\}\/thumb`\)/);
  assert.doesNotMatch(photos, /\/api\/photos\/\$\{[a-zA-Z.]+\}\/file/);
  const account = fs.readFileSync(path.join(__dirname, "..", "assets", "app.account.js"), "utf8");
  assert.doesNotMatch(account, /\/file/);
  assert.match(account, /TripPhotos\.preview\(img\.dataset\.cloud\)/);
});
