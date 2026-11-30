"use strict";

// Shared place catalogue (stage 7, dbo.Place): every place found for any traveller, kept once and reused. A place gets
// a canonical key from its provider id — Wikidata "wd:Q…" first, OpenStreetMap "osm:n123" otherwise — and the same
// place from the other provider is merged into it (same normalised name within 150 m), keeping the other id as alt_key.
// Texts are per language. User plans keep only the key plus their own priority, notes and visit time.
// Before `npm run db:migrate` the table is missing: every call answers "not available" and callers go to providers.

const sql = require("mssql");

const CELL = 100; // 0.01° cells (about 1 km)
// Categories of the discovery screen and the provider kinds that feed them.
const CATEGORIES = ["history", "museum", "nature", "view", "beach", "family", "food", "shopping", "activity", "hidden", "pharmacy", "stop"];
const FROM_KIND = { sight: "history", castle: "history", church: "history", monument: "history", square: "history", museum: "museum", park: "nature", nature: "nature", view: "view", beach: "beach", family: "family", food: "food", cafe: "food", nightlife: "food", shopping: "shopping", activity: "activity", pharmacy: "pharmacy", stop: "stop" };
const VISIT = { history: 45, museum: 90, nature: 60, view: 20, beach: 120, family: 120, food: 75, shopping: 60, activity: 90, hidden: 40, pharmacy: 10, stop: 0 };

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/Ł/g, "L").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120);
const km = (a, b) => { const r = (d) => (d * Math.PI) / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon); const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
const https = (u) => (/^https:\/\/[^\s"'<>]{4,390}$/.test(u || "") ? u : null);
const cut = (s, n) => (typeof s === "string" && s.trim() ? s.trim().slice(0, n) : null);

// Wikipedia attraction (src/attractions.js) → catalogue record.
function fromAttraction(a, lang) {
  if (!a || !Number.isFinite(a.lat) || !Number.isFinite(a.lon) || !a.title) return null;
  const category = FROM_KIND[a.kind] || "history";
  return { key: /^Q\d+$/.test(a.wikidata || "") ? `wd:${a.wikidata}` : `wp:${String(a.id).slice(0, 60)}`, lat: a.lat, lon: a.lon, category, name: a.title, lang,
    text: { name: cut(a.title, 120), desc: cut(a.description || a.extract, 600), area: cut(a.area, 80) }, image: https(a.image), visitMin: VISIT[category],
    source: "wikipedia", sourceUrl: https(a.url), popularity: Number.isFinite(a.views) ? Math.round(a.views) : null };
}
// OpenStreetMap place (src/nearby.js) → catalogue record.
function fromOsm(p, lang) {
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || !p.name) return null;
  const category = FROM_KIND[p.cat] || "history";
  return { key: `osm:${String(p.id).slice(0, 40)}`, lat: p.lat, lon: p.lon, category, name: p.name, lang, text: { name: cut(p.name, 120), desc: cut(p.cuisine, 120) },
    visitMin: VISIT[category], openingHours: cut(p.openingHours, 200), accessibility: ["yes", "no", "limited"].includes(p.wheelchair) ? p.wheelchair : null,
    website: https(p.website), source: "osm", sourceUrl: `https://www.openstreetmap.org/${{ n: "node", w: "way", r: "relation" }[String(p.id)[0]] || "node"}/${String(p.id).slice(1)}`, popularity: null,
    wikidata: null };
}

// Merges records that are the same place (same normalised name within 150 m), the Wikipedia one winning the key.
function dedupe(records) {
  const out = [];
  for (const r of records.filter(Boolean)) {
    const n = norm(r.name), twin = out.find((x) => (x.key === r.key) || (norm(x.name) === n && km(x, r) < 0.15));
    if (!twin) { out.push({ ...r, texts: { [r.lang]: r.text } }); continue; }
    const wiki = r.source === "wikipedia" && twin.source !== "wikipedia";
    const keep = wiki ? { ...r, texts: { ...twin.texts, [r.lang]: r.text }, altKey: twin.key } : { ...twin, altKey: twin.altKey || (r.key !== twin.key ? r.key : null) };
    for (const k of ["openingHours", "accessibility", "website", "image", "popularity"]) keep[k] = keep[k] ?? r[k] ?? twin[k] ?? null;
    out[out.indexOf(twin)] = keep;
  }
  return out;
}
const missing = (error) => /Invalid object name 'dbo\.Place'/i.test(error?.message || "");

function createPlaceCatalog(pool) {
  let absent = false;
  const guard = async (fn, fallback) => {
    if (absent || !pool) return fallback;
    try { return await fn(); } catch (error) { if (missing(error)) { absent = true; return fallback; } throw error; }
  };
  // Places around a point: cells of the bounding box, then the exact distance. Returns records with texts merged.
  async function near({ lat, lon, radiusKm = 2, categories = CATEGORIES, lang = "pl", limit = 150 }) {
    return guard(async () => {
      const dLat = radiusKm / 111, dLon = radiusKm / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      const r = await pool.request()
        .input("la0", sql.Int, Math.floor((lat - dLat) * CELL)).input("la1", sql.Int, Math.floor((lat + dLat) * CELL))
        .input("lo0", sql.Int, Math.floor((lon - dLon) * CELL)).input("lo1", sql.Int, Math.floor((lon + dLon) * CELL))
        .query("SELECT TOP 600 place_key, alt_key, lat, lon, category, texts, image, visit_min, opening_hours, price, accessibility, website, source, source_url, popularity, fetched_at FROM dbo.Place WHERE lat_cell BETWEEN @la0 AND @la1 AND lon_cell BETWEEN @lo0 AND @lo1;");
      const want = new Set(categories);
      return r.recordset.map((row) => {
        const texts = JSON.parse(row.texts || "{}"), t = texts[lang] || texts.pl || texts.en || Object.values(texts)[0] || {};
        return { key: row.place_key, altKey: row.alt_key, lat: +row.lat, lon: +row.lon, category: row.category, name: t.name, desc: t.desc || null, area: t.area || null, image: row.image, visitMin: row.visit_min, openingHours: row.opening_hours, price: row.price, accessibility: row.accessibility, website: row.website, source: row.source, sourceUrl: row.source_url, popularity: row.popularity, fetchedAt: new Date(row.fetched_at).toISOString(), km: km({ lat, lon }, { lat: +row.lat, lon: +row.lon }) };
      }).filter((p) => p.name && p.km <= radiusKm && (want.has(p.category) || (want.has("hidden") && p.hidden))).sort((a, b) => a.km - b.km).slice(0, limit);
    }, null);
  }
  // Adds or refreshes records (one MERGE each, small batches). Texts of other languages are kept.
  async function upsert(records) {
    const list = dedupe(records).slice(0, 200);
    if (!list.length) return 0;
    return guard(async () => {
      for (const r of list) {
        await pool.request()
          .input("key", sql.VarChar(80), r.key).input("alt", sql.VarChar(80), r.altKey || null)
          .input("lat", sql.Decimal(9, 6), r.lat).input("lon", sql.Decimal(9, 6), r.lon)
          .input("lac", sql.Int, Math.floor(r.lat * CELL)).input("loc", sql.Int, Math.floor(r.lon * CELL))
          .input("cat", sql.VarChar(20), r.category).input("norm", sql.NVarChar(120), norm(r.name))
          .input("texts", sql.NVarChar(sql.MAX), JSON.stringify(r.texts)).input("text", sql.NVarChar(sql.MAX), JSON.stringify(r.texts[r.lang] || r.text || {})).input("path", sql.NVarChar(20), `$."${r.lang === "en" ? "en" : "pl"}"`).input("image", sql.NVarChar(400), r.image || null)
          .input("visit", sql.Int, r.visitMin || null).input("hours", sql.NVarChar(200), r.openingHours || null).input("price", sql.NVarChar(120), r.price || null)
          .input("access", sql.VarChar(20), r.accessibility || null).input("web", sql.NVarChar(300), r.website || null)
          .input("source", sql.VarChar(20), r.source).input("surl", sql.NVarChar(400), r.sourceUrl || null).input("pop", sql.Int, r.popularity ?? null)
          .query(`
            MERGE dbo.Place WITH (HOLDLOCK) AS t USING (SELECT @key AS place_key) AS s ON t.place_key = s.place_key OR (@alt IS NOT NULL AND t.place_key = @alt)
            WHEN MATCHED THEN UPDATE SET lat = @lat, lon = @lon, lat_cell = @lac, lon_cell = @loc, category = @cat, norm_name = @norm,
              texts = JSON_MODIFY(CASE WHEN ISJSON(t.texts) = 1 THEN t.texts ELSE N'{}' END, @path, JSON_QUERY(@text)),
              image = COALESCE(@image, t.image), visit_min = COALESCE(t.visit_min, @visit), opening_hours = COALESCE(@hours, t.opening_hours), price = COALESCE(@price, t.price),
              accessibility = COALESCE(@access, t.accessibility), website = COALESCE(@web, t.website), source = CASE WHEN t.source = 'wikipedia' THEN t.source ELSE @source END,
              source_url = COALESCE(t.source_url, @surl), popularity = COALESCE(@pop, t.popularity), alt_key = COALESCE(t.alt_key, @alt), fetched_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
            WHEN NOT MATCHED THEN INSERT (place_key, alt_key, lat, lon, lat_cell, lon_cell, category, norm_name, texts, image, visit_min, opening_hours, price, accessibility, website, source, source_url, popularity)
              VALUES (@key, @alt, @lat, @lon, @lac, @loc, @cat, @norm, @texts, @image, @visit, @hours, @price, @access, @web, @source, @surl, @pop);`);
      }
      return list.length;
    }, 0);
  }
  return { near, upsert, available: () => !absent && !!pool };
}

module.exports = { CATEGORIES, VISIT, FROM_KIND, createPlaceCatalog, fromAttraction, fromOsm, dedupe, norm };
