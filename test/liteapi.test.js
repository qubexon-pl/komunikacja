"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHotels } = require("../src/hotels");
const { offerPrice, siteLink } = require("../src/liteapi");

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const query = { lat: 41.3826, lon: 2.1771, checkin: "2027-03-20", checkout: "2027-03-27", adults: 2, city: "Barcelona" };
const offer = (amount, extra = {}) => ({ offerRetailRate: { amount, currency: "PLN" }, ...extra });
const near = [
  { id: "lp1", name: "Hotel A", address: "Carrer 1", city: "Barcelona", latitude: 41.39, longitude: 2.17, stars: 4, rating: 8.6, reviewCount: 1200, main_photo: "https://static.cupid.travel/a.jpg" },
  { id: "lp2", name: "Hotel B", latitude: 41.383, longitude: 2.178, main_photo: "http://insecure.example/b.jpg" },
  { id: "lp3", name: "Full hotel", latitude: 41.384, longitude: 2.178 },
];
function lite(options = {}, reply = null) {
  const asked = [];
  const fetchSource = async (url, o) => {
    asked.push({ url: new URL(url), headers: o.headers, body: o.body ? JSON.parse(o.body) : null });
    if (reply) return reply(String(url));
    return String(url).includes("/data/hotels") ? json({ data: near }) : json({ data: [
      { hotelId: "lp1", roomTypes: [offer(1900.5)] }, { hotelId: "lp2", roomTypes: [offer(1290)] },
    ] });
  };
  return { asked, hotels: createHotels({ apiKey: "", affiliateId: "", liteKey: "sand_test", fetchSource, ...options }) };
}

test("with a LiteAPI key hotels near the place are listed with prices, cheapest first, and kept for a while", async () => {
  const { asked, hotels } = lite();
  assert.equal(hotels.configured(), true);
  const r = await hotels.search(query);
  assert.equal(r.configured, true);
  assert.equal(r.sandbox, true);
  assert.deepEqual(r.hotels.map((h) => [h.id, h.name, h.price, h.currency]), [["lp2", "Hotel B", 1290, "PLN"], ["lp1", "Hotel A", 1900.5, "PLN"]]);
  assert.equal(r.hotels[1].photo, "https://static.cupid.travel/a.jpg");
  assert.equal(r.hotels[0].photo, "");
  assert.equal(r.hotels[1].score, 8.6);
  assert.equal(asked[0].url.host, "api.liteapi.travel");
  assert.equal(asked[0].url.searchParams.get("radius"), "3000");
  assert.equal(asked[0].headers["X-API-Key"], "sand_test");
  assert.deepEqual(asked[1].body.hotelIds, ["lp2", "lp3", "lp1"]);
  assert.deepEqual(asked[1].body.occupancies, [{ adults: 2, children: [] }]);
  assert.doesNotMatch(JSON.stringify(r), /sand_test/);
  await hotels.search(query);
  assert.equal(asked.length, 2);
});

test("a hotel links to a Booking.com search, or to the own booking site when there is one", async () => {
  const plain = (await lite().hotels.search(query)).hotels[1];
  assert.equal(new URL(plain.url).hostname, "www.booking.com");
  assert.equal(new URL(plain.url).searchParams.get("ss"), "Hotel A, Barcelona");
  assert.equal(plain.booking, plain.url);
  const own = await lite({ liteKey: "prod_x", liteSite: "https://voyage.nuitee.link" }).hotels.search(query);
  assert.equal(own.sandbox, false);
  assert.equal(new URL(own.hotels[0].booking).searchParams.get("ss"), "Hotel B, Barcelona");
  assert.equal(new URL(own.hotels[0].booking).searchParams.get("checkin"), "2027-03-20");
  const url = new URL(own.hotels[0].url);
  assert.equal(url.origin + url.pathname, "https://voyage.nuitee.link/hotels/lp2");
  assert.equal(url.searchParams.get("checkout"), "2027-03-27");
  assert.deepEqual(JSON.parse(Buffer.from(url.searchParams.get("occupancies"), "base64")), [{ adults: 2, children: [] }]);
  assert.equal(siteLink("http://plain.example", "lp1", query), "");
});

test("the price is never below the suggested public price, and fees at the property are separate", () => {
  const p = offerPrice({ roomTypes: [
    offer(500, { suggestedSellingPrice: { amount: 640, currency: "PLN" }, rates: [{ retailRate: { taxesAndFees: [{ included: true, amount: 30, currency: "PLN" }, { included: false, amount: 12.5, currency: "EUR" }] } }] }),
    offer(700),
  ] });
  assert.deepEqual(p, { total: 640, currency: "PLN", fees: { amount: 12.5, currency: "EUR" } });
  assert.equal(offerPrice({ roomTypes: [] }), null);
});

test("no hotels, a refused key and too many questions", async () => {
  const none = lite({}, (url) => (url.includes("/data/hotels") ? json({ data: near }) : new Response(null, { status: 204 })));
  assert.deepEqual((await none.hotels.search(query)).hotels, []);
  await assert.rejects(lite({}, () => json({}, 401)).hotels.search(query), { status: 502 });
  const busy = lite({}, () => json({}, 429));
  await assert.rejects(busy.hotels.search(query), { status: 429 });
  await assert.rejects(busy.hotels.search(query), { status: 429 });
  assert.equal(busy.asked.length, 1);
});
