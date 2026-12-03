"use strict";
/* Podróże → Zdjęcia (/my-trips#photos): every photo of every trip in one place.
   Two views: „01 Wszystkie zdjęcia” (all photos, newest first, by month) and „02 Podróże” (photos grouped by trip).
   A photo opens full screen (swipe or arrows to the next one); from there or after „Zaznacz” several at once can be
   saved to the phone or computer, or deleted. Deleting removes the photo everywhere it is (this device, the upload
   queue, the cloud copy), with the same progress bar on the tile as on the trip page. The data and the removal come
   from TripPhotos (app.photos.js); grids show only small previews, the whole photo is fetched for the viewer and for
   saving. */
(function(){
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const en = () => document.documentElement.lang === 'en';
  const TP = () => window.TripPhotos;
  const note = (text, undo) => { if(typeof window.toast === 'function') window.toast(text, undo); };
  const ask = (msg, opts) => window.askConfirm ? window.askConfirm(msg, opts) : Promise.resolve(confirm(msg));
  const PER_TRIP = 9;
  const G = { tab: 'all', select: false, sel: new Set(), open: new Set(), removing: new Map(), data: null, loading: false, host: null, ctx: null, busy: '' };
  let t = (pl, en_) => en() ? en_ : pl;

  const nPhotos = (k) => en() ? `${k} ${k === 1 ? 'photo' : 'photos'}`
    : `${k} ${k === 1 ? 'zdjęcie' : k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 12 || k % 100 > 14) ? 'zdjęcia' : 'zdjęć'}`;
  const pl3 = (k, one, few, many) => k === 1 ? one : k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 12 || k % 100 > 14) ? few : many;
  const size = (n) => { const gb = n / 1024 ** 3, v = gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(0, Math.round(n / 1024 ** 2))} MB`; return en() ? v : v.replace('.', ','); };
  const when = (iso, o) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(en() ? 'en-GB' : 'pl-PL', o); };
  const trip = (tid) => (G.ctx && G.ctx.trips.find(x => x.tid === tid)) || null;
  const tripLabel = (tid) => { const x = trip(tid); return x ? x.name : t('Podróż, której już nie ma', 'A trip that is gone'); };
  const all = () => (G.data && G.data.photos) || [];
  const byKey = (k) => all().find(x => x.key === k);
  // The order the viewer walks through: what the current view shows, top to bottom.
  function ordered(){
    const list = all().slice().sort((a, b) => String(b.takenAt).localeCompare(String(a.takenAt)));
    if(G.tab === 'all') return list;
    return groups(list).flatMap(g => g.list);
  }
  // Trips, newest trip first; photos of a trip in the order they were taken. Trips no longer saved come last.
  function groups(list){
    const m = new Map();
    for(const p of list){ if(!m.has(p.tripId)) m.set(p.tripId, []); m.get(p.tripId).push(p); }
    return [...m].map(([tid, ps]) => ({ tid, trip: trip(tid), list: ps.sort((a, b) => String(a.takenAt).localeCompare(String(b.takenAt))) }))
      .sort((a, b) => (!!b.trip - !!a.trip) || String((b.trip && b.trip.day) || b.list[0].takenAt).localeCompare(String((a.trip && a.trip.day) || a.list[0].takenAt)));
  }

  /* ---------- loading ---------- */
  async function load(fresh){
    if(!TP() || !TP().library || G.loading) return;
    G.loading = true;
    try{ G.data = await TP().library({ fresh }); }
    catch(e){ console.warn('gallery', e); if(!G.data) G.data = { photos: [], usage: null, error: true }; }
    finally{ G.loading = false; }
    // Photos gone meanwhile (deleted on another device) leave the selection.
    const keys = new Set(all().map(x => x.key)); for(const k of [...G.sel]) if(!keys.has(k)) G.sel.delete(k);
    paint();
  }
  let reloadTimer = null;
  const onChange = () => { if(!G.host || !G.host.isConnected || G.busy) return; clearTimeout(reloadTimer); reloadTimer = setTimeout(() => load(false), 250); };

  /* ---------- painting ---------- */
  function tileHtml(p){
    const label = [p.placeName || p.caption, when(p.takenAt, { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(', ') || t('Zdjęcie z podróży', 'Trip photo');
    if(G.removing.has(p.key)) return `<figure class="pg-tile tp-photo removing" data-pg-key="${esc(p.key)}"><img data-pg-img="${esc(p.key)}" alt="">`
      + `<figcaption class="tp-photo-busy"><span class="tp-photo-bar"><i style="width:${G.removing.get(p.key)}%"></i></span>${t('Usuwanie…', 'Removing…')}</figcaption></figure>`;
    const on = G.sel.has(p.key);
    const badge = p.risk ? `<span class="tp-photo-risk" title="${t('Tylko w tej przeglądarce', 'Only in this browser')}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></span>`
      : p.cloud ? `<span class="tp-photo-cloud" title="${p.local ? t('Kopia jest w chmurze', 'Copied to the cloud') : t('Tylko w chmurze', 'Only in the cloud')}"><i class="fa-solid fa-cloud" aria-hidden="true"></i></span>` : '';
    return `<figure class="pg-tile tp-photo${on ? ' is-sel' : ''}" data-pg-key="${esc(p.key)}"><img data-pg-img="${esc(p.key)}" alt="" decoding="async">${badge}`
      + `<button type="button" class="pg-hit" data-pg-tile="${esc(p.key)}" ${G.select ? `aria-pressed="${on}"` : ''} aria-label="${esc(G.select ? `${t('Zaznacz', 'Select')}: ${label}` : `${t('Otwórz zdjęcie', 'Open photo')}: ${label}`)}"></button>`
      + (G.select ? `<span class="pg-check" aria-hidden="true"><i class="fa-solid fa-check"></i></span>` : '') + `</figure>`;
  }
  function allHtml(){
    const months = new Map();
    for(const p of ordered()){
      const k = String(p.takenAt).slice(0, 7);
      if(!months.has(k)) months.set(k, []);
      months.get(k).push(p);
    }
    return [...months].map(([k, list]) => {
      const name = k.length === 7 ? when(k + '-15', { month: 'long', year: 'numeric' }) : t('Bez daty', 'No date');
      return `<section class="pg-group"><h3 class="pg-h"><span>${esc(name)}</span> <small>${esc(nPhotos(list.length))}</small>${G.select ? selGroupBtn(list) : ''}</h3><div class="pg-grid">${list.map(tileHtml).join('')}</div></section>`;
    }).join('');
  }
  const selGroupBtn = (list) => { const every = list.every(p => G.sel.has(p.key));
    return `<button type="button" class="pg-link" data-pg-group="${esc(list.map(p => p.key).join(' '))}">${every ? t('Odznacz', 'Deselect') : t('Zaznacz wszystkie', 'Select all')}</button>`; };
  function tripsHtml(){
    return groups(all()).map(g => {
      const open = G.open.has(g.tid) || G.select, shown = open ? g.list : g.list.slice(0, PER_TRIP), bytes = g.list.reduce((s, p) => s + (p.size || 0), 0);
      const sub = [g.trip && g.trip.dates, nPhotos(g.list.length), bytes ? size(bytes) : ''].filter(Boolean).join(' · ');
      return `<section class="pg-group pg-trip"><header class="pg-trip-head"><span class="pg-trip-name"><strong>${esc(tripLabel(g.tid))}</strong><small>${esc(sub)}</small></span>`
        + (G.select ? selGroupBtn(g.list) : g.trip ? `<button type="button" class="pg-link" data-pg-trip="${esc(g.tid)}">${t('Otwórz podróż', 'Open trip')} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>` : '')
        + `</header><div class="pg-grid">${shown.map(tileHtml).join('')}</div>`
        + (g.list.length > PER_TRIP && !G.select ? `<button type="button" class="pg-link pg-more" data-pg-more="${esc(g.tid)}">${open ? t('Pokaż mniej', 'Show less') : t(`Pokaż wszystkie (${g.list.length})`, `Show all (${g.list.length})`)}</button>` : '')
        + `</section>`;
    }).join('');
  }
  function barHtml(){
    if(!G.select) return '';
    const n = G.sel.size, can = TP() && TP().canSave && TP().canSave();
    return `<div class="pg-selbar" role="toolbar" aria-label="${t('Zaznaczone zdjęcia', 'Selected photos')}">`
      + `<button type="button" class="pg-selbar-x" data-pg-done aria-label="${t('Zakończ zaznaczanie', 'Stop selecting')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`
      + `<span class="pg-selbar-n" aria-live="polite">${n ? (en() ? `${n} selected` : `Zaznaczono: ${n}`) : t('Wybierz zdjęcia', 'Pick photos')}</span>`
      + (L => `<button type="button" class="pg-selbar-btn" data-pg-all aria-label="${L}"><i class="fa-solid fa-check-double" aria-hidden="true"></i><span>${L}</span></button>`)(n === all().length && n ? t('Odznacz wszystkie', 'Select none') : t('Zaznacz wszystkie', 'Select all'))
      + (can ? `<button type="button" class="pg-selbar-btn" data-pg-save aria-label="${t('Pobierz zaznaczone', 'Save selected')}" ${n && !G.busy ? '' : 'disabled'}><i class="fa-solid fa-download" aria-hidden="true"></i><span>${t('Pobierz', 'Save')}</span></button>` : '')
      + `<button type="button" class="pg-selbar-btn danger" data-pg-del aria-label="${t('Usuń zaznaczone', 'Delete selected')}" ${n && !G.busy ? '' : 'disabled'}><i class="fa-regular fa-trash-can" aria-hidden="true"></i><span>${t('Usuń', 'Delete')}</span></button></div>`;
  }
  // 01 starts with a summary: how many photos and trips, and how much of the cloud space they take and what is left.
  function summaryHtml(list, trips){
    const u = G.data.usage, local = list.filter(p => p.local).length;
    const stat = (n, label) => `<div class="pg-stat"><b>${esc(n)}</b><small>${esc(label)}</small></div>`;
    const stats = stat(list.length, en() ? (list.length === 1 ? 'photo' : 'photos') : pl3(list.length, 'zdjęcie', 'zdjęcia', 'zdjęć'))
      + stat(trips, en() ? (trips === 1 ? 'trip' : 'trips') : pl3(trips, 'podróż', 'podróże', 'podróży'))
      + (u ? stat(size(u.used), t('w chmurze', 'in the cloud')) : stat(local, t('na tym urządzeniu', 'on this device')));
    let quota = '';
    if(u && u.limit){
      const pct = Math.min(100, Math.round(100 * u.used / u.limit)), left = Math.max(0, u.limit - u.used), tone = pct >= 100 ? 'full' : pct >= 90 ? 'warn' : '';
      const hint = pct >= 100 ? t('Brak miejsca: nowe zdjęcia zostają tylko w telefonie. Usuń niepotrzebne, aby zrobić miejsce.', 'No space left: new photos stay on your phone only. Delete some to make room.')
        : t(`Zostało ${size(left)} na zdjęcia ze wszystkich podróży.`, `${size(left)} left for photos from all your trips.`);
      quota = `<div class="pg-quota${tone ? ' is-' + tone : ''}"><div class="pg-quota-top"><strong>${t(`Miejsce w chmurze: ${size(u.used)} z ${size(u.limit)}`, `Cloud space: ${size(u.used)} of ${size(u.limit)}`)}</strong><span>${pct}%</span></div>`
        + `<div class="pg-quota-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${t('Wykorzystane miejsce w chmurze', 'Cloud space used')}"><i style="width:${Math.max(pct, u.used ? 1 : 0)}%"></i></div>`
        + `<small>${esc(hint)}</small></div>`;
    }
    return `<section class="pg-sum" aria-label="${t('Podsumowanie zdjęć', 'Photos summary')}"><div class="pg-stats">${stats}</div>${quota}</section>`;
  }
  function paint(){
    const host = G.host; if(!host || !host.isConnected) return;
    const list = all(), trips = new Set(list.map(p => p.tripId)).size;
    const tab = (k, num, pl, en_, count) => `<button type="button" role="tab" class="pg-tab${G.tab === k ? ' on' : ''}" data-pg-tab="${k}" aria-selected="${G.tab === k}"><span class="pg-num">${num}</span> ${t(pl, en_)}${G.data ? ` <small>${count}</small>` : ''}</button>`;
    let body;
    if(!G.data) body = `<p class="pg-note"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${t('Wczytywanie zdjęć…', 'Loading photos…')}</p>`;
    else if(!list.length) body = `<div class="empty-note pg-empty"><i class="fa-regular fa-images" aria-hidden="true"></i><p>${t('Nie masz jeszcze zdjęć z podróży. Dodasz je na stronie podróży, w „Zdjęcia z podróży”.', 'No trip photos yet. Add them on a trip’s page, under “Trip photos”.')}</p></div>`;
    else body = G.tab === 'all' ? allHtml() : tripsHtml();
    const foot = [G.data && !G.data.signedIn ? t('Widzisz zdjęcia z tego urządzenia. Zaloguj się, aby zobaczyć też te z chmury.', 'You see the photos on this device. Sign in to see your cloud photos too.') : '',
      G.data && G.data.error ? t('Nie udało się wczytać zdjęć z chmury.', 'Could not load your cloud photos.') : ''].filter(Boolean);
    const scroll = window.scrollY;
    host.innerHTML = `<div class="pg${G.select ? ' is-selecting' : ''}"><div class="pg-bar"><div class="pg-tabs" role="tablist" aria-label="${t('Widok zdjęć', 'Photos view')}">`
      + tab('all', '01', 'Wszystkie zdjęcia', 'All photos', list.length) + tab('trips', '02', 'Podróże', 'Trips', trips) + `</div></div>`
      + (G.data && G.tab === 'all' ? summaryHtml(list, trips) : '')
      + (foot.length || list.length ? `<div class="pg-sub"><p class="pg-foot">${foot.map(esc).join(' · ')}</p>`
      + (list.length ? `<button type="button" class="btn-ghost pg-select-btn" data-pg-select aria-pressed="${G.select}"><i class="fa-regular fa-${G.select ? 'square-check' : 'square'}" aria-hidden="true"></i> ${G.select ? t('Gotowe', 'Done') : t('Zaznacz', 'Select')}</button>` : '')
      + `</div>` : '') + `<div class="pg-body">${body}</div>${barHtml()}</div>`;
    if(Math.abs(window.scrollY - scroll) > 1) window.scrollTo(0, scroll);
    hydrate();
  }
  // Small pictures load as their tiles come near the screen.
  let obs = null;
  function hydrate(){
    if(obs) obs.disconnect();
    const imgs = [...G.host.querySelectorAll('img[data-pg-img]')];
    const load1 = (img) => { const p = byKey(img.dataset.pgImg); if(!p || img.dataset.done) return; img.dataset.done = '1';
      TP().tileUrl(p).then(u => { if(u) img.src = u; else img.closest('figure')?.classList.add('no-thumb'); }).catch(() => {}); };
    if(!('IntersectionObserver' in window)){ imgs.forEach(load1); return; }
    obs = new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ load1(e.target); obs.unobserve(e.target); } }), { rootMargin: '400px' });
    imgs.forEach(i => obs.observe(i));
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
    const ok = await ask(list.length === 1 ? t('Usunąć to zdjęcie?', 'Delete this photo?') : t(`Usunąć ${nPhotos(list.length)}?`, `Delete ${nPhotos(list.length)}?`), {
      ok: t('Usuń', 'Delete'), danger: true,
      detail: [local ? t('Znikną z tej aplikacji na tym urządzeniu.', 'They are removed from the app on this device.') : '',
        cloud ? t('Kopie w chmurze też usuniemy i zwolni się miejsce na koncie.', 'Cloud copies are deleted too, which frees space on your account.') : '',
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
    return true;
  }

  /* ---------- the viewer ---------- */
  const V = { el: null, list: [], i: 0, url: '', before: null };
  function openViewer(key){
    V.list = ordered(); V.i = Math.max(0, V.list.findIndex(p => p.key === key)); V.before = document.activeElement;
    if(!V.el){
      V.el = document.createElement('div'); V.el.className = 'pg-viewer'; V.el.setAttribute('role', 'dialog'); V.el.setAttribute('aria-modal', 'true');
      V.el.addEventListener('click', viewerClick); V.el.addEventListener('keydown', viewerKey);
      swipe(V.el);
    }
    document.body.appendChild(V.el); document.documentElement.classList.add('pg-viewing');
    showPhoto();
    requestAnimationFrame(() => { V.el.classList.add('show'); V.el.querySelector('[data-pv-close]')?.focus({ preventScroll: true }); });
  }
  function closeViewer(){
    if(!V.el || !V.el.isConnected) return;
    V.el.classList.remove('show'); document.documentElement.classList.remove('pg-viewing');
    const el = V.el; setTimeout(() => el.remove(), 160);
    if(V.url){ URL.revokeObjectURL(V.url); V.url = ''; }
    V.before && V.before.isConnected && V.before.focus && V.before.focus({ preventScroll: true });
  }
  async function showPhoto(){
    const p = V.list[V.i]; if(!p){ closeViewer(); return; }
    const x = trip(p.tripId), can = TP().canSave && TP().canSave();
    const info = [p.placeName || p.caption, when(p.takenAt, { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(' · ');
    V.el.setAttribute('aria-label', t('Zdjęcie z podróży', 'Trip photo'));
    V.el.innerHTML = `<div class="pv-top"><button type="button" class="pv-btn" data-pv-close aria-label="${t('Zamknij', 'Close')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`
      + `<div class="pv-title"><strong>${esc(tripLabel(p.tripId))}</strong>${info ? `<small>${esc(info)}</small>` : ''}</div><span class="pv-count">${V.i + 1} / ${V.list.length}</span></div>`
      + `<div class="pv-stage"><img class="pv-img" alt="${esc(p.caption || p.placeName || t('Zdjęcie z podróży', 'Trip photo'))}"><span class="pv-load" hidden><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i></span>`
      + (V.i > 0 ? `<button type="button" class="pv-nav prev" data-pv-go="-1" aria-label="${t('Poprzednie zdjęcie', 'Previous photo')}"><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>` : '')
      + (V.i < V.list.length - 1 ? `<button type="button" class="pv-nav next" data-pv-go="1" aria-label="${t('Następne zdjęcie', 'Next photo')}"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>` : '') + `</div>`
      + `<div class="pv-bottom">${can ? `<button type="button" class="pv-act" data-pv-save><i class="fa-solid fa-download" aria-hidden="true"></i><span>${t('Pobierz', 'Save')}</span></button>` : ''}`
      + (x ? `<button type="button" class="pv-act" data-pv-trip><i class="fa-solid fa-suitcase" aria-hidden="true"></i><span>${t('Podróż', 'Trip')}</span></button>` : '')
      + `<button type="button" class="pv-act danger" data-pv-del><i class="fa-regular fa-trash-can" aria-hidden="true"></i><span>${t('Usuń', 'Delete')}</span></button></div>`;
    const img = V.el.querySelector('.pv-img'), spin = V.el.querySelector('.pv-load');
    // The small picture at once, the whole photo when it has come (a format the browser cannot show keeps the small one).
    const small = await TP().tileUrl(p).catch(() => ''); if(V.list[V.i] !== p) return;
    if(small) img.src = small;
    spin.hidden = false;
    try{
      const blob = await original(p); if(V.list[V.i] !== p) return;
      if(blob){
        const u = URL.createObjectURL(blob), prev = V.url; V.url = u;
        img.onerror = () => { if(small) img.src = small; img.onerror = null; };
        img.src = u; if(prev) setTimeout(() => URL.revokeObjectURL(prev), 1000);
      }
    }catch(e){ if(!small) img.closest('.pv-stage').classList.add('no-thumb'); }
    finally{ if(V.list[V.i] === p) spin.hidden = true; }
  }
  function go(d){ const i = V.i + d; if(i < 0 || i >= V.list.length) return; V.i = i; showPhoto(); }
  async function viewerClick(e){
    const b = (s) => e.target.closest(s);
    if(b('[data-pv-close]') || e.target.classList.contains('pv-stage')){ closeViewer(); return; }
    const nav = b('[data-pv-go]'); if(nav){ go(+nav.dataset.pvGo); return; }
    const p = V.list[V.i]; if(!p) return;
    if(b('[data-pv-save]')){ await saveList([p]); return; }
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
    if((x = b('[data-pg-tab]'))){ G.tab = x.dataset.pgTab; try{ localStorage.setItem('podavo.photos.tab', G.tab); }catch(err){} paint(); G.host.querySelector(`[data-pg-tab="${G.tab}"]`)?.focus(); return; }
    if(b('[data-pg-select]')){ G.select = !G.select; if(!G.select) G.sel.clear(); paint(); return; }
    if(b('[data-pg-done]')){ G.select = false; G.sel.clear(); paint(); return; }
    if(b('[data-pg-all]')){ if(G.sel.size === all().length) G.sel.clear(); else all().forEach(p => G.sel.add(p.key)); paint(); return; }
    if((x = b('[data-pg-group]'))){ const keys = x.dataset.pgGroup.split(' '), every = keys.every(k => G.sel.has(k)); keys.forEach(k => every ? G.sel.delete(k) : G.sel.add(k)); paint(); return; }
    if((x = b('[data-pg-more]'))){ const k = x.dataset.pgMore; G.open.has(k) ? G.open.delete(k) : G.open.add(k); paint(); return; }
    if((x = b('[data-pg-trip]'))){ G.ctx && G.ctx.open(x.dataset.pgTrip); return; }
    if(b('[data-pg-save]')){ saveList(all().filter(p => G.sel.has(p.key))).then(ok => { if(ok){ G.select = false; G.sel.clear(); paint(); } }); return; }
    if(b('[data-pg-del]')){ deleteList(all().filter(p => G.sel.has(p.key))); return; }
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

  function render(host, ctx){
    if(!host) return;
    if(ctx && ctx.t) t = ctx.t;
    G.ctx = ctx || G.ctx;
    if(G.host !== host){
      G.host = host;
      host.addEventListener('click', onClick);
      longPress(host);
      try{ const s = localStorage.getItem('podavo.photos.tab'); if(s === 'all' || s === 'trips') G.tab = s; }catch(e){}
    }
    if(!G.subscribed && TP() && TP().onChange){ TP().onChange(onChange); G.subscribed = true; }
    paint();
    load(false);
  }
  // Moje podróże loads the list in the background, so Zdjęcia opens with the photos already there.
  function prefetch(){ if(!G.data && !G.loading && TP() && TP().library) load(false); }
  window.PVGallery = { render, prefetch };
})();
