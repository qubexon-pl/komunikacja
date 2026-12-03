"use strict";
// Podróże → Zdjęcia: every trip photo in one place, by month or by trip, with a viewer, saving and deleting.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const gallery = read("assets/app.gallery.js"), photos = read("assets/app.photos.js"), app = read("assets/app.js");

test("Zdjęcia is a view of Moje podróże with its own address", () => {
  assert.match(app, /btn\('photos','images','Zdjęcia','Photos'\)/);
  assert.match(app, /pageHash\(\)==='#photos'\?'photos'/);
  assert.match(app, /window\.PVGallery\?\.render\(/);
  assert.match(read("index.html"), /<script src="\/assets\/app\.gallery\.js"><\/script>/);
  assert.match(read("assets/app.sw.js"), /'\/assets\/app\.gallery\.js', '\/assets\/app\.gallery\.css'/);
});

test("two views: 01 all photos and 02 photos by trip", () => {
  assert.match(gallery, /tab\('all', '01', 'Wszystkie zdjęcia'/);
  assert.match(gallery, /tab\('trips', '02', 'Podróże'/);
});

test("the list joins this device's photos with the cloud photos it does not have", () => {
  assert.match(photos, /api\('\/api\/photos\/library'\)/);
  assert.match(photos, /if\(c\.status !== 'ready' \|\| here\.has\(c\.id\)\) continue;/);
});

test("grids show small previews; only the viewer and saving fetch the whole photo", () => {
  assert.match(gallery, /TP\(\)\.tileUrl\(p\)/);
  assert.match(gallery, /window\.fetch\(`\/api\/photos\/\$\{id\}\/file`/);
  assert.doesNotMatch(photos, /\/api\/photos\/\$\{[a-zA-Z.]+\}\/file/);
});

test("deleting asks first, removes the photo everywhere and shows the progress bar on each tile", () => {
  assert.match(gallery, /await ask\(/);
  assert.match(gallery, /TP\(\)\.removeItem\(p, pct => setRemoving\(p\.key, pct\)\)/);
  assert.match(photos, /await removeLocal\(item\.id\)/);
  assert.match(photos, /api\(`\/api\/photos\/\$\{item\.serverId\}`, \{ method: 'DELETE' \}\)/);
});

test("several photos can be selected and saved, as one ZIP on a computer", () => {
  assert.match(gallery, /data-pg-save/);
  assert.match(gallery, /data-pg-del/);
  assert.match(gallery, /new window\.JSZip\(\)/);
});

test("01 opens with the number of photos and trips and the cloud space used and left", () => {
  assert.match(gallery, /function summaryHtml\(list, trips\)/);
  assert.match(gallery, /class="pg-quota-bar" role="progressbar"/);
  assert.match(gallery, /Zostało \$\{size\(left\)\}/);
});

test("switching views keeps the tabs in place instead of jumping to the top, and the photos are loaded beforehand", () => {
  assert.match(app, /page\.style\.minHeight=Math\.max\(page\.offsetHeight, innerHeight\)\+'px'/);
  assert.match(app, /window\.PVGallery\?\.prefetch\(\)/);
  assert.match(read("assets/app.gallery.css"), /\.mytrips-tabs \.fav-filter > i\{flex:none\}/);
});
