"use strict";

// English version: no Polish bits in saved cost labels, joined lists and the About / install texts.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

function translator() {
  const g = { addEventListener() {} };
  const ctx = { window: g, localStorage: { getItem: () => "en", setItem() {} }, navigator: { language: "en" },
    document: { readyState: "complete", documentElement: { lang: "en", setAttribute() {} }, querySelectorAll: () => [], addEventListener() {}, createTreeWalker: () => ({ nextNode: () => null }), querySelector: () => null },
    MutationObserver: class { observe() {} }, NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 }, fetch: () => Promise.resolve({ ok: false }) };
  require("node:vm").runInNewContext(fs.readFileSync(path.join(__dirname, "..", "assets", "i18n.js"), "utf8"), ctx);
  return g.rzTranslate;
}

test("saved cost labels and joined lists come out in English", () => {
  const t = translator();
  assert.equal(t("Wylot KRK → STN · Ryanair, Powrót STN → KRK · Ryanair"), "Out KRK → STN · Ryanair, Return STN → KRK · Ryanair");
  assert.equal(t("Lotnisko ↔ centrum (tam i z powrotem)"), "Airport ↔ centre (both ways)");
  assert.equal(t("Departure: Stansted Airport · rozkład u przewoźnika"), "Departure: Stansted Airport · timetable from the operator");
  assert.equal(t("Hilton London Metropole"), "Hilton London Metropole", "names stay as they are");
});

test("About, install and My photos texts", () => {
  const t = translator();
  assert.equal(t("Moje zdjęcia"), "My photos");
  assert.equal(t("Zainstaluj z przeglądarki"), "Install from the browser");
  assert.equal(t("bez powiadomień push na razie"), "no push notifications yet");
});
