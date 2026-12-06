"use strict";

// Attractions of a city from Wikipedia, in two passes:
//  1. The city's own article: its sections about sights ("Zabytki", "Atrakcje turystyczne", "Architektura",
//     "Sights", "Landmarks", "Tourism"… and their subsections) are read one by one (action=parse&section=N) and every
//     article they link to is a candidate. These are the places the article's editors chose, so they come first.
//  2. Articles with coordinates around the centre (MediaWiki geosearch) that Wikidata calls a sight (museum, church,
//     castle, monument, park…) or listed heritage, to fill the list when the article has few links.
// A candidate is kept when it has coordinates near the city and is not a town, district, station, river or person.
// Each comes with its short description, the first sentences of its text, a picture and its link, and is ranked by how
// much people read it (page views of the last 30 days). Only the city's name and coordinates leave the server.
// Wikipedia text is CC BY-SA 4.0, Wikidata CC0.

const UA = "podavo-voyage/1.0 (city attractions; https://podavo.voyage)";
const LANGS = ["pl", "en"];
const RADII = [2000, 5000, 10000]; // metres; 10 km is the most geosearch allows
const SCAN = 200; // geosearch articles looked at around the centre
const MAX = 80; // attractions returned
const NEAR_KM = 30; // a linked article farther than this from the centre is about another place
const MAX_SECTIONS = 10;
const MAX_LINKS = 200;
const AREA_KM = 6; // a state, enclave or district this close to the centre is a part of the city worth visiting
const MAX_AREAS = 8; // areas shown
const DEEP_AREAS = 3; // areas whose own article is read for its sights

// Section titles about what to see (Polish and English Wikipedia).
const SIGHT_SECTION = /znane miejsc|miejsca|godne uwagi|warte zobaczenia|zabyt|atrakcj|turysty|architektur|warto zobaczy|ciekaw|obiekty|budynk|fontann|pa[łl]ac|zamk|plac|ulic|mosty|wzg[óo]rz|muze|ko[śs]cio[łl]|[śs]wi[ąa]tyni|pomnik|parki|ogrody|place|budowle|sights|attraction|landmark|touris|architecture|places of interest|cityscape|museum|monument|churches|parks|squares|points of interest|notable places|famous places|what to see|buildings|fountains|palaces|bridges|streets/i;
// A whole article about a city's sights, linked from the city article.
const SIGHT_ARTICLE = /^(zabytki|atrakcje turystyczne|architektura|znane miejsca|tourist attractions|landmarks|tourism) (w |in |of )?/i;
const NOT_SIGHT_SECTION = /przypisy|bibliografi|linki|zobacz te[żz]|literatura|references|external|see also|further reading|notes|sources|demografi|gospodark|economy|transport|sport|edukacj|education|polityk|politic|klimat|climate|miasta partnerskie|twin/i;

// Wikidata "instance of" (P31) → kind shown in the app. Direct classes only; a heritage listing (P1435) counts too.
const KINDS = {
  museum: ["Q33506", "Q207694", "Q1007870", "Q2772772", "Q588140", "Q17431399", "Q1060829", "Q16735822", "Q3329412"],
  sacral: ["Q16970", "Q2977", "Q163687", "Q1088552", "Q2031836", "Q34627", "Q44613", "Q108325", "Q32815", "Q120560", "Q56242215", "Q1129743", "Q160742", "Q317557"],
  castle: ["Q23413", "Q16560", "Q1785071", "Q17715832", "Q57821", "Q57831", "Q879050", "Q751876", "Q1802963", "Q57346", "Q3950"],
  monument: ["Q4989906", "Q5003624", "Q179700", "Q483453", "Q575759", "Q1081138", "Q2319498", "Q570116", "Q13217555", "Q170980", "Q4817", "Q162875"],
  park: ["Q22698", "Q1107656", "Q167346", "Q43501", "Q2281788", "Q194195", "Q22746", "Q46169", "Q473972", "Q23397", "Q40080", "Q54050", "Q8502"],
  square: ["Q174782", "Q676050", "Q12511"],
  building: ["Q12518", "Q12280", "Q53060", "Q543654", "Q24354", "Q153562", "Q11303", "Q39715", "Q1440300", "Q839954", "Q41176", "Q7075", "Q483110", "Q1329623", "Q54831", "Q109607", "Q474", "Q173387", "Q82117"],
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([k, list]) => list.map((id) => [id, k])));
// Never a sight, even when the city article links it: places to live in, areas, transport, rivers, schools, people.
const NOT_SIGHT_CLASS = new Set(["Q515", "Q486972", "Q1549591", "Q747074", "Q5119", "Q6256", "Q123705", "Q15284", "Q3957", "Q532", "Q4022",
  "Q55488", "Q1248784", "Q3918", "Q5", "Q1637706", "Q200250", "Q1907114", "Q7930989", "Q484170", "Q262166", "Q2074737", "Q1093829",
  "Q34442", "Q928830", "Q4830453", "Q43229", "Q178561", "Q1190554", "Q10864048", "Q13406463", "Q3624078", "Q2983893", "Q1394476",
  // Whole regions, coasts and ranges ("Bulgarian Black Sea Coast", "Riwiera Makarska"): a pin in their middle is not a
  // place to walk to. Coast, geographic region, historical region, cultural region, peninsula, mountain range, sea, gulf.
  "Q93352", "Q82794", "Q1620908", "Q3502482", "Q34763", "Q46831", "Q165", "Q1322134"]);
// Parts of a city that are worth a visit as a whole and have their own sights: a state or enclave inside the city
// (Watykan in Rome), an old town, a district or quarter. Within AREA_KM of the centre they are shown as "area" and
// their own articles are read one level deeper, so St Peter's or the Vatican Museums come with Watykan.
const AREA_CLASS = new Set(["Q3624078", "Q6256", "Q51576574", "Q133442", "Q5119", "Q2983893", "Q123705", "Q4286337", "Q1394476",
  "Q676050", "Q15661340", "Q2198484", "Q17343829", "Q1307276", "Q9842", "Q1549591"]);
// Coordinate types ({{coord|type:…}}) that are never a sight: towns, districts, stations, schools, events, companies.
const NOT_SIGHT = new Set(["city", "adm1st", "adm2nd", "adm3rd", "country", "railwaystation", "airport", "edu", "event", "pass", "isle"]);

const bad = (message) => Object.assign(new Error(message), { status: 400 });
function km(a, b) {
  const r = (d) => (d * Math.PI) / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
  return 12742 * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2));
}
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const ids = (entity, prop) => (entity?.claims?.[prop] || []).filter((c) => c.rank !== "deprecated").map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean);

// What the article is about, from its Wikidata item; null when it is not a place to visit. `listed`: the city
// article names it among its sights, so anything with a position that is not a town, area, station… counts.
function kindOf(entity, coordType, listed = false) {
  const classes = ids(entity, "P31");
  if (classes.some((id) => NOT_SIGHT_CLASS.has(id))) return null;
  for (const id of classes) if (KIND_OF.has(id)) return KIND_OF.get(id);
  if (ids(entity, "P1435").length) return "heritage";
  if (coordType === "landmark" || listed) return "sight";
  return null;
}
// The first sentences of the article, without the pronunciation and dates in brackets right after the title.
function shortText(extract, max = 700) {
  let t = String(extract || "").replace(/\s+/g, " ").trim().replace(/\s*\([^()]{0,160}\)/, "");
  if (t.length <= max) return t;
  t = t.slice(0, max);
  const end = Math.max(t.lastIndexOf(". "), t.lastIndexOf("! "), t.lastIndexOf("? "));
  return end > 120 ? t.slice(0, end + 1) : t.replace(/\s+\S*$/, "") + "…";
}
// Sections about sights, with their subsections ("4", "4.1", "4.2"), at most MAX_SECTIONS, in article order.
function sightSections(sections) {
  const list = (sections || []).filter((s) => s && s.index !== "" && !/^T-/.test(String(s.index)));
  const roots = list.filter((s) => SIGHT_SECTION.test(s.line || "") && !NOT_SIGHT_SECTION.test(s.line || ""));
  const out = [];
  for (const r of roots) for (const s of list) if ((s.number === r.number || String(s.number).startsWith(r.number + ".")) && !NOT_SIGHT_SECTION.test(s.line || "") && !out.includes(s)) out.push(s);
  return out.slice(0, MAX_SECTIONS);
}

function createAttractions({ fetchSource = fetch } = {}) {
  async function get(url, ms = 12000) {
    const response = await fetchSource(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(ms) });
    if (!response.ok) throw Object.assign(new Error(`Wikipedia odpowiedziała HTTP ${response.status}.`), { status: 502 });
    return response.json();
  }

  const linksOf = async (api, page, section) => {
    const body = await get(api + new URLSearchParams({ action: "parse", page, prop: "links", redirects: "1", ...(section != null ? { section: String(section) } : {}), format: "json", formatversion: "2" })).catch(() => null);
    return (body?.parse?.links || []).filter((l) => l.ns === 0 && l.exists !== false).map((l) => l.title);
  };
  // The city article: where it lies, and the articles linked from its sections about what to see ("Znane miejsca w
  // Rzymie", "Zabytki", "Atrakcje turystyczne", "Sights"…), in the article's order. A link to a whole article about the
  // city's sights ("Zabytki Rzymu", "Atrakcje turystyczne Krakowa") is read too. `all`: every article the city
  // article links to, the fallback when its sights sections give little.
  async function linkedTitles(api, title) {
    const [parsed, where] = await Promise.all([
      get(api + new URLSearchParams({ action: "parse", page: title, prop: "sections", redirects: "1", format: "json", formatversion: "2" })).catch(() => null),
      get(api + new URLSearchParams({ action: "query", titles: title, prop: "coordinates", redirects: "1", format: "json", formatversion: "2" })).catch(() => null),
    ]);
    const page = parsed?.parse?.title || title;
    const c = where?.query?.pages?.[0]?.coordinates?.[0];
    const sections = sightSections(parsed?.parse?.sections);
    const titles = [];
    const add = (list) => { for (const t of list) if (!titles.includes(t) && t !== page) titles.push(t); };
    for (const list of await Promise.all(sections.map((s) => linksOf(api, page, s.index)))) add(list);
    const subs = titles.filter((t) => SIGHT_ARTICLE.test(t)).slice(0, 3);
    for (const list of await Promise.all(subs.map((t) => linksOf(api, t)))) add(list);
    return { page, centre: c ? { lat: c.lat, lon: c.lon } : null, sections: sections.map((s) => s.line), titles: titles.slice(0, MAX_LINKS) };
  }
  // Every article the city article links to that has coordinates (generator=links, all links, not only the first
  // ones alphabetically), with its position. Covers places listed in a navigation box at the foot of the article
  // ("Znane miejsca w Rzymie") or in lists without a section heading of their own.
  async function linkedWithCoords(api, page) {
    const out = [];
    let cont = {};
    for (let round = 0; round < 6; round++) {
      const body = await get(api + new URLSearchParams({ action: "query", generator: "links", titles: page, gplnamespace: "0", gpllimit: "max", prop: "coordinates", colimit: "max", coprimary: "primary", redirects: "1", format: "json", formatversion: "2", ...cont })).catch(() => null);
      for (const p of body?.query?.pages || []) if (p.coordinates?.[0] && !p.missing) out.push({ title: p.title, lat: p.coordinates[0].lat, lon: p.coordinates[0].lon });
      if (!body?.continue) break;
      cont = body.continue;
    }
    return out;
  }

  async function list({ name = "", title = "", lat, lon, radius = 10000, lang = "pl" }) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw bad("Podaj współrzędne miasta.");
    if (!LANGS.includes(lang)) lang = "pl";
    radius = RADII.includes(radius) ? radius : 10000;
    title = String(title || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const api = `https://${lang}.wikipedia.org/w/api.php?`;
    let centre = { lat, lon };
    const info = { prop: "coordinates|pageprops|description|pageimages|pageviews", ppprop: "wikibase_item|disambiguation", piprop: "thumbnail", pithumbsize: "480", pilimit: "50", colimit: "50", pvipdays: "30", format: "json", formatversion: "2" };

    // 1. Articles linked from the city article's sights sections.
    const linked = title ? await linkedTitles(api, title) : { titles: [], sections: [] };
    // The trip may point at the airport ("Rzym Fiumicino"): the city article's own position is the centre then.
    if (linked.centre && km(centre, linked.centre) <= 60) centre = linked.centre;
    // Every place the city article links to that lies in the city, checked strictly with Wikidata below.
    const placed = title ? (await linkedWithCoords(api, linked.page || title)).filter((x) => km(centre, x) <= NEAR_KM && !linked.titles.includes(x.title)) : [];
    linked.all = placed.map((x) => x.title).slice(0, 400);
    const pages = new Map(); // pageid → { p, listed, type }
    const titled = async (list, listed, within = "") => {
      for (const part of await Promise.all(chunks(list, 50).map((group) => get(api + new URLSearchParams({ action: "query", titles: group.join("|"), redirects: "1", ...info })).catch(() => null)))) {
        for (const p of part?.query?.pages || []) {
          const c = p.coordinates?.[0];
          if (!p.pageid || p.missing || !c || (p.pageprops && "disambiguation" in p.pageprops) || km(centre, c) > NEAR_KM) continue;
          const had = pages.get(p.pageid);
          if (!had) pages.set(p.pageid, { p, lat: c.lat, lon: c.lon, type: String(c.type || "").toLowerCase(), listed, within });
          else if (within && !had.within) Object.assign(had, { within, listed: true });
        }
      }
    };
    await titled(linked.titles, true);
    await titled(linked.all, false);

    // 2. Articles around the centre.
    const near = await get(api + new URLSearchParams({ action: "query", list: "geosearch", gscoord: `${centre.lat.toFixed(4)}|${centre.lon.toFixed(4)}`, gsradius: String(radius), gslimit: String(SCAN), gsprop: "type", format: "json", formatversion: "2" })).catch((e) => (pages.size ? null : Promise.reject(e)));
    const found = (near?.query?.geosearch || []).filter((g) => g.ns === 0 && !pages.has(g.pageid) && !NOT_SIGHT.has(String(g.type || "").toLowerCase()));
    for (const part of await Promise.all(chunks(found, 50).map((group) => get(api + new URLSearchParams({ action: "query", pageids: group.map((g) => g.pageid).join("|"), ...info })).catch(() => null)))) {
      for (const p of part?.query?.pages || []) {
        const g = found.find((x) => x.pageid === p.pageid);
        if (!g || p.missing || (p.pageprops && "disambiguation" in p.pageprops)) continue;
        pages.set(p.pageid, { p, lat: g.lat, lon: g.lon, type: String(g.type || "").toLowerCase(), listed: false });
      }
    }
    if (!pages.size) return { city: name, title, lang, radius, centre, attractions: [], sections: linked.sections, sources: [] };

    const entities = {};
    const loadEntities = async () => {
      const qids = [...new Set([...pages.values()].map((x) => x.p.pageprops?.wikibase_item).filter((q) => /^Q\d+$/.test(q || "") && !(q in entities)))];
      for (const part of await Promise.all(chunks(qids, 25).map((group) => get("https://www.wikidata.org/w/api.php?" + new URLSearchParams({ action: "wbgetentities", ids: group.join("|"), props: "claims", format: "json" }), 20000).catch(() => null))))
        Object.assign(entities, part?.entities || {});
    };
    await loadEntities();
    const views = (p) => Object.values(p.pageviews || {}).reduce((s, v) => s + (Number(v) || 0), 0);

    // 3. Parts of the city with sights of their own (Watykan in Rome): shown as an area, and their articles are read
    // like the city's, one level deeper, so their places come too.
    const self = linked.page || title;
    const isArea = (x) => x.p.title !== self && km(centre, x) <= AREA_KM && ids(entities[x.p.pageprops?.wikibase_item], "P31").some((id) => AREA_CLASS.has(id));
    const areas = [...pages.values()].filter(isArea).sort((a, b) => (b.listed - a.listed) || views(b.p) - views(a.p)).slice(0, MAX_AREAS);
    for (const area of areas.slice(0, DEEP_AREAS)) {
      const inner = await linkedTitles(api, area.p.title).catch(() => ({ titles: [] }));
      let list = inner.titles;
      if (list.length < 15) list = [...list, ...(await linkedWithCoords(api, area.p.title)).filter((x) => km(area, x) <= 3 && !list.includes(x.title)).map((x) => x.title)];
      await titled(list.filter((t) => t !== self).slice(0, 150), true, area.p.title);
    }
    await loadEntities();
    const areaSet = new Set(areas);

    const all = [...pages.values()];
    const rank = (a) => (a.kind === "area" || (a.listed && !a.within) ? 2 : a.within ? 1 : 0);
    const kept = all
      .map((x) => ({ ...x, kind: areaSet.has(x) ? "area" : NOT_SIGHT.has(x.type) || isArea(x) ? null : kindOf(entities[x.p.pageprops?.wikibase_item], x.type, x.listed) }))
      .filter((x) => x.kind)
      .map(({ p, lat: la, lon: lo, kind, listed, within }) => ({
        id: `${lang}:${p.pageid}`, title: p.title, description: p.description || "", kind, listed, ...(within ? { within } : {}),
        lat: +(+la).toFixed(5), lon: +(+lo).toFixed(5), km: +km(centre, { lat: la, lon: lo }).toFixed(2), views: views(p),
        image: p.thumbnail?.source || null,
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(p.title).replace(/ /g, "_"))}`,
        wikidata: p.pageprops?.wikibase_item || null,
      }))
      // The city article's own picks and its areas first, then places inside those areas, then the rest; each group by
      // how much it is read.
      .sort((a, b) => rank(b) - rank(a) || b.views - a.views || a.km - b.km)
      .slice(0, MAX);

    // Where each place is: the district or town Wikidata puts it in (P131), e.g. "Rione Monti", "Watykan".
    const areaIds = [...new Set(kept.map((a) => ids(entities[a.wikidata], "P131")[0]).filter(Boolean))];
    const areaNames = new Map();
    for (const part of await Promise.all(chunks(areaIds, 50).map((group) => get("https://www.wikidata.org/w/api.php?" + new URLSearchParams({ action: "wbgetentities", ids: group.join("|"), props: "labels", languages: `${lang}|en`, format: "json" })).catch(() => null))))
      for (const [id, e] of Object.entries(part?.entities || {})) { const l = e.labels?.[lang]?.value || e.labels?.en?.value; if (l) areaNames.set(id, l); }
    for (const a of kept) { const area = a.within || areaNames.get(ids(entities[a.wikidata], "P131")[0]); if (area && area !== title && area !== linked.page && area !== a.title) a.area = area; }

    // The opening sentences of each kept article (TextExtracts gives at most 20 intros a request).
    const texts = new Map();
    for (const part of await Promise.all(chunks(kept, 20).map((group) => get(api + new URLSearchParams({
      action: "query", pageids: group.map((a) => a.id.split(":")[1]).join("|"), prop: "extracts", exintro: "1", explaintext: "1", exsentences: "5", exlimit: "20", format: "json", formatversion: "2",
    })).catch(() => null)))) for (const p of part?.query?.pages || []) texts.set(`${lang}:${p.pageid}`, shortText(p.extract));
    for (const a of kept) a.extract = texts.get(a.id) || "";

    return {
      city: name, title: linked.page || title, lang, radius, centre, attractions: kept, sections: linked.sections,
      sources: [{ name: "Wikipedia", url: `https://${lang}.wikipedia.org`, license: "CC BY-SA 4.0" }, { name: "Wikidata", url: "https://www.wikidata.org", license: "CC0" }],
      fetchedAt: new Date().toISOString(),
    };
  }
  // Attractions of the whole country the city is in, for day trips: UNESCO World Heritage sites, national parks and
  // tourist attractions that Wikidata knows with a position, the best known first (number of Wikipedia languages),
  // each with its distance from the city centre. The country comes from the city's Wikidata item (P17).
  async function country({ title = "", lat, lon, lang = "pl" }) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw bad("Podaj współrzędne miasta.");
    if (!LANGS.includes(lang)) lang = "pl";
    title = String(title || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!title) throw bad("Podaj nazwę miasta.");
    const api = `https://${lang}.wikipedia.org/w/api.php?`, centre = { lat, lon };
    const page = (await get(api + new URLSearchParams({ action: "query", titles: title, prop: "pageprops", ppprop: "wikibase_item", redirects: "1", format: "json", formatversion: "2" })))?.query?.pages?.[0];
    const cityQ = page?.pageprops?.wikibase_item;
    if (!/^Q\d+$/.test(cityQ || "")) return { title, lang, centre, country: null, attractions: [] };
    const city = (await get("https://www.wikidata.org/w/api.php?" + new URLSearchParams({ action: "wbgetentities", ids: cityQ, props: "claims", format: "json" })))?.entities?.[cityQ];
    const countryQ = ids(city, "P17")[0];
    if (!/^Q\d+$/.test(countryQ || "")) return { title, lang, centre, country: null, attractions: [] };
    const query = `SELECT ?item ?itemLabel ?itemDescription ?coord ?links ?article ?image ?class ?countryLabel WHERE {
  { ?item wdt:P1435 wd:Q9259 } UNION { ?item wdt:P31 wd:Q46169 } UNION { ?item wdt:P31 wd:Q570116 } UNION { ?item wdt:P31 wd:Q2065736 } UNION { ?item wdt:P31 wd:Q33506 . ?item wikibase:sitelinks ?m . FILTER(?m > 40) }
  ?item wdt:P17 wd:${countryQ}; wdt:P625 ?coord; wikibase:sitelinks ?links .
  FILTER(?links >= 12)
  OPTIONAL { ?item wdt:P31 ?class }
  OPTIONAL { ?item wdt:P18 ?image }
  OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://${lang}.wikipedia.org/> }
  wd:${countryQ} rdfs:label ?countryLabel . FILTER(LANG(?countryLabel) = "${lang}")
  SERVICE wikibase:label { bd:serviceParam wikibase:language "${lang},en". }
} ORDER BY DESC(?links) LIMIT 400`;
    const body = await get("https://query.wikidata.org/sparql?" + new URLSearchParams({ query, format: "json" }), 30000);
    const seen = new Map();
    let countryName = "";
    for (const b of body?.results?.bindings || []) {
      const q = String(b.item?.value || "").split("/").pop(), m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord?.value || "");
      countryName ||= b.countryLabel?.value || "";
      if (!m || !/^Q\d+$/.test(q)) continue;
      const cls = String(b.class?.value || "").split("/").pop();
      const had = seen.get(q);
      if (had) { if (!had.kind && KIND_OF.has(cls)) had.kind = KIND_OF.get(cls); continue; }
      const label = b.itemLabel?.value || "";
      if (!label || label === q) continue;
      const at = { lat: +m[2], lon: +m[1] };
      seen.set(q, {
        id: `wd:${q}`, wikidata: q, title: label, description: b.itemDescription?.value || "", kind: KIND_OF.get(cls) || null,
        lat: +at.lat.toFixed(5), lon: +at.lon.toFixed(5), km: +km(centre, at).toFixed(1), links: Number(b.links?.value) || 0,
        url: b.article?.value || `https://www.wikidata.org/wiki/${q}`,
        image: b.image?.value ? b.image.value.replace(/^http:/, "https:") + "?width=320" : null,
      });
    }
    const attractions = [...seen.values()].filter((a) => a.km > 2).slice(0, 120).map((a) => ({ ...a, kind: a.kind || "heritage" }));
    return {
      title, lang, centre, country: countryName || null, attractions,
      sources: [{ name: "Wikidata", url: "https://www.wikidata.org", license: "CC0" }, { name: "Wikipedia", url: `https://${lang}.wikipedia.org`, license: "CC BY-SA 4.0" }],
      fetchedAt: new Date().toISOString(),
    };
  }
  return { list, country, version: VERSION };
}

// Bumped whenever the way attractions are found changes, so cached lists from before are not served.
const VERSION = 4;

module.exports = { VERSION, createAttractions, kindOf, shortText, sightSections, KINDS };
