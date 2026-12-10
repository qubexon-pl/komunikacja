"use strict";

const SEARCH_URL = "https://nominatim.openstreetmap.org/search";
const REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const SUGGEST_URL = "https://photon.komoot.io/api/";
const PHOTON_REVERSE_URL = "https://photon.komoot.io/reverse";
// "Locate me": a house number found by Photon counts when it is this close to the person (GPS on a phone is ~5–30 m).
const NEAR_HOUSE_M = 80;
const USER_AGENT = "komunikacja-rzeszow/1.0 (https://github.com/qubexon-pl/komunikacja)";
const VIEWBOX = "21.45,50.30,22.55,49.75";
const SUGGEST_GAP_MS = 250;
const SUGGEST_LIMIT = 7;
// Photon is sometimes slow to answer from corporate networks; a suggestion a little late beats none.
const SUGGEST_TIMEOUT_MS = 10000;
const MIN_REQUEST_GAP_MS = 1100;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 500;
const MAX_POINTS = 10;
const WORLD_LIMIT = 5;
const SCOPES = {
  area: { limit: "15", countrycodes: "pl", viewbox: VIEWBOX, bounded: "1", layer: "address" },
  country: { limit: "40", countrycodes: "pl", layer: "address" },
  world: { limit: "15" },
};
const PREFIX = /^(ul\.?|ulica|al\.?|aleja|aleje|os\.?|osiedle|pl\.?|plac)\s+/i;
const HOUSE_NUMBER = /\s+\d+[a-z]?(\s*[/-]\s*\d+[a-z]?)?$/i;

function normalizeQuery(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").replace(PREFIX, "");
}

function localityOf(address = {}) {
  return address.city || address.town || address.village || address.hamlet || address.municipality || "";
}

function rzeszowFirst(places) {
  return places.sort((a, b) => (b.locality === "Rzeszów") - (a.locality === "Rzeszów"));
}

// A town named exactly as typed goes first: "Warszawa" is the capital, not the hamlet "Warszawa" near Hłudno.
function townFirst(places, query) {
  const wanted = fold(query);
  const isTown = (place) => fold(place.label) === wanted;
  return [...places.filter(isTown), ...places.filter((place) => !isTown(place))];
}

// One street comes back as many segments; keep them together so distance is measured along the whole street.
function toPlaces(items) {
  const places = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const address = item.address || {};
    // Companies and shops carry a town in their own name, so "Kraków" must not match one in Rzeszów.
    const name = address.road || (["place", "boundary", "highway"].includes(item.category) ? item.name : "");
    if (!name) continue;
    const locality = localityOf(address);
    const street = address.house_number ? `${name} ${address.house_number}` : name;
    const label = locality && locality !== name ? `${street}, ${locality}` : street;
    const key = label.toLowerCase();
    if (!places.has(key)) places.set(key, { label, locality, exact: Boolean(address.house_number), points: [] });
    const place = places.get(key);
    if (place.points.length < MAX_POINTS) place.points.push([lat, lon]);
  }
  return rzeszowFirst([...places.values()]);
}

// Towns and cities far from Rzeszów: the name alone identifies them, so the first few matches are enough.
function toWorldPlaces(items) {
  const places = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const address = item.address || {};
    const name = item.name || localityOf(address);
    if (!name) continue;
    const label = address.country && address.country !== name ? `${name}, ${address.country}` : name;
    if (!places.has(label.toLowerCase())) places.set(label.toLowerCase(), { label, locality: localityOf(address) || name, exact: false, world: true, points: [[lat, lon]] });
  }
  return [...places.values()].slice(0, WORLD_LIMIT);
}

function createGeocoder({ fetchSource = fetch, minGapMs = MIN_REQUEST_GAP_MS } = {}) {
  const cache = new Map();
  let queue = Promise.resolve();
  let lastRequestAt = 0;

  function search(query, scope) {
    const run = queue.then(async () => {
      const wait = lastRequestAt + minGapMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastRequestAt = Date.now();
      const url = new URL(SEARCH_URL);
      url.search = new URLSearchParams({ q: query, format: "jsonv2", addressdetails: "1", ...SCOPES[scope] }).toString();
      const response = await fetchSource(url, {
        headers: { "User-Agent": USER_AGENT, "Accept-Language": "pl" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`Nominatim returned HTTP ${response.status}.`);
      return (scope === "world" ? toWorldPlaces : toPlaces)(await response.json());
    });
    queue = run.catch(() => {});
    return run;
  }

  // The area search keeps Rzeszów on the list and answers fast; the country search finds other cities but is sometimes slow.
  async function inPoland(query, status) {
    const near = await search(query, "area");
    if (near.length && query.includes(",")) return near;
    const known = new Set(near.map((place) => place.label.toLowerCase()));
    const far = await search(query, "country").catch((error) => {
      console.warn("Country search failed:", error.message);
      status.partial = true;
      return [];
    });
    return townFirst(rzeszowFirst([...near, ...far.filter((place) => !known.has(place.label.toLowerCase()))]), query);
  }

  // The address at a point (the planner's "use my location"): street and house number, never a nearby stop or shop.
  const reverseCache = new Map();
  function reverse(lat, lon) {
    lat = Number(lat);
    lon = Number(lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return Promise.reject(Object.assign(new Error("Podaj położenie."), { status: 400 }));
    }
    const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    const cached = reverseCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return Promise.resolve(cached.result);
    const run = queue.then(async () => {
      const wait = lastRequestAt + minGapMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastRequestAt = Date.now();
      const url = new URL(REVERSE_URL);
      // Zoom 18 is the building level, so the answer names the street and house number at the point.
      url.search = new URLSearchParams({ lat: lat.toFixed(5), lon: lon.toFixed(5), format: "jsonv2", addressdetails: "1", zoom: "18", layer: "address" }).toString();
      const response = await fetchSource(url, {
        headers: { "User-Agent": USER_AGENT, "Accept-Language": "pl" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`Nominatim returned HTTP ${response.status}.`);
      const point = [Number(lat.toFixed(5)), Number(lon.toFixed(5))];
      const found = toAddress(await response.json(), point);
      if (found?.exact) return found;
      // Nominatim often answers with only the town (a point in a yard, a car park, a building without an address) or a
      // street without a number. Photon's reverse search returns the nearest addressed buildings: take the closest
      // house number within NEAR_HOUSE_M, so "Locate me" gives "Promykowa 32, Rzeszów" rather than just "Rzeszów".
      try {
        const near = await nearestHouse(lat, lon, point);
        if (near) return near;
      } catch (error) { console.warn("Photon reverse failed:", error.message); }
      return found;
    });
    queue = run.catch(() => {});
    return run.then((result) => {
      if (result) {
        if (reverseCache.size >= CACHE_LIMIT) reverseCache.delete(reverseCache.keys().next().value);
        reverseCache.set(key, { at: Date.now(), result });
      }
      return result;
    });
  }

  async function nearestHouse(lat, lon, point) {
    const url = new URL(PHOTON_REVERSE_URL);
    url.search = new URLSearchParams({ lat: lat.toFixed(5), lon: lon.toFixed(5), limit: "10", radius: String(NEAR_HOUSE_M / 1000), lang: "default" }).toString();
    const response = await fetchSource(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(`Photon returned HTTP ${response.status}.`);
    const features = (await response.json())?.features;
    const best = (Array.isArray(features) ? features : [])
      .map((f) => ({ p: f?.properties || {}, c: f?.geometry?.coordinates }))
      .filter(({ p, c }) => p.housenumber && (p.street || p.name || p.locality || p.district) && Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map((x) => ({ ...x, m: metres(lat, lon, x.c[1], x.c[0]) }))
      .filter((x) => x.m <= NEAR_HOUSE_M)
      .sort((a, b) => a.m - b.m)[0];
    if (!best) return null;
    const road = best.p.street || best.p.locality || best.p.district || best.p.name;
    const locality = best.p.city || best.p.town || best.p.village || best.p.county || "";
    const street = `${road} ${best.p.housenumber}`;
    return { label: locality && locality !== road ? `${street}, ${locality}` : street, locality, exact: true, points: [point] };
  }

  async function geocode(value, { world = false } = {}) {
    const query = normalizeQuery(value);
    const key = `${world ? "world:" : ""}${query.toLowerCase()}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;

    const status = { partial: false };
    let places = await (world ? search(query, "world") : inPoland(query, status));
    let approximate = false;
    const street = query.replace(HOUSE_NUMBER, "");
    if (street !== query && places.some((place) => place.exact)) {
      // A city whose map lacks this house number still has the street, so it stays on the list of options.
      const exact = places.filter((place) => place.exact);
      const covered = new Set(exact.map((place) => place.locality));
      const others = world ? [] : (await search(street, "area")).filter((place) => !covered.has(place.locality));
      places = rzeszowFirst([...exact, ...others]);
    }
    if (!world && !places.length && street !== query) {
      places = await inPoland(street, status);
      approximate = places.length > 0;
    }
    const result = { places, approximate };
    if (status.partial) return result; // a short list must not hide other cities for a whole day
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), result });
    return result;
  }
  geocode.reverse = reverse;
  return geocode;
}

// "Promykowa 32, Rzeszów" from a reverse answer; the point stays where the person is, not on the building's outline.
function metres(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

function toAddress(item, point) {
  const address = item?.address || {};
  const locality = localityOf(address);
  // addr:place ("Osiedle Słocina 12") and small streets Nominatim files under other keys still name the address.
  const road = address.road || address.pedestrian || address.footway || address.path || address.cycleway || address.service || address.residential || address.square || (address.house_number ? address.place || address.neighbourhood || address.quarter || address.suburb : "") || "";
  const street = road ? (address.house_number ? `${road} ${address.house_number}` : road) : "";
  const label = street ? (locality && locality !== road ? `${street}, ${locality}` : street) : locality;
  if (!label) return null;
  return { label, locality, exact: Boolean(street && address.house_number), points: [point] };
}

function fold(value) {
  return String(value).toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "");
}

// Edit distance, for small typos in street names ("Siedmogrodzka" for "Siedmiogrodzka").
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

// The typed word is in the name, or one of its words starts almost like it (one typo in 5+ letters, two in 8+).
function nameMatches(name, word) {
  const folded = fold(name);
  if (folded.includes(word)) return true;
  const allowed = word.length >= 8 ? 2 : word.length >= 5 ? 1 : 0;
  return allowed > 0 && folded.split(/[\s-]+/).some((part) => distance(word, part.slice(0, word.length + 1)) <= allowed || distance(word, part.slice(0, word.length)) <= allowed);
}

const pointOf = (feature) => {
  const [lon, lat] = feature?.geometry?.coordinates || [];
  return Number.isFinite(lat) && Number.isFinite(lon) ? [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6] : null;
};

// Like a map app: the typed words must be in the place itself (a shop, a station, a street or a town), and among those
// that match equally well the one nearer the person comes first. A town named exactly as typed always leads.
const CITY_TYPES = new Set(["city", "town", "village"]);
const AREA_TYPES = new Set(["district", "locality"]);
const KIND_OF_KEY = { railway: "station", public_transport: "station", aeroway: "airport" };
// Places to stay: a hotel picked from the suggestions also fills in its address in the "add a hotel by hand" form.
const LODGING = new Set(["hotel", "hostel", "guest_house", "motel", "apartment", "apartments", "chalet", "camp_site"]);
const ADDRESS_KEYS = new Set(["place", "building", "highway", "boundary", "landuse"]);
const FOREIGN_RADIUS_KM = 100;

function km(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// 0: the text starts with what was typed, 1: every typed word starts a word of it, 2: close enough with a typo, null: no match.
function textMatch(text, words) {
  const folded = fold(text);
  if (folded.startsWith(words.join(" "))) return 0;
  const parts = folded.split(/[\s,.\-/]+/).filter(Boolean);
  if (words.every((word) => parts.some((part) => part.startsWith(word)))) return 1;
  if (words.every((word) => /^\d/.test(word) || nameMatches(text, word))) return 2;
  return null;
}

const distanceRank = (distance) => (distance == null ? 1 : distance < 15 ? 0 : distance < 60 ? 1 : distance < 250 ? 2 : 3);

function toPlaceSuggestions(features, query, near = RZESZOW) {
  const words = fold(query).split(" ").filter(Boolean);
  const textWords = words.filter((word) => !/^\d/.test(word));
  const hasNumber = words.length > textWords.length;
  if (!textWords.length) return [];
  const found = new Map();
  (Array.isArray(features) ? features : []).forEach((feature, index) => {
    const { type, name, street, housenumber: houseNumber, postcode, city, district, county, state, country, countrycode: countryCode, osm_key: osmKey, osm_value: osmValue } = feature.properties || {};
    const point = pointOf(feature);
    const distance = point ? km(near, point) : null;
    const town = city && !` ${fold(name || "")} `.includes(` ${fold(city)} `) ? city : ""; // "Rzeszów Główny" already names its town
    let place = null;
    if (name && (CITY_TYPES.has(type) || (osmKey === "place" && CITY_TYPES.has(osmValue)))) {
      const match = textMatch(name, textWords);
      if (match == null) return;
      const label = country ? `${name}, ${country}` : name;
      const exact = fold(name) === textWords.join(" ");
      // A town is known from afar, so distance counts less for it than for a street.
      place = { label, main: name, sub: [county || state, country].filter(Boolean).join(", "), kind: "city", point, score: exact ? -10 : match + Math.min(distanceRank(distance), 1) * 1.5 };
    } else {
      // Streets and shops abroad only near the city the search is about (for example the destination of a trip).
      if (countryCode && countryCode !== "PL" && !(distance != null && distance <= FOREIGN_RADIUS_KM)) return;
      const isPoi = name && osmKey && !ADDRESS_KEYS.has(osmKey) && type !== "street";
      const roadName = type === "street" ? name : type === "house" && houseNumber ? street : "";
      const road = roadName && type === "house" ? `${roadName} ${houseNumber}` : roadName;
      const poiMatch = isPoi ? textMatch(`${name} ${town}`, textWords) : null;
      if (poiMatch != null) {
        const lodging = osmKey === "tourism" && LODGING.has(osmValue);
        const streetLine = street ? (houseNumber ? `${street} ${houseNumber}` : street) : "";
        const cityLine = [postcode, city].filter(Boolean).join(" ");
        place = { label: town ? `${name}, ${town}` : name, main: name, sub: [streetLine || road, city].filter(Boolean).join(", "), kind: lodging ? "hotel" : KIND_OF_KEY[osmKey] || "poi", point, score: poiMatch + distanceRank(distance) * 1.5 + 0.25 };
        // The place's postal address, for forms that ask for one (a hotel added by hand).
        const address = [streetLine, cityLine, country].filter(Boolean).join(", ");
        if (streetLine) place.address = address;
      } else if (road) {
        const match = textMatch(`${roadName} ${city || ""}`, textWords);
        if (match == null) return;
        const label = city ? `${road}, ${city}` : road;
        const isHouse = type === "house";
        place = { label, main: road, sub: [district && district !== city ? district : "", city].filter(Boolean).join(", "), kind: isHouse ? "address" : "street", point, score: match + distanceRank(distance) * 1.5 + (isHouse === hasNumber ? 0 : 0.5) };
      } else if (name && AREA_TYPES.has(type)) {
        const match = textMatch(name, textWords);
        if (match == null) return;
        place = { label: town ? `${name}, ${town}` : name, main: name, sub: town, kind: "area", point, score: match + distanceRank(distance) * 1.5 + 0.25 };
      }
    }
    if (!place) return;
    place.score += index * 0.01; // the provider's own order settles ties
    const key = place.label.toLowerCase();
    if (!found.has(key) || found.get(key).score > place.score) found.set(key, place);
  });
  return [...found.values()]
    .sort((a, b) => a.score - b.score)
    .slice(0, SUGGEST_LIMIT)
    .map(({ score, ...place }) => place);
}

const RZESZOW = [50.0378, 22.0049];
const nearPoint = (near) => (Array.isArray(near) && near.every(Number.isFinite) && Math.abs(near[0]) <= 90 && Math.abs(near[1]) <= 180 ? near : null);

function createStreetSuggester({ fetchSource = fetch, minGapMs = SUGGEST_GAP_MS } = {}) {
  const cache = new Map();
  let queue = Promise.resolve();
  let lastRequestAt = 0;

  // Suggestions with their map point; `near` biases them to another city (for example the trip's destination).
  async function places(value, near = null) {
    const query = normalizeQuery(value);
    if (query.length < 2) return [];
    const bias = nearPoint(near) || RZESZOW;
    const key = `${bias.map((x) => x.toFixed(2)).join(",")}|${query.toLowerCase()}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.places;

    const run = queue.then(async () => {
      const wait = lastRequestAt + minGapMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastRequestAt = Date.now();
      const url = new URL(SUGGEST_URL);
      url.search = new URLSearchParams({ q: query, limit: "20", lat: String(bias[0]), lon: String(bias[1]), location_bias_scale: "0.5" }).toString();
      // Shops, stations and landmarks ("other") too, not only addresses, as in a map app.
      for (const layer of ["house", "street", "city", "district", "locality", "other"]) url.searchParams.append("layer", layer);
      const response = await fetchSource(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(SUGGEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`Photon returned HTTP ${response.status}.`);
      return toPlaceSuggestions((await response.json()).features, query, bias);
    });
    queue = run.catch(() => {});
    const found = await run;
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), places: found });
    return found;
  }

  async function suggest(value, near = null) {
    return (await places(value, near)).map((place) => place.label);
  }
  suggest.places = places;
  return suggest;
}

module.exports = { createGeocoder, createStreetSuggester, normalizeQuery, toAddress };
