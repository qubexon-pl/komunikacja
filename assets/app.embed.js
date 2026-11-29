/* One Podavo app: podavo.voyage shown inside Podavo (podavo.pl/voyage, Clean's screens/VoyageApp.tsx).
   When this page runs in that frame:
   - <html> gets .pv-embedded (CSS hides what the outer app already has: install button, the other Podavo app items);
   - every page change is reported to Podavo, which keeps its address at /voyage<path> (refresh and share keep the place);
   - "podavo.clean", "Wszystkie aplikacje Podavo" and Podavo Clean events in the calendar switch the outer app instead
     of opening another app or a page inside the frame;
   - signing out asks the outer app to sign out (one sign-out for the family).
   Messages go only to the Podavo group address the server is configured with (config.groupUrl, set from app.js through
   PVEMBED.setParent); until then they wait. Loaded without defer, before app.loader.js. */
(function(){
  'use strict';
  var embedded=false;
  try{ embedded=window.top!==window.self; }catch(e){ embedded=true; }
  var parentOrigin=null, queue=[];
  function post(msg){
    if(!embedded) return false;
    if(!parentOrigin){ queue.push(msg); return true; }
    try{ window.parent.postMessage(msg, parentOrigin); return true; }catch(e){ return false; }
  }
  function setParent(url){
    if(!embedded || !url) return;
    try{ parentOrigin=new URL(url).origin; }catch(e){ return; }
    var q=queue; queue=[]; q.forEach(post);
  }
  window.PVEMBED={embedded:embedded, post:post, setParent:setParent};
  if(!embedded) return;
  document.documentElement.classList.add('pv-embedded');

  // Signals with no data in them (safe for any origin; Podavo checks who sent them): "Voyage is here" on every page,
  // and "not signed in here" on the sign-in page, so Podavo can sign in again or offer to open Voyage on its own.
  function signal(type){ try{ window.parent.postMessage({type:type}, '*'); }catch(e){} }
  signal('podavo:hello');
  if(location.pathname==='/login') signal('podavo:signin-needed');

  // Page changes → the outer address. Not for the sign-in hand-over pages.
  var last='';
  function report(){
    var p=location.pathname+location.search;
    if(p===last || location.pathname==='/sso' || location.pathname==='/login') return;
    last=p; post({type:'podavo:path', path:p});
  }
  ['pushState','replaceState'].forEach(function(k){
    var orig=history[k];
    history[k]=function(){ var r=orig.apply(this, arguments); setTimeout(report,0); return r; };
  });
  window.addEventListener('popstate', report);
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', report, {once:true}); else report();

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
