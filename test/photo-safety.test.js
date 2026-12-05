"use strict";
// Every trip photo must have a durable copy (phone gallery/files or the cloud), never only the browser's storage.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const photos = fs.readFileSync(path.join(__dirname, "..", "assets", "app.photos.js"), "utf8");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("a browser camera shot is the only photo that counts as at risk until it is saved or in the cloud", () => {
  assert.match(photos, /const atRisk = \(p, saved\) => p\.source === 'camera-web' && p\.cloud !== 'done' && !saved\.has\(p\.id\);/);
  // The app's camera saves to the gallery, gallery picks are originals: both are stored as 'device'.
  assert.match(photos, /source: source === 'camera-web' \? 'camera-web' : source === 'camera-app' && !deviceSaveOn\(\) && !file\.galleryRef \? 'app-only' : 'device'/);
  assert.match(photos, /take\.dataset\.photoTake === 'camera' && !isNative\(\) \? 'camera-web' : take\.dataset\.photoTake === 'camera' \? 'camera-app' : 'device'/);
  assert.match(photos, /phone\(\) && !isNative\(\) \? 'camera-web' : phone\(\) \? 'camera-app' : 'device'/);
});

test("a browser camera shot is saved to the device gallery at once unless the traveller turned that off", () => {
  assert.match(photos, /p\.source === 'camera-web' && deviceSaveOn\(\) && !iOS\(\)\) await saveToPhone/);
  // A cloud copy that waits or fails falls back to the phone, if saving to the device is on.
  assert.match(photos, /if\(p && atRisk\(p, savedIds\(\)\) && deviceSaveOn\(\) && !iOS\(\)\) await saveToPhone/);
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
  // Konto has no photos section any more: the photos live in Moje podróże (gallery) only.
  const account = fs.readFileSync(path.join(__dirname, "..", "assets", "app.account.js"), "utf8");
  assert.doesNotMatch(account, /\/file/);
  assert.doesNotMatch(account, /\/api\/photos/);
});

test("the app keeps only a small preview once a photo has another home (gallery link, cloud, or the file it came from)", () => {
  assert.match(photos, /const needsBlob = \(p, saved\) => !p\.thumb \|\| \(p\.cloud !== 'done' && \(atRisk\(p, saved\) \|\| p\.source === 'app-only'/);
  assert.match(photos, /cur\.blob = null; await putLocal\(cur\)/, "the whole photo is dropped, the preview stays");
  assert.match(photos, /for\(const p of all\) if\(p\.blob && !needsBlob\(p, saved\)\) await slim\(p\.id\)/, "photos saved before this change are slimmed too");
  assert.match(photos, /window\.ONWARD\.galleryRead\(p\.ref\)/, "the viewer reads the whole photo from the gallery link");
  assert.match(photos, /Usunięte z galerii/, "a photo deleted from the gallery says so on its tile");
});

test("Android app: gallery photos and camera shots are links to the gallery, through GalleryRefPlugin", () => {
  const native = read("assets/app.native.js"), plugin = read("android/app/src/main/java/app/podavo/voyage/GalleryRefPlugin.java");
  assert.match(read("android/app/src/main/java/app/podavo/voyage/MainActivity.java"), /registerPlugin\(GalleryRefPlugin\.class\)/);
  assert.match(plugin, /takePersistableUriPermission/);
  assert.match(plugin, /MediaStore\.ACTION_IMAGE_CAPTURE/);
  assert.match(native, /file\.galleryRef = r\.persisted \? r\.uri : ''/);
  assert.match(native, /ON\.galleryCheck = /);
});
