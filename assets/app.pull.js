/* Pull to refresh that keeps the page (phones and the Android/iOS apps).

   The browser's own pull-to-refresh reloads the whole page: inside Podavo (podavo.pl/voyage) that is the outer app,
   which shows its full-screen loader and opens Voyage again from the start, so the open trip, day plan or sheet is gone.
   Here the gesture stays inside Voyage instead:
     - html gets overscroll-behavior-y:contain (app.mobile.css), so the browser no longer reloads and the pull does not
       reach the Podavo page around this one;
     - pulling down at the top of the page shows a small round arrow under the top bar; let go past the line and the
       data is fetched again in the background (window.PVREFRESH from app.js) while the same page stays on screen;
     - when it is done the fresh data is drawn in place and the arrow goes away (a tick for a moment).
   Not started from a sheet, a dialog, the map or anything that scrolls itself and is not at its top.
   Pure helpers (pullDistance, shouldStart) are exported for tests in node:vm. */
(function(root){
  'use strict';
  var THRESHOLD=72, MAX=110;
  // Resistance: the arrow follows the finger at first and slows down further on, like the native gesture.
  function pullDistance(dy){ if(dy<=0) return 0; return Math.min(MAX, dy<THRESHOLD?dy*0.6:THRESHOLD*0.6+(dy-THRESHOLD)*0.3); }
  function armed(dy){ return pullDistance(dy)>=THRESHOLD*0.6; }
  // Where the finger went down: only on the page itself, at its top, with nothing open above it.
  var BLOCK='.pv-sheet-layer, .pv-sheet, .tp-sheet, .modal, .leaflet-container, .ps-pop, .dropdown-menu, input, textarea, select, [contenteditable="true"], [data-no-pull]';
  function shouldStart(o){
    if(o.scrollY>0 || o.busy || o.layerOpen) return false;
    var el=o.target;
    if(!el || (el.closest && el.closest(BLOCK))) return false;
    for(var n=el; n && n.nodeType===1 && n!==o.body; n=n.parentElement){
      if(n.scrollTop>0) return false; // an inner list scrolled down: the pull scrolls it back first
    }
    return true;
  }
  var api={pullDistance:pullDistance, armed:armed, shouldStart:shouldStart, THRESHOLD:THRESHOLD};
  root.PVPULL=api;
  if(typeof document==='undefined' || !('ontouchstart' in root)) return;

  var T=function(pl,en){ try{ return (localStorage.getItem('rzbus.lang')||'').indexOf('en')===0?en:pl; }catch(e){ return pl; } };
  var ind=null, startY=0, startX=0, dy=0, tracking=false, busy=false;
  function el(){
    if(ind) return ind;
    ind=document.createElement('div');
    ind.className='pv-pull'; ind.setAttribute('aria-hidden','true');
    ind.innerHTML='<span class="pv-pull-dot"><i class="fa-solid fa-arrow-rotate-right"></i></span>';
    document.body.appendChild(ind);
    return ind;
  }
  function layerOpen(){ return !!document.querySelector('body.pv-sheet-open, .pv-sheet-layer.show, .modal.show, .tp-sheet:not([hidden])'); }
  function draw(d, state){
    var x=el();
    x.className='pv-pull'+(state?' '+state:'');
    x.style.transform='translate(-50%,'+(d-48)+'px)';
    x.style.opacity=String(Math.min(1, d/(THRESHOLD*0.4)));
    var i=x.querySelector('i'); if(i) i.style.transform=state==='busy'||state==='done'||state==='failed'?'':'rotate('+Math.round(d*4)+'deg)';
  }
  function reset(){ if(!ind) return; ind.className='pv-pull'; ind.style.transform=''; ind.style.opacity='0'; }
  function live(text){ var r=document.getElementById('pvPullLive'); if(!r){ r=document.createElement('div'); r.id='pvPullLive'; r.className='visually-hidden'; r.setAttribute('role','status'); r.setAttribute('aria-live','polite'); document.body.appendChild(r); } r.textContent=text; }

  document.addEventListener('touchstart', function(e){
    tracking=false;
    if(e.touches.length!==1) return;
    if(!shouldStart({scrollY:root.scrollY||document.documentElement.scrollTop, busy:busy, layerOpen:layerOpen(), target:e.target, body:document.body})) return;
    tracking=true; startY=e.touches[0].clientY; startX=e.touches[0].clientX; dy=0;
  }, {passive:true});
  document.addEventListener('touchmove', function(e){
    if(!tracking) return;
    var t=e.touches[0], ddy=t.clientY-startY, ddx=t.clientX-startX;
    if(dy===0 && Math.abs(ddx)>Math.abs(ddy)){ tracking=false; return; } // sideways: a carousel or tabs
    if((root.scrollY||0)>0 || ddy<=0){ dy=0; reset(); return; }
    dy=ddy;
    draw(pullDistance(dy), armed(dy)?'armed':'');
  }, {passive:true});
  function end(){
    if(!tracking) return;
    tracking=false;
    if(!armed(dy) || typeof root.PVREFRESH!=='function'){ reset(); return; }
    busy=true; draw(THRESHOLD*0.6, 'busy'); live(T('Odświeżam dane…','Refreshing…'));
    var done=function(ok){
      busy=false; draw(THRESHOLD*0.6, ok===false?'failed':'done');
      live(ok===false?T('Nie udało się odświeżyć. Pokazujemy zapisane dane.','Could not refresh. Showing saved data.'):T('Zaktualizowano','Updated'));
      setTimeout(reset, 700);
    };
    Promise.resolve().then(function(){ return root.PVREFRESH(); }).then(function(r){ done(r); }, function(){ done(false); });
  }
  document.addEventListener('touchend', end, {passive:true});
  document.addEventListener('touchcancel', function(){ tracking=false; reset(); }, {passive:true});
})(typeof window!=='undefined'?window:globalThis);
