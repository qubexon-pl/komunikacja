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
        ${x.missing?`<span class="ph-tag miss">${esc(t(`Brakuje: ${x.missing}`,`Missing: ${x.missing}`))}</span>`:x.ready?`<span class="ph-tag ok">${esc(t('Gotowe','Ready'))}</span>`:''}<i class="fa-solid fa-chevron-right" aria-hidden="true"></i></a></li>`;
    }).join('')}</ul>`;
  }
  function recentHtml(list, o){
    const t=o.t||PL;
    return `<ul class="ph-list">${list.map((r,i)=>`<li><button type="button" class="ph-row" data-home-recent="${i}">
        <span class="ph-row-ic" aria-hidden="true"><i class="fa-solid fa-clock-rotate-left"></i></span>
        <span class="ph-row-tx"><b>${esc(r.from)} → ${esc(r.to)}</b><small>${r.day?esc(day(r.day,t,{weekday:'short', day:'numeric', month:'short'}))+(r.back?` – ${esc(day(r.back,t))}`:''):esc(t('bez daty','no date'))}</small></span>
        <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button></li>`).join('')}</ul>`;
  }

  /* ---------- układ z wzoru (pages/Planuj) ----------
     Kontynuuj planowanie (najbliższe 3 podróże z pierwszym brakiem) i Ostatnie wyszukiwania obok siebie, pod nimi
     „Loty z Twojej okolicy”: jeden rząd do 5 kart z filtrami Najtańsze / Ciepło / Weekend (filtr bez wyników znika).
     Cena na karcie to bilet + dojazd na lotnisko (server: totalPln = flightPln + groundPln, dojazd to szacunek, stąd
     „ok.”); pod nią obie części. Bez dojazdu - cena biletu z dopiskiem „bez dojazdu”. */
  const DEAL_MAX=5;
  function priceOf(d, t){
    const ground=Number.isFinite(+d.groundPln)&&d.groundPln>0?+d.groundPln:null, total=ground!=null&&Number.isFinite(+d.totalPln)?+d.totalPln:null;
    return total!=null?{main:t(`ok. ${total} zł`,`about ${total} zł`), parts:t(`bilet ${d.flightPln} zł + dojazd ${ground} zł`,`ticket ${d.flightPln} zł + transfer ${ground} zł`), sort:total}
      :{main:`${d.flightPln} zł`, parts:t('bez dojazdu','without the transfer'), sort:+d.flightPln};
  }
  const byTotal=(a,b)=>priceOf(a,PL).sort-priceOf(b,PL).sort;
  function dealCard(d, o){
    const t=o.t||PL, art=o.art?.(d.city)||'', p=priceOf(d,t);
    const when=d.ret?`${day(d.outbound.day,t,{weekday:'short', day:'numeric', month:'short'})} – ${day(d.ret.day,t)}`:day(d.outbound.day,t,{weekday:'short', day:'numeric', month:'short'});
    return `<li class="ph-card rf-deal"><button type="button" class="ph-card-btn" data-home-plan="${esc(d.code)}" data-home-set="${esc(o.set)}">
      <span class="ph-art"${art?` style="background-image:url('${esc(art)}')"`:''} aria-hidden="true">${art?'':'<i class="fa-solid fa-plane-departure"></i>'}</span>
      <span class="ph-body"><b class="ph-city">${esc(d.city)}</b><small>${esc(when)}</small><small>${esc(d.outbound.from||'')} → ${esc(d.code)}</small>
        ${o.weather&&d.weather?`<small class="ph-wxl">${esc(`${d.weather.min}–${d.weather.max}°C`)}${d.weather.rainChance!=null?esc(t(` · deszcz ${d.weather.rainChance}%`,` · rain ${d.weather.rainChance}%`)):''}</small>`:''}
        <b class="ph-total">${esc(p.main)}</b><small class="ph-parts">${esc(p.parts)}</small></span></button></li>`;
  }
  function home(data, o={}){
    const t=o.t||PL;
    // Filtry: Najtańsze (wszystkie z okolicy), Ciepło (próg z WARM), Weekend (zapisane loty w obie strony na weekend).
    const sets={cheap:{label:t('Najtańsze','Cheapest'), list:deals(data.near).sort(byTotal), set:'near'}, warm:{label:t('Ciepło','Warm'), list:warm(data.near).sort(byTotal), set:'near', weather:true}, weekend:{label:t('Weekend','Weekend'), list:weekend(data.weekend).sort(byTotal), set:'weekend'}};
    const avail=Object.keys(sets).filter(k=>sets[k].list.length), cur=avail.includes(o.filter)?o.filter:avail[0];
    const top=[];
    if(data.trips?.length) top.push(`<section class="rf-card ph-continue" aria-labelledby="ph-continue-t"><div class="rf-head"><h2 class="rf-h" id="ph-continue-t">${esc(t('Kontynuuj planowanie','Continue planning'))}</h2><a class="rf-more" href="/my-trips" data-home-all-trips>${esc(t('Wszystkie podróże','All trips'))} <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></a></div>${tripsHtml(data.trips.slice(0,3),o)}</section>`);
    if(data.recent?.length) top.push(`<section class="rf-card ph-recent" aria-labelledby="ph-recent-t"><div class="rf-head"><h2 class="rf-h" id="ph-recent-t">${esc(t('Ostatnie wyszukiwania','Recent searches'))}</h2><button type="button" class="rf-more" data-home-clear>${esc(t('Wyczyść','Clear'))}</button></div>${recentHtml(data.recent,o)}<p class="rf-foot">${esc(t('Zapisane tylko na tym urządzeniu.','Kept on this device only.'))}</p></section>`);
    let deals2='';
    if(cur){
      const S=sets[cur], list=S.list.slice(0,DEAL_MAX), from=[...new Set(list.map(d=>d.outbound?.from).filter(Boolean))].join(', ');
      const kind=cur==='weekend'?t('w obie strony','return'):t('w jedną stronę','one way');
      deals2=`<section class="rf-card ph-near" aria-labelledby="ph-near-t"><div class="rf-head"><h2 class="rf-h" id="ph-near-t">${esc(t('Loty z Twojej okolicy','Flights from near you'))}</h2><a class="rf-more" href="/destinations" data-home-all-dest="${esc(cur)}">${esc(t('Wszystkie kierunki','All destinations'))} <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></a></div>
        <p class="rf-sub">${esc(t(`Najniższe ceny z dojazdem na lotnisko, ${kind}, 1 osoba.`,`Lowest prices with the airport transfer, ${kind}, 1 person.`))}${from?esc(t(` Loty z: ${from}.`,` Flights from: ${from}.`)):''}</p>
        ${avail.length>1?`<div class="rf-pills" role="group" aria-label="${esc(t('Filtr lotów','Flight filter'))}">${avail.map(k=>`<button type="button" class="rf-pill${k===cur?' on':''}" aria-pressed="${k===cur}" data-home-filter="${k}">${esc(sets[k].label)}</button>`).join('')}</div>`:''}
        <ol class="ph-cards rf-deals">${list.map(d=>dealCard(d,{...o, set:S.set, weather:!!S.weather})).join('')}</ol>
        <p class="rf-foot">${source(S.set==='weekend'?data.weekend:data.near,t)}</p></section>`;
    }
    if(!top.length && !deals2) return '';
    return `${top.length?`<div class="rf-row${top.length===1?' one':''}">${top.join('')}</div>`:''}${deals2}`;
  }

  root.PVH={home, priceOf, warm, deals, weekend, poland, nextFriday, addDays, NOT_EUROPE, WARM};
})(typeof window!=='undefined'?window:this);
