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
  const TABS=[['overview','gauge','Przegląd','Overview'], ['plan','route','Plan','Plan'], ['budget','wallet','Budżet','Budget'], ['docs','suitcase','Dokumenty i pakowanie','Documents and packing'], ['memories','images','Wspomnienia','Memories']];
  const TAB_IDS=TABS.map(x=>x[0]);
  const OLD_TABS={journey:['plan','days'], sights:['plan','places'], more:['overview','']};
  const tabOf=v=>TAB_IDS.includes(v)?v:OLD_TABS[v]?.[0]||'overview';
  const subOf=v=>OLD_TABS[v]?.[1]||'';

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
  const nightsText=(n,t)=>t(`${n} ${plural(n,'noc','noce','nocy')}`,`${n} night${n===1?'':'s'}`);
  const peopleText=(n,t)=>t(`${n} ${plural(n,'osoba','osoby','osób')}`,`${n} ${n===1?'person':'people'}`);

  // ---------- nagłówek celu ----------
  /* Pełny nagłówek: malowany obraz celu jako tło (niższy niż dawny bohater), tekst na granatowym gradiencie, strzałka
     wstecz zamiast przycisku „Moje podróże”, ikona udostępniania, menu „⋯” (nazwa, etap, edycja, ustawienia).
     h: {title, dest, country, dates, nights, people, stateLabel, countdown, art, back:{href, attrs, label}, share, menu,
         menuOpen, stateMenu, renaming, locked, manual} */
  function headerHtml(h, t=PL){
    const pic=`<img class="tw-art" src="${esc(h.art)}" alt="" aria-hidden="true" decoding="async" referrerpolicy="no-referrer">`;
    const meta=[h.nights?nightsText(h.nights,t):'', h.people?peopleText(h.people,t):''].filter(Boolean).join(' · ');
    const where=[h.country||'', h.dates||''].filter(Boolean).join(' · ');
    const name=h.renaming?`<form class="dash-rename tw-rename" data-dash-rename-form><input name="title" maxlength="80" value="${esc(h.title)}" aria-label="${esc(t('Nazwa podróży','Trip name'))}" required><button type="submit" class="btn-grad">${esc(t('Zapisz','Save'))}</button><button type="button" class="btn-ghost" data-dash-rename-cancel>${esc(t('Anuluj','Cancel'))}</button></form>`
      :`<h3 class="tw-title">${esc(h.title)}</h3>`;
    const status=`<span class="tw-status${h.manual?' manual':''}">${h.locked?ic('box-archive'):''}${esc(h.stateLabel)}${h.countdown?` · ${esc(h.countdown)}`:''}</span>`;
    return `<section class="tw-head" aria-label="${esc(t('Podróż','Trip'))}">${root.PVD?.PAINT_FILTER||''}<div class="tw-art-wrap">${pic}</div>
      <div class="tw-bar">
        <a class="tw-icon" href="${esc(h.back.href)}" ${h.back.attrs||''} aria-label="${esc(h.back.label)}" title="${esc(h.back.label)}">${ic('arrow-left')}</a>
        <span class="tw-grow"></span>
        ${h.share?`<button type="button" class="tw-icon tw-share" ${h.share.attrs} title="${esc(h.share.label)}">${ic('share-nodes')}<span>${esc(h.share.short||h.share.label)}</span></button>`:''}
        ${h.menu?`<button type="button" class="tw-icon" data-tw-menu aria-haspopup="menu" aria-expanded="${!!h.menuOpen}" aria-label="${esc(t('Więcej opcji podróży','More trip options'))}" title="${esc(t('Więcej opcji','More options'))}">${ic('ellipsis-vertical')}</button>`:''}
      </div>
      ${h.menuOpen&&h.menu?menuHtml(h.menu, t):''}
      ${h.stateMenu||''}
      <div class="tw-tx">${name}
        ${where||h.dest?`<p class="tw-where">${esc([h.dest&&h.dest!==h.title?h.dest:'', where].filter(Boolean).join(' · '))}</p>`:''}
        <p class="tw-meta">${meta?`<span>${esc(meta)}</span>`:''}${status}${h.extra?`<span class="tw-wx">${h.extra}</span>`:''}</p>
      </div>${h.source?`<a class="dash-credit" href="${esc(h.source.url)}" target="_blank" rel="noopener">${esc(t('Zdjęcie: Wikipedia','Photo: Wikipedia'))}</a>`:''}</section>`;
  }
  function menuHtml(items, t=PL){
    return `<div class="tw-menu" role="menu" aria-label="${esc(t('Opcje podróży','Trip options'))}">${items.map(x=>`<button type="button" role="menuitem" class="${x.danger?'danger':''}" ${x.attrs}>${ic(x.icon)} ${esc(x.label)}</button>`).join('')}</div>`;
  }
  // Przyklejony zwarty nagłówek (po przewinięciu obrazu) i zakładki podróży - jeden pasek, żeby nic na siebie nie wchodziło.
  // primary: the overview's main action, shown on the same row as the tabs from 768 px (the phone keeps it in the page).
  function stickyHtml({title, sub='', back, tab='overview', primary=null, memories=false}, t=PL){
    return `<div class="tw-sticky" data-tw-sticky>
      <div class="tw-mini" aria-hidden="true"><a class="tw-icon sm" href="${esc(back.href)}" ${back.attrs||''} tabindex="-1">${ic('arrow-left')}</a><span class="tw-mini-tx"><b>${esc(title)}</b>${sub?`<small>${esc(sub)}</small>`:''}</span></div>
      <div class="tw-bar">${tabsHtml(tab, t, {memories})}${primary?`<button type="button" class="tw-primary tw-bar-primary" ${primary.attrs}>${ic(primary.icon)} <span>${esc(primary.label)}</span></button>`:''}</div></div>`;
  }
  function tabsHtml(current, t=PL, {memories=false}={}){
    const cur=tabOf(current), list=TABS.filter(([id])=>id!=='memories'||memories||cur==='memories');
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
      return `<${tag} class="tw-leg"${x.step?` type="button" data-tp-step="${esc(x.step)}" aria-haspopup="dialog"`:''}><small class="tw-leg-l">${esc(lbl)}${x.date?` - ${esc(x.date)}`:''}</small>
        <span class="tw-leg-r"><b class="tw-time">${esc(x.dep||'-')}</b><span class="tw-code" title="${esc(x.from||'')}">${esc(x.fromCode||x.from||'')}</span><span class="tw-arrow" aria-hidden="true">${ic(mic)}</span><span class="tw-code" title="${esc(x.to||'')}">${esc(x.toCode||x.to||'')}</span><b class="tw-time">${x.arrDate?`<small class="tw-date">${esc(x.arrDate)}</small> `:''}${esc(x.arr||'-')}</b></span>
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

  // ---------- Przegląd: Co zostało ----------
  /* Jedno miejsce na to, czego brakuje (zastępuje „Dokończ przygotowania”, „Gotowość podróży” i „Do przygotowania”).
     Wymagane punkty z PVT.readiness liczą się do postępu; opcjonalne (dojazd na lotnisko, pakowanie, miejsca do
     zobaczenia) nie. Każdy wiersz otwiera miejsce, gdzie się go uzupełnia. Wypełniony przycisk ma tylko pierwszy
     brakujący wymagany punkt (jedna główna akcja na widok). Komplet: jedna linia „Wszystko gotowe”.
     optional: [{icon, label, note, attrs}] */
  function remainingHtml(R, optional=[], t=PL){
    if(!R) return '';
    const pct=R.of?Math.round(R.ready/R.of*100):100, head=t('Co zostało','What’s left');
    if(R.done) return `<section class="tw-card tw-left done" aria-label="${esc(head)}" role="status">${ic('circle-check','tw-left-ok')}<b>${esc(t('Wszystko gotowe','All set'))}</b><small>${esc(t(`${R.ready} z ${R.of} gotowe`,`${R.ready} of ${R.of} ready`))}</small></section>`;
    const todo=R.items.filter(i=>i.required && (i.status==='missing'||i.status==='estimated'));
    const row=(i, first)=>`<li class="tw-left-row${i.status==='missing'?' miss':''}"><span class="tw-left-ic">${ic(i.status==='missing'?'circle-exclamation':i.icon)}</span><span class="tw-rtx"><b>${esc(i.label)}</b>${i.note?`<small>${esc(i.note)}</small>`:''}</span>${first?`<button type="button" class="tw-primary sm" ${i.attrs}>${esc(t('Uzupełnij','Complete'))}</button>`:`<button type="button" class="tw-link" ${i.attrs}>${esc(t('Uzupełnij','Complete'))} ${ic('chevron-right')}</button>`}</li>`;
    const first=todo.find(i=>i.status==='missing')||todo[0];
    const opt=optional.filter(Boolean);
    return `<section class="tw-card tw-left" aria-label="${esc(head)}">
      <div class="tw-left-head"><h4 class="tw-h">${esc(head)}</h4><small>${esc(t(`${R.ready} z ${R.of} gotowe`,`${R.ready} of ${R.of} ready`))}</small></div>
      <span class="tw-bar-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(t('Gotowość','Readiness'))}"><span style="width:${pct}%"></span></span>
      <ul class="tw-left-list">${todo.map(i=>row(i, i===first)).join('')}</ul>
      ${opt.length?`<p class="tw-left-opt">${esc(t('Opcjonalnie:','Optional:'))}</p><ul class="tw-left-list opt">${opt.map(o=>`<li><button type="button" class="tw-left-orow" ${o.attrs}>${ic(o.icon,'tw-left-oic')}<span class="tw-rtx"><b>${esc(o.label)}</b>${o.note?`<small>${esc(o.note)}</small>`:''}</span>${ic('chevron-right','tw-chev')}</button></li>`).join('')}</ul>`:''}
    </section>`;
  }

  // ---------- Przegląd: przebieg podróży (pionowa lista) ----------
  /* sections: [{label, rows:[{time, title, place, statusText, status, attrs}]}]; wiersz z attrs otwiera szczegóły.
     Godzina liczona przez aplikację bez wartości → „--:--”. */
  function routeHtml(sections, {more=null}={}, t=PL){
    const list=(sections||[]).filter(s=>s.rows.length);
    if(!list.length) return `<section class="tw-card tw-route empty"><h4 class="tw-h">${esc(t('Przebieg podróży','Journey'))}</h4><p class="tw-muted">${esc(t('Nie ma jeszcze zapisanego dojazdu. Uzupełnij go w planerze.','No journey saved yet. Add it in the planner.'))}</p><button type="button" class="btn-ghost" data-tp-plan>${ic('pen')} ${esc(t('Edytuj w planerze','Edit in the planner'))}</button></section>`;
    const row=r=>{ const tag=r.attrs?'button':'div';
      return `<li><${tag} class="tw-route-row${r.status==='missing'?' gap':''}"${r.attrs?` type="button" ${r.attrs}`:''}><span class="tw-route-time">${esc(r.time||(r.calc?'--:--':''))}</span><span class="tw-rtx"><b>${esc(r.title)}</b>${r.place?`<small>${esc(r.place)}</small>`:''}</span>${r.statusText?`<span class="tw-st st-${esc(r.status||'planned')}">${esc(r.statusText)}</span>`:''}</${tag}></li>`; };
    return `<section class="tw-card tw-route" aria-label="${esc(t('Przebieg podróży','Journey'))}">
      <div class="tw-route-head"><h4 class="tw-h">${esc(t('Przebieg podróży','Journey'))}</h4>${more?`<button type="button" class="tw-link" ${more}>${esc(t('Cały plan','Full plan'))} ${ic('chevron-right')}</button>`:''}</div>
      ${list.map(s=>`<h5 class="tw-route-sec">${esc(s.label)}</h5><ol class="tw-route-list">${s.rows.map(row).join('')}</ol>`).join('')}</section>`;
  }

  // ---------- Przegląd: karta w prawej kolumnie ----------
  // Jedna karta na sprawę (Nocleg, Budżet, Uczestnicy, Alert cenowy): nagłówek, wartość, linia pod spodem, „>”.
  function sideCardHtml({icon, title, value, sub='', attrs='', tone='plain'}){
    const tag=attrs?'button':'div';
    return `<${tag} class="tw-card tw-sidecard tone-${esc(tone)}"${attrs?` type="button" ${attrs}`:''}><span class="tw-sc-k">${ic(icon)} ${esc(title)}</span>${attrs?ic('chevron-right','tw-chev'):''}<b class="tw-sc-v">${value}</b>${sub?`<small class="tw-sc-s">${sub}</small>`:''}</${tag}>`;
  }

  // ---------- Przegląd: plan zwiedzania (zawsze ostatni) ----------
  function sightsBriefHtml({collected=0, plannedDays=0, locked=false}, t=PL){
    const head=t('Plan zwiedzania','Sightseeing plan');
    if(!collected) return `<section class="tw-card tw-sbrief" aria-label="${esc(head)}"><h4 class="tw-h">${esc(head)}</h4><p class="tw-muted">${esc(t('Brak zapisanych miejsc','No places saved'))}</p>${locked?'':`<button type="button" class="btn-ghost" data-dash-tab="plan" data-tw-sub="places">${ic('plus')} ${esc(t('Dodaj miejsca','Add places'))}</button>`}</section>`;
    return `<section class="tw-card tw-sbrief" aria-label="${esc(head)}"><h4 class="tw-h">${esc(head)}</h4><p><b>${esc(t(`${collected} ${plural(collected,'miejsce','miejsca','miejsc')}`,`${collected} place${collected===1?'':'s'}`))}</b> · ${esc(t(`${plannedDays} ${plural(plannedDays,'dzień','dni','dni')} z planem`,`${plannedDays} day${plannedDays===1?'':'s'} planned`))}</p><button type="button" class="tw-link" data-dash-tab="plan" data-tw-sub="places">${esc(locked?t('Zobacz odwiedzone miejsca','See visited places'):t('Zobacz miejsca','See places'))} ${ic('chevron-right')}</button></section>`;
  }

  // ---------- Plan: przełącznik Dni / Miejsca ----------
  function planSwitchHtml(sub, places=0, t=PL){
    const b=(id,label)=>`<button type="button" role="tab" class="tw-seg${sub===id?' on':''}" aria-selected="${sub===id}" data-dash-tab="plan" data-tw-sub="${id}">${esc(label)}</button>`;
    return `<div class="tw-segs" role="tablist" aria-label="${esc(t('Widok planu','Plan view'))}">${b('days',t('Dni','Days'))}${b('places',t(`Miejsca ${places}`,`Places ${places}`))}</div>`;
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

  root.PVW={TABS, OLD_TABS, subOf, remainingHtml, routeHtml, sideCardHtml, sightsBriefHtml, planSwitchHtml, contextHtml, journeyAsideHtml, TAB_IDS, tabOf, dateRange, nightsText, peopleText, headerHtml, menuHtml, stickyHtml, tabsHtml, readinessHtml, tasksHtml, primaryAction, primaryHtml, journeySummaryHtml, sightsSummaryHtml, toolCardHtml, toolsHtml, moreHtml, timelineItemHtml, timelineHtml, groupByDay};
})(typeof window!=='undefined'?window:globalThis);
