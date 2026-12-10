"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createGeocoder, createStreetSuggester, normalizeQuery } = require("../src/geocode");

function response(items) {
  return { ok: true, json: async () => items };
}

const segment = (road, city, lat, lon, houseNumber) => ({
  lat: String(lat),
  lon: String(lon),
  address: { road, city, ...(houseNumber ? { house_number: houseNumber } : {}) },
});

test("street prefixes are removed before searching", () => {
  assert.equal(normalizeQuery("  ul.  Hetmańska 40 "), "Hetmańska 40");
  assert.equal(normalizeQuery("Aleja Rejtana"), "Rejtana");
  assert.equal(normalizeQuery("os. Baranówka"), "Baranówka");
  assert.equal(normalizeQuery("Ulanowska"), "Ulanowska");
  assert.equal(normalizeQuery(undefined), "");
});

test("segments of one street become a single place, with Rzeszów listed first", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async () => response([
      segment("Kwiatowa", "Łańcut", 50.06, 22.23),
      segment("Kwiatowa", "Rzeszów", 49.96, 21.97),
      segment("Kwiatowa", "Rzeszów", 49.97, 21.98),
    ]),
  });
  const { places, approximate } = await geocode("Kwiatowa");
  assert.deepEqual(places.map((place) => place.label), ["Kwiatowa, Rzeszów", "Kwiatowa, Łańcut"]);
  assert.equal(places[0].points.length, 2);
  assert.equal(approximate, false);
});

test("a street that does not exist returns no places", async () => {
  const geocode = createGeocoder({ minGapMs: 0, fetchSource: async () => response([]) });
  assert.deepEqual(await geocode("Xyzzyqq"), { places: [], approximate: false });
});

test("an unknown house number falls back to the street and says so", async () => {
  const queries = [];
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => {
      const query = url.searchParams.get("q");
      queries.push(query);
      return response(query === "Hetmańska" ? [segment("Hetmańska", "Rzeszów", 50.02, 22.0)] : []);
    },
  });
  const result = await geocode("ul. Hetmańska 9999");
  assert.deepEqual([...new Set(queries)], ["Hetmańska 9999", "Hetmańska"]);
  assert.equal(result.approximate, true);
  assert.equal(result.places[0].label, "Hetmańska, Rzeszów");
});

test("an exact house number wins over a street with a similar name", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async () => response([
      segment("Aleja Tadeusza Rejtana", "Rzeszów", 50.02, 22.01, "20"),
      segment("Rejtana", "Rzeszów", 50.03, 22.02),
    ]),
  });
  const { places } = await geocode("ul. Rejtana 20");
  assert.deepEqual(places.map((place) => place.label), ["Aleja Tadeusza Rejtana 20, Rzeszów"]);
});

test("repeat searches are cached and requests identify the app without user data", async () => {
  const calls = [];
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url, options) => {
      calls.push({ url, options });
      return response([segment("Lwowska", "Rzeszów", 50.03, 22.02)]);
    },
  });
  await geocode("Lwowska");
  await geocode("lwowska");
  assert.equal(calls.length, 2);
  assert.match(calls[0].options.headers["User-Agent"], /^komunikacja-rzeszow\//);
  assert.equal(calls[0].url.searchParams.get("bounded"), "1");
});

test("requests stay at least the minimum gap apart", async () => {
  const times = [];
  const geocode = createGeocoder({
    minGapMs: 60,
    fetchSource: async () => {
      times.push(Date.now());
      return response([]);
    },
  });
  await Promise.all([geocode("Jeden"), geocode("Dwa")]);
  assert.ok(times[1] - times[0] >= 55);
});

test("suggestions keep streets and house numbers, without duplicates or shops", async () => {
  const feature = (properties) => ({ properties });
  const queries = [];
  const suggest = createStreetSuggester({
    minGapMs: 0,
    fetchSource: async (url) => {
      queries.push(url.searchParams.get("q"));
      return {
        ok: true,
        json: async () => ({ features: [
          feature({ type: "street", name: "Lwowska", city: "Rzeszów" }),
          feature({ type: "street", name: "Lwowska", city: "Rzeszów", district: "Wilkowyja" }),
          feature({ type: "house", name: "Rejtana uniwersytet 05", street: "Aleja Tadeusza Rejtana", city: "Rzeszów" }),
          feature({ type: "house", name: "Lwowianka", street: "Generała Langiewicza", housenumber: "29b", city: "Rzeszów" }),
          feature({ type: "house", name: "Apteka", street: "Lwowska", housenumber: "26", city: "Rzeszów" }),
          feature({ type: "street", name: "Lwowska", city: "Tyczyn" }),
        ] }),
      };
    },
  });
  assert.deepEqual(await suggest("ul. Lwo"), ["Lwowska, Rzeszów", "Lwowska, Tyczyn", "Lwowska 26, Rzeszów"]);
  await suggest("lwo");
  assert.deepEqual(queries, ["Lwo"]);
  assert.deepEqual(await suggest("L"), []);
});

test("suggestions match the street name whatever the Polish letters", async () => {
  const suggest = createStreetSuggester({
    minGapMs: 0,
    fetchSource: async () => ({ ok: true, json: async () => ({ features: [{ properties: { type: "street", name: "Łańcucka", city: "Rzeszów" } }] }) }),
  });
  assert.deepEqual(await suggest("lancuc"), ["Łańcucka, Rzeszów"]);
});

test("a suggestion failure is reported and not cached", async () => {
  let calls = 0;
  const suggest = createStreetSuggester({
    minGapMs: 0,
    fetchSource: async () => {
      calls += 1;
      return calls === 1 ? { ok: false, status: 500 } : { ok: true, json: async () => ({ features: [] }) };
    },
  });
  await assert.rejects(suggest("Lwo"), /500/);
  assert.deepEqual(await suggest("Lwo"), []);
});

test("a provider failure is reported and not cached", async () => {
  let calls = 0;
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 503 };
      return response([segment("Lwowska", "Rzeszów", 50.03, 22.02)]);
    },
  });
  await assert.rejects(geocode("Lwowska"), /503/);
  assert.equal((await geocode("Lwowska")).places.length, 1);
});

test("a world search finds cities without the Rzeszów area limit", async () => {
  const urls = [];
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => {
      urls.push(url);
      return response([{ lat: "51.5", lon: "-0.12", name: "Londyn", address: { city: "Londyn", country: "Wielka Brytania" } }]);
    },
  });
  const { places } = await geocode("Londyn", { world: true });
  assert.equal(places[0].label, "Londyn, Wielka Brytania");
  assert.deepEqual(places[0].points, [[51.5, -0.12]]);
  assert.equal(urls[0].searchParams.get("bounded"), null);
  assert.equal(urls[0].searchParams.get("countrycodes"), null);
});

test("a world search and an area search of the same text are cached apart", async () => {
  let calls = 0;
  const geocode = createGeocoder({ minGapMs: 0, fetchSource: async () => { calls += 1; return response([]); } });
  await geocode("Paryż");
  const local = calls;
  await geocode("Paryż", { world: true });
  assert.equal(calls, local + 1);
});

test("a house number found in one city still lists the same street in other cities", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => response(url.searchParams.get("q") === "Lwowska 40"
      ? [{ ...segment("Lwowska", "Jasło", 49.7, 21.4), address: { road: "Lwowska", house_number: "40", city: "Jasło" } }]
      : [segment("Lwowska", "Rzeszów", 50.03, 22.0), segment("Lwowska", "Jasło", 49.7, 21.4), segment("Lwowska", "Kraków", 50.05, 19.95)]),
  });
  const { places } = await geocode("Lwowska 40");
  assert.deepEqual(places.map((place) => place.label), ["Lwowska, Rzeszów", "Lwowska 40, Jasło", "Lwowska, Kraków"]);
});

test("suggestions put a nearby street first and a city before the same street far away", async () => {
  const feature = (properties, coordinates) => ({ properties, geometry: { coordinates } });
  const suggest = createStreetSuggester({
    minGapMs: 0,
    fetchSource: async () => response({ features: [
      feature({ type: "street", name: "Krakowska", city: "Rzeszów" }, [22.0, 50.03]),
      feature({ type: "street", name: "Krakowska", city: "Gdańsk", countrycode: "PL" }, [18.6, 54.3]),
      feature({ type: "street", name: "Krakowska", city: "Berlin", countrycode: "DE" }, [13.4, 52.5]),
      feature({ type: "city", name: "Kraków", country: "Polska" }, [19.9, 50.06]),
    ] }),
  });
  assert.deepEqual(await suggest("Krak"), ["Krakowska, Rzeszów", "Kraków, Polska", "Krakowska, Gdańsk"]);
});

test("a business named after a town is not mistaken for that town", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async () => response([
      { lat: "50.0", lon: "22.0", name: "Elektromontaż Kraków S.A.", category: "office", address: { house_number: "22", city: "Rzeszów" } },
      { lat: "50.1", lon: "22.1", name: "Tyczyn", category: "place", address: { town: "Tyczyn" } },
    ]),
  });
  assert.deepEqual((await geocode("Kraków")).places.map((place) => place.label), ["Tyczyn"]);
});

test("a street is found in the area and across Poland, with Rzeszów first", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => response(url.searchParams.get("bounded")
      ? [segment("Lwowska", "Rzeszów", 50.03, 22.0)]
      : [segment("Lwowska", "Kraków", 50.05, 19.95), segment("Lwowska", "Rzeszów", 50.03, 22.0), segment("Lwowska", "Lublin", 51.2, 22.5)]),
  });
  assert.deepEqual((await geocode("Lwowska")).places.map((place) => place.label), ["Lwowska, Rzeszów", "Lwowska, Kraków", "Lwowska, Lublin"]);
});

test("a slow country search does not lose the local result", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => {
      if (!url.searchParams.get("bounded")) throw new Error("timeout");
      return response([segment("Lwowska", "Rzeszów", 50.03, 22.0)]);
    },
  });
  assert.deepEqual((await geocode("Lwowska")).places.map((place) => place.label), ["Lwowska, Rzeszów"]);
});

test("a result without the country search is not cached", async () => {
  let down = true;
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => {
      if (down && !url.searchParams.get("bounded")) throw new Error("timeout");
      return response(url.searchParams.get("bounded") ? [segment("Lwowska", "Rzeszów", 50.03, 22.0)] : [segment("Lwowska", "Kraków", 50.05, 19.95)]);
    },
  });
  assert.equal((await geocode("Lwowska")).places.length, 1);
  down = false;
  assert.equal((await geocode("Lwowska")).places.length, 2);
});

test("an address that names its city skips the country search", async () => {
  let calls = 0;
  const geocode = createGeocoder({ minGapMs: 0, fetchSource: async () => { calls += 1; return response([segment("Lwowska", "Rzeszów", 50.03, 22.0)]); } });
  await geocode("Lwowska, Rzeszów");
  assert.equal(calls, 1);
});

test("a street written with its city is found outside the Rzeszów area", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => response(url.searchParams.get("bounded") ? [] : [{ lat: "50.06", lon: "19.94", address: { road: "Floriańska", house_number: "10", city: "Kraków" } }]),
  });
  const { places } = await geocode("Floriańska 10, Kraków");
  assert.deepEqual(places.map((place) => place.label), ["Floriańska 10, Kraków"]);
});

test("a city named as typed comes before a hamlet of the same name near Rzeszów", async () => {
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => response(url.searchParams.get("bounded") === "1"
      ? [{ lat: "49.77", lon: "22.13", category: "place", name: "Warszawa", address: { hamlet: "Hłudno" } }]
      : [{ lat: "52.23", lon: "21.01", category: "boundary", name: "Warszawa", address: { city: "Warszawa" } }]),
  });
  const { places } = await geocode("Warszawa");
  assert.deepEqual(places.map((place) => place.label), ["Warszawa", "Warszawa, Hłudno"]);
});

test("suggestions forgive a small typo, return the map point and can be biased to another city", async () => {
  let asked;
  const feature = (street, housenumber, city, lon, lat) => ({ geometry: { coordinates: [lon, lat] }, properties: { type: "house", street, housenumber, city, countrycode: "PL" } });
  const suggest = createStreetSuggester({
    minGapMs: 0,
    fetchSource: async (url) => { asked = url; return { ok: true, json: async () => ({ features: [feature("Siedmiogrodzka", "9", "Warszawa", 20.969884, 52.230751), feature("Hetmańska", "9", "Rzeszów", 22.01, 50.03)] }) }; },
  });
  const places = await suggest.places("Siedmogrodzka 9", [52.2297, 21.0122]);
  assert.deepEqual(places, [{ label: "Siedmiogrodzka 9, Warszawa", main: "Siedmiogrodzka 9", sub: "Warszawa", kind: "address", point: [52.230751, 20.969884] }]);
  assert.equal(asked.searchParams.get("lat"), "52.2297");
  assert.deepEqual(await suggest("Siedmogrodzka 9", [52.2297, 21.0122]), ["Siedmiogrodzka 9, Warszawa"]);
  await suggest("Hetmańska");
  assert.equal(asked.searchParams.get("lat"), "50.0378", "without a city the suggestions stay around Rzeszów");
});

test("suggestions find shops, stations and landmarks by name, nearest first, like a map app", async () => {
  const feature = (properties, coordinates) => ({ properties: { countrycode: "PL", ...properties }, geometry: { coordinates } });
  let asked;
  const suggest = createStreetSuggester({
    minGapMs: 0,
    fetchSource: async (url) => {
      asked = url;
      return response({ features: [
        feature({ type: "house", osm_key: "shop", osm_value: "mall", name: "Galeria Krakowska", street: "Pawia", housenumber: "5", city: "Kraków" }, [19.94, 50.07]),
        feature({ type: "house", osm_key: "shop", osm_value: "mall", name: "Galeria Rzeszów", street: "Aleja Józefa Piłsudskiego", housenumber: "44", city: "Rzeszów" }, [22.01, 50.04]),
        feature({ type: "other", osm_key: "amenity", osm_value: "cafe", name: "Kawiarnia", city: "Rzeszów" }, [22.0, 50.03]),
      ] });
    },
  });
  const places = await suggest.places("galeria");
  assert.deepEqual(places.map((place) => place.label), ["Galeria Rzeszów", "Galeria Krakowska, Kraków"]);
  assert.equal(places[0].sub, "Aleja Józefa Piłsudskiego 44, Rzeszów");
  assert.equal(places[0].kind, "poi");
  assert.ok(asked.searchParams.getAll("layer").includes("other"));
});

test("a hotel typed by name is suggested as a hotel near the trip's city, with its full address", async () => {
  const feature = (properties, coordinates) => ({ properties, geometry: { coordinates } });
  const suggest = createStreetSuggester({
    minGapMs: 0,
    fetchSource: async () => response({ features: [
      feature({ type: "house", osm_key: "tourism", osm_value: "hotel", name: "Hotel Arts Barcelona", street: "Carrer de la Marina", housenumber: "19-21", postcode: "08005", city: "Barcelona", country: "Spain", countrycode: "ES" }, [2.196, 41.386]),
      feature({ type: "other", osm_key: "tourism", osm_value: "hostel", name: "Arts Hostel", city: "Barcelona", countrycode: "ES" }, [2.17, 41.39]),
      feature({ type: "house", osm_key: "tourism", osm_value: "hotel", name: "Hotel Arts", street: "Main", housenumber: "1", city: "Faraway", countrycode: "US" }, [-74, 40.7]),
    ] }),
  });
  const places = await suggest.places("hotel arts", [41.39, 2.17]);
  assert.deepEqual(places.map((place) => [place.label, place.kind]), [["Hotel Arts Barcelona", "hotel"], ["Arts Hostel, Barcelona", "hotel"]], "places to stay abroad only near the trip's city, the closest match first");
  assert.equal(places[0].address, "Carrer de la Marina 19-21, 08005 Barcelona, Spain");
  assert.deepEqual(places[0].point, [41.386, 2.196]);
  const hostel = (await suggest.places("arts hostel", [41.39, 2.17]))[0];
  assert.equal(hostel.kind, "hotel");
  assert.equal(hostel.address, undefined, "without a street there is no address to fill in");
});

test("suggestions match every typed word, a station is marked as one, and streets abroad only near the searched city", async () => {
  const feature = (properties, coordinates) => ({ properties, geometry: { coordinates } });
  const features = [
    feature({ type: "house", osm_key: "railway", osm_value: "station", name: "Rzeszów Główny", street: "Plac Dworcowy", housenumber: "1", city: "Rzeszów", countrycode: "PL" }, [22.01, 50.04]),
    feature({ type: "house", osm_key: "railway", osm_value: "station", name: "Kraków Główny", city: "Kraków", countrycode: "PL" }, [19.95, 50.07]),
    feature({ type: "street", name: "Główna", city: "Berlin", countrycode: "DE" }, [13.4, 52.5]),
  ];
  const suggest = createStreetSuggester({ minGapMs: 0, fetchSource: async () => response({ features }) });
  const places = await suggest.places("rzeszow glow");
  assert.deepEqual(places.map((place) => [place.label, place.kind]), [["Rzeszów Główny", "station"]]);
  assert.deepEqual((await suggest.places("Głów")).map((place) => place.label), ["Rzeszów Główny", "Kraków Główny"]);
  assert.equal((await suggest.places("Głów", [52.52, 13.4]))[0].label, "Główna, Berlin");
});

test("the address at a point is the street and house number there, at the person's own position", async () => {
  const urls = [];
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => {
      urls.push(String(url));
      return response({ address: { road: "Promykowa", house_number: "32", city: "Rzeszów", county: "Rzeszów" } });
    },
  });
  const place = await geocode.reverse(50.02311, 21.97012);
  assert.equal(place.label, "Promykowa 32, Rzeszów");
  assert.equal(place.exact, true);
  assert.deepEqual(place.points, [[50.02311, 21.97012]]);
  assert.match(urls[0], /\/reverse\?/);
  assert.match(urls[0], /zoom=18/);
  // The same spot again comes from the cache.
  await geocode.reverse(50.02311, 21.97012);
  assert.equal(urls.length, 1);
});

test("a point outside a street still names the town, and bad coordinates are refused", async () => {
  const geocode = createGeocoder({ minGapMs: 0, fetchSource: async () => response({ address: { village: "Tyczyn" } }) });
  assert.equal((await geocode.reverse(49.96, 22.03)).label, "Tyczyn");
  await assert.rejects(geocode.reverse(120, 22), /położenie/);
});

test("locate me: when Nominatim names only the town, the nearest house number from Photon is used", async () => {
  const urls = [];
  const geocode = createGeocoder({
    minGapMs: 0,
    fetchSource: async (url) => {
      urls.push(String(url));
      if (String(url).includes("photon.komoot.io/reverse")) return response({ features: [
        { geometry: { coordinates: [21.9705, 50.0235] }, properties: { street: "Far", housenumber: "1", city: "Rzeszów" } },
        { geometry: { coordinates: [21.97015, 50.02313] }, properties: { street: "Promykowa", housenumber: "32", city: "Rzeszów" } },
        { geometry: { coordinates: [21.9702, 50.0231] }, properties: { street: "Promykowa", city: "Rzeszów" } },
      ] });
      return response({ address: { city: "Rzeszów" } });
    },
  });
  const place = await geocode.reverse(50.02311, 21.97012);
  assert.equal(place.label, "Promykowa 32, Rzeszów");
  assert.equal(place.exact, true);
  assert.deepEqual(place.points, [[50.02311, 21.97012]], "the person's own position, not the building's");
  assert.match(urls[1], /photon\.komoot\.io\/reverse\?lat=50\.02311&lon=21\.97012/);
});

test("locate me: a house number filed under addr:place is an address; nothing near keeps the town", async () => {
  const placeOnly = createGeocoder({ minGapMs: 0, fetchSource: async () => response({ address: { place: "Osiedle Słocina", house_number: "12", city: "Rzeszów" } }) });
  assert.equal((await placeOnly.reverse(50.05, 22.05)).label, "Osiedle Słocina 12, Rzeszów");
  const far = createGeocoder({ minGapMs: 0, fetchSource: async (url) => String(url).includes("photon") ? response({ features: [{ geometry: { coordinates: [21.99, 50.03] }, properties: { street: "Daleka", housenumber: "5" } }] }) : response({ address: { city: "Rzeszów" } }) });
  assert.equal((await far.reverse(50.02311, 21.97012)).label, "Rzeszów");
});
