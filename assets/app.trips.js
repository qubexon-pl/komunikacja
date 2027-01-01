/* Moje podróże jako kolekcja (docs/TRIP_DASHBOARD.md → „My Trips”). Bez DOM i serwera: gotowość podróży
   (deterministyczna, bez AI), grupy W ciągu 30 dni / Pozostałe / Zakończone / Archiwum (etap z PVD.lifecycle),
   zbiorcze podsumowanie planów zwiedzania (unikalne miejsca vs wpisy w dniach), karta podróży, wiersz listy
   i menu „⋯”. Każda karta otwiera pulpit podróży; plan zwiedzania otwiera moduł Lokalne zwiedzanie. */
(function(root){
  'use strict';
  const PL=(pl)=>pl;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  /* ---------- Gotowość podróży (TripReadinessService) ----------
     facts: {plane, ground, transport:'confirmed'|'planned'|'missing', xferNeeded, xfer, access, nights, hotel, hotelKnown,
             roundTrip, ret, docs:{done,total}, tasks:{done,total}, abroad}
     Każdy punkt ma status: missing | estimated | planned | confirmed; nieistotne dla tej podróży nie są liczone. */
  const ORDER={missing:0, optional:0, estimated:1, planned:2, confirmed:3, na:3};
  function readiness(x, t=PL){
    const items=[], add=(id, icon, label, status, attrs, required=true, note='')=>items.push({id, icon, label, status, attrs, required, note});
    add('transport', x.plane?'plane':'route', x.plane?t('Lot','Flight'):t('Dojazd','Getting there'), x.transport||'missing', 'data-tp-step="go"', true, x.transport==='planned'?t('wg rozkładu','scheduled'):'');
    if(x.plane) add('access', 'person-walking-luggage', t('Dojazd na lotnisko','To the airport'), x.access?'estimated':'missing', 'data-tp-step="go"', false);
    /* Dojazd z lotniska do noclegu to jeden punkt gotowości, choć w przebiegu bywa dwoma odcinkami: transfer
       (lotnisko → centrum) i dalej centrum → nocleg (PVD.stayLeg). Dawniej liczył się tylko pierwszy, więc gotowość
       mówiła „zaplanowane”, a „Co dalej?” - że dojazdu do noclegu brakuje. Teraz oba odcinki dają jeden status. */
    if(x.xferNeeded) add('xfer', 'bus', x.stayLegMissing&&x.xfer?t('Dojazd do noclegu','Ride to your stay'):t('Transfer z lotniska','Airport transfer'), x.xfer&&!x.stayLegMissing?'planned':'missing', x.xfer&&x.stayLegMissing?'data-tp-step="stay"':'data-tp-step="xfer"', true, x.xfer&&x.stayLegMissing?t('brakuje odcinka do noclegu','the leg to your stay is missing'):'');
    if(x.nights>0) add('stay', 'bed', t('Nocleg','Stay'), x.hotel?(x.hotelKnown?'planned':'estimated'):'missing', 'data-tp-sheet="hotel"', true, x.hotel&&!x.hotelKnown?t('brak adresu na mapie','address not on the map'):'');
    if(x.roundTrip) add('return', x.plane?'plane-arrival':'rotate-left', t('Powrót','Return'), x.ret?'planned':'missing', 'data-tp-step="ret"');
    const d=x.docs||{}; add('docs', 'id-card', t('Dokumenty','Documents'), !d.total?'missing':d.done>=d.total?'confirmed':d.done?'estimated':'missing', 'data-tp-sheet="prep"', true, d.total?`${d.done}/${d.total}`:'');
    const k=x.tasks||{}; if(k.total) add('tasks', 'suitcase', t('Pakowanie','Packing'), k.done>=k.total?'confirmed':k.done?'estimated':'missing', 'data-tp-sheet="prep"', false, `${k.done}/${k.total}`);
    // Punkt opcjonalny bez danych nie „wymaga uzupełnienia” - jest opcjonalny i nie blokuje gotowości.
    for(const i of items) if(!i.required && i.status==='missing') i.status='optional';
    const req=items.filter(i=>i.required), ok=req.filter(i=>ORDER[i.status]>=2).length;
    const top=req.find(i=>i.status==='missing')||req.find(i=>i.status==='estimated')||null;
    return {items, ready:ok, of:req.length, done:ok===req.length, top};
  }

  /* ---------- Grupy i kolejność ----------
     vm: {key, day, back, life:{state}, archived} → active (w trakcie i dzień wyjazdu/powrotu), upcoming (rosnąco),
     archive (zakończone i zarchiwizowane ręcznie, od najnowszych). Podróż bez dat - w nadchodzących, na końcu. */
  function group(vms, today=new Date().toISOString().slice(0,10)){
    const active=[], upcoming=[], archive=[];
    for(const v of vms){ const s=v.life?.state;
      if(v.archived || s==='COMPLETED') archive.push(v);
      else if(['DEPARTURE_DAY','IN_PROGRESS','RETURN_DAY'].includes(s)) active.push(v);
      else upcoming.push(v); }
    upcoming.sort((a,b)=>(a.day||'9999').localeCompare(b.day||'9999'));
    active.sort((a,b)=>(a.day||'').localeCompare(b.day||''));
    archive.sort((a,b)=>(b.back||b.day||'').localeCompare(a.back||a.day||''));
    /* Podział do widoku: trwająca podróż i te, które zaczynają się w ciągu 30 dni, potem pozostałe (także bez daty);
       zakończone osobno od zarchiwizowanych ręcznie. Czego brakuje, mówi plakietka na karcie. */
    const limit=new Date(Date.parse(today)+30*864e5).toISOString().slice(0,10), near=v=>!!v.day && v.day<=limit;
    const soon=[...active, ...upcoming.filter(near)], later=upcoming.filter(v=>!near(v));
    const archived=archive.filter(v=>v.archived), completed=archive.filter(v=>!v.archived);
    return {active, upcoming, archive, soon, later, completed, archived, nearest:active[0]||upcoming.find(v=>v.day)||null};
  }

  /* Podróże z jednej sekcji według roku wyjazdu: od najbliższego roku albo (newest) od najnowszego; bez daty na końcu. */
  function byYear(list, newest=false){
    const years=new Map();
    for(const v of list){ const y=(v.day||'').slice(0,4); if(!years.has(y)) years.set(y,[]); years.get(y).push(v); }
    return [...years].map(([year, trips])=>({year, trips})).sort((a,b)=>!a.year?1:!b.year?-1:newest?b.year-a.year:a.year-b.year);
  }

  /* ---------- Plany zwiedzania podróży, zsumowane ----------
     Unikalne miejsca (to samo miejsce w dwóch planach liczone raz: klucz katalogu, artykuł albo nazwa+położenie),
     wpisy w dniach (miejsce w planie dnia) i dni z planem. */
  function exploreAgg(plans){
    const ps=(plans||[]).filter(p=>p&&Array.isArray(p.places)), ids=new Set(), days=new Set(); let entries=0;
    for(const p of ps) for(const x of p.places){
      ids.add(x.key||x.wiki||`${String(x.name||'').toLowerCase().trim()}|${x.lat!=null?(+x.lat).toFixed(3):''}|${x.lon!=null?(+x.lon).toFixed(3):''}`);
      if(x.day){ entries+=1; days.add(x.day); } }
    return {plans:ps.filter(p=>p.places.length||Object.keys(p.days||{}).length).length, places:ids.size, entries, days:days.size};
  }
  function exploreText(a, t=PL){
    if(!a||(!a.places&&!a.plans)) return '';
    const pl=(n,one,few,many)=>`${n} ${n===1?one:(n%10>=2&&n%10<=4&&(n%100<10||n%100>=20))?few:many}`;
    return [a.plans>1?t(pl(a.plans,'plan zwiedzania','plany zwiedzania','planów zwiedzania'),`${a.plans} sightseeing plans`):'', t(pl(a.places,'zapisane miejsce','zapisane miejsca','zapisanych miejsc'),`${a.places} saved place${a.places===1?'':'s'}`), a.days?t(pl(a.days,'zaplanowany dzień','zaplanowane dni','zaplanowanych dni'),`${a.days} planned day${a.days===1?'':'s'}`):''].filter(Boolean).join(' · ');
  }

  /* ---------- Karta, wiersz, menu ----------
     vm: {key, tid, title, dest, country, dates, nights, people, transport, art, scene, life, countdown, nearest, shared,
          readiness, explore, action:{label, attrs, icon}, archived} */
  // Jedno słownictwo stanów w całej aplikacji (pulpit, karta w „Moich podróżach”, przebieg).
  const STATUS_TX={missing:['Wymaga uzupełnienia','Needs details'], estimated:['Szacunek','Estimate'], planned:['Zaplanowane','Planned'], confirmed:['Potwierdzone','Confirmed'], optional:['Opcjonalne','Optional'], na:['Nie dotyczy','Not needed']};
  function readyChip(r, t=PL){
    if(!r) return '';
    if(r.done) return `<span class="mt-ready ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${esc(t('Gotowe do drogi','Ready to go'))}</span>`;
    const x=r.top; return x?`<button type="button" class="mt-ready st-${esc(x.status)}" data-mt-act="${esc(x.attrs)}"><i class="fa-solid fa-${esc(x.icon)}" aria-hidden="true"></i> ${esc(x.status==='missing'?t(`Brakuje: ${x.label.toLowerCase()}`,`Missing: ${x.label.toLowerCase()}`):t(`Do sprawdzenia: ${x.label.toLowerCase()}`,`To check: ${x.label.toLowerCase()}`))} <small>${r.ready}/${r.of}</small></button>`:'';
  }
  const isArchived=v=>!!(v.archived||v.life?.state==='COMPLETED');
  function menuHtml(v, open, t=PL){
    const it=(act, icon, label, danger=false)=>`<button type="button" role="menuitem" class="${danger?'danger':''}" data-mt-menu-act="${act}" data-mt-key="${esc(v.key)}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i> ${esc(label)}</button>`;
    // Archiwum: bez edycji - tylko zdjęcia i usuwanie (oraz przywrócenie podróży zarchiwizowanej ręcznie).
    const items=v.shared?[it('open','arrow-up-right-from-square',t('Otwórz','Open')), it('duplicate','copy',t('Duplikuj jako moją','Duplicate as mine'))]
      :isArchived(v)?[it('photos','images',t('Zdjęcia','Photos')), ...(v.archived?[it('unarchive','box-open',t('Przywróć z archiwum','Restore from archive'))]:[]), it('delete','trash-can',t('Usuń podróż','Delete trip'),true)]
      :[it('edit','pen',t('Edytuj podróż','Edit trip')), ...(v.tid?[it('share','user-group',t('Udostępnij','Share'))]:[]), it('duplicate','copy',t('Duplikuj podróż','Duplicate trip')), v.archived?it('unarchive','box-open',t('Przywróć z archiwum','Restore from archive')):it('archive','box-archive',t('Archiwizuj','Archive')), it('delete','trash-can',t('Usuń podróż','Delete trip'),true)];
    return `<div class="mt-menuwrap"><button type="button" class="mt-dots" data-mt-menu="${esc(v.key)}" aria-haspopup="menu" aria-expanded="${open}" aria-label="${esc(t(`Więcej dla: ${v.title}`,`More for: ${v.title}`))}"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button>${open?`<div class="mt-menu mt-float" role="menu" popover="manual">${items.join('')}</div>`:''}</div>`;
  }
  function cardHtml(v, {menu=false, t=PL}={}){
    const facts=[v.dates?`<span><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${esc(v.dates)}</span>`:'', v.nights?`<span>${esc(t(`${v.nights} ${v.nights===1?'noc':v.nights<5?'noce':'nocy'}`,`${v.nights} night${v.nights===1?'':'s'}`))}</span>`:'', v.people>1?`<span><i class="fa-solid fa-user-group" aria-hidden="true"></i> ${v.people}</span>`:''].filter(Boolean).join('');
    const ex=exploreText(v.explore,t);
    return `<article class="mt-card${v.nearest?' nearest':''}${v.life?.state==='IN_PROGRESS'||v.life?.state==='DEPARTURE_DAY'||v.life?.state==='RETURN_DAY'?' active':''}${isArchived(v)?' past':''}" data-mt-open="${esc(v.key)}" tabindex="0" aria-label="${esc(v.title)}">
      <div class="mt-art"><img src="${esc(v.art||v.scene)}" alt="" loading="lazy" decoding="async" class="${v.art?'painted':''}" referrerpolicy="no-referrer">${v.countdown?`<span class="mt-count">${esc(v.countdown)}</span>`:''}${v.shared?`<span class="mt-shared"><i class="fa-solid fa-user-group" aria-hidden="true"></i> ${esc(v.shared)}</span>`:''}</div>
      <div class="mt-body">
        <div class="mt-head"><h3>${esc(v.title)}</h3>${menuHtml(v, menu, t)}</div>
        <p class="mt-dest"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc([v.dest, v.country].filter(Boolean).join(', '))}</p>
        <div class="mt-facts">${facts}</div>
        ${v.transport?`<p class="mt-transport"><i class="fa-solid fa-${esc(v.transport.icon)}" aria-hidden="true"></i> ${esc(v.transport.text)}</p>`:''}
        ${ex&&!isArchived(v)?`<button type="button" class="mt-explore" data-mt-explore="${esc(v.key)}"><i class="fa-solid fa-landmark" aria-hidden="true"></i> ${esc(ex)}</button>`:''}
        ${v.today?`<p class="mt-today"><i class="fa-solid fa-flag" aria-hidden="true"></i> ${esc(v.today)}</p>`:''}
        <div class="mt-foot">${readyChip(v.readiness,t)}${v.action?`<button type="button" class="btn-grad mt-action" data-mt-act="${esc(v.action.attrs)}" data-mt-key="${esc(v.key)}"><i class="fa-solid fa-${esc(v.action.icon)}" aria-hidden="true"></i> ${esc(v.action.label)}</button>`:''}</div>
      </div></article>`;
  }
  function rowHtml(v, {menu=false, t=PL}={}){
    const st=v.readiness?(v.readiness.done?`<span class="mt-ready ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i></span>`:`<span class="mt-ready st-${esc(v.readiness.top?.status||'missing')}">${v.readiness.ready}/${v.readiness.of}</span>`):'';
    return `<li class="mt-row${v.nearest?' nearest':''}" data-mt-open="${esc(v.key)}" tabindex="0"><img src="${esc(v.art||v.scene)}" alt="" loading="lazy" class="${v.art?'painted':''}" referrerpolicy="no-referrer">
      <span class="mt-rowtx"><b>${esc(v.title)}</b><small>${esc([v.dates, v.nights?t(`${v.nights} n.`,`${v.nights} n.`):'', v.dest].filter(Boolean).join(' · '))}</small></span>${v.countdown?`<span class="mt-rowcd">${esc(v.countdown)}</span>`:''}${st}${menuHtml(v, menu, t)}</li>`;
  }
  /* Ulubione → price alert card (Phase 5b): the numbers the card shows, all from the alert the server sent.
     current: today's cheapest price; previous: the price before the last change (from the alert's price history);
     target: the user's limit; toTarget: current − limit (below 0 means under the limit); sinceStart: current − the
     price on the day the alert was set; next: when the server checks again (last check + how often), null when the
     travel day has passed (the server stops checking then). status: reached | watching | stale (price older than two check intervals) | noprice | past. */
  function alertFacts(a, {today='', now=Date.now()}={}){
    const num=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Math.round(Number(v));
    const pts=(a?.history||[]).filter(x=>x&&x.price!=null), current=num(a?.currentPrice), target=num(a?.maxPrice);
    const previous=pts.length>=2?num(pts[pts.length-2].price):null, first=num(a?.firstPrice);
    const past=!!(a?.day && today && a.day<today);
    const scan=Date.parse(a?.lastScanAt||''), every=Number(a?.everyHours)||0;
    const next=past||!every?null:Number.isFinite(scan)?Math.max(scan+every*3600000, now):now;
    // Cena starsza niż dwa odstępy sprawdzania (np. 12 godz. przy „co 6 godz.”) nie jest aktualna: karta nie mówi wtedy
    // „Obserwujemy”, tylko ostrzega i podaje datę ostatniej ceny.
    const checkedAt=Date.parse(a?.priceCheckedAt||a?.lastCheckedAt||''), stale=!past&&current!=null&&every>0&&Number.isFinite(checkedAt)&&now-checkedAt>2*every*3600000;
    const status=past?'past':current==null?'noprice':stale?'stale':target!=null&&current<=target?'reached':'watching';
    return {status, current, previous, target, toTarget:current!=null&&target!=null?current-target:null,
      sinceStart:current!=null&&first!=null&&first!==current?current-first:null, first, checked:a?.priceCheckedAt||a?.lastCheckedAt||null, next, points:pts.length};
  }
  // app.transport.js also publishes PVT (route cards, timelines): add to it instead of replacing it.
  root.PVT=Object.assign(root.PVT||{}, {readiness, alertFacts, group, byYear, exploreAgg, exploreText, cardHtml, rowHtml, menuHtml, isArchived, readyChip, STATUS_TX});
})(typeof window!=='undefined'?window:globalThis);
