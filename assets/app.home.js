/* Planuj homepage sections (docs/DESKTOP_MODERNIZATION.md, Phase 2a). Under the journey search form on desktop:
     Gdzie jest teraz ciepło?   destinations whose stored flight falls within the Open-Meteo forecast, warmest first
     Okazje z Twojej okolicy    cheapest stored fares from airports near home (/api/discover)
     Weekend w Europie          stored return flights for the coming weekend (Friday or Saturday out, two nights)
     Odkrywaj Polskę            stored domestic flights, when there are any
     Kontynuuj planowanie       the traveller's own upcoming saved trips
     Ostatnie wyszukiwania      the last searches on this device

   Honesty rules (as in app.discover.js): a price is the stored fare an airline gave, with when it was collected and
   whether it is one-way or return; weather appears only from a forecast for the flight's days; a section with no data
   is not shown at all. This module has no DOM and no server: app.js fetches and wires it. */
(function(root){
  'use strict';
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const PL=(pl)=>pl;
  // Countries counted as Europe for "Weekend w Europie" (country names as in src/airports.js).
  const NOT_EUROPE=new Set(['Izrael','Azerbejdżan','Armenia','Gruzja','Egipt','Maroko','Jordania','Tunezja','Zjednoczone Emiraty Arabskie','Arabia Saudyjska','Kazachstan','Uzbekistan','Oman','Katar','Liban']);
  // „Gdzie jest teraz ciepło?”: miejsce trafia tam tylko z prognozą co najmniej WARM.minMax °C (najwyższa temperatura)
  // i szansą deszczu poniżej WARM.maxRain %. Bez takiego miejsca sekcji nie ma.
  const WARM={minMax:18, maxRain:50};
  const PER=6;

  function day(d, t, o={day:'numeric', month:'short'}){
    try{ return new Date(`${d}T12:00:00Z`).toLocaleDateString(t('pl','en')==='en'?'en-GB':'pl-PL',{...o, timeZone:'UTC'}); }catch{ return d||''; }
  }
  function collected(at, t){
    if(!at) return '';
    try{ return new Date(at).toLocaleString(t('pl','en')==='en'?'en-GB':'pl-PL',{day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', timeZone:'Europe/Warsaw'}); }catch{ return ''; }
  }
  // Next Friday (or today when it is Friday) as YYYY-MM-DD, from a YYYY-MM-DD "today".
  function nextFriday(today){
    const d=new Date(`${today}T12:00:00Z`); if(isNaN(d)) return '';
    d.setUTCDate(d.getUTCDate()+((5-d.getUTCDay()+7)%7));
    return d.toISOString().slice(0,10);
  }
  const addDays=(ymd,n)=>{ const d=new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); };

  /* ---------- picking what each section shows ---------- */
  const priced=d=>d && Number.isFinite(+d.flightPln) && d.outbound?.day;
  function warm(answer){
    return (answer?.destinations||[]).filter(d=>priced(d) && d.weather && Number.isFinite(+d.weather.max) && +d.weather.max>=WARM.minMax && (d.weather.rainChance==null||+d.weather.rainChance<WARM.maxRain) && d.country!=='Polska')
      .sort((a,b)=>b.weather.max-a.weather.max || a.flightPln-b.flightPln).slice(0,PER);
  }
  function deals(answer, skip=new Set()){
    return (answer?.destinations||[]).filter(d=>priced(d) && d.country!=='Polska' && !skip.has(d.code)).slice(0,PER);
  }
  function weekend(answer){
    return (answer?.destinations||[]).filter(d=>priced(d) && d.ret && d.country!=='Polska' && !NOT_EUROPE.has(d.country)).slice(0,PER);
  }
  function poland(answer){
    return (answer?.destinations||[]).filter(d=>priced(d) && d.country==='Polska').slice(0,PER);
  }

  /* ---------- HTML ---------- */
  function wx(d, t){
    const w=d.weather; if(!w) return '';
    return `<span class="ph-wx" title="${esc(t('Prognoza Open-Meteo na dni lotu','Open-Meteo forecast for the flight days'))}"><i class="fa-solid fa-temperature-half" aria-hidden="true"></i> ${esc(w.min)}–${esc(w.max)}°C <small>${esc(t('prognoza','forecast'))}</small></span>`;
  }
  function card(d, o){
    const t=o.t||PL, art=o.art?.(d.city)||'';
    const when=d.ret?`${day(d.outbound.day,t)} – ${day(d.ret.day,t)}`:day(d.outbound.day,t,{weekday:'short', day:'numeric', month:'short'});
    return `<li class="ph-card">
      <button type="button" class="ph-card-btn" data-home-plan="${esc(d.code)}" data-home-set="${esc(o.set)}">
        <span class="ph-art"${art?` style="background-image:url('${esc(art)}')"`:''} aria-hidden="true">${art?'':'<i class="fa-solid fa-plane-departure"></i>'}</span>
        <span class="ph-body">
          <b class="ph-city">${esc(d.city)}</b>
          <small class="ph-country">${esc(d.country||'')} · ${esc(d.outbound.from||'')} → ${esc(d.code)}</small>
          <small class="ph-when"><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${esc(when)}</small>
          ${o.weather?wx(d,t):''}
          <span class="ph-price"><small>${esc(t('od','from'))}</small> <b>${esc(d.flightPln)} zł</b> <small>${esc(d.ret?t('w obie strony','return'):t('w jedną stronę','one way'))} · ${esc(t('1 os.','1 person'))}</small></span>
        </span>
      </button>
    </li>`;
  }
  function section(id, icon, title, lead, body, o={}){
    return `<section class="ph-sec ph-${esc(id)}${o.ai?' ph-gold':''}" aria-labelledby="ph-${esc(id)}-t">
      <div class="ph-head"><h2 class="ph-title" id="ph-${esc(id)}-t"><i class="fa-solid fa-${esc(icon)}" aria-hidden="true"></i> ${esc(title)}</h2>${lead?`<p class="ph-lead">${esc(lead)}</p>`:''}${o.more||''}</div>
      ${body}${o.foot?`<p class="ph-foot">${o.foot}</p>`:''}
    </section>`;
  }
  const source=(answer,t)=>{ const at=collected(answer?.collectedAt,t); return esc(t('Ceny z zapisanych wyszukiwań linii lotniczych; przed zakupem mogą się zmienić.','Prices from stored airline searches; they may change before you buy.'))+(at?` · ${esc(t(`najnowsza z ${at}`,`newest from ${at}`))}`:''); };

  function tripsHtml(trips, o){
    const t=o.t||PL;
    return `<ul class="ph-list">${trips.map(x=>{
      const art=o.art?.(x.to)||'';
      const when=x.day?`${day(x.day,t)}${x.back&&x.back!==x.day?` – ${day(x.back,t)}`:''}`:t('Termin do ustalenia','Date to be set');
      const act=x.tid?`data-trip-open="${esc(x.tid)}" href="/trip?id=${esc(x.tid)}"`:`href="/favourites#trips"`;
      return `<li><a class="ph-row" ${act}><span class="ph-row-art"${art?` style="background-image:url('${esc(art)}')"`:''} aria-hidden="true"></span>
        <span class="ph-row-tx"><b>${esc(x.title)}</b><small>${esc(when)}${x.inDays!=null&&x.inDays>=0?` · ${esc(x.inDays===0?t('dziś','today'):t(`za ${x.inDays} dni`,`in ${x.inDays} days`))}`:''}</small></span>
        <span class="ph-tag">${esc(x.booked?t('Moje podróże','My trips'):t('Ulubione','Favourites'))}</span><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></a></li>`;
    }).join('')}</ul>`;
  }
  function recentHtml(list, o){
    const t=o.t||PL;
    return `<ul class="ph-list">${list.map((r,i)=>`<li><button type="button" class="ph-row" data-home-recent="${i}">
        <span class="ph-row-ic" aria-hidden="true"><i class="fa-solid fa-clock-rotate-left"></i></span>
        <span class="ph-row-tx"><b>${esc(r.from)} → ${esc(r.to)}</b><small>${r.day?esc(day(r.day,t,{weekday:'short', day:'numeric', month:'short'}))+(r.back?` – ${esc(day(r.back,t))}`:''):esc(t('bez daty','no date'))}</small></span>
        <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button></li>`).join('')}</ul>`;
  }

  /* „Zapytaj o cokolwiek”: pytanie o jedną, wybraną podróż. trips: [{tid, title, day, back}], sel - wybrana podróż.
     Bez nadchodzącej podróży nie ma o co pytać, więc karty nie ma. */
  function askHtml(trips, {t=PL, sel=''}={}){
    if(!trips?.length) return '';
    const when=x=>x.day?` · ${day(x.day,t)}${x.back&&x.back!==x.day?` – ${day(x.back,t)}`:''}`:'';
    return `<section class="pask-card" aria-labelledby="paTitle">
      <div class="pask-head"><span class="pask-ic" aria-hidden="true"><i class="fa-solid fa-wand-magic-sparkles"></i></span><div><h2 id="paTitle">${esc(t('Zapytaj o cokolwiek','Ask anything'))}</h2>
        <p>${esc(t('Pod.AI odpowie na pytanie o wybraną podróż, a polecone miejsce doda do planu, gdy się zgodzisz.','Pod.AI answers questions about the chosen trip and adds a place it recommends to the plan if you agree.'))}</p></div></div>
      <form class="pask-form" data-plan-ask autocomplete="off">
        <label class="pask-trip"><span>${esc(t('Podróż','Trip'))}</span><select name="tid">${trips.map(x=>`<option value="${esc(x.tid)}"${x.tid===sel?' selected':''}>${esc(x.title+when(x))}</option>`).join('')}</select></label>
        <label class="pask-q"><span>${esc(t('Pytanie','Question'))}</span><input name="q" required minlength="3" maxlength="500" placeholder="${esc(t('np. muzeum z dinozaurami?','e.g. a dinosaur museum?'))}"></label>
        <button type="submit" class="btn-grad"><i class="fa-solid fa-paper-plane" aria-hidden="true"></i> ${esc(t('Zapytaj','Ask'))}</button>
      </form></section>`;
  }

  /* data: {near, weekend, trips, recent} - near and weekend are /api/discover answers (or null while loading). */
  function home(data, o={}){
    const t=o.t||PL, out=[];
    const hot=warm(data.near), shown=new Set(hot.map(d=>d.code));
    const cheap=deals(data.near, shown), wk=weekend(data.weekend), pl=poland(data.near);
    const row=(list, set, weather)=>`<ol class="ph-cards">${list.map(d=>card(d,{...o, set, weather})).join('')}</ol>`;
    // Lotniska w podtytule: te, z których naprawdę odlatują pokazane loty (dawniej: trzy najbliższe, nawet bez lotu).
    const from=[...new Set(cheap.map(d=>d.outbound?.from).filter(Boolean))].join(', ');
    if(hot.length) out.push(section('warm','sun',t('Gdzie jest teraz ciepło?','Where is it warm now?'),
      t('Prognoza na dni najtańszego lotu, tylko tam, gdzie już ją znamy.','Forecast for the days of the cheapest flight, only where it is already known.'), row(hot,'near',true), {foot:source(data.near,t), ai:true}));
    if(cheap.length) out.push(section('deals','tags',t('Okazje z Twojej okolicy','Deals near you'),
      from?t(`Najtańsze zapisane loty z lotnisk: ${from}.`,`Cheapest stored flights from: ${from}.`):'', row(cheap,'near',true), {foot:source(data.near,t)}));
    if(wk.length){
      const f=data.weekend?.from||'';
      out.push(section('weekend','suitcase-rolling',t('Weekend w Europie','A weekend in Europe'),
        f?t(`Wylot ${day(f,t,{weekday:'long', day:'numeric', month:'long'})} lub dzień później, 2 noce, lot w obie strony.`,`Out ${day(f,t,{weekday:'long', day:'numeric', month:'long'})} or the day after, 2 nights, return flights.`):'',
        row(wk,'weekend',true), {foot:source(data.weekend,t)}));
    }
    if(pl.length) out.push(section('poland','map-location-dot',t('Odkrywaj Polskę','Discover Poland'),
      t('Zapisane loty krajowe z lotnisk w pobliżu.','Stored domestic flights from nearby airports.'), row(pl,'near',false), {foot:source(data.near,t)}));
    const side=[];
    if(data.trips?.length) side.push(section('continue','route',t('Kontynuuj planowanie','Continue planning'),'', tripsHtml(data.trips,o)));
    if(data.recent?.length) side.push(section('recent','clock-rotate-left',t('Ostatnie wyszukiwania','Recent searches'),
      t('Zapisane tylko na tym urządzeniu.','Kept on this device only.'), recentHtml(data.recent,o),
      {more:`<button type="button" class="ph-clear" data-home-clear>${esc(t('Wyczyść','Clear'))}</button>`}));
    if(!out.length && !side.length) return '';
    return `${side.length?`<div class="ph-side">${side.join('')}</div>`:''}${out.join('')}`;
  }

  root.PVH={home, askHtml, warm, deals, weekend, poland, nextFriday, addDays, NOT_EUROPE, WARM};
})(typeof window!=='undefined'?window:this);
