"use strict";
/* Podróże → 01 Moje zdjęcia: every photo of every trip in one place.
   On the Podróże page, section 01 shows a tile with all photos (how many, from how many trips) and the free cloud
   space. The tile opens the gallery (/my-trips#photos) over the page, Google Photos style: trips newest first, each
   trip by day, a dense grid of small previews. A photo opens full screen (swipe or arrows to the next one); from there
   or after „Zaznacz” several at once can be saved to the phone or computer, or deleted. Deleting removes the photo
   everywhere it is (this device, the upload queue, the cloud copy), with the same progress bar on the tile as on the
   trip page. The data and the removal come from TripPhotos (app.photos.js); grids show only small previews, the whole
   photo is fetched for the viewer and for saving.
   My photos can be shown to other people with an account („Udostępnij”, app.photoshare.js). What others show to me is
   a view of its own, „Udostępnione mi”, grouped by person: never mixed with my photos, my trips or my cloud space. */
(function(){
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const en = () => document.documentElement.lang === 'en';
  const TP = () => window.TripPhotos;
  const note = (text, undo) => { if(typeof window.toast === 'function') window.toast(text, undo); };
  const ask = (msg, opts) => window.askConfirm ? window.askConfirm(msg, opts) : Promise.resolve(confirm(msg));
  const G = { view: 'all', select: false, sel: new Set(), removing: new Map(), data: null, loading: false, host: null, section: null, ctx: null, busy: '' };
  let t = (pl, en_) => en() ? en_ : pl;

  const nPhotos = (k) => en() ? `${k} ${k === 1 ? 'photo' : 'photos'}`
    : `${k} ${k === 1 ? 'zdjęcie' : k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 12 || k % 100 > 14) ? 'zdjęcia' : 'zdjęć'}`;
  const pl3 = (k, one, few, many) => k === 1 ? one : k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 12 || k % 100 > 14) ? few : many;
  const gbNum = (n, d) => { const v = (n / 1024 ** 3).toFixed(d); return en() ? v : v.replace('.', ','); };
  const size = (n, d) => { const gb = n / 1024 ** 3, v = gb >= 1 ? `${gb.toFixed(d || 1)} GB` : `${Math.max(0, Math.round(n / 1024 ** 2))} MB`; return en() ? v : v.replace('.', ','); };
  const dayKey = (iso) => String(iso || '').slice(0, 10);
  const when = (iso, o) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(en() ? 'en-GB' : 'pl-PL', o); };
  const trip = (tid) => (G.ctx && G.ctx.trips.find(x => x.tid === tid)) || null;
  const tripLabel = (tid) => { const x = trip(tid); return x ? x.name : t('Podróż, której już nie ma', 'A trip that is gone'); };
  const all = () => (G.data && G.data.photos) || [];
  const byKey = (k) => all().find(x => x.key === k) || shared().find(x => x.key === k);
  /* Wspomnienia on a computer (from 1024 px): a column beside the photos picks what they show - all photos, one trip's
     album or the places the photos were taken at - with the free cloud space under it. Phones keep the one list. */
  const wide = () => !!(window.matchMedia && window.matchMedia('(min-width:1024px)').matches);
  const shared = () => (G.data && G.data.shared) || [];
  const curView = () => (G.view === 'shared' ? (shared().length ? 'shared' : 'all') : wide() ? G.view : 'all');
  // The photos the current view shows: all of them, or one trip's (an album of a trip that has no photos left shows all).
  function shown(){ const v = curView(); if(v === 'shared') return shared(); if(v.startsWith('trip:')){ const l = all().filter(p => p.tripId === v.slice(5)); if(l.length) return l; } return all(); }
  // Photos by the place they were taken at (the name saved with the photo), most photos first; photos without a place last.
  function places(list){
    const m = new Map(); for(const p of list){ const k = String(p.placeName || '').trim(); if(!m.has(k)) m.set(k, []); m.get(k).push(p); }
    return [...m].map(([name, ps]) => ({ name, list: ps.sort((a, b) => String(b.takenAt).localeCompare(String(a.takenAt))) }))
      .sort((a, b) => (!a.name - !b.name) || (b.list.length - a.list.length) || a.name.localeCompare(b.name));
  }
  // The order the viewer walks through: what the current view shows, top to bottom.
  // Photos others show to me, by person; the person with the newest photo first.
  function byOwner(list){
    const m = new Map(); for(const p of list){ if(!m.has(p.from.id)) m.set(p.from.id, { name: p.from.name, list: [] }); m.get(p.from.id).list.push(p); }
    const at = (p) => String(p.takenAt); for(const g of m.values()) g.list.sort((a, b) => at(b).localeCompare(at(a)));
    return [...m.values()].sort((a, b) => at(b.list[0]).localeCompare(at(a.list[0])));
  }
  function ordered(){ return curView() === 'shared' ? byOwner(shared()).flatMap(g => g.list) : curView() === 'places' ? places(all()).flatMap(g => g.list) : groups(shown()).flatMap(g => g.days.flatMap(d => d.list)); }
  // Trips, newest trip first; photos of a trip in the order they were taken. Trips no longer saved come last.
  function groups(list){
    const m = new Map();
    for(const p of list){ if(!m.has(p.tripId)) m.set(p.tripId, []); m.get(p.tripId).push(p); }
    return [...m].map(([tid, ps]) => {
      ps.sort((a, b) => String(b.takenAt).localeCompare(String(a.takenAt)));
      const days = new Map(); for(const p of ps){ const k = dayKey(p.takenAt); if(!days.has(k)) days.set(k, []); days.get(k).push(p); }
      return { tid, trip: trip(tid), list: ps, days: [...days].map(([day, list]) => ({ day, list })) };
    }).sort((a, b) => (!!b.trip - !!a.trip) || String((b.trip && b.trip.day) || b.list[0].takenAt).localeCompare(String((a.trip && a.trip.day) || a.list[0].takenAt)));
  }

  /* ---------- loading ---------- */
  async function load(fresh){
    if(!TP() || !TP().library || G.loading) return;
    G.loading = true;
    try{ G.data = await TP().library({ fresh }); }
    catch(e){ console.warn('gallery', e); if(!G.data) G.data = { photos: [], usage: null, error: true }; }
    finally{ G.loading = false; }
    // Photos gone meanwhile (deleted on another device) leave the selection.
    const keys = new Set([...all(), ...shared()].map(x => x.key)); for(const k of [...G.sel]) if(!keys.has(k)) G.sel.delete(k);
    paint();
  }
  let reloadTimer = null;
  const onChange = () => { if(G.busy || !((G.host && G.host.isConnected) || (G.section && G.section.isConnected))) return; clearTimeout(reloadTimer); reloadTimer = setTimeout(() => load(false), 250); };

  /* ---------- painting ---------- */
  function tileHtml(p){
    const label = [p.placeName || p.caption, when(p.takenAt, { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(', ') || t('Zdjęcie z podróży', 'Trip photo');
    if(G.removing.has(p.key)) return `<figure class="pg-tile tp-photo removing" data-pg-key="${esc(p.key)}"><img data-pg-img="${esc(p.key)}" alt="">`
      + `<figcaption class="tp-photo-busy"><span class="tp-photo-bar"><i style="width:${G.removing.get(p.key)}%"></i></span>${t('Usuwanie…', 'Removing…')}</figcaption></figure>`;
    const on = G.sel.has(p.key);
    const badge = p.risk ? `<span class="tp-photo-risk" title="${t('Tylko w tej przeglądarce', 'Only in this browser')}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></span>`
      : p.from ? '' : p.cloud ? `<span class="tp-photo-cloud" title="${p.local ? t('Kopia jest w chmurze', 'Copied to the cloud') : t('Tylko w chmurze', 'Only in the cloud')}"><i class="fa-solid fa-cloud" aria-hidden="true"></i></span>`
      : p.gone && !p.full ? `<figcaption class="tp-photo-gone"><i class="fa-solid fa-link-slash" aria-hidden="true"></i> ${t('Usunięte z galerii', 'Deleted from gallery')}</figcaption>` : '';
    return `<figure class="pg-tile tp-photo${on ? ' is-sel' : ''}${p.gone && !p.full && !p.cloud ? ' src-gone' : ''}" data-pg-key="${esc(p.key)}"><img data-pg-img="${esc(p.key)}" alt="" decoding="async">${badge}`
      + (p.sharedWith && p.sharedWith.length ? `<span class="pg-shared" title="${esc(t('Widzą też: ', 'Also seen by: ') + p.sharedWith.map(x => x.name).join(', '))}"><i class="fa-solid fa-user-group" aria-hidden="true"></i></span>` : '')
      + `<button type="button" class="pg-hit" data-pg-tile="${esc(p.key)}" ${G.select ? `aria-pressed="${on}"` : ''} aria-label="${esc(G.select ? `${t('Zaznacz', 'Select')}: ${label}` : `${t('Otwórz zdjęcie', 'Open photo')}: ${label}`)}"></button>`
      + (G.select ? `<span class="pg-check" aria-hidden="true"><i class="fa-solid fa-check"></i></span>` : '') + `</figure>`;
  }
  const selGroupBtn = (list) => { const every = list.every(p => G.sel.has(p.key));
    return `<button type="button" class="pg-link" data-pg-group="${esc(list.map(p => p.key).join(' '))}">${every ? t('Odznacz', 'Deselect') : t('Zaznacz', 'Select')}</button>`; };
  // Trips newest first, each by day (newest first), as Google Photos shows dates.
  function galleryHtml(){
    if(curView() === 'shared') return byOwner(shared()).map(g => `<section class="pg-trip pg-place"><header class="pg-trip-head"><span class="pg-trip-name"><strong>${esc(g.name || t('Użytkownik Podavo', 'Podavo user'))}</strong><small>${esc(nPhotos(g.list.length))}</small></span>`
      + (G.select ? selGroupBtn(g.list) : '') + `</header><div class="pg-grid">${g.list.map(tileHtml).join('')}</div></section>`).join('');
    if(curView() === 'places') return places(all()).map(g => `<section class="pg-trip pg-place"><header class="pg-trip-head"><span class="pg-trip-name"><strong>${esc(g.name || t('Bez nazwy miejsca', 'No place name'))}</strong><small>${esc(nPhotos(g.list.length))}</small></span>`
      + (G.select ? selGroupBtn(g.list) : '') + `</header><div class="pg-grid">${g.list.map(tileHtml).join('')}</div></section>`).join('');
    return groups(shown()).map(g => {
      const sub = [g.trip && g.trip.dates, nPhotos(g.list.length)].filter(Boolean).join(' · ');
      return `<section class="pg-trip"><header class="pg-trip-head"><span class="pg-trip-name"><strong>${esc(tripLabel(g.tid))}</strong><small>${esc(sub)}</small></span>`
        + (G.select ? selGroupBtn(g.list) : g.trip ? `<button type="button" class="pg-link" data-pg-trip="${esc(g.tid)}">${t('Otwórz podróż', 'Open trip')} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>` : '')
        + `</header><div class="pg-days">` + g.days.map(d => {
          const name = d.day ? when(d.day + 'T12:00:00', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : t('Bez daty', 'No date');
          return `<div class="pg-day"><h4 class="pg-day-h"><span>${esc(name)}</span>${G.select ? selGroupBtn(d.list) : ''}</h4><div class="pg-grid">${d.list.map(tileHtml).join('')}</div></div>`;
        }).join('') + `</div></section>`;
    }).join('');
  }
  const canShare = () => !!(window.PVPhotoShare && G.data && G.data.signedIn && TP().cloudAllowed());
  // Below 1024 px there is no column: two tabs, only when somebody shows me photos.
  function tabsHtml(){
    if(!shared().length) return '';
    const v = curView(), tab = (key, label, n) => `<button type="button" class="pg-tab${(v === 'shared') === (key === 'shared') ? ' on' : ''}" data-pg-view="${key}" aria-pressed="${(v === 'shared') === (key === 'shared')}">${esc(label)} <small>${n}</small></button>`;
    return `<div class="pg-owner-tabs"><div class="pg-tabs">${tab('all', t('Moje', 'Mine'), all().length)}${tab('shared', t('Udostępnione mi', 'Shared with me'), shared().length)}</div></div>`;
  }
  function barHtml(){
    if(!G.select) return '';
    const n = G.sel.size, can = TP() && TP().canSave && TP().canSave();
    return `<div class="pg-selbar" role="toolbar" aria-label="${t('Zaznaczone zdjęcia', 'Selected photos')}">`
      + `<button type="button" class="pg-selbar-x" data-pg-done aria-label="${t('Zakończ zaznaczanie', 'Stop selecting')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`
      + `<span class="pg-selbar-n" aria-live="polite">${n ? (en() ? `${n} selected` : `Zaznaczono: ${n}`) : t('Wybierz zdjęcia', 'Pick photos')}</span>`
      + (L => `<button type="button" class="pg-selbar-btn" data-pg-all aria-label="${L}"><i class="fa-solid fa-check-double" aria-hidden="true"></i><span>${L}</span></button>`)(n && shown().every(p => G.sel.has(p.key)) ? t('Odznacz wszystkie', 'Select none') : t('Zaznacz wszystkie', 'Select all'))
      + (can ? `<button type="button" class="pg-selbar-btn" data-pg-save aria-label="${t('Pobierz zaznaczone', 'Save selected')}" ${n && !G.busy ? '' : 'disabled'}><i class="fa-solid fa-download" aria-hidden="true"></i><span>${t('Pobierz', 'Save')}</span></button>` : '')
      + (canShare() && curView() !== 'shared' ? `<button type="button" class="pg-selbar-btn" data-pg-share aria-label="${t('Udostępnij zaznaczone', 'Share selected')}" ${n && !G.busy ? '' : 'disabled'}><i class="fa-solid fa-user-plus" aria-hidden="true"></i><span>${t('Udostępnij', 'Share')}</span></button>` : '')
      + `<button type="button" class="pg-selbar-btn danger" data-pg-del aria-label="${t('Usuń zaznaczone', 'Delete selected')}" ${n && !G.busy ? '' : 'disabled'}><i class="fa-regular fa-trash-can" aria-hidden="true"></i><span>${t('Usuń', 'Delete')}</span></button></div>`;
  }
  // Section 01 on the Podróże page: one tile, „Wszystkie zdjęcia” on one line, under it a bar of the free cloud space
  // (the filled part is what is still free), under that how many photos and trips. The tile opens the gallery.
  const QUOTA = 5 * 1024 ** 3; // the server's default (PHOTO_QUOTA_BYTES), used only when it did not say
  // The free cloud space: the sentence, the bar (its filled part is what is still free) and a tone when it runs out.
  function storage(){
    const list = all();
    let space = '', bar = '', tone = '', aria = '';
    if(G.data && G.data.signedIn){
      const u = G.data.usage && G.data.usage.limit ? G.data.usage : { used: list.filter(p => p.cloud).reduce((s, p) => s + (p.size || 0), 0), limit: QUOTA };
      // The bar shows the used space (it filled up from the left with free space before, so an empty account looked full).
      const left = Math.max(0, u.limit - u.used), free = Math.max(0, Math.min(100, Math.round(100 * left / u.limit)));
      const usedPct = Math.max(0, Math.min(100, 100 * u.used / u.limit)), shown = u.used > 0 ? Math.max(1, Math.round(usedPct)) : 0;
      tone = free <= 0 ? 'full' : free <= 10 ? 'warn' : '';
      space = free <= 0 ? t('Brak wolnego miejsca w chmurze. Usuń niepotrzebne zdjęcia.', 'No free cloud space left. Delete some photos.')
        : t(`Wykorzystano ${gbNum(u.used, 2)} z ${gbNum(u.limit, 1)} GB`, `Used ${gbNum(u.used, 2)} of ${gbNum(u.limit, 1)} GB`);
      bar = `<span class="mp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(usedPct)}" aria-label="${t('Wykorzystane miejsce w chmurze', 'Cloud space used')}"><i style="width:${shown}%"></i></span>`;
      aria = ', ' + space;
    } else if(G.data) space = t('Zaloguj się, aby mieć kopię zdjęć w chmurze.', 'Sign in to keep a cloud copy of your photos.');
    else bar = `<span class="mp-bar is-loading"><i style="width:0%"></i></span>`;
    return { space, bar, tone, aria };
  }
  // The column beside the photos (from 1024 px): views, trip albums and the free cloud space.
  function railHtml(){
    const list = all(), v = curView(), gs = groups(list), named = places(list).filter(g => g.name).length;
    const item = (key, icon, label, n, sub) => `<button type="button" class="pg-rail-i${v === key ? ' on' : ''}" data-pg-view="${esc(key)}" aria-pressed="${v === key}">`
      + `<i class="fa-${icon}" aria-hidden="true"></i><span class="pg-rail-tx"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="pg-rail-n">${n}</span></button>`;
    const st = storage();
    return `<nav class="pg-rail" aria-label="${t('Wspomnienia', 'Memories')}">`
      + `<div class="pg-rail-sec">${item('all', 'regular fa-images', t('Wszystkie zdjęcia', 'All photos'), list.length)}`
      + (named ? item('places', 'solid fa-location-dot', t('Miejsca na zdjęciach', 'Places in photos'), named) : '')
      + (shared().length ? item('shared', 'solid fa-user-group', t('Udostępnione mi', 'Shared with me'), shared().length) : '') + `</div>`
      + (gs.length ? `<div class="pg-rail-sec"><h3 class="pg-rail-h">${t('Albumy podróży', 'Trip albums')}</h3>${gs.map(g => item('trip:' + g.tid, 'solid fa-suitcase-rolling', tripLabel(g.tid), g.list.length, g.trip && g.trip.dates)).join('')}</div>` : '')
      + (st.space ? `<div class="pg-rail-sec pg-rail-space${st.tone ? ' is-' + st.tone : ''}"><h3 class="pg-rail-h">${t('Miejsce w chmurze', 'Cloud space')}</h3>${st.bar}<p>${esc(st.space)}</p></div>` : '')
      + `</nav>`;
  }
  function sectionHtml(){
    const list = all(), trips = new Set(list.map(p => p.tripId)).size;
    const counts = !G.data ? t('Wczytywanie…', 'Loading…') : `${nPhotos(list.length)} · ${trips} ${en() ? (trips === 1 ? 'trip' : 'trips') : pl3(trips, 'podróż', 'podróże', 'podróży')}${shared().length ? ` · ${t('udostępnione mi', 'shared with me')}: ${shared().length}` : ''}`;
    const { space, bar, tone, aria } = storage();
    return `<button type="button" class="mp-card mp-all${tone ? ' is-' + tone : ''}" data-mp-open aria-label="${esc(t('Wszystkie zdjęcia', 'All photos') + aria + ', ' + counts)}">`
      + `<span class="mp-icon" aria-hidden="true"><i class="fa-regular fa-images"></i></span>`
      + `<span class="mp-text"><strong class="mp-title">${t('Wszystkie zdjęcia', 'All photos')}</strong>${bar}`
      + (space ? `<span class="mp-space">${esc(space)}</span>` : '') + `<small class="mp-counts">${esc(counts)}</small></span>`
      + `<i class="fa-solid fa-chevron-right mp-chev" aria-hidden="true"></i></button>`;
  }
  function paint(){
    if(G.section && G.section.isConnected) G.section.innerHTML = sectionHtml();
    const host = G.host; if(!host || !host.isConnected) return;
    const list = curView() === 'shared' ? shared() : all(), any = all().length || shared().length;
    let body;
    if(!G.data) body = `<p class="pg-note"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${t('Wczytywanie zdjęć…', 'Loading photos…')}</p>`;
    else if(!list.length) body = `<div class="empty-note pg-empty"><i class="fa-regular fa-images" aria-hidden="true"></i><p>${t('Nie masz jeszcze zdjęć z podróży. Dodasz je na stronie podróży, w „Zdjęcia z podróży”.', 'No trip photos yet. Add them on a trip’s page, under “Trip photos”.')}</p></div>`;
    else body = galleryHtml();
    const err = G.data && G.data.error ? `<p class="pg-foot">${t('Nie udało się wczytać zdjęć z chmury.', 'Could not load your cloud photos.')}</p>` : '';
    const scroller = host.querySelector('.pg-scroll'), top = scroller ? scroller.scrollTop : 0;
    host.innerHTML = `<div class="pg${G.select ? ' is-selecting' : ''}"><header class="pg-head">`
      + `<button type="button" class="pg-back" data-pg-close aria-label="${t('Wróć do podróży', 'Back to trips')}"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>`
      + `<h2 class="pg-title">${t('Moje zdjęcia', 'My photos')}${G.data ? ` <small>${esc(nPhotos(list.length))}</small>` : ''}</h2>`
      + (list.length ? `<button type="button" class="btn-ghost pg-select-btn" data-pg-select aria-pressed="${G.select}"><i class="fa-regular fa-${G.select ? 'square-check' : 'square'}" aria-hidden="true"></i> ${G.select ? t('Gotowe', 'Done') : t('Zaznacz', 'Select')}</button>` : '')
      + `</header><div class="pg-scroll"><div class="pg-work">${G.data && any ? railHtml() : ''}<div class="pg-main">${tabsHtml()}${err}<div class="pg-body">${body}</div></div></div></div>${barHtml()}</div>`;
    host.querySelector('.pg-scroll').scrollTop = top;
    hydrate(host, 'gal');
  }
  // Small pictures load as their tiles come near the screen.
  const obs = {};
  function hydrate(root, which){
    if(obs[which]) obs[which].disconnect();
    const imgs = [...root.querySelectorAll('img[data-pg-img]')];
    const load1 = (img) => { const p = byKey(img.dataset.pgImg); if(!p || img.dataset.done) return; img.dataset.done = '1';
      TP().tileUrl(p).then(u => { if(u) img.src = u; else (img.closest('figure') || img).classList.add('no-thumb'); }).catch(() => {}); };
    if(!('IntersectionObserver' in window)){ imgs.forEach(load1); return; }
    const o = obs[which] = new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ load1(e.target); o.unobserve(e.target); } }), { rootMargin: '600px' });
    imgs.forEach(i => o.observe(i));
  }
  function setRemoving(key, pct){
    G.removing.set(key, pct);
    const fig = G.host && G.host.querySelector(`figure[data-pg-key="${CSS.escape(key)}"]`); if(!fig) return;
    if(!fig.classList.contains('removing')){
      fig.classList.add('removing'); fig.classList.remove('is-sel');
      fig.querySelectorAll('button,.pg-check,.tp-photo-cloud,.tp-photo-risk').forEach(x => x.remove());
      fig.insertAdjacentHTML('beforeend', `<figcaption class="tp-photo-busy"><span class="tp-photo-bar"><i style="width:0%"></i></span>${t('Usuwanie…', 'Removing…')}</figcaption>`);
      fig.offsetWidth;
    }
    fig.querySelector('.tp-photo-bar i').style.width = pct + '%';
  }

  /* ---------- the whole photo ---------- */
  const fullCache = new Map(); // server id -> Blob (the last few)
  async function fetchCloud(id){
    if(fullCache.has(id)) return fullCache.get(id);
    const r = await window.fetch(`/api/photos/${id}/file`, { credentials: 'same-origin' });
    if(!r.ok) throw Object.assign(new Error('photo ' + r.status), { status: r.status });
    const b = await r.blob();
    fullCache.set(id, b); if(fullCache.size > 6) fullCache.delete(fullCache.keys().next().value);
    return b;
  }
  const original = (p) => TP().original(p, fetchCloud);

  /* ---------- saving and deleting ---------- */
  async function saveList(list){
    if(!list.length || G.busy) return;
    G.busy = 'save'; paint();
    try{
      const got = [];
      for(const [i, p] of list.entries()){
        if(list.length > 1) note(t(`Przygotowanie zdjęć: ${i + 1} z ${list.length}…`, `Getting photos ready: ${i + 1} of ${list.length}…`));
        try{ got.push({ item: p, blob: await original(p) }); }catch(e){ got.push({ item: p, blob: null }); }
      }
      const ok = got.filter(x => x.blob), failed = got.length - ok.length;
      // On a computer several photos come as one ZIP file instead of a row of downloads.
      if(ok.length > 3 && !TP().phone() && window.JSZip){
        const zip = new window.JSZip(), names = new Set();
        for(const { item, blob } of ok){
          const ext = ((blob.type || item.type || '').split('/')[1] || 'jpg').replace('jpeg', 'jpg');
          let name = `${(item.takenAt || '').slice(0, 10) || 'zdjecie'}-${String(item.id || item.serverId).slice(0, 6)}.${ext}`;
          const folder = tripLabel(item.tripId).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'podroz';
          while(names.has(folder + '/' + name)) name = 'x' + name;
          names.add(folder + '/' + name); zip.folder(folder).file(name, blob);
        }
        const out = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(out); a.download = `zdjecia-z-podrozy-${new Date().toISOString().slice(0, 10)}.zip`;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
        note(t(`Pobrano ${nPhotos(ok.length)} w pliku ZIP.`, `Saved ${nPhotos(ok.length)} in a ZIP file.`));
      } else if(ok.length){
        await TP().saveItems(ok);
      }
      if(failed) note(t(`Nie udało się pobrać: ${nPhotos(failed)}. Sprawdź internet i spróbuj ponownie.`, `Could not get ${nPhotos(failed)}. Check your connection and try again.`));
      return ok.length > 0;
    } finally { G.busy = ''; paint(); }
  }
  async function deleteList(list){
    if(!list.length || G.busy) return false;
    const cloud = list.some(p => p.cloud), local = list.some(p => p.local);
    const ok = list.every(p => p.from) ? await ask(t(`Usunąć ${nPhotos(list.length)} z udostępnionych Ci?`, `Remove ${nPhotos(list.length)} from photos shared with you?`), {
      ok: t('Usuń', 'Remove'), danger: true, detail: t('Znikną tylko z Twojej listy. Zostaną na koncie osoby, która je udostępniła.', 'They only leave your list. They stay on the account of the person who shared them.') }) : await ask(list.length === 1 ? t('Usunąć to zdjęcie?', 'Delete this photo?') : t(`Usunąć ${nPhotos(list.length)}?`, `Delete ${nPhotos(list.length)}?`), {
      ok: t('Usuń', 'Delete'), danger: true,
      detail: [local ? t('Znikną z tej aplikacji na tym urządzeniu.', 'They are removed from the app on this device.') : '',
        cloud ? t('Kopie w chmurze też usuniemy i zwolni się miejsce na koncie.', 'Cloud copies are deleted too, which frees space on your account.') : '',
        list.some(p => p.sharedWith && p.sharedWith.length) ? t('Przestaną je widzieć także osoby, którym je udostępniasz.', 'People you share them with stop seeing them too.') : '',
        t('Zdjęcia w galerii telefonu zostają.', 'Photos in your phone gallery stay.')].filter(Boolean).join(' ') });
    if(!ok) return false;
    G.busy = 'delete';
    const bar = G.host && G.host.querySelector('.pg-selbar'); if(bar) bar.querySelectorAll('[data-pg-save],[data-pg-del]').forEach(b => b.disabled = true);
    let failed = 0;
    list.forEach(p => setRemoving(p.key, 2));
    for(const p of list){
      setRemoving(p.key, 5);
      try{ await TP().removeItem(p, pct => setRemoving(p.key, pct)); setRemoving(p.key, 100); }
      catch(e){ failed++; G.removing.delete(p.key); }
    }
    await new Promise(r => setTimeout(r, 350));
    for(const p of list) G.host && G.host.querySelector(`figure[data-pg-key="${CSS.escape(p.key)}"].removing`)?.classList.add('gone');
    await new Promise(r => setTimeout(r, 220));
    for(const p of list){ G.removing.delete(p.key); G.sel.delete(p.key); }
    G.busy = '';
    if(!G.sel.size && G.select) G.select = false;
    const done = list.length - failed;
    note(failed ? t(`Usunięto ${nPhotos(done)}, nie udało się: ${failed}. Spróbuj ponownie.`, `Deleted ${nPhotos(done)}, ${failed} failed. Please try again.`)
      : t(`Usunięto ${nPhotos(done)}.`, `Deleted ${nPhotos(done)}.`));
    await load(false);
    return done > 0; // the viewer keeps a photo that could not be deleted
  }

  /* ---------- the viewer ---------- */
  const V = { el: null, list: [], i: 0, url: '', before: null, title: '', fromTrip: false, layer: false, opening: false };
  // From the gallery the viewer walks through what the gallery shows; from a trip (view below), through that trip's list.
  function openViewer(key, list, opts){
    V.list = list || ordered(); V.i = Math.max(0, V.list.findIndex(p => p.key === key)); V.before = document.activeElement;
    V.fromTrip = !!list; V.title = (opts && opts.title) || '';
    if(!V.el){
      V.el = document.createElement('div'); V.el.className = 'pg-viewer'; V.el.setAttribute('role', 'dialog'); V.el.setAttribute('aria-modal', 'true'); V.el.setAttribute('data-pv-trap', '');
      V.el.addEventListener('click', viewerClick); V.el.addEventListener('keydown', viewerKey);
      swipe(V.el);
    }
    document.body.appendChild(V.el); document.documentElement.classList.add('pg-viewing');
    // Over the trip's sheet: the phone's Back button and Escape close the photo first, not the sheet under it.
    if(V.fromTrip && window.PVUI && window.PVUI.layer){ V.layer = true; window.PVUI.layer.enter('photo-viewer', () => closeViewer()); }
    showPhoto();
    requestAnimationFrame(() => { V.el.classList.add('show'); V.el.querySelector('[data-pv-close]')?.focus({ preventScroll: true }); });
  }
  function closeViewer(){
    if(!V.el || !V.el.isConnected) return;
    V.el.classList.remove('show'); document.documentElement.classList.remove('pg-viewing');
    const el = V.el; setTimeout(() => el.remove(), 160);
    if(V.url){ URL.revokeObjectURL(V.url); V.url = ''; }
    if(V.layer){ V.layer = false; window.PVUI.layer.leave('photo-viewer'); }
    V.before && V.before.isConnected && V.before.focus && V.before.focus({ preventScroll: true });
  }
  async function showPhoto(){
    const p = V.list[V.i]; if(!p){ closeViewer(); return; }
    // Only a small preview is left on this device: no cloud copy, and the whole photo is neither kept here nor in the
    // phone's gallery (deleted there, or a browser photo whose whole file stays in the gallery or files it came from).
    const previewOnly = p.local && !p.cloud && !p.full && (!p.ref || p.gone);
    const x = V.fromTrip || p.from ? null : trip(p.tripId), can = TP().canSave && TP().canSave() && !previewOnly;
    const head = p.from ? t(`Od: ${p.from.name}`, `From: ${p.from.name}`) : V.title || (V.fromTrip ? t('Zdjęcia z podróży', 'Trip photos') : tripLabel(p.tripId));
    const info = [p.placeName || p.caption, when(p.takenAt, { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(' · ');
    V.el.setAttribute('aria-label', t('Zdjęcie z podróży', 'Trip photo'));
    V.el.innerHTML = `<div class="pv-top"><button type="button" class="pv-btn" data-pv-close aria-label="${t('Zamknij', 'Close')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`
      + `<div class="pv-title"><strong>${esc(head)}</strong>${info ? `<small>${esc(info)}</small>` : ''}</div><span class="pv-count">${V.i + 1} / ${V.list.length}</span></div>`
      + `<div class="pv-stage"><img class="pv-img" alt="${esc(p.caption || p.placeName || t('Zdjęcie z podróży', 'Trip photo'))}"><span class="pv-load" hidden><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i></span>`
      + (V.i > 0 ? `<button type="button" class="pv-nav prev" data-pv-go="-1" aria-label="${t('Poprzednie zdjęcie', 'Previous photo')}"><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>` : '')
      + (V.i < V.list.length - 1 ? `<button type="button" class="pv-nav next" data-pv-go="1" aria-label="${t('Następne zdjęcie', 'Next photo')}"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>` : '') + `</div>`
      + `<div class="pv-bottom">${can ? `<button type="button" class="pv-act" data-pv-save><i class="fa-solid fa-download" aria-hidden="true"></i><span>${t('Pobierz', 'Save')}</span></button>` : ''}`
      + (!p.from && canShare() ? `<button type="button" class="pv-act" data-pv-share><i class="fa-solid fa-user-plus" aria-hidden="true"></i><span>${t('Udostępnij', 'Share')}${p.sharedWith && p.sharedWith.length ? ` (${p.sharedWith.length})` : ''}</span></button>` : '')
      + (x ? `<button type="button" class="pv-act" data-pv-trip><i class="fa-solid fa-suitcase" aria-hidden="true"></i><span>${t('Podróż', 'Trip')}</span></button>` : '')
      + `<button type="button" class="pv-act danger" data-pv-del><i class="fa-regular fa-trash-can" aria-hidden="true"></i><span>${t('Usuń', 'Delete')}</span></button></div>`;
    const img = V.el.querySelector('.pv-img'), spin = V.el.querySelector('.pv-load');
    const why = (gone) => { if(V.list[V.i] !== p || V.el.querySelector('.pv-why')) return;
      img.closest('.pv-stage').insertAdjacentHTML('beforeend', `<p class="pv-why"><i class="fa-solid fa-${gone ? 'link-slash' : 'circle-info'}" aria-hidden="true"></i> ${gone
        ? t('To zdjęcie usunięto z galerii telefonu. W aplikacji został tylko mały podgląd.', 'This photo was deleted from the phone gallery. Only a small preview is left in the app.')
        : t('Aplikacja trzyma tylko mały podgląd. Całe zdjęcie jest w galerii lub plikach, z których je dodano.', 'The app keeps only a small preview. The whole photo is in the gallery or files you added it from.')}</p>`); };
    // Nothing to show (not readable on this device, cloud copy unreachable): a clear note instead of a broken picture.
    const missing = () => {
      if(V.list[V.i] !== p) return;
      const stage = img.closest('.pv-stage'); stage.classList.add('no-thumb'); img.onerror = null; img.removeAttribute('src');
      if(!stage.querySelector('.pv-missing')) stage.insertAdjacentHTML('beforeend', `<p class="pv-missing">${p.local
        ? t('Nie da się odczytać tego zdjęcia na tym urządzeniu. Możesz je usunąć.', 'This photo cannot be read on this device. You can delete it.')
        : t('Nie udało się pobrać zdjęcia z chmury. Spróbuj później albo je usuń.', 'Could not get this photo from the cloud. Try later or delete it.')}</p>`);
    };
    // The small picture at once, the whole photo when it has come (a format the browser cannot show keeps the small one).
    let small = await TP().tileUrl(p).catch(() => ''); if(V.list[V.i] !== p) return;
    if(small){ img.onerror = () => { small = ''; missing(); }; img.src = small; }
    spin.hidden = false;
    try{
      const blob = await original(p); if(V.list[V.i] !== p) return;
      if(blob){
        const u = URL.createObjectURL(blob), prev = V.url; V.url = u;
        img.onerror = () => { if(small){ img.onerror = missing; img.src = small; } else missing(); };
        img.src = u; if(prev) setTimeout(() => URL.revokeObjectURL(prev), 1000);
      } else if(!small) missing();
      else if(p.local && !p.cloud) why(!!p.ref);
    }catch(e){ if(!small) missing(); }
    finally{ if(V.list[V.i] === p) spin.hidden = true; }
  }
  // A tile in a trip's „Zdjęcia z podróży” (app.photos.js): keys are the tiles in the order the sheet shows them
  // ('l:' + local id, 'c:' + cloud id, as in library()); a photo the list does not have yet is looked up once more.
  async function view(keys, key, opts){
    if(!TP() || !TP().library || V.opening || (V.el && V.el.isConnected)) return;
    V.opening = true;
    try{
      const pick = (d) => d ? keys.map(k => d.photos.find(p => p.key === k)).filter(Boolean) : [];
      let list = pick(await TP().library().catch(() => null));
      if(!list.some(p => p.key === key)) list = pick(await TP().library({ fresh: true }).catch(() => null));
      if(!G.data) G.data = await TP().library().catch(() => null); // „Udostępnij” needs to know who is signed in
      if(list.some(p => p.key === key)) openViewer(key, list, opts);
    } finally { V.opening = false; }
  }
  /* ---------- showing photos to other people ---------- */
  function openShare(list){
    window.PVPhotoShare.open(list, { t, onDone: async () => {
      // Fresh data for the tiles and, when a photo is open, for the viewer (its list holds the items as they were).
      G.loading = false; await load(true);
      if(V.el && V.el.isConnected){ V.list = V.list.map(p => byKey(p.key) || p); showPhoto(); }
    } });
  }
  function go(d){ const i = V.i + d; if(i < 0 || i >= V.list.length) return; V.i = i; showPhoto(); }
  async function viewerClick(e){
    const b = (s) => e.target.closest(s);
    if(b('[data-pv-close]') || e.target.classList.contains('pv-stage')){ closeViewer(); return; }
    const nav = b('[data-pv-go]'); if(nav){ go(+nav.dataset.pvGo); return; }
    const p = V.list[V.i]; if(!p) return;
    if(b('[data-pv-save]')){ await saveList([p]); return; }
    if(b('[data-pv-share]')){ openShare([p]); return; }
    if(b('[data-pv-trip]')){ closeViewer(); G.ctx && G.ctx.open(p.tripId); return; }
    if(b('[data-pv-del]')){
      const btn = b('[data-pv-del]'); btn.disabled = true;
      const done = await deleteList([p]);
      btn.disabled = false;
      if(!done) return;
      V.list.splice(V.i, 1); if(V.i >= V.list.length) V.i = V.list.length - 1;
      if(V.i < 0) closeViewer(); else showPhoto();
    }
  }
  function viewerKey(e){
    if(e.key === 'Escape'){ e.preventDefault(); closeViewer(); }
    else if(e.key === 'ArrowLeft') go(-1);
    else if(e.key === 'ArrowRight') go(1);
    else if(e.key === 'Tab'){ const f = [...V.el.querySelectorAll('button:not([disabled])')], i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus(); }
  }
  function swipe(el){
    let sx = 0, sy = 0, on = false;
    el.addEventListener('pointerdown', e => { if(e.pointerType === 'mouse' || !e.target.closest('.pv-stage')) return; on = true; sx = e.clientX; sy = e.clientY; });
    el.addEventListener('pointerup', e => { if(!on) return; on = false; const dx = e.clientX - sx, dy = e.clientY - sy;
      if(Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1); else if(dy > 90 && dy > Math.abs(dx) * 1.5) closeViewer(); });
    el.addEventListener('pointercancel', () => { on = false; });
  }

  /* ---------- clicks on the page ---------- */
  function startSelect(key){ G.select = true; if(key) G.sel.add(key); paint(); }
  function onClick(e){
    if(G.longPressed){ G.longPressed = false; e.preventDefault(); return; }
    const b = (s) => e.target.closest(s);
    let x;
    if(b('[data-pg-close]')){ G.ctx && G.ctx.close(); return; }
    if(b('[data-pg-select]')){ G.select = !G.select; if(!G.select) G.sel.clear(); paint(); return; }
    if(b('[data-pg-done]')){ G.select = false; G.sel.clear(); paint(); return; }
    if(b('[data-pg-all]')){ const list = shown(); if(list.every(p => G.sel.has(p.key))) list.forEach(p => G.sel.delete(p.key)); else list.forEach(p => G.sel.add(p.key)); paint(); return; }
    if((x = b('[data-pg-view]'))){ if((curView() === 'shared') !== (x.dataset.pgView === 'shared')) G.sel.clear(); G.view = x.dataset.pgView; paint(); const sc = G.host && G.host.querySelector('.pg-scroll'); if(sc) sc.scrollTop = 0; return; }
    if((x = b('[data-pg-group]'))){ const keys = x.dataset.pgGroup.split(' '), every = keys.every(k => G.sel.has(k)); keys.forEach(k => every ? G.sel.delete(k) : G.sel.add(k)); paint(); return; }
    if((x = b('[data-pg-trip]'))){ G.ctx && G.ctx.open(x.dataset.pgTrip); return; }
    if(b('[data-pg-share]')){ openShare(shown().filter(p => G.sel.has(p.key))); return; }
    if(b('[data-pg-save]')){ saveList([...all(), ...shared()].filter(p => G.sel.has(p.key))).then(ok => { if(ok){ G.select = false; G.sel.clear(); paint(); } }); return; }
    if(b('[data-pg-del]')){ deleteList([...all(), ...shared()].filter(p => G.sel.has(p.key))); return; }
    if((x = b('[data-pg-tile]'))){
      const k = x.dataset.pgTile;
      if(G.removing.has(k)) return;
      if(G.select){ G.sel.has(k) ? G.sel.delete(k) : G.sel.add(k); paint(); G.host.querySelector(`[data-pg-tile="${CSS.escape(k)}"]`)?.focus({ preventScroll: true }); return; }
      openViewer(k);
    }
  }
  // Holding a photo starts selecting, as in a phone's gallery.
  function longPress(host){
    let timer = null, sx = 0, sy = 0;
    const stop = () => { clearTimeout(timer); timer = null; };
    host.addEventListener('pointerdown', e => {
      G.longPressed = false;
      const tile = e.target.closest('[data-pg-tile]'); if(!tile || G.select || e.button > 0) return;
      sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => { timer = null; G.longPressed = true; navigator.vibrate && navigator.vibrate(15); startSelect(tile.dataset.pgTile); }, 480);
    });
    host.addEventListener('pointermove', e => { if(timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) stop(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => host.addEventListener(n, stop));
    host.addEventListener('contextmenu', e => { if(e.target.closest('[data-pg-tile]') && e.pointerType !== 'mouse' && (G.longPressed || G.select)) e.preventDefault(); });
  }

  function bind(ctx){
    if(ctx && ctx.t) t = ctx.t;
    G.ctx = ctx || G.ctx;
    if(!G.subscribed && TP() && TP().onChange){ TP().onChange(onChange); G.subscribed = true; }
  }
  // Section 01 on the Podróże page.
  function section(host, ctx){
    if(!host) return;
    bind(ctx);
    if(G.section !== host){ G.section = host; host.addEventListener('click', e => { if(e.target.closest('[data-mp-open]')) G.ctx && G.ctx.openGallery(); }); }
    paint(); load(false);
  }
  // The gallery over the page; the address (/my-trips#photos) and the back button are app.js's.
  function open(ctx){
    bind(ctx);
    if(!G.host){
      const el = document.createElement('div'); el.className = 'pg-layer'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', t('Moje zdjęcia', 'My photos'));
      el.addEventListener('click', onClick); longPress(el);
      document.addEventListener('keydown', e => { if(e.key === 'Escape' && !e.defaultPrevented && el.isConnected && !(V.el && V.el.isConnected) && !document.querySelector('.ask-layer')){ e.preventDefault(); G.ctx && G.ctx.close(); } });
      G.host = el;
    }
    if(!G.host.isConnected){
      G.before = document.activeElement;
      document.body.appendChild(G.host); document.documentElement.classList.add('pg-open');
      paint(); requestAnimationFrame(() => { G.host.classList.add('show'); G.host.querySelector('[data-pg-close]')?.focus({ preventScroll: true }); });
    } else paint();
    load(false);
  }
  function close(){
    if(!G.host || !G.host.isConnected) return;
    closeViewer();
    G.select = false; G.sel.clear();
    G.host.classList.remove('show'); G.host.remove(); document.documentElement.classList.remove('pg-open');
    G.before && G.before.isConnected && G.before.focus && G.before.focus({ preventScroll: true });
  }
  function prefetch(){ if(!G.data && !G.loading && TP() && TP().library) load(false); }
  window.PVGallery = { section, open, close, prefetch, view, isOpen: () => !!(G.host && G.host.isConnected) };
})();
