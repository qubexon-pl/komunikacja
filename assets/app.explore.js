/* Plan zwiedzania miasta: informacje o mieście (Wikipedia + Wikidata), atrakcje z Wikipedii z opisami, własna trasa
   (atrakcje i miejsca dodane ręcznie, w kolejności ustalonej przez podróżnego, z odległościami między kolejnymi
   punktami i sumą) oraz pytania do AI. Czyste funkcje zwracające HTML i liczące odległości; app.js pobiera dane,
   zapisuje trasę w podróży i podpina przyciski.

   Uczciwość: gdy app.js dostanie prawdziwą trasę (chodnikami albo drogami, /api/tour), odległości i czasy są z niej;
   do tego czasu to szacunek z linii prostej (pieszo ok. 1,25 × dłużej, 4,8 km/h; autem 1,35 ×, 40 km/h + parkowanie)
   i tak go opisujemy. Opisy pochodzą z Wikipedii (CC BY-SA 4.0) i mają przy sobie źródło. */
(function(root){
  'use strict';
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const PL=(pl)=>pl;
  const has=p=>p && Number.isFinite(+p.lat) && Number.isFinite(+p.lon) && p.lat!==null && p.lon!==null;
  function km(a, b){
    const r=d=>d*Math.PI/180, dLat=r(b.lat-a.lat), dLon=r(b.lon-a.lon);
    return 12742*Math.asin(Math.sqrt(Math.sin(dLat/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(dLon/2)**2));
  }
  const walkMin=k=>Math.max(1, Math.round(k*1.25/4.8*60));
  // Autem: w mieście ok. 40 km/h, dalej (poza miastem) ok. 70 km/h; komunikacją: w mieście 18 km/h + czekanie,
  // dalej autobus/pociąg ok. 45 km/h. Szacunek z linii prostej, dopóki nie ma prawdziwej trasy.
  const carMin=k=>Math.max(2, Math.round(Math.min(k,15)*1.35/40*60+Math.max(0,k-15)*1.3/70*60)+3);
  const transitMin=k=>Math.max(5, Math.round(Math.min(k,15)*1.3/18*60+Math.max(0,k-15)*1.3/45*60)+8);
  // Dalej niż ok. 4 km w linii prostej (ponad godzinę marszu) nie liczymy pieszo: to dojazd komunikacją (szacunek).
  const WALK_MAX_KM=4;
  const tooFar=k=>Number.isFinite(+k)&&+k>WALK_MAX_KM;
  const moveMin=(k, mode)=>mode==='car'?carMin(k):tooFar(k)?transitMin(k):walkMin(k);
  const fmtKm=(k,t=PL)=>k<1?`${Math.max(10,Math.round(k*1000/10)*10)} m`:`${k.toFixed(1).replace('.',t(',','.'))} km`;
  const fmtMin=(m,t=PL)=>m<60?`${m} min`:`${Math.floor(m/60)} ${t('godz.','h')}${m%60?` ${m%60} min`:''}`;

  // Czas zwiedzania według rodzaju miejsca (minuty), gdy podróżny nie ustawił własnego.
  const VISIT={area:90, museum:90, sacral:30, castle:75, monument:15, park:45, square:20, building:30, heritage:30, sight:30};
  const visitMin=x=>Number.isFinite(+x?.min)&&+x.min>0?+x.min:(VISIT[x?.kind]||30);
  // Kontekst trasy: centrum miasta i nocleg. Starszy zapis: sam punkt startu (nocleg).
  const ctxOf=c=>c&&('centre' in c||'home' in c)?c:{home:has(c)?c:null, centre:null};
  // Prawdziwa trasa (z app.js): c.route.legs[i] = {km, minutes} dla dojścia do punktu i, gdy już ją znamy.
  const routed=(c, i)=>{ const r=ctxOf(c)?.route?.legs?.[i]; return r&&Number.isFinite(+r.km)&&Number.isFinite(+r.minutes)?r:null; };
  const modeOf=c=>ctxOf(c)?.mode==='car'?'car':'walk';
  // Skąd idziemy do punktu i: „prev” poprzedni punkt (domyślnie od drugiego), „home” nocleg, „centre” centrum,
  // „custom” własne miejsce. Pierwszy punkt domyślnie od noclegu, a bez noclegu od centrum.
  function originOf(items, i, c){
    const ctx=ctxOf(c), x=items[i]; let f=x?.from||(i>0?'prev':'');
    if(f==='prev' && i===0) f='';
    // Start dnia wybrany w „Planie dnia” (nocleg, centrum albo własne miejsce) dla pierwszego punktu bez własnego startu.
    if(!f && has(ctx.first)) return {...ctx.first, kind:ctx.first.kind||'custom'};
    if(!f) f=ctx.home?'home':'centre';
    if(f==='prev') return has(items[i-1])?{lat:+items[i-1].lat, lon:+items[i-1].lon, label:items[i-1].name, kind:'prev'}:null;
    if(f==='custom' && x.fromLat!=null) return {lat:+x.fromLat, lon:+x.fromLon, label:x.fromName||'', kind:'custom'};
    if(f==='home' && has(ctx.home)) return {...ctx.home, kind:'home'};
    return has(ctx.centre)?{...ctx.centre, kind:'centre'}:has(ctx.home)?{...ctx.home, kind:'home'}:null;
  }
  // Odległość do każdego punktu od jego punktu startu; null, gdy któregoś położenia nie znamy.
  function legs(items, c){ return items.map((x,i)=>{ const o=originOf(items,i,c), r=routed(c,i); return r?+r.km:has(o)&&has(x)?km(o,x):null; }); }
  // Czas dojścia/dojazdu do punktu i: z prawdziwej trasy, a bez niej szacunek z odległości.
  // Pieszo za daleko (trasa chodnikami też): dojazd komunikacją, nie wielogodzinny marsz.
  function legMins(items, c){ const L=legs(items,c), m=modeOf(c); return L.map((d,i)=>{ const r=routed(c,i); return r&&!(m==='walk'&&!r.ferry&&tooFar(d))?Math.round(+r.minutes):d!=null?moveMin(d,m):null; }); }
  function totals(items, c){
    const L=legs(items, c), M=legMins(items, c), known=L.filter(x=>x!=null), sum=known.reduce((s,x)=>s+x,0), walk=M.reduce((s,d)=>s+(d||0),0), visit=items.reduce((s,x)=>s+visitMin(x),0);
    const isRouted=known.length>0 && L.every((d,i)=>d==null||!!routed(c,i));
    return {km:sum, walkMin:known.length?walk:0, moveMin:known.length?walk:0, mins:M, mode:modeOf(c), routed:isRouted, visitMin:visit, totalMin:walk+visit, legs:L, origins:items.map((x,i)=>originOf(items,i,c)), missing:items.filter(x=>!has(x)).length, fromStart:items.length&&L[0]!=null?L[0]:null};
  }
  const clock=m=>{ m=Math.round(m); return `${String(Math.floor(m/60)%24).padStart(2,'0')}:${String(m%60).padStart(2,'0')}${m>=1440?' (+1)':''}`; };
  // Godziny dnia: dojście, zwiedzanie, kolejne dojście… od godziny startu („09:00”).
  function schedule(items, c, start='09:00'){
    const [h,m]=String(start).split(':').map(Number); let t=(h||0)*60+(m||0); const M=legMins(items,c);
    return items.map((x,i)=>{ t+=M[i]||0; const arrive=t; t+=visitMin(x); return {arrive:clock(arrive), leave:clock(t), walk:M[i]||0, visit:visitMin(x)}; });
  }
  // Propozycja trasy na zadany czas: najwięcej znanych i różnych miejsc, które zmieszczą się w czasie (zwiedzanie +
  // dojścia pieszo). Zachłannie: miejsce o najlepszym stosunku wartości (popularność, a za każde kolejne miejsce tego
  // samego rodzaju mniej) do dodanego czasu (zwiedzanie + najtańsze wstawienie w trasę), potem najkrótsza kolejność.
  function suggest(attractions, {ctx, budget=240, max=10, have=[]}={}){
    const c=ctxOf(ctx), mode=modeOf(c), start=has(c.first)?c.first:c.home||c.centre, pool=(attractions||[]).filter(has).filter(a=>!have.includes(a.id)).slice().sort((a,b)=>(b.views||0)-(a.views||0)).slice(0,40);
    const value=(a,kinds)=>Math.log10((a.views||0)+10)*(a.listed?1.3:1)*Math.pow(.55, kinds[a.kind]||0);
    const pathMin=list=>list.reduce((s,x,i)=>{ const o=i?list[i-1]:start; return s+(has(o)?moveMin(km(o,x),mode):0); },0)+list.reduce((s,x)=>s+visitMin(x),0);
    let tour=[]; const kinds={};
    while(tour.length<max){
      let best=null;
      for(const a of pool){ if(tour.includes(a)) continue;
        for(let k=0;k<=tour.length;k++){ const next=[...tour.slice(0,k), a, ...tour.slice(k)], cost=pathMin(next);
          if(cost>budget) continue;
          const r=value(a,kinds)/Math.max(1, cost-pathMin(tour));
          if(!best||r>best.r) best={r, next, a}; } }
      if(!best) break;
      tour=best.next; kinds[best.a.kind]=(kinds[best.a.kind]||0)+1;
    }
    return shortest(tour, start).map(a=>({...a, min:visitMin(a)}));
  }
  const pathKm=(list, start)=>list.reduce((s,x,i)=>s+(i?km(list[i-1],x):has(start)?km(start,x):0),0);

  // Najkrótsza kolejność (z noclegu albo od pierwszego punktu): najbliższy sąsiad, potem poprawki 2-opt.
  // Punkty bez współrzędnych zostają na końcu w swojej kolejności.
  function shortest(items, start){
    const geo=items.filter(has), rest=items.filter(x=>!has(x));
    if(geo.length<3 && !(has(start)&&geo.length===2)) return items.slice();
    const left=geo.slice(), out=[];
    let at=has(start)?start:left.shift();
    if(!has(start)) out.push(at);
    while(left.length){ let bi=0, bd=Infinity; left.forEach((x,i)=>{ const d=km(at,x); if(d<bd){ bd=d; bi=i; } }); at=left.splice(bi,1)[0]; out.push(at); }
    let best=out, bestKm=pathKm(out, start), better=true, guard=0;
    while(better && guard++<50){
      better=false;
      for(let i=has(start)?0:1; i<best.length-1; i++) for(let j=i+1; j<best.length; j++){
        const next=[...best.slice(0,i), ...best.slice(i,j+1).reverse(), ...best.slice(j+1)], k=pathKm(next, start);
        if(k<bestKm-1e-9){ best=next; bestKm=k; better=true; }
      }
    }
    return [...best, ...rest];
  }
  const ll=p=>`${(+p.lat).toFixed(5)},${(+p.lon).toFixed(5)}`;
  // Trasa piesza w Google Maps od startu przez punkty planu do końca dnia (Google przyjmuje do 9 punktów pośrednich).
  function mapsUrl(items, c){
    const pts=items.filter(has).map(x=>`${(+x.lat).toFixed(5)},${(+x.lon).toFixed(5)}`), start=items.length?originOf(items,0,c):null;
    const end=pts.length?ctxOf(c)?.last:null, all=[...(has(start)?[ll(start)]:[]), ...pts, ...(has(end)?[ll(end)]:[])];
    if(all.length<2) return '';
    const mid=all.slice(1,-1).slice(0,9);
    return 'https://www.google.com/maps/dir/?'+new URLSearchParams({api:'1', origin:all[0], destination:all[all.length-1], ...(mid.length?{waypoints:mid.join('|')}:{}), travelmode:modeOf(c)==='car'?'driving':'walking'}).toString();
  }

  // Wskazówki Google Maps od punktu do punktu (pieszo, autem albo komunikacją - np. łódź na wyspę).
  function gmapsDir(a, b, mode='walk'){ return has(a)&&has(b)?'https://www.google.com/maps/dir/?'+new URLSearchParams({api:'1', origin:ll(a), destination:ll(b), travelmode:mode==='car'?'driving':mode==='transit'?'transit':'walking'}).toString():''; }
  const KIND=[['','Wszystkie','All','star'],['area','Dzielnice i okolice','Areas','map-location-dot'],['museum','Muzea','Museums','building-columns'],['sacral','Kościoły i świątynie','Churches','church'],['castle','Zamki i pałace','Castles and palaces','chess-rook'],['monument','Pomniki','Monuments','monument'],['park','Parki i natura','Parks and nature','tree'],['square','Place i stare miasto','Squares','map'],['building','Budowle','Buildings','archway'],['heritage','Zabytki','Heritage','landmark'],['sight','Inne','Other','location-dot']];
  const KIND_ICON=Object.fromEntries(KIND.map(([k,,,i])=>[k,i]));

  const kindLabel=(k,t=PL)=>{ const x=KIND.find(([kk])=>kk===k&&k); return x?t(x[1],x[2]):''; };
  const plural=(n,t)=>t(`${n} ${n===1?'miejsce':n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?'miejsca':'miejsc'}`,`${n} ${n===1?'place':'places'}`);

  // Nagłówek okna: nazwa miasta (z Wikipedii, bez lotniska), kraj i liczba mieszkańców, przycisk „O mieście”.
  function headHtml(name, info, t=PL){
    const f=info?.found?info.facts||{}:{};
    const sub=[f.country, f.population?`${Number(f.population.value).toLocaleString(t('pl-PL','en-GB'))} ${t('mieszk.','people')}`:''].filter(Boolean).join(' · ');
    return `<div class="xa-head"><div><h4>${esc(name)}</h4>${sub?`<small>${esc(sub)}</small>`:''}</div>${info?.found?`<button type="button" class="btn-ghost" data-xa-about><i class="fa-solid fa-circle-info" aria-hidden="true"></i> ${esc(t('O mieście','About the city'))}</button>`:''}</div>`;
  }
  // Zakładki: Atrakcje · Mój plan · Zapytaj · Dojazdy.
  function tabsHtml(tab, {attr=0, plan=0, ask=false}={}, t=PL){
    const tabs=[['attr',t('Atrakcje','Sights'),attr],['plan',t('Mój plan','My plan'),plan],...(ask?[['ask',t('Zapytaj','Ask'),0]]:[]),['more',t('Dojazdy','Getting around'),0]];
    return `<div class="xa-tabs" role="tablist">${tabs.map(([k,l,n])=>`<button type="button" role="tab" class="xa-tab${k===tab?' on':''}" aria-selected="${k===tab}" data-xa-tab="${k}">${esc(l)}${n?` <span class="xa-count">${n}</span>`:''}</button>`).join('')}</div>`;
  }

  // Położenie miejsca: dzielnica (Wikidata) i odległość od centrum miasta.
  // from: nocleg ({lat, lon}) - gdy jest znany, odległość liczymy od niego („od noclegu”), inaczej od centrum.
  function whereHtml(a, centre, t=PL, from=null){
    const base=has(from)?from:centre, d=has(a)&&has(base)?km(base,a):null;
    const far=d==null?'':has(from)?(d<0.3?t('przy noclegu','by your stay'):`${fmtKm(d,t)} ${t('od noclegu','from your stay')}`):(d<0.3?t('w centrum','in the centre'):`${fmtKm(d,t)} ${t('od centrum','from the centre')}`);
    const bits=[a.area, far].filter(Boolean);
    return bits.length?`<small class="xa-where"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc(bits.join(' · '))}</small>`:'';
  }

  // Lista atrakcji: jeden wiersz na miejsce (miniatura, nazwa, krótki opis) i przycisk „Dodaj do planu”.
  // Kliknięcie wiersza otwiera okno ze szczegółami.
  function attrListHtml({data, kind='', limit=20, inPlan=new Set(), edit=true, err='', t=PL, pick=false, all:canAll=false, badges=false, from=null}={}){
    const centre=has(data?.centre)?data.centre:null;
    if(err) return `<div class="empty-note">${esc(err)} <button type="button" class="btn-ghost" data-xp-retry>${esc(t('Spróbuj ponownie','Try again'))}</button></div>`;
    if(!data) return `<div class="empty-note" role="status">${esc(t('Szukam atrakcji w Wikipedii…','Looking for attractions on Wikipedia…'))}</div>`;
    const all=data.attractions||[];
    if(!all.length) return `<div class="empty-note">${esc(t('Wikipedia nie opisuje tu atrakcji z położeniem na mapie.','Wikipedia lists no attractions with a map position here.'))}</div>`;
    const there=new Set(all.map(a=>a.kind)), list=all.filter(a=>!kind||a.kind===kind);
    const chips=there.size>2?`<div class="xa-kinds" role="group" aria-label="${esc(t('Rodzaj','Kind'))}">${KIND.filter(([k])=>!k||there.has(k)).map(([k,pl,en])=>`<button type="button" class="xa-kind${k===kind?' on':''}" data-xp-kind="${k}" aria-pressed="${k===kind}">${esc(t(pl,en))}</button>`).join('')}</div>`:'';
    // Okolica: kolejność z Wikipedii to popularność - pierwsze 5 to „Obowiązkowe”, kolejne 10 „Polecane”.
    const rank=new Map(all.map((a,i)=>[a.id,i])), badge=a=>{ if(!badges) return ''; const r=rank.get(a.id); return r<5?`<span class="xa-badge must"><i class="fa-solid fa-star" aria-hidden="true"></i> ${esc(t('Obowiązkowe','Must-see'))}</span>`:r<15?`<span class="xa-badge rec"><i class="fa-solid fa-thumbs-up" aria-hidden="true"></i> ${esc(t('Polecane','Recommended'))}</span>`:''; };
    const rows=list.slice(0,limit).map(a=>{ const inp=inPlan.has(a.id), sub=a.description||String(a.extract||'').split('. ')[0], loc=whereHtml(a, centre, t, from);
      return `<li class="xa-row"><button type="button" class="xa-open" data-xa-open="${esc(a.id)}" aria-haspopup="dialog">${a.image?`<img src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<span class="xa-ic"><i class="fa-solid fa-${KIND_ICON[a.kind]||'landmark'}" aria-hidden="true"></i></span>`}<span class="xa-tx">${badge(a)}<b>${esc(a.title)}</b>${sub?`<small>${esc(sub)}</small>`:''}${loc}</span></button>
        ${edit?(inp?`<button type="button" class="xa-add on" data-xp-unadd="${esc(a.id)}" aria-pressed="true" aria-label="${esc(t(`Usuń z planu: ${a.title}`,`Remove from plan: ${a.title}`))}"><i class="fa-solid fa-check" aria-hidden="true"></i><span> ${esc(pick?t('Wybrane','Chosen'):t('W planie','In plan'))}</span></button>`:`<button type="button" class="xa-add${pick?' pick':''}" data-xp-add="${esc(a.id)}" aria-label="${esc(t(`Dodaj do planu: ${a.title}`,`Add to plan: ${a.title}`))}"><i class="fa-solid fa-plus" aria-hidden="true"></i><span> ${esc(pick?t('Wybierz','Choose'):t('Dodaj do planu','Add to plan'))}</span></button>`):''}</li>`; }).join('');
    const left=list.slice(0,limit).filter(a=>!inPlan.has(a.id)).length;
    const pickAll=!pick||!edit?'':canAll?(left?`<div class="xa-pickall"><button type="button" class="btn-ghost" data-xp-addall><i class="fa-solid fa-check-double" aria-hidden="true"></i> ${esc(t(`Zbierz wszystkie (${left})`,`Collect all (${left})`))}</button></div>`:'')
      :`<div class="xa-pickall"><span>${esc(t('Wybierz miejsca, które chcesz zobaczyć - trafią do wybranych.','Choose the places you want to see - they join your chosen places.'))}</span></div>`;
    const rest=list.length-limit;
    return `${chips}${pickAll}<ol class="xa-list">${rows}</ol>${rest>0?`<button type="button" class="btn-ghost xa-more" data-xp-more>${esc(t(`Pokaż więcej (${rest})`,`Show more (${rest})`))}</button>`:''}
      <small class="cs-src xa-src">${esc(t('Atrakcje z artykułu o mieście i okolicznych artykułów Wikipedii (CC BY-SA 4.0); rodzaje: Wikidata (CC0).','Attractions from the city article and nearby Wikipedia articles (CC BY-SA 4.0); kinds: Wikidata (CC0).'))}</small>`;
  }

  /* Okolica + propozycje: okno „Zapytaj” (okrągły przycisk w prawym dolnym rogu) dopisuje do listy miejsca spoza
     Wikipedii (lokalne jedzenie, widoki, mniej znane). Każde można wybrać i odznaczyć tak jak atrakcję z Wikipedii. */
  function aiMoreHtml({state=null, chosen=new Set(), edit=true, ask=false, t=PL}={}){
    if(!state?.busy && !state?.list?.length && !state?.err) return '';
    const btn=state?.busy?`<p class="xa-aibusy" role="status"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${esc(t('Szukam kolejnych miejsc…','Looking for more places…'))}</p>`:'';
    const rows=(state?.list||[]).map((p,i)=>{ const on=chosen.has(String(p.name).toLowerCase());
      return `<li class="xa-row xa-airow"><span class="xa-open"${p.why?` role="button" tabindex="0" data-xa-aiopen aria-expanded="false" title="${esc(t('Pokaż cały opis','Show the whole description'))}"`:''}><span class="xa-ic xa-ic-ai"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i></span><span class="xa-tx"><span class="xa-badge ai"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${esc(t('Propozycja','Suggested'))}</span><b>${esc(p.name)}</b>${p.why?`<small>${esc(p.why)}</small>`:''}</span></span>${edit?(on?`<button type="button" class="xa-add on" data-xp-ai-unpick="${i}" aria-pressed="true" aria-label="${esc(t(`Usuń z wybranych: ${p.name}`,`Remove from chosen: ${p.name}`))}"><i class="fa-solid fa-check" aria-hidden="true"></i><span> ${esc(t('Wybrane','Chosen'))}</span></button>`:`<button type="button" class="xa-add" data-xp-ai-pick="${i}" aria-label="${esc(t(`Wybierz: ${p.name}`,`Choose: ${p.name}`))}"><i class="fa-solid fa-plus" aria-hidden="true"></i><span> ${esc(t('Wybierz','Choose'))}</span></button>`):''}</li>`; }).join('');
    return `<section class="xa-aisec" id="xpAiMore" aria-label="${esc(t('Propozycje AI','AI picks'))}">${rows?`<ol class="xa-list">${rows}</ol>`:''}${state?.err?`<p class="empty-note ai-err" role="alert">${esc(state.err)}</p>`:''}${btn}${rows?`<small class="ai-foot">${esc(t('Propozycje AI na podstawie wiedzy o mieście - godziny otwarcia sprawdź przed wyjściem.','AI picks from what it knows about the city - check opening hours before you go.'))}</small>`:''}</section>`;
  }
  // Przełącznik listy atrakcji: w mieście albo w całym kraju (wycieczki jednodniowe).
  function scopeHtml(scope, country, t=PL){
    const b=(k,label,icon)=>`<button type="button" class="xa-scope-b${k===scope?' on':''}" data-xp-scope="${k}" aria-pressed="${k===scope}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i> ${esc(label)}</button>`;
    return `<div class="xa-scope" role="group" aria-label="${esc(t('Zakres atrakcji','Attractions scope'))}">${b('city',t('Najciekawsze','Highlights'),'city')}${b('near',t('W okolicy','Nearby'),'location-crosshairs')}${b('country',country?t(`W całym kraju: ${country}`,`All of ${country}`):t('W całym kraju','Whole country'),'flag')}</div>`;
  }
  const RANGES=[[0,'Wszystkie','All'],[50,'do 50 km','up to 50 km'],[150,'do 150 km','up to 150 km'],[300,'do 300 km','up to 300 km']];
  // Atrakcje całego kraju: najbardziej znane (UNESCO, parki narodowe, atrakcje turystyczne), każda z odległością od
  // centrum miasta, z przyciskiem „Wycieczka jednodniowa” i „Dodaj do planu”.
  function countryListHtml({data, maxKm=0, limit=30, inPlan=new Set(), trips=new Set(), edit=true, err='', city='', t=PL}={}){
    if(err) return `<div class="empty-note">${esc(err)} <button type="button" class="btn-ghost" data-xp-country-retry>${esc(t('Spróbuj ponownie','Try again'))}</button></div>`;
    if(!data) return `<div class="empty-note" role="status">${esc(t('Szukam atrakcji w całym kraju…','Looking for attractions across the country…'))}</div>`;
    const all=data.attractions||[], list=all.filter(a=>!maxKm||a.km<=maxKm);
    if(!all.length) return `<div class="empty-note">${esc(t('Wikidata nie zna atrakcji w tym kraju.','Wikidata lists no attractions in this country.'))}</div>`;
    const chips=`<div class="xa-kinds" role="group" aria-label="${esc(t('Odległość od miasta','Distance from the city'))}">${RANGES.map(([k,pl,en])=>`<button type="button" class="xa-kind${k===maxKm?' on':''}" data-xp-maxkm="${k}" aria-pressed="${k===maxKm}">${esc(t(pl,en))}</button>`).join('')}</div>`;
    const rows=list.slice(0,limit).map(a=>{ const inp=inPlan.has(a.id), trip=trips.has(a.id);
      return `<li class="xa-row"><button type="button" class="xa-open" data-xa-open="${esc(a.id)}" aria-haspopup="dialog">${a.image?`<img src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<span class="xa-ic"><i class="fa-solid fa-${KIND_ICON[a.kind]||'landmark'}" aria-hidden="true"></i></span>`}<span class="xa-tx"><b>${esc(a.title)}</b>${a.description?`<small>${esc(a.description)}</small>`:''}<small class="xa-where"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc(`${fmtKm(a.km,t)} ${t(`od centrum: ${city}`,`from ${city} centre`)}`)}</small></span></button>
        ${edit?`<span class="xa-row-act">${trip?`<span class="xp-in"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('Wycieczka','Day trip'))}</span>`:`<button type="button" class="xa-add" data-xp-daytrip="${esc(a.id)}" aria-label="${esc(t(`Wycieczka jednodniowa: ${a.title}`,`Day trip: ${a.title}`))}"><i class="fa-solid fa-route" aria-hidden="true"></i><span> ${esc(t('Wycieczka','Day trip'))}</span></button>`}${inp?'':`<button type="button" class="xa-icon" data-xp-add="${esc(a.id)}" aria-label="${esc(t(`Dodaj do planu: ${a.title}`,`Add to plan: ${a.title}`))}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>`}</span>`:''}</li>`; }).join('');
    const rest=list.length-limit;
    return `${chips}${list.length?`<ol class="xa-list">${rows}</ol>`:`<div class="empty-note">${esc(t('W tej odległości nic nie ma. Wybierz większą.','Nothing this close. Pick a larger range.'))}</div>`}${rest>0?`<button type="button" class="btn-ghost xa-more" data-xp-country-more>${esc(t(`Pokaż więcej (${rest})`,`Show more (${rest})`))}</button>`:''}
      <small class="cs-src xa-src">${esc(t('Najbardziej znane miejsca kraju (UNESCO, parki narodowe, atrakcje turystyczne): Wikidata (CC0), opisy: Wikipedia. Odległość w linii prostej.','Best-known places in the country (UNESCO, national parks, tourist attractions): Wikidata (CC0), text: Wikipedia. Straight-line distance.'))}</small>`;
  }
  // Wycieczka jednodniowa: nagłówek z odległością od miasta podróży i przyciskiem usunięcia.
  function dayTripHtml({name='', base='', km:d=null, day='', days=[], edit=true, t=PL}={}){
    const opts=days.map(x=>`<option value="${esc(x.value)}" ${x.value===day?'selected':''}>${esc(x.label)}</option>`).join('');
    return `<div class="xa-daytrip"><p><i class="fa-solid fa-route" aria-hidden="true"></i> ${esc(t(`Wycieczka jednodniowa: ${name}`,`Day trip: ${name}`))}${d!=null?` · ${esc(t(`${fmtKm(d,t)} od: ${base}`,`${fmtKm(d,t)} from ${base}`))}`:''}</p>
      ${edit?`<div class="xa-addform-btns">${days.length?`<label class="xa-day"><span>${esc(t('Dzień','Day'))}</span><select data-xp-day>${opts}</select></label>`:''}<button type="button" class="btn-ghost" data-xp-daytrip-remove><i class="fa-regular fa-trash-can" aria-hidden="true"></i> ${esc(t('Usuń wycieczkę','Remove day trip'))}</button></div>`:''}</div>`;
  }
  // Formularz: inne miasto jako wycieczka jednodniowa.
  function dayTripFormHtml({open=false, t=PL}={}){
    return open?`<form class="xa-addform" data-xp-daytrip-form autocomplete="off"><label class="cp-field"><span>${esc(t('Miasto lub miejsce na jeden dzień','City or place for one day'))}</span><input id="xpTripName" name="name" required maxlength="120" placeholder="${esc(t('np. Florencja, Pompeje','e.g. Florence, Pompeii'))}"></label><span class="xa-addform-btns"><button type="submit" class="btn-grad"><i class="fa-solid fa-route" aria-hidden="true"></i> ${esc(t('Dodaj wycieczkę','Add day trip'))}</button><button type="button" class="btn-ghost" data-xp-daytrip-cancel>${esc(t('Anuluj','Cancel'))}</button></span></form>`
      :`<button type="button" class="btn-ghost xa-own" data-xp-daytrip-open><i class="fa-solid fa-route" aria-hidden="true"></i> ${esc(t('Dodaj wycieczkę do innego miasta','Add a day trip to another city'))}</button>`;
  }

  // Okno ze szczegółami atrakcji albo punktu planu: zdjęcie, opis, odległość, dodaj/usuń, dojazd, Wikipedia.
  function detailHtml(a, {inPlan=false, edit=true, fromKm=null, fromLabel='', centre=null, inside=[], t=PL}={}){
    const meta=[kindLabel(a.kind,t), a.description, `${t('zwiedzanie ok.','visit about')} ${fmtMin(visitMin(a),t)}`].filter(Boolean);
    const where=[a.area, has(a)&&has(centre)?`${fmtKm(km(centre,a),t)} ${t('od centrum','from the centre')}`:'', fromKm!=null&&fromLabel?`${fmtKm(fromKm,t)} ${t('od','from')} ${fromLabel}`:''].filter(Boolean);
    const id=a.id||'', plan=a.planId||'';
    return `<div class="xa-detail">${a.image?`<img class="xa-detail-img" src="${esc(a.image)}" alt="" referrerpolicy="no-referrer">`:''}
      ${meta.length?`<p class="xa-detail-meta">${meta.map(esc).join(' · ')}</p>`:''}
      ${where.length?`<p class="xa-where xa-detail-where"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc(where.join(' · '))}</p>`:''}
      ${has(a)?`<div class="xa-minimap" data-xa-minimap data-lat="${(+a.lat).toFixed(5)}" data-lon="${(+a.lon).toFixed(5)}" role="img" aria-label="${esc(t(`Mapa: ${a.title}`,`Map: ${a.title}`))}"></div>`:''}
      ${a.extract?`<p class="xa-detail-tx">${esc(a.extract)}</p>`:a.note?`<p class="xa-detail-tx">${esc(a.note)}</p>`:''}
      ${inside.length?`<div class="xa-inside"><h5>${esc(t(`Do zobaczenia tutaj (${inside.length})`,`To see here (${inside.length})`))}</h5><ul>${inside.slice(0,30).map(x=>`<li><button type="button" class="xa-inside-open" data-xa-m="open" data-id="${esc(x.id)}"><i class="fa-solid fa-${KIND_ICON[x.kind]||'landmark'}" aria-hidden="true"></i> ${esc(x.title)}</button>${edit?(x.inPlan?`<span class="xp-in"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('W planie','In plan'))}</span>`:`<button type="button" class="btn-ghost" data-xa-m="addin" data-id="${esc(x.id)}" aria-label="${esc(t(`Dodaj do planu: ${x.title}`,`Add to plan: ${x.title}`))}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>`):''}</li>`).join('')}</ul></div>`:''}
      ${a.lat==null?`<p class="xp-nogeo">${esc(t('Bez położenia na mapie: nie liczymy do niego odległości.','No map position: no distance is counted to it.'))}</p>`:''}
      <div class="xa-detail-act">${edit?(inPlan?`<button type="button" class="btn-ghost" data-xa-m="remove" data-id="${esc(id)}" data-plan="${esc(plan)}"><i class="fa-regular fa-trash-can" aria-hidden="true"></i> ${esc(t('Usuń z planu','Remove from plan'))}</button>`:`<button type="button" class="btn-grad" data-xa-m="add" data-id="${esc(id)}"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj do planu','Add to plan'))}</button>`):''}
        ${a.lat!=null?`<button type="button" class="btn-ghost" data-xa-m="route" data-id="${esc(id)}" data-plan="${esc(plan)}"><i class="fa-solid fa-route" aria-hidden="true"></i> ${esc(t('Dojazd','Get there'))}</button><a class="btn-ghost" href="https://www.google.com/maps/search/?api=1&amp;query=${(+a.lat).toFixed(5)},${(+a.lon).toFixed(5)}" target="_blank" rel="noopener"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i> ${esc(t('Mapa','Map'))}</a>`:''}
        ${a.url?`<a class="btn-ghost" href="${esc(a.url)}" target="_blank" rel="noopener"><i class="fa-brands fa-wikipedia-w" aria-hidden="true"></i> Wikipedia</a>`:''}</div>
      ${a.url?`<small class="cs-src">${esc(t('Opis i zdjęcie: Wikipedia, CC BY-SA 4.0.','Text and picture: Wikipedia, CC BY-SA 4.0.'))}</small>`:''}</div>`;
  }

  const ORIGIN=[['prev','Poprzedni punkt','Previous stop'],['home','Nocleg','Your stay'],['centre','Centrum','City centre'],['custom','Inne miejsce…','Another place…']];
  const MINS=[15,30,45,60,90,120,180,240];
  // Linia dojścia przed punktem: skąd (wybór), odległość i czas pieszo.
  function legHtml(x, i, T, ctx, {edit, t, fromEdit}){
    const o=T.origins[i], d=T.legs[i], cur=x.from||(i>0?'prev':ctx.home?'home':'centre');
    const opts=ORIGIN.filter(([k])=>(k!=='prev'||i>0)&&(k!=='home'||ctx.home));
    const label=o?(o.kind==='prev'?t(`od: ${o.label}`,`from ${o.label}`):o.kind==='home'?t(`od: ${o.label||'nocleg'}`,`from ${o.label||'your stay'}`):o.kind==='centre'?t(`od: ${o.label||'centrum'}`,`from ${o.label||'the centre'}`):t(`od: ${o.label}`,`from ${o.label}`)):'';
    const sel=edit?`<label class="xa-from"><span>${esc(t('Skąd:','From:'))}</span><span class="visually-hidden">${esc(t(` skąd idziesz do: ${x.name}`,` where you start for: ${x.name}`))}</span><select data-xp-from="${esc(x.id)}">${opts.map(([k,pl,en])=>`<option value="${k}" ${k===cur?'selected':''}>${esc(k==='custom'&&cur==='custom'&&x.fromName?x.fromName:t(pl,en))}</option>`).join('')}</select></label>`:'';
    const form=edit&&fromEdit===x.id?`<form class="xa-fromform" data-xp-from-form="${esc(x.id)}" autocomplete="off"><label class="cp-field"><span>${esc(t('Skąd zaczynasz','Where you start'))}</span><input id="xpFromName" name="name" required maxlength="120" placeholder="${esc(t('np. dworzec, kawiarnia, adres','e.g. station, café, address'))}"></label><span class="xa-addform-btns"><button type="submit" class="btn-grad">${esc(t('Ustaw','Set'))}</button><button type="button" class="btn-ghost" data-xp-from-cancel>${esc(t('Anuluj','Cancel'))}</button></span></form>`:'';
    const car=T.mode==='car', far=!car&&!routed(ctx,i)?.ferry&&tooFar(d), est=far||!routed(ctx,i), boat=routed(ctx,i)?.ferry;
    const dist=d!=null?`<i class="fa-solid fa-${boat?'ferry':car?'car-side':far?'bus':'person-walking'}" aria-hidden="true"></i> ${far?esc(t('Za daleko pieszo - dojazd','Too far to walk - ride'))+' · ':''}${est?'≈ ':''}${esc(fmtKm(d,t))} · ${esc(fmtMin(T.mins[i]||0,t))}`:'';
    const gl=gmapsDir(o, x, boat?'transit':T.mode), link=gl?`<a class="xa-gdir" href="${esc(gl)}" target="_blank" rel="noopener" aria-label="${esc(t(`Wskazówki dojazdu w Google Maps: ${x.name}`,`Google Maps directions: ${x.name}`))}"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> ${esc(t('Prowadź','Directions'))}</a>`:'';
    const ferry=boat?`<div class="xa-ferry" role="note"><i class="fa-solid fa-ferry" aria-hidden="true"></i><span><b>${esc(t(`Do: ${x.name} - przez wodę (${fmtKm(+boat.km||0,t)} łodzią lub promem).`,`To ${x.name} - across the water (${fmtKm(+boat.km||0,t)} by boat or ferry).`))}</b> ${esc(t(`Łodzie i promy odpływają z portu${boat.from?` (${boat.from})`:''}; sprawdź godziny rejsów i bilety przed wyjściem - poza sezonem kursują rzadziej albo wcale. Czas rejsu jest szacunkowy, doliczyliśmy go do planu.`,`Boats and ferries leave from the harbour${boat.from?` (${boat.from})`:''}; check departure times and tickets before you go - off-season they run less often or not at all. The crossing time is an estimate and is included in the plan.`))}</span>${gmapsDir(o,x,'transit')?`<a class="btn-ghost" href="${esc(gmapsDir(o,x,'transit'))}" target="_blank" rel="noopener"><i class="fa-solid fa-ship" aria-hidden="true"></i> ${esc(t('Połączenia w Google Maps','Connections in Google Maps'))}</a>`:''}</div>`:'';
    return `<li class="xa-leg">${sel||(label?`<span>${esc(label)}</span>`:'')}${dist?`<span class="xa-leg-d">${dist}</span>`:''}${link}${form}${ferry}</li>`;
  }
  // Mój plan: punkty po kolei, przed każdym skąd idziemy i ile; godziny dnia, czas zwiedzania i suma.
  function planHtml({items=[], ctx=null, start=null, edit=true, t=PL, adding=false, startTime='09:00', fromEdit='', sugg=null, trip=null, day=null, others=[], mapFull=false, google=null, head:dayHead='', timeline='', editing=false, photos=false, next='', compact=false, pick=''}={}){
    const C=ctx?ctxOf(ctx):ctxOf(start), T=totals(items, C), n=items.length, S=schedule(items, C, startTime);
    const minSel=x=>edit?`<label class="xa-min"><span class="visually-hidden">${esc(t(`Czas zwiedzania: ${x.name}`,`Visit time: ${x.name}`))}</span><select data-xp-min="${esc(x.id)}">${[...new Set([...MINS, visitMin(x)])].sort((a,b)=>a-b).map(m=>`<option value="${m}" ${m===visitMin(x)?'selected':''}>${esc(fmtMin(m,t))}</option>`).join('')}</select></label>`:`<span>${esc(fmtMin(visitMin(x),t))}</span>`;
    const rows=items.map((x,i)=>`${legHtml(x,i,T,C,{edit,t,fromEdit})}
      <li class="xa-item${x.manual?' manual':''}"><span class="xa-num" aria-hidden="true">${i+1}</span>
        <span class="xa-item-main"><button type="button" class="xa-item-tx" data-xa-plan="${esc(x.id)}" aria-haspopup="dialog"><b>${esc(x.name)}</b>${x.note?`<small>${esc(x.note)}</small>`:''}${!has(x)?`<small class="xp-nogeo">${esc(t('bez położenia na mapie','no map position'))}</small>`:''}</button>
          <span class="xa-time"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${S[i].arrive}–${S[i].leave} ${minSel(x)}</span></span>
        ${photos?`<button type="button" class="xa-icon xa-cam" data-xp-photo="${esc(x.id)}" data-xp-photo-name="${esc(x.name)}" aria-label="${esc(t(`Zrób zdjęcie: ${x.name}`,`Take a photo: ${x.name}`))}" title="${esc(t('Zdjęcie w tym miejscu','Photo at this place'))}"><i class="fa-solid fa-camera" aria-hidden="true"></i><span class="cam-n" data-photo-n="${esc(x.id)}" hidden></span></button>`:''}
        ${edit?`<span class="xa-item-act">${n>1?`<button type="button" class="xa-icon" data-xp-move="${esc(x.id)}" data-dir="-1" ${i===0?'disabled':''} aria-label="${esc(t(`Przesuń wyżej: ${x.name}`,`Move up: ${x.name}`))}"><i class="fa-solid fa-arrow-up" aria-hidden="true"></i></button><button type="button" class="xa-icon" data-xp-move="${esc(x.id)}" data-dir="1" ${i===n-1?'disabled':''} aria-label="${esc(t(`Przesuń niżej: ${x.name}`,`Move down: ${x.name}`))}"><i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button>`:''}<button type="button" class="xa-icon" data-xp-remove="${esc(x.id)}" aria-label="${esc(t(`Usuń z planu: ${x.name}`,`Remove from plan: ${x.name}`))}"><i class="fa-regular fa-trash-can" aria-hidden="true"></i></button></span>`:''}</li>`).join('');
    const url=mapsUrl(items,C);
    const sum=n?`<div class="xa-total" role="status"><span><i class="fa-regular fa-hourglass-half" aria-hidden="true"></i> ${esc(t('Cały plan','Whole plan'))}: <b>${esc(fmtMin(T.totalMin,t))}</b> (${esc(t('zwiedzanie','visits'))} ${esc(fmtMin(T.visitMin,t))}${T.walkMin?` + ${esc(T.mode==='car'?t('dojazdy','driving'):t('dojścia','walking'))} ${esc(fmtMin(T.walkMin,t))}, ${esc(fmtKm(T.km,t))}`:''}) · ${esc(t('koniec ok.','ends about'))} ${n?S[n-1].leave:''}</span>
      <span class="xa-total-act">${edit&&items.filter(has).length>=3?`<button type="button" class="btn-ghost" data-xp-shortest><i class="fa-solid fa-shuffle" aria-hidden="true"></i> ${esc(t('Ułóż najkrócej','Shortest order'))}</button>`:''}${url?`<a class="btn-ghost" href="${esc(url)}" target="_blank" rel="noopener"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> ${esc(t('Trasa w Google Maps','Route in Google Maps'))}</a>`:''}</span></div>
      <small class="xa-note">${esc(T.routed?(T.mode==='car'?t('Odległości i czasy po drogach (bez korków i szukania parkingu). Czas zwiedzania możesz zmienić przy każdym punkcie.','Distances and times along roads (without traffic or parking). Change the visit time at each stop.'):t('Odległości i czasy po chodnikach i ścieżkach. Czas zwiedzania możesz zmienić przy każdym punkcie.','Distances and times along footpaths. Change the visit time at each stop.')):t('Szukamy trasy po drogach… Do tego czasu odległości są szacunkowe (≈).','Finding the route along streets… Until then distances are estimates (≈).'))}</small>`:'';
    const time=!day&&edit&&n?`<label class="xa-start"><span>${esc(t('Start o','Start at'))}</span><input type="time" data-xp-time value="${esc(startTime)}" step="900"></label>`:'';
    const head=`${time}${n&&items.some(has)?mapHtml({items, C, T, others, full:mapFull, t, google}):''}`;
    const form=edit?(adding?`<form class="xa-addform" data-xp-add-form autocomplete="off"><label class="cp-field"><span>${esc(t('Miejsce lub adres','Place or address'))}</span><input id="xpAddName" name="name" required maxlength="120" placeholder="${esc(t('np. kawiarnia albo ulica i numer','e.g. a café or a street address'))}"></label>
        <label class="cp-field"><span>${esc(t('Notatka (opcjonalnie)','Note (optional)'))}</span><input name="note" maxlength="160" placeholder="${esc(t('np. obiad, bilety kupione','e.g. lunch, tickets bought'))}"></label>
        <span class="xa-addform-btns"><button type="submit" class="btn-grad"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj do planu','Add to plan'))}</button><button type="button" class="btn-ghost" data-xp-add-cancel>${esc(t('Anuluj','Cancel'))}</button></span></form>`
      :`<div class="xa-planbtns"><button type="button" class="btn-ghost xa-own" data-xp-add-open><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj własne miejsce','Add your own place'))}</button>${sugg||day?'':`<button type="button" class="btn-grad" data-xp-sugg-open><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${esc(t('Zaproponuj trasę','Suggest a route'))}</button>`}</div>`):'';
    // „Planuj dni”: wybór dnia, a pod nim same miejsca do dodania (PVP.dayPickHtml) - bez mapy i osi.
    if(pick) return `${dayHtml({...day, startTime, edit, n, mode:modeOf(C), t})}${dayHead}${sugg?suggestHtml(sugg,C,{t,startTime,n}):''}${pick}`;
    // Oś dnia jako główny widok (Plan dni): po lewej oś i edycja punktów, po prawej mapa (na telefonie jedno pod drugim).
    if(timeline) return `${day?dayHtml({...day, startTime, edit, n, mode:modeOf(C), t}):''}${dayHead}${sugg?suggestHtml(sugg,C,{t,startTime,n}):''}<div class="xp-split"><div class="xp-tlcol">${n?timeline:next?'':`<div class="empty-note">${esc(t('Ten dzień nie ma jeszcze miejsc. Dodaj je z wybranych miejsc albo zaplanuj z AI.','This day has no places yet. Add them from your chosen places or plan it with AI.'))}</div>`}${n&&edit&&!editing&&!compact?`<button type="button" class="btn-ghost xp-editbtn" data-ed-open><i class="fa-solid fa-pen" aria-hidden="true"></i> ${esc(next?t(`Zmień kolejność lub usuń (${n})`,`Reorder or remove (${n})`):t(`Edytuj plan dnia (${n})`,`Edit the day plan (${n})`))}</button>`:''}${editing?'':next}${n&&edit&&!editing&&trip?tripHtml(trip,T,t):''}${editing||next?'':form}</div><div class="xp-mapcol">${head}</div></div>`;
    return `${day?dayHtml({...day, startTime, edit, n, mode:modeOf(C), t}):''}${dayHead}${sugg?suggestHtml(sugg,C,{t,startTime,n}):''}${head}${n?`<ol class="xa-plan">${rows}</ol>${sum}${edit&&trip?tripHtml(trip,T,t):''}`:sugg?'':`<div class="empty-note">${esc(t('Plan tego dnia jest pusty. Ustaw start i czas, a potem „Ułóż plan na ten dzień” - albo dodaj miejsca z zakładki „Atrakcje” lub własne.','This day’s plan is empty. Set the start and time, then “Plan this day” - or add places from the Sights tab or your own.'))}</div>`}${form}`;
  }
  // Plan dnia: dni pobytu (każdy z własnym planem), godzina startu, ile czasu na zwiedzanie, pieszo czy autem
  // i „Ułóż plan na ten dzień” (bez miejsc z innych dni).
  const DAY_BUDGETS=[60,120,180,240,300,360,480,600];
  function dayHtml({days=[], day='', counts={}, done=[], budget=240, startTime='09:00', mode='walk', edit=true, n=0, canSuggest=true, t=PL, start=null, compact=false}={}){
    // Wybór dnia (DaySelector): „Dzień 1 / 12 sob.”, zaznaczony dzień granatowy; ptaszek - dzień gotowy, kropka -
    // dzień z miejscami, ale niezatwierdzony. Bez dużych pływających liczników. Do 5 dni naraz, dłuższe przewijane.
    const short=v=>{ const d=new Date(v+'T12:00:00Z'); return Number.isFinite(d.getTime())?`${d.getUTCDate()} ${new Intl.DateTimeFormat(t('pl-PL','en-GB'),{weekday:'short', timeZone:'UTC'}).format(d)}`:v; };
    const chips=days.length>1?`<div class="xa-days ds-days${days.length>5?' many':''}" role="tablist" aria-label="${esc(t('Dzień zwiedzania','Sightseeing day'))}" style="--n:${Math.min(days.length,5)}">${days.map((d,i)=>{ const ok=done.includes(d.value), part=!ok&&counts[d.value]>0;
      return `<button type="button" role="tab" class="xa-dayc${d.value===day?' on':''}" data-xp-dayc="${esc(d.value)}" aria-selected="${d.value===day}" aria-label="${esc(`${t(`Dzień ${i+1}`,`Day ${i+1}`)}, ${d.label}${ok?`, ${t('gotowy','ready')}`:part?`, ${t('plan w toku','plan in progress')}`:''}`)}"><b>${esc(t(`Dzień ${i+1}`,`Day ${i+1}`))}</b><small>${esc(short(d.value))}</small>${ok?'<i class="fa-solid fa-check xa-daydone" aria-hidden="true"></i>':part?'<span class="xa-daypart" aria-hidden="true"></span>':''}</button>`; }).join('')}</div>`:'';
    // Wersja zwięzła (Plan dni): ustawienia są w oknie „Ustawienia dnia”; tu tylko dni, ewentualnie adres startu
    // (gdy go brakuje) i „Dopełnij wolny czas”.
    if(compact){
      /* Start dnia nie wisi już nad planem: brak adresu to jedna linijka „Ustaw start”, a wybór/adres jest w oknie
         na cały ekran (na telefonie) z ✕ i „Anuluj”. */
      const miss=start&&((start.kind==='home'&&!start.hotelKnown)||(start.kind==='custom'&&!start.custom));
      const open=edit&&start&&(start.modal||start.editing);
      const notice=edit&&miss&&!open?`<div class="xa-startneed" role="status"><i class="fa-solid fa-location-crosshairs" aria-hidden="true"></i><span>${esc(start.kind==='home'&&start.address?(start.locating?t(`Szukamy hotelu na mapie: ${start.address}…`,`Finding the hotel on the map: ${start.address}…`):t(`Nie znaleźliśmy na mapie adresu ${start.address}. Do tego czasu liczymy od centrum.`,`We could not find ${start.address} on the map. Until then we count from the centre.`)):start.kind==='home'?(start.hotel?t(`Brakuje adresu: ${start.hotel}. Do tego czasu liczymy od centrum.`,`Address missing: ${start.hotel}. Until then we count from the centre.`):t('Brakuje adresu noclegu. Do tego czasu liczymy od centrum.','Your stay has no address. Until then we count from the centre.')):t('Podaj, skąd zaczynasz dzień.','Tell us where you start the day.'))}</span>${start.kind==='home'&&start.address&&start.locating?'':`<button type="button" class="xa-linkbtn" data-xp-start-open aria-haspopup="dialog">${esc(start.kind==='home'&&start.address?t('Popraw adres','Fix the address'):t('Ustaw start','Set the start'))}</button>`}</div>`:'';
      const asks=start&&(start.editing||miss);
      const modal=open?`<div class="xp-modal mp-sheet mp-full xa-startmodal" role="dialog" aria-modal="true" aria-label="${esc(t('Start dnia','Start of the day'))}"><div class="xp-modal-box"><div class="mp-shead"><h4>${esc(t('Skąd zaczynasz dzień?','Where do you start the day?'))}</h4><button type="button" class="tp-sheet-x" data-xp-start-close aria-label="${esc(t('Anuluj','Cancel'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
        <p class="xa-note">${esc(t('Od tego miejsca liczymy dojście do pierwszego punktu dnia i powrót.','We count the way to the first place of the day and back from here.'))}</p>${startHtml({...start, editing:!!start.editing},t)}
        <div class="ap-foot${asks?' one':''}">${asks?`<button type="button" class="btn-ghost" data-xp-start-close>${esc(t('Anuluj','Cancel'))}</button>`:`<button type="button" class="btn-ghost" data-xp-start-close>${esc(t('Anuluj','Cancel'))}</button><button type="button" class="ds-primary" data-xp-start-close>${esc(t('Gotowe','Done'))}</button>`}</div></div></div>`:'';
      return `<section class="xa-dayplan" aria-label="${esc(t('Plan dnia','Day plan'))}">${chips}</section>${notice}${modal}`;
    }
    const mins=[...new Set([...DAY_BUDGETS, budget])].sort((a,b)=>a-b);
    const form=edit?`<div class="xa-dayform">
        <label class="xa-field"><span>${esc(t('Start o','Start at'))}</span><input type="time" data-xp-time value="${esc(startTime)}" step="900"></label>
        <label class="xa-field"><span>${esc(t('Czas na zwiedzanie','Time for sightseeing'))}</span><select data-xp-daybudget>${mins.map(m=>`<option value="${m}" ${m===budget?'selected':''}>${esc(fmtMin(m,t))}</option>`).join('')}</select></label>
        ${start?startHtml(start,t):''}
        <div class="xa-field"><span>${esc(t('Jak się poruszasz','Getting around'))}</span><div class="xa-seg" role="group" aria-label="${esc(t('Jak się poruszasz','Getting around'))}"><button type="button" data-xp-mode="walk" class="${mode==='walk'?'on':''}" aria-pressed="${mode==='walk'}"><i class="fa-solid fa-person-walking" aria-hidden="true"></i> ${esc(t('Pieszo','Walk'))}</button><button type="button" data-xp-mode="car" class="${mode==='car'?'on':''}" aria-pressed="${mode==='car'}"><i class="fa-solid fa-car-side" aria-hidden="true"></i> ${esc(t('Autem','Car'))}</button></div></div>
        ${canSuggest?`<button type="button" class="btn-grad xa-daygo" data-xp-dayplan><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${esc(n?t('Ułóż plan od nowa','Plan this day again'):t('Ułóż plan na ten dzień','Plan this day'))}</button>`:''}
      </div>`:'';
    return `<section class="xa-dayplan" aria-label="${esc(t('Plan dnia','Day plan'))}">${chips}${form}</section>`;
  }
  // Skąd zaczynasz dzień: nocleg (z adresem; bez położenia - „wskaż hotel”), centrum albo inne miejsce.
  function startHtml({kind='home', hotel='', hotelKnown=false, custom='', editing=false, address='', busy=false, err=''}, t=PL){
    const opts=[['home', hotel?t(`Hotel: ${hotel}`,`Hotel: ${hotel}`):t('Nocleg','Your stay')], ['centre', t('Centrum miasta','City centre')], ['custom', custom||t('Inne miejsce…','Another place…')]];
    const sel=`<label class="xa-field xa-startfrom"><span>${esc(t('Start dnia z','Start the day from'))}</span><select data-xp-daystart>${opts.map(([k,l])=>`<option value="${k}" ${k===kind?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
    const need=kind==='home'&&!hotelKnown, ask=editing||need||(kind==='custom'&&!custom);
    const form=ask?`<form class="xa-startform" data-xp-daystart-form="${kind==='custom'?'custom':'home'}" autocomplete="off"><label class="cp-field"><span>${esc(kind==='custom'?t('Skąd zaczynasz dzień','Where you start the day'):hotel?t(`Gdzie jest ${hotel}? Wpisz adres hotelu`,`Where is ${hotel}? Type the hotel's address`):t('Adres noclegu','Address of your stay'))}</span><input id="xpStartName" name="name" required maxlength="160" value="${esc(kind==='home'&&!hotelKnown?address:'')}" placeholder="${esc(t('np. ulica i numer, miejscowość','e.g. street and number, town'))}"></label>${kind==='home'&&!hotelKnown&&address?`<small class="xa-note">${esc(t('Zapisany adres nie znalazł się na mapie. Popraw go albo wybierz z podpowiedzi - zapamiętamy położenie hotelu na całą podróż.','The saved address was not found on the map. Fix it or pick it from the suggestions - we keep the hotel’s location for the whole trip.'))}</small>`:''}${err?`<p class="xa-starterr" role="alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(err)}</p>`:''}<span class="xa-addform-btns"><button type="submit" class="btn-grad" ${busy?'disabled aria-busy="true"':''}>${busy?`<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${esc(t('Szukamy na mapie…','Finding it on the map…'))}`:esc(t('Ustaw start','Set the start'))}</button></span></form>`:'';
    const fix=kind==='home'&&hotelKnown&&!editing?`<button type="button" class="xa-linkbtn" data-xp-hotel-fix>${esc(t('Hotel w złym miejscu? Popraw adres','Hotel in the wrong place? Fix the address'))}</button>`:'';
    return `<div class="xa-startwrap">${sel}${fix}${form}</div>`;
  }
  // Duża mapa planu: numery punktów, start, trasa po drogach; lista „Moje punkty” (wszystkie dni) i pełny ekran.
  function mapHtml({items, C, T, others=[], full=false, t=PL, google=null}){
    // Widok Google Maps: osadzona trasa Google zamiast naszej mapy (przełącznik Podavo / Google Maps).
    if(google?.view==='google') return `<div class="xa-gm">${google.toggle}<div class="gm-wrap">${google.frame}</div>${google.boat?`<p class="xa-note">${esc(t('Rejs na wyspę Google pokazuje tylko w trybie komunikacji - użyj „Połączenia w Google Maps” przy tym odcinku.','Google shows boat crossings only for public transport - use “Connections in Google Maps” at that stretch.'))}</p>`:''}${mapsUrl(items,C)?`<a class="btn-ghost gm-open" href="${esc(mapsUrl(items,C))}" target="_blank" rel="noopener"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> ${esc(t('Prowadź w aplikacji Google Maps','Navigate in the Google Maps app'))}</a>`:''}</div>`;
    const st=items.length?originOf(items,0,C):null, opt=(v,l)=>`<option value="${esc(v)}">${esc(l)}</option>`;
    const mine=`<optgroup label="${esc(t('Ten dzień','This day'))}">${has(st)?opt('start', `${t('Start','Start')}: ${st.label||''}`):''}${items.map((x,i)=>has(x)?opt(`p${i}`, `${i+1}. ${x.name}`):'').join('')}</optgroup>`;
    const rest=others.map(o=>`<optgroup label="${esc(o.label)}">${o.items.map((x,j)=>has(x)?opt(`o${o.idx}:${j}`, x.name):'').join('')}</optgroup>`).join('');
    // Pełny ekran = okno z paskiem tytułu i X (jak inne okna podróży), nie mapa bez ramki z przyciskiem na dole.
    const mhead=full?`<div class="xa-maphead"><h4 id="xaMapTitle"><i class="fa-solid fa-map" aria-hidden="true"></i> ${esc(t('Mapa trasy','Route map'))}</h4><button type="button" class="xa-mapx" data-xp-mapfull aria-label="${esc(t('Zamknij mapę','Close the map'))}" title="${esc(t('Zamknij','Close'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>`:'';
    return `${google?`<div class="xa-gmbar">${google.toggle}</div>`:''}<div class="xa-mapwrap${full?' full':''}" data-xa-mapwrap${full?' role="dialog" aria-modal="true" aria-labelledby="xaMapTitle"':''}>${mhead}<div class="xa-mapbody"><div class="xa-maptools">
        <label class="xa-mappick" data-pv-sel-anchor><i class="fa-solid fa-location-dot" aria-hidden="true"></i><span class="visually-hidden">${esc(t('Pokaż na mapie','Show on the map'))}</span><select data-xp-mappick><option value="">${esc(t('Moje punkty…','My places…'))}</option>${mine}${rest}</select><i class="fa-solid fa-chevron-down xa-mappick-chev" aria-hidden="true"></i></label>
        ${mapsUrl(items,C)?`<a class="xa-mapbtn xa-mapg" href="${esc(mapsUrl(items,C))}" target="_blank" rel="noopener" aria-label="${esc(t('Cała trasa w Google Maps (nawigacja)','The whole route in Google Maps (navigation)'))}"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i></a>`:''}
        <button type="button" class="xa-mapbtn" data-xp-mapfit aria-label="${esc(t('Pokaż cały plan','Show the whole plan'))}"><i class="fa-solid fa-expand" aria-hidden="true"></i></button>
        ${full?'':`<button type="button" class="xa-mapbtn" data-xp-mapfull aria-pressed="false" aria-label="${esc(t('Mapa w oknie','Map in a window'))}"><i class="fa-solid fa-up-right-and-down-left-from-center" aria-hidden="true"></i></button>`}
      </div><div class="xa-planmap" id="xpPlanMap" role="img" aria-label="${esc(t('Mapa planu z numerami punktów','Plan map with numbered stops'))}"></div>
      <div class="xa-mapsum">${T.walkMin?`<i class="fa-solid fa-${T.mode==='car'?'car-side':'person-walking'}" aria-hidden="true"></i> ${T.routed?'':'≈ '}${esc(fmtKm(T.km,t))} · ${esc(fmtMin(T.walkMin,t))}`:''}</div></div></div>`;
  }
  // Gotowy plan jako etap podróży: wybór dnia, a w przebiegu podróży pojawia się ikona „Zwiedzanie”.
  function tripHtml({inTrip=false, day='', days=[], city=''}, T, t=PL){
    const opts=days.map(d=>`<option value="${esc(d.value)}" ${d.value===day?'selected':''}>${esc(d.label)}</option>`).join('');
    const pick=days.length?`<label class="xa-day"><span>${esc(t('Dzień','Day'))}</span><select data-xp-day>${opts}</select></label>`:'';
    return `<section class="xa-trip${inTrip?' on':''}" aria-label="${esc(t('Zwiedzanie w podróży','Sightseeing in the trip'))}"><p><i class="fa-solid fa-${inTrip?'circle-check':'suitcase-rolling'}" aria-hidden="true"></i> ${esc(inTrip?t(`Zwiedzanie ${city} jest w przebiegu podróży (${fmtMin(T.totalMin,t)}).`,`Sightseeing in ${city} is in your trip (${fmtMin(T.totalMin,t)}).`):t('Plan gotowy? Dodaj go do podróży: pojawi się jako ikona „Zwiedzanie” w przebiegu podróży.','Plan ready? Add it to the trip: it shows as a “Sightseeing” icon in the trip’s stages.'))}</p>
      <div class="xa-addform-btns">${pick}${inTrip?`<button type="button" class="btn-ghost" data-xp-trip="off"><i class="fa-solid fa-xmark" aria-hidden="true"></i> ${esc(t('Usuń z podróży','Remove from trip'))}</button>`:`<button type="button" class="btn-grad" data-xp-trip="on"><i class="fa-solid fa-suitcase-rolling" aria-hidden="true"></i> ${esc(t('Dodaj do podróży','Add to trip'))}</button>`}</div></section>`;
  }
  // Pytanie przy dodawaniu miejsca: skąd do niego idziesz.
  function fromAskHtml({name='', prev='', home='', centre='', def='', t=PL}={}){
    const opt=(k,icon,label,sub)=>`<button type="button" class="xa-fromopt${k===def?' on':''}" data-xp-askfrom="${k}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><span><b>${esc(label)}</b>${sub?`<small>${esc(sub)}</small>`:''}</span></button>`;
    return `<div class="xa-fromask"><p>${esc(t(`Skąd pójdziesz do: ${name}?`,`Where will you start for ${name}?`))}</p>
      ${prev?opt('prev','arrow-turn-down',t('Z poprzedniego miejsca','From the previous place'),prev):''}${home?opt('home','hotel',t('Z hotelu','From the hotel'),home):''}${opt('centre','city',t('Z centrum','From the centre'),centre)}${opt('custom','location-dot',t('Z innego miejsca…','From another place…'),t('wpisz nazwę lub adres','type a name or address'))}
      <form class="xa-fromform" data-xp-askfrom-form autocomplete="off" hidden><label class="cp-field"><span>${esc(t('Skąd zaczynasz','Where you start'))}</span><input id="xpAskFromName" name="name" required maxlength="120" placeholder="${esc(t('np. dworzec, kawiarnia, adres','e.g. station, café, address'))}"></label><span class="xa-addform-btns"><button type="submit" class="btn-grad">${esc(t('Ustaw','Set'))}</button></span></form></div>`;
  }
  // Propozycja trasy: wybór czasu, lista z godzinami i rodzajami, „Użyj tej trasy”.
  function suggestHtml({budget=240, list=[]}, C, {t=PL, startTime='09:00', n=0}={}){
    const T=totals(list, C), S=schedule(list, C, startTime), kinds=[...new Set(list.map(x=>kindLabel(x.kind,t)).filter(Boolean))];
    return `<section class="xa-sugg" aria-labelledby="xaSuggH"><div class="xa-sugg-head"><h5 id="xaSuggH"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${esc(t('Propozycja trasy','Suggested route'))}</h5><button type="button" class="xa-icon" data-xp-sugg-close aria-label="${esc(t('Zamknij propozycję','Close the suggestion'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
      <p class="xa-sugg-tx">${esc(t(`Najciekawsze miejsca różnego rodzaju na ${fmtMin(budget,t)} - razem ze zwiedzaniem i dojściami. Bez miejsc zaplanowanych na inne dni. Czas zmienisz wyżej.`,`The best-known places of different kinds for ${fmtMin(budget,t)}, visits and travel included. Places planned for other days are left out. Change the time above.`))}</p>
      ${list.length?`<ol class="xa-sugg-list">${list.map((x,i)=>`<li><span class="xa-num" aria-hidden="true">${i+1}</span><span><b>${esc(x.title||x.name)}</b><small>${S[i].arrive}–${S[i].leave} · ${esc([kindLabel(x.kind,t), fmtMin(visitMin(x),t), T.legs[i]!=null?`${T.mode==='car'?t('dojazd','drive'):t('dojście','walk')} ${fmtMin(T.mins[i]||0,t)}`:''].filter(Boolean).join(' · '))}</small></span></li>`).join('')}</ol>
        <p class="xa-sugg-sum">${esc(t(`Razem ${fmtMin(T.totalMin,t)}: ${plural(list.length,t)}${kinds.length?` (${kinds.join(', ')})`:''}, ≈ ${fmtKm(T.km,t)} ${T.mode==='car'?'autem':'pieszo'}.`,`Total ${fmtMin(T.totalMin,t)}: ${plural(list.length,t)}${kinds.length?` (${kinds.join(', ')})`:''}, ≈ ${fmtKm(T.km,t)} ${T.mode==='car'?'by car':'on foot'}.`))}</p>
        <div class="xa-addform-btns"><button type="button" class="btn-grad" data-xp-sugg-use="replace"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(n?t('Zastąp mój plan','Replace my plan'):t('Użyj tej trasy','Use this route'))}</button>${n?`<button type="button" class="btn-ghost" data-xp-sugg-use="append">${esc(t('Dopisz do planu','Add to my plan'))}</button>`:''}</div>`
      :`<div class="empty-note">${esc(t('Brak atrakcji z położeniem, które zmieszczą się w tym czasie.','No attractions with a map position fit in this time.'))}</div>`}</section>`;
  }
  // Krótka odpowiedź na „dodać do planu?”: 'yes' (tak, dodaj, yes please…), 'no' albo '' (zwykłe pytanie - idzie do AI).
  function askReply(q){
    const s=String(q||'').toLowerCase().replace(/[.,!?…]+/g,' ').replace(/\s+/g,' ').trim();
    if(/^(?:(?:tak|yes|yep|yeah|ok|okej|okay|jasne|pewnie|sure|poproszę|proszę|please|dodaj|add)(?: |$))(?:(?:tak|poproszę|proszę|please|dodaj|add|to|it|je|go|ją|do|the|my|planu|plan) ?)*$/.test(s)) return 'yes';
    return /^(?:nie|no|nope|nie dziękuję|nie dzięki|no thanks|no thank you)$/.test(s)?'no':'';
  }
  /* Rozmowa z Pod.AI: pytanie, odpowiedź i przy polecanych miejscach sugestia (dzień, czas na miejscu, wskazówka) z „Dodaj
     na <dzień>” i „Do Moich miejsc”. planNames: nazwy miejsc już w planie (małymi literami); dayLabel: dzień → etykieta. */
  function askHtml({thread=[], busy=false, pending='', err='', byId=new Map(), inPlan=new Set(), edit=true, t=PL, city='', planNames=new Set(), dayLabel=null, chat=false, top='', more='', pack=null}={}){
    const ex=[['landmark',t('Czy jest tu muzeum z dinozaurami?','Is there a museum with dinosaurs?')], ['calendar-day',t('Co warto zobaczyć tu w jeden dzień?',`What to see in ${city||'the city'} in one day?`)], ['location-dot',t('Czy warto zobaczyć Notting Hill?','Is Notting Hill worth seeing?').replace('Notting Hill', city&&/lond/i.test(city)?'Notting Hill':t('stare miasto','the old town'))], ['utensils',t('Gdzie zjeść coś lokalnego blisko mojej trasy?','Where to eat local food near my route?')]];
    const fmtM=m=>m<60?`${m} min`:`${Math.floor(m/60)} ${t('godz.','h')}${m%60?` ${m%60} min`:''}`;
    const ic=(k,cls='solid')=>`<i class="fa-${cls} fa-${k}" aria-hidden="true"></i>`;
    const placeLi=(p,hi,pi)=>{ const a=p.id&&byId.get(p.id), name=a?.title||p.name, inp=(a&&inPlan.has(a.id))||planNames.has(String(name).toLowerCase());
      const meta=[p.day&&dayLabel?`<span>${ic('calendar','regular')} ${esc(dayLabel(p.day))}</span>`:'', p.minutes?`<span>${ic('clock','regular')} ${esc(t(`ok. ${fmtM(p.minutes)}`,`about ${fmtM(p.minutes)}`))}</span>`:''].join('');
      const acts=!edit?'':inp?`<span class="xp-in">${ic('circle-check')} ${esc(t('W planie','In the plan'))}</span>`
        :p.day&&dayLabel?`<span class="xp-sugg-acts"><button type="button" class="btn-grad" data-xp-ask-add="${hi}:${pi}:${esc(p.day)}">${ic('plus')} ${esc(t(`Dodaj na ${dayLabel(p.day)}`,`Add to ${dayLabel(p.day)}`))}</button><button type="button" class="btn-ghost" data-xp-ask-add="${hi}:${pi}:">${esc(t('Do Moich miejsc','To My places'))}</button></span>`
        :`<span class="xp-sugg-acts"><button type="button" class="btn-grad" data-xp-ask-add="${hi}:${pi}:">${ic('plus')} ${esc(t('Dodaj do planu','Add to the plan'))}</button></span>`;
      return `<li><span class="xp-sugg-tx"><b>${esc(name)}</b>${p.why?`<small>${esc(p.why)}</small>`:''}${meta?`<span class="xp-sugg-meta">${meta}</span>`:''}${p.tip?`<small class="xp-sugg-tip">${ic('lightbulb','regular')} ${esc(p.tip)}</small>`:''}</span>${acts}</li>`; };
    // Rzeczy do spakowania z odpowiedzi „Co jeszcze zabrać”: każda z „Dodaj” do listy pakowania albo wszystkie naraz.
    const packList=(h,hi)=>{ const left=h.pack.filter(x=>!x.on).length;
      return `<ul class="xp-pack">${h.pack.map((x,i)=>`<li${x.on?' class="on"':''}><span class="xp-pack-tx"><b>${esc(x.text)}</b>${x.why?`<small>${esc(x.why)}</small>`:''}</span>${!edit?'':x.on?`<span class="xp-in">${ic('circle-check')} ${esc(t('Na liście','On the list'))}</span>`
        :`<button type="button" class="btn-ghost" data-xp-pack-add="${hi}:${i}" aria-label="${esc(t(`Dodaj do listy: ${x.text}`,`Add to the list: ${x.text}`))}">${ic('plus')} ${esc(t('Dodaj','Add'))}</button>`}</li>`).join('')}</ul>
        ${edit&&left>1?`<button type="button" class="btn-grad xp-pack-all" data-xp-pack-add="${hi}:all">${ic('check-double')} ${esc(t(`Dodaj wszystkie (${left})`,`Add all (${left})`))}</button>`:''}`; };
    const quest=q=>`<p class="xp-q"><span class="visually-hidden">${esc(t('Ty:','You:'))}</span> ${esc(q)}</p>`;
    const turns=thread.map((h,hi)=>`<div class="xp-turn">${quest(h.q)}<div class="xp-a">${String(h.a||'').split(/\n{2,}/).map(p=>`<p>${esc(p).replace(/\n/g,'<br>')}</p>`).join('')}</div>
      ${(h.places||[]).length?`<ul class="xp-sugg">${h.places.map((p,pi)=>placeLi(p,hi,pi)).join('')}</ul>`:''}${(h.pack||[]).length?packList(h,hi):''}</div>`).join('');
    const wait=busy?`<div class="xp-turn">${pending?quest(pending):''}<div class="xp-a xp-typing" role="status"><span class="visually-hidden">${esc(t('Myślę nad odpowiedzią…','Thinking…'))}</span><i></i><i></i><i></i></div></div>`:'';
    const oops=err?`<div class="xp-err" role="alert">${ic('circle-exclamation')} <span>${esc(err)}</span></div>`:'';
    const empty=!thread.length&&!busy;
    // Pakowanie na prognozę: w Dokumentach i pakowaniu pierwsze (także w trakcie rozmowy), na innych zakładkach ostatnie.
    const packB=pack?`<button type="button" class="near-cat xp-pack-go" data-xp-ask-pack>${ic('suitcase-rolling')} <span>${esc(pack.q)}</span></button>`:'';
    const starts=!empty?(pack?.first&&!busy&&!thread[thread.length-1]?.pack?`<div class="xp-ex">${packB}</div>`:''):`<div class="xp-ex">${pack?.first?packB:''}${ex.map(([k,q])=>`<button type="button" class="near-cat" data-xp-ask-ex="${esc(q)}">${ic(k)} <span>${esc(q)}</span></button>`).join('')}${pack&&!pack.first?packB:''}</div>`;
    const form=`<form class="xp-ask-form" data-xp-ask-form autocomplete="off"><label class="visually-hidden" for="xpAskQ">${esc(t('Twoje pytanie','Your question'))}</label><input id="xpAskQ" name="q" maxlength="500" required enterkeyhint="send" placeholder="${esc(chat?t('Napisz pytanie…','Type a question…'):t('Zapytaj o miasto, zabytki, jedzenie, dojazdy…','Ask about the city, sights, food, getting around…'))}" ${busy?'disabled':''}>
        <button type="submit" class="btn-grad${chat?' xc-send':''}" ${busy?'disabled':''}${chat?` aria-label="${esc(t('Wyślij pytanie','Send the question'))}"`:''}>${ic(chat?'arrow-up':'paper-plane')}${chat?'':` ${esc(t('Zapytaj','Ask'))}`}</button>${thread.length&&!chat?`<button type="button" class="btn-ghost" data-xp-ask-clear>${esc(t('Nowa rozmowa','New chat'))}</button>`:''}</form>`;
    const foot=`<small class="ai-foot">${esc(chat?t('AI może się mylić. Sprawdź godziny i ceny przed wyjściem.','AI can be wrong. Check hours and prices before you go.'):t('Odpowiada AI na podstawie Wikipedii i Twojej trasy. Godziny otwarcia i ceny sprawdź przed wyjściem.','Answered by AI from Wikipedia and your route. Check opening hours and prices before you go.'))}</small>`;
    // Okno rozmowy: przewija się tylko rozmowa, a pole pytania stoi zawsze na dole (nad klawiaturą).
    if(chat) return `<div class="xc-body">${top}${empty?`<div class="xc-hi"><span class="xc-av big" aria-hidden="true"><img src="/assets/onward/icons/pod-ai-chat.webp" alt=""></span><b>${esc(t('W czym pomóc?','How can I help?'))}</b><p>${esc(t('Zapytaj o miejsce, jedzenie, dojazd, swój lot albo nocleg. Gdy coś polecę, zapytam, czy dodać to do planu.','Ask about a place, food, getting around, your flight or stay. When I recommend something, I ask whether to add it to the plan.'))}</p></div>`:''}${turns}${wait}${oops}${starts}${busy?'':more}</div><div class="xc-foot">${form}${foot}</div>`;
    return `<div class="xa-ask">
      ${turns}${wait}${oops}${starts}
      ${form}
      ${foot}</div>`;
  }


  root.PVX={aiMoreHtml, esc, km, legs, legMins, gmapsDir, startHtml, moveMin, carMin, transitMin, tooFar, WALK_MAX_KM, dayHtml, mapHtml, totals, shortest, mapsUrl, walkMin, fmtKm, fmtMin, visitMin, originOf, schedule, suggest, whereHtml, suggestHtml, tripHtml, fromAskHtml, scopeHtml, countryListHtml, dayTripHtml, dayTripFormHtml, headHtml, tabsHtml, attrListHtml, detailHtml, planHtml, askHtml, askReply, KIND};
})(typeof window!=='undefined'?window:globalThis);
