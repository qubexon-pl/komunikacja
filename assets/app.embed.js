/* One Podavo app: podavo.voyage shown inside Podavo (podavo.pl/voyage, Clean's screens/VoyageApp.tsx).
   Contract with Podavo (it shows ONE loading screen over the frame and hides it when Voyage says a real page is ready):
   - every message goes to window.parent with Podavo's exact origin (PODAVO_GROUP_URL from /api/auth/config) as
     targetOrigin, never "*"; until that origin is known, messages wait in a queue;
   - { type:"podavo:hello" } as soon as the page boots (also on /sso);
   - { type:"podavo:path", path } (location.pathname + location.search): never on /sso or /login, and the first one only
     when the destination page has its data and is drawn (app.js calls PVEMBED.ready()); then on every route change.
     Podavo hides its loader on the first podavo:path;
   - { type:"podavo:signin-needed" } when the ticket is invalid/expired and the user is not signed in (the sign-in page);
   - unchanged: podavo:switch { app:"clean", path } and podavo:logout.
   While framed and before the first page is ready (/sso included) Voyage shows no loader of its own: <html> gets
   .pv-embedded.pv-booting, an empty #f3f6fa screen that Podavo's loader covers (app.loader.css). Loaders inside pages
   later on are fine. Outside the frame nothing here runs and the normal loaders stay.
   Loaded without defer, before app.loader.js. */
(function(){
  'use strict';
  var framed=false;
  try{ framed=window.parent!==window; }catch(e){ framed=true; }
  var parentOrigin=null, queue=[], ready=false, last='', READY_FALLBACK_MS=15000;

  function post(msg){
    if(!framed) return false;
    if(!parentOrigin){ queue.push(msg); return true; }
    try{ window.parent.postMessage(msg, parentOrigin); return true; }catch(e){ return false; }
  }
  function setParent(url){
    if(!framed || !url || parentOrigin) return;
    try{ parentOrigin=new URL(url).origin; }catch(e){ return; }
    var q=queue; queue=[]; q.forEach(post);
  }
  // A page Podavo may show: not the sign-in hand-over (/sso) and not the sign-in form (/login).
  function shownPath(){ var p=location.pathname; return p!=='/sso' && p!=='/login'; }
  function report(){
    if(!ready || !shownPath()) return;
    var p=location.pathname+location.search;
    if(p===last) return;
    last=p; post({type:'podavo:path', path:p});
  }
  // app.js: the first page has its data and is drawn. Only then the first podavo:path (Podavo hides its loader).
  function markReady(){
    if(!framed || ready) return;
    ready=true;
    document.documentElement.classList.remove('pv-booting');
    report();
  }
  window.PVEMBED={embedded:framed, post:post, setParent:setParent, ready:markReady, get isReady(){ return ready; }};
  if(!framed) return;
  // Podavo's loader covers only the first page in the frame. A page opened from another Voyage page (back from the admin
  // panel), reached with the phone's Back button or reloaded in place (the language switch) has nothing over it, so it is drawn at once, not left empty.
  function fromVoyage(){
    try{
      var nav=performance.getEntriesByType('navigation')[0];
      if(nav && (nav.type==='reload' || nav.type==='back_forward')) return true;
      var from=new URL(document.referrer);
      return from.origin===location.origin && from.pathname!=='/sso' && from.pathname!=='/login';
    }catch(e){ return false; }
  }
  document.documentElement.classList.add('pv-embedded');
  if(location.pathname==='/sso' || !fromVoyage()) document.documentElement.classList.add('pv-booting');

  post({type:'podavo:hello'});
  if(location.pathname==='/login') post({type:'podavo:signin-needed'});

  // Podavo's origin: the group address the server is configured with. Asked here so /sso and /login know it too.
  try{
    fetch('/api/auth/config', {credentials:'same-origin'}).then(function(r){ return r.ok?r.json():null; })
      .then(function(c){ if(c && c.groupUrl) setParent(c.groupUrl); }).catch(function(){});
  }catch(e){}

  // Route changes after the first page: pushState/replaceState inside the app and the back button.
  ['pushState','replaceState'].forEach(function(k){
    var orig=history[k];
    history[k]=function(){ var r=orig.apply(this, arguments); setTimeout(report,0); return r; };
  });
  window.addEventListener('popstate', report);
  // Never leave Podavo's loader up for good: a page that cannot finish loading still says where it is after a while.
  setTimeout(function(){ if(shownPath()) markReady(); }, READY_FALLBACK_MS);

  // Links to Podavo Clean (through the single sign-on) switch the outer app.
  document.addEventListener('click', function(e){
    var a=e.target.closest && e.target.closest('a[href^="/api/auth/sso/clean"], #cleanBtn, #groupBtn, [data-podavo-switch]');
    if(!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button>0) return;
    var path='/';
    try{ path=new URL(a.getAttribute('href')||'/', location.href).searchParams.get('dalej')||'/'; }catch(err){}
    if(a.id==='groupBtn' || a.hasAttribute('data-podavo-all')) path='/';
    if(post({type:'podavo:switch', app:'clean', path:path})){ e.preventDefault(); e.stopPropagation(); }
  }, true);
})();
