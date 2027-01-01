/* Podróże → Mapa podróży: a flat world map with the countries of every saved trip, and three numbers under it
   (% of the world, trips, countries). Countries of trips that have started are filled, planned ones are lighter.
   The shapes come from /assets/app.world.json (scripts/build-world-map.mjs), loaded once, when the page is shown.
   Interactive: the map zooms (buttons, two fingers, double click) and moves; a marked country, tapped on the map or on
   the list under it, opens its trips in a sheet: places, dates, people, budget and photos (countryHtml). What the sheet
   shows comes from app.js (ctx.info, ctx.places) and TripPhotos, asked only when a country is opened.
   countryOf and summary have no DOM and no server, so the tests run them directly. */
(function(root){
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fold=s=>String(s||'').toLowerCase().replace(/ł/g,'l').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z]+/g,' ').trim();
  // Names people and maps use that are not the standard Polish or English name.
  const ALIASES={usa:'US', 'stany zjednoczone ameryki':'US', 'united states of america':'US', uk:'GB', anglia:'GB', szkocja:'GB', walia:'GB', england:'GB', scotland:'GB', wales:'GB', 'northern ireland':'GB',
    'irlandia polnocna':'GB', 'republika czeska':'CZ', 'czech republic':'CZ', czechia:'CZ', niderlandy:'NL', netherlands:'NL', 'the netherlands':'NL', 'krolestwo niderlandow':'NL', 'kingdom of the netherlands':'NL', turkey:'TR', turkiye:'TR',
    zea:'AE', emiraty:'AE', 'bosnia and herzegovina':'BA', macedonia:'MK', 'korea poludniowa':'KR', 'south korea':'KR', 'republika irlandii':'IE', 'republic of ireland':'IE'};
  const names={};
  function nameOf(code, lang){
    try{ names[lang]=names[lang]||new Intl.DisplayNames([lang],{type:'region'}); return names[lang].of(code)||code; }catch(e){ return code; }
  }

  let world=null, loading=null, byName=null;
  // The shapes as the file has them, plus each country's rings as points, read only when a place is looked up by position.
  function use(data){ world={...data, shapes:data.c.map(([code, own, d])=>({code, own, d, rings:null}))}; byName=null; return world; }
  function load(){
    if(world) return Promise.resolve(world);
    loading=loading||fetch('/assets/app.world.json').then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); }).then(use).finally(()=>{ loading=null; });
    return loading;
  }
  function ringsOf(s){
    if(s.rings) return s.rings;
    s.rings=s.d.split('z').filter(Boolean).map(part=>{ const n=part.match(/-?\d+/g).map(Number), pts=[[n[0],n[1]]]; for(let i=2;i<n.length;i+=2){ const p=pts[pts.length-1]; pts.push([p[0]+n[i], p[1]+n[i+1]]); } return pts; });
    const all=s.rings.flat(), xs=all.map(p=>p[0]), ys=all.map(p=>p[1]);
    s.box=[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    return s.rings;
  }
  function inside(rings, x, y){
    let hit=false;
    for(const r of rings) for(let i=0,j=r.length-1;i<r.length;j=i++) if((r[i][1]>y)!==(r[j][1]>y) && x<(r[j][0]-r[i][0])*(y-r[i][1])/(r[j][1]-r[i][1])+r[i][0]) hit=!hit;
    return hit;
  }
  function edge(rings, x, y, squash){
    let best=Infinity;
    for(const r of rings) for(let i=0,j=r.length-1;i<r.length;j=i++){
      const ax=(r[j][0]-x)*squash, ay=r[j][1]-y, dx=(r[i][0]-r[j][0])*squash, dy=r[i][1]-r[j][1], len=dx*dx+dy*dy, t=len?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/len)):0;
      best=Math.min(best, Math.hypot(ax+t*dx, ay+t*dy)); }
    return best;
  }
  const NEAR=0.8; // degrees: a harbour or a small island just off the simplified coast
  function codeAt(lat, lon){
    if(!world || lat==null || lon==null || !Number.isFinite(+lat) || !Number.isFinite(+lon)) return '';
    const x=(+lon-world.lon)*world.k, y=(world.lat-lat)*world.k, squash=Math.cos(lat*Math.PI/180), m=NEAR*world.k;
    let code='', area=0, near='', dist=m;
    for(const s of world.shapes){
      const rings=ringsOf(s), b=s.box; if(x<b[0]-m/squash||x>b[2]+m/squash||y<b[1]-m||y>b[3]+m) continue;
      if(inside(rings,x,y)){ const a=(b[2]-b[0])*(b[3]-b[1]); if(a>area){ area=a; code=s.code; } }
      else if(!code){ const d=edge(rings,x,y,squash); if(d<dist){ dist=d; near=s.code; } }
    }
    return code||near;
  }
  function codeByName(name){
    const q=fold(name); if(!q||!world) return '';
    if(!byName){ byName=new Map(); for(const s of world.shapes) for(const l of ['pl','en']) byName.set(fold(nameOf(s.code,l)), s.code); }
    return ALIASES[q]||byName.get(q)||'';
  }
  /* The country of one place of a trip. A country written in its name („Bratysława, Słowacja”) or known for its airport
     decides first, because the simplified borders are a few kilometres off; otherwise its position on the map. */
  function countryOf(p){
    const parts=String(p?.label||'').split(',').map(x=>x.replace(/\([^)]*\)/g,'').trim()).filter(Boolean);
    return codeByName(parts[parts.length-1])||codeByName(p?.country)||codeAt(p?.lat, p?.lon)||'';
  }
  /* trips: [{started, places:[{label, country, lat, lon}]}] → countries with the number of trips to each (most first),
     and the share of the world's countries. A dependent territory is on the map and the list, but not in the share. */
  function summary(trips, lang='pl'){
    const m=new Map();
    for(const t of trips) for(const code of new Set((t.places||[]).map(countryOf).filter(Boolean))){
      const c=m.get(code)||{code, trips:0, visited:false}; c.trips+=1; c.visited=c.visited||!!t.started; m.set(code,c); }
    const countries=[...m.values()].map(c=>({...c, name:nameOf(c.code,lang)})).sort((a,b)=>b.trips-a.trips||a.name.localeCompare(b.name,lang));
    const own=new Set((world?.shapes||[]).filter(s=>s.own).map(s=>s.code)), n=countries.filter(c=>own.has(c.code)).length;
    return {trips:trips.length, countries, share:n?Math.max(1,Math.round(n/own.size*100)):0};
  }

  function mapSvg(list, label){
    const on=new Map(list.map(c=>[c.code,c])), cls=c=>c.visited?'wm-on':'wm-plan';
    const land=world.shapes.filter(s=>!on.has(s.code)).map(s=>s.d).join('');
    const marks=world.shapes.filter(s=>on.has(s.code)).map(s=>{ const c=on.get(s.code), b=(ringsOf(s), s.box);
      // A country too small to see on a phone (Malta, Singapore) gets a dot.
      const dot=Math.max(b[2]-b[0], b[3]-b[1])<30?`<circle class="${cls(c)}" data-wm-c="${c.code}" cx="${(b[0]+b[2])/2}" cy="${(b[1]+b[3])/2}" r="28"/>`:'';
      return `<path class="${cls(c)}" data-wm-c="${c.code}" d="${s.d}"><title>${esc(c.name)}</title></path>${dot}`; }).join('');
    return `<svg class="wm-map" viewBox="0 0 ${world.w} ${world.h}" role="img" aria-label="${esc(label)}"><path class="wm-land" d="${land}"/>${marks}</svg>`;
  }
  const many=(n, one, few, other)=>n===1?one:n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?few:other;
  function cardHtml(trips, t, lang){
    const s=summary(trips, lang), n=s.countries.length, done=s.countries.some(c=>c.visited), plan=s.countries.some(c=>!c.visited);
    const num=(v,l)=>`<div class="wm-num"><dd>${v}</dd><dt>${esc(l)}</dt></div>`;
    const label=n?`${t('Mapa świata, zaznaczone kraje','World map, countries marked')}: ${s.countries.map(c=>c.name).join(', ')}`:t('Mapa świata','World map');
    const zoom=(act,icon,tx)=>`<button type="button" data-wm-zoom="${act}" aria-label="${esc(tx)}" title="${esc(tx)}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i></button>`;
    return `<div class="wm-card"><div class="wm-stage">${mapSvg(s.countries, label)}<div class="wm-zoom">${n?zoom('fit','expand',t('Pokaż moje kraje','Show my countries')):''}${zoom('in','plus',t('Przybliż','Zoom in'))}${zoom('out','minus',t('Oddal','Zoom out'))}</div></div>
      ${n?`<p class="wm-hint">${esc(t('Dotknij kraju, żeby zobaczyć podróże.','Tap a country to see its trips.'))}</p>`:''}
      ${done&&plan?`<p class="wm-key"><span><i class="wm-dot on"></i>${esc(t('Odwiedzone','Visited'))}</span><span><i class="wm-dot plan"></i>${esc(t('Zaplanowane','Planned'))}</span></p>`:''}
      <dl class="wm-nums">${num(`${s.share}%`, t('świata','of the world'))}${num(s.trips, t(many(s.trips,'podróż','podróże','podróży'), s.trips===1?'trip':'trips'))}${num(n, t(many(n,'kraj','kraje','krajów'), n===1?'country':'countries'))}</dl>
      ${n?`<ul class="wm-list">${s.countries.map(c=>`<li><button type="button" class="${c.visited?'on':'plan'}" data-wm-open="${c.code}" aria-haspopup="dialog">${esc(c.name)}${c.trips>1?` <b>${c.trips}</b>`:''}</button></li>`).join('')}</ul>`:`<p class="wm-empty">${esc(t('Tu zaznaczymy kraje z Twoich podróży.','The countries of your trips will be marked here.'))}</p>`}</div>`;
  }

  /* ---------- zoom and move: the part of the map the picture shows, {x, y, w}; the height follows ---------- */
  const MAX_ZOOM=16;
  function clampView(v, W=world.w, H=world.h){
    const w=Math.min(W, Math.max(W/MAX_ZOOM, v.w)), h=w*H/W;
    return {w, x:Math.min(W-w, Math.max(0, v.x)), y:Math.min(H-h, Math.max(0, v.y))};
  }
  // Zoomed by k (above 1 is closer) with the point (px, py) of the map staying where it is on the screen.
  function zoomView(v, k, px, py, W=world.w, H=world.h){
    const w=Math.min(W, Math.max(W/MAX_ZOOM, v.w/k)), r=w/v.w; return clampView({w, x:px-(px-v.x)*r, y:py-(py-v.y)*r}, W, H);
  }
  // The view that holds all the marked countries with some room around them. A country is measured by its largest
  // part, so France does not pull in French Guiana.
  function fitView(codes){
    const boxes=world.shapes.filter(s=>codes.includes(s.code)).map(s=>ringsOf(s).map(r=>{ const xs=r.map(p=>p[0]), ys=r.map(p=>p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; })
      .reduce((a,b)=>(b[2]-b[0])*(b[3]-b[1])>(a[2]-a[0])*(a[3]-a[1])?b:a));
    if(!boxes.length) return {x:0, y:0, w:world.w};
    const x0=Math.min(...boxes.map(b=>b[0])), y0=Math.min(...boxes.map(b=>b[1])), x1=Math.max(...boxes.map(b=>b[2])), y1=Math.max(...boxes.map(b=>b[3]));
    const w=Math.max((x1-x0)*1.3, (y1-y0)*1.3*world.w/world.h, world.w/10), h=w*world.h/world.w;
    return clampView({w, x:(x0+x1-w)/2, y:(y0+y1-h)/2});
  }
  let want=null, V=null;
  function paintView(svg){
    if(!svg||!V) return; const k=world.w/V.w;
    svg.setAttribute('viewBox', `${V.x.toFixed(1)} ${V.y.toFixed(1)} ${V.w.toFixed(1)} ${(V.w*world.h/world.w).toFixed(1)}`);
    svg.classList.toggle('zoomed', k>1.01);
    svg.querySelectorAll('circle').forEach(c=>c.setAttribute('r', (28/Math.sqrt(k)/Math.max(1,Math.sqrt(k)/2)).toFixed(1)));
    const stage=svg.parentElement; stage.querySelector('[data-wm-zoom="in"]').disabled=k>=MAX_ZOOM-.01; stage.querySelector('[data-wm-zoom="out"]').disabled=k<=1.01;
  }
  let anim=0;
  function moveTo(svg, to){
    cancelAnimationFrame(anim); const from=V, t0=performance.now();
    if(root.matchMedia?.('(prefers-reduced-motion:reduce)').matches){ V=to; paintView(svg); return; }
    const step=now=>{ const q=Math.min(1,(now-t0)/260), e=1-(1-q)**3; V=q<1?{x:from.x+(to.x-from.x)*e, y:from.y+(to.y-from.y)*e, w:from.w+(to.w-from.w)*e}:to; paintView(svg); if(q<1) anim=requestAnimationFrame(step); };
    anim=requestAnimationFrame(step);
  }
  const mapPoint=(svg, x, y)=>{ const r=svg.getBoundingClientRect(); return [V.x+(x-r.left)/r.width*V.w, V.y+(y-r.top)/r.height*V.w*world.h/world.w]; };
  // The marked country under the finger, or the nearest one within 24 px: most are smaller than a fingertip.
  function countryNear(svg, x, y){
    const hit=root.document.elementFromPoint(x,y)?.closest?.('[data-wm-c]'); if(hit&&svg.contains(hit)) return hit.dataset.wmC;
    const [px,py]=mapPoint(svg,x,y), codes=new Set([...svg.querySelectorAll('[data-wm-c]')].map(el=>el.dataset.wmC)); let best='', dist=24*V.w/svg.getBoundingClientRect().width;
    for(const s of world.shapes) if(codes.has(s.code)){ const d=edge(ringsOf(s),px,py,1); if(d<dist){ dist=d; best=s.code; } }
    return best;
  }
  function bind(host){
    if(host._wmBound) return; host._wmBound=true;
    const at=new Map(); let moved=false, last=null, tap=0;
    const svgOf=e=>e.target.closest?.('.wm-map');
    const middle=()=>{ const p=[...at.values()], n=p.length; return {x:p.reduce((a,q)=>a+q.x,0)/n, y:p.reduce((a,q)=>a+q.y,0)/n, d:n>1?Math.hypot(p[0].x-p[1].x, p[0].y-p[1].y):0}; };
    host.addEventListener('pointerdown', e=>{ const svg=svgOf(e); if(!svg||e.button) return; if(!at.size) moved=false; at.set(e.pointerId,{x:e.clientX, y:e.clientY, sx:e.clientX, sy:e.clientY}); last=middle(); cancelAnimationFrame(anim); });
    host.addEventListener('pointermove', e=>{
      const p=at.get(e.pointerId), svg=host.querySelector('.wm-map'); if(!p||!svg) return;
      p.x=e.clientX; p.y=e.clientY;
      if(!moved && at.size<2 && Math.hypot(p.x-p.sx, p.y-p.sy)<6) return;
      if(!moved){ moved=true; last=middle(); for(const id of at.keys()) try{ svg.setPointerCapture(id); }catch(x){} return; }
      const now=middle(), [ax,ay]=mapPoint(svg,last.x,last.y), [bx,by]=mapPoint(svg,now.x,now.y);
      V=clampView({...V, x:V.x-(bx-ax), y:V.y-(by-ay)});
      if(now.d&&last.d){ const [mx,my]=mapPoint(svg,now.x,now.y); V=zoomView(V, now.d/last.d, mx, my); }
      last=now; paintView(svg);
    });
    const end=e=>{ if(at.delete(e.pointerId)&&at.size) last=middle(); };
    host.addEventListener('pointerup', end); host.addEventListener('pointercancel', end);
    root.addEventListener('pointerup', end); // released outside the map
    host.addEventListener('wheel', e=>{ const svg=svgOf(e); if(!svg||!(e.ctrlKey||e.metaKey)) return; e.preventDefault(); V=zoomView(V, Math.exp(-e.deltaY*.01), ...mapPoint(svg,e.clientX,e.clientY)); paintView(svg); }, {passive:false});
    host.addEventListener('click', e=>{
      const z=e.target.closest('[data-wm-zoom]'), svg=host.querySelector('.wm-map');
      if(z){ const a=z.dataset.wmZoom, h=V.w*world.h/world.w;
        moveTo(svg, a==='fit'?fitView([...new Set([...svg.querySelectorAll('[data-wm-c]')].map(el=>el.dataset.wmC))]):zoomView(V, a==='in'?2:.5, V.x+V.w/2, V.y+h/2)); return; }
      const b=e.target.closest('[data-wm-open]'); if(b){ openCountry(b.dataset.wmOpen); return; }
      if(!svgOf(e)||moved) return;
      const code=countryNear(svg, e.clientX, e.clientY); if(code){ tap=0; openCountry(code); return; }
      // Double tap on empty map: closer.
      if(e.timeStamp-tap<350){ tap=0; moveTo(svg, zoomView(V, 2, ...mapPoint(svg,e.clientX,e.clientY))); } else tap=e.timeStamp;
    });
  }

  /* ---------- a country's trips ---------- */
  // The plan's places that lie in the country: a city of the trip decides, otherwise the position of its first place.
  function placesIn(code, trip, plans){
    const byCity=new Map((trip.places||[]).map(p=>[fold(String(p.label).split(',')[0]), countryOf(p)])), seen=new Set(), out=[];
    for(const p of plans||[]){
      const first=(p.places||[]).find(x=>x.lat!=null), c=byCity.get(fold(String(p.city).split(',')[0]))||(first?codeAt(first.lat, first.lon):'');
      if(c!==code) continue;
      for(const x of p.places||[]){ const k=fold(x.name); if(!x.name||x.skipped||seen.has(k)) continue; seen.add(k); out.push({name:x.name, visited:!!x.visited}); }
    }
    return out.sort((a,b)=>b.visited-a.visited);
  }
  const SHOWN=10, THUMBS=8;
  /* One trip of the country. x: {title, dates, nights, people, budget:{total, missing}, cities, several, shared,
     places: null while loading, photos: null while loading, [{key}]}. */
  function tripHtml(x, t, lang){
    const fact=(icon,label,value)=>`<div><dt><i class="fa-solid fa-${icon}" aria-hidden="true"></i> ${esc(label)}</dt><dd>${value}</dd></div>`, none=`<span class="wm-none">${esc(t('brak','none'))}</span>`;
    const money=x.budget?`${x.budget.missing?`${t('od','from')} `:''}${Number(x.budget.total).toLocaleString(lang==='en'?'en-GB':'pl-PL')} zł`:'';
    const li=p=>`<li class="${p.visited?'done':''}">${p.visited?`<i class="fa-solid fa-circle-check" role="img" aria-label="${esc(t('Odwiedzone','Visited'))}"></i> `:''}${esc(p.name)}</li>`;
    const ps=x.places, ph=x.photos;
    return `<article class="wm-trip"><h3>${esc(x.title)}</h3>${x.shared?`<p class="wm-by">${esc(t(`Udostępnia: ${x.shared}`,`Shared by ${x.shared}`))}</p>`:''}
      <dl class="wm-facts">${fact('calendar-days',t('Kiedy','Dates'),x.dates?`${esc(x.dates)}${x.nights?` <small>${x.nights} ${esc(t(many(x.nights,'noc','noce','nocy'), x.nights===1?'night':'nights'))}</small>`:''}`:none)}
      ${fact('user-group',t('Ile osób','People'),esc(x.people))}
      ${fact('wallet',t('Budżet','Budget'),money?`${esc(money)}${x.several?` <small>${esc(t('cała podróż','whole trip'))}</small>`:''}`:none)}
      ${fact('location-dot',t('Miasta','Cities'),esc(x.cities.join(', '))||none)}</dl>
      <h4>${esc(t('Miejsca','Places'))}${ps?.length?` <small>${ps.length}</small>`:''}</h4>
      ${!ps?`<p class="wm-none">${esc(t('Wczytywanie…','Loading…'))}</p>`:!ps.length?`<p class="wm-none">${esc(t('Brak miejsc w planie zwiedzania.','No places in the sightseeing plan.'))}</p>`
        :`<ul class="wm-places">${ps.slice(0,SHOWN).map(li).join('')}</ul>${ps.length>SHOWN?`<details class="wm-more"><summary>${esc(t(`Pokaż jeszcze ${ps.length-SHOWN}`,`Show ${ps.length-SHOWN} more`))}</summary><ul class="wm-places">${ps.slice(SHOWN).map(li).join('')}</ul></details>`:''}`}
      <h4>${esc(t('Zdjęcia','Photos'))}${ph?.length?` <small>${ph.length}</small>`:''}</h4>
      ${!ph?`<p class="wm-none">${esc(t('Wczytywanie…','Loading…'))}</p>`:!ph.length?`<p class="wm-none">${esc(t('Brak zdjęć z tej podróży.','No photos of this trip.'))}</p>`
        :`<div class="wm-photos">${ph.slice(0,THUMBS).map((p,i)=>`<button type="button" data-wm-photo="${esc(p.key)}" data-wm-trip="${esc(x.key)}" aria-label="${esc(t(`Otwórz zdjęcie ${i+1} z ${ph.length}`,`Open photo ${i+1} of ${ph.length}`))}"><img alt="" decoding="async" data-wm-img="${esc(p.key)}">${i===THUMBS-1&&ph.length>THUMBS?`<span>+${ph.length-THUMBS}</span>`:''}</button>`).join('')}</div>`}
      <button type="button" class="wm-go" data-wm-go="${esc(x.key)}">${esc(t('Otwórz podróż','Open trip'))} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button></article>`;
  }
  const countryHtml=(list, t, lang)=>`<div class="wm-trips">${list.map(x=>tripHtml(x,t,lang)).join('')}</div>`;

  function openCountry(code){
    if(!want||!root.PVUI) return;
    const {trips, t, lang, info, places, photos, openTrip}=want, mine=trips.filter(x=>x.places.some(p=>countryOf(p)===code)); if(!mine.length) return;
    const list=mine.map(x=>({key:x.key, ...info(x.key), cities:[...new Set(x.places.filter(p=>countryOf(p)===code).map(p=>String(p.label).split(',')[0].trim()))],
      several:new Set(x.places.map(countryOf).filter(Boolean)).size>1, places:null, photos:null})).sort((a,b)=>String(b.day||'').localeCompare(String(a.day||'')));
    const all=new Map(); let open=true;
    const sheet=root.PVUI.sheet.open({title:`${nameOf(code,lang)} · ${mine.length} ${t(many(mine.length,'podróż','podróże','podróży'), mine.length===1?'trip':'trips')}`, html:countryHtml(list,t,lang), size:'lg', onClose:()=>{ open=false; }});
    const draw=()=>{ if(!open) return; const top=sheet.body.scrollTop, more=[...sheet.body.querySelectorAll('.wm-trip')].map(a=>!!a.querySelector('details[open]')); sheet.setContent(countryHtml(list,t,lang)); sheet.body.scrollTop=top;
      sheet.body.querySelectorAll('.wm-trip').forEach((a,i)=>{ const d=a.querySelector('details'); if(d&&more[i]) d.open=true; });
      sheet.body.querySelectorAll('[data-wm-img]').forEach(img=>root.TripPhotos.tileUrl(all.get(img.dataset.wmImg)).then(u=>{ if(u) img.src=u; }).catch(()=>{})); };
    sheet.body.addEventListener('click', async e=>{
      const p=e.target.closest('[data-wm-photo]'); if(p){ const x=list.find(y=>y.key===p.dataset.wmTrip); root.PVGallery?.view(x.photos.map(q=>q.key), p.dataset.wmPhoto, {title:x.title}); return; }
      const g=e.target.closest('[data-wm-go]'); if(!g) return;
      // The sheet's own history entry goes first, otherwise its "back" would leave the trip that has just opened.
      const key=g.dataset.wmGo; sheet.close();
      for(let i=0;i<50&&root.history.state?.pvSheet===sheet.id;i++) await new Promise(r=>setTimeout(r,20));
      openTrip(key);
    });
    Promise.all(mine.map(x=>places(x.key).catch(()=>[]).then(plans=>{ list.find(y=>y.key===x.key).places=placesIn(code,x,plans); }))).then(draw);
    photos().catch(()=>[]).then(ph=>{ for(const p of ph) all.set(p.key,p); for(const x of list) x.photos=ph.filter(p=>x.tid&&p.tripId===x.tid).sort((a,b)=>String(a.takenAt).localeCompare(String(b.takenAt))); draw(); });
  }

  /* ctx: {t, lang, info(key), places(key), photos(), openTrip(key)} */
  function section(host, trips, ctx){
    if(!host) return;
    want={host, trips, ...ctx};
    const draw=()=>{ const {host, trips, t, lang}=want, html=cardHtml(trips, t, lang); V=V||{x:0, y:0, w:world.w}; bind(host);
      if(host._wm!==html){ host._wm=html; host.innerHTML=html; paintView(host.querySelector('.wm-map')); } };
    if(world) return draw();
    if(!host.firstChild) host.innerHTML='<div class="wm-card wm-wait" aria-busy="true"></div>';
    load().then(draw).catch(()=>{ host.innerHTML=`<div class="wm-card"><p class="wm-empty">${esc(ctx.t('Nie udało się wczytać mapy.','Could not load the map.'))}</p></div>`; });
  }
  root.PVWorld={use, load, codeAt, countryOf, summary, cardHtml, section, clampView, zoomView, fitView, placesIn, countryHtml};
})(typeof window!=='undefined'?window:globalThis);
