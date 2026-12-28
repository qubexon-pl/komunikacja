/* „Zapytaj” poza stroną podróży: okrągły przycisk i rozmowa z Pod.AI na stronach Planuj, Kierunki, Podróże, Alerty
   i Komunikacja. Tu jest tylko wygląd (PVA); stan i działania przycisków są w app.js, odpowiedzi w src/page-ask.js. */
(function(root){
  const PL=pl=>pl;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ic=(k,cls='solid')=>`<i class="fa-${cls} fa-${k}" aria-hidden="true"></i>`;

  // Temat rozmowy na każdej stronie: tytuł w nagłówku, powitanie i propozycje pytań. „{city}” to miasto wybrane w Komunikacji.
  const PAGES={
    plan:{sub:['Planowanie podróży','Planning a trip'], hi:['Jak najlepiej dojechać?','What is the best way there?'],
      lead:['Porównam samolot, samochód, pociąg i autobus: co jest szybsze, tańsze i wygodniejsze. Wybraną opcję wpiszesz do planera.','I compare plane, car, train and coach: what is faster, cheaper and easier. You can put the option you pick into the planner.'],
      ex:[['scale-balanced','Jak najtaniej i najszybciej na city break do Pragi?','What is the cheapest and fastest way to a city break in Prague?'], ['train','Do Wiednia lepiej pociągiem czy autem?','Is Vienna better by train or by car?'], ['wallet','Gdzie na weekend do 400 zł?','Where can I go for a weekend under 400 zł?'], ['plane','Kiedy w najbliższym miesiącu najtaniej do Rzymu?','When is Rome cheapest in the next month?']]},
    destinations:{sub:['Dokąd pojechać','Where to go'], hi:['Dokąd teraz?','Where to now?'],
      lead:['Podpowiem kierunki z zapisanych cen lotów i prognozy pogody. Wybrany wpiszesz od razu do planera.','I suggest places from stored flight prices and the weather forecast. Put the one you like straight into the planner.'],
      ex:[['sun','Gdzie teraz jest słonecznie?','Where is it sunny now?'], ['temperature-high','Gdzie jest teraz najcieplej do 500 zł?','Where is it warmest now under 500 zł?'], ['landmark','Gdzie na 3 dni zwiedzania?','Where to go for 3 days of sightseeing?'], ['umbrella-beach','Gdzie nad morze w kwietniu?','Where to go to the seaside in April?']]},
    trips:{sub:['Twoje podróże','Your trips'], hi:['O którą podróż chcesz zapytać?','Which trip is it about?'],
      lead:['Wybierz podróż i zadaj pytanie. Polecone miejsce dodasz do jej planu.','Choose a trip and ask. You can add a place I recommend to its plan.'],
      ex:[['landmark','Czy jest tam muzeum z dinozaurami?','Is there a museum with dinosaurs?'], ['calendar-day','Co warto zobaczyć w jeden dzień?','What is worth seeing in one day?'], ['utensils','Gdzie zjeść coś lokalnego blisko noclegu?','Where to eat local food near my stay?'], ['plane-arrival','O której ląduję i jak dojadę do noclegu?','When do I land and how do I get to my stay?']]},
    alerts:{sub:['Ceny lotów','Flight prices'], hi:['Kiedy kupić bilet?','When to book?'],
      lead:['Sprawdzę, jak zmieniały się ceny w zapisanej historii i na ile przed wylotem było najtaniej. Dla lotu ustawisz alert.','I check how prices moved in the stored history and how long before departure they were lowest. You can set an alert for a flight.'],
      ex:[['chart-line','Jak zmieniały się ceny moich lotów?','How did the prices of my flights change?'], ['calendar-check','Kiedy najlepiej kupić bilet do Londynu?','When is the best time to book a flight to London?'], ['piggy-bank','W które dni najtaniej do Mediolanu?','Which days are cheapest to Milan?'], ['hourglass-half','Kupić teraz czy poczekać?','Book now or wait?']]},
    transit:{sub:['Komunikacja','Getting around'], hi:['Skąd i dokąd jedziesz?','Where are you going?'],
      lead:['Napisz, skąd i dokąd. Powiem, w co wsiąść, gdzie wysiąść i kiedy wyruszyć.','Tell me from where to where. I say which line to take, where to get off and when to leave.'],
      ex:[['route','Jak dojechać z dworca na rynek?','How do I get from the station to the old town?'], ['clock','Czym dojadę z dworca na lotnisko na 8:00?','How do I get from the station to the airport by 8:00?'], ['train','Jakim pociągiem jutro rano do Krakowa?','Which train to Kraków tomorrow morning?']]},
  };

  function buttonHtml({t=PL, page='plan'}={}){
    const P=PAGES[page], label=t(`Zapytaj Pod.AI: ${P.sub[0]}`,`Ask Pod.AI: ${P.sub[1]}`);
    return `<button type="button" class="xa-fab pa-fab" data-pa-open aria-haspopup="dialog" aria-label="${esc(label)}" title="${esc(label)}"><img src="/assets/onward/icons/pod-ai-chat.webp" alt="" width="60" height="60"><span>${esc(t('Zapytaj','Ask'))}</span></button>`;
  }

  const clock=s=>String(s||'').slice(11,16);
  const dur=(m,t)=>{ const h=Math.floor(m/60), r=m%60; return h?`${h} ${t('godz.','h')}${r?` ${r} min`:''}`:`${r} min`; };
  const VEH={bus:['bus','autobus','bus'], tram:['train-tram','tramwaj','tram'], metro:['train-subway','metro','metro'], rail:['train','pociąg','train'], ferry:['ferry','prom','ferry'], plane:['plane','samolot','plane'], taxi:['taxi','taksówka','taxi']};
  const chips=list=>{ const h=list.filter(Boolean).map(([i,s])=>`<span>${ic(i)} ${esc(s)}</span>`).join(''); return h?`<span class="xp-sugg-meta">${h}</span>`:''; };
  const btn=(at,act,cls,icon,label)=>`<button type="button" class="${cls}" data-pa-act="${at}:${act}">${ic(icon)} ${esc(label)}</button>`;

  // Jedna opcja z odpowiedzi. at: „numer odpowiedzi:numer karty”; trip: podróż, do której można dodać przejazd.
  function cardHtml(c, {t=PL, at='0:0', dayLabel=d=>d, trip=null, done=''}={}){
    const acts=(...b)=>done?`<span class="xp-in">${ic('circle-check')} ${esc(done)}</span>`:`<span class="xp-sugg-acts">${b.filter(Boolean).join('')}</span>`;
    if(c.type==='flight'){
      const leg=f=>f?`<small>${ic('plane')} ${esc(dayLabel(f.day))} · ${esc(f.fromLabel)} → ${esc(f.toLabel)}${clock(f.departure)?` · ${esc(clock(f.departure))}${clock(f.arrival)?`–${esc(clock(f.arrival))}`:''}`:''}</small>`:'';
      const w=c.weather;
      return `<li><span class="xp-sugg-tx"><b>${esc(c.city)}${c.country?`, ${esc(c.country)}`:''}</b>${leg(c.outbound)}${leg(c.ret)}
        ${chips([['wallet',`${c.pricePln} zł ${c.ret?t('w obie strony','return'):t('w jedną stronę','one way')}`], w&&Number.isFinite(w.max)?[w.code<=2?'sun':w.code<=48?'cloud':'cloud-rain',`${w.min}–${w.max}°C`]:null])}
        <small>${esc(t('Cena za 1 osobę, z zapisanych taryf.','Price for 1 person, from stored fares.'))}</small></span>
        ${acts(btn(at,'plan','btn-grad','plus',t('Do planera','To the planner')), btn(at,'alert','btn-ghost','bell',t('Ustaw alert','Set an alert')))}</li>`;
    }
    if(c.type==='car') return `<li><span class="xp-sugg-tx"><b>${ic('car')} ${esc(t('Samochodem','By car'))}: ${esc(c.to)}</b>
        ${chips([['clock',dur(c.minutes,t)], ['road',`${c.km} km`], ['gas-pump',t(`ok. ${c.pricePln} zł paliwo`,`about ${c.pricePln} zł fuel`)]])}
        <small>${esc(t('W jedną stronę, za cały samochód, bez opłat drogowych. Szacunek.','One way, for the whole car, without tolls. An estimate.'))}</small></span>${acts(btn(at,'plan','btn-grad','plus',t('Do planera','To the planner')))}</li>`;
    // Przejazd komunikacją: godziny i kroki „wsiądź / wysiądź”.
    const first=c.steps.find(s=>s.kind!=='walk');
    const step=s=>{ if(s.kind==='walk') return `<li class="walk">${ic('person-walking')}<span>${esc(t(`Pieszo ${s.minutes} min`,`Walk ${s.minutes} min`))}${s.to&&s.to!=='END'?` → ${esc(s.to)}`:''}</span></li>`;
      const v=VEH[s.kind]||VEH.bus;
      return `<li>${ic(v[0])}<span><b>${esc(t(v[1],v[2]))} ${esc(s.line)}</b>${s.headsign?` ${esc(t('kierunek','towards'))} ${esc(s.headsign)}`:''}
        <small>${esc(s.dep)} ${esc(t('wsiądź','get on'))}: ${esc(s.from)}</small><small>${esc(s.arr)} ${esc(t('wysiądź','get off'))}: ${esc(s.to)}${s.stops?` (${esc(t(`${s.stops}. przystanek`,`stop ${s.stops}`))})`:''}</small>${s.live&&s.delayMin>0?`<small class="late">${esc(t(`opóźnienie ${s.delayMin} min`,`${s.delayMin} min late`))}</small>`:''}</span></li>`; };
    const walkEnds=x=>x.kind!=='walk'||x.minutes>1;
    const ground=c.type==='ground';
    return `<li><span class="xp-sugg-tx"><b>${esc(c.dep)} → ${esc(c.arr)} · ${esc(dur(c.minutes,t))}</b><small>${esc(dayLabel(c.day))}${ground?` · ${esc(t('do','to'))} ${esc(c.to)}`:''}</small>
        ${chips([['right-left',c.transfers?t(`przesiadki: ${c.transfers}`,`changes: ${c.transfers}`):t('bez przesiadek','direct')], c.walkMin?['person-walking',`${c.walkMin} min`]:null])}
        <ol class="pa-steps">${c.steps.filter(walkEnds).map(step).join('')}</ol></span>
        ${acts(ground?btn(at,'plan','btn-grad','plus',t('Do planera','To the planner')):btn(at,'show','btn-grad','map-location-dot',t('Pokaż na mapie','Show on the map')),
          !ground&&trip&&first?btn(at,'trip','btn-ghost','suitcase',t(`Dodaj do: ${trip}`,`Add to: ${trip}`)):'',
          !ground&&!trip&&c.km>=40?btn(at,'plan','btn-ghost','plus',t('Zaplanuj podróż','Plan this trip')):'')}</li>`;
  }

  /* Okno rozmowy - ten sam wygląd co rozmowa o podróży (app.explore.js askHtml w trybie chat).
     trips: podróże do wyboru na stronie Podróże [{tid, title, when}], sel: wybrana. */
  function windowHtml({page='plan', t=PL, thread=[], busy=false, pending='', err='', city='', trips=[], sel='', card={}}={}){
    const P=PAGES[page], L=x=>t(x[0],x[1]), empty=!thread.length&&!busy;
    const quest=q=>`<p class="xp-q"><span class="visually-hidden">${esc(t('Ty:','You:'))}</span> ${esc(q)}</p>`;
    const paras=a=>String(a||'').split(/\n{2,}/).map(p=>`<p>${esc(p).replace(/\n/g,'<br>')}</p>`).join('');
    const turns=thread.map((h,hi)=>`<div class="xp-turn">${quest(h.q)}<div class="xp-a">${paras(h.a)}</div>
      ${h.cards?.length?`<ul class="xp-sugg">${h.cards.map((c,ci)=>cardHtml(c,{t, at:`${hi}:${ci}`, dayLabel:card.dayLabel, trip:card.tripFor?.(c)||null, done:c.done||''})).join('')}</ul>`:''}</div>`).join('');
    const wait=busy?`<div class="xp-turn">${pending?quest(pending):''}<div class="xp-a xp-typing" role="status"><span class="visually-hidden">${esc(t('Myślę nad odpowiedzią…','Thinking…'))}</span><i></i><i></i><i></i></div></div>`:'';
    const pick=page==='trips'?`<div class="xp-ex xa-chat-city" role="group" aria-label="${esc(t('Podróż','Trip'))}">${trips.map(x=>`<button type="button" class="near-cat${x.tid===sel?' on':''}" aria-pressed="${x.tid===sel}" data-pa-trip="${esc(x.tid)}">${esc(x.title)}${x.when?` · ${esc(x.when)}`:''}</button>`).join('')}</div>`:'';
    const sub=page==='transit'&&city?city:L(P.sub);
    return `<div class="xp-modal ag-modal xa-chat pa-chat" role="dialog" aria-modal="true" aria-labelledby="paTitle" id="paChat"><div class="xp-modal-box" data-pv-trap>
      <div class="ag-head"><span class="xc-av" aria-hidden="true"><img src="/assets/onward/icons/pod-ai-chat.webp" alt=""></span><h4 id="paTitle"><b>Pod.AI</b><small>${esc(sub)}</small></h4>
        ${thread.length&&!busy?`<button type="button" class="btn-ghost ag-x" data-pa-clear aria-label="${esc(t('Nowa rozmowa','New chat'))}" title="${esc(t('Nowa rozmowa','New chat'))}">${ic('pen-to-square')}</button>`:''}<button type="button" class="btn-ghost ag-x" data-pa-close aria-label="${esc(t('Zamknij','Close'))}">${ic('xmark')}</button></div>
      <div class="xc-body">${empty?`<div class="xc-hi"><span class="xc-av big" aria-hidden="true"><img src="/assets/onward/icons/pod-ai-chat.webp" alt=""></span><b>${esc(L(P.hi))}</b><p>${esc(L(P.lead))}</p></div>`:''}${pick}${turns}${wait}
        ${err?`<div class="xp-err" role="alert">${ic('circle-exclamation')} <span>${esc(err)}</span></div>`:''}
        ${empty?`<div class="xp-ex">${P.ex.map(([k,...q])=>`<button type="button" class="near-cat" data-pa-ex="${esc(L(q))}">${ic(k)} <span>${esc(L(q))}</span></button>`).join('')}</div>`:''}</div>
      <div class="xc-foot"><form class="xp-ask-form" data-pa-form autocomplete="off"><label class="visually-hidden" for="paQ">${esc(t('Twoje pytanie','Your question'))}</label><input id="paQ" name="q" maxlength="500" required enterkeyhint="send" placeholder="${esc(page==='transit'?t('np. z dworca na rynek','e.g. from the station to the old town'):t('Napisz pytanie…','Type a question…'))}" ${busy?'disabled':''}>
        <button type="submit" class="btn-grad xc-send" ${busy?'disabled':''} aria-label="${esc(t('Wyślij pytanie','Send the question'))}">${ic('arrow-up')}</button></form>
        <small class="ai-foot">${esc(t('AI może się mylić. Ceny i godziny sprawdź u przewoźnika.','AI can be wrong. Check prices and times with the carrier.'))}</small></div>
    </div></div>`;
  }

  root.PVA={PAGES, buttonHtml, cardHtml, windowHtml};
})(typeof window!=='undefined'?window:globalThis);
