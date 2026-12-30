/* ON/WARD service worker (served as /sw.js): the app shell works offline, and the signed-in user's own data
   (account, favourites with saved trips and itineraries, photos, trip weather) is readable offline.
   Live data and map tiles are not kept: an old bus position or price shown as current would mislead. */
const VERSION = 'onward-v210';
const SHELL = `${VERSION}-shell`;
const API = 'onward-api'; // cleared at logout by the page
// No '/login': with PODAVO_GROUP_URL it redirects to podavo.pl, and a redirect in the list makes the install fail.
const PRECACHE = ['/plan', '/assets/app.css', '/assets/app.mobile.css', '/assets/app.js', '/assets/app.embed.js', '/assets/app.loader.js', '/assets/app.loader.css', '/assets/app.transport.js', '/assets/app.mapstyle.js', '/assets/app.ios.css', '/assets/app.discover.js', '/assets/app.home.js', '/assets/app.ask.js', '/assets/onward/icons/pod-ai-chat.webp', '/assets/onward/icons/pod-ai-plan.webp', '/assets/app.explore.js', '/assets/app.map.js', '/assets/app.places.js', '/assets/app.cityart.js', '/assets/app.dashboard.js', '/assets/app.tripdash.js', '/assets/app.tripdash.css', '/assets/app.ref.css', '/assets/app.trips.js', '/assets/app.dashboard.css', '/assets/app.explore.css', '/assets/app.calendar.js', '/assets/app.calendar.css', '/assets/app.push.js', '/assets/app.plans.js', '/assets/app.shell.css', '/assets/app.ui.js', '/assets/app.pull.js', '/assets/app.select.js', '/assets/app.select.css', '/assets/app.transport.css', '/assets/app.cities.js', '/assets/app.defaults.js', '/assets/i18n.js', '/assets/app.native.js', '/assets/app.photos.js', '/assets/app.gallery.js', '/assets/app.photoshare.js', '/assets/app.where.js', '/assets/app.gallery.css', '/assets/app.photobook.js', '/assets/app.photobook.css', '/assets/app.tour.js', '/assets/app.account.js', '/assets/app.account.css', '/assets/app.fonts.css', '/assets/fonts/plus-jakarta-sans-v12-latin.woff2', '/assets/fonts/plus-jakarta-sans-v12-latin-ext.woff2', '/assets/app.consent.js', '/assets/app.consent.css', '/assets/app.privacy.css', '/assets/app.welcome.css', '/assets/app.welcome.js', '/assets/onward/illustrations/welcome-journey.svg',
  '/assets/app.config.js', '/assets/login.css', '/assets/login.js', '/assets/manifest.webmanifest', '/assets/onward/css/tokens.css',
  '/assets/onward/logos/wordmark-on-dark.svg', '/assets/onward/logos/wordmark-short-on-dark.svg', '/assets/onward/illustrations/podavo-group.webp', '/assets/onward/logos/mark-transparent.svg', '/assets/hero.svg'];
const CDN = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];
// Read offline from the last copy: the account, saved trips and what was planned for them (AI day plans, places nearby,
// place descriptions, trips shared with the user). Copies carry X-Podavo-Saved-At, so the page can say how old they are.
const OFFLINE_API = ['/api/auth/me', '/api/auth/config', '/api/favorites', '/api/preferences', '/api/photos', '/api/weather', '/api/flights/network',
  '/api/ai/status', '/api/ai/style', '/api/ai/city-plan', '/api/places/about', '/api/places/nearby', '/api/trips/shared', '/api/trips/mine/shares'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('onward-v') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The cached copy remembers when it was saved.
async function stamped(response){
  const headers = new Headers(response.headers);
  headers.set('X-Podavo-Saved-At', new Date().toISOString());
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

async function networkFirst(request, cacheName, fallbackUrl){
  const cache = await caches.open(cacheName);
  try{
    const response = await fetch(request);
    if(response.ok && response.type !== 'opaque') cache.put(request, await stamped(response.clone()));
    return response;
  }catch(error){
    const hit = await cache.match(request) || (fallbackUrl && await caches.match(fallbackUrl));
    if(hit) return hit;
    throw error;
  }
}

async function versionedFirst(request){
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  if(hit) return hit;
  try{
    const response = await fetch(request);
    if(response.ok){
      // One copy per file: the older versions of it go.
      const path = new URL(request.url).pathname;
      const old = (await cache.keys()).filter((k) => { const u = new URL(k.url); return u.pathname === path && u.search; });
      await Promise.all(old.map((k) => cache.delete(k)));
      await cache.put(request, response.clone());
    }
    return response;
  }catch(error){
    const copy = await cache.match(request, { ignoreSearch: true }); // offline: the copy kept without a version
    if(copy) return copy;
    throw error;
  }
}

async function staleWhileRevalidate(request){
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  const fresh = fetch(request).then((response) => { if(response.ok || response.type === 'opaque') cache.put(request, response.clone()); return response; }).catch(() => hit);
  return hit || fresh;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if(request.method !== 'GET') return;
  const url = new URL(request.url);
  const same = url.origin === self.location.origin;
  if(same && (url.pathname === '/invites' || url.pathname.startsWith('/invite/'))) return; // an invitation link: always the server, never kept
  if(request.mode === 'navigate' && same){
    event.respondWith(networkFirst(request, SHELL, '/plan'));
    return;
  }
  if(same && url.pathname.startsWith('/api/')){
    if(OFFLINE_API.some((p) => url.pathname === p || url.pathname.startsWith(p + '/') || url.pathname.startsWith(p + '?'))) event.respondWith(networkFirst(request, API));
    return; // other API calls always go to the network
  }
  // A script or style named with its version (?v=…, added by the server to the pages) never changes: from the copy
  // here when there is one, so the app opens without a round trip per file.
  if(same && url.pathname.startsWith('/assets/') && url.searchParams.has('v')){ event.respondWith(versionedFirst(request)); return; }
  // The app's other files change with every update: always from the server, the copy is only for offline use.
  if(same && url.pathname.startsWith('/assets/')){ event.respondWith(networkFirst(request, SHELL)); return; }
  if(CDN.includes(url.hostname)) event.respondWith(staleWhileRevalidate(request)); // versioned libraries
});

/* Web Push (src/push.js): show the notification even when Podavo is closed, and open its page when tapped. */
self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch (e) { msg = { title: 'Podavo', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(msg.title || 'Podavo', {
    body: msg.body || '',
    icon: '/assets/logo-180.png',
    tag: msg.tag || undefined,
    renotify: !!msg.tag,
    data: { to: msg.url || '/' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.to) || '/';
  // Only pages of this site: a notification never opens another address.
  const to = new URL(raw, self.location.origin);
  const target = to.origin === self.location.origin ? to.href : self.location.origin + '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) return open.focus().then((c) => (c && 'navigate' in c ? c.navigate(target) : undefined));
    return self.clients.openWindow(target);
  }));
});
