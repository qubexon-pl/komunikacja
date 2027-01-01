/* Przestrzeń podróży (docs/TRIP_WORKSPACE.md): zapisana podróż jako cztery zakładki - Przegląd, Podróż, Zwiedzanie,
   Więcej - pod zwartym nagłówkiem celu. Ten moduł nie zna DOM ani serwera: składa HTML z gotowych faktów, które
   app.js liczy z wybranej podróży (nic tu nie jest wpisane na sztywno ani zmyślone). Teksty przez t(pl, en), jak
   w całej aplikacji. Wspólne klocki: nagłówek (pełny i przyklejony), zakładki, gotowość, zadania, główna akcja,
   podsumowanie lotów, karta zwiedzania, kafelki narzędzi, grupy „Więcej” i oś czasu (ta sama w przebiegu podróży
   i w planie dnia). */
(function(root){
  'use strict';
  const PL=(pl)=>pl;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ic=(name, cls='')=>`<i class="fa-solid fa-${esc(name)}${cls?' '+cls:''}" aria-hidden="true"></i>`;
  const plural=(n, one, few, many)=>n===1?one:(n%10>=2&&n%10<=4&&(n%100<10||n%100>=20))?few:many;

  /* Zakładki (reorganizacja, faza 2): Przegląd · Plan (dni i miejsca) · Budżet · Dokumenty i pakowanie, a od pierwszego
     dnia podróży także Wspomnienia (wcześniej otwierane z menu ⋮). Dawne zakładki prowadzą do nowych miejsc:
     Podróż → Plan/Dni, Zwiedzanie → Plan/Miejsca, Więcej → Przegląd (jej pozycje są w menu ⋮ i w prawej kolumnie). */
  const TABS=[['overview','table-cells-large','Przegląd','Overview'], ['plan','route','Plan','Plan'], ['budget','wallet','Budżet','Budget'], ['docs','file-lines','Dokumenty i pakowanie','Documents and packing'], ['memories','images','Wspomnienia','Memories']];
  const TAB_IDS=TABS.map(x=>x[0]);
  const OLD_TABS={journey:['plan','days'], sights:['plan','places'], more:['overview','']};
  const tabOf=v=>TAB_IDS.includes(v)?v:OLD_TABS[v]?.[0]||'overview';
  const subOf=v=>OLD_TABS[v]?.[1]||'';
  // Telefon (poniżej 600 px): cztery równe zakładki z samą ikoną, nazwa dla czytników ekranu; Wspomnienia zostają w menu ⋮.
  const SHORT={docs:['Dokumenty','Documents']};
  // Zakładka w adresie podróży (/trip?id=…#plan), żeby Wstecz wracał do poprzedniej zakładki. Przegląd - bez #.
  const HASH={'#plan':['plan','days'], '#places':['plan','places'], '#budget':['budget',''], '#documents':['docs',''], '#memories':['memories','']};
  const hashTab=h=>HASH[h]||null;
  const tabHash=(tab, sub='')=>Object.keys(HASH).find(h=>HASH[h][0]===tab && (tab!=='plan' || HASH[h][1]===(sub==='places'?'places':'days')))||'';

  // ---------- daty ----------
  // „12–15 czerwca 2027”, „28 czerwca – 3 lipca 2027”, „30 grudnia 2026 – 2 stycznia 2027”; en: „12–15 June 2027”.
  function dateRange(day, back, lang='pl'){
    // Brak albo zła data: „Termin do ustalenia” (nigdy „Invalid Date”); zły dzień powrotu - sam dzień wyjazdu.
    const ok=x=>{ const m=/^(\d{4}-\d{2}-\d{2})/.exec(String(x??'')); const v=m?Date.parse(m[1]+'T12:00:00Z'):NaN; return Number.isFinite(v)&&new Date(v).toISOString().slice(0,10)===m[1]?m[1]:''; };
    day=ok(day); back=ok(back);
    if(!day) return lang==='en'?'Date to be set':'Termin do ustalenia';
    const loc=lang==='en'?'en-GB':'pl-PL', d=new Date(day+'T12:00:00Z'), b=back&&back!==day?new Date(back+'T12:00:00Z'):null;
    const f=(x,o)=>new Intl.DateTimeFormat(loc,{timeZone:'UTC', ...o}).format(x);
    if(!b) return f(d,{day:'numeric', month:'long', year:'numeric'});
    if(d.getUTCFullYear()!==b.getUTCFullYear()) return `${f(d,{day:'numeric', month:'long', year:'numeric'})} – ${f(b,{day:'numeric', month:'long', year:'numeric'})}`;
    if(d.getUTCMonth()!==b.getUTCMonth()) return `${f(d,{day:'numeric', month:'long'})} – ${f(b,{day:'numeric', month:'long', year:'numeric'})}`;
    return `${d.getUTCDate()}–${f(b,{day:'numeric', month:'long', year:'numeric'})}`;
  }
  // Krótki zakres na telefon: „13-15 sty”, „28 cze - 3 lip”, „30 gru 2026 - 2 sty 2027”.
  function dateShort(day, back, lang='pl'){
    const ok=x=>/^\d{4}-\d{2}-\d{2}$/.test(String(x||'')) && Number.isFinite(Date.parse(x+'T12:00:00Z'));
    if(!ok(day)) return dateRange('', '', lang);
    const f=(x,y)=>new Intl.DateTimeFormat(lang==='en'?'en-GB':'pl-PL',{timeZone:'UTC', day:'numeric', month:'short', ...(y?{year:'numeric'}:{})}).format(new Date(x+'T12:00:00Z'));
    if(!ok(back)||back===day) return f(day);
    if(day.slice(0,4)!==back.slice(0,4)) return `${f(day,true)} - ${f(back,true)}`;
    return day.slice(0,7)===back.slice(0,7)?`${+day.slice(8)}-${f(back)}`:`${f(day)} - ${f(back)}`;
  }
  const nightsText=(n,t)=>t(`${n} ${plural(n,'noc','noce','nocy')}`,`${n} night${n===1?'':'s'}`);
  const peopleText=(n,t)=>t(`${n} ${plural(n,'osoba','osoby','osób')}`,`${n} ${n===1?'person':'people'}`);

  // ---------- nagłówek celu ----------
  /* Pełny nagłówek: malowany obraz celu jako tło (niższy niż dawny bohater), tekst na granatowym gradiencie, strzałka
     wstecz zamiast przycisku „Moje podróże”, ikona udostępniania, menu ⋮ (każda opcja otwiera swoje okno).
     h: {title, dest, country, dates, nights, people, stateLabel, countdown, art, back:{href, attrs, label}, share, menu,
         menuOpen, locked, manual} */
  function headerHtml(h, t=PL){
    if(h.phone) return headerPhoneHtml(h, t);
    // Układ z wzoru: granatowe tło, obraz celu po prawej (z łukiem), strzałka wstecz obok nazwy, jedna linia
    // „daty · noce · osoby”, pigułka odliczania („za 23 dni”, w podróży „dzień 2 z 3”), Udostępnij i ⋮ jako białe koła.
    const pic=`<img class="tw-art" src="${esc(h.art)}" alt="" aria-hidden="true" decoding="async" referrerpolicy="no-referrer">`;
    const line=[h.dates||'', h.nights?nightsText(h.nights,t):'', h.people?peopleText(h.people,t):''].filter(Boolean).join(' · ');
    const name=`<h1 class="tw-title">${esc(h.title)}</h1>`;
    const pill=h.pill||[h.stateLabel, h.countdown].filter(Boolean).join(' · ');
    const status=pill?`<span class="tw-status${h.manual?' manual':''}">${h.locked?ic('box-archive'):''}${esc(pill)}</span>`:'';
    return `<section class="tw-head" aria-label="${esc(t('Podróż','Trip'))}">${root.PVD?.PAINT_FILTER||''}<div class="tw-art-wrap">${pic}</div>
      <div class="tw-hrow">
        <a class="tw-icon tw-back" href="${esc(h.back.href)}" ${h.back.attrs||''} aria-label="${esc(h.back.label)}" title="${esc(h.back.label)}">${ic('arrow-left')}</a>
        <div class="tw-tx">${name}
          ${line?`<p class="tw-meta">${esc(line)}</p>`:''}
          ${h.dest?`<p class="tw-where">${esc([h.dest, h.country].filter(Boolean).join(', '))}</p>`:''}
          <div class="tw-pillrow">${status}${h.extra?`<span class="tw-wx">${h.extra}</span>`:''}</div>
        </div>
        <div class="tw-hact">
          ${/* Udostępnianie jest w menu ⋮; osobny przycisk tylko bez menu (podróż udostępniona mi: „Uczestnicy”). */''}${h.share&&!h.menu?`<button type="button" class="tw-icon tw-share light" ${h.share.attrs} aria-label="${esc(h.share.label)}" title="${esc(h.share.label)}">${ic('users')}</button>`:''}
          ${h.menu?`<button type="button" class="tw-icon light" data-tw-menu aria-haspopup="menu" aria-expanded="${!!h.menuOpen}" aria-label="${esc(t('Więcej opcji podróży','More trip options'))}" title="${esc(t('Więcej opcji','More options'))}">${ic('ellipsis-vertical')}</button>`:''}
        </div>
      </div>
      ${h.menuOpen&&h.menu?menuHtml(h.menu, t):''}
      ${h.source?`<a class="dash-credit" href="${esc(h.source.url)}" target="_blank" rel="noopener">${esc(t('Zdjęcie: Wikipedia','Photo: Wikipedia'))}</a>`:''}</section>`;
  }
  /* Telefon: niski nagłówek bez obrazu. Wstecz, nazwa w jednej linii i ⋮, pod spodem daty, noce, osoby i odliczanie.
     Pełna nazwa (ucięta wielokropkiem w nagłówku) i miejsce są na górze menu ⋮. */
  function headerPhoneHtml(h, t){
    const line=[h.shortDates||h.dates||'', h.nights?nightsText(h.nights,t):'', h.people?peopleText(h.people,t):''].filter(Boolean).join(' · ');
    const pill=h.pill||[h.stateLabel, h.countdown].filter(Boolean).join(' · ');
    const place=[h.dest, h.country].filter(Boolean).join(', ');
    return `<section class="tw-head is-phone${h.menu?'':' no-menu'}" aria-label="${esc(t('Podróż','Trip'))}">
      <div class="tw-hrow">
        <a class="tw-icon tw-back" href="${esc(h.back.href)}" ${h.back.attrs||''} aria-label="${esc(h.back.label)}" title="${esc(h.back.label)}">${ic('arrow-left')}</a>
        <h1 class="tw-title">${esc(h.title)}</h1>
        ${h.share&&!h.menu?`<button type="button" class="tw-icon tw-share light" ${h.share.attrs} aria-label="${esc(h.share.label)}" title="${esc(h.share.label)}">${ic('users')}</button>`:''}
        ${h.menu?`<button type="button" class="tw-icon" data-tw-menu aria-haspopup="menu" aria-expanded="${!!h.menuOpen}" aria-label="${esc(t('Więcej opcji podróży','More trip options'))}" title="${esc(t('Więcej opcji','More options'))}">${ic('ellipsis-vertical')}</button>`:''}
      </div>
      <div class="tw-hline">${line?`<p class="tw-meta">${esc(line)}</p>`:''}${pill?`<span class="tw-status${h.manual?' manual':''}">${h.locked?ic('box-archive'):''}${esc(pill)}</span>`:''}${h.extra?`<span class="tw-wx">${h.extra}</span>`:''}</div>
      ${h.menuOpen&&h.menu?menuHtml(h.menu, t, `<div class="tw-menu-name" role="presentation"><b>${esc(h.title)}</b>${place?`<small>${esc(place)}</small>`:''}</div>`):''}</section>`;
  }
  function menuHtml(items, t=PL, top=''){
    return `<div class="tw-menu" role="menu" aria-label="${esc(t('Opcje podróży','Trip options'))}">${top}${items.map(x=>`<button type="button" role="menuitem" class="${x.danger?'danger':''}" ${x.attrs}>${ic(x.icon)} ${esc(x.label)}</button>`).join('')}</div>`;
  }
  // Przyklejony zwarty nagłówek (po przewinięciu obrazu) i zakładki podróży - jeden pasek, żeby nic na siebie nie wchodziło.
  // primary: the overview's main action, shown on the same row as the tabs from 768 px (the phone keeps it in the page).
  // phone: niski granatowy pasek (nazwa i krótkie daty), zakładki w czterech równych kolumnach i - w Planie - drugi wiersz (row).
  function stickyHtml({title, sub='', back, tab='overview', primary=null, memories=false, phone=false, row=''}, t=PL){
    if(phone) return `<div class="tw-sticky is-phone" data-tw-sticky>
      <div class="tw-mini" aria-hidden="true"><a class="tw-icon sm" href="${esc(back.href)}" ${back.attrs||''} tabindex="-1">${ic('arrow-left')}</a><b>${esc(title)}</b>${sub?`<small>${esc(sub)}</small>`:''}</div>
      <div class="tw-bar">${tabsHtml(tab, t, {phone:true})}</div>${row}</div>`;
    return `<div class="tw-sticky" data-tw-sticky>
      <div class="tw-mini" aria-hidden="true"><a class="tw-icon sm" href="${esc(back.href)}" ${back.attrs||''} tabindex="-1">${ic('arrow-left')}</a><span class="tw-mini-tx"><b>${esc(title)}</b>${sub?`<small>${esc(sub)}</small>`:''}</span></div>
      <div class="tw-bar">${tabsHtml(tab, t, {memories})}${primary?`<button type="button" class="tw-primary tw-bar-primary" ${primary.attrs}>${ic(primary.icon)} <span>${esc(primary.label)}</span></button>`:''}</div></div>`;
  }
  function tabsHtml(current, t=PL, {memories=false, phone=false}={}){
    const cur=tabOf(current), list=TABS.filter(([id])=>id!=='memories'||(!phone&&(memories||cur==='memories')));
    // Wspomnienia na telefonie nie mają swojej zakładki: żadna nie jest wtedy zaznaczona, a klawiatura wchodzi na pierwszą.
    if(phone) return `<nav class="tw-tabs" role="tablist" aria-label="${esc(t('Widoki podróży','Trip views'))}">${list.map(([id,icon,pl,en],i)=>{ const name=esc(t(...(SHORT[id]||[pl,en]))); return `<button type="button" role="tab" id="tw-tab-${id}" aria-controls="tw-panel" aria-selected="${id===cur}" tabindex="${id===cur||(cur==='memories'&&!i)?0:-1}" class="${id===cur?'on':''}" data-dash-tab="${id}" aria-label="${name}" title="${name}">${ic(icon)}</button>`; }).join('')}</nav>`;
    return `<nav class="tw-tabs" role="tablist" aria-label="${esc(t('Widoki podróży','Trip views'))}">${list.map(([id,icon,pl,en])=>`<button type="button" role="tab" id="tw-tab-${id}" aria-controls="tw-panel" aria-selected="${id===cur}" tabindex="${id===cur?0:-1}" class="${id===cur?'on':''}" data-dash-tab="${id}">${ic(icon)}<span>${esc(t(pl,en))}</span></button>`).join('')}</nav>`;
  }

  // ---------- gotowość ----------
  /* R: wynik PVT.readiness (jedno liczenie w całej aplikacji). Zwinięta: „4 z 5 elementów przygotowanych” i pasek;
     rozwinięta: każdy punkt z ikoną, statusem słownym (nie tylko kolorem) i przejściem do miejsca, gdzie się go uzupełnia. */
  function readinessHtml(R, {open=false, labels={}}={}, t=PL){
    if(!R) return '';
    const pct=R.of?Math.round(R.ready/R.of*100):100, tx=labels||{};
    const items=open?`<ul class="tw-ready-list">${R.items.map(i=>`<li><button type="button" ${i.attrs}>${ic(i.icon,'tw-ri')}<span class="tw-rl">${esc(i.label)}${i.note?`<small>${esc(i.note)}</small>`:''}</span><span class="tw-st st-${esc(i.status)}">${esc(t(...(tx[i.status]||[i.status,i.status])))}</span></button></li>`).join('')}</ul>`:'';
    return `<section class="tw-card tw-ready${R.done?' done':''}" aria-label="${esc(t('Gotowość podróży','Trip readiness'))}">
      <button type="button" class="tw-ready-head" data-tw-ready aria-expanded="${open}">
        <span class="tw-ready-tx"><b>${esc(t('Gotowość podróży','Trip readiness'))}</b><small>${esc(t(`${R.ready} z ${R.of} ${R.of===1?'elementu przygotowanego':'elementów przygotowanych'}`,`${R.ready} of ${R.of} item${R.of===1?'':'s'} ready`))}</small></span>
        <span class="tw-ready-pct">${pct}%</span>
        <span class="tw-ready-more">${esc(open?t('Zwiń','Hide'):t('Sprawdź szczegóły','See details'))} ${ic(open?'chevron-up':'chevron-down')}</span>
        <span class="tw-bar-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(t('Gotowość','Readiness'))}"><span style="width:${pct}%"></span></span>
      </button>${items}</section>`;
  }

  // ---------- zadania „Co dalej?” ----------
  // actions: z PVD.nextActions (z faktów, bez AI). Zwarta lista; cały wiersz jest przyciskiem. Bez zadań - potwierdzenie.
  function tasksHtml(actions, {done=false, during=false}={}, t=PL){
    if(!actions.length) return done?`<section class="tw-card tw-done" role="status">${ic('circle-check')}<span><b>${esc(t('Twoja podróż jest gotowa!','Your trip is ready!'))}</b><small>${esc(t('Wszystko, co potrzebne, jest zaplanowane.','Everything you need is planned.'))}</small></span></section>`:'';
    const urgent=new Set(['leave','xfer','stay','hotel','checkout','return']);
    const head=during?t('Co dalej?','What’s next?'):t('Do przygotowania','To do');
    return `<section class="tw-card tw-tasks" aria-label="${esc(head)}"><h4 class="tw-h">${esc(head)} <small>· ${esc(t(`${actions.length} ${plural(actions.length,'zadanie','zadania','zadań')}`,`${actions.length} task${actions.length===1?'':'s'}`))}</small></h4>
      <ul>${actions.slice(0,5).map(a=>`<li><button type="button" class="tw-row" ${a.attrs}><span class="tw-ti tone-${esc(a.tone||'stay')}">${ic(a.icon)}</span><span class="tw-rtx"><b>${esc(a.title)}</b>${a.sub?`<small>${esc(a.sub)}</small>`:''}</span>${urgent.has(a.id)?`<span class="tw-prio" title="${esc(t('Ważne','Important'))}"><span class="visually-hidden">${esc(t('Ważne','Important'))}</span></span>`:''}${ic('chevron-right','tw-chev')}</button></li>`).join('')}</ul></section>`;
  }

  // ---------- główna akcja ----------
  /* Jedna wyróżniona akcja na ekranie, zależna od etapu i postępu:
     przed wyjazdem - Dokończ przygotowania / Zobacz plan podróży; w podróży - Rozpocznij / Kontynuuj zwiedzanie /
     Kontynuuj podróż; po powrocie - Stwórz fotoksiążkę. */
  function primaryAction({state='PLANNING', tasks=[], explore={}, shared=false, locked=false}, t=PL){
    if(locked || state==='COMPLETED') return {id:'book', icon:'book-open', label:t('Stwórz fotoksiążkę','Make a photo book'), attrs:'data-tw-photobook'};
    if(shared) return {id:'journey', icon:'route', label:t('Zobacz plan podróży','See the travel plan'), attrs:'data-dash-tab="plan" data-tw-sub="days"'};
    const ex=explore||{};
    if(state==='IN_PROGRESS' || ((state==='DEPARTURE_DAY'||state==='RETURN_DAY') && ex.today>0)){
      if(ex.today>0) return ex.todayDone||ex.running?{id:'continue', icon:'person-hiking', label:t('Kontynuuj zwiedzanie','Continue sightseeing'), attrs:'data-dash-explore="today"'}:{id:'start', icon:'person-hiking', label:t('Rozpocznij zwiedzanie','Start sightseeing'), attrs:'data-dash-explore="today"'};
      return {id:'journey', icon:'route', label:t('Kontynuuj podróż','Continue the journey'), attrs:'data-dash-tab="plan" data-tw-sub="days"'};
    }
    if(state==='DEPARTURE_DAY' || state==='RETURN_DAY') return {id:'journey', icon:'route', label:t('Kontynuuj podróż','Continue the journey'), attrs:'data-dash-tab="plan" data-tw-sub="days"'};
    const first=tasks[0];
    if(first) return {id:'prep', icon:'list-check', label:t('Dokończ przygotowania','Finish getting ready'), attrs:first.attrs};
    return {id:'journey', icon:'route', label:t('Zobacz plan podróży','See the travel plan'), attrs:'data-dash-tab="plan" data-tw-sub="days"'};
  }
  const primaryHtml=a=>a?`<button type="button" class="tw-primary" ${a.attrs}>${ic(a.icon)} <span>${esc(a.label)}</span></button>`:'';

  // ---------- podsumowanie podróży (loty albo dojazd) ----------
  /* Jedna zwarta karta na oba kierunki: godziny są najmocniejsze, kody i miasta czytelne. Stan danych tylko z faktów:
     „Według rozkładu” (rozkład przewoźnika), nigdy „na żywo”, bo tu nie ma danych w czasie rzeczywistym.
     j: {mode:'plane'|'train'|'bus'|'car', carrier, out, ret} - out/ret: {date, dep, arr, fromCode, toCode, from, to, step, status} */
  function journeySummaryHtml(j, t=PL){
    if(!j || (!j.out && !j.ret)) return `<section class="tw-card tw-jsum empty"><h4 class="tw-h">${esc(t('Podróż','Journey'))}</h4><p class="tw-muted">${esc(t('Nie ma jeszcze zapisanego dojazdu. Uzupełnij go w planerze.','No journey saved yet. Add it in the planner.'))}</p><button type="button" class="btn-ghost" data-tp-plan>${ic('pen')} ${esc(t('Edytuj w planerze','Edit in the planner'))}</button></section>`;
    const plane=j.mode==='plane', mic=plane?'plane':j.mode==='train'?'train':j.mode==='bus'?'bus':'car-side';
    const head=plane?t('Loty','Flights'):t('Przejazd','Travel');
    const row=(x,back)=>{ if(!x) return '';
      const lbl=plane?(back?t('Lot powrotny','Return flight'):t('Lot tam','Outbound flight')):(back?t('Powrót','Return'):t('Tam','Outbound'));
      const tag=x.step?'button':'div';
      return `<${tag} class="tw-way"${x.step?` type="button" data-tp-step="${esc(x.step)}" aria-haspopup="dialog"`:''}><small class="tw-way-l">${esc(lbl)}${x.date?` - ${esc(x.date)}`:''}</small>
        <span class="tw-way-r"><b class="tw-time">${esc(x.dep||'-')}</b><span class="tw-code" title="${esc(x.from||'')}">${esc(x.fromCode||x.from||'')}</span><span class="tw-arrow" aria-hidden="true">${ic(mic)}</span><span class="tw-code" title="${esc(x.to||'')}">${esc(x.toCode||x.to||'')}</span><b class="tw-time">${x.arrDate?`<small class="tw-date">${esc(x.arrDate)}</small> `:''}${esc(x.arr||'-')}</b></span>
        ${plane&&(x.from||x.to)?`<small class="tw-cities">${esc(x.from||'')} → ${esc(x.to||'')}</small>`:''}</${tag}>`; };
    const st=[j.out,j.ret].filter(Boolean).every(x=>x.status==='scheduled')?t('Według rozkładu','Scheduled'):[j.out,j.ret].some(x=>x&&x.status==='missing')?t('Brak części danych','Some details missing'):t('Szacunek','Estimate');
    return `<section class="tw-card tw-jsum" aria-label="${esc(head)}"><h4 class="tw-h">${ic(mic,'tw-hi')} ${esc(head)}${j.carrier?` · ${esc(j.carrier)}`:''}</h4>
      ${row(j.out,false)}${row(j.ret,true)}
      <div class="tw-jfoot"><span class="tw-st st-${[j.out,j.ret].filter(Boolean).every(x=>x.status==='scheduled')?'planned':'estimated'}">${ic('clock')} ${esc(st)}</span><button type="button" class="tw-link" data-dash-tab="journey">${esc(t('Szczegóły','Details'))} ${ic('arrow-right')}</button></div></section>`;
  }

  // ---------- plan zwiedzania (podsumowanie) ----------
  function sightsSummaryHtml({collected=0, plannedDays=0, unassigned=0, next='', active=false, base='', locked=false}, t=PL){
    const m=(n,l,attrs='')=>`<span class="tw-metric"${attrs}><b>${n}</b><small>${esc(l)}</small></span>`;
    const any=collected||plannedDays;
    return `<section class="tw-card tw-sights" aria-label="${esc(t('Plan zwiedzania','Sightseeing plan'))}"><img class="tw-sights-ill" src="${esc(base)}illustrations/plan-a-trip.svg" alt="" aria-hidden="true" loading="lazy">
      <h4 class="tw-ttl">${esc(t('Plan zwiedzania','Sightseeing plan'))}</h4><p class="tw-sub">${esc(t('Twój osobisty przewodnik','Your personal guide'))}</p>
      ${any?`<div class="tw-metrics">${m(collected,t(`${plural(collected,'zebrane miejsce','zebrane miejsca','zebranych miejsc')}`,`place${collected===1?'':'s'} saved`))}${m(plannedDays,t(`${plural(plannedDays,'dzień z planem','dni z planem','dni z planem')}`,`day${plannedDays===1?'':'s'} planned`))}${m(unassigned,t(`${plural(unassigned,'miejsce bez dnia','miejsca bez dnia','miejsc bez dnia')}`,`without a day`))}</div>`:`<p class="tw-muted">${esc(t('Zbierz miejsca, rozłóż je na dni i zwiedzaj bez pośpiechu.','Collect places, spread them over the days and explore at your pace.'))}</p>`}
      ${next?`<p class="tw-nextplace">${ic('location-dot')} ${esc(active?t(`Następne miejsce: ${next}`,`Next place: ${next}`):t(`Pierwsze miejsce: ${next}`,`First place: ${next}`))}</p>`:''}
      <button type="button" class="tw-link strong" data-dash-tab="sights">${esc(locked?t('Zobacz odwiedzone miejsca','See visited places'):any?t('Zobacz plan zwiedzania','See the sightseeing plan'):t('Zaplanuj zwiedzanie','Plan your sightseeing'))} ${ic('arrow-right')}</button></section>`;
  }

  // ---------- narzędzia podróży ----------
  // Jeden kafelek wielokrotnego użytku: ikona na delikatnym tle kategorii nad tekstem, tytuł, 1–2 linie, wskaźnik.
  function toolCardHtml(c){ return `<button type="button" class="tw-tool tone-${esc(c.tone)}" ${c.attrs}><span class="tw-tool-ic">${ic(c.icon)}</span><b>${esc(c.title)}</b>${c.sub?`<small>${esc(c.sub)}</small>`:''}${ic('chevron-right','tw-chev')}</button>`; }
  function toolsHtml(cards, t=PL){ return cards.length?`<section class="tw-tools" aria-label="${esc(t('Narzędzia podróży','Travel tools'))}"><h4 class="tw-h">${esc(t('Narzędzia podróży','Travel tools'))}</h4><div class="tw-tool-grid">${cards.map(toolCardHtml).join('')}</div></section>`:''; }

  // ---------- Więcej ----------
  // groups: [{title, rows:[{icon, title, sub, attrs, danger}]}] - usuwanie podróży tylko w „Ustawieniach podróży”.
  function moreHtml(groups, t=PL){
    return groups.filter(g=>g.rows.length).map(g=>`<section class="tw-card tw-group${g.danger?' danger':''}" aria-label="${esc(g.title)}"><h4 class="tw-h">${esc(g.title)}</h4><ul>${g.rows.map(r=>`<li><button type="button" class="tw-row${r.danger?' danger':''}" ${r.attrs}><span class="tw-ti tone-${esc(r.tone||'plain')}">${ic(r.icon)}</span><span class="tw-rtx"><b>${esc(r.title)}</b>${r.sub?`<small>${esc(r.sub)}</small>`:''}</span>${ic('chevron-right','tw-chev')}</button></li>`).join('')}</ul></section>`).join('');
  }

  // ---------- oś czasu (wspólna) ----------
  /* Timeline / TimelineItem: kolumna czasu po lewej, mały znacznik z ikoną, cienki łącznik, tytuł mocniejszy niż
     reszta, jedna linia miejsca, status słowny i strzałka. Szczegóły otwierają się w oknie (na telefonie od dołu).
     groups: [{label, sub, items:[{time, icon, title, place, status, statusText, attrs, tone, soft}]}] */
  const ST_IC={planned:'clock', scheduled:'clock', estimated:'wave-square', missing:'circle-exclamation', optional:'circle-minus', confirmed:'circle-check', done:'circle-check'};
  function timelineItemHtml(x){
    const tag=x.attrs?'button':'div';
    // x.quick: szybka akcja obok wiersza (np. „Zmień lot”) - osobny przycisk, nie w środku wiersza-przycisku.
    const quick=x.quick?`<button type="button" class="tw-tl-quick" ${x.quick.attrs}>${ic(x.quick.icon||'pen')} <span>${esc(x.quick.label)}</span></button>`:'';
    return `<li class="tw-ti-item${x.soft?' soft':''}${x.compact?' compact':''}${x.status==='missing'?' gap':''}${quick?' has-quick':''}"><${tag} class="tw-tl-row"${x.attrs?` type="button" ${x.attrs}`:''}><span class="tw-tl-time">${esc(x.time||'')}</span><span class="tw-tl-mark tone-${esc(x.tone||'stay')}">${ic(x.icon||'circle')}</span><span class="tw-tl-tx"><b>${esc(x.title)}</b>${x.place?`<small>${esc(x.place)}</small>`:''}${x.statusText?`<span class="tw-st st-${esc(x.status||'planned')}">${ic(ST_IC[x.status]||'clock')} ${esc(x.statusText)}</span>`:''}</span>${x.attrs?ic('chevron-right','tw-chev'):''}</${tag}>${quick}</li>`;
  }
  function timelineHtml(groups, t=PL, {fold=false, closed=null}={}){
    // fold: każdy dzień da się zwinąć (<details>); closed: dni zwinięte (zbiór kluczy dnia).
    const day=g=>{
      const head=`${esc(g.label)}${g.sub?` <small>${esc(g.sub)}</small>`:''}`, list=`<ol class="tw-tl">${g.items.map(timelineItemHtml).join('')}</ol>`;
      if(!fold) return `<section class="tw-tl-day" aria-label="${esc(g.label)}"><h4 class="tw-tl-date">${head}</h4>${list}</section>`;
      const n=g.items.length, gaps=g.items.filter(x=>x.status==='missing').length;
      return `<details class="tw-tl-day tw-tl-fold" data-tw-fold="${esc(g.day||'')}"${closed?.has(g.day||'')?'':' open'}><summary class="tw-tl-date">${head}<span class="tw-tl-count">${esc(t(`${n} ${n===1?'pozycja':n%10>=2&&n%10<=4&&(n%100<10||n%100>=20)?'pozycje':'pozycji'}`,`${n} item${n===1?'':'s'}`))}${gaps?` · <b class="tw-tl-gaps">${esc(t(`${gaps} do uzupełnienia`,`${gaps} to fill in`))}</b>`:''}</span>${ic('chevron-down','tw-tl-chev')}</summary>${list}</details>`;
    };
    return `<div class="tw-timeline">${groups.map(day).join('')}</div>`;
  }
  /* Obok osi czasu (od 1200 px): ile pozycji ma który status, lista tego, co wymaga uzupełnienia (te same akcje co na
     osi), i mapa podróży. Statusy słowne, nie tylko kolorem. */
  function journeyAsideHtml(items, t=PL){
    const order=['missing','estimated','scheduled','planned','confirmed','done','optional'];
    const count=new Map(); for(const x of items||[]) if(x.status&&x.statusText){ const c=count.get(x.status)||{n:0, text:x.statusText}; c.n++; count.set(x.status,c); }
    const stats=order.filter(k=>count.has(k)).map(k=>`<li><span class="tw-st st-${k}">${ic(ST_IC[k]||'clock')} ${esc(count.get(k).text)}</span><b>${count.get(k).n}</b></li>`).join('');
    const gaps=(items||[]).filter(x=>x.status==='missing' && x.attrs);
    return `<aside class="tw-jaside" aria-label="${esc(t('Podsumowanie przebiegu','Journey summary'))}">
      ${stats?`<section class="tw-card"><h4 class="tw-h">${esc(t('Statusy','Statuses'))}</h4><ul class="tw-jstats">${stats}</ul></section>`:''}
      ${gaps.length?`<section class="tw-card"><h4 class="tw-h">${esc(t('Do uzupełnienia','To fill in'))}</h4><ul class="tw-jgaps">${gaps.map(x=>`<li><button type="button" class="tw-jgap" ${x.attrs}>${ic(x.icon||'circle')}<span><b>${esc(x.title)}</b>${x.place?`<small>${esc(x.place)}</small>`:''}</span>${ic('chevron-right','tw-chev')}</button></li>`).join('')}</ul></section>`:''}
      <button type="button" class="tw-jmap" data-tp-sheet="map">${ic('map')} ${esc(t('Mapa podróży','Trip map'))}</button>
    </aside>`;
  }
  // Pozycje przebiegu (z dniem) → grupy po dniach, w kolejności; pozycja bez dnia trafia do poprzedniej grupy.
  function groupByDay(items, labelOf){
    const out=[]; let cur=null;
    for(const x of items){ const d=x.day||cur?.day||''; if(!cur || cur.day!==d){ cur={day:d, label:labelOf(d), items:[]}; out.push(cur); } cur.items.push(x); }
    return out;
  }

  // ---------- Wiersze przebiegu (Plan/Dni) ----------
  /* Wspólny wiersz: godzina | ikona | tytuł z jedną linią pod spodem | etykieta stanu. Wiersz z attrs otwiera
     szczegóły; quick: mała akcja obok (np. „Zmień lot”). Godzina liczona przez aplikację bez wartości → „--:--”. */
  const chipOf=r=>r.statusText?`<span class="tw-chip st-${esc(r.status||'planned')}">${esc(r.statusText)}</span>`:'';
  function stepRowHtml(r, phone=false){
    const tag=r.attrs?'button':'div';
    // Dojście, przerwa: spokojny wiersz z własnymi godzinami między miejscami.
    if(r.leg) return `<li class="tw-step tw-way"><span class="tw-way-ic">${ic(r.icon||'route')}</span><span class="tw-way-tx"><b>${esc(r.range)}</b> <span>${esc(r.title)}</span>${r.sub?` <small>${esc(r.sub)}</small>`:''}</span></li>`;
    // Miejsce ze zwiedzania: numer w dniu, godziny od-do, nazwa i czas na miejscu.
    if(r.range){
      const cam=r.quick?`<button type="button" class="tw-step-quick" ${r.quick.attrs}>${ic(r.quick.icon||'pen')} <span class="visually-hidden">${esc(r.quick.label)}</span></button>`:'';
      return `<li class="tw-step tw-visit${r.done?' done':''}"><${tag} class="tw-step-row"${r.attrs?` type="button" ${r.attrs}`:''}><span class="tw-n">${r.done?ic('check'):esc(r.n)}</span><span class="tw-step-tx"><span class="tw-range">${esc(r.range)}</span><b>${esc(r.title)}</b>${r.sub?`<small>${esc(r.sub)}</small>`:''}</span></${tag}>${cam}</li>`;
    }
    if(phone){
      // Telefon: etykieta stanu obok tytułu (pod nim, gdy się nie mieści), szybka akcja (aparat) jako sama ikona.
      const cam=r.quick?`<button type="button" class="tw-step-quick" ${r.quick.attrs}>${ic(r.quick.icon||'pen')} <span class="visually-hidden">${esc(r.quick.label)}</span></button>`:'';
      return `<li class="tw-step is-phone${r.status==='missing'?' gap':''}"><${tag} class="tw-step-row"${r.attrs?` type="button" ${r.attrs}`:''}><span class="tw-step-time">${esc(r.time||(r.calc?'--:--':''))}</span><span class="tw-step-ic">${ic(r.icon||'circle')}</span><span class="tw-step-tx"><span class="tw-step-t"><b>${esc(r.title)}</b>${chipOf(r)}</span>${r.sub?`<small>${esc(r.sub)}</small>`:''}</span></${tag}>${cam}</li>`;
    }
    const body=`<span class="tw-step-time">${esc(r.time||(r.calc?'--:--':''))}</span><span class="tw-step-ic">${ic(r.icon||'circle')}</span><span class="tw-step-main"><span class="tw-step-tx"><b>${esc(r.title)}</b>${r.sub?`<small>${esc(r.sub)}</small>`:''}</span>${chipOf(r)}</span>`;
    const quick=r.quick?`<button type="button" class="tw-step-quick" ${r.quick.attrs}>${ic(r.quick.icon||'pen')} <span>${esc(r.quick.label)}</span></button>`:'';
    return `<li class="tw-step${r.status==='missing'?' gap':''}${quick?' has-quick':''}"><${tag} class="tw-step-row"${r.attrs?` type="button" ${r.attrs}`:''}>${body}</${tag}>${quick}</li>`;
  }

  // ---------- Przegląd: najważniejsze punkty ----------
  // Miejscowość z etykiety adresu: „Lwowska 12, 35-301 Rzeszów, Polska” → „Rzeszów”, „Zurych, Szwajcaria” → „Zurych”.
  let COUNTRIES=null;
  function isCountry(name){
    if(!COUNTRIES){ COUNTRIES=new Set(); const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      try{ for(const lang of ['pl','en']){ const names=new Intl.DisplayNames([lang],{type:'region', fallback:'none'}); for(const a of A) for(const b of A){ const n=names.of(a+b); if(n) COUNTRIES.add(n.toLowerCase()); } } }catch(e){} }
    return COUNTRIES.has(String(name).toLowerCase());
  }
  function placeCity(label){
    const parts=String(label||'').split(',').map(x=>x.trim()).filter(Boolean);
    if(parts.length>1 && isCountry(parts[parts.length-1])) parts.pop();
    return (parts[parts.length-1]||'').replace(/^\d{2}-\d{3}\s+/,'');
  }
  /* Prosta lista: ikona | co to jest i nazwa | data, a pod nią godzina albo liczba nocy.
     rows: [{icon, label, value, sub, date, time, attrs, gap}] - gap: brak do uzupełnienia (np. „Dodaj nocleg”). */
  // Jedna kategoria Przeglądu: karta z nagłówkiem i wierszami. Każda ma swój znak i kolor (cat-…), ten sam w ikonach jej wierszy.
  const ESS_IC={go:'suitcase-rolling', stay:'moon', back:'rotate-left', prep:'list-check'};
  const essCard=(cat, title, lis, cls='')=>`<section class="tw-card tw-ess cat-${cat}${cls}" aria-label="${esc(title)}"><h2 class="tw-ch tw-ess-h"><span class="tw-ess-hic">${ic(ESS_IC[cat])}</span>${esc(title)}</h2><ol>${lis}</ol></section>`;
  function essentialsHtml(rows, t=PL){
    const head=t('Najważniejsze informacje','Trip essentials');
    if(!rows?.length) return `<section class="tw-card tw-ess empty" aria-label="${esc(head)}"><p class="tw-muted">${esc(t('Nie ma jeszcze zapisanego dojazdu. Uzupełnij go w planerze.','No journey saved yet. Add it in the planner.'))}</p><button type="button" class="tw-btn" data-tp-plan>${ic('pen')} ${esc(t('Edytuj w planerze','Edit in the planner'))}</button></section>`;
    const row=r=>{ const tag=r.attrs?'button':'div';
      return `<li${r.gap?' class="gap"':''}><${tag} class="tw-ess-row"${r.attrs?` type="button" ${r.attrs}`:''}><span class="tw-ess-ic">${ic(r.icon)}</span><span class="tw-ess-tx"><small>${esc(r.label)}</small><b>${esc(r.value)}</b>${r.sub?`<small>${esc(r.sub)}</small>`:''}</span>${r.date||r.time?`<span class="tw-ess-when">${r.date?`<b>${esc(r.date)}</b>`:''}${r.time?`<small>${esc(r.time)}</small>`:''}</span>`:''}</${tag}></li>`; };
    // Kategorie: Dojazd (dom, loty i przejazdy, cel), Nocleg, Powrót (droga powrotna, dom). Pustej kategorii nie ma.
    const inCat=c=>rows.filter(r=>(r.cat||'go')===c), stays=inCat('stay');
    return [['go',t('Dojazd','Getting there')],['stay',stays.length>1?t('Noclegi','Stays'):t('Nocleg','Stay')],['back',t('Powrót','Return')]]
      .map(([c,title])=>[c,title,inCat(c)]).filter(([,,list])=>list.length).map(([c,title,list])=>essCard(c, title, list.map(row).join(''))).join('');
  }

  /* Podsumowanie pod przebiegiem: Budżet, Plan i Dokumenty, każdy wiersz otwiera swoją zakładkę.
     budget: koszty podróży; plan: {collected, plannedDays, unassigned, next} i days (dni pobytu); docs: lista dokumentów, pack: grupy pakowania. */
  function overviewSummaryHtml({costs=null, fmt=String, plan=null, days=0, docs=null, pack=[], done=false}={}, t=PL){
    const rows=[], add=(tab, icon, label, value, sub, warn=false)=>rows.push({tab, icon, label, value, sub:sub.filter(Boolean), warn});
    if(costs?.rows?.length){
      const n=costs.people||1, sums=[...new Set(costs.rows.map(r=>r.group))].map(g=>({g, v:costs.rows.filter(r=>r.group===g).reduce((s,r)=>s+(r.value||0),0), unknown:costs.rows.some(r=>r.group===g&&r.value==null)}));
      const top=sums.filter(x=>x.v>0).sort((a,b)=>b.v-a.v).slice(0,3), miss=sums.filter(x=>x.unknown).length;
      add('budget','wallet',t('Budżet','Budget'),`${costs.missing?t('od ','from '):t('ok. ','about ')}${fmt(costs.total)} zł${n>1?t(` · ok. ${fmt(Math.round(costs.total/n))} zł na osobę`,` · about ${fmt(Math.round(costs.total/n))} zł per person`):''}`,
        [...top.map(x=>[x.g, `${fmt(Math.round(x.v))} zł`]), miss?t(`Brakuje cen: ${miss}`,`Prices missing: ${miss}`):'']);
    } else add('budget','wallet',t('Budżet','Budget'),t('Brak kosztów','No costs yet'),[]);
    if(plan){ const c=plan.collected||0, d=plan.plannedDays||0;
      add('plan','route','Plan',c?t(`${c} ${plural(c,'miejsce','miejsca','miejsc')}`,`${c} ${c===1?'place':'places'}`):t('Brak zapisanych miejsc','No saved places yet'),
        c?[days?t(`Zaplanowane dni: ${Math.min(d,days)} z ${days}`,`Days planned: ${Math.min(d,days)} of ${days}`):t(`Zaplanowane dni: ${d}`,`Days planned: ${d}`), plan.unassigned?t(`Bez dnia: ${plan.unassigned}`,`Without a day: ${plan.unassigned}`):'']:[]); }
    if(docs){ const left=docs.filter(x=>!x.d), all=pack.flatMap(g=>g.i||[]), done=all.filter(x=>x.d).length;
      add('docs','file-lines',t('Dokumenty','Documents'),!docs.length?t('Lista jest pusta','The list is empty'):left.length?t(`Brakuje ${left.length} z ${docs.length}`,`${left.length} of ${docs.length} missing`):t('Komplet','All set'),
        [left.slice(0,3).map(x=>x.t).join(', ')+(left.length>3?t(` i ${left.length-3} więcej`,` and ${left.length-3} more`):''), all.length?t(`Spakowane: ${done} z ${all.length}`,`Packed: ${done} of ${all.length}`):''], left.length>0); }
    // Nazwa grupy kosztów stoi osobno, bo tłumaczy ją warstwa językowa (i18n.js).
    return essCard('prep', done?t('Podsumowanie','Summary'):t('Przygotowania','Preparations'), rows.map(r=>`<li${r.warn?' class="warn"':''}><button type="button" class="tw-ess-row" data-dash-tab="${r.tab}"${r.tab==='plan'?' data-tw-sub="days"':''}><span class="tw-ess-ic">${ic(r.icon)}</span><span class="tw-ess-tx"><small>${esc(r.label)}</small><b>${esc(r.value)}</b>${r.sub.map(s=>`<small>${Array.isArray(s)?`<span>${esc(s[0])}</span> <span>${esc(s[1])}</span>`:esc(s)}</small>`).join('')}</span>${ic('chevron-right','tw-chev')}</button></li>`).join(''), ' tw-sum');
  }

  // ---------- Plan: dni ----------
  // days: [{label, right, rows, add:attrs|null, empty:text}]
  // phone: każdy dzień to osobna karta z nagłówkiem-przyciskiem (zwija i rozwija dzień); d.open - czy rozwinięty. fold:false - bez zwijania (okno).
  function dayPlanHtml(days, t=PL, {phone=false, fold=phone}={}){
    const list=(d,ph)=>d.rows.length?`<ol class="tw-steps">${d.rows.map(r=>stepRowHtml(r,ph)).join('')}</ol>`:`<p class="tw-free">${esc(d.empty||t('Czas wolny - nic nie zaplanowano','Free time - nothing planned'))}</p>`;
    // Każdy dzień to osobna karta z bursztynowym paskiem: numer dnia, data, a pod nią ile miejsc i w jakich godzinach.
    const no=d=>d.no>0?`<span class="tw-dayno" aria-hidden="true">${d.no}</span>`:'', name=d=>`<span class="tw-daynm"><b>${esc(d.label)}</b>${d.sum?`<small>${esc(d.sum)}</small>`:''}</span>`, right=d=>d.today?`<span class="tw-band-r is-today">${esc(t('dziś','today'))}</span>`:d.right?`<span class="tw-band-r">${esc(d.right)}</span>`:'';
    if(fold) return `<section class="tw-days is-phone" aria-label="${esc(t('Plan dzień po dniu','Day by day plan'))}">${days.map((d,i)=>`<div class="tw-card tw-daycard">
      <h3 class="tw-dayh"><button type="button" class="tw-dayhead" data-tw-dayfold="${esc(d.day||'')}" aria-expanded="${!!d.open}" aria-controls="tw-day-${i}">${no(d)}${name(d)}${right(d)}${ic('chevron-down')}</button></h3>
      <div class="tw-daybody" id="tw-day-${i}"${d.open?'':' hidden'}>${list(d,true)}
      ${d.add?`<button type="button" class="tw-addplace" ${d.add}>${ic('plus')} ${esc(t('Dodaj miejsce','Add a place'))}</button>`:''}</div></div>`).join('')}</section>`;
    return `<section class="tw-days" aria-label="${esc(t('Plan dzień po dniu','Day by day plan'))}">${days.map(d=>`<div class="tw-card tw-daycard"><h3 class="tw-dayh"><span class="tw-dayhead">${no(d)}${name(d)}${right(d)}</span></h3><div class="tw-daybody">${list(d,phone)}
      ${d.add?`<button type="button" class="tw-addplace" ${d.add}>${ic('plus')} ${esc(t('Dodaj miejsce','Add a place'))}</button>`:''}</div></div>`).join('')}</section>`;
  }

  // ---------- Karty w prawej kolumnie ----------
  /* Jedna karta na sprawę: etykieta, wartość, linia pod spodem i (opcjonalnie) akcja z prawej. attrs: cała karta
     prowadzi dalej; action: {label, attrs} - osobny przycisk (np. „Zaproś”, „Włącz”). art: obrazek u góry (Nocleg). */
  function sideCardHtml({title, value, sub='', attrs='', action=null, big=false, art=''}){
    const tag=attrs?'button':'div';
    const inner=`<span class="tw-sc-tx"><span class="tw-sc-k">${esc(title)}</span><b class="tw-sc-v${big?' big':''}">${value}</b>${sub?`<small class="tw-sc-s">${sub}</small>`:''}</span>`;
    return `<section class="tw-card tw-sidecard${art?' has-art':''}">${art}${attrs?`<${tag} class="tw-sc-body" type="button" ${attrs}>${inner}</${tag}>`:`<div class="tw-sc-body">${inner}${action?`<button type="button" class="tw-btn" ${action.attrs}>${esc(action.label)}</button>`:''}</div>`}</section>`;
  }

  // ---------- Plan: jedna strona z ponumerowanymi częściami ----------
  /* 1. Miejsca, 2. Planuj dni, 3. Zwiedzanie, 4. Inne - nagłówki jak kategorie w Przeglądzie (essCard). Część bez treści
     odpada, a numery idą po kolei (np. podróż udostępniona nie ma „Planuj dni”).
     sections: [{id, title, rows:[planRow…] albo body:html, side:html w nagłówku}] */
  const PLAN_SEC={places:['back','location-dot'], days:['go','calendar-days'], see:['prep','person-hiking'], other:['stay','ellipsis']};
  function planSectionsHtml(sections){
    return (sections||[]).filter(x=>x&&(x.body||x.rows?.length)).map((x,i)=>{ const [cat,icon]=PLAN_SEC[x.id];
      return `<section class="tw-card tw-ess tw-psec cat-${cat} is-${x.id}" aria-labelledby="tw-psec-${x.id}"><div class="tw-ess-h"><span class="tw-ess-hic">${ic(icon)}</span><h2 class="tw-ch" id="tw-psec-${x.id}">${i+1}. ${esc(x.title)}</h2>${x.side||''}</div>${x.rows?.length?`<ul>${x.rows.join('')}</ul>`:''}${x.body||''}</section>`; }).join('');
  }
  // Jeden wiersz części: ikona, nazwa, linie pod spodem i strzałka; cały jest przyciskiem.
  const planRow=({icon, label, sub=[], attrs})=>`<li><button type="button" class="tw-ess-row" ${attrs}><span class="tw-ess-ic">${ic(icon)}</span><span class="tw-ess-tx"><b>${esc(label)}</b>${[].concat(sub).filter(Boolean).map(x=>`<small>${esc(x)}</small>`).join('')}</span>${ic('chevron-right','tw-chev')}</button></li>`;
  // Część 1: ile miejsc jest zebranych i jak się nazywają dwa pierwsze; otwiera widok zbierania miejsc.
  function planPlacesRow(places=[], {locked=false, shared=false}={}, t=PL){
    if(shared) return planRow({icon:'location-dot', label:t('Miejsca do zobaczenia','Places to see'), sub:t('Atrakcje w okolicy','Nearby attractions'), attrs:'data-dash-tab="plan" data-tw-sub="places"'});
    const n=places.length, names=places.slice(0,2).map(p=>p.name).join(', ')+(n>2?t(` i ${n-2} więcej`,` and ${n-2} more`):'');
    return planRow({icon:locked?'list-check':'heart', label:n?t(`${locked?'Miejsca w planie':'Zebrane miejsca'}: ${n}`,`${locked?'Places in the plan':'Collected places'}: ${n}`):t('Zbierz miejsca','Collect places'), sub:n?names:t('Atrakcje w okolicy i Twoje własne miejsca','Nearby attractions and your own places'), attrs:'data-dash-tab="plan" data-tw-sub="places"'});
  }
  // Część 2: otwiera planer dni na cały ekran.
  function planDaysRow({loose=0, planned=0, total=0}={}, t=PL){
    return planRow({icon:'calendar-plus', label:planned?t(`Zaplanowane dni: ${planned} z ${total}`,`Days planned: ${planned} of ${total}`):t('Zaplanuj pierwszy dzień','Plan the first day'),
      sub:loose?t(`${loose} ${plural(loose,'miejsce','miejsca','miejsc')} bez dnia`,`${loose} place${loose===1?'':'s'} without a day`):t('Sam albo z Pod.AI','Yourself or with Pod.AI'), attrs:'data-tw-plandays aria-haspopup="dialog"'});
  }
  // Część 3, nad dniami: „Rozpocznij zwiedzanie” (dziś albo pierwszy niezakończony dzień) - jedyny taki przycisk na stronie. explore: {attrs, sub, label} albo null (jeszcze nie ma czego).
  function seeBarHtml({planned=0, explore=null}={}, t=PL){
    return `<div class="tw-daysbar"><button type="button" class="tw-task tw-explorebtn${explore?' now':''}" ${explore?`${explore.attrs} aria-haspopup="dialog"`:'disabled'}>${ic('person-hiking')}<span class="tw-tasktx"><b>${esc(explore?.label||t('Rozpocznij zwiedzanie','Start sightseeing'))}</b><small>${esc(explore?.sub||(planned?t('Wszystkie dni już za Tobą','All days are behind you'):t('Najpierw dodaj miejsca do dnia','Add places to a day first')))}</small></span></button></div>`;
  }
  // Powrót ze zbierania miejsc na stronę planu.
  const planBackHtml=(t=PL)=>`<button type="button" class="tw-btn tw-planback" data-dash-tab="plan" data-tw-sub="days">${ic('arrow-left')} ${esc(t('Wróć do planu','Back to the plan'))}</button>`;
  /* Dzień dla „Rozpocznij / Kontynuuj zwiedzanie”: dzisiejszy, a gdy dziś nic nie ma albo jest zakończone - pierwszy dzień z miejscami
     nieoznaczony jako zakończony. Gdy wszystkie są zakończone: ostatni (do obejrzenia). days: [{day, no, count, started, done}]. */
  function exploreDay(days, today){
    const full=(days||[]).filter(d=>d.count>0), open=full.filter(d=>!d.done);
    return open.find(d=>d.day===today)||open[0]||full.at(-1)||null;
  }
  // Okno „Loty i dojazdy”: wszystko z przebiegu podróży oprócz zwiedzania.
  const isMove=x=>!/data-tw-day=/.test(x.attrs||'');
  // Zapisane przejazdy po mieście wchodzą między wiersze dnia według godziny (wiersze bez godziny zostają na miejscu).
  function withRides(rows, rides){
    const out=[...rows];
    for(const r of [...rides].sort((a,b)=>String(a.time).localeCompare(String(b.time)))){ const i=out.findIndex(x=>x.time && r.time && x.time>r.time); out.splice(i<0?out.length:i, 0, r); }
    return out;
  }

  // Telefon: drugi wiersz przyklejonego paska przy zbieraniu miejsc - powrót do planu i mapa z prawej.
  // places: mapa samych wybranych miejsc zamiast mapy całej podróży.
  const mapBtnHtml=(t=PL, {places=false}={})=>{ const label=esc(places?t('Mapa wybranych miejsc','Map of selected places'):t('Mapa podróży','Trip map')); return `<button type="button" class="tw-mapbtn" data-tp-sheet="${places?'places':'map'}" aria-haspopup="dialog" aria-label="${label}" title="${label}">${ic('map')}</button>`; };
  const planRowHtml=(t=PL, {places=false}={})=>`<div class="tw-planrow">${planBackHtml(t)}${mapBtnHtml(t, {places})}</div>`;
  /* Domyślnie rozwinięte dni: w podróży dzisiejszy, poza nią pierwszy (pod dniami są jeszcze „Inne”). Wybór użytkownika (saved: {dzień: 0|1}) wygrywa. */
  function openDays(days, today, saved={}){
    const now=days.includes(today);
    return days.map((d,i)=>saved && (saved[d]===0||saved[d]===1)?!!saved[d]:now?d===today:i<1);
  }
  /* „Rozpocznij zwiedzanie” w Przeglądzie na telefonie (w Dniach przycisk ma każdy dzień z miejscami): tylko w trakcie podróży, tylko dziś i dopiero po przylocie albo przyjeździe.
     arr: {day, time} przyjazdu na miejsce; now: {day, time} teraz. */
  function canStartDay(day, {now, arr, back}={}){
    if(!day || !now || day!==now.day || !arr?.day || now.day<arr.day || (back && now.day>back)) return false;
    return now.day>arr.day || (!!arr.time && now.time>=arr.time);
  }

  // ---------- Budżet ----------
  /* Szacowany koszt z kosztów zapisanych w podróży (costs.rows: {group, icon, label, note, value}). Pasek dzieli sumę
     na grupy (Nocleg, Loty, Dojazdy…); każda grupa to wiersz z kwotą. Nic nie jest dopisywane ani zmyślane. */
  const BUDGET_TONES=['#173a70','#1f6bc4','#6f9fd8','#f3b94d','#6bb3a4','#c9733a','#7b5fb5'], LIGHT_TONES=new Set(['#6f9fd8','#f3b94d','#6bb3a4']); // na jasnych kolorach ikona jest ciemna
  // actions: przyciski grup, {'Loty':[{icon, label, href}|{icon, label, attrs}], …}; grupa bez kosztu ma je pod listą.
  const RIDE_AIR='Transfer z lotniska', RIDE_BACK='Transfer na lotnisko', RIDE_CITY='Komunikacja na miejscu';
  /* Dni z komunikacją na miejscu: od przylotu do powrotu, bez dnia przylotu po 18:00 i bez dnia powrotu przed 12:00
     (te przejazdy to już transfer). Najmniej jeden dzień; 0, gdy nie znamy dnia przylotu. */
  function localDays({arrDay='', arr='', backDay='', dep=''}={}){
    const a=Date.parse(arrDay+'T12:00:00Z'), b=Date.parse((backDay||arrDay)+'T12:00:00Z');
    if(!Number.isFinite(a)||!Number.isFinite(b)||b<a) return 0;
    const hm=x=>/^\d{2}:\d{2}$/.test(x)?x:'';
    return Math.max(1, Math.round((b-a)/864e5)+1-(hm(arr)>='18:00'?1:0)-(backDay&&hm(dep)&&hm(dep)<'12:00'?1:0));
  }
  // Dla jakiego przejazdu policzono szacunek: po zmianie transferu, noclegu albo lotniska cena transferu jest nieaktualna.
  const rideKey=T=>[T.out?.to||'', T.xfer?.name||'', T.hotel?.name||''].join('|');
  /* Koszt transferu z lotniska i komunikacji na miejscu. Znana cena (z planera) wygrywa; brakującą uzupełnia szacunek AI
     zapisany w podróży (T.rides, ceny jednostkowe w zł). old - wiersz transferu zapisany z kosztami planera. */
  function rideRows(T, {people=1, seats=4, old=null, icon='bus', open=false, back=null}={}, t=PL){
    if(!T?.out) return [];
    /* Transfer z lotniska i transfer na lotnisko to osobne grupy, każda w jedną stronę. back: powrót z innego lotniska
       {code, name, icon, free, pln, vehicle, key}; przy tym samym lotnisku droga powrotna kosztuje tyle, co droga z lotniska. */
    const n=Math.max(1,people), x=T.xfer, est=T.rides||{}, rows=[], r2=v=>Math.round(v*100)/100, ai=t('szacunek AI','AI estimate'), one=t('w jedną stronę','one way');
    const num=v=>r2(v).toLocaleString(t('pl-PL','en-GB')), unknown={value:null, note:t('cena nieznana','price unknown')};
    const ride=(name, pln, vehicle, extra='')=>{ const k=vehicle?Math.ceil(n/seats):n;
      return {group:RIDE_AIR, icon:vehicle?'taxi':icon, label:name, value:extra?Math.round(pln*k):r2(pln*k), hint:one, note:[`${k>1?`${k} × `:''}${num(pln)} zł`, extra].filter(Boolean).join(' · ')}; };
    if(x?.skip) rows.push({group:RIDE_AIR, icon:'car-side', label:x.self?t('Własny sposób','Own way'):t('Odbiór z lotniska','Airport pickup'), value:0, note:''});
    else if(x?.kind==='walk') rows.push({group:RIDE_AIR, icon:'person-walking', label:t('Pieszo','On foot'), value:0, note:''});
    else if(x?.pln!=null) rows.push(ride(x.name||t('Transfer','Transfer'), x.pln, x.kind==='taxi'));
    else if(old?.value!=null && old.value>0 && (!x || old.label===x.name)) rows.push(/tam i z powrotem/.test(old.group||'')?{...old, group:RIDE_AIR, value:r2(old.value/2), hint:one, note:''}:{...old, group:RIDE_AIR});
    else if(est.transfer && est.key===rideKey(T)) rows.push(ride(x?.name||est.transfer.name||t('Transfer','Transfer'), est.transfer.pln, est.transfer.per==='vehicle', ai));
    else if(x || open) rows.push({group:RIDE_AIR, icon, label:x?.name||t('Cena jeszcze nieznana','Price not known yet'), ...unknown});
    if(T.ret && (rows.length || back?.name || open)){
      const to=t(`Na lotnisko ${T.ret.from||T.out.to}`,`To ${T.ret.from||T.out.to} airport`), there=rows[0], e=est.back;
      if(!back) rows.push({...there, group:RIDE_BACK, label:x?.skip?to:x||there.value!=null?`${to}: ${there.label}`:to});
      else { const label=to+(back.name?`: ${back.name}`:'');
        rows.push({...(back.free?{label, value:0, note:''}:back.pln!=null?ride(label, back.pln, back.vehicle):e && e.key===back.key?ride(label, e.pln, e.per==='vehicle', ai):{label, ...unknown}), group:RIDE_BACK, icon:back.icon}); }
    }
    const days=localDays({arrDay:T.out.arrDay||T.out.day, arr:T.out.arr, backDay:T.ret?.day, dep:T.ret?.dep});
    if(days && est.local && est.airport===T.out.to){ const k=days*n, how=t(`${days} ${plural(days,'dzień','dni','dni')}, ${n} ${plural(n,'osoba','osoby','osób')}`,`${days} ${days===1?'day':'days'}, ${n} ${n===1?'person':'people'}`);
      rows.push({group:RIDE_CITY, icon:'train-subway', label:est.local.name||t('Bilety dzienne','Day tickets'), value:Math.round(est.local.pln*k), hint:how, note:[`${k>1?`${k} × `:''}${num(est.local.pln)} zł`, ai].join(' · ')}); }
    else if(days && open) rows.push({group:RIDE_CITY, icon:'train-subway', label:t('Metro, tramwaj, autobus','Metro, tram, bus'), value:null, note:t('cena nieznana','price unknown')});
    return rows;
  }
  /* Zamrożone i wpisane ceny oraz inne koszty: T.bud={fix:{id:{v, key, at, frz, man}}, extra:[{id, n, a, c, pln, per}]}.
     Kwota dotyczy całej grupy i jednego wyboru (key: loty z datą i godziną, hotel z terminem, liczba osób); po zmianie
     wyboru przestaje obowiązywać i jest tylko przypomniana. */
  const EXTRA='Inne koszty', MAX_EXTRA=20;
  const budgetId=g=>g==='Loty'?'flights':/^Dojazd na lotnisko/.test(g)?'access':g===RIDE_AIR||/^Lotnisko ↔/.test(g)?'transfer':g===RIDE_BACK?'transferBack':g===RIDE_CITY?'local':g==='Nocleg'?'stay':g==='Etapy'?'legs':g==='Przejazdy'?'rides':g===EXTRA?'extra':'';
  const otherRet=T=>!!(T.ret?.from && T.ret.from!==T.out?.to), retRide=T=>otherRet(T)?T.retXfer:T.xfer;
  // Kwota transferu wpisana, zanim droga na lotnisko dostała osobną grupę: obejmuje obie strony.
  const bothWaysKey=(T, n=1)=>[n, rideKey(T), ...(T.retXfer&&otherRet(T)?[T.ret.from, T.retXfer.name]:[])].map(x=>x??'').join('|').slice(0,280);
  function budgetKey(id, T, rows=[], n=1){
    const leg=x=>x?[x.from, x.to, x.day, x.dep]:[];
    const parts={flights:()=>[...leg(T.out), ...leg(T.ret)], access:()=>[T.out?.from, ...rows.map(r=>r.icon)], transfer:()=>[rideKey(T), ...(T.ret?['1']:[])],
      transferBack:()=>[T.ret?.from, retRide(T)?.skip?'skip':retRide(T)?.name, ...[T.hotel, ...(T.stopHotels||[])].filter(Boolean).map(h=>h.name)], local:()=>[T.out?.to, T.out?.day, T.ret?.day],
      stay:()=>[T.hotel, ...(T.stopHotels||[])].filter(Boolean).flatMap(h=>[h.name, h.checkin, h.checkout])}[id];
    return [n, ...(parts?parts():rows.map(r=>r.label))].map(x=>x??'').join('|').slice(0,280);
  }
  /* Dojazd na lotnisko z kwotami podróżnego: T.bud.acc={key, parts:[{i: ikona wiersza, v, s}], park:{v, s}}; s: man - wpisana,
     ai - szacunek AI, calc - paliwo przeliczone z trasy. Czego tu nie ma, zostaje wyliczone. Można nałożyć ponownie (ten sam wynik). */
  const PARK_IC='square-parking', isAccess=r=>budgetId(r.group)==='access';
  const accessKey=(T, rows, n=1)=>[n, T.out?.from, T.out?.day, T.ret?.day, ...rows.filter(r=>isAccess(r)&&r.icon!==PARK_IC).map(r=>r.icon)].map(x=>x??'').join('|').slice(0,280);
  function withAccess(costs, T, t=PL){
    const a=T?.bud?.acc, rows=costs?.rows||[], n=Math.max(1, costs?.people||T?.people||1);
    if(!a || !rows.some(isAccess) || a.key!==accessKey(T, rows, n)) return costs;
    const note=s=>s==='ai'?t('szacunek AI','AI estimate'):s==='calc'?t('z trasy i ceny paliwa','from the route and fuel price'):t('Twoja cena','your price'), out=[];
    const last=rows.reduce((k,r,i)=>isAccess(r)?i:k,-1);
    rows.forEach((r,i)=>{
      const p=isAccess(r)&&(a.parts||[]).find(x=>x.i===r.icon), park=isAccess(r)&&r.icon===PARK_IC;
      if(!(park&&a.park)) out.push(p?{...r, value:p.v, note:note(p.s)}:r);
      if(i===last && a.park) out.push({group:r.group, icon:PARK_IC, label:rows.find(x=>isAccess(x)&&x.icon===PARK_IC)?.label||t(`Parking przy lotnisku ${T.out?.from||''}`,`Parking at ${T.out?.from||''} airport`), value:a.park.v, note:note(a.park.s)});
    });
    const total=Math.round(out.reduce((s,r)=>s+(r.value||0),0));
    return {...costs, rows:out, total, perPerson:Math.round(total/n), missing:out.some(r=>r.value==null)};
  }
  // Koszty podróży z zamrożonymi i wpisanymi kwotami oraz innymi kosztami. fixed: grupy ze stałą kwotą, stale: kwoty dla poprzedniego wyboru.
  function budgetApply(costs, T, t=PL){
    costs=withAccess(costs, T, t);
    const bud=T?.bud, extra=bud?.extra||[], fix=bud?.fix||{};
    if(!extra.length && !Object.keys(fix).length) return costs;
    const n=Math.max(1, costs?.people||T.people||1), base=costs?.rows||[], fixed={}, stale={}, included={}, rows=[];
    const both=!!T?.ret && fix.transfer?.v!=null && fix.transfer.key===bothWaysKey(T, n);
    for(const g of [...new Set(base.map(r=>r.group))]){
      const list=base.filter(r=>r.group===g), id=budgetId(g), x=fix[id];
      const inBoth=id==='transferBack'&&both&&!(x?.v!=null&&x.key===budgetKey(id, T, list, n));
      if(inBoth){ included[id]=true; rows.push({group:g, icon:list[0].icon, label:list[0].label, hint:t('w cenie transferu z lotniska','included in the airport transfer price'), value:0, note:''}); continue; }
      if(x?.v==null){ rows.push(...list); continue; }
      if(x.key!==budgetKey(id, T, list, n) && !(id==='transfer'&&both)){ stale[id]=x.v; rows.push(...list); continue; }
      const lines=list.map(r=>[r.label, id==='transfer'&&both?t('tam i z powrotem','both ways'):r.hint].filter(Boolean).join(' · ')).filter(Boolean).slice(0,3);
      fixed[id]=x; rows.push({group:g, icon:list[0].icon, label:lines.join(', '), lines, value:x.v, note:x.frz?t('zamrożona cena','frozen price'):t('Twoja cena','your price')});
    }
    for(const e of extra) rows.push({group:EXTRA, icon:'receipt', label:e.n, value:extraValue(e, n), note:extraNote(e, n, t)});
    const total=Math.round(rows.reduce((s,r)=>s+(r.value||0),0));
    return {...costs, rows, total, people:n, perPerson:Math.round(total/n), missing:rows.some(r=>r.value==null), fixed, stale, included};
  }
  const extraValue=(e, n=1)=>Math.round(e.a*(e.pln||1)*(e.per?n:1)*100)/100;
  const extraNote=(e, n=1, t=PL)=>(e.per&&n>1)||(e.c&&e.c!=='PLN')?`${e.per&&n>1?`${n} × `:''}${Number(e.a).toLocaleString(t('pl-PL','en-GB'))} ${!e.c||e.c==='PLN'?'zł':e.c}`:'';
  // Wpisana kwota: „1 678,83”, „1678.83 zł”; null, gdy to nie kwota.
  function parseAmount(s){ const x=String(s??'').replace(/zł|pln/gi,'').replace(/\s/g,'').replace(',','.'); if(!/^\d+(\.\d+)?$/.test(x)) return null; const v=Math.round(+x*100)/100; return v<=1e6?v:null; }
  // Nowa cena lotu za osobę w zapisanej podróży: etap, jego wiersz w kosztach i suma lotów. Zwraca nową podróż.
  function withFlightPrice(T, dir, price, at, n=1, zl=v=>`${v} zł`){
    const leg=T[dir]; if(!leg) return T;
    const icon=dir==='out'?'plane-departure':'plane-arrival', next={...T, [dir]:{...leg, price:Math.round(price), priceAt:at}};
    next.total=Math.round((next.out?.price||0)+(next.ret?.price||0));
    if(T.costs?.rows){
      const rows=T.costs.rows.map(r=>r.group==='Loty'&&r.icon===icon?{...r, value:Math.round(price*n*100)/100, note:n>1?`${n} × ${zl(price)}`:''}:r), total=Math.round(rows.reduce((s,r)=>s+(r.value||0),0));
      next.costs={...T.costs, rows, total, perPerson:Math.round(total/n), missing:rows.some(r=>r.value==null)};
    }
    return next;
  }
  // chips: etykieta grupy ({text, cls}), notes: linia pod opisem grupy, more: dodatkowa treść grupy (HTML), foot: pod listą (HTML).
  function budgetHtml(costs, {people=1, fmt=(n)=>String(n), peopleEdit='', actions={}, chips={}, notes={}, more={}, foot=''}={}, t=PL){
    const rows=costs?.rows||[];
    const acts=list=>list?.length?`<div class="tw-bacts">${list.map(a=>a.href?`<a class="tw-bact${a.cls?` ${esc(a.cls)}`:''}" href="${esc(a.href)}" target="_blank" rel="noopener">${ic(a.icon)} ${esc(a.label)}</a>`:`<button type="button" class="tw-bact" ${a.attrs}>${ic(a.icon)} ${esc(a.label)}</button>`).join('')}</div>`:'';
    const groups=[...new Set(rows.map(r=>r.group))].map((g,k)=>{ const list=rows.filter(r=>r.group===g), sum=list.reduce((s,r)=>s+(r.value||0),0);
      return {g, sum, tone:BUDGET_TONES[k%BUDGET_TONES.length], icon:list[0]?.icon||'wallet', light:LIGHT_TONES.has(BUDGET_TONES[k%BUDGET_TONES.length]), lines:list.flatMap(r=>r.lines||[budgetId(g)==='access'&&r.value!=null?[r.label, `${fmt(r.value)} zł`, /AI|Twoja|your/.test(r.note||'')?r.note:'']:[r.label, r.hint].filter(Boolean).join(' · ')]).filter(x=>x.length).slice(0,4), unknown:list.some(r=>r.value==null)}; });
    const total=costs?.total||0, n=people||1;
    const bar=total?`<div class="tw-stack" role="img" aria-label="${esc(t('Podział kosztów','Cost split'))}">${groups.filter(x=>x.sum>0).map(x=>`<span style="flex:${x.sum} 1 0;background:${x.tone}"></span>`).join('')}</div>`:'';
    return `<section class="tw-card tw-budget-main" aria-label="${esc(t('Szacowany koszt','Estimated cost'))}">
      <div class="tw-cardhead"><h2 class="tw-ch sm">${esc(t('Szacowany koszt','Estimated cost'))}</h2><span class="tw-chip st-estimated">${esc(costs?.missing?t('Część cen nieznana','Some prices unknown'):t('Szacunek','Estimate'))}</span></div>
      <p class="tw-bigsum">${esc(costs?.missing?t('od ','from '):t('ok. ','about '))}${esc(fmt(total))} zł</p>
      <p class="tw-muted">${esc(t(`za całą podróż, ${n===1?'1 osoba':`${n} ${plural(n,'osoba','osoby','osób')}`}`,`for the whole trip, ${n} ${n===1?'person':'people'}`))}${n>1?esc(t(` · ok. ${fmt(Math.round(total/n))} zł na osobę`,` · about ${fmt(Math.round(total/n))} zł per person`)):''}${peopleEdit?` <button type="button" class="tw-link" ${peopleEdit}>${esc(t('Zmień liczbę osób','Change the number of people'))}</button>`:''}</p>
      ${bar}
      <ul class="tw-blist">${groups.map(x=>`<li class="tw-bsec" style="--tone:${x.tone}"><div class="tw-bhead"><span class="tw-bic${x.light?' light':''}">${ic(x.icon)}</span><h3>${esc(x.g)}</h3><b class="tw-bval">${x.unknown&&!x.sum?'-':`${esc(fmt(x.sum))} zł`}</b></div><div class="tw-bbody">${more[x.g]&&x.g===EXTRA?'':x.lines.map(l=>Array.isArray(l)?`<p class="tw-bline"><span>${esc(l[0])}</span><b>${esc(l[1])}</b>${l[2]?`<small>${esc(l[2])}</small>`:''}</p>`:`<p>${esc(l)}</p>`).join('')}${notes[x.g]?`<small class="tw-bnote">${esc(notes[x.g])}</small>`:''}${chips[x.g]?`<span class="tw-chip ${esc(chips[x.g].cls)}">${ic(chips[x.g].icon)} ${esc(chips[x.g].text)}</span>`:''}${acts(actions[x.g])}${more[x.g]||''}</div></li>`).join('')}</ul>${Object.keys(actions).filter(g=>!groups.some(x=>x.g===g)).map(g=>acts(actions[g])).join('')}${foot}
    </section>`;
  }

  // ---------- Dokumenty i pakowanie ----------
  /* Dwie kolumny jak we wzorze (pages/Dokumenty): Dokumenty (wymagane do gotowości) i Lista pakowania (opcjonalna).
     Lista to ta sama lista z odhaczaniem co dotąd (prep: {docs, pack}); te same atrybuty data-prep-*, więc
     zapisywanie, dodawanie i usuwanie działają bez zmian. Pierwszy nieodhaczony dokument jest wyróżniony. */
  // Ikona i kolor grupy listy pakowania, po nazwie (lista zapisuje nazwę w języku, w którym powstała).
  const PACK_IC=[[/^(ubrani|cloth)/i,'shirt','a'],[/^(elektron|electron)/i,'plug','b'],[/^(higien|toilet)/i,'pump-soap','c'],[/^(dokument|document)/i,'passport','d'],[/^(sport|plaż|beach)/i,'person-swimming','c'],[/^(dziec|kids|child)/i,'child','d']];
  const packIcon=name=>(PACK_IC.find(([re])=>re.test(String(name||'').trim()))||[0,'box-open','e']).slice(1);
  const secIc=(icon, tone)=>`<span class="tw-secic tone-${tone}">${ic(icon)}</span>`;
  function docsPackHtml(prep, {edit=true}={}, t=PL){
    const docs=prep?.docs||[], left=docs.filter(x=>!x.d), pack=prep?.pack||[], all=pack.flatMap(g=>g.i||[]);
    const box=(x, key)=>`<li class="tw-check${x.d?' done':''}"><label><input type="checkbox" data-prep-toggle="${esc(key)}" ${x.d?'checked':''} ${edit?'':'disabled'}><span class="tw-step-tx"><b>${esc(x.t)}</b>${x.x?`<small>${esc(x.x)}</small>`:''}</span></label>${edit?`<button type="button" class="tw-x" data-prep-del="${esc(key)}" aria-label="${esc(t(`Usuń: ${x.t}`,`Remove: ${x.t}`))}">${ic('xmark')}</button>`:''}</li>`;
    const firstLeft=docs.findIndex(x=>!x.d);
    const callout=firstLeft>=0?`<div class="tw-callout"><div class="tw-callout-tx"><b>${esc(docs[firstLeft].t)}</b><small>${esc(docs[firstLeft].x||t('Zaznacz, gdy będziesz to mieć.','Tick it once you have it.'))}</small></div>${edit?`<button type="button" class="tw-btn primary" data-prep-toggle="d:${firstLeft}">${esc(t('Mam','I have it'))}</button>`:''}</div>`:'';
    const docAdd=edit?`<form class="tw-addform" data-prep-add="docs"><input name="t" maxlength="120" required placeholder="${esc(t('Dodaj dokument, np. bilet na prom','Add a document, e.g. ferry ticket'))}" aria-label="${esc(t('Nazwa dokumentu','Document name'))}"><input name="x" maxlength="120" placeholder="${esc(t('Notatka, np. numer rezerwacji','Note, e.g. booking reference'))}" aria-label="${esc(t('Notatka','Note'))}"><button type="submit" class="tw-btn">${ic('plus')} ${esc(t('Dodaj dokument','Add a document'))}</button></form><p class="tw-note">${esc(t('Nie wpisuj tu numerów dokumentów ani kart - wystarczy, że wiesz, co zabrać.','Do not write document or card numbers here - a reminder is enough.'))}</p>`:'';
    const docsCard=`<section class="tw-card tw-docs-card" aria-label="${esc(t('Dokumenty','Documents'))}">
      <div class="tw-cardhead"><h2 class="tw-ch sm tw-sech">${secIc('file-lines','d')}${esc(t('Dokumenty','Documents'))}</h2>${docs.length?(left.length?`<span class="tw-chip st-missing">${esc(t(`Brakuje ${left.length}`,`${left.length} missing`))}</span>`:`<span class="tw-chip st-confirmed">${esc(t('Komplet','All set'))}</span>`):''}</div>
      ${callout}${docs.length?`<ul class="tw-checks">${docs.map((x,j)=>j===firstLeft?'':box(x,`d:${j}`)).join('')}</ul>`:`<p class="tw-muted">${esc(t('Lista dokumentów jest pusta. Dodaj, co trzeba zabrać.','The document list is empty. Add what you need to take.'))}</p>`}
      ${docAdd}</section>`;
    const packCard=`<section class="tw-card tw-pack-card" aria-label="${esc(t('Lista pakowania','Packing list'))}">
      <div class="tw-cardhead"><h2 class="tw-ch sm tw-sech">${secIc('suitcase-rolling','a')}${esc(t('Lista pakowania','Packing list'))}</h2><span class="tw-chs">${esc(t(`${all.filter(x=>x.d).length} z ${all.length}`,`${all.filter(x=>x.d).length} of ${all.length}`))}</span></div>
      <p class="tw-muted">${esc(t('Opcjonalna, nie wpływa na gotowość podróży.','Optional, does not affect trip readiness.'))}</p>
      ${pack.map((g,gi)=>`<div class="tw-pgroup"><h3 class="tw-psub">${secIc(...packIcon(g.n))}<span class="tw-psub-n">${esc(g.n)}</span><span class="tw-psub-c">${esc(t(`${(g.i||[]).filter(x=>x.d).length} z ${(g.i||[]).length}`,`${(g.i||[]).filter(x=>x.d).length} of ${(g.i||[]).length}`))}</span></h3><ul class="tw-checks">${(g.i||[]).map((x,j)=>box(x,`p:${gi}:${j}`)).join('')}</ul>${edit?`<form class="tw-addform inline" data-prep-add="p:${gi}"><input name="t" maxlength="120" required placeholder="${esc(t('Dodaj rzecz','Add an item'))}" aria-label="${esc(t(`Dodaj rzecz: ${g.n}`,`Add an item: ${g.n}`))}"><button type="submit" class="tw-btn" aria-label="${esc(t('Dodaj rzecz','Add an item'))}">${ic('plus')} ${esc(t('Dodaj rzecz','Add an item'))}</button></form>`:''}</div>`).join('')}
      ${edit?`<button type="button" class="tw-btn ghost" data-prep-suggest>${ic('list-check')} ${esc(t('Dołóż propozycje dla tej podróży','Add suggestions for this trip'))}</button>`:''}</section>`;
    return `<div class="tw-2col">${docsCard}${packCard}</div>`;
  }

  /* „W skrócie” (Phase 3, desktop): uczestnicy, budżet, alert cenowy i pogoda w celu, w jednej karcie obok zadań.
     Wiersz bez danych nie powstaje; html wiersza składa wywołujący (wartości już escapowane). */
  function contextHtml(rows, t=PL){
    const list=(rows||[]).filter(r=>r && r.html);
    if(!list.length) return '';
    const row=r=>{ const inner=`<i class="fa-solid fa-${esc(r.icon)} tw-ctx-ic" aria-hidden="true"></i><span class="tw-ctx-k">${esc(r.label)}</span><span class="tw-ctx-v">${r.html}</span>`;
      return `<li>${r.attrs?`<button type="button" class="tw-ctx-row" ${r.attrs}>${inner}<i class="fa-solid fa-chevron-right tw-ctx-go" aria-hidden="true"></i></button>`:`<div class="tw-ctx-row">${inner}</div>`}</li>`; };
    return `<section class="tw-card tw-ctx" aria-label="${esc(t('W skrócie','At a glance'))}"><h4 class="tw-h">${esc(t('W skrócie','At a glance'))}</h4><ul class="tw-ctx-list">${list.map(row).join('')}</ul></section>`;
  }

  root.PVW={EXTRA, MAX_EXTRA, budgetId, budgetKey, budgetApply, withAccess, accessKey, PARK_IC, extraValue, extraNote, parseAmount, withFlightPrice, TABS, OLD_TABS, subOf, placeCity, essentialsHtml, overviewSummaryHtml, stepRowHtml, dayPlanHtml, budgetHtml, docsPackHtml, sideCardHtml, planSectionsHtml, planRow, planPlacesRow, planDaysRow, seeBarHtml, planBackHtml, mapBtnHtml, planRowHtml, exploreDay, isMove, withRides, rideRows, rideKey, localDays, RIDE_AIR, RIDE_CITY, openDays, canStartDay, hashTab, tabHash, dateShort, contextHtml, journeyAsideHtml, TAB_IDS, tabOf, dateRange, nightsText, peopleText, headerHtml, menuHtml, stickyHtml, tabsHtml, readinessHtml, tasksHtml, primaryAction, primaryHtml, journeySummaryHtml, sightsSummaryHtml, toolCardHtml, toolsHtml, moreHtml, timelineItemHtml, timelineHtml, groupByDay};
})(typeof window!=='undefined'?window:globalThis);
