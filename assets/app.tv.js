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
  function free(){ return innerWidth<=innerHeight?[0.06,0.1,0.94,0.42]:[0.47,0.14,0.95,0.68]; }
  // Looks at a trip: its places (or its countries, when a place has no position) in the free part of the screen.
  function showOnMap(x,place){
    if(!svg) return;
    var pts=(place?[place]:x.places).filter(function(p){ return p.lat!=null&&p.lon!=null; }).map(xy), b=[1e9,1e9,-1e9,-1e9];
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
  // A picture is fetched when it comes on the screen. A photo without a preview: the photo itself if the TV can open it,
  // otherwise an empty tile.
  function load(i){ i.onerror=function(){ var f=i.getAttribute('data-full'); i.onerror=function(){ i.style.visibility='hidden'; }; if(f) i.src=f; else i.style.visibility='hidden'; }; i.src=i.getAttribute('data-src'); }
  var seen=window.IntersectionObserver?new IntersectionObserver(function(list){ list.forEach(function(e){ if(e.isIntersecting){ seen.unobserve(e.target); load(e.target); } }); },{rootMargin:'30%'}):null;
  function pictures(){ all('img[data-src]').forEach(function(i){ if(i.src) return; if(seen) seen.observe(i); else load(i); }); }
  function img(p){ return '<img alt="" data-src="'+esc(thumb(p))+'" data-full="'+(shows(p)?esc(file(p)):'')+'">'; }

  function art(x){ return '<img class="art" alt="" src="'+esc(data.arts[x.art])+'">'; } // the painted picture of a trip's city or of a place, as on the website
  function logo(on){ return '<img class="brand" src="/assets/onward/logos/wordmark-on-'+on+'.svg" alt="podavo.voyage">'; }
  // A page of words next to the painted scene of the website's welcome page.
  function words(title,html,more){ return '<img class="scene" alt="" src="/assets/onward/illustrations/welcome-journey.webp"><div class="txt">'+logo('light')+'<h1>'+title+'<span class="dot">.</span></h1>'+html+'</div>'+(more||''); }

  /* ---------- screens ---------- */
  function facts(x){
    var f=[], add=function(k,v,s){ f.push('<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+(s?' <small>'+esc(s)+'</small>':'')+'</dd></div>'); };
    if(x.nights) add(t('Długość','Length'),x.nights+' '+many(x.nights,'noc','noce','nocy','night','nights'));
    add(t('Osoby','People'),String(x.people));
    if(x.budget) add(t('Budżet','Budget'),(x.budget.missing?t('od ','from '):'')+num(x.budget.total)+' zł',x.budget.perPerson?num(x.budget.perPerson)+t(' zł na osobę',' zł per person'):'');
    return '<dl class="facts">'+f.join('')+'</dl>';
  }
  function when(x){ return dates(x)+(x.state==='now'?t(' · trwa',' · now'):x.state==='planned'?t(' · zaplanowana',' · planned'):''); }
  function placeNames(x){ var seen={}; return x.places.map(function(p){ return p.name; }).filter(function(n){ var had=seen[n]; seen[n]=1; return n&&!had; }).join(' · '); }
  function byId(id){ return data.trips.filter(function(x){ return x.id===id; })[0]; }

  // The trips come newest first, those without a date last: a new group starts where the year of departure changes.
  function years(){ var out=[]; data.trips.forEach(function(x){ var y=(x.day||'').slice(0,4), last=out[out.length-1]; if(last&&last.year===y) last.trips.push(x); else out.push({year:y,trips:[x]}); }); return out; }

  function icon(n){ return '<i class="ic" style="-webkit-mask-image:url(/assets/onward/icons/'+n+'.svg)"></i>'; }
  function nav(){
    var b=function(d,i,label){ return '<button class="btn'+(screen.name===d?' here-now':'')+'" data-do="'+d+'">'+icon(i)+'<span>'+label+'</span></button>'; };
    return '<div class="top">'+logo('dark')+'<div class="bar" data-row>'+b('home','home','Start')+b('search','search',t('Szukaj','Search'))+b('map','map',t('Mapa','Map'))+'<button class="btn" data-do="out">'+t('Wyloguj','Sign out')+'</button></div></div>';
  }
  // A heading and a row of cards that moves sideways.
  function rail(title,cards,cls){ return cards.length?'<section class="rail '+(cls||'')+'"><h2>'+title+'</h2><div class="strip" data-row>'+cards.join('')+'</div></section>':''; }
  function count(n){ return ' <small>'+n+'</small>'; }
  function tile(attr,pic,name,small){ return '<button class="card" '+attr+'><span class="pic">'+pic+'</span><span class="name"><b>'+esc(name)+'</b><small>'+esc(small)+'</small></span></button>'; }
  function card(x){ return tile('data-trip="'+esc(x.id)+'"',x.photos[0]?img(x.photos[0]):art(x),x.title,dates(x)); }
  function photo(x,i){ return '<button class="card ph" data-photo="'+i+'" data-of="'+esc(x.id)+'" aria-label="'+t('Zdjęcie ','Photo ')+(i+1)+'">'+img(x.photos[i])+'</button>'; }

  /* The wide picture at the top, which changes by itself. */
  // slides: what to show, one after another; put: writes the words of a slide (none when the words stay the same).
  function carousel(slides,put){
    var box=$('.hero'), at=0, still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
    function paint(s){
      var old=[].slice.call(box.querySelectorAll('.bg')), i=new Image(); i.className='bg'+(s.photo?'':' art'); i.alt='';
      i.onload=function(){ if(!box.parentNode||slides[at]!==s) return; box.insertBefore(i,box.querySelector('.shade')); i.getBoundingClientRect(); i.style.opacity=1; setTimeout(function(){ old.forEach(function(o){ if(o.parentNode) o.parentNode.removeChild(o); }); },900); };
      if(s.photo){ i.onerror=function(){ i.onerror=null; i.src=thumb(s.photo); }; i.src=shows(s.photo)?file(s.photo):thumb(s.photo); } else i.src=data.arts[s.art];
    }
    function turn(d){ clearTimeout(timer); at=(at+d+slides.length)%slides.length; if(put) put(slides[at]); paint(slides[at]);
      [].forEach.call(box.querySelectorAll('.dots i'),function(e,i){ e.className=i===at?'on':''; });
      if(slides.length>1&&!still) timer=setTimeout(function(){ turn(1); },7000); }
    turn(0); turnHero=slides.length>1?turn:null;
  }
  var turnHero=null;
  function dots(n){ return n>1?'<span class="dots">'+new Array(n+1).join('<i></i>')+'</span>':''; }

  // On the carousel: the trip that is on, the next ones, then the latest with photos, and if there is room the latest ones.
  function featured(){
    var coming=data.trips.filter(function(x){ return x.state==='now'||x.state==='planned'; }).reverse().slice(0,3), past=data.trips.filter(function(x){ return x.state==='past'; });
    return coming.concat(past.filter(function(x){ return x.photos.length; }),past,data.trips).filter(function(x,i,l){ return l.indexOf(x)===i; }).slice(0,5);
  }
  function home(){
    if(!data.trips.length){ draw('msg',words(t('Nie ma jeszcze podróży','No trips yet'),'<p>'+t('Zapisz podróż w podavo.voyage na telefonie, a pojawi się tutaj.','Save a trip in podavo.voyage on your phone and it will appear here.')+'</p><div data-row><button class="btn" data-do="reload">'+t('Odśwież','Refresh')+'</button> <button class="btn" data-do="out">'+t('Wyloguj telewizor','Sign out this TV')+'</button></div>')); return focus($('button')); }
    var top=featured(), pics=[], rails=years().map(function(y){ return rail((y.year||t('Bez daty','No date'))+count(y.trips.length),y.trips.map(card)); });
    data.trips.forEach(function(x){ x.photos.forEach(function(p,i){ pics.push({at:p.at||x.day,html:photo(x,i)}); }); });
    pics.sort(function(a,b){ return a.at<b.at?1:a.at>b.at?-1:0; });
    rails.splice(1,0,rail(t('Ostatnie zdjęcia','Latest photos'),pics.slice(0,20).map(function(p){ return p.html; })));
    rails.push(rail(t('Kraje','Countries')+count(data.countries.length),data.countries.map(function(c){ var x=data.trips.filter(function(y){ return y.countries.indexOf(c.code)>=0; })[0], p=x&&x.places.filter(function(q){ return q.code===c.code; })[0];
      return tile('data-find="'+esc(c.name)+'"',p?art(p):'',c.name,c.trips+' '+many(c.trips,'podróż','podróże','podróży','trip','trips')+(c.visited?'':t(' · w planach',' · planned'))); })));
    draw('page',nav()+'<div class="scroll"><div data-row><button class="hero" data-trip="" aria-live="off"><span class="shade"></span><span class="txt"></span>'+dots(top.length)+'</button></div>'+rails.join('')+'</div>');
    carousel(top.map(function(x){ return {x:x,photo:x.photos[0],art:x.art}; }),function(s){ var x=s.x; $('.hero').setAttribute('data-trip',x.id);
      $('.hero .txt').innerHTML='<small class="tag">'+(x.state==='now'?t('Trwa teraz','On now'):x.state==='planned'?t('Nadchodząca podróż','Coming up'):x.photos.length?t('Wspomnienia','Memories'):t('Twoja podróż','Your trip'))+'</small><b class="title">'+esc(x.title)+'</b><span class="when">'+esc(dates(x))+'</span><span class="places">'+esc(placeNames(x))+'</span><span class="btn">'+t('Zobacz podróż','See the trip')+'</span>'; });
  }

  function trip(){
    var x=byId(screen.id); if(!x) return history.back();
    draw('page trip',nav()+'<div class="scroll"><div class="hero"><span class="shade"></span><div class="txt"><h1 class="title">'+esc(x.title)+'</h1><p class="when">'+esc(when(x))+'</p>'+facts(x)+
      '<div class="acts" data-row data-first>'+(x.photos.length?'<button class="btn" data-do="play">'+t('Pokaz zdjęć','Slideshow')+'</button>':'')+'<button class="btn" data-do="map">'+t('Na mapie','On the map')+'</button><button class="btn" data-do="back">'+t('Wróć','Back')+'</button></div></div></div>'+
      rail(t('Zdjęcia','Photos')+count(x.photos.length),x.photos.map(function(p,i){ return photo(x,i); }))+
      rail(t('Miejsca','Places')+count(x.places.length),x.places.map(function(p,i){ var n=x.photos.filter(function(f){ return f.place&&fold(f.place)===fold(p.name); }).length, c=data.countries.filter(function(k){ return k.code===p.code; })[0]; return tile('data-place="'+i+'"',art(p),p.name,[c?c.name:'',n?n+' '+many(n,'zdjęcie','zdjęcia','zdjęć','photo','photos'):''].filter(Boolean).join(' · ')||t('Pokaż na mapie','Show on the map')); }))+
      rail(t('Zwiedzanie','Sightseeing')+count(x.sights.length),x.sights.map(function(s,i){ return tile('data-sight="'+i+'"',sightPic(s),s.name,seenOn(s)); }))+
      rail(t('Plan podróży','Itinerary'),x.steps.map(function(s){ return '<button class="card step" data-do="map">'+icon(s.icon)+'<b>'+esc(s.title)+'</b><span>'+esc(s.text)+'</span><small>'+(s.day?esc(date(s.day,{weekday:'short',day:'numeric',month:'long'})):'')+'</small></button>'; }))+'</div>');
    carousel(x.photos.length?x.photos.slice(0,12).map(function(p){ return {photo:p}; }):[{art:x.art}]);
  }
  function sightPic(s){ return s.img?'<img alt="" referrerpolicy="no-referrer" data-full="" data-src="'+esc(s.img)+'">':icon('camera'); }
  function seenOn(s){ return [s.visited?t('✓ Zobaczone','✓ Seen'):'',s.day?date(s.day,{day:'numeric',month:'long'}):''].filter(Boolean).join(' · ')||t('Na liście','On the list'); }
  function sight(){
    var x=byId(screen.id), s=x&&x.sights[screen.i]; if(!s) return history.back();
    draw('sight','<div class="big">'+sightPic(s)+'</div><div class="txt">'+logo('light')+'<h1>'+esc(s.name)+'</h1><p class="when">'+esc(seenOn(s))+'</p><p>'+esc(s.desc)+'</p><div data-row><button class="btn" data-do="back">'+t('Wróć','Back')+'</button></div><p class="hint">'+(screen.i+1)+' / '+x.sights.length+(x.sights.length>1?' · ◀ ▶':'')+'</p></div>');
  }

  function map(){
    mapBox.className='';
    var s=data.countries.length, n=data.trips.length;
    draw('home',nav()+'<div class="stats"><span><b>'+data.share+'%</b> '+t('świata','of the world')+'</span><span><b>'+n+'</b> '+many(n,'podróż','podróże','podróży','trip','trips')+'</span><span><b>'+s+'</b> '+many(s,'kraj','kraje','krajów','country','countries')+'</span></div><div class="now"></div><div class="row strip" data-row data-first>'+
      years().map(function(y){ return '<div class="year"><h2>'+(y.year||t('Bez daty','No date'))+count(y.trips.length)+'</h2>'+y.trips.map(card).join('')+'</div>'; }).join('')+'</div>');
    return all('.card').filter(function(c){ return c.getAttribute('data-trip')===screen.id; })[0]||$('.card');
  }
  function onCard(c){ var x=byId(c.getAttribute('data-trip')); if(!x) return; var pics=x.photos.length, place=x.id===screen.id&&screen.place!=null?x.places[screen.place]:null; if(x.id!==screen.id){ screen.id=x.id; delete screen.place; }
    $('.now').innerHTML=art(place||x)+'<div class="txt"><h1>'+esc(place?place.name:x.title)+'</h1><p class="when">'+esc(place?x.title+' · '+dates(x):when(x))+'</p>'+facts(x)+'<p class="places">'+esc([placeNames(x),pics?pics+' '+many(pics,'zdjęcie','zdjęcia','zdjęć','photo','photos'):''].filter(Boolean).join(' · '))+'</p></div>'; showOnMap(x,place&&place.lat!=null?place:null); }

  /* ---------- search ---------- */
  function fold(s){ return String(s||'').toLowerCase().replace(/ł/g,'l').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim(); }
  function hay(x){ // everything a trip can be found by, worked out once
    if(!x.hay) x.hay=fold([x.title,placeNames(x),data.countries.filter(function(c){ return x.countries.indexOf(c.code)>=0; }).map(function(c){ return c.name; }).join(' '),x.day?date(x.day,{month:'long',year:'numeric'}):'',x.back?date(x.back,{month:'long',year:'numeric'}):'']
      .concat(x.sights.map(function(s){ return s.name; }),x.photos.map(function(p){ return p.place+' '+p.caption; })).join(' '));
    return x.hay;
  }
  // The query, letters on the left and the trips on the right, which change with every letter.
  function searchPage(){
    var rows=['abcdef','ghijkl','mnopqr','stuvwx','yz1234','567890'].map(function(r){ return '<div data-row data-grid>'+r.split('').map(function(c){ return '<button class="key" data-key="'+c+'">'+c+'</button>'; }).join('')+'</div>'; }).join('');
    draw('search',nav()+'<div class="ask" data-zone><label>'+icon('search')+'<input id="q" type="search" autocomplete="off" maxlength="60" placeholder="'+t('Miasto, kraj, rok…','City, country, year…')+'" aria-label="'+t('Szukaj podróży','Search trips')+'"></label><div class="keys" data-first>'+rows+'<div data-row data-grid class="wide"><button class="key" data-key=" ">'+t('spacja','space')+'</button><button class="key" data-do="rub">⌫</button><button class="key" data-do="clear">'+t('wyczyść','clear')+'</button></div></div></div><div class="found" data-zone></div>');
    search(screen.q||'');
    $('#q').addEventListener('input',function(e){ search(e.target.value,false,true); });
  }
  function search(q,jump,typed){
    screen.q=q.slice(0,60); history.replaceState(screen,''); if(!typed) $('#q').value=screen.q;
    var words=fold(screen.q).split(/\s+/), list=data.trips.filter(function(x){ return words.every(function(w){ return hay(x).indexOf(w)>=0; }); }), cols=innerWidth<=innerHeight?2:3, rows='';
    for(var i=0;i<list.length;i+=cols) rows+='<div class="line" data-row data-grid>'+list.slice(i,i+cols).map(card).join('')+'</div>';
    var chips=data.countries.map(function(c){ return c.name; }).concat(years().map(function(y){ return y.year; }).filter(Boolean));
    $('.found').innerHTML='<div class="strip chips" data-row>'+chips.map(function(c){ return '<button class="btn'+(fold(c)===fold(screen.q)?' here-now':'')+'" data-find="'+esc(c)+'">'+esc(c)+'</button>'; }).join('')+'</div><div class="list"><h2>'+(!screen.q.trim()?t('Wszystkie podróże','All trips'):list.length?t('Znalezione','Found'):t('Nic nie pasuje. Wpisz mniej liter albo wybierz kraj.','Nothing matches. Type fewer letters or pick a country.'))+(list.length?count(list.length):'')+'</h2>'+rows+'</div>';
    pictures();
    if(jump) focus($('.list .card')||$('.chips .btn'));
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
  var SCREENS={home:home,trip:trip,view:view,map:map,sight:sight,search:searchPage};
  function show(){
    clearTimeout(timer); turnHero=null; mapBox.className='off';
    var first=(SCREENS[screen.name]||home)(); pictures();
    if(screen.name==='view') return;
    // Back on a screen: the button that was left, or the photo or sight that was looked at last.
    var k=screen.focus, last=k==null?null:all('button')[k], left=screen.seen!=null&&last&&last.parentNode.children[[].indexOf.call(last.parentNode.children,last)+screen.seen];
    focus(left||last||first||$('[data-first] button')||$('.scroll button')||$('button'));
  }
  function go(next){ var k=all('button').indexOf(document.activeElement); if(k>=0) screen.focus=k; delete screen.seen; history.replaceState(screen,''); screen=next; if(next.i!=null) next.from=next.i; history.pushState(screen,''); show(); }
  window.addEventListener('popstate',function(e){
    if(!data) return;
    var was=screen; screen=e.state&&e.state.name?e.state:{name:'home'};
    if(was.from!=null&&(was.name==='sight'||screen.name==='trip')&&!was.play) screen.seen=was.i-was.from;
    show();
  });
  function up(el,sel){ return el&&el.closest?el.closest(sel):null; }
  function focus(el){ if(!el) return; el.focus({preventScroll:true}); reached(el); }
  function reached(el){
    var row=up(el,'[data-row]'); if(row) row.at=inRow(row).indexOf(el);
    var strip=up(el,'.strip'), list=up(el,'.scroll,.list'), em=parseFloat(getComputedStyle(document.documentElement).fontSize);
    if(strip) strip.scrollLeft=el.offsetLeft-parseFloat(getComputedStyle(strip).paddingLeft);
    if(list){ var part=up(el,'.rail,.line,.hero')||el; list.scrollTop=part.classList.contains('hero')?0:part.offsetTop+part.offsetHeight+em*7-list.clientHeight; }
    if(screen.name==='map'&&el.hasAttribute('data-trip')) onCard(el);
  }
  function inRow(row){ return [].slice.call(row.querySelectorAll('button')); }
  // Left and right stay in the row; up and down go to the next row, back to the button it was left on (in a grid: to the
  // one straight above or below). Where a part of the screen ends, its neighbour begins. Positions are not measured,
  // because rows are still moving when the next arrow comes.
  function move(dx,dy){
    var at=document.activeElement, row=up(at,'[data-row]'); if(!row||!root.contains(row)) return focus($('[data-first] button')||$('button'));
    var zone=up(row,'[data-zone]'), zones=all('[data-zone]'), i=inRow(row).indexOf(at);
    if(dx){
      var next=inRow(row)[i+dx]; if(next) return focus(next);
      var side=zone&&zones[zones.indexOf(zone)+dx]; if(!side) return;
      return focus(dx>0?side.querySelector('.list button')||side.querySelector('button'):side.querySelector('[data-first] button'));
    }
    var rows=all('[data-row]').filter(function(r){ return up(r,'[data-zone]')===zone&&r.querySelector('button'); }), to=rows[rows.indexOf(row)+dy];
    if(!to&&zones.length) to=zone?(dy<0?$('[data-row]'):null):dy>0?$('[data-first] [data-row]'):null;
    if(!to) return;
    var list=inRow(to); focus(list[Math.min(list.length-1,to.hasAttribute('data-grid')&&row.hasAttribute('data-grid')?i:to.at||0)]);
  }
  function act(b){
    var d=b.getAttribute('data-do');
    if(b.hasAttribute('data-photo')) return go({name:'view',id:b.getAttribute('data-of'),i:+b.getAttribute('data-photo'),play:false});
    if(b.hasAttribute('data-trip')) return go({name:'trip',id:b.getAttribute('data-trip')});
    if(b.hasAttribute('data-sight')) return go({name:'sight',id:screen.id,i:+b.getAttribute('data-sight')});
    if(b.hasAttribute('data-place')) return go({name:'map',id:screen.id,place:+b.getAttribute('data-place')});
    if(b.hasAttribute('data-find')) return screen.name==='search'?search(b.getAttribute('data-find'),true):go({name:'search',q:b.getAttribute('data-find')});
    if(b.hasAttribute('data-key')) return search(screen.q+b.getAttribute('data-key'));
    if(d==='rub') return search(screen.q.slice(0,-1));
    if(d==='clear') return search('');
    if(d==='home'||d==='search'||d==='map') return screen.name===d?0:go({name:d,q:'',id:d==='map'?screen.id:undefined});
    if(d==='play') return go({name:'view',id:screen.id,i:0,play:true});
    if(d==='back') return history.back();
    if(d==='pair') return pair(1);
    if(d==='reload') return start();
    if(d==='out') api('/api/auth/logout',{}).then(function(){ data=null; pair(1); }).catch(failed);
  }
  root.addEventListener('click',function(e){ var b=up(e.target,'button'); if(b) act(b); else if(screen.name==='view') step(1); });
  // The pointer of LG's remote and of the Samsung browser. Nothing moves under it: only the arrows scroll.
  root.addEventListener('mousemove',function(e){ var b=up(e.target,'button'); if(b&&b!==document.activeElement&&(e.movementX||e.movementY)){ b.focus({preventScroll:true}); var row=up(b,'[data-row]'); if(row) row.at=inRow(row).indexOf(b); if(screen.name==='map'&&b.hasAttribute('data-trip')) onCard(b); } });
  root.addEventListener('wheel',function(e){ if(screen.name==='view'||innerWidth<=innerHeight||!e.deltaY) return; if(screen.name==='map') move(e.deltaY>0?1:-1,0); else move(0,e.deltaY>0?1:-1); });
  // A finger across the carousel.
  var from=null;
  root.addEventListener('touchstart',function(e){ from=up(e.target,'.hero')||screen.name==='view'||screen.name==='sight'?e.touches[0]:null; },{passive:true});
  root.addEventListener('touchend',function(e){ if(!from) return; var d=e.changedTouches[0].clientX-from.clientX, v=e.changedTouches[0].clientY-from.clientY; from=null; if(Math.abs(d)<40||Math.abs(d)<Math.abs(v)) return; e.preventDefault(); sideways(d<0?1:-1); });
  function sideways(d){
    if(screen.name==='view') return step(d);
    if(screen.name==='sight'){ var n=byId(screen.id).sights.length; screen.i=(screen.i+d+n)%n; history.replaceState(screen,''); return show(); }
    if(turnHero) turnHero(d);
  }
  var ARROWS={37:[-1,0],38:[0,-1],39:[1,0],40:[0,1]};
  document.addEventListener('keydown',function(e){
    var k=e.keyCode, v=screen.name==='view', at=document.activeElement, typing=at&&at.tagName==='INPUT';
    if(typing&&(k===37||k===39||k===8||k===32)) return;
    if(k===10009||k===461||k===27||k===8){ e.preventDefault(); if(k===8&&screen.name==='search'&&screen.q) return search(screen.q.slice(0,-1)); // Back: Samsung, LG, keyboard
      if(SCREENS[screen.name]&&screen.name!=='home') history.back(); else if(k===10009||k===461) window.close(); return; }
    if(v){
      if(k===37||k===39){ e.preventDefault(); step(k===39?1:-1); }
      else if(k===13||k===32||k===415||k===19||k===10252||k===179){ e.preventDefault(); if(!e.repeat){ screen.play=!screen.play; view(); } } // OK, Play, Pause
      return;
    }
    if(ARROWS[k]){ e.preventDefault(); if((k===37||k===39)&&(screen.name==='sight'||at&&at.className==='hero')) return sideways(k===39?1:-1); return move(ARROWS[k][0],ARROWS[k][1]); }
    if(typing){ if(k===13){ e.preventDefault(); at.blur(); focus($('.list .card')||$('.chips .btn')); } return; }
    if(screen.name==='search'&&e.key&&e.key.length===1&&!e.ctrlKey&&!e.metaKey&&(k!==32||!at||at.tagName!=='BUTTON')){ e.preventDefault(); search(screen.q+e.key); } // a keyboard at the TV
  });
  start();
})();
