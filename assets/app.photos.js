"use strict";
/* Trip photos, local first, without a second copy of each photo.
   The app keeps a small preview of every photo on this device (IndexedDB) and shows the grids from it. The whole photo
   is not copied into the app once it has another home: in the Android app a photo is a link to the phone's gallery
   (GalleryRefPlugin.java, read again when the photo is opened); a photo with a cloud copy is fetched from the cloud;
   in the browser the whole photo stays in the gallery or files it was picked from, and the app shows the preview.
   The whole photo is kept only while it has nowhere else to be (needsBlob below). A gallery photo deleted from the
   phone shows as deleted, with its preview. The browser's storage alone is not a safe
   place (it can be cleared or fail to store a photo), so every photo must also have a durable copy: the phone's
   gallery or files, or the cloud. Photos picked from the gallery or files are already there, and in the app a camera
   shot is saved to the gallery. A camera shot in the browser has no other copy: it is saved to the phone at once
   (a download; on iPhone Safari allows that only after a tap, so a notice with a button stays until it is saved).
   Saving camera shots to the device can be turned off (DEVICE_KEY); then the cloud copy or the notice's button is
   the way to keep them, and the page warns before it is left while any photo is still at risk. Copying photos to the cloud (the account) is an option the traveller turns on; it uploads in
   chunks that resume after a dropped connection (the server says how many bytes it already has).
   cloudAllowed() is the one place that decides whether the cloud option is offered, so it can later be limited to a
   paid plan without touching the rest.
   On a trip somebody else shared with me my photos are mine: they always go to my own account (accountTrips), and the
   others see only those I share with them in Moje zdjęcia (app.photoshare.js). */
(function(){
  const DB_NAME = 'onward-photos', QUEUE = 'uploads', LOCAL = 'photos';
  const CLOUD_KEY = 'onward.photosCloud';
  // Whether a camera shot is also saved to this device's gallery (on unless the traveller turns it off; per device).
  // app.native.js reads the same key for the app camera's saveToGallery.
  const DEVICE_KEY = 'pv.photos.toDevice';
  function deviceSaveOn(){ try{ return localStorage.getItem(DEVICE_KEY) !== '0'; }catch(e){ return true; } }
  function setDeviceSave(on){ try{ localStorage.setItem(DEVICE_KEY, on ? '1' : '0'); }catch(e){} }
  const en = () => document.documentElement.lang === 'en';
  const t = (pl, en_) => en() ? en_ : pl;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const listeners = new Set();
  let running = false, retryTimer = null;

  /* ---------- storage ---------- */
  let dbOpen = null;
  function db(){
    if(dbOpen) return dbOpen;
    dbOpen = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = (e) => {
        const d = req.result;
        if(!d.objectStoreNames.contains(QUEUE)) d.createObjectStore(QUEUE, { keyPath: 'id' });
        if(!d.objectStoreNames.contains(LOCAL)){
          const local = d.createObjectStore(LOCAL, { keyPath: 'id' });
          // Version 1 kept photos only in the upload queue: they become local photos that are on their way to the cloud.
          if(e.oldVersion >= 1){
            const q = req.transaction.objectStore(QUEUE).getAll();
            q.onsuccess = () => {
              // Those photos were meant for the cloud, so the cloud option starts on for this device.
              if(q.result.length){ try{ localStorage.setItem(CLOUD_KEY, '1'); }catch(err){} }
              q.result.forEach(x => local.put({ id: x.id, tripId: x.tripId, blob: x.blob, type: x.type, size: x.size,
              caption: x.caption || '', takenAt: x.takenAt, cloud: 'queued', serverId: x.serverId || null, placeId: x.placeId || '', placeName: x.placeName || '' }));
            };
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbOpen = null; reject(req.error); };
    });
    return dbOpen;
  }
  async function tx(store, mode, fn){
    const d = await db();
    return new Promise((resolve, reject) => {
      const req = fn(d.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  const queued = () => tx(QUEUE, 'readonly', s => s.getAll());
  const putQueued = (item) => tx(QUEUE, 'readwrite', s => s.put(item));
  const unqueue = (id) => tx(QUEUE, 'readwrite', s => s.delete(id));
  // Photos the browser refused to store (a known iOS failure with large files, or no space): kept in memory for this
  // visit and shown as at risk, so the traveller can still save them, instead of disappearing without a word.
  const volatile = new Map();
  async function locals(){
    const stored = await tx(LOCAL, 'readonly', s => s.getAll()).catch(() => []);
    const ids = new Set(stored.map(x => x.id));
    return [...stored, ...[...volatile.values()].filter(x => !ids.has(x.id))];
  }
  const getLocal = async (id) => volatile.get(id) || tx(LOCAL, 'readonly', s => s.get(id));
  async function putLocal(item){
    try{ await tx(LOCAL, 'readwrite', s => s.put(item)); volatile.delete(item.id); }
    catch(e){ if(volatile.has(item.id) || item.source === 'camera-web') volatile.set(item.id, item); throw e; }
  }
  async function removeLocal(id){
    const p = await getLocal(id).catch(() => null);
    volatile.delete(id);
    await tx(LOCAL, 'readwrite', s => s.delete(id)).catch(() => {});
    // The gallery link's read grant is given up, unless the same gallery photo is still in another trip.
    if(p && p.ref && window.ONWARD && window.ONWARD.galleryRelease && !(await locals()).some(x => x.ref === p.ref)) window.ONWARD.galleryRelease(p.ref);
  }
  const changed = (tripId) => { listeners.forEach(fn => fn(tripId)); refreshRisk(); };
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

  /* ---------- is every photo safe? ---------- */
  // At risk: a browser camera shot that is neither saved to the phone nor copied to the cloud. Photos from before
  // this check have no source and came from the gallery or the app's camera in most cases: not flagged.
  const atRisk = (p, saved) => p.source === 'camera-web' && p.cloud !== 'done' && !saved.has(p.id);
  // Whether the app must keep the whole photo: only while it has no other home. That is a browser camera shot not
  // yet saved to the phone, a camera shot with gallery saving turned off ('app-only'), a photo the browser could not
  // make a preview of, and, in the apps, a photo saved before this change (v 2): it may be a camera shot taken with
  // saving off. A cloud copy is always a home. The upload queue holds its own copy until the upload is done.
  const needsBlob = (p, saved) => !p.thumb || (p.cloud !== 'done' && (atRisk(p, saved) || p.source === 'app-only' || (isNative() && !p.v && !p.ref)));
  // Drops the whole photo from this device, keeping the preview (photos added before this change too).
  async function slim(id){
    if(volatile.has(id)) return;
    const cur = await getLocal(id).catch(() => null);
    if(!cur || !cur.blob || needsBlob(cur, savedIds())) return;
    cur.blob = null; await putLocal(cur).catch(() => {}); dropUrl(cur.id);
  }
  let riskIds = new Set();
  async function refreshRisk(){
    const saved = savedIds(), all = await locals();
    riskIds = new Set(all.filter(p => atRisk(p, saved)).map(p => p.id));
    for(const p of all) if(p.blob && !needsBlob(p, saved)) await slim(p.id);
  }
  window.addEventListener('beforeunload', (e) => { if(riskIds.size){ e.preventDefault(); e.returnValue = ''; } });

  /* ---------- the cloud option ---------- */
  const signedIn = () => !document.body.classList.contains('guest');
  // Whether this account may copy photos to the cloud. Today every signed-in account may; to make it a paid option,
  // check the plan here (or set ONWARD_CONFIG.features.cloudPhotos = false to hide it everywhere).
  function cloudAllowed(){
    const flag = window.ONWARD_CONFIG && window.ONWARD_CONFIG.features && window.ONWARD_CONFIG.features.cloudPhotos;
    return signedIn() && flag !== false;
  }
  function cloudChosen(){ try{ return localStorage.getItem(CLOUD_KEY) === '1'; }catch(e){ return false; } }
  const cloudOn = () => cloudAllowed() && cloudChosen();
  // Trips other people shared with me (app.js tells which): photos added there go to my account without the option.
  let accountTrips = new Set();
  function setAccountTrips(tids){ accountTrips = new Set((tids || []).map(String)); }
  const onAccount = (tripId) => cloudAllowed() && accountTrips.has(String(tripId));
  async function setCloud(on){
    try{ localStorage.setItem(CLOUD_KEY, on ? '1' : '0'); }catch(e){}
    const trips = new Set();
    if(on){
      for(const p of await locals()) if(!p.cloud && await enqueue(p)) trips.add(p.tripId);
      run();
    } else {
      // Photos not yet sent stay on the phone only; photos already in the cloud stay there.
      clearTimeout(retryTimer);
      for(const q of await queued()){
        if(q.account) continue; // meant for the account whatever the option says
        await unqueue(q.id); trips.add(q.tripId);
        const p = await getLocal(q.id); if(p && p.cloud === 'queued'){ p.cloud = ''; await putLocal(p); }
      }
    }
    trips.forEach(changed);
  }
  // account: goes to the account even with the cloud option off. false: the whole photo is not on this device any more.
  async function enqueue(p, account){
    let blob = p.blob;
    if(!blob && p.ref && window.ONWARD && window.ONWARD.galleryRead) blob = await window.ONWARD.galleryRead(p.ref).catch(() => null);
    if(!blob) return false;
    await putQueued({ id: p.id, tripId: p.tripId, blob, account: !!account, type: p.type, size: blob.size, caption: p.caption || '', takenAt: p.takenAt,
      placeId: p.placeId || '', placeName: p.placeName || '', state: 'queued', received: 0, serverId: null });
    p.cloud = 'queued'; await putLocal(p);
    return true;
  }

  /* ---------- upload ---------- */
  async function api(path, init){
    let r;
    try{ r = await window.fetch(path, init); }
    catch(e){ throw Object.assign(new Error('network'), { status: 0 }); }
    let body = null; try{ body = await r.json(); }catch(e){}
    return { ok: r.ok, status: r.status, body: body || {} };
  }

  // Server says "not found" for a trip that is not synced yet; that, network errors and 5xx are worth retrying.
  const retryable = (status) => status === 0 || status === 404 || status === 408 || status === 429 || status >= 500;
  // Why a photo is still waiting: 'offline' (no internet), 'trip' (the trip is not on the account yet) or 'server'.
  // Only the photo server's own "trip-not-found" means the trip is not on the account; any other 404 is a server that
  // does not handle photos (e.g. the request never reached FastAPI).
  const waitReason = (status, code) => status === 0 ? (navigator.onLine === false ? 'offline' : 'server') : status === 404 && code === 'trip-not-found' ? 'trip' : 'server';
  const RETRY_MS = 30000;

  async function uploadOne(item){
    if(!item.serverId){
      const r = await api('/api/photos', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tripId: item.tripId, contentType: item.type, size: item.size, caption: item.caption || '', takenAt: item.takenAt,
          placeId: item.placeId || '', placeName: item.placeName || '' }) });
      if(!r.ok) throw Object.assign(new Error(r.body.error || 'upload start failed'), { status: r.status, code: r.body.code });
      item.serverId = r.body.photo.id; item.chunk = r.body.chunkSize || 4 * 1024 * 1024; item.received = 0;
      await putQueued(item);
    } else {
      const r = await api(`/api/photos/${item.serverId}`);
      if(r.ok) item.received = r.body.photo.received;
      else if(r.status === 404){ item.serverId = null; item.received = 0; await putQueued(item); return uploadOne(item); }
    }
    while(item.received < item.size){
      const part = item.blob.slice(item.received, Math.min(item.size, item.received + item.chunk));
      const r = await api(`/api/photos/${item.serverId}/content`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Upload-Offset': String(item.received) }, body: part });
      if(r.status === 409 && Number.isFinite(r.body.received)){ item.received = r.body.received; continue; }
      if(!r.ok) throw Object.assign(new Error(r.body.error || 'upload failed'), { status: r.status, code: r.body.code });
      item.received = r.body.photo.received; item.state = 'uploading';
      await putQueued(item); changed(item.tripId);
    }
    await unqueue(item.id);
    const p = await getLocal(item.id);
    if(p){ p.cloud = 'done'; p.serverId = item.serverId; await putLocal(p); }
    // The small preview this phone already made goes up too, so other devices show it instead of an icon.
    if(p && p.thumb) api(`/api/photos/${item.serverId}/thumb`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: p.thumb }).catch(() => {});
  }

  async function run(){
    if(running || !cloudAllowed()) return;
    running = true; clearTimeout(retryTimer);
    let again = false;
    try{
      for(const item of await queued()){
        if(item.state === 'failed' || !(item.account || cloudOn())) continue;
        if(!navigator.onLine){ again = true; break; }
        if(item.state === 'waiting'){ item.state = 'sending'; changed(item.tripId); }
        try{ await uploadOne(item); }
        catch(e){
          const status = e.status || 0;
          if(retryable(status)){ item.state = 'waiting'; item.reason = waitReason(status, e.code); item.error = ''; again = true; }
          else { item.state = 'failed'; item.reason = ''; item.error = e.message; }
          await putQueued(item);
          // The cloud copy did not make it: a camera shot that is only in the browser goes to the phone now.
          const p = await getLocal(item.id).catch(() => null);
          if(p && atRisk(p, savedIds()) && deviceSaveOn() && !iOS()) await saveToPhone(p, { quiet: true }).catch(() => {});
        }
        changed(item.tripId);
      }
    } finally { running = false; }
    if(again) retryTimer = setTimeout(run, RETRY_MS);
  }

  // A small copy (about 400 px) that the trip page shows instead of the full photo: a phone photo of several MB takes
  // long to decode, and the grid shows dozens of them. The full photo stays as it was (saving, cloud copy).
  const THUMB = 400;
  async function makeThumb(blob){
    try{
      let bmp;
      if(window.createImageBitmap){ bmp = await createImageBitmap(blob); }
      else {
        bmp = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = URL.createObjectURL(blob); });
      }
      const w = bmp.width, h = bmp.height, k = Math.min(1, THUMB / Math.min(w, h));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      if(bmp.close) bmp.close(); else if(bmp.src) URL.revokeObjectURL(bmp.src);
      return await new Promise(resolve => c.toBlob(resolve, 'image/jpeg', 0.8));
    }catch(e){ return null; } // HEIC and other formats the browser cannot read: the full photo is shown instead
  }
  // Photos saved before thumbnails existed get one in the background, one at a time.
  let thumbing = Promise.resolve();
  function backfillThumbs(list, tripId){
    const missing = list.filter(p => p.thumb === undefined);
    if(!missing.length) return;
    thumbing = thumbing.then(async () => {
      for(const p of missing){
        const cur = await getLocal(p.id); if(!cur || cur.thumb !== undefined || !cur.blob) continue;
        cur.thumb = await makeThumb(cur.blob); await putLocal(cur); dropUrl(cur.id);
      }
      changed(tripId);
    }).catch(() => {});
  }

  // A new photo is kept on this device; with the cloud option on it is also queued for upload.
  // place: the Plan zwiedzania place it was taken at ({ id, name }), so the trip's photos can be grouped by place.
  const adding = new Map(); // trip id -> photos being added right now (shown as tiles with a progress bar)
  // source: 'camera-web' for a camera shot in the browser (its only copy is here), 'device' when the original is
  // already on the phone or computer (gallery, files, or the app's camera, which saves to the gallery).
  async function add(tripId, file, caption, place, source){
    if(!file) return;
    adding.set(tripId, (adding.get(tripId) || 0) + 1); changed(tripId);
    try{ if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }catch(e){}
    try{
      const p = { id: newId(), tripId, blob: file, type: file.type || 'image/jpeg', size: file.size, caption: caption || '', takenAt: new Date().toISOString(), cloud: '', serverId: null,
        placeId: place && place.id ? String(place.id).slice(0, 40) : '', placeName: place && place.name ? String(place.name).slice(0, 160) : '',
        // 'camera-app' is a 'device' photo too (it is in the gallery), unless gallery saving is off: then only here.
        source: source === 'camera-web' ? 'camera-web' : source === 'camera-app' && !deviceSaveOn() && !file.galleryRef ? 'app-only' : 'device',
        ref: file.galleryRef || '', v: 2 }; // ref: the photo's address in the phone's gallery (Android app)
      p.thumb = await makeThumb(file);
      let stored = true;
      try{ await putLocal(p); }catch(e){ stored = false; console.warn('photo store', e); }
      const account = onAccount(tripId), cloud = (cloudOn() || account) && stored;
      if(cloud){ try{ await enqueue(p, account); run(); }catch(e){ console.warn('photo queue', e); } }
      // A camera shot goes to the device gallery at once, unless the traveller turned that off. The app's camera
      // saves it itself; in the browser it is saved here (on iPhone saving needs a tap, so the notice asks for it).
      if(p.source === 'camera-web' && deviceSaveOn() && !iOS()) await saveToPhone(p, { quiet: true }).then(ok => { if(ok) note(t('Zapisano w galerii urządzenia.', 'Saved to the device gallery.')); }).catch(() => {});
      else if(p.source === 'device' && source === 'camera-app' && deviceSaveOn()) note(t('Zapisano w galerii urządzenia.', 'Saved to the device gallery.'));
      if(!stored && p.source !== 'camera-web') note(t('Przeglądarka nie zapisała kopii zdjęcia. Oryginał zostaje w Twojej galerii.', 'The browser could not keep a copy. The original stays in your gallery.'));
    } finally {
      const n = (adding.get(tripId) || 1) - 1; if(n > 0) adding.set(tripId, n); else adding.delete(tripId);
      changed(tripId);
    }
  }
  async function count(tripId){ return (await locals()).filter(x => x.tripId === tripId).length; }
  // Photos per Plan zwiedzania place: place id -> number (on this device and, when known, only in the cloud).
  async function placeCounts(tripId){
    const out = new Map(), mine = (await locals()).filter(x => x.tripId === tripId), here = new Set(mine.map(p => p.serverId).filter(Boolean));
    const listed = cloudLists.get(tripId), cloud = ((listed && listed.photos) || []).filter(p => p.status === 'ready' && !here.has(p.id));
    for(const p of [...mine, ...cloud]) if(p.placeId) out.set(p.placeId, (out.get(p.placeId) || 0) + 1);
    return out;
  }
  // The camera button at a place in Plan zwiedzania: on a phone it opens the camera, on a computer the file picker.
  async function takeFor(tripId, place){
    const ON = window.ONWARD || {};
    const files = phone() ? await ON.pickPhoto('camera').then(f => f ? [f] : [])
      : ON.pickPhotos && !isNative() ? await ON.pickPhotos() : await ON.pickPhoto('gallery').then(f => f ? [f] : []);
    const source = phone() && !isNative() ? 'camera-web' : phone() ? 'camera-app' : 'device';
    for(const file of files) await add(tripId, file, '', place, source);
    return files.length;
  }

  window.addEventListener('online', run);
  document.addEventListener('visibilitychange', () => { if(!document.hidden) run(); });

  /* ---------- saving a photo to the phone (web) ---------- */
  // In the app a camera shot already goes to the gallery. In the browser a page cannot write to the gallery itself, so
  // the ⤓ button saves the file: a download everywhere (Android puts it in Downloads, which the gallery shows), except
  // on iPhone and iPad, where Safari keeps downloads in Files; there the only way into Photos is the share sheet's
  // "Save Image", so we open it and say which option to pick.
  const iOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const note = (text) => { if(typeof window.toast === 'function') window.toast(text); };
  // Photos already saved to the phone: the ⤓ button is not offered again (kept on this device).
  const SAVED_KEY = 'pv.photos.saved';
  const savedIds = () => { try{ return new Set(JSON.parse(localStorage.getItem(SAVED_KEY) || '[]')); }catch(e){ return new Set(); } };
  function markSaved(id){ try{ const s = savedIds(); s.add(id); localStorage.setItem(SAVED_KEY, JSON.stringify([...s].slice(-2000))); }catch(e){} }
  async function saveToPhone(p, opts){
    const ext = (p.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    const file = new File([p.blob], `podroz-${(p.takenAt || '').slice(0, 10) || 'zdjecie'}-${p.id.slice(0, 6)}.${ext}`, { type: p.type });
    if(iOS() && navigator.canShare && navigator.canShare({ files: [file] })){
      note(t('Wybierz „Zachowaj obraz”, aby zapisać zdjęcie w Zdjęciach.', 'Choose “Save Image” to save the photo to Photos.'));
      try{ await navigator.share({ files: [file] }); markSaved(p.id); changed(p.tripId); return true; }catch(e){ if(e && e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    if(!(opts && opts.quiet)) note(t('Zapisano w galerii urządzenia.', 'Saved to the device gallery.'));
    markSaved(p.id); changed(p.tripId);
    return true;
  }
  // The notice's button: every photo of the trip that is only in the browser, in one go (one share sheet on iPhone).
  async function saveAll(list){
    list = list.filter(p => p.blob);
    if(!list.length) return;
    const files = list.map(p => new File([p.blob], `podroz-${(p.takenAt || '').slice(0, 10) || 'zdjecie'}-${p.id.slice(0, 6)}.${(p.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: p.type }));
    if(iOS() && navigator.canShare && navigator.canShare({ files })){
      note(t('Wybierz „Zachowaj obrazy”, aby zapisać zdjęcia w Zdjęciach.', 'Choose “Save Images” to save the photos to Photos.'));
      try{ await navigator.share({ files }); list.forEach(p => markSaved(p.id)); changed(list[0].tripId); return; }catch(e){ if(e && e.name === 'AbortError') return; }
    }
    for(const p of list) await saveToPhone(p, { quiet: true });
    note(t('Zapisano zdjęcia w galerii urządzenia.', 'Photos saved to the device gallery.'));
  }

  /* ---------- trip page section ---------- */
  // The camera button only where there is a phone camera: the apps, and phones/tablets in the browser - not on a PC.
  const isNative = () => !!(window.ONWARD && window.ONWARD.native);
  const phone = () => isNative() || (matchMedia('(pointer: coarse)').matches && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent));
  // Cloud photos are shown from their small preview (about 400 px, a few dozen KB, made by the server), never the
  // photo itself: a grid of full photos would download megabytes each. No preview (a format the server cannot read):
  // '' and the tile shows an icon.
  const thumbs = new Map(); // server id -> object URL ('' when there is no preview)
  async function thumb(id){
    if(thumbs.has(id)) return thumbs.get(id);
    let r;
    try{ r = await window.fetch(`/api/photos/${id}/thumb`); }catch(e){ return ''; } // offline: try again next time
    const url = r.ok ? URL.createObjectURL(await r.blob()) : '';
    if(r.ok || r.status === 404) thumbs.set(id, url);
    return url;
  }
  const showThumb = (img, src) => { if(src) img.src = src; else img.closest('figure')?.classList.add('no-thumb'); };
  const localUrls = new Map(); // local id -> object URL
  const localUrl = (p) => { if(!localUrls.has(p.id)) localUrls.set(p.id, URL.createObjectURL(p.thumb || p.blob)); return localUrls.get(p.id); };
  const dropUrl = (id) => { if(localUrls.has(id)){ URL.revokeObjectURL(localUrls.get(id)); localUrls.delete(id); } };
  // Photos in the cloud list, kept for a short while so that adding or removing a photo repaints at once
  // instead of waiting for the server each time.
  const cloudLists = new Map(); // trip id -> { at, photos }
  const CLOUD_LIST_MS = 30000;
  // Photos being removed: id -> percent done. The tile stays with a progress bar until the photo is gone everywhere.
  const removing = new Map();
  const busyHtml = (pct, text) => `<figcaption class="tp-photo-busy"><span class="tp-photo-bar"><i style="width:${pct}%"></i></span>${esc(text)}</figcaption>`;
  function showRemoving(box, id, pct){
    removing.set(id, pct);
    const fig = box && box.querySelector(`figure[data-id="${CSS.escape(id)}"]`); if(!fig) return;
    fig.classList.add('removing');
    let cap = fig.querySelector('.tp-photo-busy');
    if(!cap){ fig.querySelectorAll('figcaption,button').forEach(x => x.remove()); fig.insertAdjacentHTML('beforeend', busyHtml(0, t('Usuwanie…', 'Removing…'))); cap = fig.querySelector('.tp-photo-busy'); cap.offsetWidth; }
    cap.querySelector('i').style.width = pct + '%';
  }

  // What the cloud copy is doing: a short label on the photo and, while it waits, one sentence under the photos.
  // The photo is on the phone in every case, so nothing is lost.
  function uploadLabel(q, pct){
    if(q.state === 'failed') return { short: t('Nie wysłano', 'Not sent'), long: esc(q.error || t('Nie udało się wysłać kopii do chmury.', 'The cloud copy could not be uploaded.')), failed: true };
    if(navigator.onLine === false || (q.state === 'waiting' && q.reason === 'offline'))
      return { short: t('Brak internetu', 'Offline'), long: t('Brak internetu. Kopię w chmurze wyślemy sama, gdy wróci połączenie.', 'No internet. The cloud copy is sent on its own when you are back online.') };
    if(q.state === 'waiting'){
      const again = t(' Ponawiamy co 30 sekund.', ' We retry every 30 seconds.');
      if(q.reason === 'trip') return { short: t('Czeka na zapis podróży', 'Waiting for the trip'), long: t('Podróż nie jest jeszcze zapisana na Twoim koncie, więc kopia w chmurze czeka. Wyślemy ją, gdy tylko podróż się zapisze.', 'The trip is not saved to your account yet, so the cloud copy waits. It is sent as soon as the trip is saved.') + again };
      return { short: t('Czeka na serwer', 'Waiting for server'), long: t('Masz internet, ale serwer zdjęć chwilowo nie odpowiada.', 'You are online, but the photo server is not answering right now.') + again };
    }
    return { short: `${t('Do chmury', 'To cloud')}${pct ? ` ${pct}%` : '…'}`, long: '' };
  }

  // Gallery links (Android app): whether each photo is still in the phone's gallery. Asked again when the app comes
  // back to the front (the traveller may have deleted photos in the gallery meanwhile) and at most every 10 seconds.
  const refState = new Map(); // gallery address -> false once deleted from the gallery
  const refAsked = new Map(); // trip id -> when
  const refGone = (p) => !!p.ref && refState.get(p.ref) === false;
  async function checkRefs(list, tripId){
    const ON = window.ONWARD, uris = [...new Set(list.map(p => p.ref).filter(Boolean))];
    if(!ON || !ON.galleryCheck || !uris.length || Date.now() - (refAsked.get(tripId) || 0) < 10000) return;
    refAsked.set(tripId, Date.now());
    const res = await ON.galleryCheck(uris);
    let diff = false;
    for(const u of uris) if(typeof res[u] === 'boolean' && refState.get(u) !== res[u]){ refState.set(u, res[u]); diff = true; }
    if(diff) changed(tripId);
  }
  document.addEventListener('visibilitychange', () => { if(!document.hidden) refAsked.clear(); });

  async function render(box, tripId){
    if(!box || !box.isConnected) return;
    // byPlace: photos grouped under the Plan zwiedzania place they were taken at; placesOnly: only those groups,
    // without the add buttons and the cloud switch (the summary at the end of the plan).
    const placesOnly = box.dataset.places === 'only', byPlace = placesOnly || box.dataset.places === 'group';
    const saved = savedIds();
    const mine = (await locals()).filter(x => x.tripId === tripId).sort((a, b) => String(a.takenAt).localeCompare(String(b.takenAt)));
    const risky = mine.filter(p => atRisk(p, saved));
    const queue = new Map((await queued()).filter(x => x.tripId === tripId).map(x => [x.id, x]));
    // Photos already in the cloud but not on this device (taken on another phone, or before this version).
    // The page is painted at once from the last list; a fresh list from the server repaints it when it comes.
    const listed = cloudLists.get(tripId);
    if(signedIn() && navigator.onLine && (!listed || Date.now() - listed.at > CLOUD_LIST_MS) && !box.dataset.listing){
      box.dataset.listing = '1';
      api(`/api/photos?tripId=${encodeURIComponent(tripId)}`).catch(() => ({ ok: false })).then(r => {
        delete box.dataset.listing;
        cloudLists.set(tripId, { at: Date.now(), photos: r.ok ? (r.body.photos || []) : (listed ? listed.photos : []) });
        if(r.ok) render(box, tripId);
      });
    }
    const here = new Set(mine.map(p => p.serverId).filter(Boolean));
    const cloudOnly = signedIn() ? ((listed && listed.photos) || []).filter(p => p.status === 'ready' && !here.has(p.id)) : [];
    backfillThumbs(mine, tripId);
    checkRefs(mine, tripId);
    if(!box.isConnected) return;
    let note = null;
    const tiles = [];
    // The whole tile opens the photo full screen (app.gallery.js), the same viewer as in „Wszystkie zdjęcia”; × stays on top.
    const openHtml = (key, label) => `<button type="button" class="pg-hit" data-photo-open="${esc(key)}" aria-label="${esc(t('Otwórz zdjęcie', 'Open photo') + (label ? ': ' + label : ''))}"></button>`;
    const localHtml = mine.map(p => {
      const q = queue.get(p.id);
      let badge = '', cls = '';
      if(q){
        const pct = Math.round(100 * (q.received || 0) / q.size), label = uploadLabel(q, pct);
        const stuck = q.state === 'failed' || q.state === 'waiting' || navigator.onLine === false;
        if(label.long && !note) note = { text: label.long, failed: !!label.failed, retry: navigator.onLine !== false };
        cls = q.state === 'failed' ? 'failed' : stuck ? 'waiting' : 'pending';
        badge = `<figcaption><span class="tp-photo-bar"><i style="width:${pct}%"></i></span>${esc(label.short)}</figcaption>`;
      }
      if(atRisk(p, saved) && !q) badge = `<span class="tp-photo-risk" title="${t('Tylko w tej przeglądarce: zapisz je', 'Only in this browser: save it')}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></span>`;
      else if(p.cloud === 'done') badge = `<span class="tp-photo-cloud" title="${t('Kopia jest w chmurze', 'Copied to the cloud')}"><i class="fa-solid fa-cloud" aria-hidden="true"></i></span>`;
      else if(refGone(p) && !p.blob && !q){ cls += ' src-gone'; badge = `<figcaption class="tp-photo-gone"><i class="fa-solid fa-link-slash" aria-hidden="true"></i> ${t('Usunięte z galerii', 'Deleted from gallery')}</figcaption>`; }
      const tile = (html) => { tiles.push({ html, placeId: p.placeId || '', placeName: p.placeName || '', at: p.takenAt || '' }); return html; };
      if(removing.has(p.id)) return tile(`<figure class="tp-photo removing" data-id="${esc(p.id)}"><img data-local="${esc(p.id)}" alt="" decoding="async">${busyHtml(removing.get(p.id), t('Usuwanie…', 'Removing…'))}</figure>`);
      return tile(`<figure class="tp-photo ${cls}" data-id="${esc(p.id)}"><img data-local="${esc(p.id)}" decoding="async" alt="${esc(p.caption || p.placeName || t('Zdjęcie z podróży', 'Trip photo'))}">${badge}
        ${!isNative() && saved.has(p.id) ? `<span class="tp-photo-saved" role="img" title="${t('Zapisano w galerii urządzenia', 'Saved to the device gallery')}" aria-label="${t('Zapisano w galerii urządzenia', 'Saved to the device gallery')}"><i class="fa-solid fa-check" aria-hidden="true"></i></span>` : ''}
        ${openHtml('l:' + p.id, p.caption || p.placeName)}<button type="button" class="tp-photo-x" data-photo-remove="${esc(p.id)}" aria-label="${t('Usuń zdjęcie z podróży', 'Remove photo from the trip')}">×</button></figure>`);
    }).join('');
    const cloudHtml = cloudOnly.map(p => (h => (tiles.push({ html: h, placeId: p.placeId || '', placeName: p.placeName || '', at: p.takenAt || p.createdAt || '' }), h))(removing.has(p.id) ? `<figure class="tp-photo removing" data-id="${esc(p.id)}"><img data-photo="${esc(p.id)}" alt="">${busyHtml(removing.get(p.id), t('Usuwanie…', 'Removing…'))}</figure>` : `<figure class="tp-photo" data-id="${esc(p.id)}"><img data-photo="${esc(p.id)}" alt="${esc(p.caption || t('Zdjęcie z podróży', 'Trip photo'))}"><span class="tp-photo-cloud" title="${t('Tylko w chmurze', 'Only in the cloud')}"><i class="fa-solid fa-cloud" aria-hidden="true"></i></span>${openHtml('c:' + p.id, p.caption)}<button type="button" class="tp-photo-x" data-photo-delete="${esc(p.id)}" aria-label="${t('Usuń zdjęcie', 'Delete photo')}">×</button></figure>`)).join('');
    const noteHtml = note ? `<p class="tp-photo-note ${note.failed ? 'err' : ''}" role="status"><i class="fa-solid fa-${note.failed ? 'circle-exclamation' : 'circle-info'}" aria-hidden="true"></i> <span>${note.text}</span>${note.retry ? ` <button type="button" class="btn-ghost tp-photo-retry" data-photo-retry="all"><i class="fa-solid fa-rotate" aria-hidden="true"></i> ${t('Wyślij teraz', 'Send now')}</button>` : ''}</p>` : '';
    // Photos that would be lost with the browser's data: said first, above any upload note.
    const riskHtml = risky.length ? `<p class="tp-photo-note err" role="alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span>${en()
      ? `${risky.length === 1 ? 'This photo is' : `${risky.length} photos are`} only in this browser. Save ${risky.length === 1 ? 'it' : 'them'} to your phone${cloudOn() ? ' or wait for the cloud copy' : ''}, or ${risky.length === 1 ? 'it' : 'they'} can be lost.`
      : `${risky.length === 1 ? 'To zdjęcie jest' : `${risky.length} ${risky.length % 10 >= 2 && risky.length % 10 <= 4 && (risky.length % 100 < 12 || risky.length % 100 > 14) ? 'zdjęcia są' : 'zdjęć jest'}`} tylko w tej przeglądarce. Zapisz je w telefonie${cloudOn() ? ' albo poczekaj na kopię w chmurze' : ''}, inaczej ${risky.length === 1 ? 'może zniknąć' : 'mogą zniknąć'}.`}</span> <button type="button" class="btn-grad tp-photo-retry" data-photo-secure><i class="fa-regular fa-images" aria-hidden="true"></i> ${t('Zapisz w galerii', 'Save to gallery')}</button></p>` : '';
    const n = adding.get(tripId) || 0;
    const addingHtml = Array.from({ length: n }, () => `<figure class="tp-photo adding" aria-label="${t('Dodawanie zdjęcia', 'Adding a photo')}"><span class="tp-photo-spin" aria-hidden="true"></span><figcaption class="tp-photo-busy"><span class="tp-photo-bar indeterminate"><i></i></span>${t('Dodawanie…', 'Adding…')}</figcaption></figure>`).join('');
    const where = phone() && deviceSaveOn()
      ? t('Zdjęcia z aparatu trafiają do galerii urządzenia. W aplikacji zostaje tylko ich mały podgląd.', 'Camera shots go to the device gallery. The app keeps only a small preview.')
      : t('W aplikacji zostaje tylko mały podgląd. Całe zdjęcie jest tam, skąd je dodano.', 'The app keeps only a small preview. The whole photo stays where you added it from.');
    const deviceRow = phone()
      ? `<label class="tp-cloud-switch"><input type="checkbox" data-photo-device ${deviceSaveOn() ? 'checked' : ''}><span><b>${t('Zapisuj w galerii urządzenia', 'Save to the device gallery')}</b><small>${t('Zdjęcie z aparatu trafi też do galerii telefonu. Wyłącz, jeśli chcesz je mieć tylko w aplikacji.', 'A camera shot also goes to your phone gallery. Turn off to keep photos only in the app.')}</small></span></label>`
      : '';
    const cloudRow = onAccount(tripId)
      ? `<p class="tp-photo-mine"><i class="fa-solid fa-user-lock" aria-hidden="true"></i> <span>${t('Twoje zdjęcia z tej podróży zapisujemy na Twoim koncie. Inni zobaczą tylko te, które im udostępnisz w „Moje zdjęcia”.', 'Your photos from this trip are saved to your account. Others see only those you share with them in “My photos”.')}</span></p>`
      : cloudAllowed()
      ? `<label class="tp-cloud-switch"><input type="checkbox" data-photo-cloud ${cloudChosen() ? 'checked' : ''}><span><b>${t('Kopia w chmurze', 'Cloud backup')}</b><small>${t('Zdjęcia będą też na Twoim koncie i na innych urządzeniach.', 'Photos are also kept on your account and your other devices.')}</small></span></label>`
      : !signedIn() ? `<small class="text-soft">${t('Zaloguj się, aby móc włączyć kopię zdjęć w chmurze.', 'Sign in to be able to turn on a cloud backup of your photos.')}</small>` : '';
    // Groups by place, in the order the first photo at each place was taken; photos without a place come last.
    const groups = [], byId = new Map(), rest = [];
    for(const x of tiles.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)))){
      if(!x.placeId){ rest.push(x.html); continue; }
      if(!byId.has(x.placeId)){ const g = { name: x.placeName, html: [] }; byId.set(x.placeId, g); groups.push(g); }
      byId.get(x.placeId).html.push(x.html);
    }
    const n_ = (k) => en() ? `${k} ${k === 1 ? 'photo' : 'photos'}` : `${k} ${k === 1 ? 'zdjęcie' : k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 12 || k % 100 > 14) ? 'zdjęcia' : 'zdjęć'}`;
    const groupHtml = (name, list, icon = 'location-dot') => `<div class="tp-photo-place"><h5><i class="fa-solid fa-${icon}" aria-hidden="true"></i> <span>${esc(name)}</span> <small>${esc(n_(list.length))}</small></h5><div class="tp-photo-grid">${list.join('')}</div></div>`;
    if(placesOnly){
      if(!groups.length && !addingHtml){ box.innerHTML = ''; box.hidden = true; return; }
      box.hidden = false;
      box.innerHTML = `<div class="tp-photos-head"><h4><i class="fa-solid fa-camera" aria-hidden="true"></i> ${t('Zdjęcia z miejsc', 'Photos by place')}</h4></div>
        ${groups.map(g => groupHtml(g.name || t('Miejsce', 'Place'), g.html)).join('')}${addingHtml ? `<div class="tp-photo-grid">${addingHtml}</div>` : ''}${riskHtml}${noteHtml}`;
      for(const img of box.querySelectorAll('img[data-local]')){ const p = mine.find(x => x.id === img.dataset.local); if(p) img.src = localUrl(p); }
      for(const img of box.querySelectorAll('img[data-photo]')) thumb(img.dataset.photo).then(src => showThumb(img, src));
      return;
    }
    const gridHtml = byPlace && groups.length
      ? `${groups.map(g => groupHtml(g.name || t('Miejsce', 'Place'), g.html)).join('')}${rest.length || addingHtml ? `<div class="tp-photo-place"><h5><i class="fa-regular fa-images" aria-hidden="true"></i> <span>${t('Pozostałe zdjęcia', 'Other photos')}</span>${rest.length ? ` <small>${esc(n_(rest.length))}</small>` : ''}</h5><div class="tp-photo-grid">${rest.join('')}${addingHtml}</div></div>` : ''}${riskHtml}${noteHtml}`
      : `<div class="tp-photo-grid">${localHtml}${cloudHtml}${addingHtml}</div>${riskHtml}${noteHtml}`;
    box.innerHTML = `<div class="tp-photos-head"><h4>${t('Zdjęcia z podróży', 'Trip photos')}</h4>
      <div class="tp-photos-btns">${phone() ? `<button type="button" class="btn-grad" data-photo-take="camera"><i class="oi oi-camera" aria-hidden="true"></i> ${t('Zrób zdjęcie', 'Take a photo')}</button>
      <button type="button" class="btn-ghost" data-photo-take="gallery"><i class="fa-regular fa-images" aria-hidden="true"></i> ${t('Z galerii', 'From gallery')}</button>`
        : `<button type="button" class="btn-grad" data-photo-take="gallery" ${n ? 'aria-busy="true"' : ''}><i class="fa-${n ? 'solid fa-spinner fa-spin' : 'regular fa-images'}" aria-hidden="true"></i> ${n ? t('Dodawanie…', 'Adding…') : t('Dodaj zdjęcia', 'Add photos')}</button>`}</div></div>
      ${localHtml || cloudHtml || addingHtml ? gridHtml : `<p class="text-soft">${t('Nie ma jeszcze zdjęć.', 'No photos yet.')}</p>`}
      <div class="tp-photos-foot"><small class="text-soft"><i class="fa-solid fa-mobile-screen" aria-hidden="true"></i> ${where}</small>${deviceRow}${cloudRow}</div>`;
    for(const img of box.querySelectorAll('img[data-local]')){ const p = mine.find(x => x.id === img.dataset.local); if(p) img.src = localUrl(p); }
    for(const img of box.querySelectorAll('img[data-photo]')) thumb(img.dataset.photo).then(src => showThumb(img, src));
  }

  // The bar reaches the end, the tile fades out, then the grid is painted without it.
  const dropCloud = (tripId, serverId) => { const l = cloudLists.get(tripId); if(l) l.photos = l.photos.filter(x => x.id !== serverId); };
  async function finishRemoving(box, tripId, id){
    await new Promise(r => setTimeout(r, 350));
    box.querySelector(`figure[data-id="${CSS.escape(id)}"]`)?.classList.add('gone');
    await new Promise(r => setTimeout(r, 200));
    removing.delete(id); changed(tripId);
  }
  const ask = (msg, opts) => window.askConfirm ? window.askConfirm(msg, opts) : Promise.resolve(confirm(msg));

  function mount(box, tripId, opts){
    if(!box) return;
    box.dataset.trip = tripId;
    if(opts && opts.places) box.dataset.places = opts.places; else if(!box.dataset.places) box.dataset.places = 'group';
    if(opts && opts.title) box.dataset.tripName = opts.title;
    const refresh = (id) => { if(!box.isConnected){ listeners.delete(refresh); return; } if(id === tripId) render(box, tripId); };
    listeners.add(refresh);
    box.addEventListener('change', async (e) => {
      const dev = e.target.closest('[data-photo-device]');
      if(dev){ setDeviceSave(dev.checked); render(box, tripId); return; }
      const sw = e.target.closest('[data-photo-cloud]'); if(!sw) return;
      sw.disabled = true; await setCloud(sw.checked); render(box, tripId);
    });
    box.addEventListener('click', async (e) => {
      const open = e.target.closest('[data-photo-open]');
      if(open){
        // Walks through the photos in the order this sheet shows them.
        const keys = [...box.querySelectorAll('[data-photo-open]')].map(b => b.dataset.photoOpen);
        if(window.PVGallery && window.PVGallery.view) window.PVGallery.view(keys, open.dataset.photoOpen, { title: box.dataset.tripName || '' });
        return;
      }
      const take = e.target.closest('[data-photo-take]');
      if(take){
        try{
          const pick = window.ONWARD.pickPhotos && take.dataset.photoTake === 'gallery' && (!isNative() || window.ONWARD.galleryLinks) ? window.ONWARD.pickPhotos() : window.ONWARD.pickPhoto(take.dataset.photoTake).then(f => f ? [f] : []);
          const source = take.dataset.photoTake === 'camera' && !isNative() ? 'camera-web' : take.dataset.photoTake === 'camera' ? 'camera-app' : 'device';
          for(const file of await pick) await add(tripId, file, '', null, source);
        }catch(err){ if(!/cancel/i.test(String(err && err.message))) console.warn('photo', err); }
        return;
      }
      if(e.target.closest('[data-photo-secure]')){
        const saved = savedIds();
        await saveAll((await locals()).filter(p => p.tripId === tripId && atRisk(p, saved)));
        return;
      }
      const rm = e.target.closest('[data-photo-remove]');
      if(rm){
        const p = await getLocal(rm.dataset.photoRemove); if(!p) return;
        const inCloud = p.cloud === 'done' && p.serverId;
        const ok = await ask(t('Usunąć to zdjęcie z podróży?', 'Remove this photo from the trip?'), { ok: t('Usuń zdjęcie', 'Remove photo'), danger: true,
          detail: (isNative() ? t('Kopia w galerii telefonu zostaje.', 'The copy in your phone gallery stays.') + ' ' : '') + (inCloud ? t('Usuniemy też kopię w chmurze.', 'The cloud copy is deleted too.') : '') });
        if(!ok) return;
        showRemoving(box, p.id, 15);
        await unqueue(p.id).catch(() => {});
        await removeLocal(p.id);
        showRemoving(box, p.id, inCloud ? 45 : 100);
        if(inCloud){ const wait = setTimeout(() => showRemoving(box, p.id, 85), 60); await api(`/api/photos/${p.serverId}`, { method: 'DELETE' }).catch(() => {}); clearTimeout(wait); dropCloud(tripId, p.serverId); showRemoving(box, p.id, 100); }
        await finishRemoving(box, tripId, p.id); dropUrl(p.id); return;
      }
      const del = e.target.closest('[data-photo-delete]');
      if(del && await ask(t('Usunąć to zdjęcie z chmury?', 'Delete this photo from the cloud?'), { ok: t('Usuń zdjęcie', 'Delete photo'), danger: true })){
        const id = del.dataset.photoDelete;
        showRemoving(box, id, 20); setTimeout(() => removing.has(id) && showRemoving(box, id, 85), 60);
        await api(`/api/photos/${id}`, { method: 'DELETE' }).catch(() => {});
        dropCloud(tripId, id); showRemoving(box, id, 100); await finishRemoving(box, tripId, id); return;
      }
      const retry = e.target.closest('[data-photo-retry]');
      if(retry){
        retry.disabled = true;
        for(const item of (await queued()).filter(x => x.tripId === tripId && (x.state === 'failed' || x.state === 'waiting'))){ item.state = 'queued'; item.error = ''; await putQueued(item); }
        changed(tripId); clearTimeout(retryTimer); run(); return;
      }
    });
    render(box, tripId);
    run();
  }

  // Konto → Twoje zdjęcia: a cloud photo is shown from this device's small copy when there is one, else downloaded.
  async function preview(serverId){
    const p = (await locals()).find(x => x.serverId === serverId);
    return p ? localUrl(p) : thumb(serverId);
  }
  // Deleting the cloud copy from Konto: a copy on this device stays, no longer marked as being in the cloud.
  async function deleteCloud(serverId, tripId){
    const r = await api(`/api/photos/${serverId}`, { method: 'DELETE' });
    if(!r.ok && r.status !== 404) throw Object.assign(new Error(r.body.error || 'delete failed'), { status: r.status });
    for(const p of (await locals()).filter(x => x.serverId === serverId)){ p.cloud = ''; p.serverId = null; await putLocal(p).catch(() => {}); }
    dropCloud(tripId, serverId); changed(tripId);
  }
  /* ---------- Podróże → Zdjęcia (app.gallery.js): every photo of every trip in one place ---------- */
  // One list for the whole account: the photos on this device (all trips) and the cloud photos this device does not
  // have. Each item: { key, id (local id or ''), serverId, tripId, takenAt, placeName, caption, size, local, cloud, risk }.
  let libCache = null; // { at, photos, usage }
  async function library(opts){
    const fresh = opts && opts.fresh;
    if(signedIn() && navigator.onLine !== false && (fresh || !libCache || Date.now() - libCache.at > CLOUD_LIST_MS)){
      const [r, sh] = await Promise.all([api('/api/photos/library'), api('/api/photos/shared')].map(x => x.catch(() => ({ ok: false }))));
      const old = libCache || {};
      if(r.ok) libCache = { at: Date.now(), photos: r.body.photos || [], usage: r.body.usage || null, shared: old.shared, sharedBy: old.sharedBy };
      if(sh.ok) libCache = { at: 0, photos: [], usage: null, ...libCache, shared: sh.body.photos || [], sharedBy: sh.body.mine || {} };
      // The free space is shown even when the list could not be read.
      if(!libCache || !libCache.usage){
        const u = await api('/api/photos/usage').catch(() => ({ ok: false }));
        if(u.ok && u.body.usage) libCache = { at: 0, photos: [], ...libCache, usage: u.body.usage };
      }
    }
    const saved = savedIds(), mine = await locals(), here = new Set(mine.map(p => p.serverId).filter(Boolean));
    const out = mine.map(p => ({ key: 'l:' + p.id, id: p.id, serverId: p.cloud === 'done' ? p.serverId : null, tripId: p.tripId, takenAt: p.takenAt || '',
      placeName: p.placeName || '', caption: p.caption || '', size: p.size || 0, type: p.type, local: true, cloud: p.cloud === 'done', risk: atRisk(p, saved), saved: saved.has(p.id),
      full: !!p.blob, ref: !!p.ref, gone: refGone(p) }));
    if(signedIn()) for(const c of (libCache && libCache.photos) || []){
      if(c.status !== 'ready' || here.has(c.id)) continue;
      out.push({ key: 'c:' + c.id, id: '', serverId: c.id, tripId: c.tripId, takenAt: c.takenAt || c.createdAt || '', placeName: c.placeName || '', caption: c.caption || '',
        size: c.size || 0, type: c.contentType, local: false, cloud: true, risk: false, saved: false });
    }
    backfillThumbs(mine, '');
    // Who sees each of my photos, and the photos other people show to me (from: { id, name }): never mixed with mine.
    const by = (signedIn() && libCache && libCache.sharedBy) || {};
    for(const x of out) x.sharedWith = (x.serverId && by[x.serverId]) || [];
    const shared = ((signedIn() && libCache && libCache.shared) || []).map(c => ({ key: 's:' + c.id, id: '', serverId: c.id, tripId: c.tripId, from: { id: c.ownerId, name: c.ownerName || '' },
      takenAt: c.takenAt || c.createdAt || '', placeName: c.placeName || '', caption: c.caption || '', size: c.size || 0, type: c.contentType, local: false, cloud: true, risk: false, saved: false, sharedWith: [] }));
    return { photos: out, shared, usage: libCache ? libCache.usage : null, signedIn: signedIn() };
  }
  // The tile's small picture: this device's own small copy, else the server's preview ('' when there is none).
  const tileUrl = async (item) => { if(item.local){ const p = await getLocal(item.id); return p ? localUrl(p) : ''; } return thumb(item.serverId); };
  // The whole photo, for the viewer and for saving: from this device when it is here, else downloaded from the cloud.
  // Order: the copy kept here, the phone's gallery (Android app), the cloud copy. null: only the preview is left.
  async function original(item, fetchCloud){
    if(item.local){
      const p = await getLocal(item.id);
      if(p && p.blob) return p.blob;
      if(p && p.ref && window.ONWARD && window.ONWARD.galleryRead){
        const b = await window.ONWARD.galleryRead(p.ref);
        if(b) return b;
        if(refState.get(p.ref) !== false){ refState.set(p.ref, false); changed(p.tripId); } // deleted from the gallery
      }
    }
    return item.serverId && fetchCloud ? fetchCloud(item.serverId) : null;
  }
  // Removes a photo everywhere it is: this device, the upload queue and the cloud copy. step(pct) moves the bar.
  // A photo somebody shows to me only leaves my list; it stays on its owner's account.
  async function removeItem(item, step){
    step = step || (() => {});
    if(item.from){
      step(45);
      const r = await api(`/api/photos/${item.serverId}/shares/me`, { method: 'DELETE' });
      if(!r.ok) throw Object.assign(new Error(r.body.error || 'delete failed'), { status: r.status });
      if(libCache && libCache.shared) libCache.shared = libCache.shared.filter(x => x.id !== item.serverId);
      step(100); return;
    }
    if(item.local){
      step(15);
      await unqueue(item.id).catch(() => {});
      await removeLocal(item.id); dropUrl(item.id);
    }
    step(item.serverId ? 45 : 100);
    if(item.serverId){
      const r = await api(`/api/photos/${item.serverId}`, { method: 'DELETE' });
      if(!r.ok && r.status !== 404) throw Object.assign(new Error(r.body.error || 'delete failed'), { status: r.status });
      dropCloud(item.tripId, item.serverId);
      if(libCache) libCache.photos = libCache.photos.filter(x => x.id !== item.serverId);
      step(100);
    }
    changed(item.tripId);
  }
  /* ---------- showing photos to other people (app.photoshare.js) ---------- */
  const fail = (message, code) => Object.assign(new Error(message), { code });
  // Other people can only see a photo that is on the account, so one that is only on this device is uploaded first.
  // Returns its server id. Throws with a message for the person when it cannot be uploaded; it then stays as it was.
  async function toAccount(id){
    let p = await getLocal(id);
    if(p && p.cloud === 'done' && p.serverId) return p.serverId;
    if(!p) throw fail(t('Nie znaleziono zdjęcia.', 'Photo not found.'));
    if(navigator.onLine === false) throw fail(t('Brak internetu.', 'No internet.'));
    const find = async () => (await queued()).find(x => x.id === id);
    const before = await find();
    if(before) await putQueued({ ...before, state: 'queued', error: '' });
    else if(!(await enqueue(p, true))) throw fail(t('Na tym urządzeniu jest tylko mały podgląd. Dodaj zdjęcie jeszcze raz z galerii.', 'Only a small preview is on this device. Add the photo again from your gallery.'), 'preview-only');
    // Only this photo is asked for: with the cloud option off, an older waiting one stays where it is.
    if(before && !before.account && !cloudOn()) await putQueued({ ...(await find()), account: true });
    for(;;){
      await run();
      p = await getLocal(id);
      if(p && p.cloud === 'done' && p.serverId) return p.serverId;
      const q = await find();
      if(!p || !q || q.state === 'failed' || q.state === 'waiting' || navigator.onLine === false){
        if(!before && p && q){ await unqueue(id); p.cloud = ''; await putLocal(p); changed(p.tripId); }
        throw fail((q && q.state === 'failed' && q.error) || t('Nie udało się wysłać zdjęcia na Twoje konto. Spróbuj później.', 'The photo could not be uploaded to your account. Try again later.'));
      }
      await new Promise(r => setTimeout(r, 300)); // another upload is running
    }
  }
  async function call(path, init){
    const r = await api(path, init).catch(() => { throw fail(t('Brak połączenia.', 'No connection.')); });
    if(!r.ok) throw fail(r.body.error || t('Nie udało się. Spróbuj ponownie.', 'That did not work. Please try again.'), r.body.code);
    if(libCache) libCache.at = 0; // the next library() asks the server who sees what
    return r.body;
  }
  const share = (photoIds, userIds) => call('/api/photos/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photoIds, userIds }) });
  const unshare = (photoId, userId) => call(`/api/photos/${photoId}/shares/${userId}`, { method: 'DELETE' });
  async function tripPeople(tripIds){
    const r = await api('/api/photos/people?' + new URLSearchParams({ trips: tripIds.slice(0, 20).join(',') })).catch(() => ({ ok: false }));
    return r.ok ? r.body.people || [] : [];
  }

  // Saving to the phone or computer: list of { item, blob }. iPhone: one share sheet ("Save Images"); elsewhere downloads.
  async function saveItems(list){
    const ps = list.filter(x => x.blob).map(({ item, blob }) => ({ id: item.id || item.serverId, tripId: item.tripId, blob, type: blob.type || item.type || 'image/jpeg', takenAt: item.takenAt }));
    if(!ps.length) return false;
    if(ps.length === 1) return saveToPhone(ps[0]);
    await saveAll(ps); return true;
  }
  refreshRisk().catch(() => {});
  window.TripPhotos = { mount, add, run, setAccountTrips, toAccount, share, unshare, tripPeople, cloudAllowed, setCloud, count, placeCounts, takeFor, preview, deleteCloud, library, tileUrl, original, removeItem, saveItems,
    canSave: () => !isNative() || !!(navigator.canShare && window.File && navigator.canShare({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] })), phone, onChange: (fn) => listeners.add(fn), offChange: (fn) => listeners.delete(fn) };
  if(document.readyState !== 'loading') setTimeout(run, 2000); else document.addEventListener('DOMContentLoaded', () => setTimeout(run, 2000));
})();
