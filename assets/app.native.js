"use strict";
/* Most ON/WARD code is the same on the web, Android and iOS. This file holds the differences.
   On the web it only adds small helpers (share, photo picking) with browser fallbacks; inside the Capacitor apps it:
   - sends /api/… calls to the API server with the session as a bearer token (kept in the Keychain / Android Keystore),
   - signs in with Google (Android: in the phone's browser; iOS: natively) and keeps the app session,
   - opens Google Maps links in the Maps app, handles the Android back button, GPS permission, status bar and splash. */
(function(){
  const cap = window.Capacitor;
  const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const P = native ? cap.Plugins : {};
  const config = window.ONWARD_CONFIG || {};
  const API = String(config.apiBase || '').replace(/\/+$/, '');
  const TOKEN_KEY = 'onward.session';
  let token = null;

  const ON = window.ONWARD = { native, platform: native ? cap.getPlatform() : 'web', apiBase: API };
  if(native) document.documentElement.classList.add('is-native', 'platform-' + ON.platform);

  /* ---------- session token in secure storage ---------- */
  const secure = P.SecureStoragePlugin;
  const tokenReady = !native ? Promise.resolve(null) : (secure ? secure.get({ key: TOKEN_KEY }).then(r => (token = r.value || null)).catch(() => null) : Promise.resolve(null));
  ON.setToken = async (value) => {
    token = value || null;
    if(!token) ON.track?.stop(); // signed out: nothing is sent in the background any more
    if(!secure) return;
    try{ if(token) await secure.set({ key: TOKEN_KEY, value: token }); else await secure.remove({ key: TOKEN_KEY }); }catch(e){ /* nothing stored yet */ }
  };
  ON.hasSession = () => !!token;

  /* ---------- Android: location sent while the app is closed (TripTrackerPlugin.java, TripTrackerService.java) ---------- */
  if(ON.platform === 'android' && P.TripTracker && API){
    const T = P.TripTracker, safe = (p, other) => p.catch(e => { console.warn('TripTracker', e && e.message); return other; });
    ON.track = {
      allow: () => safe(T.allow().then(r => r.location === true), false),
      status: () => safe(T.status(), {}),
      start: async (o) => { await tokenReady; return token ? safe(T.start({ ...o, base: API, token }).then(r => r.running === true), false) : false; },
      stop: () => safe(T.stop(), null),
    };
  }

  /* ---------- API calls: same endpoints for web and apps ---------- */
  const origFetch = window.fetch.bind(window);
  const isApi = (url) => typeof url === 'string' && url.startsWith('/api/');
  if(native){
    window.fetch = async function(input, init){
      const url = typeof input === 'string' ? input : input && input.url;
      if(!isApi(url) || !API) return origFetch(input, init);
      await tokenReady;
      const headers = new Headers((init && init.headers) || (typeof input !== 'string' && input.headers) || {});
      if(token) headers.set('Authorization', 'Bearer ' + token);
      // Sign-in calls answer with the session in the body instead of a cookie the app could not keep.
      if(url.startsWith('/api/auth/')) headers.set('X-Auth-Mode', 'token');
      const response = await origFetch(API + url, { ...(init || {}), headers, credentials: 'omit' });
      if(url.startsWith('/api/auth/') && response.ok){
        const copy = response.clone();
        copy.json().then(body => {
          if(body && typeof body.token === 'string') ON.setToken(body.token);
          if(url.startsWith('/api/auth/logout') || (url.startsWith('/api/auth/account/delete/confirm') && body.deleted)) ON.setToken(null);
        }).catch(() => {});
      }
      if(response.status === 401 && token && url === '/api/auth/me') ON.setToken(null);
      return response;
    };
  }
  ON.apiUrl = (path) => (native && API ? API + path : path);
  ON.authHeaders = () => (native && token ? { Authorization: 'Bearer ' + token } : {});

  /* ---------- pages: in the app the pages are files, not server routes ---------- */
  ON.loginUrl = (returnTo) => native ? '/login.html' : '/login' + (returnTo ? '?returnTo=' + encodeURIComponent(returnTo) : '');
  ON.homeUrl = () => native ? '/index.html' : '/plan';
  ON.whenSignedIn = (fn) => tokenReady.then(() => { if(token) fn(); });
  /* ---------- Google sign-in ----------
     Android: in the phone's browser. The app makes a secret, opens the server's Google sign-in with the secret's
     SHA-256, and the browser comes back with pl.podavo.voyage://signin?code=…, which works only with that secret.
     It needs no Google client id in the app and no registered signing key. iOS: Google's own window (SocialLogin). */
  const G_PENDING = 'onward.google', G_LINK = /^pl\.podavo\.voyage:\/\/signin\?/;
  const G_FAILED = 'Logowanie przez Google nie powiodło się. Spróbuj ponownie albo zaloguj się kodem z e-maila.';
  const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  let googleWait = null; // the sign-in page waiting for the browser: { ok, fail }
  // The link that brings the person back. Resolves to true when it was ours; then this page is being left.
  async function googleReturn(link){
    if(!G_LINK.test(String(link || ''))) return false;
    const q = new URLSearchParams(String(link).split('?')[1]);
    let pending = null;
    try{ pending = JSON.parse(localStorage.getItem(G_PENDING)); }catch(e){}
    if(!pending || pending.challenge !== q.get('c')) return false; // an old link, or one this app did not ask for
    localStorage.removeItem(G_PENDING);
    const wait = googleWait; googleWait = null;
    try{
      if(!q.get('code')) throw new Error(G_FAILED);
      const r = await window.fetch('/api/auth/google/app', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: q.get('code'), verifier: pending.verifier }) })
        .catch(() => { throw new Error('Wystąpił błąd połączenia. Spróbuj ponownie.'); });
      const body = await r.json().catch(() => ({}));
      if(!r.ok || !body.token) throw new Error(body.error || G_FAILED);
      await ON.setToken(body.token);
      try{ localStorage.removeItem('podavo-voyage-last-activity'); }catch(e){}
      if(wait) wait.ok(body.user); else location.replace(ON.homeUrl());
    }catch(e){
      if(wait) wait.fail(e); else location.replace('/login.html?error=google_signin_failed');
    }
    return true;
  }
  // Android may have closed the app while the browser was open: then the link is what starts it again.
  const googleLaunch = ON.platform === 'android' && P.App && P.App.getLaunchUrl
    ? tokenReady.then(() => P.App.getLaunchUrl()).then(r => googleReturn(r && r.url)).catch(() => false) : Promise.resolve(false);
  if(ON.platform === 'android'){
    P.App?.addListener('appUrlOpen', (e) => { googleReturn(e && e.url); });
    // The browser was closed without signing in. On success this can come just before the link, so wait a moment.
    P.Browser?.addListener('browserFinished', () => {
      const wait = googleWait;
      setTimeout(() => { if(wait && googleWait === wait){ googleWait = null; wait.fail(new Error('Logowanie przez Google zostało przerwane. Spróbuj ponownie.')); } }, 1500);
    });
  }
  // Can this build sign in with Google? (config: /api/auth/config)
  ON.googleReady = (config_) => ON.platform === 'android' ? !!(config_.googleAppUrl && P.Browser && P.App)
    : !!(config_.googleNativeEnabled && P.SocialLogin && config.google && config.google.webClientId);
  ON.googleSignIn = async function(startUrl){
    if(ON.platform === 'android'){
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      localStorage.setItem(G_PENDING, JSON.stringify({ verifier, challenge }));
      const back = new Promise((ok, fail) => { googleWait = { ok, fail }; });
      try{ await P.Browser.open({ url: startUrl + '?app=' + challenge }); }
      catch(e){ googleWait = null; console.warn('Google sign-in', e && e.message); throw new Error('Nie udało się otworzyć przeglądarki. Zaloguj się kodem z e-maila.'); }
      return back;
    }
    const google = config.google || {};
    let idToken;
    try{
      await P.SocialLogin.initialize({ google: { webClientId: google.webClientId, iOSClientId: google.iosClientId, iOSServerClientId: google.webClientId, mode: 'online' } });
      const res = await P.SocialLogin.login({ provider: 'google', options: { scopes: ['email', 'profile'] } });
      idToken = res && res.result && res.result.idToken;
    }catch(e){ console.warn('Google sign-in', e && e.message); } // the plugin's own text is technical and in English
    if(!idToken) throw new Error(G_FAILED);
    const r = await window.fetch('/api/auth/google/native', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
    const body = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(body.error || 'Nie udało się zalogować przez Google.');
    await ON.setToken(body.token);
    return body.user;
  };

  // The app opens on the welcome page (welcome.html) until the person signs in, once per launch, like / on the website.
  if(native && /^\/(index\.html)?$/.test(location.pathname)){
    let welcomed = false;
    try{ welcomed = sessionStorage.getItem('onward.welcomed') === '1'; }catch(e){}
    if(!welcomed) Promise.all([tokenReady, googleLaunch]).then(([, leaving]) => { if(!token && !leaving) location.replace('/welcome.html'); });
  }

  /* ---------- external links: Google Maps navigation and other sites ---------- */
  const MAPS = /^https:\/\/(www\.)?google\.[a-z.]+\/maps|^https:\/\/maps\.(google|app\.goo)\.|^https:\/\/goo\.gl\/maps/;
  ON.openExternal = async function(url){
    if(!native){ window.open(url, '_blank', 'noopener'); return; }
    try{
      if(MAPS.test(url) && P.AppLauncher){ await P.AppLauncher.openUrl({ url }); return; } // Maps app if installed, otherwise the browser
      if(P.Browser){ await P.Browser.open({ url }); return; }
    }catch(e){ /* fall through */ }
    window.open(url, '_blank');
  };
  if(native){
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="http"]');
      if(!a || e.defaultPrevented) return;
      const href = a.getAttribute('href');
      if(API && href.startsWith(API + '/')) return;
      e.preventDefault();
      ON.openExternal(href);
    }, true);
  }

  /* ---------- sharing ---------- */
  ON.share = async function({ title, text, url }){
    try{
      if(native && P.Share){ await P.Share.share({ title, text, url, dialogTitle: title }); return true; }
      if(navigator.share){ await navigator.share({ title, text, url }); return true; }
      if(navigator.clipboard){ await navigator.clipboard.writeText([text, url].filter(Boolean).join('\n')); return 'copied'; }
    }catch(e){ if(e && e.name === 'AbortError') return false; }
    return false;
  };

  /* ---------- photos: camera or gallery ---------- */
  // Android app: a trip photo is a link to the phone's gallery, not a copy (GalleryRefPlugin.java). The File handed to
  // app.photos.js carries the link as galleryRef; the app keeps only a small preview and reads the photo from the
  // gallery when it is opened. Older Android (no capture) and iOS use the Camera plugin, as before.
  const GR = native && ON.platform === 'android' ? P.GalleryRef : null;
  const deviceSave = () => { try{ return localStorage.getItem('pv.photos.toDevice') !== '0'; }catch(e){ return true; } };
  const refUrl = (uri) => cap.convertFileSrc ? cap.convertFileSrc(uri) : uri;
  async function refFile(r){
    const blob = await (await origFetch(refUrl(r.uri))).blob();
    const type = blob.type || r.type || 'image/jpeg';
    const file = new File([blob], 'photo.' + ((type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')), { type });
    file.galleryRef = r.persisted ? r.uri : ''; // without a lasting grant the app keeps its own copy
    return file;
  }
  ON.galleryLinks = !!GR;
  // The whole photo from the gallery; null when it was deleted there (or can no longer be read).
  ON.galleryRead = async (uri) => {
    if(!GR || !uri) return null;
    try{ const r = await origFetch(refUrl(uri)); if(!r.ok) return null; const b = await r.blob(); return b.size ? b : null; }catch(e){ return null; }
  };
  // uri -> still in the gallery? Photos it cannot answer for are left out.
  ON.galleryCheck = async (uris) => { if(!GR || !uris.length) return {}; try{ return (await GR.check({ uris })).exists || {}; }catch(e){ return {}; } };
  ON.galleryRelease = (uri) => { if(GR && uri) GR.release({ uri }).catch(() => {}); };
  ON.pickPhoto = async function(source){
    if(GR && source !== 'camera'){ const r = await GR.pick({ multiple: false }); return r.photos && r.photos[0] ? refFile(r.photos[0]) : null; }
    // A camera shot goes straight into the gallery; with saving turned off it stays only in the app (Camera plugin).
    if(GR && source === 'camera' && deviceSave()){
      try{ return await refFile(await GR.capture()); }
      catch(e){ if(/cancel/i.test(String(e && e.message))) throw e; /* Android 9 and older: Camera plugin below */ }
    }
    if(native && P.Camera){
      const photo = await P.Camera.getPhoto({ quality: 85, resultType: 'uri', source: source === 'camera' ? 'CAMERA' : 'PHOTOS', saveToGallery: source === 'camera' && (() => { try{ return localStorage.getItem('pv.photos.toDevice') !== '0'; }catch(e){ return true; } })(), // a camera shot also goes to the phone's gallery unless turned off in Zdjęcia z podróży
        correctOrientation: true, width: 2560 });
      const blob = await (await origFetch(photo.webPath)).blob();
      const type = blob.type || ('image/' + (photo.format === 'jpg' ? 'jpeg' : photo.format || 'jpeg'));
      return new File([blob], 'photo.' + (photo.format || 'jpg'), { type });
    }
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
      if(source === 'camera') input.capture = 'environment';
      input.addEventListener('change', () => resolve(input.files && input.files[0] || null), { once: true });
      input.click();
    });
  };
  // The gallery button takes several photos at once (in the browser, and as gallery links in the Android app).
  ON.pickPhotos = async function(){
    if(GR){ const r = await GR.pick({ multiple: true }); const out = []; for(const x of r.photos || []){ try{ out.push(await refFile(x)); }catch(e){} } return out; }
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file'; input.multiple = true; input.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
      input.addEventListener('change', () => resolve(Array.from(input.files || [])), { once: true });
      input.click();
    });
  };

  /* ---------- keyboard: the field you type in goes up to just under the top bar (browser and apps) ----------
     On a phone the top bar (logo, PL/EN, Konto) and the bottom menu always stay on screen; pages, dialogs and the
     keyboard use the space between them. Their heights are kept in --app-top and --app-bottom for the CSS.
     When you tap a field, once the keyboard has opened we scroll the nearest scrolling box (a dialog body, or the
     page) so the field sits right under the top bar (or the top of the dialog), with the place suggestions below it.
     While you type, the page gets extra room at the bottom (.kb-room) so even the last field can go up that far.
     If the app's web view is not resized at all, the part the keyboard covers is --kb-overlap. */
  (function keepFieldUnderHeader(){
    const root = document.documentElement;
    const NO_KEYBOARD = /^(button|submit|reset|checkbox|radio|range|color|file|image|hidden|date|time|datetime-local|month|week)$/;
    const isTyping = (el) => !!el && el.nodeType === 1 && (el.tagName === 'TEXTAREA' || el.isContentEditable ||
      (el.tagName === 'INPUT' && !NO_KEYBOARD.test(el.type)));
    const phone = () => window.matchMedia('(max-width:767px)').matches;
    const touch = () => window.matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 0;
    let nativeKb = 0;                   // keyboard height from the app plugin, in CSS px
    let fullH = window.innerHeight, fullW = window.innerWidth; // page height without the keyboard
    let overlap = 0, timer = 0, roomTimer = 0, roomEl = null;
    const vv = window.visualViewport;

    /* top bar and bottom menu heights, for dialogs and sheets that sit between them */
    function bars(){
      const top = document.querySelector('.topbar'), nav = document.querySelector('.bottom-nav');
      // on a computer the same <nav> is the left sidebar (app.shell.css), which takes no height from the page
      const navH = nav && phone() && getComputedStyle(nav).display !== 'none' ? nav.offsetHeight : 0;
      if(top) root.style.setProperty('--app-top', top.offsetHeight + 'px');
      root.style.setProperty('--app-bottom', navH + 'px');
    }
    document.addEventListener('DOMContentLoaded', () => {
      bars();
      if(window.ResizeObserver){ const ro = new ResizeObserver(bars); document.querySelectorAll('.topbar, .bottom-nav').forEach(el => ro.observe(el)); }
    });

    function measure(){
      if(window.innerWidth !== fullW){ fullW = window.innerWidth; fullH = window.innerHeight; }
      if(!nativeKb && !isTyping(document.activeElement)) fullH = window.innerHeight;
      else fullH = Math.max(fullH, window.innerHeight);
      const shrunk = fullH - Math.min(window.innerHeight, vv ? vv.height : window.innerHeight);
      // the app reports the keyboard; if the page did not shrink by that much, the rest covers the page
      const covered = nativeKb ? nativeKb - (fullH - window.innerHeight) : 0;
      overlap = covered > 100 ? covered : 0;
      root.style.setProperty('--kb-overlap', overlap + 'px');
      const open = nativeKb > 0 || (isTyping(document.activeElement) && shrunk > 150);
      root.classList.toggle('keyboard-open', open);
      return open;
    }

    // Where the field should end up: under the top bar on the page, under the top of the scrolling body in a dialog.
    function topLimit(el){
      const bar = document.querySelector('.topbar');
      let top = 0;
      if(bar){ const pos = getComputedStyle(bar).position; if(pos === 'sticky' || pos === 'fixed') top = Math.max(0, bar.getBoundingClientRect().bottom); }
      // the trip page: its own bar (name and tabs) sticks at the top instead
      const trip = document.body.classList.contains('pv-trip-dash') && el.closest('#tripPage .tw-panel') ? document.querySelector('#tripPage [data-tw-sticky]') : null;
      if(trip) top = Math.max(top, trip.offsetHeight);
      const box = el.closest('.modal-body, .modal, .tp-sheet-body, .pv-sheet-body');
      if(box) top = Math.max(top, box.getBoundingClientRect().top);
      // our own sheets (.xp-modal) cover the top bar; the field goes under the sheet's own (sticky) header
      const sheet = el.closest('.xp-modal-box');
      if(sheet){ const head = sheet.querySelector(':scope > .mp-shead, :scope > .ag-head'); top = Math.max(vv ? vv.offsetTop : 0, (head || sheet).getBoundingClientRect()[head ? 'bottom' : 'top']); }
      if(vv) top = Math.max(top, vv.offsetTop);
      return top;
    }

    // Extra room under the content while typing, so the field can scroll up even at the end of the page or dialog.
    function giveRoom(el){
      clearTimeout(roomTimer);
      if(el.closest('.xc-foot')) return; // the chat's field already sits right above the keyboard
      const box = el.closest('.modal-body, .xp-modal-box') || document.body;
      if(roomEl && roomEl !== box) roomEl.classList.remove('kb-room');
      roomEl = box; box.classList.add('kb-room');
    }
    function takeRoom(){
      // later, so a tap on a place suggestion lands before the page gets shorter
      clearTimeout(roomTimer);
      roomTimer = setTimeout(() => { if(isTyping(document.activeElement)) return; roomEl?.classList.remove('kb-room'); roomEl = null; }, 700);
    }

    function scrollBy(el, delta){
      for(let p = el.parentElement; p && Math.abs(delta) > 1 && p !== document.body && p !== root; p = p.parentElement){
        const oy = getComputedStyle(p).overflowY;
        if(!/(auto|scroll)/.test(oy) || p.scrollHeight <= p.clientHeight) continue;
        const before = p.scrollTop;
        p.scrollTop = before + delta;
        delta -= p.scrollTop - before;
      }
      // a window over the page: the page behind it stays where it is
      if(Math.abs(delta) > 1 && !el.closest('.tp-sheet-layer, .pv-sheet-layer')) window.scrollBy(0, delta);
    }

    function reveal(){
      const el = document.activeElement;
      if(!isTyping(el) || !el.isConnected) return;
      const open = measure();
      if(el.closest('.xc-foot')) return;
      const onPhone = phone() && touch();
      if(!open && !onPhone) return;    // a computer without an on-screen keyboard: nothing to do
      // small pop-ups (calendar, tour, questions) only need the field visible
      if(el.closest('.tour, .ask-layer, .rng-pop, .dp-pop, .dropdown-menu')){
        const r = el.getBoundingClientRect(), top = topLimit(el), bottom = Math.min(vv ? vv.offsetTop + vv.height : window.innerHeight, window.innerHeight - overlap);
        if(r.top < top + 8) scrollBy(el, r.top - top - 8); else if(r.bottom > bottom - 8) scrollBy(el, r.bottom - bottom + 8);
        return;
      }
      if(onPhone) giveRoom(el);
      // the whole field with its label goes up, not only the text box
      let top = el.getBoundingClientRect().top;
      for(const sel of ['.pl-field', '.ctx-search', 'label', '.cp-field']){
        const box = el.closest(sel);
        if(box && box.getBoundingClientRect().height < 160){ top = Math.min(top, box.getBoundingClientRect().top); break; }
      }
      // a label written just above the field (not around it) goes up with it
      const lab = el.labels && el.labels[0];
      if(lab && !lab.contains(el)){ const lt = lab.getBoundingClientRect().top; if(lt < top && top - lt < 80) top = lt; }
      const delta = top - (topLimit(el) + 8);
      if(Math.abs(delta) > 2) scrollBy(el, delta);
    }

    function later(ms){ clearTimeout(timer); timer = setTimeout(reveal, ms); }

    document.addEventListener('focusin', (e) => {
      if(!isTyping(e.target)) return;
      if(phone() && touch()) giveRoom(e.target);
      later(320);                       // after the keyboard has opened
      setTimeout(reveal, 700);          // and once more if it was slow
    });
    // tapping a field that is already focused brings the keyboard back without a new focus event
    document.addEventListener('click', (e) => { if(isTyping(e.target) && e.target === document.activeElement) later(320); }, true);
    document.addEventListener('focusout', () => setTimeout(() => { if(!isTyping(document.activeElement)){ measure(); takeRoom(); } }, 50));
    const onResize = () => { bars(); measure(); if(isTyping(document.activeElement)) later(80); };
    window.addEventListener('resize', onResize);
    if(vv) vv.addEventListener('resize', onResize);

    if(native && P.Keyboard){
      P.Keyboard.addListener('keyboardWillShow', (info) => { nativeKb = (info && info.keyboardHeight) || 1; root.classList.add('keyboard-open'); });
      P.Keyboard.addListener('keyboardDidShow', (info) => { nativeKb = (info && info.keyboardHeight) || nativeKb || 1; measure(); later(30); });
      P.Keyboard.addListener('keyboardWillHide', () => { nativeKb = 0; measure(); });
      P.Keyboard.addListener('keyboardDidHide', () => { nativeKb = 0; measure(); });
    }
  })();

  /* ---------- phone: the bottom menu and the logo close an open dialog before they take you somewhere ---------- */
  document.addEventListener('click', (e) => {
    if(!e.target.closest || !e.target.closest('.bottom-nav a, .topbar a.brand')) return;
    if(!window.bootstrap) return;
    document.querySelectorAll('.modal.show').forEach(m => window.bootstrap.Modal.getInstance(m)?.hide());
  }, true);

  /* ---------- pull down to refresh (the app, and the web app on the Home Screen) ----------
     A firm swipe down at the top of the page reloads it with fresh data. Browsers have their own, so only installed. */
  (function pullToRefresh(){
    const installed = native || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if(!installed) return;
    const LIMIT = 80;                     // px of pull (after resistance) that reloads
    // Never from inside a sheet, a dialog or a map: a swipe there scrolls or pans, it must not reload the page
    // (a reload throws away a half-filled form - e.g. the sightseeing plan in the city sheet).
    const SKIP = '.leaflet-container, .maplibregl-map, .modal, .offcanvas, [role="dialog"], [data-pv-trap], .tp-sheet-layer, input, textarea, select, button, label, [contenteditable], [data-no-pull]';
    let startY = 0, startX = 0, pull = 0, active = false, el = null;
    const ui = () => {
      if(el) return el;
      el = document.createElement('div');
      el.className = 'pull-refresh'; el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>';
      document.body.appendChild(el);
      return el;
    };
    const draw = (y, ready) => {
      const e = ui();
      e.style.transform = `translate(-50%, ${Math.min(y, LIMIT * 1.4) - 48}px) rotate(${y * 3}deg)`;
      e.style.opacity = String(Math.min(1, y / LIMIT));
      e.classList.toggle('ready', ready);
    };
    const scrolledInside = (node) => {
      for(let n = node; n && n !== document.body && n.nodeType === 1; n = n.parentElement){
        if(n.scrollTop > 0) return true;
      }
      return false;
    };
    document.addEventListener('touchstart', (e) => {
      active = false;
      if(e.touches.length !== 1 || document.body.classList.contains('modal-open') || document.body.classList.contains('pv-sheet-open')) return;
      if(document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return; // typing: never reload
      if((document.scrollingElement || document.documentElement).scrollTop > 0) return;
      const t = e.target;
      if(t.closest && t.closest(SKIP)) return;
      if(scrolledInside(t)) return;
      startY = e.touches[0].clientY; startX = e.touches[0].clientX; pull = 0; active = true;
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if(!active) return;
      const dy = e.touches[0].clientY - startY, dx = e.touches[0].clientX - startX;
      if(pull === 0 && (dy <= 0 || Math.abs(dx) > Math.abs(dy))){ active = false; return; } // scrolling up or sideways
      pull = Math.max(0, dy * 0.5);   // resistance: it takes a deliberate swipe
      if(e.cancelable) e.preventDefault();
      draw(pull, pull >= LIMIT);
    }, { passive: false });
    const end = () => {
      if(!active) return;
      active = false;
      if(pull >= LIMIT){
        const e = ui(); e.classList.add('spinning');
        e.style.transform = `translate(-50%, ${LIMIT - 40}px)`;
        setTimeout(() => location.reload(), 150);
        return;
      }
      if(el){ el.style.transition = 'transform .2s, opacity .2s'; draw(0, false); setTimeout(() => { if(el) el.style.transition = ''; }, 220); }
      pull = 0;
    };
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', end, { passive: true });
  })();

  if(!native && navigator.geolocation && navigator.geolocation.getCurrentPosition){
    // Browser and home-screen app: a GPS fix indoors, or network location without Wi-Fi, often times out. Every
    // location request gets one more try the other way (other accuracy, a fix up to 10 minutes old) before it fails.
    // A refusal (code 1) is passed on at once.
    const geo = navigator.geolocation, first = geo.getCurrentPosition.bind(geo);
    geo.getCurrentPosition = function(ok, fail, opts){
      const o = opts || {};
      first(ok, (err) => {
        if(!err || err.code === 1){ if(fail) fail(err); return; }
        console.warn('GPS', err.code, err.message);
        first(ok, (again) => { if(fail) fail(again || err); },
          { enableHighAccuracy: !o.enableHighAccuracy, timeout: Math.max(o.timeout || 0, 20000), maximumAge: Math.max(o.maximumAge || 0, 10 * 60 * 1000) });
      }, opts);
    };
  }

  if(!native){
    // The install offer can come before the page script is ready: keep it until the "Install app" button asks for it.
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });
    window.addEventListener('appinstalled', () => { window.__installPrompt = null; });
    // Web/PWA: cache the app shell and the user's saved trips for offline use.
    if('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')){
      window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(e => console.warn('service worker', e)));
    }
    return;
  }

  /* ---------- GPS through the native permission prompt ---------- */
  if(P.Geolocation && navigator.geolocation){
    const Geo = P.Geolocation;
    const text = (err) => String((err && (err.code ? err.code + ' ' : '') + (err.message || err)) || '');
    const denied = (err) => /denied|permission|GLOC-0003/i.test(text(err)) && !/enable|GLOC-0009/i.test(text(err));
    // Ask for the permission first: some plugin versions fail getCurrentPosition instead of prompting. When the phone's
    // location is switched off, checkPermissions itself fails ("Location services are not enabled"); that must not stop
    // us, because getCurrentPosition then shows Android's own "Turn on location?" dialog.
    const granted = (st) => st && (st.location === 'granted' || st.coarseLocation === 'granted');
    const allowed = async () => {
      if(!Geo.checkPermissions) return;
      let st;
      try{ st = await Geo.checkPermissions(); }catch(e){ console.warn('GPS checkPermissions', text(e)); return; }
      if(granted(st)) return;
      let after;
      try{ after = await Geo.requestPermissions(); }catch(e){ console.warn('GPS requestPermissions', text(e)); return; }
      if(!granted(after)) throw new Error('Location permission denied');
    };
    const ask = (opts, high, maxAge, timeout) => Geo.getCurrentPosition({ enableHighAccuracy: high, timeout, maximumAge: maxAge });
    navigator.geolocation.getCurrentPosition = function(ok, fail, opts){
      const high = !!(opts && opts.enableHighAccuracy), timeout = (opts && opts.timeout) || 15000, maxAge = (opts && opts.maximumAge) || 0;
      allowed()
        .then(() => ask(opts, high, maxAge, timeout))
        // GPS indoors or network location without Wi-Fi can time out: one more try the other way, accepting a fix
        // from the last 10 minutes, before giving up.
        .catch(err => { if(denied(err) || /enable|GLOC-00(07|09|17)/i.test(text(err))) throw err; console.warn('GPS', text(err)); return ask(opts, !high, Math.max(maxAge, 10 * 60 * 1000), Math.max(timeout, 20000)); })
        .then(pos => ok({ coords: pos.coords, timestamp: pos.timestamp }))
        .catch(err => { console.warn('GPS failed', text(err)); if(fail) fail({ code: denied(err) ? 1 : 2, message: text(err) }); });
    };
  }

  /* ---------- Android back button: close what is open, then go back, then leave ---------- */
  if(P.App){
    P.App.addListener('backButton', ({ canGoBack }) => {
      const modal = document.querySelector('.modal.show');
      if(modal && window.bootstrap){ window.bootstrap.Modal.getInstance(modal)?.hide(); return; }
      const menu = document.querySelector('.dropdown-menu.show');
      if(menu){ menu.classList.remove('show'); return; }
      if(canGoBack || history.length > 1) history.back(); else P.App.exitApp();
    });
  }

  /* ---------- status bar and splash (the keyboard is handled above) ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    // Android 15+ draws the app under both system bars: the icons must suit the page behind them. The sign-in and
    // welcome pages are always light (dark icons); the other pages start with the navy top bar (white icons).
    const light = { '/login.html': '#F4F7FB', '/welcome.html': '#FFFFFF', '/privacy.html': '#FFFFFF' }[location.pathname];
    const quiet = (p) => { p?.catch?.(() => {}); };
    try{
      quiet(P.StatusBar?.setStyle({ style: light ? 'LIGHT' : 'DARK' })); // LIGHT = dark icons for a light background
      if(ON.platform === 'android'){
        quiet(P.StatusBar?.setBackgroundColor({ color: light || '#173B70' }));
        quiet(P.SystemBars?.setStyle({ bar: 'NavigationBar', style: light ? 'LIGHT' : 'DEFAULT' }));
      }
    }catch(e){}
    setTimeout(() => P.SplashScreen?.hide(), 150);
  });
})();
