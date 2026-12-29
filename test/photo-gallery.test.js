"use strict";
// Podróże → Zdjęcia: every trip photo in one place, by month or by trip, with a viewer, saving and deleting.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const gallery = read("assets/app.gallery.js"), photos = read("assets/app.photos.js"), app = read("assets/app.js");

test("Podróże on phones starts with 01 Moje zdjęcia above 02 Moje podróże (desktop swaps them); the gallery opens at /my-trips#photos", () => {
  const html = read("index.html");
  assert.match(html, /<span class="sec-num" data-num-desktop="02">01<\/span><h2>Moje zdjęcia<\/h2>[\s\S]*id="myPhotosPage"[\s\S]*<span class="sec-num" data-num-desktop="01">02<\/span><h2>Moje podróże<\/h2>/);
  assert.doesNotMatch(app, /btn\('photos'/, "Zdjęcia is no longer one of the trip views");
  assert.match(app, /pageHash\(\)==='#photos'\?'photos'/);
  assert.match(app, /window\.PVGallery\?\.section\(document\.getElementById\('myPhotosPage'\), ctx\)/);
  assert.match(app, /history\.pushState\(\{pg:1\}/, "the phone's back button closes the gallery");
  assert.match(html, /<script src="\/assets\/app\.gallery\.js"><\/script>/);
});

test("01 shows a tile with all photos and the used cloud space", () => {
  assert.match(gallery, /data-mp-open/);
  assert.match(gallery, /Wykorzystano \$\{gbNum\(u\.used, 2\)\} z/);
  assert.match(gallery, /class="mp-bar" role="progressbar"/);
  assert.doesNotMatch(gallery, /mp-recent/, "no photo previews on the tile");
  assert.match(photos, /api\('\/api\/photos\/usage'\)/, "the free space is shown even when the list could not be read");
});

test("the gallery groups photos by trip and then by day", () => {
  assert.match(gallery, /function galleryHtml\(\)/);
  assert.match(gallery, /class="pg-day-h"/);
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

test("switching trip views keeps the tabs in place instead of jumping to the top", () => {
  assert.match(app, /page\.style\.minHeight=Math\.max\(page\.offsetHeight, innerHeight\)\+'px'/);
  assert.match(read("assets/app.gallery.css"), /\.mytrips-tabs \.fav-filter > i\{flex:none\}/);
});

test("a photo on the trip page opens the same full-screen viewer, walking through that trip's photos", () => {
  assert.match(photos, /class="pg-hit" data-photo-open=/, "every tile is a button that opens the photo");
  assert.match(photos, /openHtml\('l:' \+ p\.id/);
  assert.match(photos, /openHtml\('c:' \+ p\.id/);
  assert.match(photos, /window\.PVGallery\.view\(keys, open\.dataset\.photoOpen/);
  assert.match(gallery, /async function view\(keys, key, opts\)/);
  assert.match(gallery, /window\.PVGallery = \{[^}]*\bview\b/);
  assert.match(gallery, /PVUI\.layer\.enter\('photo-viewer'/, "Back and Escape close the photo, not the sheet under it");
  assert.match(app, /TripPhotos\.mount\(box, f\.tid, \{title:tripName\(f\)\}\)/);
});

// Desktop modernization, Phase 5a: Wspomnienia on a computer - a column with views, trip albums and the free cloud space.
test("from 1024 px the gallery has a column with all photos, places in photos, trip albums and the cloud space", () => {
  assert.match(gallery, /const wide = \(\) => !!\(window\.matchMedia && window\.matchMedia\('\(min-width:1024px\)'\)\.matches\);/);
  assert.match(gallery, /: wide\(\) \? G\.view : 'all'\);/, "phones always show every photo of mine");
  assert.match(gallery, /data-pg-view="\$\{esc\(key\)\}" aria-pressed="\$\{v === key\}"/);
  assert.match(gallery, /item\('places', 'solid fa-location-dot', t\('Miejsca na zdjęciach', 'Places in photos'\)/);
  assert.match(gallery, /t\('Albumy podróży', 'Trip albums'\)/);
  assert.match(gallery, /t\('Miejsce w chmurze', 'Cloud space'\)/);
  assert.match(gallery, /const \{ space, bar, tone, aria \} = storage\(\);/, "the tile and the column share one space calculation");
  assert.match(gallery, /function ordered\(\)\{ return curView\(\) === 'shared' \? [^:]+ : curView\(\) === 'places'/, "the viewer walks through what the view shows");
  const css = read("assets/app.gallery.css");
  assert.match(css, /\.pg-rail\{display:none\}\n@media \(min-width: 1024px\)\{\n  \.pg-work\{display:grid; grid-template-columns:260px minmax\(0,1fr\)/);
});

test("places in photos group by the saved place name, most photos first, unnamed last", () => {
  const src = gallery.match(/  function places\(list\)\{[\s\S]*?\n  \}\n/)[0];
  const places = new Function(`${src}; return places;`)();
  const ps = [{ placeName: "Panteon", takenAt: "2027-04-08" }, { placeName: "", takenAt: "2027-04-07" }, { placeName: "Koloseum", takenAt: "2027-04-07" },
    { placeName: "Koloseum ", takenAt: "2027-04-09" }, { placeName: "Arena", takenAt: "2027-04-09" }];
  const g = places(ps);
  assert.deepEqual(g.map(x => [x.name, x.list.length]), [["Koloseum", 2], ["Arena", 1], ["Panteon", 1], ["", 1]]);
  assert.equal(g[0].list[0].takenAt, "2027-04-09", "newest first inside a place");
});

test("photos others show to me are a view of their own, by person, and only leave my list when removed", () => {
  const src = gallery.match(/  function byOwner\(list\)\{[\s\S]*?\n  \}\n/)[0];
  const byOwner = new Function(`${src}; return byOwner;`)();
  const ania = { id: "a", name: "Ania" }, piotr = { id: "p", name: "Piotr" };
  const g = byOwner([{ from: ania, takenAt: "2027-04-07" }, { from: piotr, takenAt: "2027-04-08" }, { from: ania, takenAt: "2027-04-09" }]);
  assert.deepEqual(g.map(x => [x.name, x.list.map(p => p.takenAt)]), [["Ania", ["2027-04-09", "2027-04-07"]], ["Piotr", ["2027-04-08"]]]);
  assert.match(photos, /if\(item\.from\)\{[\s\S]{0,120}\/shares\/me`, \{ method: 'DELETE' \}/);
  assert.match(gallery, /!p\.from && canShare\(\)/, "somebody else's photo cannot be passed on");
});

test("on a trip shared with me my photos go to my own account, also with the cloud option off", () => {
  assert.match(app, /TripPhotos\?\.setAccountTrips\(SHARED\.items/);
  assert.match(photos, /const account = onAccount\(tripId\), cloud = \(cloudOn\(\) \|\| account\) && stored;/);
  assert.match(photos, /if\(q\.account\) continue;/, "turning the option off does not stop them");
  assert.match(app, /const xpPhotosOn=f=>!!\(f\?\.tid && window\.TripPhotos\?\.takeFor\);/);
});
