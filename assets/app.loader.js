/* Full-screen loader for moving between Podavo apps (like the Podavo Clean loader, in podavo.voyage colours):
   a painted travel scene, the Voyage mark, rotating messages ("Szukam połączeń…", "Ogarniam miejscówkę…") and a bar.
   - /sso (arriving signed in from Podavo Clean or the group page): shown at once, so the sign-in form never flashes.
   - Account menu → podavo.clean / all Podavo apps: shown while the browser goes there.
   Loaded without defer in <head>; no dependencies. */
(function(){
  'use strict';
  var EN=(function(){ try{ return (localStorage.getItem('rzbus.lang')||'').indexOf('en')===0; }catch(e){ return false; } })();
  var T=function(pl,en){ return EN?en:pl; };
  var VOYAGE=EN?[
    'Finding connections…','Sorting out a place to stay…','Checking the timetables…','Counting the transfers…',
    'Folding the map the right way…','Packing the suitcase…','Saving you a window seat…','Asking the driver to wait…',
    'Looking for the platform…','Unpacking your trips…'
  ]:[
    'Szukam połączeń…','Ogarniam miejscówkę…','Sprawdzam rozkłady jazdy…','Liczę przesiadki…',
    'Składam mapę we właściwą stronę…','Pakuję walizkę…','Rezerwuję miejsce przy oknie…','Proszę kierowcę, żeby chwilę poczekał…',
    'Szukam peronu…','Rozpakowuję Twoje podróże…'
  ];
  var CLEAN=EN?[
    'Sweeping the crumbs off the server…','Finding taskers nearby…','Tightening the last screw…','Wiping the dust off the map…'
  ]:[
    'Zamiatam okruszki z serwera…','Szukam ludzi od zadań w okolicy…','Dokręcam ostatnią śrubkę…','Wycieram kurz z mapy…'
  ];
  var INTERVAL=2600;

  // Painted travel scene (800×400, the same painted filters as the Podavo pictures): sky wash, sun, hills, a dashed
  // flight path with a plane, a train and pins. Colours: Podavo navy, blue, amber, mint.
  var SCENE='<svg class="pvl-art-svg" viewBox="0 0 800 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">'
    +'<defs><filter id="pvl-paint" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="3" result="w"/><feDisplacementMap in="SourceGraphic" in2="w" scale="12" xChannelSelector="R" yChannelSelector="G"/></filter>'
    +'<filter id="pvl-wash" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.008" numOctaves="2" seed="11" result="w"/><feDisplacementMap in="SourceGraphic" in2="w" scale="40" xChannelSelector="R" yChannelSelector="G"/></filter>'
    +'<filter id="pvl-grain"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 0.3  0 0 0 0 0.28  0 0 0 0 0.22  0 0 0 0.14 0"/></filter></defs>'
    +'<rect width="800" height="400" fill="#EEF4FA"/>'
    +'<g filter="url(#pvl-wash)"><ellipse cx="200" cy="120" rx="280" ry="150" fill="#D8E8F7"/><ellipse cx="640" cy="90" rx="200" ry="120" fill="#FCE7B8" opacity=".7"/></g>'
    +'<g filter="url(#pvl-paint)">'
    +'<circle class="pvl-sun" cx="650" cy="96" r="46" fill="#F3BD52"/>'
    +'<path d="M0 300 C120 250 240 270 360 250 C480 230 600 262 800 236 L800 400 L0 400Z" fill="#BFE3D3"/>'
    +'<path d="M0 336 C200 310 430 344 800 312 L800 400 L0 400Z" fill="#7DC9AE"/>'
    +'<path d="M0 372 L800 372" stroke="#193B70" stroke-width="6" opacity=".7"/>'
    +'<g class="pvl-train"><rect x="80" y="338" width="170" height="30" rx="12" fill="#2D80CD"/><rect x="236" y="338" width="44" height="30" rx="12" fill="#193B70"/>'
    +'<rect x="96" y="345" width="22" height="12" rx="3" fill="#fff"/><rect x="128" y="345" width="22" height="12" rx="3" fill="#fff"/><rect x="160" y="345" width="22" height="12" rx="3" fill="#fff"/><rect x="192" y="345" width="22" height="12" rx="3" fill="#fff"/>'
    +'<rect x="80" y="358" width="200" height="5" fill="#F3BD52"/></g>'
    +'<ellipse cx="120" cy="96" rx="60" ry="20" fill="#fff"/><ellipse cx="160" cy="86" rx="40" ry="18" fill="#fff"/>'
    +'<ellipse cx="470" cy="150" rx="54" ry="16" fill="#fff" opacity=".9"/>'
    +'</g>'
    +'<path class="pvl-path" d="M90 250 C220 120 420 110 560 190 S720 250 740 180" fill="none" stroke="#193B70" stroke-width="4" stroke-dasharray="3 14" stroke-linecap="round" opacity=".75"/>'
    +'<g transform="translate(90 250)"><path d="M0 24 C-5 14 -15 6 -15 -3 A15 15 0 1 1 15 -3 C15 6 5 14 0 24Z" fill="#2D80CD"/><circle cy="-3" r="6" fill="#fff"/></g>'
    +'<g transform="translate(740 176)"><path d="M0 24 C-5 14 -15 6 -15 -3 A15 15 0 1 1 15 -3 C15 6 5 14 0 24Z" fill="#E8735A"/><circle cy="-3" r="6" fill="#fff"/></g>'
    +'<g class="pvl-plane"><path d="M-26 0 L18 -4 C26 -4 30 0 26 3 L18 4 L-26 0Z M-6 -2 L-18 -20 L-10 -20 L8 -3Z M-6 2 L-18 20 L-10 20 L8 3Z M-24 -1 L-30 -10 L-25 -10 L-18 -1Z" fill="#193B70"/></g>'
    +'<rect width="800" height="400" filter="url(#pvl-grain)" style="mix-blend-mode:multiply"/>'
    +'</svg>';
  var MARK='<svg class="pvl-mark" width="80" height="80" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="18" fill="#193B70"/>'
    +'<path class="pvl-route" d="M15 44 C22 30 34 40 40 26" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 8"/>'
    +'<path class="pvl-pin" d="M44 30 C41 25 37 22 37 17.5 A7 7 0 1 1 51 17.5 C51 22 47 25 44 30Z" fill="#F3BD52"/><circle cx="44" cy="17.5" r="2.6" fill="#193B70"/></svg>';

  var el=null, timer=0, i=0;
  function show(o){
    o=o||{};
    if(el) return el;
    var msgs=o.app==='clean'?CLEAN:VOYAGE;
    el=document.createElement('div');
    el.className='pvl'+(o.app==='clean'?' pvl--clean':'');
    el.setAttribute('role','status');
    el.setAttribute('aria-label',T('Ładowanie','Loading'));
    el.innerHTML='<div class="pvl-art" aria-hidden="true">'+SCENE+'</div><div class="pvl-body">'+MARK
      +'<h1>'+(o.title||T('Ogarniam podróż…','Getting your trip ready…'))+' <span>'+T('Daj chwilę.','One moment.')+'</span></h1>'
      +'<p class="pvl-msg" aria-live="polite"></p><div class="pvl-bar"><i></i></div></div>';
    (document.body||document.documentElement).appendChild(el);
    var msg=el.querySelector('.pvl-msg');
    i=Math.floor(Math.random()*msgs.length); msg.textContent=msgs[i];
    timer=setInterval(function(){ i=(i+1)%msgs.length; msg.textContent=msgs[i]; }, INTERVAL);
    return el;
  }
  function hide(){
    clearInterval(timer); timer=0;
    if(el){ el.remove(); el=null; }
    document.documentElement.classList.remove('pv-sso');
  }
  window.PVLOADER={show:show, hide:hide};

  // Arriving with a sign-in ticket: no sign-in form, the loader straight away (login.js hides it on an error).
  if(location.pathname==='/sso'){
    document.documentElement.classList.add('pv-sso');
    var start=function(){ show({title:T('Logujemy Cię kontem Podavo…','Signing you in with your Podavo account…')}); };
    if(document.body) start(); else document.addEventListener('DOMContentLoaded', start, {once:true});
  }
  // Leaving for Podavo Clean or the group page from the account menu.
  // Inside Podavo (app.embed.js) the outer app switches instead: no loader here.
  document.addEventListener('click', function(e){
    var a=e.target.closest && e.target.closest('#cleanBtn, #groupBtn');
    if(!a || e.defaultPrevented || (window.PVEMBED && window.PVEMBED.embedded) || e.ctrlKey || e.metaKey || e.shiftKey || e.button>0) return;
    show({app:'clean', title:a.id==='cleanBtn'?T('Przechodzę do podavo.clean…','Opening podavo.clean…'):T('Otwieram aplikacje Podavo…','Opening Podavo apps…')});
  });
  // Never left over: back from the other app (page restored from the cache), the other app opened as a separate window
  // (an installed Podavo app on the phone) and this one shown again, or the page simply not leaving.
  window.addEventListener('pageshow', function(e){ if(e.persisted && location.pathname!=='/sso') hide(); });
  document.addEventListener('visibilitychange', function(){ if(document.visibilityState==='visible' && el && location.pathname!=='/sso') hide(); });
  var _show=show; show=function(o){ var r=_show(o); if(location.pathname!=='/sso') setTimeout(function(){ if(el===r) hide(); }, 12000); return r; };
  window.PVLOADER.show=show;
})();
