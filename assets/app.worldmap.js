/* Podróże → Mapa podróży: a flat world map with the countries of every saved trip, and three numbers under it
   (% of the world, trips, countries). Countries of trips that have started are filled, planned ones are lighter.
   The shapes come from /assets/app.world.json (scripts/build-world-map.mjs), loaded once, when the page is shown.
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
      const dot=Math.max(b[2]-b[0], b[3]-b[1])<30?`<circle class="${cls(c)}" cx="${(b[0]+b[2])/2}" cy="${(b[1]+b[3])/2}" r="28"/>`:'';
      return `<path class="${cls(c)}" d="${s.d}"><title>${esc(c.name)}</title></path>${dot}`; }).join('');
    return `<svg class="wm-map" viewBox="0 0 ${world.w} ${world.h}" role="img" aria-label="${esc(label)}"><path class="wm-land" d="${land}"/>${marks}</svg>`;
  }
  const many=(n, one, few, other)=>n===1?one:n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?few:other;
  function cardHtml(trips, t, lang){
    const s=summary(trips, lang), n=s.countries.length, done=s.countries.some(c=>c.visited), plan=s.countries.some(c=>!c.visited);
    const num=(v,l)=>`<div class="wm-num"><dd>${v}</dd><dt>${esc(l)}</dt></div>`;
    const label=n?`${t('Mapa świata, zaznaczone kraje','World map, countries marked')}: ${s.countries.map(c=>c.name).join(', ')}`:t('Mapa świata','World map');
    return `<div class="wm-card">${mapSvg(s.countries, label)}
      ${done&&plan?`<p class="wm-key"><span><i class="wm-dot on"></i>${esc(t('Odwiedzone','Visited'))}</span><span><i class="wm-dot plan"></i>${esc(t('Zaplanowane','Planned'))}</span></p>`:''}
      <dl class="wm-nums">${num(`${s.share}%`, t('świata','of the world'))}${num(s.trips, t(many(s.trips,'podróż','podróże','podróży'), s.trips===1?'trip':'trips'))}${num(n, t(many(n,'kraj','kraje','krajów'), n===1?'country':'countries'))}</dl>
      ${n?`<ul class="wm-list">${s.countries.map(c=>`<li class="${c.visited?'on':'plan'}">${esc(c.name)}${c.trips>1?` <b>${c.trips}</b>`:''}</li>`).join('')}</ul>`:`<p class="wm-empty">${esc(t('Tu zaznaczymy kraje z Twoich podróży.','The countries of your trips will be marked here.'))}</p>`}</div>`;
  }
  let want=null;
  function section(host, trips, {t, lang}){
    if(!host) return;
    want={host, trips, t, lang};
    const draw=()=>{ const {host, trips, t, lang}=want, html=cardHtml(trips, t, lang); if(host._wm!==html){ host._wm=html; host.innerHTML=html; } };
    if(world) return draw();
    if(!host.firstChild) host.innerHTML='<div class="wm-card wm-wait" aria-busy="true"></div>';
    load().then(draw).catch(()=>{ host.innerHTML=`<div class="wm-card"><p class="wm-empty">${esc(t('Nie udało się wczytać mapy.','Could not load the map.'))}</p></div>`; });
  }
  root.PVWorld={use, load, codeAt, countryOf, summary, cardHtml, section};
})(typeof window!=='undefined'?window:globalThis);
