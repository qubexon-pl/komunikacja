"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { normalizePricing, DEFAULT_PRICING } = require("../src/plans");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
async function support(pricing, platform = "web") {
  const made = [];
  const heart = { hidden: true, addEventListener() {}, setAttribute() {} };
  const document = {
    documentElement: { lang: "pl" }, activeElement: null, addEventListener() {}, removeEventListener() {}, getElementById: (id) => (id === "supportBtn" ? heart : null),
    createElement: () => ({ addEventListener() {}, querySelector: () => ({ focus() {} }) }), body: { append: (x) => made.push(x) },
  };
  const window = { ONWARD: { platform } };
  vm.runInNewContext(read("assets/app.support.js"), { window, document, fetch: async () => ({ ok: true, json: async () => ({ pricing }) }) });
  await window.VoyageSupport.ready;
  return { api: window.VoyageSupport, made, heart };
}

test("support window: PayPal opens PayPal.Me, BLIK waits disabled for PayU", async () => {
  const { api, made, heart } = await support({ promoFree: true, paypal: "voyage1" });
  assert.equal(heart.hidden, false, "the heart in the top bar");
  api.open();
  assert.match(made[0].innerHTML, /Wszystko kosztuje i u nas nie jest inaczej/);
  assert.match(made[0].innerHTML, /href="https:\/\/paypal\.me\/voyage1" target="_blank" rel="noopener noreferrer"/);
  assert.match(made[0].innerHTML, /<button type="button" class="pw-opt" disabled>[^]*BLIK[^]*Wkrótce/);
});

test("support and the subscription are never on together; no name or iOS also means no support", async () => {
  const on = { promoFree: true, paypal: "voyage1" };
  for (const [pricing, platform] of [[{ ...on, promoFree: false }], [{ ...on, paypal: "" }], [{ ...on, paypal: "a/b" }], [on, "ios"], [undefined]]) {
    const s = await support(pricing, platform);
    assert.equal(s.api.available(), false);
    assert.equal(s.heart.hidden, true);
    s.api.open();
    assert.equal(s.made.length, 0);
  }
  assert.equal((await support(on, "android")).api.available(), true);
  assert.equal(DEFAULT_PRICING.promoFree, true);
});

test("the administrator can paste a PayPal.Me link or name; anything else is refused", () => {
  for (const paypal of ["voyage1", "@voyage1", "paypal.me/voyage1", "https://www.paypal.com/paypalme/voyage1/"]) assert.equal(normalizePricing({ paypal }, true).paypal, "voyage1");
  assert.equal(normalizePricing({ paypal: "" }, true).paypal, "");
  for (const paypal of ["https://evil.example/x", "a b"]) {
    assert.throws(() => normalizePricing({ paypal }, true), /PayPal\.Me/);
    assert.equal(normalizePricing({ paypal }).paypal, "");
  }
});
