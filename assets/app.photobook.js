"use strict";
/* Fotoksiążka (photo book editor, desktop from 1024 px). Opened from a trip ("Fotoksiążka").
   Left: the pages (thumbnails; add, move up/down, delete). Centre: a two-page spread preview; a photo goes into a
   frame by dragging it from the strip below, or with the keyboard: choose a frame, then press a photo. Right: the
   page (kind, layout, caption) and the book (format, bleed, safe margin, export resolution).
   Page kinds: photos (1, 2, 3 or 4 photos, or a photo with text), the destination illustration, the visited places
   (descriptions from the sightseeing plan) and a journey map (schematic: points and lines, no map tiles).
   Export: a print-ready PDF — every page is drawn on a canvas at the chosen resolution, with the bleed around the trim
   size; the PDF sets MediaBox = BleedBox (trim + bleed) and TrimBox. Photos are cropped to their frames (cover), and
   photos below the minimum resolution are listed after the export. No new dependencies: the PDF is written here.
   The book is kept on this device (localStorage, one per trip). Photos come from TripPhotos (app.photos.js). */
(function(root){
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PL = (pl) => pl;

  /* ---------- pure parts (tested) ---------- */
  // Trim sizes in millimetres. The print provider's own page size can be typed in ("Własny").
  const FORMATS = {
    a4l: { w: 297, h: 210, pl: 'A4 poziomo (297 × 210 mm)', en: 'A4 landscape (297 × 210 mm)' },
    a4p: { w: 210, h: 297, pl: 'A4 pionowo (210 × 297 mm)', en: 'A4 portrait (210 × 297 mm)' },
    sq21: { w: 210, h: 210, pl: 'Kwadrat 21 × 21 cm', en: 'Square 21 × 21 cm' },
    sq30: { w: 300, h: 300, pl: 'Kwadrat 30 × 30 cm', en: 'Square 30 × 30 cm' },
  };
  const LAYOUTS = { one: 1, two: 2, three: 3, four: 4, text: 1 };
  const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  // The book's print settings, checked: size in mm, bleed 0–10 mm, safe margin 0–30 mm, 150–600 dpi, minimum 100–400 dpi.
  function settings(b){
    const f = FORMATS[b && b.format] || null;
    const w = f ? f.w : clamp(b && b.w, 90, 500, 297), h = f ? f.h : clamp(b && b.h, 90, 500, 210);
    return { format: f ? b.format : 'custom', w, h, bleed: clamp(b && b.bleed, 0, 10, 3), safe: clamp(b && b.safe, 0, 30, 10), dpi: clamp(b && b.dpi, 150, 600, 300), minDpi: clamp(b && b.minDpi, 100, 400, 200) };
  }
  // Frames of a layout in millimetres from the trim's top-left corner, inside the safe margin. A caption takes a strip
  // at the bottom of the safe area. "text" is one photo over the upper 62 % with room for a longer text under it.
  function frames(layout, s, caption){
    const g = 4, x0 = s.safe, y0 = s.safe, W = s.w - 2 * s.safe, Hall = s.h - 2 * s.safe;
    const H = layout === 'text' ? Hall * 0.62 : caption ? Hall - Math.max(10, Hall * 0.1) : Hall;
    const R = (x, y, w, h) => ({ x: +(x0 + x).toFixed(2), y: +(y0 + y).toFixed(2), w: +w.toFixed(2), h: +h.toFixed(2) });
    const wide = W >= H;
    switch(layout){
      case 'two': return wide ? [R(0, 0, (W - g) / 2, H), R((W + g) / 2, 0, (W - g) / 2, H)] : [R(0, 0, W, (H - g) / 2), R(0, (H + g) / 2, W, (H - g) / 2)];
      case 'three': return wide ? [R(0, 0, W * 0.6 - g / 2, H), R(W * 0.6 + g / 2, 0, W * 0.4 - g / 2, (H - g) / 2), R(W * 0.6 + g / 2, (H + g) / 2, W * 0.4 - g / 2, (H - g) / 2)]
        : [R(0, 0, W, H * 0.6 - g / 2), R(0, H * 0.6 + g / 2, (W - g) / 2, H * 0.4 - g / 2), R((W + g) / 2, H * 0.6 + g / 2, (W - g) / 2, H * 0.4 - g / 2)];
      case 'four': return [R(0, 0, (W - g) / 2, (H - g) / 2), R((W + g) / 2, 0, (W - g) / 2, (H - g) / 2), R(0, (H + g) / 2, (W - g) / 2, (H - g) / 2), R((W + g) / 2, (H + g) / 2, (W - g) / 2, (H - g) / 2)];
      default: return [R(0, 0, W, H)];
    }
  }
  // "Cover" crop: the part of the photo (in its own pixels) that fills a frame of the given shape, centred.
  function cover(iw, ih, fw, fh){
    const r = fw / fh;
    if(iw / ih > r){ const w = ih * r; return { sx: (iw - w) / 2, sy: 0, sw: w, sh: ih }; }
    const h = iw / r; return { sx: 0, sy: (ih - h) / 2, sw: iw, sh: h };
  }
  // The photo's resolution on paper: pixels of the cropped part per inch of the frame.
  function effDpi(iw, ih, fwMm, fhMm){ const c = cover(iw, ih, fwMm, fhMm); return Math.round(Math.min(c.sw / (fwMm / 25.4), c.sh / (fhMm / 25.4))); }
  const MM_PT = 72 / 25.4;
  // A PDF with one full-page JPEG per page. pages: [{ jpeg: Uint8Array, px: [w, h], trim: [wMm, hMm], bleed: mm }].
  // Returns the parts of the file (strings and byte arrays) for a Blob.
  function pdfParts(pages){
    const enc = (s) => { const a = new Uint8Array(s.length); for(let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    const parts = [], offs = []; let pos = 0;
    const put = (x) => { const b = typeof x === 'string' ? enc(x) : x; parts.push(b); pos += b.length; };
    const n = pages.length, kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
    put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const obj = (id, body) => { offs[id] = pos; put(`${id} 0 obj\n`); body(); put('\nendobj\n'); };
    obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => put(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
    pages.forEach((p, i) => {
      const id = 3 + i * 3, b = p.bleed * MM_PT, W = (p.trim[0] * MM_PT + 2 * b), H = (p.trim[1] * MM_PT + 2 * b), f = (v) => +v.toFixed(2);
      const draw = `q ${f(W)} 0 0 ${f(H)} 0 0 cm /Im${i} Do Q`;
      obj(id, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /BleedBox [0 0 ${f(W)} ${f(H)}] /TrimBox [${f(b)} ${f(b)} ${f(W - b)} ${f(H - b)}] /Resources << /XObject << /Im${i} ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`));
      obj(id + 1, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
      obj(id + 2, () => { put(`<< /Type /XObject /Subtype /Image /Width ${p.px[0]} /Height ${p.px[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`); put(p.jpeg); put('\nendstream'); });
    });
    const total = 3 + n * 3, xref = pos;
    let x = `xref\n0 ${total}\n0000000000 65535 f \n`; for(let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
    put(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return parts;
  }
  // A new book: cover (title + first photo), the destination illustration when there is one, then photos four to a
  // page in the order they were taken, the visited places and the map when the trip has them.
  function newBook(photos, { title = '', art = false, places = 0, map = false } = {}){
    const keys = photos.map(p => p.key), pages = [{ kind: 'cover', layout: 'one', slots: keys.slice(0, 1), caption: title }];
    if(art) pages.push({ kind: 'art', layout: 'one', slots: [], caption: '' });
    for(let i = 1; i < keys.length; i += 4) pages.push({ kind: 'photos', layout: keys.length - i >= 4 ? 'four' : ['one', 'one', 'two', 'three'][keys.length - i], slots: keys.slice(i, i + 4), caption: '' });
    if(places) pages.push({ kind: 'places', layout: 'one', slots: [], caption: '' });
    if(map) pages.push({ kind: 'map', layout: 'one', slots: [], caption: '' });
    return { v: 1, format: 'a4l', bleed: 3, safe: 10, dpi: 300, minDpi: 200, pages };
  }
  // Spreads as a printed book shows them: the cover alone, then pages two by two.
  function spreads(n){ const out = n ? [[0]] : []; for(let i = 1; i < n; i += 2) out.push(i + 1 < n ? [i, i + 1] : [i]); return out; }

  /* ---------- the editor ---------- */
  const B = { host: null, ctx: null, book: null, photos: [], urls: new Map(), page: 0, slot: -1, t: PL, busy: '', warn: [], before: null };
  const t = (pl, en) => B.t(pl, en);
  const KEY = (tid) => 'podavo.book.' + tid;
  const TP = () => root.TripPhotos;
  const save = () => { try{ localStorage.setItem(KEY(B.ctx.tid), JSON.stringify(B.book)); }catch(e){ console.warn('photo book', e); } };
  const byKey = (k) => B.photos.find(p => p.key === k);
  const S = () => settings(B.book);

  async function open(ctx){
    B.ctx = ctx; B.t = ctx.t || PL; B.page = 0; B.slot = -1; B.warn = []; B.before = document.activeElement;
    if(!B.host){
      const el = document.createElement('div'); el.className = 'pb-layer'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
      el.addEventListener('click', onClick); el.addEventListener('change', onChange); el.addEventListener('input', onInput);
      el.addEventListener('dragstart', onDragStart); el.addEventListener('dragover', (e) => { if(e.target.closest('[data-pb-frame]')){ e.preventDefault(); e.target.closest('[data-pb-frame]').classList.add('over'); } });
      el.addEventListener('dragleave', (e) => e.target.closest('[data-pb-frame]')?.classList.remove('over'));
      el.addEventListener('drop', onDrop);
      el.addEventListener('keydown', (e) => { if(e.key === 'Escape' && !B.busy){ e.preventDefault(); close(); } });
      B.host = el;
    }
    B.host.setAttribute('aria-label', t('Fotoksiążka', 'Photo book'));
    document.body.appendChild(B.host); document.documentElement.classList.add('pb-open');
    B.photos = []; B.book = null; paint();
    let lib = null; try{ lib = TP() && TP().library ? await TP().library({}) : null; }catch(e){ lib = null; }
    B.photos = ((lib && lib.photos) || []).filter(p => p.tripId === ctx.tid).sort((a, b) => String(a.takenAt).localeCompare(String(b.takenAt)));
    let stored = null; try{ stored = JSON.parse(localStorage.getItem(KEY(ctx.tid)) || 'null'); }catch(e){ stored = null; }
    B.book = stored && Array.isArray(stored.pages) && stored.pages.length ? stored : newBook(B.photos, { title: ctx.title, art: !!ctx.art, places: (ctx.places || []).length, map: !!mapPoints().length });
    paint(); B.host.querySelector('[data-pb-close]')?.focus({ preventScroll: true });
  }
  function close(){
    if(!B.host || !B.host.isConnected) return;
    B.host.remove(); document.documentElement.classList.remove('pb-open');
    B.before && B.before.isConnected && B.before.focus && B.before.focus({ preventScroll: true });
  }

  // Small pictures for the editor (the same previews as the gallery); whole photos only for the export.
  function thumb(img){
    const p = byKey(img.dataset.pbImg); if(!p) return;
    if(B.urls.has(p.key)){ img.src = B.urls.get(p.key); return; }
    TP().tileUrl(p).then(u => { if(u){ B.urls.set(p.key, u); img.src = u; } }).catch(() => {});
  }
  const pageName = (pg, i) => i === 0 ? t('Okładka', 'Cover') : { art: t('Ilustracja', 'Illustration'), places: t('Odwiedzone miejsca', 'Visited places'), map: t('Mapa podróży', 'Journey map') }[pg.kind] || t(`Strona ${i}`, `Page ${i}`);
  // One page of the preview, drawn in % of the trim size, with the bleed shown as a band around it.
  function pageHtml(pg, i, small){
    const s = S(), pct = (v, of) => (100 * v / of).toFixed(3) + '%';
    let inner = '';
    if(pg.kind === 'art') inner = B.ctx.art ? `<img class="pb-art" src="${esc(B.ctx.art)}" alt="">` + `<p class="pb-cap pb-cap-title">${esc(pg.caption || (B.ctx.dest && B.ctx.dest.label) || B.ctx.title || '')}</p>` : `<p class="pb-empty">${t('Brak ilustracji dla tego miejsca.', 'No illustration for this place.')}</p>`;
    else if(pg.kind === 'places') inner = `<div class="pb-places" style="left:${pct(s.safe, s.w)};top:${pct(s.safe, s.h)};right:${pct(s.safe, s.w)};bottom:${pct(s.safe, s.h)}"><b>${esc(pg.caption || t('Odwiedzone miejsca', 'Visited places'))}</b><ol>${(B.ctx.places || []).slice(0, 14).map(p => `<li><span>${esc(p.name)}</span>${p.desc ? `<small>${esc(p.desc)}</small>` : ''}</li>`).join('')}</ol></div>`;
    else if(pg.kind === 'map') inner = `<div class="pb-mapbox" style="left:${pct(s.safe, s.w)};top:${pct(s.safe, s.h)};right:${pct(s.safe, s.w)};bottom:${pct(s.safe, s.h)}">${mapSvg(s.w - 2 * s.safe, s.h - 2 * s.safe, pg.caption)}</div>`;
    else {
      const fr = frames(pg.kind === 'cover' ? 'one' : pg.layout, s, !!pg.caption);
      inner = fr.map((f, k) => { const key = (pg.slots || [])[k], on = !small && B.page === i && B.slot === k;
        const tag = small ? 'span' : 'button';
        return `<${tag} ${small ? '' : 'type="button"'} class="pb-frame${on ? ' sel' : ''}${key ? '' : ' empty'}" ${small ? '' : `data-pb-frame="${i}:${k}" aria-pressed="${on}" aria-label="${esc(t(`Ramka ${k + 1} na: ${pageName(pg, i)}`, `Frame ${k + 1} on ${pageName(pg, i)}`) + (key ? '' : ' — ' + t('pusta', 'empty')))}"`} style="left:${pct(f.x, s.w)};top:${pct(f.y, s.h)};width:${pct(f.w, s.w)};height:${pct(f.h, s.h)}">`
          + (key && byKey(key) ? `<img data-pb-img="${esc(key)}" alt="" draggable="false">` : small ? '' : `<i class="fa-regular fa-image" aria-hidden="true"></i>`) + `</${tag}>`; }).join('');
      if(pg.caption){ const fy = pg.kind === 'cover' || pg.layout !== 'text' ? fr[fr.length - 1].y + Math.max(...fr.map(f => f.h)) : fr[0].y + fr[0].h; inner += `<p class="pb-cap${pg.kind === 'cover' ? ' pb-cap-title' : ''}" style="left:${pct(s.safe, s.w)};right:${pct(s.safe, s.w)};top:${pct(pg.layout === 'text' && pg.kind !== 'cover' ? fy + 4 : fy + 2, s.h)}">${esc(pg.caption)}</p>`; }
    }
    const box = `aspect-ratio:${s.w} / ${s.h}; --pb-r:${(s.w / s.h).toFixed(4)}`;
    return `<div class="pb-page${small ? ' sm' : ''}${pg.kind === 'cover' ? ' cover' : ''}" style="${box}">${small ? '' : `<span class="pb-safe" style="inset:${pct(s.safe, s.h)} ${pct(s.safe, s.w)}" aria-hidden="true"></span>`}${inner}</div>`;
  }
  // Journey map: home, the destination and the sightseeing places that have a position, as points on a plain
  // background (no map tiles, which are not ours to print). Coordinates → box with an equirectangular projection.
  function mapPoints(){
    const c = B.ctx || {}, pts = [];
    if(c.home && c.home.lat != null) pts.push({ lat: +c.home.lat, lon: +c.home.lon, name: c.home.label || t('Dom', 'Home'), kind: 'home' });
    if(c.dest && c.dest.lat != null) pts.push({ lat: +c.dest.lat, lon: +c.dest.lon, name: c.dest.label || '', kind: 'dest' });
    for(const p of c.places || []) if(p.lat != null && p.lon != null) pts.push({ lat: +p.lat, lon: +p.lon, name: p.name, kind: 'place' });
    return pts.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  }
  function project(pts, W, H, pad){
    const k = Math.cos((pts.reduce((s, p) => s + p.lat, 0) / pts.length) * Math.PI / 180) || 1;
    const xs = pts.map(p => p.lon * k), ys = pts.map(p => -p.lat), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const sc = Math.min((W - 2 * pad) / ((x1 - x0) || 1e-6), (H - 2 * pad) / ((y1 - y0) || 1e-6)), ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
    return pts.map(p => ({ ...p, x: ox + (p.lon * k - x0) * sc, y: oy + (-p.lat - y0) * sc }));
  }
  function mapSvg(W, H, caption){
    const pts = mapPoints();
    if(!pts.length) return `<p class="pb-empty">${t('Ta podróż nie ma zapisanych miejsc z położeniem.', 'This trip has no saved places with a position.')}</p>`;
    const P = project(pts, W, H - 14, 16), home = P.find(p => p.kind === 'home'), dest = P.find(p => p.kind === 'dest'), places = P.filter(p => p.kind === 'place');
    const line = home && dest ? `<path d="M${home.x.toFixed(1)} ${home.y.toFixed(1)}L${dest.x.toFixed(1)} ${dest.y.toFixed(1)}" stroke="#173B70" stroke-width="0.8" stroke-dasharray="3 2" fill="none"/>` : '';
    const route = places.length > 1 ? `<path d="${places.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('')}" stroke="#2878D0" stroke-width="0.6" fill="none"/>` : '';
    const dot = (p, i) => p.kind === 'place' ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="#2878D0"/><text x="${p.x.toFixed(1)}" y="${(p.y + 1).toFixed(1)}" font-size="2.8" text-anchor="middle" fill="#fff" font-weight="700">${i + 1}</text>`
      : `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="${p.kind === 'home' ? '#173B70' : '#F2B84B'}"/><text x="${(p.x + 5).toFixed(1)}" y="${(p.y + 1.4).toFixed(1)}" font-size="4" fill="#173B70" font-weight="700">${esc(p.name)}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('Mapa poglądowa podróży', 'Journey overview map'))}"><rect width="${W}" height="${H}" fill="#EEF4FA" rx="2"/>${line}${route}${places.map(dot).join('')}${P.filter(p => p.kind !== 'place').map(dot).join('')}`
      + `<text x="2" y="${H - 3}" font-size="3.2" fill="#5B6B80">${esc(caption || t('Mapa poglądowa (bez podkładu mapy)', 'Overview map (no base map)'))}</text></svg>`;
  }

  function paint(){
    const h = B.host; if(!h) return;
    const title = `<header class="pb-head"><button type="button" class="pg-back" data-pb-close aria-label="${esc(t('Zamknij fotoksiążkę', 'Close the photo book'))}"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>`
      + `<h2 class="pb-title">${esc(t('Fotoksiążka', 'Photo book'))} <small>${esc(B.ctx.title || '')}</small></h2>`
      + `<span class="pb-saved"><i class="fa-solid fa-laptop" aria-hidden="true"></i> ${esc(t('Zapisywana na tym urządzeniu', 'Saved on this device'))}</span>`
      + `<button type="button" class="btn-grad pb-export" data-pb-export ${B.book && !B.busy ? '' : 'disabled'}><i class="fa-solid fa-${B.busy ? 'spinner fa-spin' : 'file-pdf'}" aria-hidden="true"></i> ${esc(B.busy || t('Eksportuj PDF do druku', 'Export print PDF'))}</button></header>`;
    if(!B.book){ h.innerHTML = `<div class="pb">${title}<p class="pg-note pb-loading"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${esc(t('Wczytywanie zdjęć…', 'Loading photos…'))}</p></div>`; return; }
    const pages = B.book.pages, i = Math.min(B.page, pages.length - 1), pg = pages[i], s = S();
    B.page = i;
    const thumbs = pages.map((p, k) => `<li><button type="button" class="pb-thumb${k === i ? ' on' : ''}" data-pb-page="${k}" aria-current="${k === i}"><span class="pb-thumb-n">${k === 0 ? '' : k}</span>${pageHtml(p, k, true)}<small>${esc(pageName(p, k))}</small></button></li>`).join('');
    const sp = spreads(pages.length).find(x => x.includes(i)) || [i];
    const spread = `<div class="pb-spread${sp.length === 1 ? ' single' : ''}">${sp.map(k => `<div class="pb-side${k === i ? ' on' : ''}" data-pb-side="${k}">${pageHtml(pages[k], k, false)}<span class="pb-side-n">${esc(pageName(pages[k], k))}</span></div>`).join('')}</div>`;
    const used = new Set(pages.flatMap(p => p.slots || []));
    const strip = B.photos.length ? B.photos.map(p => `<button type="button" class="pb-photo${used.has(p.key) ? ' used' : ''}" draggable="true" data-pb-photo="${esc(p.key)}" aria-label="${esc((B.slot >= 0 ? t('Wstaw do wybranej ramki: ', 'Put in the chosen frame: ') : t('Zdjęcie: ', 'Photo: ')) + [p.placeName, (p.takenAt || '').slice(0, 10)].filter(Boolean).join(', '))}"><img data-pb-img="${esc(p.key)}" alt="" draggable="false">${used.has(p.key) ? '<i class="fa-solid fa-check" aria-hidden="true"></i>' : ''}</button>`).join('')
      : `<p class="pb-hint">${esc(t('Ta podróż nie ma jeszcze zdjęć. Dodasz je na stronie podróży, w „Zdjęcia z podróży”.', 'This trip has no photos yet. Add them on the trip page, in “Trip photos”.'))}</p>`;
    const opt = (v, cur, label) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
    const kinds = i === 0 ? '' : `<label class="pb-field"><span>${esc(t('Rodzaj strony', 'Page kind'))}</span><select data-pb-kind>${opt('photos', pg.kind, t('Zdjęcia', 'Photos'))}${opt('art', pg.kind, t('Ilustracja miejsca', 'Destination illustration'))}${opt('places', pg.kind, t('Odwiedzone miejsca', 'Visited places'))}${opt('map', pg.kind, t('Mapa podróży', 'Journey map'))}</select></label>`;
    const lay = pg.kind === 'photos' ? `<div class="pb-field"><span>${esc(t('Układ', 'Layout'))}</span><div class="pb-layouts" role="group">${Object.keys(LAYOUTS).map(l => `<button type="button" class="pb-lay${pg.layout === l ? ' on' : ''}" data-pb-layout="${l}" aria-pressed="${pg.layout === l}" title="${esc({ one: t('1 zdjęcie', '1 photo'), two: t('2 zdjęcia', '2 photos'), three: t('3 zdjęcia', '3 photos'), four: t('4 zdjęcia', '4 photos'), text: t('Zdjęcie i tekst', 'Photo and text') }[l])}"><span class="pb-lay-i l-${l}" aria-hidden="true">${'<i></i>'.repeat(LAYOUTS[l])}</span><span class="visually-hidden">${esc({ one: t('1 zdjęcie', '1 photo'), two: t('2 zdjęcia', '2 photos'), three: t('3 zdjęcia', '3 photos'), four: t('4 zdjęcia', '4 photos'), text: t('Zdjęcie i tekst', 'Photo and text') }[l])}</span></button>`).join('')}</div></div>` : '';
    const capLabel = i === 0 ? t('Tytuł na okładce', 'Cover title') : pg.kind === 'places' || pg.kind === 'map' ? t('Nagłówek', 'Heading') : t('Podpis', 'Caption');
    const frameTools = pg.kind === 'photos' || pg.kind === 'cover' ? `<p class="pb-hint">${esc(B.slot >= 0 ? t('Wybrana ramka: kliknij zdjęcie na pasku poniżej, aby je tam wstawić.', 'Frame chosen: click a photo in the strip below to put it there.') : t('Przeciągnij zdjęcie z paska do ramki albo kliknij ramkę, a potem zdjęcie.', 'Drag a photo from the strip into a frame, or click a frame and then a photo.'))}</p>${B.slot >= 0 && (pg.slots || [])[B.slot] ? `<button type="button" class="btn-ghost" data-pb-clear><i class="fa-regular fa-trash-can" aria-hidden="true"></i> ${esc(t('Usuń zdjęcie z ramki', 'Remove the photo from the frame'))}</button>` : ''}` : '';
    const right = `<aside class="pb-side-panel" aria-label="${esc(t('Ustawienia', 'Settings'))}">
      <section class="pb-sec"><h3>${esc(pageName(pg, i))}</h3>${kinds}${lay}
        <label class="pb-field"><span>${esc(capLabel)}</span><textarea data-pb-caption rows="2" maxlength="${pg.layout === 'text' ? 600 : 140}">${esc(pg.caption || '')}</textarea></label>${frameTools}</section>
      <section class="pb-sec"><h3>${esc(t('Książka i druk', 'Book and print'))}</h3>
        <label class="pb-field"><span>${esc(t('Format', 'Format'))}</span><select data-pb-set="format">${Object.entries(FORMATS).map(([k, f]) => opt(k, s.format, t(f.pl, f.en))).join('')}${opt('custom', s.format, t('Własny (wymiary drukarni)', 'Custom (printer’s size)'))}</select></label>
        ${s.format === 'custom' ? `<div class="pb-row"><label class="pb-field"><span>${esc(t('Szerokość, mm', 'Width, mm'))}</span><input type="number" min="90" max="500" value="${s.w}" data-pb-set="w"></label><label class="pb-field"><span>${esc(t('Wysokość, mm', 'Height, mm'))}</span><input type="number" min="90" max="500" value="${s.h}" data-pb-set="h"></label></div>` : ''}
        <div class="pb-row"><label class="pb-field"><span>${esc(t('Spad, mm', 'Bleed, mm'))}</span><input type="number" min="0" max="10" step="0.5" value="${s.bleed}" data-pb-set="bleed"></label>
          <label class="pb-field"><span>${esc(t('Margines bezpieczny, mm', 'Safe margin, mm'))}</span><input type="number" min="0" max="30" value="${s.safe}" data-pb-set="safe"></label></div>
        <div class="pb-row"><label class="pb-field"><span>${esc(t('Rozdzielczość PDF', 'PDF resolution'))}</span><select data-pb-set="dpi">${[150, 200, 300].map(d => opt(d, s.dpi, `${d} dpi`)).join('')}</select></label>
          <label class="pb-field"><span>${esc(t('Ostrzegaj poniżej', 'Warn below'))}</span><select data-pb-set="minDpi">${[150, 200, 250, 300].map(d => opt(d, s.minDpi, `${d} dpi`)).join('')}</select></label></div>
        <p class="pb-hint">${esc(t(`Strona ${s.w} × ${s.h} mm, z spadem ${+(s.w + 2 * s.bleed).toFixed(1)} × ${+(s.h + 2 * s.bleed).toFixed(1)} mm. Przerywana linia na podglądzie to margines bezpieczny. Sprawdź wymagania swojej drukarni.`, `Page ${s.w} × ${s.h} mm, with bleed ${+(s.w + 2 * s.bleed).toFixed(1)} × ${+(s.h + 2 * s.bleed).toFixed(1)} mm. The dashed line in the preview is the safe margin. Check your printer’s requirements.`))}</p>
        ${B.warn.length ? `<div class="pb-warn" role="status"><b>${esc(t('Niska rozdzielczość', 'Low resolution'))}</b><ul>${B.warn.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
        ${(B.ctx.places || []).some(p => p.desc) ? `<p class="pb-src">${esc(t('Opisy miejsc: Wikipedia (CC BY-SA 4.0).', 'Place descriptions: Wikipedia (CC BY-SA 4.0).'))}</p>` : ''}</section></aside>`;
    const left = `<nav class="pb-pages" aria-label="${esc(t('Strony', 'Pages'))}"><ol>${thumbs}</ol>
      <div class="pb-page-tools"><button type="button" class="btn-ghost" data-pb-add><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj stronę', 'Add page'))}</button>
      ${i > 0 ? `<button type="button" class="btn-ghost" data-pb-move="-1" ${i > 1 ? '' : 'disabled'} aria-label="${esc(t('Przesuń stronę wyżej', 'Move the page up'))}"><i class="fa-solid fa-arrow-up" aria-hidden="true"></i></button><button type="button" class="btn-ghost" data-pb-move="1" ${i < pages.length - 1 ? '' : 'disabled'} aria-label="${esc(t('Przesuń stronę niżej', 'Move the page down'))}"><i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button><button type="button" class="btn-ghost pb-del" data-pb-del aria-label="${esc(t('Usuń stronę', 'Delete the page'))}"><i class="fa-regular fa-trash-can" aria-hidden="true"></i></button>` : ''}</div></nav>`;
    const scroll = h.querySelector('.pb-pages')?.scrollTop || 0;
    h.innerHTML = `<div class="pb">${title}<div class="pb-work">${left}<main class="pb-centre">${spread}<div class="pb-strip" role="group" aria-label="${esc(t('Zdjęcia z podróży', 'Trip photos'))}">${strip}</div></main>${right}</div></div>`;
    const pl = h.querySelector('.pb-pages'); if(pl) pl.scrollTop = scroll;
    h.querySelectorAll('img[data-pb-img]').forEach(thumb);
  }

  /* ---------- editing ---------- */
  const cur = () => B.book.pages[B.page];
  const commit = () => { save(); paint(); };
  function put(pageI, slotI, key){
    const pg = B.book.pages[pageI]; if(!pg || !(pg.kind === 'photos' || pg.kind === 'cover')) return;
    pg.slots = (pg.slots || []).slice(); pg.slots[slotI] = key; B.page = pageI; B.slot = -1; commit();
  }
  function onClick(e){
    const b = (s) => e.target.closest(s); let x;
    if(b('[data-pb-close]')){ close(); return; }
    if((x = b('[data-pb-page]'))){ B.page = +x.dataset.pbPage; B.slot = -1; paint(); return; }
    if((x = b('[data-pb-frame]'))){ const [pi, si] = x.dataset.pbFrame.split(':').map(Number); if(B.page === pi && B.slot === si) B.slot = -1; else { B.page = pi; B.slot = si; } paint(); B.host.querySelector(`[data-pb-frame="${pi}:${si}"]`)?.focus({ preventScroll: true }); return; }
    if((x = b('[data-pb-photo]'))){ if(B.slot >= 0) put(B.page, B.slot, x.dataset.pbPhoto); else { const pg = cur(), fr = frames(pg.kind === 'cover' ? 'one' : pg.layout, S(), !!pg.caption), free = fr.findIndex((_, k) => !(pg.slots || [])[k]); if((pg.kind === 'photos' || pg.kind === 'cover') && free >= 0) put(B.page, free, x.dataset.pbPhoto); } return; }
    if(b('[data-pb-clear]')){ const pg = cur(); if(pg.slots) pg.slots[B.slot] = null; B.slot = -1; commit(); return; }
    if((x = b('[data-pb-layout]'))){ cur().layout = x.dataset.pbLayout; cur().slots = (cur().slots || []).slice(0, LAYOUTS[x.dataset.pbLayout]); B.slot = -1; commit(); return; }
    if(b('[data-pb-add]')){ B.book.pages.splice(B.page + 1, 0, { kind: 'photos', layout: 'two', slots: [], caption: '' }); B.page++; B.slot = -1; commit(); return; }
    if((x = b('[data-pb-move]'))){ const d = +x.dataset.pbMove, j = B.page + d; if(j < 1 || j >= B.book.pages.length) return; const p = B.book.pages; [p[B.page], p[j]] = [p[j], p[B.page]]; B.page = j; commit(); B.host.querySelector(`[data-pb-move="${d}"]`)?.focus(); return; }
    if(b('[data-pb-del]')){ if(B.page === 0) return; B.book.pages.splice(B.page, 1); B.page = Math.max(0, B.page - 1); B.slot = -1; commit(); return; }
    if(b('[data-pb-export]')){ exportPdf(); return; }
  }
  function onChange(e){
    const el = e.target;
    if(el.matches('[data-pb-kind]')){ const pg = cur(); pg.kind = el.value; if(pg.kind === 'photos' && !LAYOUTS[pg.layout]) pg.layout = 'two'; B.slot = -1; commit(); return; }
    if(el.matches('[data-pb-set]')){ const k = el.dataset.pbSet; if(k === 'format'){ if(el.value === 'custom'){ const st = S(); B.book.w = st.w; B.book.h = st.h; } B.book.format = el.value; } else { B.book[k] = Number(el.value); B.book[k] = settings(B.book)[k]; } commit(); }
  }
  function onInput(e){ if(e.target.matches('[data-pb-caption]')){ cur().caption = e.target.value; save(); clearTimeout(B.capT); B.capT = setTimeout(() => { const a = document.activeElement, pos = a && a.selectionStart; paint(); const ta = B.host.querySelector('[data-pb-caption]'); if(ta && a && a.matches && a.matches('[data-pb-caption]')){ ta.focus(); try{ ta.setSelectionRange(pos, pos); }catch(_){} } }, 400); } }
  function onDragStart(e){ const p = e.target.closest('[data-pb-photo]'); if(!p) return; e.dataTransfer.setData('text/plain', p.dataset.pbPhoto); e.dataTransfer.effectAllowed = 'copy'; }
  function onDrop(e){ const f = e.target.closest('[data-pb-frame]'); if(!f) return; e.preventDefault(); f.classList.remove('over'); const key = e.dataTransfer.getData('text/plain'); if(!byKey(key)) return; const [pi, si] = f.dataset.pbFrame.split(':').map(Number); put(pi, si, key); }

  /* ---------- export ---------- */
  async function fullImage(p){
    let blob = null;
    try{ blob = await TP().original(p, async (id) => { const r = await fetch(`/api/photos/${id}/file`, { credentials: 'same-origin' }); if(!r.ok) throw new Error('photo ' + r.status); return r.blob(); }); }catch(e){ blob = null; }
    const src = blob ? URL.createObjectURL(blob) : B.urls.get(p.key) || await TP().tileUrl(p).catch(() => '');
    if(!src) return null;
    const img = new Image(); img.decoding = 'async'; img.src = src;
    try{ await img.decode(); }catch(e){ return null; }
    return { img, full: !!blob, done: () => { if(blob) URL.revokeObjectURL(src); } };
  }
  function wrap(ctx, text, maxW){ const out = []; for(const para of String(text).split('\n')){ let line = ''; for(const w of para.split(/\s+/)){ const tryL = line ? line + ' ' + w : w; if(ctx.measureText(tryL).width > maxW && line){ out.push(line); line = w; } else line = tryL; } out.push(line); } return out; }
  async function drawPage(pg, i, s, cache, warn){
    const px = s.dpi / 25.4, W = Math.round((s.w + 2 * s.bleed) * px), H = Math.round((s.h + 2 * s.bleed) * px), o = s.bleed * px;
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    const text = (str, x, y, w, size, weight = 400, color = '#173B70', lh = 1.3, max = 20) => { g.font = `${weight} ${size * px}px ${font}`; g.fillStyle = color; g.textBaseline = 'top'; wrap(g, str, w * px).slice(0, max).forEach((l, k) => g.fillText(l, o + x * px, o + (y + k * size * lh) * px)); };
    if(pg.kind === 'art' && B.ctx.art){
      // The illustration is an SVG without a pixel size: give it its viewBox size, so the crop works, and draw it large.
      let src = B.ctx.art, vw = 1600, vh = 900;
      try{ let svg = decodeURIComponent(String(src).replace(/^data:image\/svg\+xml;charset=utf-8,/, '')); const vb = /viewBox="([\d.\-]+)[ ,]+([\d.\-]+)[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(svg);
        if(vb){ vw = +vb[3]; vh = +vb[4]; const k = Math.max(1, W / vw); svg = svg.replace(/<svg([^>]*?)\swidth="[^"]*"/, '<svg$1').replace(/<svg([^>]*?)\sheight="[^"]*"/, '<svg$1').replace('<svg', `<svg width="${Math.round(vw * k)}" height="${Math.round(vh * k)}"`); vw = Math.round(vw * k); vh = Math.round(vh * k); src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); } }catch(e){}
      const img = new Image(); img.src = src; try{ await img.decode(); const cr = cover(img.naturalWidth || vw, img.naturalHeight || vh, s.w + 2 * s.bleed, s.h + 2 * s.bleed); g.drawImage(img, cr.sx, cr.sy, cr.sw, cr.sh, 0, 0, W, H); }catch(e){}
      text(pg.caption || (B.ctx.dest && B.ctx.dest.label) || B.ctx.title || '', s.safe, s.safe, s.w - 2 * s.safe, Math.min(s.w, s.h) * 0.07, 800, '#173B70');
    } else if(pg.kind === 'places'){
      text(pg.caption || t('Odwiedzone miejsca', 'Visited places'), s.safe, s.safe, s.w - 2 * s.safe, 9, 800);
      let y = s.safe + 16; const lines = (B.ctx.places || []).slice(0, 14);
      for(const [k, p] of lines.entries()){ if(y > s.h - s.safe - 8) break; text(`${k + 1}. ${p.name}`, s.safe, y, s.w - 2 * s.safe, 4.6, 700); y += 6.4; if(p.desc){ g.font = `400 ${3.6 * px}px ${font}`; const ls = wrap(g, p.desc, (s.w - 2 * s.safe - 6) * px).slice(0, 2); text(ls.join('\n'), s.safe + 6, y, s.w - 2 * s.safe - 6, 3.6, 400, '#4A5A70'); y += ls.length * 4.8 + 2; } }
      if(lines.some(p => p.desc)) text(t('Opisy: Wikipedia (CC BY-SA 4.0)', 'Descriptions: Wikipedia (CC BY-SA 4.0)'), s.safe, s.h - s.safe - 4, s.w - 2 * s.safe, 2.8, 400, '#6B7A8F');
    } else if(pg.kind === 'map'){
      const svg = mapSvg(s.w - 2 * s.safe, s.h - 2 * s.safe, pg.caption).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
      const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/font-size="/g, `font-family="${font.replace(/"/g, "'")}" font-size="`));
      try{ await img.decode(); g.drawImage(img, o + s.safe * px, o + s.safe * px, (s.w - 2 * s.safe) * px, (s.h - 2 * s.safe) * px); }catch(e){}
    } else {
      const layout = pg.kind === 'cover' ? 'one' : pg.layout, fr = frames(layout, s, !!pg.caption);
      for(const [k, f] of fr.entries()){
        const key = (pg.slots || [])[k], p = key && byKey(key); if(!p) continue;
        if(!cache.has(key)) cache.set(key, await fullImage(p));
        const im = cache.get(key); if(!im) continue;
        const iw = im.img.naturalWidth, ih = im.img.naturalHeight, cr = cover(iw, ih, f.w, f.h), d = effDpi(iw, ih, f.w, f.h);
        if(d < s.minDpi) warn.push(t(`${pageName(pg, i)}, ramka ${k + 1}: ${d} dpi${im.full ? '' : ' (tylko podgląd — oryginału nie ma na tym urządzeniu ani w chmurze)'}`, `${pageName(pg, i)}, frame ${k + 1}: ${d} dpi${im.full ? '' : ' (preview only — the original is not on this device or in the cloud)'}`));
        g.drawImage(im.img, cr.sx, cr.sy, cr.sw, cr.sh, o + f.x * px, o + f.y * px, f.w * px, f.h * px);
      }
      if(pg.caption){ const last = fr.reduce((m, f) => Math.max(m, f.y + f.h), 0); const big = pg.kind === 'cover'; text(pg.caption, s.safe, last + (big ? 3 : 2), s.w - 2 * s.safe, big ? 8 : layout === 'text' ? 4.2 : 4, big ? 800 : 400, '#173B70', 1.35, layout === 'text' ? 12 : 2); }
    }
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), px: [W, H], trim: [s.w, s.h], bleed: s.bleed };
  }
  async function exportPdf(){
    if(B.busy || !B.book) return;
    const s = S(), pages = B.book.pages, out = [], warn = [], cache = new Map();
    try{
      for(const [i, pg] of pages.entries()){ B.busy = t(`Strona ${i + 1} z ${pages.length}…`, `Page ${i + 1} of ${pages.length}…`); paint(); out.push(await drawPage(pg, i, s, cache, warn)); }
      const blob = new Blob(pdfParts(out), { type: 'application/pdf' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `fotoksiazka-${String(B.ctx.title || 'podroz').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'podroz'}.pdf`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      B.warn = warn;
      if(typeof root.toast === 'function') root.toast(warn.length ? t(`PDF gotowy. ${warn.length} zdjęć ma za małą rozdzielczość — lista w panelu po prawej.`, `PDF ready. ${warn.length} photos are below the resolution — see the list on the right.`) : t('PDF do druku gotowy.', 'Print PDF ready.'));
    }catch(e){ console.warn('photo book export', e); if(typeof root.toast === 'function') root.toast(t('Nie udało się przygotować PDF. Spróbuj ponownie.', 'Could not make the PDF. Please try again.')); }
    finally{ for(const v of cache.values()) v && v.done(); B.busy = ''; paint(); }
  }

  root.PVBook = { open, close, isOpen: () => !!(B.host && B.host.isConnected), FORMATS, LAYOUTS, settings, frames, cover, effDpi, pdfParts, newBook, spreads };
})(typeof window !== 'undefined' ? window : globalThis);
