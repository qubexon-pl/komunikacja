// Builds assets/app.world.json, the country shapes of the trip map on Podróże (assets/app.worldmap.js).
//
//   npm i --no-save world-atlas@2 i18n-iso-countries@7 && node scripts/build-world-map.mjs
//
// Source: Natural Earth 1:50m (public domain) as packaged by world-atlas (ISC). The two packages are needed only here;
// the app ships the finished file and never asks another server for a map.
// Output: { w, h, k, lon, lat, c: [[code, own, path], …] } - one path per country in k units per degree, x from `lon`
// eastwards, y from `lat` southwards (plain longitude/latitude, so a point is looked up in the same shapes).
// own: 1 for a country, 0 for a dependent territory (Greenland, Hong Kong …), which is not counted in "% of the world".
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const atlas = require('world-atlas/countries-50m.json'), iso = require('i18n-iso-countries/codes.json');
const K = 20, LON = -180, LAT = 84, SOUTH = -57;
const TOLERANCE = 0.07; // degrees: about a quarter of a pixel on a 1100 px wide map
const MIN_SIZE = 0.35; // islands smaller than this (degrees across) are dropped, unless they are the country's largest part
const TERRITORIES = new Set('AX AS AI AW BM IO KY CW CK FK FO PF TF GL GU GG HM HK IM JE MO MS NC NU NF MP PN PR BL SH MF PM GS SX TC VG VI WF GI'.split(' '));
// Shapes without an ISO number, and the parts Natural Earth draws on their own, go to the country they belong to.
const NAMED = { Somaliland: 'SO', Kosovo: 'XK', 'N. Cyprus': 'CY', 'Siachen Glacier': 'IN' };
const alpha2 = new Map(iso.map(([a2, , num]) => [num, a2]));

const { scale, translate } = atlas.transform;
const arcs = atlas.arcs.map((arc) => { let x = 0, y = 0; return arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]); });
// Douglas-Peucker on every shared border once, so neighbours still meet without gaps.
function simplify(points) {
  if (points.length < 3) return points;
  const closed = points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1];
  const keep = new Uint8Array(points.length); keep[0] = keep[points.length - 1] = 1;
  const todo = [];
  if (closed) { let far = 0, best = -1; points.forEach((p, i) => { const d = Math.hypot(p[0] - points[0][0], p[1] - points[0][1]); if (d > best) { best = d; far = i; } }); keep[far] = 1; todo.push([0, far], [far, points.length - 1]); } else todo.push([0, points.length - 1]);
  while (todo.length) {
    const [a, b] = todo.pop(), [ax, ay] = points[a], dx = points[b][0] - ax, dy = points[b][1] - ay, len = Math.hypot(dx, dy) || 1;
    let far = -1, best = TOLERANCE;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((points[i][0] - ax) * dy - (points[i][1] - ay) * dx) / len; if (d > best) { best = d; far = i; } }
    if (far > 0) { keep[far] = 1; todo.push([a, far], [far, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
const simple = arcs.map(simplify);
const ring = (ids, from) => ids.flatMap((id, n) => { const line = id < 0 ? [...from[~id]].reverse() : from[id]; return n ? line.slice(1) : line; });
const size = (points) => { const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]); return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)); };

const countries = new Map();
for (const g of atlas.objects.countries.geometries) {
  const code = NAMED[g.properties.name] || alpha2.get(g.id);
  if (!code || code === 'AQ') continue;
  for (const polygon of g.type === 'Polygon' ? [g.arcs] : g.arcs) {
    const outer = ring(polygon[0], arcs);
    // Crimea is Ukraine.
    const crimea = code === 'RU' && outer.every(([x, y]) => x > 32 && x < 37 && y > 44 && y < 46.5);
    const to = crimea ? 'UA' : code;
    if (!countries.has(to)) countries.set(to, []);
    countries.get(to).push({ polygon, size: size(outer) });
  }
}
// Russia and Fiji cross the 180th meridian: the outline is followed past it, then cut there, and the part beyond goes to
// the other edge of the map (otherwise its edges run across the whole world).
function cut(points, keep) {
  return points.flatMap((p, i) => {
    const q = points[(i + points.length - 1) % points.length], out = [];
    if (keep(p[0]) !== keep(q[0])) out.push([180, q[1] + (p[1] - q[1]) * (180 - q[0]) / (p[0] - q[0])]);
    if (keep(p[0])) out.push(p);
    return out;
  });
}
function sheets(points) {
  let turn = 0;
  const open = points.map(([x, y], i) => { if (i) { const d = x - points[i - 1][0]; if (d > 180) turn -= 360; else if (d < -180) turn += 360; } return [x + turn, y]; });
  const least = Math.min(...open.map((p) => p[0])), line = least < -180.001 ? open.map(([x, y]) => [x + 360, y]) : open;
  if (Math.max(...line.map((p) => p[0])) <= 180.001) return [line];
  return [cut(line.slice(0, -1), (x) => x <= 180), cut(line.slice(0, -1), (x) => x > 180).map(([x, y]) => [x - 360, y])].filter((l) => l.length > 2).map((l) => [...l, l[0]]);
}
function path(ids, whole) {
  const draw = (line) => line.map(([x, y]) => [Math.round((x - LON) * K), Math.round((LAT - y) * K)]).filter((p, i, all) => !i || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
  const paths = (from) => sheets(ring(ids, from)).map(draw).filter((l) => l.length > 3);
  let lines = paths(simple); if (!lines.length) lines = paths(arcs); // a tiny country keeps its real outline
  if (!lines.length) { const [[x, y]] = draw(ring(ids, arcs)); return whole ? `M${x - 1} ${y}l1 -1 1 1 -1 1z` : ''; } // Vatican, Monaco: a point
  return lines.map((points) => {
    let [x, y] = points[0];
    return `M${x} ${y}l${points.slice(1, -1).map(([px, py]) => { const s = `${px - x} ${py - y}`; x = px; y = py; return s; }).join(' ')}z`;
  }).join('');
}
const list = [...countries].sort(([a], [b]) => a.localeCompare(b)).map(([code, parts]) => {
  const largest = Math.max(...parts.map((p) => p.size));
  return [code, TERRITORIES.has(code) ? 0 : 1, parts.filter((p) => p.size >= MIN_SIZE || p.size === largest).flatMap((p) => p.polygon.map((ids, i) => path(ids, i === 0 && p.size === largest))).join('')];
}).filter((c) => c[2]);
const file = join(dirname(fileURLToPath(import.meta.url)), '../assets/app.world.json');
writeFileSync(file, `{"w":${360 * K},"h":${(LAT - SOUTH) * K},"k":${K},"lon":${LON},"lat":${LAT},"c":[\n${list.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
console.log(`${list.length} shapes, ${list.filter((c) => c[1]).length} countries`);
