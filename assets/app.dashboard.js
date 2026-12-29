/* Pulpit podróży (docs/TRIP_DASHBOARD.md): strona zapisanej podróży jako osobisty pulpit, który zmienia się z etapem
   podróży - PLANNING, PRE_DEPARTURE, DEPARTURE_DAY, IN_PROGRESS, RETURN_DAY, COMPLETED.
   Ten moduł nie zna DOM ani serwera: liczy etap (daty, strefa czasowa celu, ręczna poprawka), wybiera „Co dalej?”
   z faktów o podróży (bez AI) i składa HTML: bohater z malowanym obrazem celu, karta podróży w stylu karty
   pokładowej z rozwijanym przebiegiem, karta „Plan zwiedzania”, karty drugiego planu i wiersze pomocnicze.
   Wszystkie akcje otwierają istniejące okna strony podróży (data-tp-sheet, data-tp-step, …) - nic nie jest dublowane. */
(function(root){
  'use strict';
  const PL=(pl)=>pl;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const STATES=['PLANNING','PRE_DEPARTURE','DEPARTURE_DAY','IN_PROGRESS','RETURN_DAY','COMPLETED'];
  const STATE_LABEL={PLANNING:['Planowanie','Planning'], PRE_DEPARTURE:['Przed wyjazdem','Before departure'], DEPARTURE_DAY:['Dzień wyjazdu','Departure day'], IN_PROGRESS:['W podróży','On the trip'], RETURN_DAY:['Dzień powrotu','Return day'], COMPLETED:['Zakończona','Completed']};
  const DAY=86400000;

  // „UTC+01:00”, „UTC−5”, „UTC+5:30” (Wikidata) → minuty przesunięcia; inaczej null (wtedy czas urządzenia).
  function tzOffset(label){ const m=String(label||'').replace('−','-').match(/UTC\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i); return m?(m[1]==='-'?-1:1)*(+m[2]*60+(+m[3]||0)):null; }
  // Dzisiejsza data w miejscu docelowym (YYYY-MM-DD).
  function todayAt(offsetMin, now=Date.now()){
    if(offsetMin==null){ const d=new Date(now); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
    return new Date(now+offsetMin*60000).toISOString().slice(0,10);
  }
  const daysBetween=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY);

  /* Etap podróży z dat: niezapisana jako „moja” → planowanie; przed wyjazdem; dzień wyjazdu; w trakcie; dzień powrotu;
     po powrocie. Ręczna poprawka obowiązuje, dopóki etap wyliczony z dat jest ten sam co w chwili poprawki
     (np. lot opóźniony do jutra: „Dzień wyjazdu” zostaje do jutra, potem wraca liczenie z dat). */
  function lifecycle({booked=true, day='', back='', today, override=null}={}){
    let auto='PLANNING';
    if(booked && day){
      const end=back||day;
      if(today<day) auto='PRE_DEPARTURE';
      else if(today===day) auto='DEPARTURE_DAY';
      else if(today<end) auto='IN_PROGRESS';
      else if(today===end) auto='RETURN_DAY';
      else auto='COMPLETED';
    }
    const manual=override && STATES.includes(override.state) && override.auto===auto ? override.state : null;
    return {state:manual||auto, auto, manual:!!manual};
  }

  /* „Co dalej?”: lista działań z faktów o podróży, najważniejsze pierwsze. Pierwsze jest kartą główną.
     facts: {state, hotel, stayNights, flight, xfer, xferNeeded, access, leave, explore:{collected, unassigned,
     plannedDays, today, todayDone}, photos, alert, alertPossible, shared} */
  /* Powrót samolotem (dane z zapisu podróży, same daty i godziny lokalne, bez stref):
       leave: najpóźniejszy wyjazd z noclegu na lotnisko = wylot − odprawa (CHECKIN) − dojazd z noclegu (transfer
              z lotniska, w drugą stronę, plus odcinek centrum → nocleg);
       home:  w domu = lądowanie + wyjście z lotniska (EXIT) + dojazd do domu. Dojazd do domu liczymy tą samą metodą co
              w stronę lotniska: tyle, ile zajmuje droga z domu na lotnisko przed wylotem (wylot − odprawa − wyjście
              z domu). Obie godziny to szacunek; bez danych o dojeździe zostają null. */
  const RET_CHECKIN_MIN=120, RET_EXIT_MIN=30;
  const clockAt=(day, clock)=>{ const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(day||''), c=/^(\d{1,2}):(\d{2})/.exec(clock||''); return m&&c?Date.UTC(+m[1], +m[2]-1, +m[3], +c[1], +c[2])/60000:null; };
  const atClock=(min)=>{ const d=new Date(min*60000), p=n=>String(n).padStart(2,'0'); return {day:`${d.getUTCFullYear()}-${p(d.getUTCMonth()+1)}-${p(d.getUTCDate())}`, clock:`${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`}; };
  function returnPlan({outDay, outDep, leaveDay, leaveClock, retDay, retDep, retArrDay, retArr, xferMin=null, stayMin=0, checkinMin=RET_CHECKIN_MIN, exitMin=RET_EXIT_MIN}={}){
    const dep=clockAt(retDay, retDep), land=clockAt(retArrDay||retDay, retArr);
    // Lądowanie przed wylotem w zapisie z samą godziną: lot przez północ, ląduje następnego dnia.
    const landing=dep!=null&&land!=null&&land<dep?land+1440:land;
    const outAt=clockAt(outDay, outDep), left=clockAt(leaveDay, leaveClock);
    const travel=outAt!=null&&left!=null?outAt-checkinMin-left:null, travelMin=travel!=null&&travel>0&&travel<=24*60?travel:null;
    const ride=Number.isFinite(+xferMin)&&xferMin!=null&&+xferMin>0?+xferMin+(Number.isFinite(+stayMin)?+stayMin:0):null;
    return {
      landing:landing!=null?atClock(landing):null,
      leave:dep!=null&&ride!=null?{...atClock(dep-checkinMin-ride), minutes:ride}:null,
      home:landing!=null&&travelMin!=null?{...atClock(landing+exitMin+travelMin), minutes:exitMin+travelMin}:null,
      travelMin, checkinMin, exitMin};
  }

  /* Nazwy lotnisk w miastach z kilkoma lotniskami („Rzym Fiumicino”, „Londyn Stansted”) → samo miasto. Cel podróży
     to miasto, lotnisko pokazujemy tylko w szczegółach lotu. Lista odpowiada src/airports.js (test to pilnuje). */
  const AIRPORT_CITY={"Warszawa Chopin": "Warszawa", "Warszawa Modlin": "Warszawa", "Londyn Stansted": "Londyn", "Londyn Luton": "Londyn", "Londyn Gatwick": "Londyn", "Bruksela Charleroi": "Bruksela", "Paryż Beauvais": "Paryż", "Paryż Orly": "Paryż", "Rzym Fiumicino": "Rzym", "Rzym Ciampino": "Rzym", "Mediolan Bergamo": "Mediolan", "Mediolan Malpensa": "Mediolan", "Wenecja Treviso": "Wenecja", "Frankfurt Hahn": "Frankfurt", "Sztokholm Arlanda": "Sztokholm", "Oslo Torp": "Oslo", "Stambuł Sabiha": "Stambuł", "Londyn Heathrow": "Londyn", "Londyn City": "Londyn", "Londyn Southend": "Londyn", "Glasgow Prestwick": "Glasgow", "Belfast City": "Belfast", "Paryż Charles de Gaulle": "Paryż", "Düsseldorf Weeze": "Düsseldorf", "Sztokholm Skavsta": "Sztokholm", "Sztokholm Bromma": "Sztokholm", "Sztokholm Västerås": "Sztokholm", "Oslo Rygge": "Oslo", "Hamburg Lubeka": "Hamburg", "Teneryfa Północ": "Teneryfa", "Mediolan Linate": "Mediolan"};
  function cityName(label){
    const s=String(label||'').replace(/\s*\([^)]*\)\s*$/,'').trim(), [head, ...rest]=s.split(',');
    const city=AIRPORT_CITY[head.trim()];
    return city?[city, ...rest].join(','):s;
  }

  function nextActions(x, t=PL){
    const a=[], add=(id, icon, title, sub, attrs, tone='')=>{ if(!a.some(y=>y.id===id)) a.push({id, icon, title, sub, attrs, tone}); };
    const ex=x.explore||{}, s=x.state;
    if(x.shared){ add('view','route',t('Zobacz przebieg podróży','See the journey'),'', 'data-dash-journey'); return a; }
    /* Jedno źródło gotowości: przed wyjazdem lista zaczyna się od wymaganych punktów z PVT.readiness (te same, które
       liczy pasek i karta w „Moich podróżach”), w tej samej kolejności: najpierw brakujące, potem szacunki. Pierwsze
       działanie jest więc zawsze tym, co karta podróży pokazuje jako „Brakuje: …”. */
    if(x.ready && (s==='PLANNING'||s==='PRE_DEPARTURE')){
      const R=x.ready.items||[], req=[...R.filter(i=>i.required&&i.status==='missing'), ...R.filter(i=>i.required&&i.status==='estimated')];
      for(const i of req){
        const id=i.id==='stay'?'hotel':i.id==='xfer'&&/stay/.test(i.attrs||'')?'stay':i.id;
        const tx={transport:[t('Zaplanuj dojazd','Plan getting there'), t('Lot albo przejazd do celu','A flight or a ride to your destination')],
          xfer:[t('Zaplanuj dojazd z lotniska','Plan the airport transfer'), t('Jak dostać się z lotniska do noclegu','How to get from the airport to your stay')],
          stay:[t('Zaplanuj dojazd do noclegu','Plan the ride to your stay'), x.stayFrom?t(`Z ${x.stayFrom} do noclegu`,`From ${x.stayFrom} to your stay`):''],
          hotel:i.status==='estimated'?[t('Uzupełnij adres noclegu','Add the address of your stay'), t('Bez adresu nie policzymy dojazdów','Without an address we cannot work out the rides')]:[t('Dodaj nocleg','Add your stay'), t('Hotel lub adres - start dnia i dojazdy liczymy od niego','Hotel or address - days and rides start there')],
          return:[t('Zaplanuj powrót','Plan the way back'), ''],
          docs:i.status==='estimated'?[t(`Dokończ dokumenty (${i.note})`,`Finish the documents (${i.note})`), t('Odhacz to, co już masz','Tick what you already have')]:[t('Uzupełnij dokumenty','Add your documents'), t('Dowód lub paszport, bilety, ubezpieczenie','ID or passport, tickets, insurance')]}[id]||[i.label,''];
        add(id, i.icon, tx[0], tx[1], i.attrs, id==='hotel'?'stay':'');
      }
    }
    if(s==='DEPARTURE_DAY'){
      if(x.leave) add('leave','person-walking-luggage',t(`Wyjdź z domu o ${x.leave}`,`Leave home at ${x.leave}`), x.accessTitle||t('Dojazd na lotnisko lub dworzec','Getting to the airport or station'), 'data-tp-step="go"', 'go');
      else add('journey','route',t('Sprawdź dzisiejszą podróż','Check today’s journey'), t('Godziny i kolejne etapy','Times and next stages'), 'data-dash-journey', 'go');
      if(x.xferNeeded && !x.xfer) add('xfer','bus',t('Zaplanuj dojazd z lotniska','Plan the airport transfer'), t('Autobus, pociąg albo taxi do noclegu','Bus, train or taxi to your stay'), 'data-tp-step="xfer"');
    }
    if(s==='IN_PROGRESS' && ex.today>0) add('explore', 'person-hiking', ex.todayDone?t('Kontynuuj zwiedzanie','Continue sightseeing'):t('Rozpocznij zwiedzanie','Start sightseeing'), ex.next?t(`Następne: ${ex.next}`,`Next: ${ex.next}`):'', 'data-dash-explore="today"', 'explore');
    if(s==='RETURN_DAY' && x.hotel) add('checkout','door-open',t('Wymeldowanie z noclegu','Check out of your stay'), x.checkoutTime?t(`Do ${x.checkoutTime} - sprawdź pokój i klucze`,`By ${x.checkoutTime} - check the room and keys`):t('Sprawdź godzinę wymeldowania, pokój i klucze','Check the checkout time, the room and keys'), 'data-tp-sheet="hotel"', 'stay');
    if(s==='RETURN_DAY') add('return','plane-departure',t('Przygotuj powrót','Get ready to go home'), x.retTime?t(`Wylot ${x.retTime} · wymeldowanie i dojazd na lotnisko`,`Flight ${x.retTime} · checkout and getting to the airport`):t('Wymeldowanie i dojazd','Checkout and getting there'), 'data-tp-step="ret"', 'go');
    if(s==='COMPLETED'){ add('photos','images',t('Dodaj zdjęcia z podróży','Add your trip photos'), t('Wspomnienia w jednym miejscu','Memories in one place'), 'data-tp-sheet="photos"', 'memories'); return a; }
    if(x.stayNights>0 && !x.hotel) add('hotel','bed',t('Dodaj nocleg','Add your stay'), t('Hotel lub adres - start dnia i dojazdy liczymy od niego','Hotel or address - days and rides start there'), 'data-tp-sheet="hotel"', 'stay');
    if(x.xferNeeded && !x.xfer && s!=='DEPARTURE_DAY') add('xfer','bus',t('Zaplanuj dojazd z lotniska','Plan the airport transfer'), t('Jak dostać się z lotniska do noclegu','How to get from the airport to your stay'), 'data-tp-step="xfer"');
    if(x.stayMissing && s!=='COMPLETED') add('stay','route',t('Zaplanuj dojazd do noclegu','Plan the ride to your stay'), x.stayFrom?t(`Z ${x.stayFrom} do noclegu - tego odcinka brakuje`,`From ${x.stayFrom} to your stay - this leg is missing`):t('Tego odcinka brakuje w przebiegu','This leg is missing from the journey'), 'data-tp-step="stay"');
    if(!ex.collected) add('collect','compass',t('Zbierz atrakcje','Collect places to see'), t('Zapisz, co chcesz zobaczyć - dni przypiszesz później','Save what you want to see - assign days later'), 'data-dash-explore="attr"', 'explore');
    else if(ex.unassigned) add('assign','calendar-days',t(`Przypisz ${ex.unassigned} ${ex.unassigned===1?'miejsce':ex.unassigned<5?'miejsca':'miejsc'} do dni`,`Assign ${ex.unassigned} place${ex.unassigned===1?'':'s'} to days`), t('„Rozplanuj na dni” zrobi to za Ciebie','“Spread over the days” can do it for you'), 'data-dash-explore="assign"', 'explore');
    if(s==='PLANNING' && x.alertPossible && !x.alert) add('alert','bell',t('Ustaw alert cenowy','Set a price alert'), t('Damy znać, gdy lot stanieje','We’ll tell you when the flight gets cheaper'), x.alertAttrs||'', 'alert');
    if((s==='PRE_DEPARTURE'||s==='DEPARTURE_DAY') && x.prep && x.prep.total && x.prep.done<x.prep.total && (s==='DEPARTURE_DAY'||x.daysLeft==null||x.daysLeft<=10)) add('pack','suitcase',t(`Dokończ pakowanie (${x.prep.done}/${x.prep.total})`,`Finish packing (${x.prep.done}/${x.prep.total})`), x.prep.docsLeft?t(`W tym dokumenty: ${x.prep.docsLeft}`,`Including documents: ${x.prep.docsLeft}`):'', 'data-tp-sheet="prep"', 'alert');
    if((s==='PRE_DEPARTURE'||s==='PLANNING') && x.prep && !x.prep.total) add('pack','suitcase',t('Przygotuj listę pakowania','Make a packing list'), t('Propozycja z tej podróży: dokumenty, ubrania, elektronika','A suggestion for this trip: documents, clothes, electronics'), 'data-tp-sheet="prep"');
    if(s==='PRE_DEPARTURE' && x.daysLeft!=null && x.daysLeft<=7) add('check','list-check',t('Sprawdź przebieg podróży','Check the journey'), t(`Za ${x.daysLeft} ${x.daysLeft===1?'dzień':'dni'} - godziny, dojazdy, pogoda`,`In ${x.daysLeft} day${x.daysLeft===1?'':'s'} - times, rides, weather`), 'data-dash-journey');
    if(!a.length) add('plan','calendar-days',ex.plannedDays?t('Zobacz plan zwiedzania','See the sightseeing plan'):t('Zaplanuj zwiedzanie','Plan your sightseeing'), '', 'data-dash-explore="plan"', 'explore');
    return a;
  }

  // Obraz celu w stylu akwareli: zdjęcie z artykułu o mieście (Wikipedia, zapisane na serwerze 30 dni) przepuszczone
  // przez filtr „malowania”; bez zdjęcia - ilustracja wybrana raz z nazwy (morze / góry / miasto). Nic nie jest generowane.
  function artUrl(img){ return /^https:\/\/upload\.wikimedia\.org\//.test(img||'')?img.replace(/\/(\d{2,4})px-/, '/960px-'):''; }
  function fallbackArt(name, coast){ const n=String(name||''); return coast?'coast':/(alp|tatr|zakopane|innsbruck|chamonix|mont|góry|gór|mountain|berg)/i.test(n)?'mountains':'city'; }
  // Zapasowy obraz bez zdjęcia: prosta malowana scena (morze / góry / miasto) w kolorach Podavo, zawsze taka sama
  // dla tego samego celu (ziarno z nazwy) i trzymana w pamięci - nie powstaje od nowa przy każdym otwarciu.
  const SCENES=new Map();
  function sceneSvg(kind, name){
    // A destination from the city catalogue gets its own landmark picture (assets/app.cityart.js).
    const city=root.PVCA?.url(name); if(city) return city;
    const k=`${kind}|${name}`; if(SCENES.has(k)) return SCENES.get(k);
    let seed=[...String(name)].reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0, 7); const rnd=()=>((seed=(seed*1103515245+12345)>>>0)/4294967296);
    const hill=(y,amp,col,op=1)=>{ let d=`M0 ${y}`; for(let x=0;x<=800;x+=80) d+=` Q${x+40} ${y-amp*(0.4+rnd())} ${x+80} ${y-amp*0.3*rnd()}`; return `<path d="${d} L800 300 L0 300Z" fill="${col}" opacity="${op}"/>`; };
    const sun=`<circle cx="${560+rnd()*160}" cy="${60+rnd()*40}" r="34" fill="#F4C75E" opacity=".95"/>`;
    let body='';
    if(kind==='coast') body=hill(170,60,'#8DB9A0',.9)+hill(190,40,'#5E9C82')+`<rect y="200" width="800" height="100" fill="#4F8FC0"/><path d="M0 214 Q200 204 400 214 T800 214" stroke="#BFE0F2" stroke-width="4" fill="none" opacity=".8"/><path d="M0 240 Q200 230 400 240 T800 240" stroke="#BFE0F2" stroke-width="3" fill="none" opacity=".6"/>`;
    else if(kind==='mountains') body=`<path d="M0 230 L140 90 L230 170 L360 60 L480 180 L600 80 L800 220 L800 300 L0 300Z" fill="#7E9CC0"/><path d="M360 60 L330 95 L350 92 L372 102 L390 84Z M600 80 L575 110 L600 104 L622 112Z" fill="#fff" opacity=".9"/>`+hill(240,50,'#6FA287')+hill(265,30,'#4F8A6C');
    else { let x=20, b=''; while(x<780){ const w=40+rnd()*50, h=50+rnd()*110; b+=`<rect x="${x}" y="${250-h}" width="${w}" height="${h+60}" fill="${rnd()>.5?'#5C7FA8':'#7B9AC0'}"/>`; if(rnd()>.7) b+=`<path d="M${x} ${250-h} L${x+w/2} ${230-h} L${x+w} ${250-h}Z" fill="#C2643F"/>`; x+=w+6; } body=hill(200,40,'#9CC3AE',.8)+b+`<rect y="260" width="800" height="40" fill="#3E6A9A"/>`; }
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F7E6C4"/><stop offset="1" stop-color="#CFE3F3"/></linearGradient></defs><rect width="800" height="300" fill="url(#s)"/>${sun}${body}</svg>`;
    const url='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg); SCENES.set(k,url); return url;
  }
  const PAINT_FILTER=`<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><filter id="pvPaint" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="9" xChannelSelector="R" yChannelSelector="G" result="d"/><feGaussianBlur in="d" stdDeviation="0.7" result="b"/><feComponentTransfer in="b"><feFuncR type="discrete" tableValues="0 .18 .36 .55 .74 .9 1"/><feFuncG type="discrete" tableValues="0 .18 .36 .55 .74 .9 1"/><feFuncB type="discrete" tableValues="0 .2 .4 .6 .8 .95 1"/></feComponentTransfer></filter></svg>`;

  function heroHtml({title, dest, country='', dates='', people=1, nights=0, countdown='', art='', fallback='city', base='', state, manual=false, edit=true, locked=false, renaming=false, actions='', source=null, t=PL}){
    const st=STATE_LABEL[state]||STATE_LABEL.PLANNING;
    const chips=[dates?`<span><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${esc(dates)}</span>`:'', nights?`<span><i class="fa-solid fa-moon" aria-hidden="true"></i> ${esc(t(`${nights} ${nights===1?'noc':nights<5?'noce':'nocy'}`,`${nights} night${nights===1?'':'s'}`))}</span>`:'', `<span><i class="fa-solid fa-user-group" aria-hidden="true"></i> ${esc(t(`${people} ${people===1?'osoba':people<5?'osoby':'osób'}`,`${people} ${people===1?'person':'people'}`))}</span>`].filter(Boolean).join('');
    const name=renaming?`<form class="dash-rename" data-dash-rename-form><input name="title" maxlength="80" value="${esc(title)}" aria-label="${esc(t('Nazwa podróży','Trip name'))}" required><button type="submit" class="btn-grad">${esc(t('Zapisz','Save'))}</button><button type="button" class="btn-ghost" data-dash-rename-cancel>${esc(t('Anuluj','Cancel'))}</button></form>`
      :`<h3>${esc(title)}${edit?` <button type="button" class="dash-edit" data-dash-rename aria-label="${esc(t('Zmień nazwę podróży','Rename the trip'))}"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>`:''}</h3>`;
    const pic=art?`<img class="dash-art" src="${esc(art)}" alt="" aria-hidden="true" loading="eager" decoding="async" referrerpolicy="no-referrer">`:`<img class="dash-art" src="${esc(sceneSvg(fallback, dest))}" alt="" aria-hidden="true">`;
    return `<section class="dash-hero" aria-label="${esc(t('Podróż','Trip'))}">${PAINT_FILTER}<div class="dash-art-wrap">${pic}</div>
      <div class="dash-hero-tx">
        <div class="dash-state">${locked?`<span class="dash-chip is-static"><i class="fa-solid fa-box-archive" aria-hidden="true"></i> ${esc(t('Archiwum','Archive'))}</span>`:`<button type="button" class="dash-chip" data-dash-state aria-haspopup="true" title="${esc(t('Etap podróży - zmień, jeśli się nie zgadza','Trip stage - change it if it is wrong'))}"><i class="fa-solid fa-circle${manual?'-dot':''}" aria-hidden="true"></i> ${esc(t(st[0],st[1]))}${manual?` · ${esc(t('ręcznie','manual'))}`:''} <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>`}${countdown?`<span class="dash-count">${esc(countdown)}</span>`:''}</div>
        ${name}
        <p class="dash-dest"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc([dest, country].filter(Boolean).join(', '))}</p>
        <div class="dash-chips">${chips}</div>
        ${actions?`<div class="dash-actions">${actions}</div>`:''}
      </div>${source?`<a class="dash-credit" href="${esc(source.url)}" target="_blank" rel="noopener">${esc(t('Zdjęcie: Wikipedia','Photo: Wikipedia'))}</a>`:''}</section>`;
  }
  /* Okno „Etap podróży”: skąd wziął się obecny etap, co znaczy każdy z nich, co zmienia w aplikacji i kiedy wypada według dat.
     life: {state, auto, manual, booked, day, back}; fmt: data → „13 sty”. Wybór wiersza ustawia etap. */
  const STAGE={
    PLANNING:['map', 'Układasz podróż: lot, nocleg, miejsca do zobaczenia.','You are putting the trip together: flight, stay, places to see.', 'Nagłówek odlicza dni do wyjazdu.','The header counts down to departure.'],
    PRE_DEPARTURE:['suitcase', 'Podróż jest zapisana. Czas na pakowanie i dokumenty.','The trip is saved. Time to pack and check documents.', 'Nagłówek odlicza dni do wyjazdu.','The header counts down to departure.'],
    DEPARTURE_DAY:['plane-departure', 'Dziś ruszasz w drogę.','You set off today.', 'Na karcie podróży jest przycisk „Dzisiejsza podróż” z dojazdem i godzinami.','The trip card shows “Today’s journey” with the ride and times.'],
    IN_PROGRESS:['person-hiking', 'Jesteś na miejscu.','You are there.', 'Na karcie podróży jest „Plan na dziś”, a minione punkty planu są oznaczone jako zakończone.','The trip card shows “Today’s plan”, and past items in the plan are marked as completed.'],
    RETURN_DAY:['house', 'Dziś wracasz do domu.','You go home today.', 'Na karcie podróży jest przycisk „Powrót” z godzinami i dojazdem.','The trip card shows “Going home” with times and the ride.'],
    COMPLETED:['box-archive', 'Podróż się skończyła.','The trip is over.', 'Podróż trafia do zakończonych i nie można jej edytować. Zostają zdjęcia, plan i koszty.','The trip moves to completed trips and can’t be edited. Photos, the plan and costs stay.']};
  const dayAdd=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
  function stageWhen(s, day, back, fmt, t=PL){
    if(!day) return ''; const end=back||day, n=daysBetween(day,end), span=(a,b)=>a===b?fmt(a):`${fmt(a)} - ${fmt(b)}`;
    if(s==='PRE_DEPARTURE') return t(`do ${fmt(dayAdd(day,-1))}`,`until ${fmt(dayAdd(day,-1))}`);
    if(s==='DEPARTURE_DAY') return fmt(day);
    if(s==='IN_PROGRESS') return n>1?span(dayAdd(day,1), dayAdd(end,-1)):'';
    if(s==='RETURN_DAY') return n>0?fmt(end):'';
    if(s==='COMPLETED') return t(`od ${fmt(dayAdd(end,1))}`,`from ${fmt(dayAdd(end,1))}`);
    return '';
  }
  function stageHtml(life, {fmt=String}={}, t=PL){
    const {state, auto, manual, booked=true, day='', back=''}=life, name=s=>t(...STATE_LABEL[s]);
    const why=manual?t(`Ustawiony ręcznie. Według dat byłoby: ${name(auto)}.`,`Set by hand. By the dates it would be: ${name(auto)}.`)
      :!booked?t('Podróż nie jest jeszcze zapisana w Moich podróżach, dlatego jest w planowaniu.','The trip is not saved in My trips yet, so it is being planned.')
      :day?t('Ustawiony automatycznie według dat podróży.','Set automatically from the trip dates.'):t('Podróż nie ma jeszcze dat.','The trip has no dates yet.');
    const rows=STATES.map(s=>{ const [icon, pl, en, fxPl, fxEn]=STAGE[s], on=s===state, when=booked?stageWhen(s, day, back, fmt, t):'';
      const fx=s==='COMPLETED'&&!booked?t('Podróż zostaje w Ulubionych.','The trip stays in Favourites.'):t(fxPl, fxEn);
      return `<li><button type="button" class="tm-row tm-stage${on?' on':''}" aria-pressed="${on}" data-dash-set-state="${s}"><span class="tm-ic"><i class="fa-solid fa-${icon}" aria-hidden="true"></i></span>`
        +`<span class="tm-tx"><b>${esc(name(s))}</b>${when||s===auto?`<span class="tm-tags">${when?`<span>${esc(when)}</span>`:''}${s===auto?`<span class="auto">${esc(t('według dat','by the dates'))}</span>`:''}</span>`:''}<small>${esc(t(pl, en))}</small><small>${esc(fx)}</small></span>`
        +`<i class="${on?'fa-solid fa-circle-check':'fa-regular fa-circle'} tm-mark" aria-hidden="true"></i></button></li>`; }).join('');
    return `<div class="tm-now"><small>${esc(t('Teraz','Now'))}</small><b>${esc(name(state))}</b><p>${esc(why)}</p>${manual?`<button type="button" class="btn-ghost" data-dash-set-state="${auto}"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> ${esc(t('Wróć do etapu według dat','Go back to the stage by the dates'))}</button>`:''}</div>`
      +`<p class="tm-help">${esc(t('Etap zmienia się sam. Ustaw go ręcznie, gdy coś się przesunęło, np. lot jest opóźniony. Wybór działa do następnej zmiany etapu według dat. Daty, loty i plan zostają bez zmian.','The stage changes by itself. Set it by hand when something has shifted, such as a delayed flight. Your choice lasts until the dates move the trip to the next stage. Dates, flights and the plan stay as they are.'))}</p>`
      +`<ul class="tm-list" aria-label="${esc(t('Wybierz etap','Choose a stage'))}">${rows}</ul>`;
  }

  // „Co dalej?” - pierwsza akcja jako duża karta, kolejne (do trzech) jako wiersze.
  function nextHtml(actions, t=PL){
    if(!actions.length) return '';
    const [main, ...rest]=actions;
    return `<section class="dash-next" aria-label="${esc(t('Co dalej?','What’s next?'))}"><h4 class="dash-h">${esc(t('Co dalej?','What’s next?'))}</h4>
      <button type="button" class="dash-primary tone-${esc(main.tone||'go')}" ${main.attrs}><span class="dash-pi"><i class="fa-solid fa-${esc(main.icon)}" aria-hidden="true"></i></span><span class="dash-ptx"><b>${esc(main.title)}</b>${main.sub?`<small>${esc(main.sub)}</small>`:''}</span><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>
      ${rest.length?`<ul class="dash-more">${rest.slice(0,3).map(x=>`<li><button type="button" ${x.attrs}><span class="dash-tile tone-${esc(x.tone||'stay')}"><i class="fa-solid fa-${esc(x.icon)}" aria-hidden="true"></i></span><span><b>${esc(x.title)}</b>${x.sub?`<small>${esc(x.sub)}</small>`:''}</span><i class="fa-solid fa-chevron-right dash-chev" aria-hidden="true"></i></button></li>`).join('')}</ul>`:''}</section>`;
  }

  /* Karta podróży (styl karty pokładowej): skąd → dokąd, wylot/przylot, „wyjdź z domu o”, status danych.
     Pod nią rozwijany pełny przebieg (istniejące etapy strony podróży). status: confirmed | estimated | missing */
  const STATUS={confirmed:['circle-check',['Potwierdzone','Confirmed']], scheduled:['clock',['Wg rozkładu','Scheduled']], estimated:['wave-square',['Szacunek','Estimate']], missing:['circle-question',['Brak danych','Not available']]};
  const badge=(s,t)=>{ const m=STATUS[s]||STATUS.missing; return `<span class="dash-st st-${esc(s)}"><i class="fa-solid fa-${m[0]}" aria-hidden="true"></i> ${esc(t(m[1][0],m[1][1]))}</span>`; };
  /* Każdy odcinek to osobna karta jak w zakładkach: kafelek z ikoną, tytuł i data, strzałka - klik otwiera okno etapu
     (x.step: klucz etapu w „Całym przebiegu”). Pod kartami wyróżniony pasek „Cały przebieg podróży”. */
  function journeyHtml({out=null, ret=null, leave='', leaveStatus='missing', mode='plane', flow='', open=false, locked=false, t=PL}){
    const modeIc=mode==='plane'?'plane':mode==='train'?'train':mode==='bus'?'bus':'car-side';
    const title=back=>mode==='plane'?(back?t('Lot powrotny','Return flight'):t('Lot tam','Outbound flight')):(back?t('Powrót','Return'):t('Podróż tam','Outbound'));
    const ic=back=>mode==='plane'?(back?'plane-arrival':'plane-departure'):back?'arrow-rotate-left':'arrow-right';
    const leg=(x,back)=>{ if(!x) return '';
      const tag=x.step?'button':'div', attrs=x.step?` type="button" data-tp-step="${esc(x.step)}" aria-haspopup="dialog"`:'';
      return `<${tag} class="dash-leg${back?' back':''}"${attrs}><span class="dash-leghead"><span class="dash-tile tone-${back?'nav':'stay'}"><i class="fa-solid fa-${ic(back)}" aria-hidden="true"></i></span><span class="dash-legtt"><b>${esc(title(back))}</b>${x.date?`<small>${esc(x.date)}</small>`:''}</span>${x.step?'<i class="fa-solid fa-chevron-right dash-chev" aria-hidden="true"></i>':''}</span>
        <span class="dash-pass"><span><b>${esc(x.fromCode||'')}</b><small>${esc(x.from||'')}</small><em>${esc(x.dep||'-')}</em></span><span class="dash-pass-mid" aria-hidden="true"><span class="dash-pass-ic"><i class="fa-solid fa-${modeIc}"></i></span></span><span class="dash-r"><b>${esc(x.toCode||'')}</b><small>${esc(x.to||'')}</small><em>${esc(x.arr||'-')}</em></span></span>
        <span class="dash-legmeta">${x.carrier?`<span>${esc(x.carrier)}</span>`:'<span></span>'}${badge(x.status||'missing',t)}</span></${tag}>`; };
    return `<section class="dash-journey" aria-label="${esc(t('Podróż','Journey'))}"><h4 class="dash-h">${esc(t('Twoja podróż','Your journey'))}</h4>
      <div class="dash-passcard">${leave?`<p class="dash-leave"><span class="dash-tile tone-explore"><i class="fa-solid fa-person-walking-luggage" aria-hidden="true"></i></span><span>${esc(t(`Wyjście z domu: ${leave}`,`Leave home: ${leave}`))}</span> ${badge(leaveStatus,t)}</p>`:''}${leg(out,false)}${leg(ret,true)}</div>
      ${locked?'':`<details class="dash-flow" data-dash-flow ${open?'open':''}><summary><span class="dash-tile"><i class="fa-solid fa-route" aria-hidden="true"></i></span><span class="dash-flowtt"><b>${esc(t('Cały przebieg podróży','The whole journey'))}</b><small>${esc(t('Od wyjścia z domu do powrotu','From leaving home to coming back'))}</small></span><i class="fa-solid fa-chevron-right dash-chev" aria-hidden="true"></i></summary>${flow}</details>`}</section>`;
  }

  // Plan zwiedzania - wyróżniona karta z ilustracją i liczbami z modułu Lokalne zwiedzanie.
  function exploreHtml({collected=0, plannedDays=0, unassigned=0, next='', state='PLANNING', today=0, todayDone=false, base='', t=PL}){
    const cta=state==='IN_PROGRESS'&&today?(todayDone?t('Kontynuuj zwiedzanie','Continue sightseeing'):t('Rozpocznij zwiedzanie','Start sightseeing')):collected||plannedDays?t('Zobacz plan','See the plan'):t('Zaplanuj zwiedzanie','Plan your sightseeing');
    const stat=(n,l)=>`<span><b>${n}</b><small>${esc(l)}</small></span>`;
    return `<section class="dash-explore" aria-label="${esc(t('Plan zwiedzania','Sightseeing plan'))}"><img class="dash-explore-ill" src="${esc(base)}illustrations/plan-a-trip.svg" alt="" aria-hidden="true" loading="lazy">
      <div class="dash-explore-tx"><h4>${esc(t('Plan zwiedzania','Sightseeing plan'))}</h4><p class="dash-explore-sub">${esc(t('Twój osobisty plan na miejscu','Your own plan at the destination'))}</p>
        ${collected||plannedDays?`<div class="dash-stats">${stat(collected,t('zebrane','saved'))}${stat(plannedDays,t('dni z planem','planned days'))}${stat(unassigned,t('bez dnia','unassigned'))}</div>`:`<p>${esc(t('Zbierz miejsca, rozłóż je na dni i zwiedzaj bez pośpiechu.','Collect places, spread them over the days and explore at your pace.'))}</p>`}
        ${next?`<p class="dash-nextact"><i class="fa-solid fa-flag" aria-hidden="true"></i> ${esc(t(`Następne: ${next}`,`Next: ${next}`))}</p>`:''}
        <button type="button" class="btn-grad" data-dash-explore="${state==='IN_PROGRESS'&&today?'today':collected?'plan':'attr'}">${esc(cta)}</button></div></section>`;
  }
  // Karty drugiego planu: nocleg, komunikacja, mapa, budżet (kolor wg rodzaju, bez ilustracji).
  function secondaryHtml(cards, t=PL){
    return `<section class="dash-cards" aria-label="${esc(t('Najważniejsze','Essentials'))}">${cards.map(c=>`<button type="button" class="dash-card tone-${esc(c.tone)}" ${c.attrs}><span class="dash-ci"><i class="fa-solid fa-${esc(c.icon)}" aria-hidden="true"></i></span><span class="dash-ctx"><b>${esc(c.title)}</b><small>${esc(c.sub||'')}</small></span><i class="fa-solid fa-chevron-right dash-chev" aria-hidden="true"></i></button>`).join('')}</section>`;
  }
  // Wiersze pomocnicze: alert cenowy, o miejscu, zdjęcia, ustawienia…
  function supportHtml(rows, t=PL){
    return rows.length?`<section class="dash-support" aria-label="${esc(t('Więcej','More'))}"><h4 class="dash-h">${esc(t('Więcej','More'))}</h4><ul>${rows.map(r=>`<li><button type="button" class="${r.on?'on':''}" ${r.attrs}><span class="dash-tile"><i class="fa-solid fa-${esc(r.icon)}" aria-hidden="true"></i></span><span>${esc(r.title)}</span>${r.sub?`<small>${esc(r.sub)}</small>`:''}<i class="fa-solid fa-chevron-right dash-chev" aria-hidden="true"></i></button></li>`).join('')}</ul></section>`:'';
  }
  // Kolejność sekcji zależy od etapu: najważniejsze wyżej, reszta niżej - nic nie znika.
  function order(state){
    return {PLANNING:['explore','cards','journey'], PRE_DEPARTURE:['journey','explore','cards'], DEPARTURE_DAY:['journey','cards','explore'], IN_PROGRESS:['explore','cards','journey'], RETURN_DAY:['journey','cards','explore'], COMPLETED:['cards','explore','journey']}[state]||['explore','cards','journey'];
  }

  // ---------- Cały przebieg podróży: stan każdego etapu i brakujące odcinki ----------
  /* Przy każdym punkcie przebiegu mała etykieta: „zaplanowane”, „wg rozkładu”, „pieszo 6 min” albo brak („brak transferu”,
     „brak dojazdu”, „brak noclegu”). Odcinek z centrum (koniec transferu z lotniska) do noclegu jest potrzebny, gdy
     nocleg jest dalej niż ~800 m od miejsca, w którym kończy się transfer, a transfer nie jest taksówką ani odbiorem
     (te dowożą pod drzwi). Wszystko z faktów o podróży, bez AI. */
  const WALK_OK_KM=0.8, WALK_FACTOR=1.3, WALK_KMH=4.5;
  function km(a, b){
    const P=x=>Array.isArray(x)?x:x&&x.lat!=null?[+x.lat,+x.lon]:null, p=P(a), q=P(b); if(!p||!q) return null;
    const r=Math.PI/180, dLa=(q[0]-p[0])*r, dLo=(q[1]-p[1])*r, h=Math.sin(dLa/2)**2+Math.cos(p[0]*r)*Math.cos(q[0]*r)*Math.sin(dLo/2)**2;
    return 6371*2*Math.asin(Math.min(1,Math.sqrt(h)));
  }
  // Szacunek z odległości w linii prostej: pieszo (z objazdami ulic) i taksówką (pierwsze 8 km miastem ~25 km/h, dalej ~60 km/h, plus podjazd).
  function legEstimate(dist){
    if(dist==null) return {walk:null, taxi:null, km:null};
    const road=dist*WALK_FACTOR;
    return {km:Math.round(road*10)/10, walk:Math.max(1,Math.round(road/WALK_KMH*60)), taxi:Math.max(5,Math.round(Math.min(road,8)/25*60+Math.max(0,road-8)/60*60)+5)};
  }
  /* Czy brakuje dojazdu do noclegu? x: {hotel, hotelAt, from (koniec transferu), xfer:{kind, skip}|null, plan (zapisany)}
     → {needed, planned, walk, km, est} */
  function stayLeg({hotel=false, hotelAt=null, from=null, xfer=null, plan=null}={}){
    const est=legEstimate(km(from, hotelAt));
    if(!hotel || !xfer || xfer.skip || /taxi|car|rent/i.test(String(xfer.kind||''))) return {needed:false, planned:false, walk:false, km:est.km, est};
    if(plan) return {needed:true, planned:true, walk:plan.kind==='walk', km:est.km, est};
    if(est.km!=null && est.km/WALK_FACTOR<WALK_OK_KM) return {needed:false, planned:true, walk:true, km:est.km, est};
    return {needed:true, planned:false, walk:false, km:est.km, est};
  }
  const TAG={planned:['circle-check',['zaplanowane','planned']], scheduled:['clock',['wg rozkładu','scheduled']], estimated:['wave-square',['szacunek','estimate']],
    noxfer:['triangle-exclamation',['brak transferu','missing transfer']], noaccess:['triangle-exclamation',['brak dojazdu','no ride planned']], nostay:['triangle-exclamation',['brak noclegu','no stay yet']], noret:['triangle-exclamation',['brak połączenia','no connection']]};
  // Etykieta punktu przebiegu. kind: klucz z TAG; text: własny tekst (np. „pieszo 6 min”) w stylu „zaplanowane”.
  function flowTag(kind, t=PL, text=''){
    const m=TAG[kind]; if(!m) return '';
    const bad=/^no/.test(kind);
    return `<em class="tp-tag ${bad?'tag-miss':`tag-${kind}`}"><i class="fa-solid fa-${m[0]}" aria-hidden="true"></i> ${esc(text||t(m[1][0],m[1][1]))}</em>`;
  }

  // ---------- Przygotowanie: lista pakowania i dokumenty (etap 6) ----------
  /* Lista startowa z faktów o podróży (bez AI): samolot, kraj w UE czy poza, morze, zimno/deszcz w prognozie,
     długość pobytu, dzieci w grupie… Zapisywana w podróży jako trip.prep = {pack:[{n, i:[{t, d}]}], docs:[{t, d, x}]}.
     Użytkownik odhacza, dopisuje i usuwa; „Przywróć propozycje” dokłada brakujące, niczego nie kasuje. */
  const EU=new Set(['austria','belgia','bułgaria','chorwacja','cypr','czechy','dania','estonia','finlandia','francja','grecja','hiszpania','holandia','niderlandy','irlandia','litwa','luksemburg','łotwa','malta','niemcy','polska','portugalia','rumunia','słowacja','słowenia','szwecja','węgry','włochy','austria','belgium','bulgaria','croatia','cyprus','czechia','czech republic','denmark','estonia','finland','france','greece','spain','netherlands','ireland','lithuania','luxembourg','latvia','malta','germany','poland','portugal','romania','slovakia','slovenia','sweden','hungary','italy']);
  const PLUG_G=/(wielka brytania|zjednoczone królestwo|united kingdom|irlandia|ireland|malta|cypr|cyprus)/i;
  const NON_PLN=c=>c&&!/^(polska|poland)$/i.test(c);
  function prepDefaults({plane=false, country='', nights=0, coast=false, cold=false, rain=false, car=false, people=1}={}, t=PL){
    const eu=EU.has(String(country).toLowerCase()), it=x=>({t:x, d:0});
    const docs=[it(eu||!country?t('Dowód osobisty lub paszport','ID card or passport'):t('Paszport (sprawdź ważność i wizę)','Passport (check validity and visa)')),
      ...(plane?[it(t('Karty pokładowe / odprawa online','Boarding passes / online check-in'))]:[]),
      it(t('Potwierdzenie noclegu','Accommodation confirmation')),
      it(eu?t('Karta EKUZ','EHIC card'):t('Ubezpieczenie podróżne','Travel insurance')),
      ...(eu?[it(t('Ubezpieczenie podróżne (opcjonalnie)','Travel insurance (optional)'))]:[]),
      ...(car?[it(t('Prawo jazdy i dokumenty auta','Driving licence and car papers'))]:[]),
      it(t('Karta płatnicza (i zapasowa)','Payment card (and a spare)')),
      ...(NON_PLN(country)?[it(t('Trochę gotówki w lokalnej walucie','Some cash in local currency'))]:[])];
    const clothes=[it(t('Ubrania na zmianę','Change of clothes')), it(t('Bielizna i skarpety','Underwear and socks')), it(t('Wygodne buty do chodzenia','Comfortable walking shoes')),
      ...(cold?[it(t('Ciepła kurtka, czapka','Warm jacket, hat'))]:[]), ...(rain?[it(t('Kurtka przeciwdeszczowa / parasol','Rain jacket / umbrella'))]:[]),
      ...(coast?[it(t('Strój kąpielowy, ręcznik plażowy','Swimwear, beach towel')), it(t('Okulary i krem z filtrem','Sunglasses and sunscreen'))]:[]), it(t('Piżama','Pyjamas'))];
    const tech=[it(t('Telefon i ładowarka','Phone and charger')), it(t('Powerbank','Power bank')), ...(PLUG_G.test(country)?[it(t('Przejściówka do gniazdek (typ G)','Plug adapter (type G)'))]:[]), it(t('Słuchawki','Headphones'))];
    const care=[it(t('Kosmetyczka, szczoteczka do zębów','Toiletries, toothbrush')), it(t('Leki, które bierzesz','Your medicines')), it(t('Mała apteczka','Small first-aid kit')), ...(plane?[it(t('Płyny do 100 ml w woreczku','Liquids up to 100 ml in a bag'))]:[])];
    const other=[...(people>1?[it(t('Przekąski i woda na drogę','Snacks and water for the way'))]:[]), ...(nights>=5?[it(t('Pranie: mały proszek / woreczek','Laundry: small detergent / bag'))]:[]), it(t('Klucze do domu','House keys'))];
    return {pack:[{n:t('Ubrania','Clothes'), i:clothes}, {n:t('Elektronika','Electronics'), i:tech}, {n:t('Higiena i zdrowie','Toiletries and health'), i:care}, {n:t('Inne','Other'), i:other}], docs};
  }
  // Dokłada brakujące propozycje (po nazwie), zostawia odhaczone i dopisane przez użytkownika.
  function prepMerge(cur, def){
    if(!cur) return def;
    const pack=(cur.pack||[]).map(g=>({...g, i:[...(g.i||[])]})), docs=[...(cur.docs||[])];
    for(const g of def.pack){ let mine=pack.find(x=>x.n===g.n); if(!mine){ mine={n:g.n, i:[]}; pack.push(mine); } for(const x of g.i) if(!mine.i.some(y=>y.t===x.t) && mine.i.length<20) mine.i.push(x); }
    for(const x of def.docs) if(!docs.some(y=>y.t===x.t) && docs.length<20) docs.push(x);
    return {pack:pack.slice(0,20), docs};
  }
  function prepCount(prep){ const all=[...(prep?.pack||[]).flatMap(g=>g.i||[]), ...(prep?.docs||[])]; return {done:all.filter(x=>x.d).length, total:all.length, docsLeft:(prep?.docs||[]).filter(x=>!x.d).length}; }
  function prepHtml(prep, {tab='pack', edit=true, t=PL}={}){
    const c=prepCount(prep), box=(x, key)=>`<label class="pr-item${x.d?' done':''}"><input type="checkbox" data-prep-toggle="${esc(key)}" ${x.d?'checked':''} ${edit?'':'disabled'}><span>${esc(x.t)}${x.x?`<small>${esc(x.x)}</small>`:''}</span>${edit?`<button type="button" class="pr-del" data-prep-del="${esc(key)}" aria-label="${esc(t(`Usuń: ${x.t}`,`Remove: ${x.t}`))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`:''}</label>`;
    const tabs=`<div class="xa-seg pr-tabs" role="tablist"><button type="button" role="tab" data-prep-tab="pack" class="${tab==='pack'?'on':''}" aria-selected="${tab==='pack'}"><i class="fa-solid fa-suitcase" aria-hidden="true"></i> ${esc(t('Pakowanie','Packing'))}</button><button type="button" role="tab" data-prep-tab="docs" class="${tab==='docs'?'on':''}" aria-selected="${tab==='docs'}"><i class="fa-solid fa-id-card" aria-hidden="true"></i> ${esc(t('Dokumenty','Documents'))}${c.docsLeft?` <span class="xa-count">${c.docsLeft}</span>`:''}</button></div>`;
    const body=tab==='docs'?`<div class="pr-group">${(prep.docs||[]).map((x,j)=>box(x,`d:${j}`)).join('')}${edit?`<form class="pr-add" data-prep-add="docs"><input name="t" maxlength="120" required placeholder="${esc(t('Dodaj dokument, np. bilet na prom','Add a document, e.g. ferry ticket'))}"><input name="x" maxlength="120" placeholder="${esc(t('Notatka, np. numer rezerwacji','Note, e.g. booking reference'))}"><button type="submit" class="btn-grad">${esc(t('Dodaj','Add'))}</button></form><p class="xa-note">${esc(t('Nie wpisuj tu numerów dokumentów ani kart - wystarczy, że wiesz, co zabrać.','Do not write document or card numbers here - a reminder is enough.'))}</p>`:''}</div>`
      :(prep.pack||[]).map((g,gi)=>`<fieldset class="pr-group"><legend>${esc(g.n)} <small>${(g.i||[]).filter(x=>x.d).length}/${(g.i||[]).length}</small></legend>${(g.i||[]).map((x,j)=>box(x,`p:${gi}:${j}`)).join('')}${edit?`<form class="pr-add" data-prep-add="p:${gi}"><input name="t" maxlength="120" required placeholder="${esc(t('Dodaj rzecz','Add an item'))}"><button type="submit" class="btn-ghost" aria-label="${esc(t('Dodaj','Add'))}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button></form>`:''}</fieldset>`).join('');
    return `<section class="prep"><div class="run-prog pr-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${c.total}" aria-valuenow="${c.done}"><span style="width:${c.total?Math.round(c.done/c.total*100):0}%"></span></div><p class="pr-sum">${esc(t(`Gotowe ${c.done} z ${c.total}`,`${c.done} of ${c.total} done`))}</p>${tabs}${body}${edit?`<button type="button" class="btn-ghost pr-reset" data-prep-suggest><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${esc(t('Dołóż propozycje dla tej podróży','Add suggestions for this trip'))}</button>`:''}</section>`;
  }
  // ---------- Wspólna pamięć obrazów celów (pulpit, Moje podróże, odkrywanie) ----------
  // Klucz: nazwa celu i położenie z dokładnością ~1 km. Zapisane na urządzeniu na 30 dni; obraz pochodzi z artykułu o
  // mieście (serwer trzyma go 30 dni) albo z malowanej sceny. Nic nie jest generowane przy każdej wizycie.
  const ART_KEY='pv.art.v1', ART_TTL=30*DAY;
  const artKey=(name, lat, lon)=>`${String(name||'').toLowerCase().trim()}|${lat!=null?(+lat).toFixed(2):''}|${lon!=null?(+lon).toFixed(2):''}`;
  function artRead(){ try{ return JSON.parse(root.localStorage?.getItem(ART_KEY)||'{}')||{}; }catch(e){ return {}; } }
  function artGet(key){ const v=artRead()[key]; return v&&Date.now()-v.at<ART_TTL?v:null; }
  function artPut(key, v){ try{ const all=artRead(); all[key]={...v, at:Date.now()}; const keys=Object.keys(all); if(keys.length>120) keys.sort((a,b)=>all[a].at-all[b].at).slice(0,keys.length-120).forEach(k=>delete all[k]); root.localStorage?.setItem(ART_KEY, JSON.stringify(all)); }catch(e){} }
  root.PVD=Object.assign(root.PVD||{}, {returnPlan, cityName, AIRPORT_CITY, km, legEstimate, stayLeg, flowTag, PAINT_FILTER, artKey, artGet, artPut, prepDefaults, prepMerge, prepCount, prepHtml, STATES, STATE_LABEL, tzOffset, todayAt, daysBetween, lifecycle, nextActions, artUrl, fallbackArt, sceneSvg, heroHtml, stageHtml, stageWhen, nextHtml, journeyHtml, exploreHtml, secondaryHtml, supportHtml, order, esc});
})(typeof window!=='undefined'?window:globalThis);
