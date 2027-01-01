/* Voyage on a TV (/tv): the map of all trips, each trip with its facts, and its photos, moved around with the remote's
   arrows, OK and Back. The trips come ready from /api/tv/trips (src/tv.js). Signing in: a QR code for the phone.
   Written for TVs from 2019 on (Chromium 63): no "?.", "??", flat(), no async functions needed. */
(function(){
  'use strict';
  var root=document.getElementById('tv'), mapBox=document.getElementById('map');
  var wanted=/[?&]lang=(pl|en)/.exec(location.search), pl=wanted?wanted[1]==='pl':/^pl/i.test(navigator.language||'pl');
  document.documentElement.lang=pl?'pl':'en';
  function t(a,b){ return pl?a:b; }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function many(n,one,few,other,en1,en2){ if(!pl) return n===1?en1:en2; var u=n%10, h=n%100; return n===1?one:u>=2&&u<=4&&(h<12||h>14)?few:other; }
  function num(n){ return Number(n).toLocaleString(pl?'pl-PL':'en-GB'); }
  function date(d,o){ return new Date(d+'T12:00:00Z').toLocaleDateString(pl?'pl-PL':'en-GB',Object.assign({timeZone:'UTC'},o)); }
  function dates(x){
    if(!x.day) return t('Termin do ustalenia','Dates to be set');
    if(!x.back) return date(x.day,{day:'numeric',month:'long',year:'numeric'});
    return date(x.day,x.day.slice(0,4)===x.back.slice(0,4)?{day:'numeric',month:'short'}:{day:'numeric',month:'short',year:'numeric'})+' – '+date(x.back,{day:'numeric',month:'short',year:'numeric'});
  }
  function api(url,body){
    return fetch(url,{method:body?'POST':'GET',credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined})
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(b){ if(!r.ok) throw Object.assign(new Error(b.error||'HTTP '+r.status),{status:r.status}); return b; }); });
  }

  var data=null, world=null, screen={name:''}, timer=0;
  function draw(cls,html){ root.innerHTML='<section class="screen '+cls+'">'+html+'</section>'; }
  function $(s){ return root.querySelector(s); }
  function all(s){ return [].slice.call(root.querySelectorAll(s)); }

  /* ---------- the map ---------- */
  var svg=null, box=null, anim=0;
  function bounds(d){ // of one country's path: M x y l dx dy … z
    var b=[1e9,1e9,-1e9,-1e9];
    d.split('z').forEach(function(part){ var n=(part.match(/-?\d+/g)||[]).map(Number), x=0, y=0; for(var i=0;i+1<n.length;i+=2){ x+=n[i]; y+=n[i+1]; b=[Math.min(b[0],x),Math.min(b[1],y),Math.max(b[2],x),Math.max(b[3],y)]; } });
    return b;
  }
  function drawMap(){
    var on={}, land='', marks='';
    data.countries.forEach(function(c){ on[c.code]=c; });
    world.c.forEach(function(s){ if(on[s[0]]) marks+='<path data-c="'+s[0]+'" class="'+(on[s[0]].visited?'c-on':'c-plan')+'" d="'+s[2]+'"/>'; else land+=s[2]; });
    mapBox.innerHTML='<svg preserveAspectRatio="xMidYMid slice"><path class="land" d="'+land+'"/>'+marks+'<g id="pins"></g></svg>';
    svg=mapBox.querySelector('svg'); box=null;
  }
  function xy(p){ return [(p.lon-world.lon)*world.k,(world.lat-p.lat)*world.k]; }
  function look(to){
    cancelAnimationFrame(anim);
    var from=box||to, start=0, still=!box||(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
    function set(b){ box=b; svg.setAttribute('viewBox',b.join(' ')); }
    if(still) return set(to);
    (function step(now){ if(!start) start=now||performance.now(); var k=Math.min(1,((now||start)-start)/650), e=1-Math.pow(1-k,3);
      set(from.map(function(v,i){ return v+(to[i]-v)*e; })); if(k<1) anim=requestAnimationFrame(step); })();
  }
  // The part of the screen that the text leaves free, as [left, top, right, bottom] in parts of the screen.
  function free(){ return innerWidth<=innerHeight?[0.06,0.1,0.94,0.42]:screen.name==='trip'?[0.44,0.38,0.96,0.95]:[0.47,0.14,0.95,0.68]; }
  // Looks at a trip: its places (or its countries, when a place has no position) in the free part of the screen.
  function showOnMap(x){
    if(!svg) return;
    var pts=x.places.filter(function(p){ return p.lat!=null&&p.lon!=null; }).map(xy), b=[1e9,1e9,-1e9,-1e9];
    [].forEach.call(svg.querySelectorAll('[data-c]'),function(e){ var has=x.countries.indexOf(e.getAttribute('data-c'))>=0; e.classList.toggle('c-now',has);
      if(has&&!pts.length){ var c=bounds(e.getAttribute('d')); b=[Math.min(b[0],c[0]),Math.min(b[1],c[1]),Math.max(b[2],c[2]),Math.max(b[3],c[3])]; } });
    pts.forEach(function(p){ b=[Math.min(b[0],p[0]),Math.min(b[1],p[1]),Math.max(b[2],p[0]),Math.max(b[3],p[1])]; });
    var pins=svg.querySelector('#pins');
    if(b[0]>b[2]){ pins.innerHTML=''; return look([0,0,world.w,world.w*innerHeight/innerWidth]); }
    // The places fill three quarters of the free part; a single town is shown with the country around it.
    var F=free(), wide=innerWidth/innerHeight, w=Math.min(world.w,Math.max(360/(F[2]-F[0]),(b[2]-b[0])/(F[2]-F[0])/0.75,(b[3]-b[1])/(F[3]-F[1])/0.75*wide)), h=w/wide;
    look([(b[0]+b[2])/2-w*(F[0]+F[2])/2,(b[1]+b[3])/2-h*(F[1]+F[3])/2,w,h]);
    var unit=Math.max(w,h);
    pins.innerHTML=pts.map(function(p){ return '<circle class="pin" cx="'+p[0]+'" cy="'+p[1]+'" r="'+unit/170+'" stroke-width="'+unit/420+'"/>'; }).join('');
  }

  /* ---------- pictures ---------- */
  function thumb(p){ return '/api/photos/'+encodeURIComponent(p.id)+'/thumb'; }
  function file(p){ return '/api/photos/'+encodeURIComponent(p.id)+'/file'; }
  var shows=function(p){ return /^image\/(jpeg|png|webp)$/.test(p.type); }; // a TV cannot open an iPhone's HEIC photo, only its preview
  // A photo without a preview: the photo itself if the TV can open it, otherwise an empty tile.
  function pictures(){ all('img[data-full]').forEach(function(i){ i.onerror=function(){ var f=i.getAttribute('data-full'); i.onerror=function(){ i.style.visibility='hidden'; }; if(f) i.src=f; else i.style.visibility='hidden'; }; if(!i.src) i.src=i.getAttribute('data-src'); }); }
  function img(p){ return '<img alt="" data-src="'+esc(thumb(p))+'" data-full="'+(shows(p)?esc(file(p)):'')+'">'; }

  function art(x){ return '<img class="art" alt="" src="'+esc(x.art)+'">'; } // the painted picture of the trip's city, as on the website
  function logo(on){ return '<img class="brand" src="/assets/onward/logos/wordmark-on-'+on+'.svg" alt="podavo.voyage">'; }
  // A page of words next to the painted scene of the website's welcome page.
  function words(title,html,more){ return '<img class="scene" alt="" src="/assets/onward/illustrations/welcome-journey.webp"><div class="txt">'+logo('light')+'<h1>'+title+'<span class="dot">.</span></h1>'+html+'</div>'+(more||''); }

  /* ---------- screens ---------- */
  function facts(x,home){
    var f=[], add=function(k,v,s){ f.push('<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+(s?' <small>'+esc(s)+'</small>':'')+'</dd></div>'); };
    if(x.nights) add(t('Długość','Length'),x.nights+' '+many(x.nights,'noc','noce','nocy','night','nights'));
    add(t('Osoby','People'),String(x.people));
    if(x.budget) add(t('Budżet','Budget'),(x.budget.missing?t('od ','from '):'')+num(x.budget.total)+' zł',x.budget.perPerson?num(x.budget.perPerson)+t(' zł na osobę',' zł per person'):'');
    if(x.photos.length&&!home) add(t('Zdjęcia','Photos'),String(x.photos.length));
    return '<dl class="facts">'+f.join('')+'</dl>';
  }
  function when(x){ return dates(x)+(x.state==='now'?t(' · trwa',' · now'):x.state==='planned'?t(' · zaplanowana',' · planned'):''); }
  function placeNames(x){ var seen={}; return x.places.map(function(p){ return p.name; }).filter(function(n){ var had=seen[n]; seen[n]=1; return n&&!had; }).join(' · '); }
  function byId(id){ return data.trips.filter(function(x){ return x.id===id; })[0]; }

  // The trips come newest first, those without a date last: a new group starts where the year of departure changes.
  function years(){ var out=[]; data.trips.forEach(function(x){ var y=(x.day||'').slice(0,4), last=out[out.length-1]; if(last&&last.year===y) last.trips.push(x); else out.push({year:y,trips:[x]}); }); return out; }

  function home(){
    var s=data.countries.length, n=data.trips.length;
    mapBox.className='';
    if(!n){ mapBox.className='off'; draw('msg',words(t('Nie ma jeszcze podróży','No trips yet'),'<p>'+t('Zapisz podróż w podavo.voyage na telefonie, a pojawi się tutaj.','Save a trip in podavo.voyage on your phone and it will appear here.')+'</p><div><button class="btn" data-do="reload">'+t('Odśwież','Refresh')+'</button> <button class="btn" data-do="out">'+t('Wyloguj telewizor','Sign out this TV')+'</button></div>')); return focus($('button')); }
    draw('home','<div class="top">'+logo('dark')+'<div class="bar"><div class="stats"><span><b>'+data.share+'%</b> '+t('świata','of the world')+'</span><span><b>'+n+'</b> '+many(n,'podróż','podróże','podróży','trip','trips')+'</span><span><b>'+s+'</b> '+many(s,'kraj','kraje','krajów','country','countries')+'</span></div><button class="btn" data-do="out">'+t('Wyloguj telewizor','Sign out this TV')+'</button></div></div><div class="now"></div><div class="row">'+
      years().map(function(y){ return '<div class="year"><h2>'+(y.year||t('Bez daty','No date'))+' <small>'+y.trips.length+'</small></h2>'+y.trips.map(function(x){ return '<button class="card" data-trip="'+esc(x.id)+'">'+'<span class="pic">'+(x.photos[0]?img(x.photos[0]):art(x))+'</span><span class="name"><b>'+esc(x.title)+'</b><small>'+esc(dates(x))+'</small></span></button>'; }).join('')+'</div>'; }).join('')+'</div>');
    pictures();
    var back=all('.card').filter(function(c){ return c.getAttribute('data-trip')===screen.at; })[0];
    focus(back||$('.card'));
  }
  function onCard(c){ var x=byId(c.getAttribute('data-trip')); if(!x) return; var pics=x.photos.length; screen.at=x.id;
    $('.now').innerHTML=art(x)+'<div class="txt"><h1>'+esc(x.title)+'</h1><p class="when">'+esc(when(x))+'</p>'+facts(x,true)+'<p class="places">'+esc([placeNames(x),pics?pics+' '+many(pics,'zdjęcie','zdjęcia','zdjęć','photo','photos'):''].filter(Boolean).join(' · '))+'</p></div>'; showOnMap(x); }

  function trip(){
    var x=byId(screen.id); if(!x) return history.back();
    mapBox.className=x.photos.length||innerWidth<=innerHeight?'off':'on-trip';
    if(!x.photos.length) showOnMap(x);
    var names=placeNames(x);
    draw('trip','<div class="banner">'+art(x)+'<div class="txt"><h1>'+esc(x.title)+'</h1><p class="when">'+esc(when(x))+'</p></div></div><div class="top">'+logo('dark')+'</div><div class="side">'+facts(x)+
      (names?'<h2>'+t('Miejsca','Places')+'</h2><p class="places">'+esc(names)+'</p>':'')+
      (x.sights.length?'<h2>'+t('Zwiedzanie','Sightseeing')+'</h2><ul class="sights">'+x.sights.slice(0,8).map(function(s){ return '<li>'+(s.visited?'<span class="seen">✓</span> ':'')+esc(s.name)+'</li>'; }).join('')+'</ul>':'')+
      '</div><div class="acts">'+(x.photos.length?'<button class="btn" data-do="play">'+t('Pokaz zdjęć','Slideshow')+'</button>':'')+'<button class="btn" data-do="back">'+t('Wróć','Back')+'</button></div>'+
      (x.photos.length?'<div class="photos">'+x.photos.map(function(p,i){ return '<button class="ph" data-photo="'+i+'" aria-label="'+t('Zdjęcie ','Photo ')+(i+1)+'">'+img(p)+'</button>'; }).join('')+'</div>':''));
    fitSights(x.sights.length);
    pictures();
    focus($(screen.photo!=null?'[data-photo="'+screen.photo+'"]':'.acts .btn'));
  }
  // Shows as many sights as there is room for above the buttons, and says how many are left.
  function fitSights(n){
    var ul=$('.sights'); if(!ul||innerWidth<=innerHeight) return; // an upright screen scrolls
    var end=$('.acts').getBoundingClientRect().top-8, over=function(){ return ul.getBoundingClientRect().bottom>end; }, left=n-ul.children.length, more=null;
    while((over()||(left&&!more))&&ul.children.length>1){
      if(!more){ more=document.createElement('li'); ul.appendChild(more); if(!over()&&left){ more.textContent=t('i ','and ')+left+t(' więcej',' more'); continue; } }
      ul.removeChild(more.previousSibling); left++; more.textContent=t('i ','and ')+left+t(' więcej',' more');
    }
  }
  function view(){
    var x=byId(screen.id), p=x&&x.photos[screen.i]; if(!p) return history.back();
    mapBox.className='off'; clearTimeout(timer);
    draw('view','<img alt="" src="'+esc(thumb(p))+'"><div class="cap"><span>'+esc([p.caption||p.place,p.at?date(p.at,{day:'numeric',month:'long',year:'numeric'}):''].filter(Boolean).join(' · '))+'</span><span>'+(screen.play?'▶ ':'')+(screen.i+1)+' / '+x.photos.length+'</span></div>');
    // The small preview at once, the whole photo when it is here; only then does the slideshow count its seconds.
    var i=$('img'), next=function(){ if(screen.name==='view'&&screen.play){ clearTimeout(timer); timer=setTimeout(function(){ step(1); },6000); } };
    i.onerror=function(){ i.style.visibility='hidden'; };
    if(shows(p)){ var big=new Image(); big.onload=function(){ i.onerror=null; i.style.visibility=''; i.src=big.src; next(); }; big.onerror=next; big.src=file(p); } else next();
  }
  function step(d){ var n=byId(screen.id).photos.length; screen.i=(screen.i+d+n)%n; history.replaceState(screen,''); view(); }

  /* ---------- signing in ---------- */
  function pair(tries){
    clearTimeout(timer); mapBox.className='off'; screen={name:'pair'};
    api('/api/auth/tv/start',{}).then(function(c){
      var end=Date.now()+c.expiresIn*1000;
      draw('pair',words(t('Zobacz swoje podróże na telewizorze','See your trips on the TV'),'<p>'+t('Zeskanuj kod telefonem i potwierdź. Albo otwórz na telefonie ','Scan the code with your phone and confirm. Or open this on your phone: ')+'<b>'+esc(c.link.replace(/^https?:\/\//,''))+'</b>'+t(' i wpisz:',' and enter:')+'</p><p class="code">'+c.code.slice(0,4)+'-'+c.code.slice(4)+'</p><a class="here" href="/login?returnTo=%2Ftv">'+t('Zaloguj się na tym urządzeniu','Sign in on this device')+'</a>',
        '<div class="qr"><svg viewBox="0 0 '+c.qr.size+' '+c.qr.size+'" shape-rendering="crispEdges" role="img" aria-label="'+t('Kod QR','QR code')+'"><path d="'+c.qr.d+'"/></svg></div>'));
      (function ask(){ timer=setTimeout(function(){
        api('/api/auth/tv/claim',{code:c.code,device:c.device}).then(function(r){
          if(r.user) return start();
          if(r.state==='gone'||Date.now()>end) return tries<6?pair(tries+1):rest();
          ask();
        }).catch(function(){ if(Date.now()>end) rest(); else ask(); });
      },4000); })();
    }).catch(failed);
  }
  // An hour without anyone: stop asking the server until somebody presses OK.
  function rest(){ draw('msg',words(t('Kod wygasł','The code has expired'),'<button class="btn" data-do="pair">'+t('Pokaż nowy kod','Show a new code')+'</button>')); focus($('button')); }
  function failed(e){ mapBox.className='off'; draw('msg',words(t('Nie udało się połączyć','Could not connect'),'<p>'+esc(e&&e.status?e.message:t('Sprawdź internet w telewizorze.','Check the TV’s internet connection.'))+'</p><button class="btn" data-do="reload">'+t('Spróbuj ponownie','Try again')+'</button>')); focus($('button')); }
  function start(){
    clearTimeout(timer);
    Promise.all([api('/api/tv/trips?lang='+(pl?'pl':'en')),world||fetch('/assets/app.world.json').then(function(r){ if(!r.ok) throw new Error('map'); return r.json(); })]).then(function(r){
      data=r[0]; world=r[1]; drawMap(); screen={name:'home'}; history.replaceState(screen,''); show();
    }).catch(function(e){ if(e.status===401) pair(1); else failed(e); });
  }

  /* ---------- the remote ---------- */
  function show(){ clearTimeout(timer); ({home:home,trip:trip,view:view}[screen.name]||home)(); }
  function go(next){ history.replaceState(screen,''); screen=next; history.pushState(screen,''); show(); }
  window.addEventListener('popstate',function(e){
    if(!data) return;
    var was=screen; screen=e.state&&e.state.name?e.state:{name:'home'};
    if(was.name==='view'&&screen.name==='trip') screen.photo=was.i;
    show();
  });
  function focus(el){ if(!el) return; el.focus({preventScroll:true}); scrollTo(el); if(el.className==='card') onCard(el); }
  function scrollTo(el){
    var box=el.className==='card'?$('.row'):el.parentNode, pad=parseFloat(getComputedStyle(document.documentElement).fontSize);
    if(box.className==='row') box.scrollLeft=el.offsetLeft-parseFloat(getComputedStyle(box).paddingLeft);
    if(box.className==='photos') box.scrollTop=Math.max(0,el.offsetTop-pad*12.4);
  }
  // The nearest button in the direction of the arrow: the distance along it, plus twice the distance aside.
  function move(dx,dy){
    var at=document.activeElement, list=all('button'); if(list.indexOf(at)<0) return focus(list[0]);
    var a=at.getBoundingClientRect(), best=null, score=1e9;
    list.forEach(function(b){ if(b===at) return; var r=b.getBoundingClientRect();
      var along=dx?(dx>0?r.left-a.right:a.left-r.right):(dy>0?r.top-a.bottom:a.top-r.bottom); if(along<-2) return;
      var aside=dx?Math.max(0,r.top-a.bottom,a.top-r.bottom):Math.max(0,r.left-a.right,a.left-r.right);
      if(dx&&aside>0&&at.className!=='btn') return; // left and right stay in the row
      var s=along+2*aside+0.01*Math.abs((r.left+r.right-a.left-a.right)/2); if(s<score){ score=s; best=b; } });
    // Down from the top bar comes back to the trip it left.
    if(best&&best.className==='card'&&at.className!=='card') best=all('.card').filter(function(c){ return c.getAttribute('data-trip')===screen.at; })[0]||best;
    focus(best);
  }
  function act(b){
    var d=b.getAttribute('data-do');
    if(b.hasAttribute('data-trip')) return go({name:'trip',id:b.getAttribute('data-trip')});
    if(b.hasAttribute('data-photo')) return go({name:'view',id:screen.id,i:+b.getAttribute('data-photo'),play:false});
    if(d==='play') return go({name:'view',id:screen.id,i:0,play:true});
    if(d==='back') return history.back();
    if(d==='pair') return pair(1);
    if(d==='reload') return start();
    if(d==='out') api('/api/auth/logout',{}).then(function(){ data=null; pair(1); }).catch(failed);
  }
  root.addEventListener('click',function(e){ var b=e.target; while(b&&b!==root&&b.tagName!=='BUTTON') b=b.parentNode; if(b&&b!==root) act(b); else if(screen.name==='view') step(1); });
  // The pointer of LG's remote and of the Samsung browser.
  root.addEventListener('mouseover',function(e){ var b=e.target; while(b&&b!==root&&b.tagName!=='BUTTON') b=b.parentNode; if(b&&b!==root&&b!==document.activeElement){ b.focus({preventScroll:true}); if(b.className==='card') onCard(b); } });
  root.addEventListener('wheel',function(e){ if(screen.name==='view') return; if(e.deltaY>0) move(screen.name==='home'?1:0,screen.name==='home'?0:1); else if(e.deltaY<0) move(screen.name==='home'?-1:0,screen.name==='home'?0:-1); });
  var ARROWS={37:[-1,0],38:[0,-1],39:[1,0],40:[0,1]};
  document.addEventListener('keydown',function(e){
    var k=e.keyCode, v=screen.name==='view';
    if(k===10009||k===461||k===27||k===8){ e.preventDefault(); if(screen.name==='trip'||v) history.back(); else if(k===10009||k===461) window.close(); return; } // Back: Samsung, LG, keyboard
    if(v){
      if(k===37||k===39){ e.preventDefault(); step(k===39?1:-1); }
      else if(k===13||k===32||k===415||k===19||k===10252||k===179){ e.preventDefault(); if(!e.repeat){ screen.play=!screen.play; view(); } } // OK, Play, Pause
      return;
    }
    if(ARROWS[k]){ e.preventDefault(); move(ARROWS[k][0],ARROWS[k][1]); }
  });
  start();
})();
