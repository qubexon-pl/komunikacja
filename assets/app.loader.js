/* Full-screen loader for moving between Podavo apps (like the Podavo Clean loader, in podavo.voyage colours):
   a painted travel scene, the Voyage mark, rotating messages ("Szukam połączeń…", "Ogarniam miejscówkę…") and a bar.
   - /sso (arriving signed in from Podavo Clean or the group page): shown at once, so the sign-in form never flashes.
   - Account menu → podavo.clean / all Podavo apps: shown while the browser goes there.
   Loaded without defer in <head>; no dependencies. */
(function(){
  'use strict';
  var EN=(function(){ try{ return (localStorage.getItem('rzbus.lang')||'').indexOf('en')===0; }catch(e){ return false; } })();
  var T=function(pl,en){ return EN?en:pl; };
  // The Podavo group's loader — the same as Podavo Clean's (react/src/components/Loader.tsx there): messages from
  // every service, so switching between the apps looks like one app.
  var GROUP=EN?[
    'Getting your data ready… One moment.','Finding connections…','Sweeping the crumbs off the server…','Sorting out a place to stay…',
    'Finding taskers nearby…','Packing the suitcase…','Tightening the last screw…','Checking the timetables…',
    'Watering the results so they grow faster…','Saving you a window seat…'
  ]:[
    'Ogarniam dane… Daj chwilę.','Szukam połączeń…','Zamiatam okruszki z serwera…','Ogarniam miejscówkę…',
    'Szukam ludzi od zadań w okolicy…','Pakuję walizkę…','Dokręcam ostatnią śrubkę…','Sprawdzam rozkłady jazdy…',
    'Podlewam wyniki, żeby szybciej urosły…','Rezerwuję miejsce przy oknie…','Ktoś temu podoła. Właśnie ja.'
  ];
  var INTERVAL=2600;

  // The group's painted scene, pre-rendered to WebP from assets/onward/illustrations/podavo-group.svg: the SVG's paint
  // filters (turbulence + displacement) drawn full-screen under a CSS mask came out as a black box on Android phones.
  var SCENE='<img class="pvl-art-img" src="/assets/onward/illustrations/podavo-group.webp" alt="" aria-hidden="true" decoding="async" width="1600" height="800">';
  var MARK='<img class="pvl-mark" src="/assets/onward/logos/podavo-paint-mark.svg" alt="" aria-hidden="true" width="80" height="80">';

  var el=null, timer=0, i=0;
  function show(o){
    o=o||{};
    if(el) return el;
    var msgs=GROUP;
    el=document.createElement('div');
    el.className='pvl'+(o.app==='clean'?' pvl--clean':'');
    el.setAttribute('role','status');
    el.setAttribute('aria-label',T('Ładowanie','Loading'));
    el.innerHTML='<div class="pvl-art" aria-hidden="true">'+SCENE+'</div><div class="pvl-body">'+MARK
      +'<h1>'+(o.title||T('Ogarniam dane…','Getting your data ready…'))+' <span>'+T('Daj chwilę.','One moment.')+'</span></h1>'
      +'<p class="pvl-msg" aria-live="polite"></p><div class="pvl-bar"><i></i></div></div>';
    (document.body||document.documentElement).appendChild(el);
    var msg=el.querySelector('.pvl-msg');
    // The line under the title never repeats it ("Ogarniam dane… Daj chwilę." twice on one screen).
    var head=el.querySelector('h1').textContent.replace(/\s+/g,' ').trim();
    msgs=msgs.filter(function(m){ return m.replace(/\s+/g,' ').trim()!==head; });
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
  // Inside Podavo's frame Podavo shows the one loader: here only the empty #f3f6fa screen (html.pv-booting, app.embed.js).
  if(location.pathname==='/sso'){
    document.documentElement.classList.add('pv-sso');
    var start=function(){ show({title:T('Logujemy Cię kontem Podavo…','Signing you in with your Podavo account…')}); };
    if(!(window.PVEMBED && window.PVEMBED.embedded)){ if(document.body) start(); else document.addEventListener('DOMContentLoaded', start, {once:true}); }
  }
  // Leaving for Podavo Clean or the group page from the account menu.
  // Inside Podavo (app.embed.js) the outer app switches instead: no loader here.
  document.addEventListener('click', function(e){
    var a=e.target.closest && e.target.closest('#cleanBtn, #groupBtn, [data-podavo-switch]');
    if(!a || e.defaultPrevented || (window.PVEMBED && window.PVEMBED.embedded) || e.ctrlKey || e.metaKey || e.shiftKey || e.button>0) return;
    show({app:'clean', title:(a.id==='cleanBtn'||(a.hasAttribute('data-podavo-switch')&&!a.hasAttribute('data-podavo-all')))?T('Przechodzę do podavo.clean…','Opening podavo.clean…'):T('Otwieram aplikacje Podavo…','Opening Podavo apps…')});
  });
  // Never left over: back from the other app (page restored from the cache), the other app opened as a separate window
  // (an installed Podavo app on the phone) and this one shown again, or the page simply not leaving.
  window.addEventListener('pageshow', function(e){ if(e.persisted && location.pathname!=='/sso') hide(); });
  document.addEventListener('visibilitychange', function(){ if(document.visibilityState==='visible' && el && location.pathname!=='/sso') hide(); });
  var _show=show; show=function(o){ var r=_show(o); if(location.pathname!=='/sso') setTimeout(function(){ if(el===r) hide(); }, 12000); return r; };
  window.PVLOADER.show=show;
})();
