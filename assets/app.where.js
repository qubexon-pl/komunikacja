/* „Gdzie są uczestnicy” (docs/TRIP_WORKSPACE.md): mapa na cały ekran z osobami, które pokazują mi swoją lokalizację,
   a po dotknięciu osoby - szczegóły: kiedy i gdzie była ostatnio, ile zostało do celu i gdzie była wcześniej.

   Położenie na żywo: /api/trips/…/locations (co minutę). Historia: /api/trip-trail (src/trip-trail.js) - nowe miejsce
   najwyżej co 15 minut i co najmniej 300 m dalej; pobyt w jednym miejscu to jeden wiersz „od-do”.

   Czyste funkcje (days, rowTime, listHtml, detailHtml) są w window.PVWhere dla testów; widok korzysta ze wspólnych
   funkcji app.js (PEOPLE, loadPeople, L2, esc, personLine…). */
(function(root){
  'use strict';
  const PL=(pl)=>pl;
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ic=(n,c='')=>`<i class="fa-solid fa-${n}${c?' '+c:''}" aria-hidden="true"></i>`;
  const STAY_MIN=10; // krótszy postój to po prostu godzina, a nie „od-do”

  // ---------- historia ----------
  const two=n=>String(n).padStart(2,'0');
  const dayKey=d=>`${d.getFullYear()}-${two(d.getMonth()+1)}-${two(d.getDate())}`;
  const clock=d=>`${two(d.getHours())}:${two(d.getMinutes())}`;
  function metres(a, b){
    const r=Math.PI/180, h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;
    return 12742000*Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // Punkty (od najstarszego) → dni od najnowszego, w każdym miejsca od najnowszego i przebyta droga (w linii prostej).
  function days(points){
    const out=[];
    (points||[]).forEach((p,i)=>{
      const at=new Date(p.at), until=new Date(p.until||p.at), key=dayKey(at);
      let d=out[out.length-1]; if(!d || d.day!==key) out.push(d={day:key, metres:0, rows:[]});
      if(i) d.metres+=metres(points[i-1], p);
      d.rows.push({i, lat:p.lat, lon:p.lon, at, until, minutes:Math.max(0, Math.round((until-at)/60000))});
    });
    return out.reverse().map(d=>({...d, rows:d.rows.reverse()}));
  }
  // „10:15”, „10:15-12:40”, a pobyt do innego dnia „22:10-07:30 (+1)”.
  function rowTime(r){
    if(r.minutes<STAY_MIN) return clock(r.at);
    const n=Math.round((new Date(dayKey(r.until)+'T12:00:00')-new Date(dayKey(r.at)+'T12:00:00'))/86400000);
    return `${clock(r.at)}-${clock(r.until)}${n?` (+${n})`:''}`;
  }

  // ---------- wygląd ----------
  // people: [{id, name, me, color, initials, line, place, live}] - live: ma aktualne położenie.
  function listHtml({people, loading=false, failed=false, canChoose=true}, t=PL){
    if(failed) return `<p class="pw-empty">${esc(t('Nie udało się wczytać uczestników. Sprawdź połączenie.','Could not load the participants. Check your connection.'))}</p>`;
    if(loading) return `<p class="pw-empty"><span class="spin sm" aria-hidden="true"></span> ${esc(t('Wczytuję…','Loading…'))}</p>`;
    const others=people.filter(p=>!p.me), none=others.length&&!others.some(p=>p.live);
    return `${!others.length?`<p class="pw-empty">${esc(t('Nikt jeszcze nie przyjął zaproszenia do tej podróży.','Nobody has accepted the invitation to this trip yet.'))}</p>`
      :none?`<p class="pw-empty">${esc(t('Nikt nie pokazuje Ci teraz swojej lokalizacji. Każdy włącza ją u siebie: w podróży ikona osób, a potem przełącznik przy Twoim imieniu.','Nobody is showing you their location now. Everyone turns it on themselves: the people icon in the trip, then the switch next to your name.'))}</p>`:''}
      <ul class="pw-list">${people.map(p=>`<li><button type="button" class="pw-person" data-pw-person="${esc(p.id)}" ${p.live?'':'disabled'}>
        <span class="tp-avatar${p.live?'':' off'}" style="background:${esc(p.color)}">${esc(p.initials)}</span>
        <span class="pw-tx"><b>${esc(p.name||'-')}${p.me?` <small>(${esc(t('Ty','you'))})</small>`:''}</b>${p.place?`<span>${esc(p.place)}</span>`:''}<small>${esc(p.line)}</small></span>${p.live?ic('chevron-right','pw-chev'):''}</button></li>`).join('')}</ul>
      ${canChoose?`<button type="button" class="btn-ghost pw-choose" data-pw-choose>${ic('eye')} ${esc(t('Kto widzi moją lokalizację','Who sees my location'))}</button>`:''}`;
  }
  // p: osoba jak wyżej + {seen, accuracy, nav}; trail: {loading, failed, ready, points}; names: Map(i → adres), prefs: przełączniki.
  function detailHtml(p, trail, {names=new Map(), dayLabel=d=>d, km=m=>`${Math.round(m/1000)} km`, dur=m=>`${m} min`, sel=-1, prefs=''}={}, t=PL){
    const list=days(trail?.points), rows=r=>{ const name=names.get(r.i);
      return `<li><button type="button" class="pw-row${r.i===sel?' on':''}" data-pw-point="${r.i}"><span class="pw-time">${esc(rowTime(r))}</span><span class="pw-tx"><b>${name?esc(name):name===''?esc(t('Miejsce na mapie','Place on the map')):`<span class="pw-wait">${esc(t('Szukam adresu…','Finding the address…'))}</span>`}</b>${r.minutes>=STAY_MIN?`<small>${esc(dur(r.minutes))}</small>`:''}</span></button></li>`; };
    const history=trail?.loading?`<p class="pw-empty"><span class="spin sm" aria-hidden="true"></span> ${esc(t('Wczytuję historię…','Loading the history…'))}</p>`
      :trail?.failed?`<p class="pw-empty">${esc(t('Nie udało się wczytać historii.','Could not load the history.'))}</p>`
      :!list.length?`<p class="pw-empty">${esc(p.me?t('Nie ma jeszcze zapisanych miejsc.','No places saved yet.'):t('Nie ma jeszcze zapisanych miejsc. Pojawią się, gdy ta osoba ma włączoną historię i się przemieszcza.','No places saved yet. They appear when this person has history switched on and moves around.'))}</p>`
      :list.map(d=>`<h4 class="pw-day">${esc(dayLabel(d.day))}${d.metres>=1000?` <small>${esc(t('ok.','about'))} ${esc(km(d.metres))}</small>`:''}</h4><ol class="pw-rows">${d.rows.map(rows).join('')}</ol>`).join('');
    return `<div class="pw-who"><button type="button" class="pw-ib" data-pw-list aria-label="${esc(t('Wszyscy uczestnicy','All participants'))}" title="${esc(t('Wszyscy uczestnicy','All participants'))}">${ic('arrow-left')}</button>
        <span class="tp-avatar" style="background:${esc(p.color)}">${esc(p.initials)}</span>
        <span class="pw-tx"><b>${esc(p.name||'-')}${p.me?` <small>(${esc(t('Ty','you'))})</small>`:''}</b><small>${esc(p.seen)}</small></span>
        ${p.nav&&!p.me?`<a class="btn-ghost pw-nav" href="${esc(p.nav)}" target="_blank" rel="noopener">${ic('diamond-turn-right')} ${esc(t('Prowadź','Directions'))}</a>`:''}</div>
      <dl class="pw-now"><div><dt>${esc(t('Teraz','Now'))}</dt><dd>${p.place?esc(p.place):esc(t('Szukam adresu…','Finding the address…'))}</dd></div>
        ${p.route?`<div><dt>${esc(t('Trasa podróży','Trip route'))}</dt><dd>${esc(p.route)}</dd></div>`:''}
        ${p.accuracy!=null?`<div><dt>${esc(t('Dokładność','Accuracy'))}</dt><dd>${esc(t('ok.','about'))} ${esc(p.accuracy)} m</dd></div>`:''}</dl>
      <h3 class="pw-h">${esc(t('Wcześniej','Earlier'))}</h3>${history}${prefs}`;
  }

  // ---------- widok ----------
  let W=null;
  const T=(pl,en)=>root.document?.documentElement?.lang==='en'?en:pl;
  const NAMES=new Map(); // „lat,lon” (ok. 100 m) → adres; '' gdy nie ma adresu
  let naming=Promise.resolve();
  const nameKey=(lat,lon)=>`${(+lat).toFixed(3)},${(+lon).toFixed(3)}`;
  // Adresy jeden po drugim (serwer pyta OpenStreetMap najwyżej raz na sekundę) i tylko dopóki okno pokazuje tę osobę.
  function nameOf(lat, lon, still){
    const k=nameKey(lat,lon); if(NAMES.has(k)) return;
    NAMES.set(k, null);
    naming=naming.then(async()=>{
      if(!still()){ NAMES.delete(k); return; }
      try{ const r=await fetch('/api/geocode/reverse?'+new URLSearchParams({lat, lon})); if(r.status===429||r.status>=500){ NAMES.delete(k); await new Promise(x=>setTimeout(x,4000)); return; }
        const b=r.ok?await r.json():null; NAMES.set(k, b?.place?.label||''); }
      catch(e){ NAMES.delete(k); return; }
      if(still()) render();
    });
  }
  const placeAt=(lat,lon)=>NAMES.get(nameKey(lat,lon));

  function people(){
    const route=W.f.trip?tripRoute(W.f.trip):[], me=PEOPLE.locs.find(x=>x.me), taken=new Set();
    // Dwie osoby o tym samym kolorze trudno odróżnić na mapie: druga dostaje pierwszy wolny.
    const color=id=>{ const c=personColor(id), v=taken.has(c)?PERSON_COLORS.find(x=>!taken.has(x))||c:c; taken.add(v); return v; };
    return (PEOPLE.data?.members||[]).filter(p=>p.status==='accepted').map(p=>{ const loc=PEOPLE.locs.find(x=>x.userId===p.id), live=loc?.lat!=null;
      const line=personLine(p, me, route);
      return {id:p.id, name:p.name, me:p.me, color:color(p.id), initials:initials(p.name), live, loc, line, seen:live?agoText(loc.at):line,
        route:live?line.split(' · ').slice(1).join(' · '):'', place:live?placeAt(loc.lat,loc.lon)||'':'', accuracy:live?loc.accuracy:null, nav:live?gPlace([loc.lat,loc.lon]):''}; })
      .sort((a,b)=>a.me-b.me||b.live-a.live);
  }
  function render(){
    if(!W) return;
    const box=W.el.querySelector('.pw-body'), list=people(), p=W.sel&&list.find(x=>x.id===W.sel&&x.live);
    if(W.sel&&!p&&!W.loading) W.sel='';
    for(const x of list) if(x.live && (!W.sel||x.id===W.sel)) nameOf(x.loc.lat, x.loc.lon, ()=>!!W);
    const trail=p?W.trails.get(p.id)||{loading:true}:null, names=new Map(), top=box.scrollTop;
    if(p) [...(trail.points||[])].map((q,i)=>[q,i]).reverse().forEach(([q,i],n)=>{ const v=placeAt(q.lat,q.lon); if(v!=null) names.set(i, v); else if(n<25){ const id=p.id; nameOf(q.lat, q.lon, ()=>W?.sel===id); } else names.set(i, ''); });
    const html=p?detailHtml(p, trail, {names, sel:W.point, dayLabel, km:m=>fmtKm(m/1000), dur:m=>fmtDuration(m), prefs:p.me?locPrefsHtml():''}, T)
      :listHtml({people:list, loading:W.loading, failed:!W.loading&&!PEOPLE.data, canChoose:!W.past}, T);
    if(html!==W.html){ W.html=html; const f=document.activeElement, keep=box.contains(f)&&['data-pw-person','data-pw-point','data-loc-pref'].map(a=>f.hasAttribute(a)?`[${a}="${f.getAttribute(a)}"]`:'').find(Boolean);
      box.innerHTML=html; box.scrollTop=W.shown===(p?.id||'')?top:0; W.shown=p?.id||''; if(keep) box.querySelector(keep)?.focus({preventScroll:true}); }
    draw(list, p, trail);
  }
  function dayLabel(d){ return d===ymdOf(0)?L2('Dzisiaj','Today'):d===ymdOf(-1)?L2('Wczoraj','Yesterday'):longDay(d,{weekday:'long', day:'numeric', month:'long'}); }
  function draw(list, sel, trail){
    const m=W.map; if(!m) return; W.layer.clearLayers();
    const route=W.f.trip?tripRoute(W.f.trip):[], fit=[];
    if(route.length>1) L.polyline(route,{color:'#173B70', weight:5, opacity:.16, interactive:false}).addTo(W.layer);
    if(sel && trail?.points?.length){
      const pts=trail.points.map(p=>[p.lat,p.lon]), line=[...pts, [sel.loc.lat,sel.loc.lon]];
      L.polyline(line,{color:sel.color, weight:4, opacity:.75, dashArray:'2 8', lineCap:'round', interactive:false}).addTo(W.layer);
      trail.points.forEach((p,i)=>{ const on=i===W.point; L.circleMarker([p.lat,p.lon],{radius:on?10:6, color:'#fff', weight:on?3:2, fillColor:sel.color, fillOpacity:1}).on('click',()=>pickPoint(i,true)).addTo(W.layer); });
      // Widok obejmuje ostatni dzień; wcześniejsze miejsca są na liście (dotknięcie przybliża do miejsca).
      const last=dayKey(new Date(trail.points.at(-1).at)); fit.push(...trail.points.filter(p=>dayKey(new Date(p.at))===last).map(p=>[p.lat,p.lon]), line.at(-1));
    }
    for(const p of list){ if(!p.live) continue; const at=[p.loc.lat,p.loc.lon], on=sel?.id===p.id;
      if(p.loc.accuracy>30 && p.loc.accuracy<5000 && (on||!sel)) L.circle(at,{radius:p.loc.accuracy, color:p.color, weight:1, fillOpacity:.08, interactive:false}).addTo(W.layer);
      L.marker(at,{zIndexOffset:on?4000:3000, opacity:sel&&!on?.55:1, title:p.name, alt:p.name, icon:L.divIcon({className:'tp-person-pin pw-pin'+(on?' on':''), iconSize:[42,42], iconAnchor:[21,21], html:`<span style="background:${p.color}">${esc(p.initials)}</span>`})}).on('click',()=>select(p.id)).addTo(W.layer);
      if(!sel) fit.push(at); else if(on&&!fit.length) fit.push(at); }
    if(W.fit){ // raz po otwarciu i po wyborze osoby; odświeżenie co minutę nie przesuwa mapy
      const ready=sel?!trail?.loading:!W.loading;
      if(ready || !W.fitted){ const pts=fit.length?fit:route, panel=W.el.querySelector('.pw-panel').getBoundingClientRect(), side=innerWidth>=768;
        const o={paddingTopLeft:[side?panel.right+30:30, 84], paddingBottomRight:[40, side?40:innerHeight-panel.top+24], maxZoom:15};
        if(pts.length) m.fitBounds(L.latLngBounds(pts), {...o, animate:!!W.fitted}); else m.setView([50.04,21.99],5);
        W.fitted=true; }
      if(ready) W.fit=false;
    }
  }
  async function loadTrail(id){
    const q=new URLSearchParams({owner:tripOwner(W.f), tid:W.f.tid, user:id}), mine=W;
    let next; try{ const r=await fetch('/api/trip-trail?'+q); next=r.ok?await r.json():{failed:true}; }catch(e){ next={failed:true}; }
    if(W!==mine) return;
    const old=mine.trails.get(id); if(next.failed && old?.points) return; // krótka przerwa w sieci nie kasuje historii z ekranu
    mine.trails.set(id, next); if(W.sel===id) render();
  }
  function select(id){ if(!W) return; W.sel=id; W.point=-1; W.fit=true; render(); if(id) loadTrail(id); }
  function pickPoint(i, fromMap){ const p=W.trails.get(W.sel)?.points?.[i]; if(!p) return; W.point=i; render();
    if(!fromMap){ const panel=W.el.querySelector('.pw-panel').getBoundingClientRect(), side=innerWidth>=768, z=Math.max(W.map.getZoom(),14), c=W.map.project([p.lat,p.lon],z);
      W.map.setView(W.map.unproject(side?c.subtract([panel.right/2,0]):c.add([0,(innerHeight-panel.top)/2-36]), z), z); }
    else W.el.querySelector(`[data-pw-point="${i}"]`)?.scrollIntoView({block:'nearest'}); }
  async function refresh(){ const mine=W; await loadPeople(mine.f); if(W!==mine) return; W.loading=false; render(); if(W.sel) loadTrail(W.sel); }

  async function open(f, focus=''){
    if(!f?.tid || !FAV.user) return;
    if(W) close();
    const el=document.createElement('div'); el.className='pw-layer'; el.setAttribute('role','dialog'); el.setAttribute('aria-modal','true'); el.setAttribute('aria-labelledby','pwTitle'); el.setAttribute('data-pv-trap',''); el.tabIndex=-1;
    el.innerHTML=`<div class="pw-map"></div><header class="pw-head"><button type="button" class="pw-ib" data-pw-close aria-label="${esc(T('Zamknij','Close'))}" title="${esc(T('Zamknij','Close'))}">${ic('xmark')}</button><span class="pw-tx"><b id="pwTitle">${esc(T('Gdzie są uczestnicy','Where everyone is'))}</b><small>${esc(tripName(f))}</small></span></header><section class="pw-panel" aria-live="off"><div class="pw-body"></div></section>`;
    document.body.appendChild(el);
    if(PEOPLE.key!==`${tripOwner(f)}|${f.tid}`){ PEOPLE.data=null; PEOPLE.locs=[]; }
    W={f, el, sel:focus, point:-1, trails:new Map(), loading:!PEOPLE.data, fit:true, fitted:false, html:'', shown:'', past:tripIsPast(f)};
    PVUI.layer.enter('where', ()=>close());
    W.map=PVMap.create(el.querySelector('.pw-map'), {name:'where', wheel:true, maxZoom:18}); pickBaseLayer(W.map, {base:[], baseKey:null}); W.layer=L.layerGroup().addTo(W.map);
    el.addEventListener('click', e=>{
      if(e.target.closest('[data-pw-close]')) return close();
      const p=e.target.closest('[data-pw-person]'); if(p) return select(p.dataset.pwPerson);
      if(e.target.closest('[data-pw-list]')) return select('');
      const pt=e.target.closest('[data-pw-point]'); if(pt) return pickPoint(+pt.dataset.pwPoint);
      if(e.target.closest('[data-pw-choose]')){ const f2=W.f; close(); setTimeout(()=>openPeople(f2), 60); }
    });
    render(); el.querySelector('[data-pw-close]').focus({preventScroll:true});
    W.timer=setInterval(()=>{ if(!document.hidden) refresh(); }, 60000);
    await refresh();
  }
  function close(){ if(!W) return; const w=W; W=null; clearInterval(w.timer); PVUI.layer.leave('where'); w.el.remove(); PVMap.sweep(); }

  root.PVWhere={days, rowTime, metres, listHtml, detailHtml, open, close, refresh:()=>W&&render(), isOpen:()=>!!W};
})(typeof window!=='undefined'?window:globalThis);
