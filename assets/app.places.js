/* Lokalne zwiedzanie, etap 1 (docs/LOCAL_EXPLORING.md): Odkrywaj → Moje miejsca → Plan dni.
   Plan zwiedzania to dokument: zebrane miejsca (bez dnia albo przypisane do dnia, z kolejnością), ustawienia całej
   podróży i ustawienia dni. Ten moduł nie zna DOM ani serwera - tylko model, liczenie dnia, porządkowanie trasy
   i HTML. app.js zapisuje dokument (serwer albo urządzenie) i odtwarza z niego dawne grupy trip.explore, z których
   korzystają mapa, trasa po drogach i etapy podróży.
   Uczciwość: czasy przejść i przejazdów pochodzą z trasy (PVX), gdy ją znamy; inaczej to szacunek i tak go opisujemy.
   Niczego nie usuwamy bez prośby: miejsce zdjęte z dnia wraca do „Moich miejsc”. */
(function(root){
  'use strict';
  const PVX=()=>root.PVX;
  const PL=(pl)=>pl;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const has=p=>p&&Number.isFinite(+p.lat)&&Number.isFinite(+p.lon);
  const MAX_DAY=20;
  const DEFAULTS={start:'09:00', budget:480, startFrom:'home', returnHome:true, mode:'walk', pace:'normal', meal:true, mealMin:60, rest:false};
  const PACE={easy:1.25, normal:1, fast:0.8};
  const PRIO=[['must','Obowiązkowe','Must see'],['pref','Chcę zobaczyć','Preferred'],['opt','Jeśli starczy czasu','Optional']];
  const id=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
  const toMin=t=>{ const [h,m]=String(t||'').split(':').map(Number); return Number.isFinite(h)?h*60+(m||0):null; };
  const clock=m=>{ m=((Math.round(m)%1440)+1440)%1440; return `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`; };
  // Szacunki odcinków (te same co w PVX): pieszo, autem, komunikacją; dalej niż WALK_MAX_KM nie pieszo.
  const WALK_MAX_KM=4;
  const tooFar=k=>k!=null&&Number.isFinite(+k)&&+k>WALK_MAX_KM;
  const estMin=(k, m)=>m==='car'?Math.max(2, Math.round(Math.min(k,15)*1.35/40*60+Math.max(0,k-15)*1.3/70*60)+3)
    :m==='transit'?Math.max(5, Math.round(Math.min(k,15)*1.3/18*60+Math.max(0,k-15)*1.3/45*60)+8):Math.max(1, Math.round(k*1.25/4.8*60));
  const fmtMin=(m,t=PL)=>PVX()?.fmtMin?PVX().fmtMin(m,t):`${Math.round(m)} min`;

  // ---------- model ----------
  function newPlan(city, title=''){ return {id:id(), city, title, places:[], days:{}, defaults:{}, version:0}; }
  const placeFromItem=(x, day='', order=0)=>{ const p={id:x.id||id(), name:x.name, priority:x.priority||'pref', day, added:Date.now()};
    for(const k of ['wiki','kind','note','desc','url','img','area','from','fromName','min','lat','lon','fromLat','fromLon']) if(x[k]!=null && x[k]!=='') p[k]=x[k];
    if(day) p.order=order; return p; };
  // Dawne plany dni (trip.explore: grupy {city, day, items, start, budget, mode, startFrom…}) → jeden dokument miasta.
  function fromGroups(groups, city, firstDay=''){
    const plan=newPlan(city); plan.migrated=true;
    for(const g of groups||[]){
      if(!g || g.city!==city || g.trip) continue;
      const day=g.day||firstDay;
      (g.items||[]).forEach((x,i)=>{ if(!plan.places.some(p=>p.id===x.id)) plan.places.push(placeFromItem(x, day, i)); });
      const s={}; for(const k of ['start','budget','mode','startFrom','startLat','startLon','startName','endAt','endLat','endLon','endName']) if(g[k]!=null&&g[k]!=='') s[k]=g[k];
      if(s.endAt==='none'){ delete s.endAt; s.returnHome=false; }
      if(day && Object.keys(s).length) plan.days[day]={...(plan.days[day]||{}), ...s};
    }
    return plan;
  }
  const dayPlaces=(plan, day)=>plan.places.filter(p=>p.day===day && !p.skipped).sort((a,b)=>(a.order??0)-(b.order??0));
  const unassigned=plan=>plan.places.filter(p=>!p.day);
  // Dokument → grupy trip.explore tego miasta (pozostałe grupy, np. wycieczki jednodniowe, zostają bez zmian).
  function toGroups(plan, groups){
    const others=(groups||[]).filter(g=>g.city!==plan.city || g.trip), days=[...new Set(plan.places.filter(p=>p.day).map(p=>p.day)), ...Object.keys(plan.days)];
    const out=[...others];
    for(const day of [...new Set(days)].sort()){
      const items=dayPlaces(plan, day).slice(0,MAX_DAY).map(p=>{ const x={id:p.id, name:p.name}; for(const k of ['wiki','kind','note','url','lat','lon','min','from','fromName','fromLat','fromLon']) if(p[k]!=null&&p[k]!=='') x[k]=p[k]; return x; });
      const s=plan.days[day]||{}, meta={};
      for(const k of ['start','budget','mode','startLat','startLon','startName','endLat','endLon','endName']) if(s[k]!=null&&s[k]!=='') meta[k]=s[k];
      if(s.startFrom&&s.startFrom!=='home') meta.startFrom=s.startFrom;
      if(s.returnHome===false) meta.endAt='none'; else if(s.endAt&&s.endAt!=='home') meta.endAt=s.endAt;
      const was=(groups||[]).find(g=>g.city===plan.city && !g.trip && g.day===day)||{};
      for(const k of ['inTrip','name','lat','lon','wiki']) if(was[k]!=null) meta[k]=was[k];
      if(items.length||Object.keys(meta).length) out.push({city:plan.city, day, items, ...meta});
    }
    return out;
  }
  // Zmiana w widoku dnia (kolejność, nowe miejsce, zdjęcie z dnia) → dokument. Zdjęte z dnia wraca do „Moich miejsc”.
  function syncDay(plan, day, items, meta={}){
    const ids=new Set(items.map(x=>x.id));
    for(const p of plan.places) if(p.day===day && !ids.has(p.id) && !p.skipped){ p.day=''; delete p.order; }
    items.forEach((x,i)=>{ let p=plan.places.find(q=>q.id===x.id);
      if(!p){ p=placeFromItem(x, day, i); plan.places.push(p); }
      Object.assign(p, {day, order:i}); for(const k of ['name','note','min','from','fromName','fromLat','fromLon','lat','lon']) if(x[k]!==undefined) p[k]=x[k];
      for(const k of ['from','fromName','fromLat','fromLon']) if(x[k]===undefined) delete p[k]; });
    const s={...(plan.days[day]||{})};
    for(const k of ['start','budget','mode','startFrom','startLat','startLon','startName','endAt','endLat','endLon','endName']) if(k in meta){ if(meta[k]===''||meta[k]==null) delete s[k]; else s[k]=meta[k]; }
    if(Object.keys(s).length) plan.days[day]=s; else delete plan.days[day];
    return plan;
  }
  function assign(plan, pid, day){
    const p=plan.places.find(x=>x.id===pid); if(!p) return plan;
    if(!day){ p.day=''; delete p.order; return plan; }
    if(p.day===day) return plan;
    const n=dayPlaces(plan, day).length; p.day=day; p.order=n; delete p.skipped; return plan;
  }
  function move(plan, pid, dir){
    const p=plan.places.find(x=>x.id===pid); if(!p?.day) return plan;
    const list=dayPlaces(plan, p.day), i=list.indexOf(p), j=i+dir; if(j<0||j>=list.length) return plan;
    [list[i], list[j]]=[list[j], list[i]]; list.forEach((x,k)=>{ x.order=k; }); return plan;
  }
  const settingsFor=(plan, day)=>({...DEFAULTS, ...(plan.defaults||{}), ...((day&&plan.days?.[day])||{})});
  /* Skąd zaczyna się dzień i dokąd idziesz po zwiedzaniu. Oba punkty domyślnie to nocleg. kind: home, centre, custom
     (z położeniem {lat, lon, label}, np. lotnisko) albo none (tylko koniec: dzień kończy się w ostatnim miejscu).
     Koniec „none” zapisujemy jak dotąd (returnHome: false), więc dawne plany działają bez zmian. */
  const endKind=s=>s.returnHome===false?'none':['centre','custom'].includes(s.endAt)&&(s.endAt!=='custom'||s.endLat!=null)?s.endAt:'home';
  const startKind=s=>['centre','custom'].includes(s.startFrom)&&(s.startFrom!=='custom'||s.startLat!=null)?s.startFrom:'home';
  function setEnds(s, which, kind, pt=null){
    const at=which==='end'?'endAt':'startFrom';
    for(const k of ['Lat','Lon','Name']) delete s[which+k];
    if(which==='end') s.returnHome=kind!=='none';
    if(kind==='none'){ delete s.endAt; return s; }
    s[at]=kind;
    if(kind==='custom'&&pt){ s[which+'Lat']=+pt.lat; s[which+'Lon']=+pt.lon; s[which+'Name']=String(pt.label||'').slice(0,120); }
    return s;
  }

  // ---------- liczenie dnia ----------
  // Czas zwiedzania z tempem; przejścia/przejazdy z PVX (trasa albo szacunek); przerwa na posiłek, gdy dzień ją obejmuje;
  // powrót do noclegu (szacunek z odległości). Konflikty: brak czasu, spóźnienie na rezerwację, rezerwacja innego dnia.
  function dayStats(plan, day, {ctx=null, mins=null, back=null}={}){
    const s=settingsFor(plan, day), list=dayPlaces(plan, day), pace=PACE[s.pace]||1;
    const visit=list.reduce((a,p)=>a+Math.round((p.min||PVX()?.visitMin?.(p)||60)*pace),0);
    const travel=(mins||[]).reduce((a,m)=>a+(m||0),0);
    const start=toMin(s.start)??540, avail=s.end?Math.max(0,(toMin(s.end)??0)-start):s.budget;
    const meal=s.meal&&list.length&&start<14*60&&start+avail>12*60?(s.mealMin||60):0;
    const ret=s.returnHome&&back!=null?back:0;
    const total=visit+travel+meal+ret, conflicts=[];
    if(list.length && total>avail) conflicts.push({kind:'time', over:total-avail});
    // Rezerwacje: przyjście na miejsce o czasie (wg harmonogramu dnia).
    let t=start; list.forEach((p,i)=>{ t+=(mins?.[i]||0); if(p.fixed?.day===day){ const want=toMin(p.fixed.time); if(t>want+5) conflicts.push({kind:'late', id:p.id, name:p.name, late:t-want}); else t=Math.max(t,want); } t+=Math.round((p.min||60)*pace); });
    for(const p of plan.places) if(p.fixed && p.day && p.fixed.day!==p.day) conflicts.push({kind:'wrongday', id:p.id, name:p.name, day:p.fixed.day});
    if(list.length>MAX_DAY) conflicts.push({kind:'many', n:list.length});
    return {count:list.length, visit, travel, meal, ret, total, avail, free:avail-total, start, end:start+total, conflicts, settings:s, runStarted:!!(list.length && plan.days?.[day]?.run?.started && !plan.days[day].run.done), dayDone:!!plan.days?.[day]?.run?.done};
  }

  // ---------- porządkowanie trasy (deterministyczne) ----------
  // Najbliższy sąsiad od startu, potem 2-opt; miejsca z rezerwacją wstawiamy tam, gdzie zdążymy na ich godzinę.
  const dist=(a,b)=>PVX()?.km?PVX().km(a,b):Math.hypot(a.lat-b.lat,a.lon-b.lon)*111;
  // end: dokąd idziesz po zwiedzaniu - droga z ostatniego miejsca też się liczy.
  function routeLen(seq, start, end=null){ let s=0, prev=start; for(const p of [...seq, ...(end&&seq.length?[end]:[])]){ if(has(prev)&&has(p)) s+=dist(prev,p); prev=p; } return s; }
  function optimise(list, start, end=null){
    const free=list.filter(p=>!p.fixed && has(p)), fixed=list.filter(p=>p.fixed).sort((a,b)=>String(a.fixed.time).localeCompare(b.fixed.time)), loose=list.filter(p=>!p.fixed && !has(p));
    const seq=[]; let cur=has(start)?start:free[0], rest=[...free];
    while(rest.length){ rest.sort((a,b)=>dist(cur,a)-dist(cur,b)); cur=rest.shift(); seq.push(cur); }
    for(let improved=true, guard=0; improved && guard<50; guard++){ improved=false;
      for(let i=0;i<seq.length-1;i++) for(let j=i+1;j<seq.length;j++){ const next=[...seq.slice(0,i), ...seq.slice(i,j+1).reverse(), ...seq.slice(j+1)]; if(routeLen(next,start,end)+1e-9<routeLen(seq,start,end)){ seq.splice(0,seq.length,...next); improved=true; } } }
    // Rezerwacje: wg godziny - przed pierwszym miejscem, które w kolejności „nie mieści się” przed nimi (proporcja dnia).
    const out=[...seq];
    for(const f of fixed){ const pos=Math.min(out.length, Math.round(out.length*Math.max(0,Math.min(1,((toMin(f.fixed.time)??720)-540)/480)))); out.splice(pos,0,f); }
    return [...out, ...loose].map(p=>p.id);
  }
  // Rozplanowanie nieprzypisanych miejsc na dni: grupy blisko siebie (k-średnich po współrzędnych), obowiązkowe
  // najpierw, każdy dzień w granicach swojego czasu. Nic nie jest usuwane: co się nie mieści, zostaje nieprzypisane.
  function distribute(plan, days, {visitOf=p=>p.min||60}={}){
    const pool=unassigned(plan).filter(has).sort((a,b)=>'mpo'.indexOf((a.priority||'pref')[0])-'mpo'.indexOf((b.priority||'pref')[0]));
    if(!pool.length||!days.length) return {assign:{}, left:unassigned(plan).map(p=>p.id)};
    // Najpierw do dni, które już mają miejsca w pobliżu (do 1,5 km od ich środka), jeśli starczy czasu.
    const out0={}, near=[], load0=d=>dayPlaces(plan,d).reduce((a,p)=>a+visitOf(p)+20,0)+(out0[d]||[]).reduce((a,id)=>a+visitOf(plan.places.find(x=>x.id===id))+20,0);
    const centre=d=>{ const l=dayPlaces(plan,d).filter(has); return l.length?{lat:l.reduce((a,p)=>a+ +p.lat,0)/l.length, lon:l.reduce((a,p)=>a+ +p.lon,0)/l.length}:null; };
    for(const p of pool){ let best=null, bd=1.5; for(const d of days){ const c=centre(d); if(c&&dist(p,c)<bd&&load0(d)+visitOf(p)+20<=settingsFor(plan,d).budget){ best=d; bd=dist(p,c); } }
      if(best){ (out0[best]=out0[best]||[]).push(p.id); near.push(p); } }
    pool.splice(0, pool.length, ...pool.filter(p=>!near.includes(p)));
    if(!pool.length) return {assign:out0, left:unassigned(plan).filter(p=>!has(p)).map(p=>p.id)};
    const k=Math.min(days.length, pool.length); let cents=pool.slice(0,k).map(p=>({lat:+p.lat, lon:+p.lon})), groups=[];
    for(let it=0; it<12; it++){ groups=cents.map(()=>[]); for(const p of pool){ let b=0; cents.forEach((c,i)=>{ if(dist(p,c)<dist(p,cents[b])) b=i; }); groups[b].push(p); }
      cents=groups.map((g,i)=>g.length?{lat:g.reduce((a,p)=>a+ +p.lat,0)/g.length, lon:g.reduce((a,p)=>a+ +p.lon,0)/g.length}:cents[i]); }
    // Najpierw dni z najmniejszym zajęciem dostają największe grupy.
    const load=load0, order=[...days].sort((a,b)=>load(a)-load(b)), out=out0, left=[];
    groups.sort((a,b)=>b.length-a.length).forEach((g,i)=>{ const day=order[i%order.length], cap=settingsFor(plan,day).budget-load(day); let used=0;
      for(const p of g){ const need=visitOf(p)+20; if(used+need<=cap||p.priority==='must'&&used<cap){ (out[day]=out[day]||[]).push(p.id); used+=need; } else left.push(p.id); } });
    unassigned(plan).filter(p=>!has(p)).forEach(p=>left.push(p.id));
    return {assign:out, left};
  }

  // ---------- HTML ----------
  // dayTrip: wycieczka jednodniowa ma jeden dzień i bez „Moich miejsc” - Odkrywaj · Plan · Zapytaj.
  function tabsHtml(tab, {saved=0, planned=0, ask=false, dayTrip=false, days=0, ready=0, unassigned=0, ai=false}={}, t=PL){
    if(!dayTrip) return progressHtml(tab, {saved, planned, ask, days, ready, unassigned, ai}, t);
    const tabs=[['attr',t('Odkrywaj','Discover'),0,'compass'],['plan',t('Plan','Plan'),planned,'calendar-days'],...(ask?[['ask',t('Zapytaj','Ask'),0,'comments']]:[])];
    return `<div class="xa-tabs xp-tabs mp-tabs" role="tablist" style="--n:${tabs.length}">${tabs.map(([k,l,n,i])=>`<button type="button" role="tab" class="xa-tab${k===tab?' on':''}" aria-selected="${k===tab}" data-xa-tab="${k}"><span class="mp-ti"><i class="fa-solid fa-${i}" aria-hidden="true"></i>${n?`<span class="xa-count">${n}</span>`:''}</span><span class="mp-tl">${esc(l)}</span></button>`).join('')}</div>`;
  }
  /* Plan podróży w dwóch krokach: 1. Miejsca do zwiedzania (Odkrywaj · Zapytaj Podavo AI · Moje miejsca) - zbierasz
     miejsca bez dni; 2. Plan dni - dzień po dniu układasz trasę: skąd, dokąd, czas przejścia liczy się sam. */
  function stepsHtml(tab, {saved=0, planned=0, ask=false, days=0, ready=0}={}, t=PL){
    const one=tab!=='plan', step=(n,k,label,sub,on,icon)=>`<button type="button" class="ps-step${on?' on':''}" data-xa-tab="${k}" aria-current="${on?'step':'false'}"><span class="ps-n" aria-hidden="true">${n}</span><span class="ps-tx"><b>${esc(label)}</b><small>${esc(sub)}</small></span><i class="fa-solid fa-${icon} ps-ic" aria-hidden="true"></i></button>`;
    const steps=`<nav class="ps-steps" aria-label="${esc(t('Kroki planu podróży','Trip plan steps'))}">
      ${step(1, saved&&tab==='plan'?'mine':one?tab:'attr', t('Miejsca do zwiedzania','Places to visit'), saved?t(`${placesWord(saved,t)} wybrano`,`${placesWord(saved,t)} chosen`):t('wybierz, co chcesz zobaczyć','choose what to see'), one, 'map-location-dot')}
      <i class="fa-solid fa-chevron-right ps-sep" aria-hidden="true"></i>
      ${step(2, 'plan', t('Plan dni','Day plans'), days?t(`gotowe dni: ${ready} z ${days}`,`days ready: ${ready} of ${days}`):t('dzień po dniu','day by day'), !one, 'route')}</nav>`;
    if(!one) return steps;
    const subs=[['attr',t('Odkrywaj','Discover'),0,'compass'],...(ask?[['ask',t('Zapytaj Podavo','Ask Podavo'),0,'wand-magic-sparkles']]:[]),['mine',t('Moje miejsca','My places'),saved,'bookmark']];
    return `${steps}<div class="xa-tabs xp-tabs mp-tabs ps-subs" role="tablist" style="--n:${subs.length}">${subs.map(([k,l,n,i])=>`<button type="button" role="tab" class="xa-tab${k===tab?' on':''}" aria-selected="${k===tab}" data-xa-tab="${k}"><span class="mp-ti"><i class="fa-solid fa-${i}" aria-hidden="true"></i>${n?`<span class="xa-count">${n}</span>`:''}</span><span class="mp-tl">${esc(l)}</span></button>`).join('')}</div>`;
  }
  const KIND_ICON={museum:'building-columns', church:'church', castle:'chess-rook', park:'tree', nature:'mountain-sun', view:'binoculars', beach:'umbrella-beach', square:'landmark', monument:'monument', food:'utensils'};
  const dayLabel=(days, d, t)=>{ const i=days.findIndex(x=>x.value===d); return i<0?d:t(`Dzień ${i+1} · ${days[i].label}`,`Day ${i+1} · ${days[i].label}`); };
  // Nagłówek dnia: tytuł, podsumowanie (start, czas, wolny czas), konflikty, ustawienia, „Ułóż kolejność”, nieprzypisane.
  function dayHeadHtml(plan, day, stats, {days=[], edit=true, t=PL, waiting=[], proposal=null, ai=false, aiBusy=false}={}){
    const s=stats.settings, i=days.findIndex(d=>d.value===day), title=s.title||'';
    const sum=[`<i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(s.start)}–${esc(clock(stats.end))}`, `${esc(t('plan','plan'))} ${esc(fmtMin(stats.total,t))} / ${esc(fmtMin(stats.avail,t))}`, stats.free>=0?`<span class="xp-free">${esc(t(`wolne ${fmtMin(stats.free,t)}`,`${fmtMin(stats.free,t)} free`))}</span>`:''].filter(Boolean).join(' · ');
    const extra=[stats.meal?t(`posiłek ${fmtMin(stats.meal,t)}`,`meal ${fmtMin(stats.meal,t)}`):'', stats.ret?t(`powrót ${fmtMin(stats.ret,t)}`,`return ${fmtMin(stats.ret,t)}`):''].filter(Boolean).join(' · ');
    const cf=stats.conflicts.map(c=>c.kind==='time'?t(`Za dużo na ten dzień o ${fmtMin(c.over,t)} - przenieś miejsce na inny dzień, skróć zwiedzanie albo wydłuż dzień.`,`Too much for this day by ${fmtMin(c.over,t)} - move a place to another day, shorten visits or extend the day.`)
      :c.kind==='late'?t(`${c.name}: spóźnienie na rezerwację o ${fmtMin(c.late,t)} - ułóż kolejność albo zacznij wcześniej.`,`${c.name}: late for the booking by ${fmtMin(c.late,t)} - reorder or start earlier.`)
      :c.kind==='wrongday'?t(`${c.name} ma rezerwację na ${dayLabel(days,c.day,t)}.`,`${c.name} is booked for ${dayLabel(days,c.day,t)}.`)
      :t(`W jednym dniu mapa pokazuje do ${MAX_DAY} miejsc (masz ${c.n}).`,`The map shows up to ${MAX_DAY} places a day (you have ${c.n}).`));
    const prop=proposal?proposalHtml(proposal,t):'';
    const wait=edit&&waiting.length?`<details class="xp-waiting"><summary>${esc(t(`Nieprzypisane miejsca (${waiting.length})`,`Unassigned places (${waiting.length})`))}</summary><ul>${waiting.map(p=>`<li><span>${esc(p.name)}${p.priority==='must'?` <span class="xp-must">${esc(t('obowiązkowe','must'))}</span>`:''}</span><button type="button" class="btn-ghost" data-xp-assign-here="${esc(p.id)}"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Do tego dnia','To this day'))}</button></li>`).join('')}</ul></details>`:'';
    return `<section class="xp-dayhead">
        <div class="xp-dayttl"><h4>${esc(i>=0?t(`Dzień ${i+1}`,`Day ${i+1}`):'')}${title?` · ${esc(title)}`:''}</h4>${edit?`<span class="xp-ttlacts">${stats.count?`<button type="button" class="${stats.dayDone?'btn-grad xp-done on':'btn-ghost xp-done'}" data-day-done aria-pressed="${!!stats.dayDone}" title="${esc(stats.dayDone?t('Dzień zakończony - kliknij, aby cofnąć','Day done - click to undo'):t('Oznacz dzień jako zakończony','Mark the day as done'))}"><i class="fa-solid fa-${stats.dayDone?'circle-check':'check'}" aria-hidden="true"></i> ${esc(stats.dayDone?t('Zakończony','Done'):t('Gotowe','Done'))}</button>`:''}<button type="button" class="xa-mapbtn xp-gear" data-xp-settings aria-label="${esc(t('Ustawienia dnia','Day settings'))}"><i class="fa-solid fa-sliders" aria-hidden="true"></i></button></span>`:''}</div>
        <p class="xp-sum">${sum}${extra?`<br><small>${esc(extra)}</small>`:''}</p>
        ${cf.length?`<ul class="xp-conf" role="alert">${cf.map(x=>`<li><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(x)}</li>`).join('')}</ul>`:''}
        ${edit&&stats.count&&!stats.dayDone?`<div class="xp-dayrow">${stats.dayDone?'':`<button type="button" class="btn-grad" data-run-start title="${esc(stats.runStarted?t('Kontynuuj zwiedzanie','Continue sightseeing'):t('Rozpocznij zwiedzanie','Start sightseeing'))}"><i class="fa-solid fa-person-hiking" aria-hidden="true"></i> ${esc(stats.runStarted?t('Kontynuuj','Continue'):t('Rozpocznij','Start'))}</button>`}${stats.count>1&&!stats.dayDone?`<button type="button" class="btn-ghost" data-xp-optimise title="${esc(t('Ułóż najkrótszą kolejność','Find the shortest order'))}"><i class="fa-solid fa-route" aria-hidden="true"></i> ${esc(t('Najkrócej','Shortest'))}</button>`:''}</div>`:''}
        <div class="xp-dayacts">${edit&&stats.free>=45&&!stats.dayDone?`<button type="button" class="btn-ghost" data-xp-fill="${Math.round(stats.free)}"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${esc(t(`Dopełnij wolny czas (${fmtMin(stats.free,t)})`,`Fill the free time (${fmtMin(stats.free,t)})`))}</button>`:''}
        ${edit&&ai?aiButton('day', aiBusy, t('Ułóż ten dzień','Plan this day'), t):''}
        </div>
        ${prop}${wait}
      </section>`;
  }
  /* ---------- Plan dni: podróż dnia (skąd → dokąd → dokąd dalej…) ----------
     Nagłówek dnia: nazwa i data, godziny, konflikty, a pod spodem trzy działania dnia: Rozpocznij zwiedzanie,
     Komunikacja lokalna i Wygeneruj plan z AI. Ustawienia (start, tempo, pieszo/autem) są w oknie pod zębatką. */
  function journeyHeadHtml(plan, day, stats, {days=[], edit=true, t=PL, proposal=null, ai=false, aiBusy=false}={}){
    const s=stats.settings, i=days.findIndex(d=>d.value===day), title=s.title||'';
    const sum=stats.count?[`<i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(s.start)}–${esc(clock(stats.end))}`, t(`zwiedzanie ${fmtMin(stats.visit,t)}`,`${fmtMin(stats.visit,t)} of visits`), stats.travel?t(`w drodze ${fmtMin(stats.travel,t)}`,`${fmtMin(stats.travel,t)} on the way`):'', stats.free>=0?`<span class="xp-free">${esc(t(`wolne ${fmtMin(stats.free,t)}`,`${fmtMin(stats.free,t)} free`))}</span>`:''].filter(Boolean).join(' · ')
      :`<i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(t(`Start o ${s.start} · na zwiedzanie ${fmtMin(stats.avail,t)}`,`Start at ${s.start} · ${fmtMin(stats.avail,t)} for sightseeing`))}`;
    const cf=stats.conflicts.map(c=>c.kind==='time'?t(`Za dużo na ten dzień o ${fmtMin(c.over,t)} - zdejmij miejsce z dnia albo wydłuż dzień (zębatka).`,`Too much for this day by ${fmtMin(c.over,t)} - take a place off the day or make the day longer (gear).`)
      :c.kind==='late'?t(`${c.name}: spóźnienie na rezerwację o ${fmtMin(c.late,t)}.`,`${c.name}: late for the booking by ${fmtMin(c.late,t)}.`)
      :c.kind==='wrongday'?t(`${c.name} ma rezerwację na ${dayLabel(days,c.day,t)}.`,`${c.name} is booked for ${dayLabel(days,c.day,t)}.`)
      :t(`W jednym dniu mapa pokazuje do ${MAX_DAY} miejsc (masz ${c.n}).`,`The map shows up to ${MAX_DAY} places a day (you have ${c.n}).`));
    const act=(attr, icon, label, cls='btn-ghost')=>`<button type="button" class="${cls}" ${attr}><i class="fa-solid fa-${icon}" aria-hidden="true"></i> ${esc(label)}</button>`;
    const acts=edit?`<div class="jr-acts">${stats.count?act('data-run-start', 'person-hiking', stats.runStarted?t('Kontynuuj zwiedzanie','Continue exploring'):t('Rozpocznij zwiedzanie','Start exploring'), 'btn-grad'):''}${ai?`<button type="button" class="btn-ghost xp-ai" data-agent-day="${esc(day)}" ${aiBusy?'disabled aria-busy="true"':''}><i class="fa-solid fa-${aiBusy?'spinner fa-spin':'wand-magic-sparkles'}" aria-hidden="true"></i> ${esc(aiBusy?t('AI układa plan…','AI is planning…'):t('Wygeneruj plan','Generate a plan'))}</button>`:''}</div>`:'';
    return `<section class="xp-dayhead jr-head">
        <div class="xp-dayttl"><h4>${esc(i>=0?t(`Dzień ${i+1}`,`Day ${i+1}`):'')}${i>=0?` <span class="jr-date">${esc(days[i].label)}</span>`:''}${title?` · ${esc(title)}`:''}${s.ready?` <span class="jr-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${esc(t('gotowy','ready'))}</span>`:''}</h4>${edit?`<span class="xp-ttlacts"><button type="button" class="xa-mapbtn xp-gear" data-xp-settings aria-label="${esc(t('Ustawienia dnia','Day settings'))}" title="${esc(t('Ustawienia dnia: start, godziny, pieszo czy autem','Day settings: start, hours, walking or driving'))}"><i class="fa-solid fa-sliders" aria-hidden="true"></i></button></span>`:''}</div>
        <p class="xp-sum">${sum}</p>
        ${cf.length?`<ul class="xp-conf" role="alert">${cf.map(x=>`<li><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(x)}</li>`).join('')}</ul>`:''}
        ${acts}${proposal?proposalHtml(proposal,t):''}
      </section>`;
  }
  /* ---------- Plan zwiedzania, faza 3 (docs/TRIP_WORKSPACE.md) ----------
     Miejsca: jedna linia z liczbą zebranych miejsc. Plan dni jest osobno, w oknie nad zakładką Dni. */
  function progressHtml(tab, {saved=0}={}, t=PL){
    const one=tab!=='plan';
    // Plan dni (okno na cały ekran) zaczyna się od razu od wyboru dnia.
    if(!one) return '';
    // Miejsca: tylko miejsca - co zebrano i lista do usuwania. Dni układa się w zakładce „Dni”.
    return `<div class="ps-prog ps-one"><span class="ps-progtx">${esc(t('Zbierz tu miejsca, które chcesz zobaczyć. Na dni rozłożysz je w części Planuj dni.','Collect the places you want to see here. Spread them over days in Plan the days.'))}</span>${saved?`<button type="button" class="ps-chosen" data-xp-chosen aria-haspopup="dialog" title="${esc(t('Pokaż wybrane miejsca i usuń niepotrzebne','Show chosen places and remove the ones you don’t need'))}"><i class="fa-solid fa-bookmark" aria-hidden="true"></i> ${esc(t(`${placesWord(saved,t)} wybrano`,`${placesWord(saved,t)} chosen`))}</button>`:''}</div>`;
  }
  /* Podsumowanie dnia (DailySummary) + jedna główna akcja + pasek ikon (ContextualActionToolbar).
     Nazwa dnia (albo „Dzień N”), godziny i liczba miejsc; trzy liczby z planu: zwiedzanie, w drodze, czas wolny (klik →
     propozycja na wolny czas). Data jest już w wyborze dnia, więc tu jej nie powtarzamy. Główna akcja zależy od stanu:
     Kontynuuj zwiedzanie (trwa), Dokończ plan dnia (dzień pusty albo niezatwierdzony), Rozpocznij zwiedzanie (gotowy). */
  // „4h 15m”, „36 min” - zwięzły zapis w liczbach podsumowania dnia.
  const hm=m=>{ m=Math.max(0,Math.round(m)); return m<60?`${m} min`:`${Math.floor(m/60)}h${m%60?` ${String(m%60).padStart(2,'0')}m`:''}`; };
  function dayPanelHtml(plan, day, stats, {days=[], edit=true, t=PL, proposal=null, ai=false, aiBusy=false, next='', run=false}={}){
    const s=stats.settings, i=days.findIndex(d=>d.value===day), title=s.title||(i>=0?t(`Dzień ${i+1}`,`Day ${i+1}`):'');
    // Dzień bez miejsc nie jest „gotowy” (np. po „Wyczyść dzień” w starszej wersji, która zostawiała status).
    const n=stats.count, ready=!!plan.days?.[day]?.ready && n>0;
    const cf=stats.conflicts.map(c=>c.kind==='time'?t(`Za dużo na ten dzień o ${fmtMin(c.over,t)} - zdejmij miejsce z dnia albo wydłuż dzień.`,`Too much for this day by ${fmtMin(c.over,t)} - take a place off the day or make the day longer.`)
      :c.kind==='late'?t(`${c.name}: spóźnienie na rezerwację o ${fmtMin(c.late,t)}.`,`${c.name}: late for the booking by ${fmtMin(c.late,t)}.`)
      :c.kind==='wrongday'?t(`${c.name} ma rezerwację na ${dayLabel(days,c.day,t)}.`,`${c.name} is booked for ${dayLabel(days,c.day,t)}.`)
      :t(`W jednym dniu mapa pokazuje do ${MAX_DAY} miejsc (masz ${c.n}).`,`The map shows up to ${MAX_DAY} places a day (you have ${c.n}).`));
    const free=Math.round(stats.free), freeOk=edit&&free>=30&&!stats.dayDone;
    const metric=(icon,label,val,attrs='',cls='')=>{ const tag=attrs?'button':'span'; return `<${tag} class="ds-m${cls}"${attrs?` type="button" ${attrs}`:''}><i class="fa-solid fa-${icon}" aria-hidden="true"></i><small>${esc(label)}</small><b>${esc(val)}</b></${tag}>`; };
    const metrics=n?`<div class="ds-metrics">${metric('person-hiking',t('Zwiedzanie','Sightseeing'),hm(stats.visit))}${metric('route',t('W drodze','On the way'),stats.travel?hm(stats.travel):'-')}${metric('mug-hot',t('Czas wolny','Free time'),free>0?hm(free):t('brak','none'),freeOk?`data-xp-fill="${free}" aria-label="${esc(t(`Czas wolny ${fmtMin(free,t)} - zaplanuj`,`Free time ${fmtMin(free,t)} - plan it`))}"`:'',freeOk?' ds-free':free<0?' ds-over':'')}</div>`:'';
    const primary=!edit?'':stats.runStarted?{a:'data-run-start', i:'person-hiking', l:t('Kontynuuj zwiedzanie','Continue sightseeing')}
      :!n?{a:'data-jr-add', i:'plus', l:t('Dokończ plan dnia','Finish the day plan')}
      :!ready&&!run?{a:`data-jr-next="${esc(next)}"`, i:'check', l:t('Dokończ plan dnia','Finish the day plan')}
      :stats.dayDone?null:{a:'data-run-start', i:'person-hiking', l:t('Rozpocznij zwiedzanie','Start sightseeing')};
    const tool=(attrs,icon,label,cls='')=>`<button type="button" class="ds-tool${cls}" ${attrs} aria-label="${esc(label)}" title="${esc(label)}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><span>${esc(label)}</span></button>`;
    const tools=edit?`<div class="ds-tools" role="toolbar" aria-label="${esc(t('Działania dnia','Day actions'))}">${n?tool('data-xp-mapfull','map',t('Mapa trasy','Route map')):''}${n?tool('data-ed-open','pen',t('Edytuj plan','Edit plan')):''}${tool('data-xp-settings','sliders',t('Ustawienia dnia','Day settings'))}${n&&!stats.runStarted?tool(`data-xp-day-clear="${n}"`,'broom',t('Wyczyść dzień','Clear the day'),' ds-clear'):''}</div>`:'';
    return `<section class="xp-dayhead ds" aria-label="${esc(t('Podsumowanie dnia','Day summary'))}">
      <div class="ds-top"><div><h4>${esc(title)}${ready?` <span class="jr-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${esc(t('gotowy','ready'))}</span>`:''}${stats.dayDone?` <span class="jr-ok"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> ${esc(t('zakończony','done'))}</span>`:''}</h4>
        <p class="ds-sub">${n?`${esc(s.start)}–${esc(clock(stats.end))} · ${esc(placesWord(n,t))}`:esc(t(`Start o ${s.start} · na zwiedzanie ${fmtMin(stats.avail,t)}`,`Start at ${s.start} · ${fmtMin(stats.avail,t)} for sightseeing`))}</p></div></div>
      ${metrics}
      ${cf.length?`<ul class="xp-conf" role="alert">${cf.map(x=>`<li><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(x)}</li>`).join('')}</ul>`:''}
      ${primary?`<button type="button" class="ds-primary" ${primary.a}><i class="fa-solid fa-${primary.i}" aria-hidden="true"></i> ${esc(primary.l)}</button>`:''}
      ${tools}${proposal?proposalHtml(proposal,t):''}</section>`;
  }
  // Godziny jednego odcinka albo wizyty: „11:00 – 12:30”.
  const span=(a,b)=>`${a} – ${b}`;
  const moveName=(m,t)=>m==='ferry'?t('Łódź / prom','Boat / ferry'):m==='car'?t('Autem','By car'):m==='transit'?t('Komunikacją','By public transport'):t('Pieszo','On foot');
  /* Dni: oś dnia jako wiersze listy. Dojście i zwiedzanie są osobno, każde ze swoimi godzinami:
     {leg, icon, range, title, from} - odcinek; {id, n, range, title, sub} - miejsce; {brk, …} - przerwa albo czekanie. */
  function dayRows(entries, t=PL){
    return entries.map(e=>{
      if(e.type==='move') return {leg:true, icon:MODE_IC[e.mode]||'route', range:span(e.dep,e.arr), from:e.back?'':e.from, title:`${e.back?`${e.endKind&&e.endKind!=='home'?t(`Do: ${e.to}`,`To: ${e.to}`):t('Powrót','Way back')} · `:''}${e.back?moveName(e.mode,t).toLowerCase():moveName(e.mode,t)} ${e.verified||e.scheduled?'':'≈ '}${fmtMin(e.min,t)}${e.km!=null?` · ${kmTx(e.km,t).replace(' ','\u00a0')}`:''}`};
      if(e.type==='visit') return {id:e.id, n:e.i+1, done:e.visited, range:span(e.arrive,e.leave), title:e.name, sub:[t(`Zwiedzanie ${fmtMin(e.min,t)}`,`Visit ${fmtMin(e.min,t)}`), e.fixed?t(`rezerwacja ${e.fixed}`,`booked ${e.fixed}`):'', e.visited?t('odwiedzone','visited'):''].filter(Boolean).join(' · ')};
      if(e.type==='wait'||e.type==='break') return {leg:true, icon:e.type==='wait'?'hourglass-half':e.kind==='meal'?'utensils':'mug-hot', range:span(e.start,e.end), title:`${e.type==='wait'?(e.ride?t('Czekanie na odjazd','Waiting for the departure'):t('Czekanie na rezerwację','Waiting for the booking')):e.kind==='meal'?t('Przerwa na posiłek','Meal break'):t('Przerwa','Break')} ${fmtMin(e.min,t)}`};
      return null; }).filter(Boolean);
  }
  // Skrót dnia do nagłówka: „8 miejsc · 09:00 – 17:40”.
  function daySum(entries, t=PL){
    const n=entries.filter(e=>e.type==='visit').length, a=entries.find(e=>e.type==='start'), z=entries.find(e=>e.type==='end');
    return [placesWord(n,t), a&&z?span(a.time,z.time):''].filter(Boolean).join(' · ');
  }
  /* „Planuj dni”: każdy dzień to ta sama kolejność trzech kroków, bez trybu zwiedzania.
     1. Ustawienia dnia (skrót i „Zmień”), 2. Wybierz miejsca - samodzielnie (dotknięcie dodaje do dnia) albo z Pod.AI,
     3. Plan dnia - godziny, zmiana kolejności strzałkami albo propozycja kolejności (Pod.AI; bez AI - najkrótsza trasa).
     aiProp: gotowy HTML propozycji dnia od AI (zamiast listy w kroku 2); order: propozycja kolejności (krok 3).
     Przy każdym miejscu ⓘ (data-dp-info) otwiera opis miejsca. */
  const PICK_FIRST=5;
  const infoBtn=(attrs, name, t=PL)=>`<button type="button" class="dp-i" ${attrs} aria-haspopup="dialog" aria-label="${esc(t(`O miejscu: ${name}`,`About: ${name}`))}" title="${esc(t('O miejscu','About this place'))}"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button>`;
  const podAi=()=>`<img src="/assets/onward/icons/pod-ai-plan.webp" alt="" width="56" height="56">`;
  function dayPickHtml(plan, day, {entries=[], stats=null, days=[], from=null, fromLabel='', startLabel='', ends=null, mode='walk', ai=false, aiBusy=false, aiProp='', orderAi=false, orderBusy=false, order=null, sorting=false, all=false, others=false, t=PL}={}){
    const di=days.findIndex(d=>d.value===day), to=di>=0?t(`do Dnia ${di+1}`,`to Day ${di+1}`):t('do dnia','to the day');
    const near=p=>has(from)&&has(p)?dist(from,p):null, by=(a,b)=>(a.k??1e9)-(b.k??1e9), withK=l=>l.map(p=>({p, k:near(p)})).sort(by);
    const pool=withK(unassigned(plan).filter(p=>!p.skipped)), other=withK(plan.places.filter(p=>p.day&&p.day!==day&&!p.skipped&&!p.visited)), visits=entries.filter(e=>e.type==='visit');
    const pic=c=>`<span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span>`;
    const add=({p,k})=>{ const c=catInfo(catOf(p),t), oi=p.day?days.findIndex(d=>d.value===p.day):-1, m=k!=null?legEst(k,mode):null;
      const sub=`${p.day?(oi>=0?t(`teraz Dzień ${oi+1}`,`now Day ${oi+1}`):p.day):c.label} · ${t(`zwiedzanie ${fmtMin(pmin(p),t)}`,`visit ${fmtMin(pmin(p),t)}`)}`, way=m!=null?`≈ ${fmtMin(m,t)} ${mode==='car'?t('autem','by car'):t('pieszo','on foot')}`:'';
      // Plus to ten sam przycisk co wiersz (większy cel dla palca), więc czytnik ekranu i klawiatura widzą tylko wiersz.
      return `<li class="dp-in"><button type="button" class="dp-row" data-dp-add="${esc(p.id)}" aria-label="${esc(t(`Dodaj ${to}: ${p.name}`,`Add ${to}: ${p.name}`))}">${pic(c)}<span class="jr-ctx"><b>${esc(p.name)}</b><small>${esc(sub)}</small>${way?`<small>${esc(way)}</small>`:''}</span></button>${infoBtn(`data-dp-info="${esc(p.id)}"`, p.name, t)}<button type="button" class="dp-plus" data-dp-add="${esc(p.id)}" tabindex="-1" aria-hidden="true"><i class="fa-solid fa-${p.day?'arrow-right-to-bracket':'plus'}"></i></button></li>`; };
    const tool=(attrs,icon,label)=>`<button type="button" class="dp-tool" ${attrs}><i class="fa-solid fa-${icon}" aria-hidden="true"></i> ${esc(label)}</button>`;
    const head=(n,id,title,right='')=>`<div class="dp-h"><span class="dp-no" aria-hidden="true">${n}</span><h4 id="${id}"><span class="visually-hidden">${esc(t(`Krok ${n}:`,`Step ${n}:`))} </span>${esc(title)}</h4>${right}</div>`;

    // 1. Ustawienia dnia: jedna linia z tym, co ustawione; dotknięcie otwiera okno ustawień.
    const s=stats?.settings||settingsFor(plan,day), pace=s.pace==='easy'?t('spokojne tempo','relaxed pace'):s.pace==='fast'?t('szybkie tempo','fast pace'):t('zwykłe tempo','normal pace');
    const hours=span(s.start, s.end||clock((toMin(s.start)??540)+(+s.budget||480)));
    // Skąd zaczyna się dzień i dokąd idziesz po zwiedzaniu: każdy punkt to przycisk otwierający wybór.
    const endRow=(which,p)=>`<button type="button" class="dp-set dp-end" data-dp-end="${which}" aria-haspopup="dialog"><span class="dp-pin ${which}" aria-hidden="true"><i class="fa-solid fa-${which==='start'?'flag':END_IC[p.kind]||'house'}"></i></span><span class="jr-ctx"><small>${esc(which==='start'?t('Skąd zaczynasz','Where you start'):t('Dokąd po zwiedzaniu','Where you go afterwards'))}</small><b>${esc(p.label)}</b></span><span class="dp-chg">${esc(t('Zmień','Change'))}</span></button>`;
    const one=`<section class="dp-col dp-step dp-s1" aria-labelledby="dpSet">${head(1,'dpSet',t('Ustawienia dnia','Day settings'))}
        <button type="button" class="dp-set" data-xp-settings aria-haspopup="dialog"><span class="jr-ctx"><b>${esc(`${hours} · ${s.mode==='car'?t('autem','by car'):t('pieszo','on foot')}`)}</b><small>${esc([!ends&&startLabel?t(`Start: ${startLabel}`,`Start: ${startLabel}`):'', pace, s.meal?t('przerwa na posiłek','meal break'):''].filter(Boolean).join(' · '))}</small></span><span class="dp-chg">${esc(t('Zmień','Change'))}</span></button>${ends?`<div class="dp-ends">${endRow('start',ends.start)}${endRow('end',ends.end)}</div>${ends.note?`<small class="xa-note">${esc(ends.note)}</small>`:''}`:''}</section>`;

    // 2. Miejsca: Pod.AI na górze, niżej lista do samodzielnego wyboru (najbliższe pierwsze) i miejsca z innych dni.
    const none=plan.places.length?t('Wszystkie wybrane miejsca mają już swój dzień.','All your chosen places already have a day.'):t('Nie masz jeszcze wybranych miejsc. Zbierz je w zakładce Miejsca.','No places chosen yet. Collect them in the Places tab.');
    const shown=all?pool:pool.slice(0,PICK_FIRST), more=pool.length-shown.length;
    const aiCard=ai?`<button type="button" class="dp-ai" data-agent-day="${esc(day)}" aria-haspopup="dialog" ${aiBusy?'disabled aria-busy="true"':''}>${podAi()}<span class="dp-ai-tx"><b>${esc(aiBusy?t('Pod.AI układa plan…','Pod.AI is planning…'):t('Ułóż dzień z Pod.AI','Plan the day with Pod.AI'))}</b><small>${esc(aiBusy?t('To może potrwać do minuty.','This can take up to a minute.'):t('Dobierze miejsca do Twoich godzin. Najpierw zobaczysz propozycję.','Picks places for your hours. You see a proposal first.'))}</small></span><i class="fa-solid fa-${aiBusy?'spinner fa-spin':'arrow-right'}" aria-hidden="true"></i></button>`:'';
    const two=`<section class="dp-col dp-step dp-s2" aria-labelledby="dpAdd">${head(2,'dpAdd',t('Wybierz miejsca','Choose places'))}
        ${aiProp||`${aiCard}<div class="dp-sub"><h5>${esc(ai?t('albo wybierz samodzielnie','or choose yourself'):t(`Dodaj ${to}`,`Add ${to}`))}</h5>${pool.length>1?`<button type="button" class="xa-linkbtn" data-dp-all>${esc(t(`Dodaj wszystkie (${pool.length})`,`Add all (${pool.length})`))}</button>`:''}</div>
        ${pool.length?`<ul class="dp-list">${shown.map(add).join('')}</ul>${more>0?`<button type="button" class="dp-more" data-dp-more><i class="fa-solid fa-chevron-down" aria-hidden="true"></i> ${esc(t(`Pokaż pozostałe (${more})`,`Show the rest (${more})`))}</button>`:''}${has(from)&&fromLabel?`<small class="xa-note">${esc(t(`Najbliższe są na górze. Czas dojścia liczymy od: ${fromLabel}.`,`Nearest first. Walking time is from: ${fromLabel}.`))}</small>`:''}`:`<p class="dp-none">${esc(none)}</p>`}
        ${other.length?`<button type="button" class="dp-more" data-dp-others aria-expanded="${!!others}" ${others?'aria-controls="dpOther"':''}><i class="fa-solid fa-chevron-${others?'up':'down'}" aria-hidden="true"></i> ${esc(t(`Przenieś z innego dnia (${other.length})`,`Move from another day (${other.length})`))}</button>${others?`<ul class="dp-list dp-other" id="dpOther">${other.map(add).join('')}</ul>`:''}`:''}
        <div class="dp-tools">${tool('data-ap-step1','map-location-dot',t('Więcej miejsc','More places'))}</div>`}</section>`;

    // 3. Plan dnia: miejsca po kolei z godzinami; „Zmień kolejność” zamienia ⓘ i × na strzałki.
    const n=visits.length, sort=sorting&&n>1;
    const cf=(stats?.conflicts||[]).filter(c=>c.kind==='time').map(c=>`<p class="dp-over" role="alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(t(`Za dużo na ten dzień o ${fmtMin(c.over,t)} - zdejmij miejsce albo wydłuż dzień.`,`Too much for this day by ${fmtMin(c.over,t)} - take a place off or make the day longer.`))}</p>`).join('');
    const arrow=(e,i,dir)=>`<button type="button" class="dp-x dp-mv" data-dp-move="${esc(e.id)}" data-dir="${dir}" ${(dir<0?i===0:i===n-1)?'disabled':''} aria-label="${esc(dir<0?t(`Wyżej: ${e.name}`,`Up: ${e.name}`):t(`Niżej: ${e.name}`,`Down: ${e.name}`))}"><i class="fa-solid fa-arrow-${dir<0?'up':'down'}" aria-hidden="true"></i></button>`;
    const row=(e,i)=>`<li class="dp-in"><button type="button" class="dp-row" data-tl-open="${esc(e.id)}" data-xp-tl="${e.i}" aria-haspopup="dialog"><span class="dp-n" aria-hidden="true">${e.i+1}</span><span class="jr-ctx"><b>${esc(e.name)}</b><small>${esc(`${span(e.arrive,e.leave)} · ${fmtMin(e.min,t)}`)}</small></span></button>${sort?arrow(e,i,-1)+arrow(e,i,1):`${infoBtn(`data-dp-info="${esc(e.id)}"`, e.name, t)}<button type="button" class="dp-x" data-dp-off="${esc(e.id)}" aria-label="${esc(t(`Zdejmij z dnia: ${e.name}`,`Take off the day: ${e.name}`))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`}</li>`;
    // Pierwszy i ostatni wiersz planu: wyjście ze startu i dotarcie na koniec (z czasem drogi z ostatniego miejsca).
    const first=entries.find(e=>e.type==='start'), last=entries.find(e=>e.type==='end'), way=entries.find(e=>e.type==='move'&&e.back);
    const endLi=(which,time,label,sub,icon)=>`<li class="dp-pt"><span class="dp-pin ${which}" aria-hidden="true"><i class="fa-solid fa-${icon}"></i></span><span class="jr-ctx"><b>${esc(label)}</b><small>${esc([time,sub].filter(Boolean).join(' · '))}</small></span></li>`;
    const startLi=ends&&first?endLi('start',first.time,ends.start.label,t('start','start'),'flag'):'';
    const lastLi=ends&&last?endLi('end',last.time,ends.end.kind==='none'?t('Koniec w ostatnim miejscu','Ends at the last place'):ends.end.label,way?`${t('koniec','end')}, ${moveName(way.mode,t).toLowerCase()} ${way.verified?'':'≈ '}${fmtMin(way.min,t)}`:t('koniec','end'),END_IC[ends.end.kind]||'house'):'';
    const orderBtn=n>2||(n>1&&orderAi)?(orderAi?`<button type="button" class="dp-tool dp-aitool" data-dp-order="ai" ${orderBusy?'disabled aria-busy="true"':''}>${podAi()} ${esc(orderBusy?t('Pod.AI układa kolejność…','Pod.AI is ordering…'):t('Kolejność z Pod.AI','Order with Pod.AI'))}</button>`:tool('data-dp-order="short"','route',t('Najkrótsza trasa','Shortest route'))):'';
    const nx=di>=0?days[di+1]:null, ready=!!plan.days?.[day]?.ready;
    const done=n&&(nx||!ready)?`<button type="button" class="dp-next" data-jr-next="${esc(nx?.value||'')}">${nx?`${esc(t(`Gotowe, dalej Dzień ${di+2}`,`Done, next: Day ${di+2}`))} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>`:`<i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('Dzień gotowy','Day ready'))}`}</button>`:'';
    const three=`<section class="dp-col dp-step dp-s3${n?'':' is-empty'}" aria-labelledby="dpIn">${head(3,'dpIn',t('Plan dnia','Day plan'),n?`<span class="dp-sum">${esc(daySum(entries,t))}</span>`:'')}${order?orderProposalHtml(order,t):`${cf}
        ${n?`<ol class="dp-list">${startLi}${visits.map(row).join('')}${lastLi}</ol><div class="dp-tools dp-ordertools">${sort?'':orderBtn}${n>1?`<button type="button" class="dp-tool${sort?' on':''}" data-dp-sort aria-pressed="${sort}"><i class="fa-solid fa-${sort?'check':'arrows-up-down'}" aria-hidden="true"></i> ${esc(sort?t('Gotowa kolejność','Order done'):t('Zmień kolejność','Change the order'))}</button>`:''}${sort?'':tool('data-ed-open','clock',t('Godziny i dojazdy','Times and rides'))}</div>${sort?'':done}`:`<p class="dp-none">${esc(t('Tu pojawi się plan z godzinami, gdy dodasz miejsca w kroku 2.','Your plan with times appears here once you add places in step 2.'))}</p>`}`}</section>`;
    return `<div class="dp">${one}${two}${three}</div>`;
  }
  /* Wybór startu albo końca dnia. opts: [{kind, label, sub}], cur - wybrany; „Inne miejsce…” rozwija pole adresu (ask),
     a nocleg bez położenia pyta o jego adres (ask: 'home'). */
  function endPickHtml({which='start', opts=[], cur='home', ask='', busy=false, err='', value=''}={}, t=PL){
    const ic={home:'hotel', centre:'city', airport:'plane', custom:'location-dot', none:'flag-checkered'}, end=which==='end';
    const form=ask?`<form class="xa-startform dp-endform" data-dp-end-form="${ask}" autocomplete="off"><label class="cp-field"><span>${esc(ask==='home'?t('Adres noclegu','Address of your stay'):end?t('Dokąd idziesz po zwiedzaniu','Where you go after sightseeing'):t('Skąd zaczynasz dzień','Where you start the day'))}</span><input id="xpStartName" name="name" required maxlength="160" value="${esc(value)}" placeholder="${esc(t('np. dworzec, restauracja, adres','e.g. station, restaurant, address'))}"></label>${err?`<p class="ag-err" role="alert">${esc(err)}</p>`:''}<button type="submit" class="ds-primary" ${busy?'disabled aria-busy="true"':''}>${busy?'<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ':''}${esc(busy?t('Szukam…','Searching…'):t('Ustaw','Set'))}</button></form>`:'';
    return `<p class="xa-note">${esc(end?t('Doliczymy drogę tutaj z ostatniego miejsca dnia.','We add the way here from the last place of the day.'):t('Od tego miejsca liczymy drogę do pierwszego miejsca dnia.','We count the way to the first place of the day from here.'))}</p>
      <div class="dp-endopts" role="group">${opts.map(o=>`<button type="button" class="xa-fromopt${o.kind===cur?' on':''}" data-dp-end-set="${o.kind}" aria-pressed="${o.kind===cur}"><i class="fa-solid fa-${ic[o.kind]||'location-dot'}" aria-hidden="true"></i><span><b>${esc(o.label)}</b>${o.sub?`<small>${esc(o.sub)}</small>`:''}</span></button>`).join('')}</div>${form}`;
  }
  /* Propozycja kolejności dnia przed zastosowaniem: nowa kolejność z godzinami, przy przesuniętych „było 3.”, powód od
     Pod.AI i długość trasy przed i po. o: {ai, why, rows:[{name, was, arrive, why}], now, next (km w linii prostej), late} */
  function orderProposalHtml(o, t=PL){
    const km=k=>kmTx(k,t).replace(' ','\u00a0');
    return `<div class="dp-prop" role="region" tabindex="-1" aria-label="${esc(t('Propozycja kolejności','Proposed order'))}"><div class="dp-prop-h">${o.ai?podAi():''}<b>${esc(o.ai?t('Pod.AI proponuje kolejność','Pod.AI suggests this order'):t('Najkrótsza trasa','Shortest route'))}</b></div>${o.why?`<p>${esc(o.why)}</p>`:''}
      ${o.from?`<small class="xa-note">${esc(t(`Start: ${o.from}`,`Start: ${o.from}`))}</small>`:''}<ol class="dp-list">${o.rows.map((r,i)=>`<li class="dp-new${r.was!==i+1?' moved':''}"><span class="dp-n" aria-hidden="true">${i+1}</span><span class="jr-ctx"><b>${esc(r.name)}</b><small>${esc([r.arrive?t(`ok. ${r.arrive}`,`about ${r.arrive}`):'', r.was!==i+1?t(`było ${r.was}.`,`was ${r.was}.`):t('bez zmian','no change')].filter(Boolean).join(' · '))}</small>${r.why?`<small class="dp-why">${esc(r.why)}</small>`:''}</span></li>`).join('')}</ol>
      ${o.to?`<small class="xa-note">${esc(t(`Koniec: ${o.to}`,`End: ${o.to}`))}</small>`:''}
      ${(o.late||[]).map(x=>`<p class="dp-over" role="alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(t(`${x.name}: spóźnienie na rezerwację o ${fmtMin(x.late,t)}.`,`${x.name}: late for the booking by ${fmtMin(x.late,t)}.`))}</p>`).join('')}
      ${o.now!=null?`<small class="xa-note">${esc(t(`Trasa w linii prostej: ${km(o.now)} teraz, ${km(o.next)} po zmianie.`,`Straight-line route: ${km(o.now)} now, ${km(o.next)} after.`))}</small>`:''}
      <div class="dp-tools"><button type="button" class="dp-next" data-xp-apply><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('Zastosuj kolejność','Use this order'))}</button><button type="button" class="dp-tool" data-xp-discard>${esc(t('Zostaw jak jest','Keep as it is'))}</button></div></div>`;
  }
  /* Okno ⓘ „O miejscu”: co to jest. x: {name, kind, min, img, desc, extract, note, area, lat, lon, url, source, busy, ai} */
  function placeAboutHtml(x, t=PL){
    const c=catInfo(catOf(x),t), text=x.extract||'', q=has(x)?`${(+x.lat).toFixed(5)},${(+x.lon).toFixed(5)}`:x.name;
    return `<article class="dp-about">${/^https:\/\//.test(x.img||'')?`<img class="pp-img" src="${esc(x.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:''}
      <p class="mp-ssub"><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span> ${esc([c.label, t(`zwiedzanie ok. ${fmtMin(pmin(x),t)}`,`visit about ${fmtMin(pmin(x),t)}`), x.area].filter(Boolean).join(' · '))}</p>
      ${x.desc?`<p class="dp-lead">${esc(x.desc)}</p>`:''}${text?`<p>${esc(text)}</p>`:x.busy?`<p class="dp-wait" role="status"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${esc(t('Szukam opisu…','Looking for a description…'))}</p>`:`<p class="xa-note">${esc(x.desc?t('Nie znaleźliśmy dłuższego opisu.','We found no longer description.'):t('Nie znaleźliśmy opisu tego miejsca.','We found no description of this place.'))}</p>`}
      ${x.note?`<p class="dp-note"><b>${esc(t('Notatka:','Note:'))}</b> ${esc(x.note)}</p>`:''}
      <div class="dp-tools">${/^https:\/\//.test(x.url||'')?`<a class="dp-tool" href="${esc(x.url)}" target="_blank" rel="noopener"><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i> ${esc(/wikipedia\.org/.test(x.url)?t('Czytaj w Wikipedii','Read on Wikipedia'):t('Strona miejsca','Website'))}</a>`:''}<a class="dp-tool" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(q)}" target="_blank" rel="noopener"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i> ${esc(t('Pokaż na mapie','Show on the map'))}</a></div>
      ${text&&x.ai?`<small class="cs-src">${esc(t('Opis przygotowało AI. Może zawierać błędy.','Written by AI. It may contain mistakes.'))}</small>`:text&&/wikipedia\.org/.test(x.url||'')?`<small class="cs-src">${esc(t('Opis: Wikipedia, CC BY-SA 4.0.','Text: Wikipedia, CC BY-SA 4.0.'))}</small>`:''}</article>`;
  }
  // Czas wolny jako element dnia (FreeTimeCard): odpoczynek albo coś w okolicy - propozycja do podglądu, nic bez zgody.
  function freeTimeHtml(free, {edit=true, t=PL}={}){
    if(!edit || free<30) return '';
    return `<section class="ft-card"><span class="ft-ic"><i class="fa-solid fa-mug-hot" aria-hidden="true"></i></span><span class="ft-tx"><b>${esc(t(`Czas wolny · ${hm(free)}`,`Free time · ${hm(free)}`))}</b><small>${esc(t('Odpocznij lub odkryj coś w okolicy.','Rest or discover something nearby.'))}</small></span><button type="button" class="xa-linkbtn" data-xp-fill="${Math.round(free)}">${esc(t('Zaplanuj czas wolny','Plan free time'))} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button></section>`;
  }
  // „+ Dodaj miejsce” (zamiast stałej listy „Wybierz z Moich miejsc”); pusty dzień ma jeszcze wiersz „Skąd”.
  function addRowHtml({first=false, fromLabel='', edit=true, t=PL}={}){
    if(!edit) return '';
    return `${first?`<div class="jr-from"><span class="jr-step">1</span><span class="jr-ctx"><small>${esc(t('Skąd','From'))}</small><b>${esc(fromLabel||t('Nocleg','Your stay'))}</b></span><button type="button" class="xa-linkbtn" data-xp-settings>${esc(t('Zmień','Change'))}</button></div>`:''}<button type="button" class="ap-open" data-jr-add aria-haspopup="dialog"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj miejsce','Add a place'))}</button>`;
  }
  /* Okno „Dodaj miejsca do dnia” (AddPlaceSheet): wybrane miejsca z kroku 1 (Miejsca do zwiedzania) - bez dnia od
     najbliższego punktu odniesienia (ostatnie miejsce dnia albo start), potem te z innych dni; więcej miejsc - przycisk do
     Miejsc do zwiedzania. Planowanie (dawniej zakładka „Planuj z AI”) jest pod okrągłym przyciskiem w prawym dolnym rogu. */
  function addPlaceSheetHtml(plan, day, {from=null, fromLabel='', mode='walk', tab='mine', ai=false, t=PL, days=[]}={}){
    const di=days.findIndex(d=>d.value===day), dayNo=di>=0?di+1:0;
    tab='mine';
    const tabs=[['mine','bookmark',t('Wybrane miejsca','Chosen places')]];
    const more=`<div class="ap-more"><span>${esc(t('To wszystkie wybrane miejsca. Więcej znajdziesz w Miejscach do zwiedzania.','These are all your chosen places. Find more in Places to visit.'))}</span><span class="ap-more-b"><button type="button" class="xa-linkbtn" data-xp-chosen>${esc(t('Usuń miejsca','Remove places'))}</button><button type="button" class="xa-linkbtn" data-ap-step1>${esc(t('Miejsca do zwiedzania','Places to visit'))} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button></span></div>`;
    const head=`${tabs.length>1?`<div class="xa-seg ap-tabs" role="tablist">${tabs.map(([k,i,l])=>`<button type="button" role="tab" class="${k===tab?'on':''}" aria-selected="${k===tab}" data-ap-tab="${k}"><i class="fa-solid fa-${i}" aria-hidden="true"></i> ${esc(l)}</button>`).join('')}</div>`:''}${tab==='mine'?`<p class="ap-ref"><i class="fa-solid fa-location-crosshairs" aria-hidden="true"></i> ${esc(t(`Odległość od: ${fromLabel||'start dnia'}`,`Distance from: ${fromLabel||'the start of the day'}`))}</p>`:''}`;
    let body='';
    {
      /* Moje miejsca: lista z polami wyboru i jednym przyciskiem „Dodaj do Dnia N” (bez skoku do Odkrywaj). Najpierw
         miejsca bez dnia, od najbliższego; potem miejsca z innych dni (dodanie przenosi je na ten dzień). */
      const near=p=>has(from)&&has(p)?dist(from,p):null;
      const pool=unassigned(plan).filter(p=>!p.skipped).map(p=>({p, k:near(p)})).sort((a,b)=>(a.k??1e9)-(b.k??1e9));
      const other=plan.places.filter(p=>p.day&&p.day!==day&&!p.skipped&&!p.visited).map(p=>({p, k:near(p)}));
      const row=({p,k})=>{ const c=catInfo(catOf(p),t), walkMin=k!=null?legEst(k,'walk'):null, m=k!=null?legEst(k,mode):null, far=mode!=='car'&&walkMin!=null&&walkMin>45, oi=p.day?days.findIndex(d=>d.value===p.day):-1;
        return `<li><label class="ap-row"><input type="checkbox" name="pid" value="${esc(p.id)}"><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span><span class="jr-ctx"><b>${esc(p.name)}</b><small>${esc(c.label)}${p.day?` · ${esc(oi>=0?t(`teraz: Dzień ${oi+1}`,`now: Day ${oi+1}`):p.day)}`:''}${m!=null?` · ≈ ${esc(fmtMin(m,t))} ${esc(mode==='car'?t('autem','by car'):t('pieszo','on foot'))} · ${esc(kmTx(k,t))}`:''}</small>${far?`<small class="ap-far"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(t('Daleko - rozważ komunikację lub auto','Far - consider transport or a car'))}</small>`:''}</span><span class="ap-box" aria-hidden="true"><i class="fa-solid fa-check"></i></span></label></li>`; };
      const label=dayNo?t(`Dodaj do Dnia ${dayNo}`,`Add to Day ${dayNo}`):t('Dodaj do dnia','Add to the day');
      body=pool.length||other.length?`<form class="ap-pick" data-ap-form data-ap-label="${esc(label)}" onsubmit="return false">
        ${pool.length?`<div class="ap-listhead"><b>${esc(t('Bez dnia','Without a day'))}</b><button type="button" class="xa-linkbtn" data-ap-all>${esc(t('Zaznacz wszystkie','Select all'))}</button></div><ul class="ap-list">${pool.map(row).join('')}</ul>`:''}
        ${other.length?`<div class="ap-listhead"><b>${esc(t('Na innych dniach','On other days'))}</b></div><ul class="ap-list">${other.map(row).join('')}</ul>`:''}
        <small class="xa-note">${esc(t('≈ szacunek z odległości; po dodaniu oś dnia liczy trasę po drogach.','≈ estimate from distance; once added, the day timeline uses street routes.'))}</small>
        ${more}
        <div class="ap-foot"><button type="button" class="btn-ghost" data-mp-close>${esc(t('Anuluj','Cancel'))}</button><button type="button" class="ds-primary" data-ap-addsel disabled>${esc(label)}</button></div></form>`
        :`<p class="xa-note">${esc(plan.places.length?t('Wszystkie wybrane miejsca są już na ten dzień. Więcej znajdziesz w Miejscach do zwiedzania.','All your chosen places are already on this day. Find more in Places to visit.'):t('Nie masz jeszcze wybranych miejsc. Wybierz je w Miejscach do zwiedzania.','No places chosen yet. Pick them in Places to visit.'))}</p><button type="button" class="btn-grad" data-ap-step1><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i> ${esc(t('Miejsca do zwiedzania','Places to visit'))}</button>`;
    }
    return sheet(dayNo?t(`Dodaj miejsca do Dnia ${dayNo}`,`Add places to Day ${dayNo}`):t('Dodaj miejsce','Add a place'), head+body, t, 'ap-sheet mp-full');
  }
  /* Osobny plan miejsca (np. inne miasto): własne miejsce z włączonym „osobnym planem” ma w dniu jeden punkt, a w oknie
     na cały ekran własną listę punktów: kolejność, czas każdego, atrakcje wokół tego miejsca i własne punkty. Czas
     całego pobytu w dniu = suma czasów punktów + szacunek przejść między nimi. */
  function subTotal(stops, mode='walk'){
    let sum=0; (stops||[]).forEach((s,i)=>{ sum+=Math.round(s.min||60); const prev=stops[i-1]; if(prev&&has(prev)&&has(s)) sum+=legEst(dist(prev,s), mode); });
    return sum;
  }
  function subPlanSheetHtml(p, {data=null, busy=false, err='', dayLabel='', edit=true, t=PL, ai=false, aiBusy=false, aiErr=''}={}){
    const stops=p.sub?.stops||[], total=subTotal(stops), have=new Set(stops.map(s=>s.wiki).filter(Boolean));
    const mins=[15,30,45,60,90,120,150,180,240,300];
    const row=(s,i)=>{ const c=catInfo(catOf(s),t), opts=[...new Set([...mins, Math.round(s.min||60)])].sort((a,b)=>a-b);
      const move=i>0&&has(stops[i-1])&&has(s)?legEst(dist(stops[i-1],s),'walk'):null;
      return `${move!=null?`<li class="sp-move"><i class="fa-solid fa-person-walking" aria-hidden="true"></i> ≈ ${esc(fmtMin(move,t))} · ${esc(kmTx(dist(stops[i-1],s),t))}</li>`:''}<li class="sp-stop"><span class="sp-n" aria-hidden="true">${i+1}</span><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span><span class="sp-tx"><b>${esc(s.name)}</b><small>${esc(c.label)}</small></span>
        ${edit?`<select class="sp-min" data-sub-min="${esc(s.id)}" aria-label="${esc(t(`Czas: ${s.name}`,`Time: ${s.name}`))}">${opts.map(m=>`<option value="${m}" ${m===Math.round(s.min||60)?'selected':''}>${esc(fmtMin(m,t))}</option>`).join('')}</select>
        <span class="sp-acts"><button type="button" class="sp-ic" data-sub-up="${esc(s.id)}" ${i?'':'disabled'} aria-label="${esc(t('Wyżej','Up'))}"><i class="fa-solid fa-arrow-up" aria-hidden="true"></i></button><button type="button" class="sp-ic" data-sub-down="${esc(s.id)}" ${i<stops.length-1?'':'disabled'} aria-label="${esc(t('Niżej','Down'))}"><i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button><button type="button" class="sp-ic sp-del" data-sub-del="${esc(s.id)}" aria-label="${esc(t(`Usuń: ${s.name}`,`Remove: ${s.name}`))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></span>`:''}</li>`; };
    const list=stops.length?`<ol class="sp-list">${stops.map(row).join('')}</ol><p class="sp-sum"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(t(`Razem ≈ ${fmtMin(total,t)} - tyle zajmie ${p.name} w planie dnia.`,`About ${fmtMin(total,t)} in total - the time ${p.name} takes in the day plan.`))}</p>`
      :`<p class="xa-note sp-empty">${esc(t('Ten plan jest jeszcze pusty. Dodaj punkty poniżej: atrakcje w okolicy albo własne.','This plan is still empty. Add stops below: sights nearby or your own.'))}</p>`;
    const sugg=(data?.attractions||[]).filter(a=>!have.has(a.id)).slice(0,12);
    const near=busy?`<p class="xa-note"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${esc(t('Szukamy atrakcji w okolicy…','Looking for sights nearby…'))}</p>`
      :err?`<p class="xa-note">${esc(err)}</p>`
      :sugg.length?`<ul class="sp-sugg">${sugg.map(a=>{ const c=catInfo(catOf({kind:a.kind, name:a.title}),t); return `<li><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span><span class="sp-tx"><b>${esc(a.title)}</b>${a.description?`<small>${esc(String(a.description).slice(0,90))}</small>`:''}</span>${edit?`<button type="button" class="btn-ghost sp-add" data-sub-add="${esc(a.id)}" aria-label="${esc(t(`Dodaj: ${a.title}`,`Add: ${a.title}`))}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>`:''}</li>`; }).join('')}</ul>`
      :data?`<p class="xa-note">${esc(t('Nie znaleźliśmy atrakcji w okolicy - dodaj własny punkt.','No sights found nearby - add your own stop.'))}</p>`:'';
    const own=edit?`<form class="sp-own" data-sub-own autocomplete="off" onsubmit="return false"><label class="cp-field"><span class="visually-hidden">${esc(t('Własny punkt','Your own stop'))}</span><input name="name" required maxlength="200" placeholder="${esc(t('np. restauracja, ulica, link z mapy','e.g. a restaurant, a street, a map link'))}"></label><button type="submit" class="btn-ghost"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj','Add'))}</button></form>`:'';
    const body=`<p class="sp-lead"><i class="fa-solid fa-diagram-project" aria-hidden="true"></i> ${esc(t(`Osobny plan dla: ${p.name}${dayLabel?` (${dayLabel})`:''}. W planie dnia to jeden punkt; tu układasz, co zobaczysz na miejscu.`,`A separate plan for ${p.name}${dayLabel?` (${dayLabel})`:''}. In the day plan it is one stop; here you plan what to see there.`))}</p>
      <h5 class="sp-h">${esc(t('Plan na miejscu','Plan there'))}</h5>${list}
      ${edit&&ai?`<div class="sp-ai"><button type="button" class="ds-tool ds-ai sp-aibtn" data-sub-ai="${Math.max(1, Math.round((p.min||240)/60))}" ${aiBusy||busy?'disabled aria-busy="true"':''}><i class="fa-solid fa-${aiBusy?'spinner fa-spin':'wand-magic-sparkles'}" aria-hidden="true"></i><span>${esc(aiBusy?t('Układam plan…','Planning…'):t('Planuj','Plan'))}</span></button><small>${esc(stops.length?t('Dopiszemy kolejne punkty według Twoich ustawień z okna Planuj.','We add more stops, using your settings from Plan.'):t(`Wybierzemy punkty na ok. ${Math.max(1, Math.round((p.min||240)/60))} godz., według Twoich ustawień z okna Planuj.`,`We pick stops for about ${Math.max(1, Math.round((p.min||240)/60))} h, using your settings from Plan.`))}</small>${aiErr?`<p class="xa-note" role="alert">${esc(aiErr)}</p>`:''}</div>`:''}
      ${edit?`<h5 class="sp-h">${esc(t(`Atrakcje z Wikipedii: ${p.name}`,`Sights from Wikipedia: ${p.name}`))}</h5>${near}<h5 class="sp-h">${esc(t('Własny punkt','Your own stop'))}</h5>${own}`:''}
      <div class="ap-foot">${edit?`<button type="button" class="btn-ghost sp-off" data-sub-off="${esc(p.id)}">${esc(t('Wyłącz osobny plan','Turn off the separate plan'))}</button>`:''}<button type="button" class="ds-primary" data-mp-close>${esc(t('Gotowe','Done'))}</button></div>`;
    return sheet(t(`Plan: ${p.name}`,`Plan: ${p.name}`), body, t, 'ap-sheet mp-full sp-sheet');
  }
  /* Szczegóły miejsca z osi dnia (DestinationDetails): rodzaj, opis, zdjęcie, okolica, planowane przyjście i czas,
     dojście - tylko to, co wiemy (nic nie dopisujemy: bez godzin otwarcia, gdy ich nie mamy). Działania zależą od trybu:
     planowanie - prowadź, czas wizyty, kolejność, inny dzień, usuń z planu; zwiedzanie - także zdjęcie i „odwiedzone”. */
  function planPlaceSheetHtml(p, {entry=null, move=null, days=[], t=PL, run=false, photos=false, nav='', full=''}={}){
    const c=catInfo(catOf(p),t), i=days.findIndex(d=>d.value===p.day);
    const btn=(attrs,icon,label,extra='')=>`<button type="button" class="mp-act${extra}" ${attrs}><i class="fa-solid fa-${icon}" aria-hidden="true"></i> ${esc(label)}</button>`;
    const facts=[entry?[t('Przyjście','Arrival'), `${entry.arrive} · ${t('do','until')} ${entry.leave}`]:null, [t('Czas wizyty','Visit time'), fmtMin(pmin(p),t)], move?[t('Dojście','Getting there'), `${move.mode==='car'?t('Autem','By car'):move.mode==='ferry'?t('Łódź / prom','Boat / ferry'):move.mode==='transit'?t('Komunikacja','Public transport'):t('Pieszo','On foot')} · ${move.min} min${move.km!=null?` · ${kmTx(move.km,t)}`:''}${move.scheduled?` · ${t('wg rozkładu','scheduled')}`:move.verified?'':` · ≈ ${t('szacunek','estimate')}`}`]:null, p.area?[t('Okolica','Area'), p.area]:null, p.note?[t('Notatka','Note'), p.note]:null].filter(Boolean);
    const acts=[nav?`<a class="mp-act mp-go" href="${esc(nav)}" target="_blank" rel="noopener"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> ${esc(t('Prowadź do miejsca','Navigate there'))}</a>`:'',
      full?btn(`data-tw-full="${esc(full)}"`,'list-ol',t('Cały plan dnia','The full day plan')):'',
      p.sub?btn(`data-sub-open="${esc(p.id)}"`,'diagram-project',t('Osobny plan tego miejsca','This place’s own plan')):'',
      btn(`data-dp-info="${esc(p.id)}"`,'circle-info',t('O miejscu','About this place')),
      p.sub?'':btn(`data-mp-act="min" data-mp-pid="${esc(p.id)}"`,'hourglass-half',t('Zmień czas wizyty','Change visit time')),
      run?'':btn('data-ed-open','arrows-up-down',t('Zmień kolejność','Change the order')),
      btn(`data-mp-act="day" data-mp-pid="${esc(p.id)}"`,'calendar-days',t('Przenieś do innego dnia','Move to another day')),
      run&&photos?btn(`data-xp-photo="${esc(p.id)}" data-xp-photo-name="${esc(p.name)}"`,'camera',t('Dodaj zdjęcie','Add a photo')):'',
      run&&!p.visited?btn(`data-run-visited="${esc(p.id)}"`,'circle-check',t('Oznacz jako odwiedzone','Mark as visited')):'',
      btn(`data-mp-act="unassign" data-mp-pid="${esc(p.id)}"`,'calendar-minus',t('Usuń z planu dnia','Remove from the day plan'),' mp-danger')].join('');
    return sheet(p.name, `<p class="mp-ssub"><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span> ${esc(c.label)} · ${esc(p.day?(i>=0?t(`Dzień ${i+1} · ${days[i].label}`,`Day ${i+1} · ${days[i].label}`):p.day):t('bez dnia','no day'))}</p>
      ${/^https:\/\//.test(p.img||'')?`<img class="pp-img" src="${esc(p.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:''}
      ${p.desc?`<p class="mp-desc">${esc(p.desc)}</p>`:''}
      <dl class="pp-facts">${facts.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${p.url?`<a class="xa-linkbtn" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(t('Więcej o miejscu (Wikipedia)','More about the place (Wikipedia)'))} <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>`:''}
      <div class="mp-acts">${acts}</div>`, t, 'mp-place pp-sheet');
  }
  // Czas przejścia/przejazdu z odległości w linii prostej (szacunek, jak w osi dnia przed trasą po drogach).
  const legEst=(k, mode)=>mode==='car'?Math.max(2,Math.round(k*1.35/40*60)+3):Math.max(1,Math.round(k*1.25/4.8*60));
  /* „Dokąd dalej?”: kolejny cel dnia. Do wyboru są tylko miejsca z „Moich miejsc” bez dnia - miejsce zaplanowane na
     inny dzień nie wraca na listę. Przy każdym szacunkowy czas dojścia z ostatniego punktu; po wybraniu oś dnia liczy
     trasę po drogach. Pierwszy krok dnia to „Skąd”: nocleg, centrum albo inne miejsce (ustawienia dnia). */
  function nextStopHtml(plan, day, {from=null, fromLabel='', first=true, mode='walk', days=[], edit=true, t=PL, limit=6, more=false}={}){
    if(!edit) return '';
    const i=days.findIndex(d=>d.value===day), next=days[i+1], ready=!!plan.days?.[day]?.ready;
    const pool=unassigned(plan).filter(p=>!p.skipped).map(p=>({p, k:has(from)&&has(p)?dist(from,p):null})).sort((a,b)=>(a.k??1e9)-(b.k??1e9));
    const shown=more?pool:pool.slice(0,limit), ic=mode==='car'?'car-side':'person-walking';
    const rows=shown.map(({p,k})=>{ const c=catInfo(catOf(p),t), m=k!=null?legEst(k,mode):null;
      return `<li><button type="button" class="jr-cand" data-xp-assign-here="${esc(p.id)}" aria-label="${esc(t(`Dodaj do dnia: ${p.name}`,`Add to the day: ${p.name}`))}"><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span><span class="jr-ctx"><b>${esc(p.name)}</b><small>${m!=null?`<i class="fa-solid fa-${ic}" aria-hidden="true"></i> ≈ ${esc(fmtMin(m,t))} · ${esc(kmTx(k,t))} · `:''}${esc(t(`zwiedzanie ${fmtMin(pmin(p),t)}`,`visit ${fmtMin(pmin(p),t)}`))}</small></span><span class="jr-plus"><i class="fa-solid fa-plus" aria-hidden="true"></i></span></button></li>`; }).join('');
    const start=first?`<div class="jr-from"><span class="jr-step">1</span><span class="jr-ctx"><small>${esc(t('Skąd','From'))}</small><b>${esc(fromLabel||t('Nocleg','Your stay'))}</b></span><button type="button" class="xa-linkbtn" data-xp-settings>${esc(t('Zmień','Change'))}</button></div>`:'';
    const body=pool.length?`<ul class="jr-cands">${rows}</ul>${pool.length>shown.length?`<button type="button" class="xa-linkbtn jr-more" data-jr-more>${esc(t(`Pokaż wszystkie (${pool.length})`,`Show all (${pool.length})`))}</button>`:''}`
      :`<p class="xa-note jr-none">${esc(plan.places.length?t('Wszystkie Twoje miejsca są już zaplanowane. Dodaj kolejne w kroku 1.','All your places are planned. Add more in step 1.'):t('Najpierw wybierz miejsca do zwiedzania w kroku 1.','First choose places to visit in step 1.'))}</p><button type="button" class="btn-ghost" data-xa-tab="${plan.places.length?'mine':'attr'}"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i> ${esc(t('Krok 1: Miejsca do zwiedzania','Step 1: Places to visit'))}</button>`;
    const done=`<div class="jr-done">${next?`<button type="button" class="btn-grad" data-jr-next="${esc(next.value)}"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t(`Dzień ${i+1} gotowy - dalej: Dzień ${i+2}`,`Day ${i+1} done - next: Day ${i+2}`))} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>`
      :`<button type="button" class="btn-grad" data-jr-next=""><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> ${esc(ready?t('Plan podróży gotowy','Trip plan ready'):t('Ostatni dzień gotowy - koniec planu','Last day done - finish the plan'))}</button>`}</div>`;
    return `<section class="jr-next" aria-label="${esc(t('Dokąd dalej?','Where next?'))}">${start}
      <div class="jr-to"><span class="jr-step">${first?2:'+'}</span><span class="jr-ctx"><small>${esc(first?t('Dokąd','To'):t(`Dokąd dalej? Z: ${fromLabel}`,`Where next? From: ${fromLabel}`))}</small><b>${esc(t('Wybierz z Moich miejsc','Pick from My places'))}</b></span></div>
      ${body}</section>${done}`;
  }
  // Przycisk planowania z AI: wszystkie dni, ten dzień, reszta dzisiejszego dnia.
  function aiButton(scope, busy, label, t=PL){ return `<button type="button" class="btn-ghost xp-ai" data-xp-ai="${scope}" ${busy?'disabled aria-busy="true"':''}><i class="fa-solid fa-${busy?'spinner fa-spin':'wand-magic-sparkles'}" aria-hidden="true"></i> ${esc(busy?t('AI układa plan…','AI is planning…'):label)}</button>`; }
  // Propozycja zmian (kolejność dnia, rozplanowanie na dni) - pokazana przed zastosowaniem.
  function proposalHtml(proposal, t=PL){
    return `<div class="xp-proposal" role="region" aria-label="${esc(proposal.title)}"><b>${esc(proposal.title)}</b>${proposal.intro?`<p>${esc(proposal.intro)}</p>`:''}<ol>${proposal.lines.map(l=>`<li>${esc(l)}</li>`).join('')}</ol>${proposal.note?`<small>${esc(proposal.note)}</small>`:''}<div class="xa-addform-btns"><button type="button" class="btn-grad" data-xp-apply>${esc(t('Zastosuj zmiany','Apply changes'))}</button><button type="button" class="btn-ghost" data-xp-discard>${esc(t('Zostaw jak jest','Keep as it is'))}</button></div></div>`;
  }
  // Ustawienia dnia (i domyślne dla całej podróży) w osobnym oknie.
  function settingsHtml(s, {scope='day', t=PL, hotel='', airport='', airportEnd='', dayName='', count=0}={}){
    const opt=(v,l,cur)=>`<option value="${esc(v)}" ${String(cur)===String(v)?'selected':''}>${esc(l)}</option>`;
    const ends=(cur,name,airport)=>{ const air=airport&&name===airport&&cur==='custom'; return opt('home',hotel?t(`Hotel: ${hotel}`,`Hotel: ${hotel}`):t('Nocleg','Your stay'),cur)+opt('centre',t('Centrum','Centre'),cur)+(airport?opt('airport',airport,air?'airport':''):'')+opt('custom',(!air&&name)||t('Inne miejsce','Another place'),air?'':cur); };
    const budgets=[120,180,240,300,360,420,480,540,600,720];
    return `<form class="xp-settings" data-xp-settings-form="${scope}" autocomplete="off">
      <div class="xp-row2">
        ${scope==='day'?`<label class="xa-field xp-wide"><span>${esc(t('Nazwa dnia (opcjonalnie)','Day name (optional)'))}</span><input name="title" maxlength="80" value="${esc(s.title||'')}" placeholder="${esc(t('np. Stare Miasto i Lokrum','e.g. Old Town and Lokrum'))}"></label>`:''}
        <label class="xa-field"><span>${esc(t('Start o','Start at'))}</span><input type="time" name="start" step="900" value="${esc(s.start)}"></label>
        <label class="xa-field"><span>${esc(t('Koniec o (zamiast czasu)','End at (instead of time)'))}</span><input type="time" name="end" step="900" value="${esc(s.end||'')}"></label>
        <label class="xa-field"><span>${esc(t('Czas na zwiedzanie','Time for sightseeing'))}</span><select name="budget">${[...new Set([...budgets,s.budget])].sort((a,b)=>a-b).map(m=>opt(m,fmtMin(m,t),s.budget)).join('')}</select></label>
        <label class="xa-field"><span>${esc(t('Start z','Start from'))}</span><select name="startFrom">${ends(s.startFrom,s.startName,airport)}</select></label>
        <label class="xa-field"><span>${esc(t('Koniec w (po zwiedzaniu)','End at (after sightseeing)'))}</span><select name="endAt">${ends(s.returnHome===false?'none':s.endAt||'home',s.endName,airportEnd)}${opt('none',t('W ostatnim miejscu','At the last place'),s.returnHome===false?'none':'')}</select></label>
        <label class="xa-field"><span>${esc(t('Poruszanie się','Getting around'))}</span><select name="mode">${opt('walk',t('Pieszo (+ łódź/prom, gdy trzeba)','On foot (+ boat when needed)'),s.mode)}${opt('car',t('Autem','By car'),s.mode)}</select></label>
        <label class="xa-field"><span>${esc(t('Tempo','Pace'))}</span><select name="pace">${opt('easy',t('Spokojne','Relaxed'),s.pace)}${opt('normal',t('Zwykłe','Normal'),s.pace)}${opt('fast',t('Szybkie','Fast'),s.pace)}</select></label>
        <label class="xa-field"><span>${esc(t('Maks. pieszo w dniu','Max walking a day'))}</span><select name="maxWalkKm">${opt('',t('bez limitu','no limit'),s.maxWalkKm||'')}${[3,5,8,10,15,20].map(k=>opt(k,`${k} km`,s.maxWalkKm||'')).join('')}</select></label>
      </div>
      <div class="xp-checks">
        <label class="xp-check"><input type="checkbox" name="meal" ${s.meal?'checked':''}> ${esc(t('Przerwa na posiłek','Meal break'))}</label>
        <label class="xp-check"><input type="checkbox" name="stepFree" ${s.stepFree?'checked':''}> ${esc(t('Bez schodów, gdzie się da (uwagi)','Step-free where possible (notes)'))}</label>
      </div>
      <div class="xa-addform-btns"><button type="submit" class="btn-grad">${esc(t('Zapisz','Save'))}</button>${scope==='day'?`<button type="button" class="btn-ghost" data-xp-settings-default>${esc(t('Ustaw dla całej podróży','Use for the whole trip'))}</button>`:''}</div>
      ${scope==='day'&&count?`<div class="xp-clearday"><button type="button" class="btn-ghost xp-danger" data-xp-day-clear="${count}"><i class="fa-solid fa-broom" aria-hidden="true"></i> ${esc(t(`Wyczyść cały dzień (${count})`,`Clear the whole day (${count})`))}</button><small>${esc(t('Miejsca wrócą do Moich miejsc jako nieprzypisane.','Places go back to My places, unassigned.'))}</small></div>`:''}
    </form>`;
  }
  // Stan zapisu: „Zapisano”, „Zapisywanie…”, „Na tym urządzeniu” (bez konta albo serwer niedostępny), błąd.
  function saveHtml(state, t=PL){
    const m={saving:['rotate fa-spin',t('Zapisywanie…','Saving…')], saved:['check',t('Zapisano','Saved')], local:['mobile-screen',t('Zapisano na tym urządzeniu','Saved on this device')], error:['triangle-exclamation',t('Nie zapisano - spróbujemy ponownie','Not saved - will retry')], conflict:['triangle-exclamation',t('Plan zmieniono na innym urządzeniu - wczytano nowszy','Changed on another device - loaded the newer one')]}[state];
    return m?`<p class="xp-savestate ${esc(state)}" role="status"><i class="fa-solid fa-${m[0]}" aria-hidden="true"></i> ${esc(m[1])}</p>`:'';
  }

  // Podsumowanie planów podróży dla pulpitu (to samo liczy serwer w src/explore-plans.js → summarizePlans).
  function summary(plans, today=''){
    const places=(plans||[]).flatMap(p=>p.places||[]), days=[...new Set(places.filter(x=>x.day).map(x=>x.day))].sort();
    const todayList=places.filter(x=>x.day===today && !x.skipped).sort((a,b)=>(a.order??0)-(b.order??0)), nextDay=todayList.length?today:days.find(d=>d>today)||'';
    const pending=places.filter(x=>x.day===nextDay && !x.visited && !x.skipped).sort((a,b)=>(a.order??0)-(b.order??0));
    return {collected:places.length, plannedDays:days.length, unassigned:places.filter(x=>!x.day).length, today:todayList.length, todayDone:todayList.some(x=>x.visited), next:pending[0]?.name||'', nextDay};
  }
  // ---------- oś dnia (etap 3) ----------
  /* Oś dnia: start → [odcinek → zwiedzanie]… → (przerwa na posiłek) → powrót. Każdy odcinek ma rodzaj (pieszo, autem,
     łódź/prom), czas odjazdu i przyjazdu, długość, czas, źródło i to, czy jest sprawdzony (trasa po drogach) czy to
     szacunek. Przeprawa przez wodę nigdy nie jest „pieszo”: to odcinek „łódź/prom” bez potwierdzonego rozkładu.
     legs[i] = {km, min, routed, ferry:{km}}; opts.now (minuty) - tryb zwiedzania: reszta dnia liczona od teraz,
     odwiedzone zostają ze swoimi godzinami. */
  function buildTimeline(plan, day, {legs=[], startLabel='', endLabel='', endKind:ek='home', back=null, backKm=null, backRouted=false, backFerry=false, mode='walk', now=null}={}){
    const s=settingsFor(plan, day), list=dayPlaces(plan, day), pace=PACE[s.pace]||1, out=[];
    let t=toMin(s.start)??540, meal=!!s.meal&&!!list.length, live=now!=null;
    const extra=(plan.days?.[day]?.run?.breaks)||[];
    out.push({type:'start', time:clock(t), label:startLabel});
    for(const b of extra.filter(b=>b.after==='_start')){ out.push({type:'break', kind:'rest', start:clock(t), end:clock(t+b.min), min:b.min}); t+=b.min; }
    list.forEach((p,i)=>{
      const L=legs[i]||{}, done=p.visited&&Number.isFinite(p.visitedAt), skip=p.skipped;
      if(live && !done && !skip && t<now) t=now;  // od teraz (reszta dnia)
      // Wybrane połączenie komunikacją (z „Transport i okolica”): godziny z rozkładu, czekanie na odjazd.
      if(p.ride && !skip){ const dep=toMin(p.ride.dep), arr=toMin(p.ride.arr);
        if(dep!=null && dep>t) { out.push({type:'wait', i, start:clock(t), end:clock(dep), min:dep-t, ride:true}); t=dep; }
        out.push({type:'move', mode:'transit', i, from:i?list[i-1].name:startLabel, to:p.name, dep:p.ride.dep, arr:p.ride.arr, km:L.km??null, min:arr!=null&&dep!=null?((arr-dep+1440)%1440):(p.ride.minutes||0), verified:true, scheduled:true, stages:p.ride.steps||[], source:p.ride.source||'Komunikacja', late:dep!=null&&t>dep+1});
        t=Math.max(t, arr??t); }
      else if(L.min!=null && !skip){
        // Inny sposób dla tego odcinka (menu „⋯”): szacunek z odległości, dopóki nie ma trasy.
        const own=p.legMode&&p.legMode!==(mode==='car'?'car':'walk')&&!L.ferry, km=L.km;
        let m=L.ferry?'ferry':own?p.legMode:mode==='car'?'car':'walk';
        // Kilkadziesiąt kilometrów to nie spacer: taki odcinek liczymy jako dojazd komunikacją i oznaczamy.
        const far=m==='walk'&&tooFar(km); if(far) m='transit';
        const min=(own||far)&&km!=null?estMin(km, m):L.min;
        out.push({type:'move', mode:m, i, from:i?list[i-1].name:startLabel, to:p.name, dep:clock(t), arr:clock(t+min), km, min, verified:!own&&!far&&!!L.routed, ferryKm:L.ferry?.km||null, source:!own&&!far&&L.routed?'OSRM':'', ...(far?{far:true}:{}), ...(t+min>=1440?{over:true}:{})});
        t+=min; }
      const fixed=p.fixed?.day===day?toMin(p.fixed.time):null, wait=fixed!=null&&fixed>t?fixed-t:0;
      if(wait) { out.push({type:'wait', i, start:clock(t), end:clock(fixed), min:wait}); t=fixed; }
      const vm=Math.round((p.min||60)*pace), arrive=t;
      out.push({type:'visit', i, id:p.id, name:p.name, cat:catOf(p), arrive:clock(arrive), leave:clock(arrive+vm), min:vm, at:arrive, ...(arrive+vm>1440?{over:true}:{}), fixed:p.fixed?.day===day?p.fixed.time:'', late:fixed!=null&&arrive>fixed+5, visited:!!p.visited, skipped:!!skip, priority:p.priority, ...(p.sub?{sub:(p.sub.stops||[]).length}:{})});
      if(!skip) t+=vm;
      for(const b of extra.filter(b=>b.after===p.id)){ out.push({type:'break', kind:'rest', start:clock(t), end:clock(t+b.min), min:b.min}); t+=b.min; }
      if(meal && t>=12*60 && i<list.length-1){ const mm=s.mealMin||60; out.push({type:'break', kind:'meal', start:clock(t), end:clock(t+mm), min:mm}); t+=mm; meal=false; }
    });
    if(s.returnHome && back!=null && list.length){ const far=mode!=='car'&&tooFar(backKm)&&!backFerry, bm=backFerry?'ferry':far?'transit':mode==='car'?'car':'walk', bmin=far?estMin(+backKm,'transit'):back;
      out.push({type:'move', mode:bm, i:-1, from:list[list.length-1]?.name, to:endLabel||startLabel, dep:clock(t), arr:clock(t+bmin), km:backKm, min:bmin, verified:backRouted&&!far, source:backRouted&&!far?'OSRM':'', back:true, endKind:ek, ...(far?{far:true}:{}), ...(t+bmin>=1440?{over:true}:{})}); t+=bmin; }
    // Koniec dnia: minuty od północy (mogą przekroczyć 24:00 - wtedy plan się nie mieści i oś to pokazuje).
    const goes=s.returnHome && list.length;
    out.push({type:'end', time:clock(t), at:t, label:goes?endLabel:'', endKind:goes?ek:'none', ...(t>1440?{over:true}:{})});
    return out;
  }
  /* Dzień w swoich godzinach: oś dnia (te same szacunki przejść co „Dodaj miejsca”, z posiłkiem i dojazdami) nie może
     kończyć się po końcu dnia. Zdejmujemy ostatnie miejsca (nigdy rezerwacji ani odwiedzonych), aż plan się zmieści;
     zdjęte zostają wybrane, bez dnia. Zwraca zdjęte miejsca i ile czasu zostaje wolnego. */
  function fitDay(plan, day, {start=null, end:to=null}={}){
    const s=settingsFor(plan, day), st=toMin(s.start)??540, endAt=s.end?toMin(s.end):st+(+s.budget||480), mode=s.mode==='car'?'car':'walk', dropped=[];
    const legsOf=list=>list.map((p,i)=>{ const prev=i?list[i-1]:start; if(!has(prev)||!has(p)) return {min:0}; const km=dist(prev,p); return {km, min:legEst(km,mode)}; });
    for(let guard=0; guard<40; guard++){
      const list=dayPlaces(plan, day), last=[...list].reverse().find(has), backKm=last&&has(to)?dist(last,to):null, tl=buildTimeline(plan, day, {legs:legsOf(list), mode, backKm, back:backKm!=null?legEst(backKm,mode):null}), end=tl[tl.length-1].at;
      if(end<=endAt || list.length<=1) return {dropped, spare:Math.max(0,endAt-end), fits:end<=endAt, endAt};
      const cut=[...list].reverse().find(p=>!p.visited && p.fixed?.day!==day); if(!cut) return {dropped, spare:0, fits:false, endAt};
      cut.day=''; delete cut.order; dropped.unshift(cut);
    }
    return {dropped, spare:0, fits:false, endAt};
  }
  const END_IC={home:'house', centre:'city', custom:'location-dot', none:'flag-checkered'};
  const MODE_IC={walk:'person-walking', car:'car-side', ferry:'ferry', transit:'bus'};
  const kmTx=(k,t)=>k==null?'':k<1?`${Math.round(k*1000)} m`:`${(Math.round(k*10)/10).toString().replace('.',t(',','.'))} km`;
  // Aparat przy miejscu: zdjęcie zrobione tutaj trafia do zdjęć podróży z przypisanym miejscem (licznik obok ikony).
  const camHtml=(id, name, t=PL, cls='tl-cam')=>`<button type="button" class="${cls}" data-xp-photo="${esc(id)}" data-xp-photo-name="${esc(name)}" aria-label="${esc(t(`Zrób zdjęcie: ${name}`,`Take a photo: ${name}`))}" title="${esc(t('Zdjęcie w tym miejscu','Photo at this place'))}"><i class="fa-solid fa-camera" aria-hidden="true"></i><span class="cam-n" data-photo-n="${esc(id)}" hidden></span></button>`;
  /* Oś dnia (zwarta, docs/TRIP_WORKSPACE.md → Faza 3): stała kolumna czasu po lewej, małe numerowane znaczniki,
     cienki łącznik, jeden wiersz dojścia („Pieszo · 6 min · 385 m”), nazwa miejsca najmocniejsza. Gdy wszystkie odcinki
     są szacunkiem - jedno zdanie nad osią zamiast plakietki przy każdym; gdy tylko niektóre - plakietka tylko przy nich.
     W planowaniu bez aparatu i bez dużych przycisków „Prowadź” (nawigacja jest w szczegółach miejsca); w trybie
     zwiedzania (run) mała ikona prowadzenia przy odcinku i aparat przy miejscu. Klik w miejsce: szczegóły (data-tl-open). */
  function timelineHtml(entries, {sel=-1, t=PL, edit=true, gdir=()=>'', run=false, photos=false}={}){
    const moves=entries.filter(e=>e.type==='move'), allEst=moves.length>0 && moves.every(m=>!m.verified&&!m.scheduled&&m.mode!=='ferry');
    const nextDay=`<small class="tl-next" title="${esc(t('następnego dnia','the next day'))}">+1</small>`;
    // Ostrzeżenia nad osią: odcinki za daleko na pieszo i plan, który nie mieści się w jednym dniu.
    const far=moves.filter(m=>m.far), end=entries.find(e=>e.type==='end'), over=!!end?.over;
    const warn=far.length||over?`<p class="tl-warn" role="alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span>${[
      far.length?esc(t(`Za daleko na pieszo: ${far.map(m=>m.to).join(', ')} - liczymy dojazd komunikacją (szacunek). Sprawdź połączenie albo ustaw „Autem”.`,`Too far to walk: ${far.map(m=>m.to).join(', ')} - counted as a public transport ride (estimate). Check the connection or switch to “By car”.`)):'',
      over?esc(t('Plan nie mieści się w jednym dniu (kończy się po północy) - przenieś część miejsc na inny dzień albo usuń te najdalsze.','The plan does not fit in one day (it ends after midnight) - move some places to another day or drop the farthest ones.')):''].filter(Boolean).join(' ')}</span></p>`:'';
    const row=e=>{
      if(e.type==='start') return `<li class="tl-pt tl-start"><span class="tl-time">${esc(e.time)}</span><span class="tl-dot"><i class="fa-solid fa-flag" aria-hidden="true"></i></span><span class="tl-body"><b>${esc(t('Start','Start'))}</b>${e.label?`<small>${esc(e.label)}</small>`:''}</span></li>`;
      if(e.type==='end') return `<li class="tl-pt tl-end${e.over?' tl-over':''}"><span class="tl-time">${esc(e.time)}${e.at>=1440?nextDay:''}</span><span class="tl-dot"><i class="fa-solid fa-${END_IC[e.endKind]||'house'}" aria-hidden="true"></i></span><span class="tl-body"><b>${esc(t('Koniec dnia','End of the day'))}</b>${e.label?`<small>${esc(e.label)}</small>`:''}</span></li>`;
      if(e.type==='move'){
        const est=!e.verified&&!e.scheduled&&e.mode!=='ferry';
        const badge=e.far?`<span class="dash-st st-missing"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(t('za daleko pieszo · ≈ dojazd','too far to walk · ≈ ride'))}</span>`:e.scheduled?`<span class="dash-st st-confirmed"><i class="fa-solid fa-clock" aria-hidden="true"></i> ${esc(t(`wg rozkładu · ${e.source}`,`scheduled · ${e.source}`))}</span>`:e.mode==='ferry'?`<span class="dash-st st-estimated"><i class="fa-solid fa-ferry" aria-hidden="true"></i> ${esc(t('Rejs: sprawdź godziny','Boat: check times'))}</span>`:est&&!allEst?`<span class="dash-st st-missing">≈ ${esc(t('szacunek','estimate'))}</span>`:'';
        const g=run?gdir(e):'';
        return `<li class="tl-move m-${esc(e.mode)}"><span class="tl-time"></span><span class="tl-line" aria-hidden="true"></span><span class="tl-body tl-mvrow"><span class="tl-mv"><i class="fa-solid fa-${MODE_IC[e.mode]||'route'}" aria-hidden="true"></i> ${esc(e.mode==='ferry'?t('Łódź / prom','Boat / ferry'):e.mode==='car'?t('Autem','By car'):e.mode==='transit'?t('Komunikacja','Public transport'):t('Pieszo','On foot'))} · ${esc(`${e.min} min`)}${e.km!=null?` · ${esc(kmTx(e.km,t))}`:''}${e.ferryKm?` · ${esc(t(`w tym ${kmTx(e.ferryKm,t)} po wodzie`,`incl. ${kmTx(e.ferryKm,t)} on water`))}`:''}${e.back&&(e.endKind||'home')==='home'?` · ${esc(t('powrót','back'))}`:''}</span>${badge}${g?`<a class="tl-nav" href="${esc(g)}" target="_blank" rel="noopener" aria-label="${esc(t(`Prowadź do: ${e.to}`,`Directions to: ${e.to}`))}" title="${esc(t('Prowadź','Directions'))}"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i></a>`:''}</span></li>`;
      }
      if(e.type==='wait') return `<li class="tl-move m-wait"><span class="tl-time"></span><span class="tl-line" aria-hidden="true"></span><span class="tl-body tl-mvrow"><span class="tl-mv"><i class="fa-regular fa-hourglass-half" aria-hidden="true"></i> ${esc(t(`Czekasz na rezerwację: ${e.min} min`,`Waiting for the booking: ${e.min} min`))}</span></span></li>`;
      if(e.type==='break') return `<li class="tl-pt tl-break"><span class="tl-time">${esc(e.start)}</span><span class="tl-dot"><i class="fa-solid fa-${e.kind==='meal'?'utensils':'mug-hot'}" aria-hidden="true"></i></span><span class="tl-body"><b>${esc(e.kind==='meal'?t('Przerwa na posiłek','Meal break'):t('Przerwa','Break'))}</b><small>${esc(`${fmtMin(e.min,t)} · ${t('do','until')} ${e.end}`)}</small></span></li>`;
      const c=e.cat?catInfo(e.cat,t):null;
      return `<li class="tl-pt tl-visit${e.i===sel?' sel':''}${e.visited?' done':''}${e.skipped?' skip':''}${e.over?' tl-over':''}" data-tl-i="${e.i}"><span class="tl-time">${esc(e.arrive)}${e.at>=1440?nextDay:''}</span><span class="tl-dot"><b>${e.visited?'✓':e.i+1}</b></span><button type="button" class="tl-body tl-pick" data-xp-tl="${e.i}" ${e.id?`data-tl-open="${esc(e.id)}" aria-haspopup="dialog"`:''} aria-pressed="${e.i===sel}"><b>${esc(e.name)}</b><small>${c?`<i class="fa-solid fa-${esc(c.icon)} tl-cat" style="--c:${c.col}" aria-hidden="true"></i> ${esc(c.label)} · `:''}${esc(`${fmtMin(e.min,t)} · ${t('do','until')} ${e.leave}`)}${e.fixed?` · <i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(t(`rezerwacja ${e.fixed}`,`booked ${e.fixed}`))}`:''}${e.late?` · <span class="tl-late">${esc(t('spóźnienie','late'))}</span>`:''}${e.skipped?` · ${esc(t('pominięte','skipped'))}`:''}${e.visited?` · ${esc(t('odwiedzone','visited'))}`:''}</small></button>${run&&photos&&e.id?camHtml(e.id, e.name, t):''}${run&&e.id?(e.visited
        ?`<button type="button" class="tl-done on" data-pl-edit="${esc(e.id)}" data-pl-name="${esc(e.name)}" aria-label="${esc(t(`Edytuj: ${e.name} (gotowe)`,`Edit: ${e.name} (done)`))}"><i class="fa-solid fa-pen" aria-hidden="true"></i> ${esc(t('Edytuj','Edit'))}</button>`
        :`<button type="button" class="tl-done" data-pl-done="${esc(e.id)}" data-pl-name="${esc(e.name)}" aria-label="${esc(t(`Gotowe: ${e.name}`,`Done: ${e.name}`))}"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('Gotowe','Done'))}</button>`):''}${e.sub!=null&&e.id?`<button type="button" class="tl-sub" data-sub-open="${esc(e.id)}" aria-haspopup="dialog"><i class="fa-solid fa-diagram-project" aria-hidden="true"></i> ${esc(e.sub?t(`Osobny plan · ${e.sub} ${e.sub===1?'punkt':e.sub%10>=2&&e.sub%10<=4&&(e.sub%100<10||e.sub%100>=20)?'punkty':'punktów'}`,`Separate plan · ${e.sub} stop${e.sub===1?'':'s'}`):t('Zaplanuj to miejsce','Plan this place'))} <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>`:''}</li>`;
    };
    return `${warn}${allEst?`<p class="tl-note"><i class="fa-solid fa-wave-square" aria-hidden="true"></i> ${esc(t('Czasy przejścia są orientacyjne.','Walking times are approximate.'))}</p>`:''}<ol class="xp-tl tl-compact${run?' live':''}" aria-label="${esc(t('Oś dnia','Day timeline'))}">${entries.map(row).join('')}</ol>`;
  }
  // ---------- Edytuj plan dnia (zwięzły edytor) ----------
  /* Szkic edycji (app.js trzyma go do „Zapisz zmiany”): kolejność, czasy zwiedzania, godziny przyjścia (zablokowane),
     sposób na odcinku, start dnia. entries = oś dnia ze szkicu (PVP.buildTimeline). Bez strzałek i koszy na wierzchu:
     uchwyt do przeciągania, numer, pełna nazwa, przyjście–wyjście, czas zwiedzania, menu „⋯”. Między miejscami zwięzłe
     wiersze dojazdu (ikona, odległość, czas, ostrzeżenie, ›) - szczegóły w osobnym oknie. */
  const kmTxt=k=>k==null?'':k<1?`${Math.round(k*1000)} m`:`${(Math.round(k*10)/10)} km`;
  function editorHtml({dayLabel='', start='09:00', startFrom='home', starts=[], endAt='home', ends=[], places=[], entries=[], menu='', days=[], day='', dirty=false, warn=[], sub=null, t=PL}={}){
    const vis=id=>entries.find(e=>e.type==='visit'&&e.id===id), mv=i=>entries.find(e=>e.type==='move'&&e.i===i);
    const startSel=`<select data-ed-startfrom aria-label="${esc(t('Start dnia','Start of the day'))}">${starts.map(o=>`<option value="${esc(o.value)}" ${o.value===startFrom?'selected':''}>${esc(o.label)}</option>`).join('')}</select>`;
    const endSel=ends.length?`<label class="xa-field ed-from"><span>${esc(t('Koniec w','End at'))}</span><select data-ed-endat aria-label="${esc(t('Koniec dnia','End of the day'))}">${ends.map(o=>`<option value="${esc(o.value)}" ${o.value===endAt?'selected':''}>${esc(o.label)}</option>`).join('')}</select></label>`:'';
    const cfg=`<section class="ed-cfg"><div class="ed-cfg-top"><b>${esc(dayLabel)}</b><span>${esc(t(`${places.length} ${places.length===1?'miejsce':places.length<5&&places.length>1?'miejsca':'miejsc'}`,`${places.length} place${places.length===1?'':'s'}`))}</span></div>
      <div class="ed-cfg-row"><label class="xa-field"><span>${esc(t('Start o','Start at'))}</span><input type="time" step="300" data-ed-start value="${esc(start)}"></label><label class="xa-field ed-from"><span>${esc(t('Start z','Start from'))}</span>${startSel}</label>${endSel}</div></section>`;
    const seg=(i)=>{ const e=mv(i); if(!e) return '';
      const ic={walk:'person-walking', car:'car-side', ferry:'ferry', transit:'bus'}[e.mode]||'route', warn=e.mode==='ferry'||e.late||(!e.verified&&!e.scheduled);
      return `<li class="ed-seg"><button type="button" data-ed-seg="${i}" aria-label="${esc(t(`Dojazd do: ${e.to}`,`Getting to: ${e.to}`))}"><i class="fa-solid fa-${ic}" aria-hidden="true"></i><span>${esc([kmTxt(e.km), `${e.min} min`].filter(Boolean).join(' · '))}${e.scheduled?` · ${esc(e.dep)}`:''}</span>${warn?`<i class="fa-solid fa-${e.mode==='ferry'||e.late?'triangle-exclamation':'wave-square'} ed-warn" aria-label="${esc(e.mode==='ferry'?t('przeprawa - sprawdź godziny','crossing - check times'):e.late?t('spóźnienie','late'):t('szacunek','estimate'))}"></i>`:''}<i class="fa-solid fa-chevron-right ed-chev" aria-hidden="true"></i></button></li>`; };
    const card=(p,i)=>{ const v=vis(p.id)||{}, open=menu===p.id;
      const items=[['up','arrow-up',t('Przesuń wyżej','Move up'),i===0],['down','arrow-down',t('Przesuń niżej','Move down'),i===places.length-1],['time','clock',p.fixed?.day===day?t('Zmień lub zdejmij godzinę przyjścia','Change or clear arrival time'):t('Ustaw godzinę przyjścia','Set arrival time')],['from','location-dot',t('Inny start tego odcinka','Other start for this stretch')],['mode','route',t('Sposób dojazdu','How to get there')],['day','calendar-days',t('Przenieś na inny dzień','Move to another day')],['remove','calendar-minus',t('Usuń z planu dnia','Remove from the day plan')]];
      return `<li class="ed-card${open?' open':''}" data-ed-id="${esc(p.id)}"><span class="ed-handle" data-ed-handle aria-hidden="true"><i class="fa-solid fa-grip-vertical"></i></span><span class="ed-num">${i+1}</span>
        <span class="ed-main"><b>${esc(p.name)}</b><small>${esc(v.arrive||'')}${v.leave?`–${esc(v.leave)}`:''}${p.fixed?.day===day?` · <i class="fa-solid fa-lock" aria-hidden="true"></i> ${esc(p.fixed.time)}`:''}${v.late?` · <span class="tl-late">${esc(t('spóźnienie','late'))}</span>`:''}${p.from&&p.from!=='prev'?` · ${esc(t('własny start','own start'))}`:''}${p.legMode?` · ${esc({walk:t('pieszo','on foot'),car:t('autem','by car'),transit:t('komunikacją','public transport')}[p.legMode])}`:''}</small></span>
        <label class="ed-min"><span class="visually-hidden">${esc(t(`Czas zwiedzania: ${p.name}`,`Visit time: ${p.name}`))}</span><select data-ed-min="${esc(p.id)}">${[...new Set([15,30,45,60,90,120,150,180,240,300,Math.round(p.min||60)])].sort((a,b)=>a-b).map(m=>`<option value="${m}" ${Math.round(p.min||60)===m?'selected':''}>${m<60?`${m} min`:`${Math.floor(m/60)} h${m%60?` ${m%60}`:''}`}</option>`).join('')}</select></label>
        <span class="mt-menuwrap"><button type="button" class="mt-dots" data-ed-menu="${esc(p.id)}" aria-haspopup="menu" aria-expanded="${open}" aria-label="${esc(t(`Więcej: ${p.name}`,`More: ${p.name}`))}"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button>
        ${open?`<span class="mt-menu" role="menu">${items.map(([k,ic,l,dis])=>`<button type="button" role="menuitem" data-ed-act="${k}" data-ed-pid="${esc(p.id)}" ${dis?'disabled':''} class="${k==='remove'?'danger':''}"><i class="fa-solid fa-${ic}" aria-hidden="true"></i> ${esc(l)}</button>`).join('')}</span>`:''}</span>${sub?.id===p.id?`<div class="ed-sub">${sub.html}</div>`:''}</li>`; };
    const list=places.map((p,i)=>`${seg(i)}${card(p,i)}`).join('')+(entries.find(e=>e.type==='move'&&e.back)?(()=>{ const b=entries.find(e=>e.type==='move'&&e.back); return `<li class="ed-seg back"><span><i class="fa-solid fa-${END_IC[b.endKind]||'house'}" aria-hidden="true"></i> ${esc(`${b.to||t('Powrót','Back')} · ${b.min} min`)}</span></li>`; })():'');
    const end=entries.find(e=>e.type==='end');
    return `<section class="ed" aria-label="${esc(t('Edytuj plan dnia','Edit the day plan'))}">${cfg}${warn.length?`<ul class="xp-conf" role="alert">${warn.map(w=>`<li><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(w)}</li>`).join('')}</ul>`:''}
      <ol class="ed-list" data-ed-list>${list}</ol>${end?`<p class="ed-end"><i class="fa-regular fa-flag" aria-hidden="true"></i> ${esc(t(`Koniec dnia ok. ${end.time}`,`Day ends about ${end.time}`))}</p>`:''}
      <button type="button" class="btn-ghost ed-opt" data-ed-optimise><i class="fa-solid fa-route" aria-hidden="true"></i> ${esc(t('Zaproponuj najkrótszą kolejność','Suggest the shortest order'))}</button>
      <div class="ed-bar"><button type="button" class="btn-ghost" data-ed-cancel>${esc(t('Anuluj','Cancel'))}</button><button type="button" class="btn-grad" data-ed-save ${dirty?'':'disabled'}>${esc(t('Zapisz zmiany','Save changes'))}</button></div></section>`;
  }
  // Szczegóły odcinka (okno od dołu na telefonie, z boku na komputerze): skąd–dokąd, etapy, długość i czas, przeprawa
  // i komunikacja, nawigacja, inne sposoby, ostrzeżenia. Szacunek i rozkład są wyraźnie rozróżnione.
  function segmentSheetHtml(e, {links={}, t=PL}={}){
    if(!e) return '';
    const st=e.scheduled?`<span class="dash-st st-confirmed">${esc(t(`Rozkład · ${e.source}`,`Timetable · ${e.source}`))}</span>`:e.verified?`<span class="dash-st st-scheduled">${esc(t('Trasa po drogach (OSRM)','Route along streets (OSRM)'))}</span>`:`<span class="dash-st st-estimated">${esc(t('Szacunek z odległości','Estimate from distance'))}</span>`;
    const stages=e.stages?.length?`<ol class="seg-stages">${e.stages.map(x=>`<li><b>${esc(x.kind==='walk'?t('Pieszo','Walk'):x.line||x.kind)}</b> ${esc([x.from, x.to].filter(Boolean).join(' → '))}${x.dep?` · ${esc(x.dep)}–${esc(x.arr||'')}`:''}</li>`).join('')}</ol>`:'';
    const warn=[e.mode==='ferry'?t(`Przeprawa${e.ferryKm?` ${kmTxt(e.ferryKm)}`:''} łodzią lub promem - godzin rejsów nie znamy; sprawdź je przed wyjściem, poza sezonem kursy bywają rzadkie.`,'Boat or ferry crossing - departure times are not known; check them before you go, off-season they may be rare.'):'', e.late?t('Nie zdążysz na ten odjazd albo rezerwację - zacznij wcześniej albo zmień kolejność.','You will miss this departure or booking - start earlier or reorder.'):'', !e.verified&&!e.scheduled?t('To szacunek z odległości w linii prostej - trasa zostanie policzona po zapisaniu.','This is an estimate from straight-line distance - the route is calculated after saving.'):''].filter(Boolean);
    const a=(href,ic,l)=>href?`<a class="btn-ghost" href="${esc(href)}" target="_blank" rel="noopener"><i class="fa-solid fa-${ic}" aria-hidden="true"></i> ${esc(l)}</a>`:'';
    return `<div class="xp-modal seg-sheet" role="dialog" aria-modal="true" aria-label="${esc(t('Szczegóły dojazdu','Stretch details'))}"><div class="xp-modal-box">
      <div class="seg-head"><h4>${esc(e.from||'')} → ${esc(e.to||'')}</h4><button type="button" class="mt-dots" data-ed-seg-close aria-label="${esc(t('Zamknij','Close'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
      <p class="seg-sum"><b>${esc(`${e.dep}–${e.arr}`)}</b> · ${esc(`${e.min} min`)}${e.km!=null?` · ${esc(kmTxt(e.km))}`:''} ${st}</p>${stages}
      ${warn.length?`<ul class="xp-conf">${warn.map(w=>`<li><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(w)}</li>`).join('')}</ul>`:''}
      <div class="seg-links">${a(links.go,'diamond-turn-right',t('Prowadź','Navigate'))}${a(links.walk,'person-walking',t('Pieszo w Google','Walk in Google'))}${a(links.car,'car-side',t('Autem w Google','Drive in Google'))}${a(links.transit,'bus',t('Komunikacją w Google','Public transport in Google'))}${links.komunikacja?`<button type="button" class="btn-ghost" data-ed-seg-transit="${esc(e.i)}"><i class="fa-solid fa-magnifying-glass-location" aria-hidden="true"></i> ${esc(t('Szukaj połączenia w Komunikacji','Find a connection in Komunikacja'))}</button>`:''}</div>
    </div></div>`;
  }
  // ---------- tryb zwiedzania (etap 4) ----------
  // Bieżące i następne miejsce, nawigacja i akcje: odwiedzone, pomiń, +15 min, przerwa, dodaj miejsce, zakończ.
  function current(plan, day){ const list=dayPlaces(plan, day); return {cur:list.find(p=>!p.visited&&!p.skipped)||null, next:list.filter(p=>!p.visited&&!p.skipped)[1]||null, done:list.filter(p=>p.visited).length, total:list.length}; }
  function runHtml(plan, day, entries, {t=PL, gdir=null, ai=false, aiBusy=false, proposal=null, photos=false}={}){
    const {cur, next, done, total}=current(plan, day), e=cur?entries.find(x=>x.type==='visit'&&x.id===cur.id):null, mv=e?entries.find(x=>x.type==='move'&&x.i===e.i):null;
    const prog=`<div class="run-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><span style="width:${total?Math.round(done/total*100):0}%"></span></div><small class="run-progtx">${esc(t(`${done} z ${total} miejsc`,`${done} of ${total} places`))}</small>`;
    if(!cur) return `<section class="run run-done">${prog}<h4>${esc(t('Dzień zwiedzania zakończony','Sightseeing day done'))}</h4><p>${esc(t('Wszystkie miejsca odwiedzone albo pominięte.','All places visited or skipped.'))}</p><div class="run-acts"><button type="button" class="btn-grad" data-run-stop>${esc(t('Zakończ zwiedzanie','Finish sightseeing'))}</button></div></section>`;
    const nav=gdir&&mv?gdir(mv):'';
    return `<section class="run" aria-label="${esc(t('Zwiedzanie','Sightseeing'))}">${prog}
      <div class="run-cur"><small>${esc(t('Teraz','Now'))}${e?` · ${esc(e.arrive)}–${esc(e.leave)}`:''}</small><h4>${esc(cur.name)}</h4>${mv?`<p class="run-mv"><i class="fa-solid fa-${MODE_IC[mv.mode]||'route'}" aria-hidden="true"></i> ${esc(t(`Dojście ${mv.min} min${mv.km!=null?` · ${kmTx(mv.km,t)}`:''}`,`Getting there ${mv.min} min${mv.km!=null?` · ${kmTx(mv.km,t)}`:''}`))}${mv.mode==='ferry'?` · ${esc(t('łódź/prom - sprawdź godziny','boat - check times'))}`:''}</p>`:''}${cur.note?`<p class="run-note">${esc(cur.note)}</p>`:''}
        <div class="run-acts">${nav?`<a class="btn-grad" href="${esc(nav)}" target="_blank" rel="noopener"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> ${esc(t('Prowadź','Navigate'))}</a>`:''}<button type="button" class="btn-grad run-ok" data-run-visited="${esc(cur.id)}"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('Odwiedzone','Visited'))}</button>${photos?`<button type="button" class="btn-ghost run-cam" data-xp-photo="${esc(cur.id)}" data-xp-photo-name="${esc(cur.name)}"><i class="fa-solid fa-camera" aria-hidden="true"></i> ${esc(t('Zdjęcie','Photo'))}<span class="cam-n" data-photo-n="${esc(cur.id)}" hidden></span></button>`:''}</div>
        <div class="run-more"><button type="button" class="btn-ghost" data-run-extend="${esc(cur.id)}">+15 min</button><button type="button" class="btn-ghost" data-run-break="15">${esc(t('Przerwa 15 min','Break 15 min'))}</button><button type="button" class="btn-ghost" data-run-break="30">${esc(t('Przerwa 30 min','Break 30 min'))}</button><button type="button" class="btn-ghost" data-run-skip="${esc(cur.id)}">${esc(t('Pomiń','Skip'))}</button><button type="button" class="btn-ghost" data-xp-add-open><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj miejsce','Add a place'))}</button></div></div>
      ${next?`<p class="run-next"><i class="fa-solid fa-forward" aria-hidden="true"></i> ${esc(t('Dalej','Next'))}: <b>${esc(next.name)}</b>${(()=>{ const n=entries.find(x=>x.type==='visit'&&x.id===next.id); return n?` · ${esc(n.arrive)}`:''; })()}</p>`:''}
      ${ai?aiButton('rest', aiBusy, t('Przelicz resztę dnia','Replan the rest of the day'), t):''}${proposal?proposalHtml(proposal,t):''}
      <button type="button" class="btn-ghost run-stop" data-run-stop>${esc(t('Wyjdź z trybu zwiedzania','Leave sightseeing mode'))}</button></section>`;
  }
  /* Tryb zwiedzania (faza 4, ActiveSightseeingView): osobny widok w trakcie dnia - postęp, status każdego miejsca
     (Zaplanowane · W drodze · Na miejscu · Odwiedzone · Pominięte), karta następnego miejsca z jedną główną akcją,
     „za planem o X min” z propozycją zmian (zawsze do potwierdzenia) i kontekstowa nawigacja Plan · Mapa · Transport ·
     Asystent. Stan (start, „jestem na miejscu”, odwiedzone, pominięte, przerwy) jest w dokumencie planu. */
  const RUN_ST={planned:['Zaplanowane','Planned','circle'], way:['W drodze','On the way','person-walking'], here:['Na miejscu','You are here','location-dot'], done:['Odwiedzone','Visited','circle-check'], skipped:['Pominięte','Skipped','forward']};
  function runStatus(p, cur){ return p.visited?'done':p.skipped?'skipped':cur&&p.id===cur.id?(p.arrivedAt?'here':'way'):'planned'; }
  function runStatusHtml(st, t=PL){ const [pl,en,ic]=RUN_ST[st]; return `<span class="act-st act-${st}"><i class="fa-solid fa-${ic}" aria-hidden="true"></i> ${esc(t(pl,en))}</span>`; }
  // Opóźnienie: koniec dnia liczony od teraz w porównaniu z planowanym końcem (start + czas na zwiedzanie).
  function runDelay(plan, day, entries){ const s=settingsFor(plan, day), endE=[...entries].reverse().find(e=>e.type==='end'), end=Number.isFinite(endE?.at)?endE.at:toMin(endE?.time), plannedEnd=(toMin(s.start)??540)+(+s.budget||0); return end==null||!s.budget?0:Math.max(0, end-plannedEnd); }
  function activeHtml(plan, day, entries, {t=PL, title='', gdir=null, ai=false, aiBusy=false, proposal=null, photos=false, live=false, full=false}={}){
    const {cur, next, done, total}=current(plan, day), list=dayPlaces(plan, day), skipped=list.filter(p=>p.skipped).length;
    const e=cur?entries.find(x=>x.type==='visit'&&x.id===cur.id):null, mv=e?entries.find(x=>x.type==='move'&&x.i===e.i):null;
    const late=live?runDelay(plan, day, entries):0, pct=total?Math.round((done+skipped)/total*100):0;
    const nextE=next?entries.find(x=>x.type==='visit'&&x.id===next.id):null;
    const head=`<div class="act-head"><div><small><i class="fa-solid fa-person-hiking" aria-hidden="true"></i> ${esc(t('Tryb zwiedzania','Sightseeing mode'))}</small><h4>${esc(title)}</h4></div><button type="button" class="act-x" data-run-pause aria-label="${esc(t('Wyjdź z trybu zwiedzania (postęp zostaje)','Leave sightseeing mode (progress is kept)'))}"><i class="fa-solid fa-pause" aria-hidden="true"></i></button></div>
      <div class="act-prog"><div class="run-prog" role="progressbar" aria-label="${esc(t('Postęp dnia','Day progress'))}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><span style="width:${pct}%"></span></div>
      <p class="act-progtx"><b>${esc(t(`${done} z ${total} miejsc odwiedzone`,`${done} of ${total} places visited`))}</b>${skipped?` · ${esc(t(`${skipped} pominięte`,`${skipped} skipped`))}`:''}${live?` <span class="act-sched${late>=15?' late':''}">${esc(late>=15?t(`+${fmtMin(late,t)} względem planu`,`+${fmtMin(late,t)} behind plan`):t('Zgodnie z planem','On schedule'))}</span>`:''}</p></div>`;
    const nav=`<nav class="act-nav" aria-label="${esc(t('Nawigacja zwiedzania','Sightseeing navigation'))}"><button type="button" data-run-view="plan"><i class="fa-solid fa-list-ol" aria-hidden="true"></i><span>${esc(t('Plan','Plan'))}</span></button><button type="button" data-xp-mapfull><i class="fa-solid fa-map" aria-hidden="true"></i><span>${esc(t('Mapa','Map'))}</span></button><button type="button" data-xp-transit><i class="fa-solid fa-bus" aria-hidden="true"></i><span>${esc(t('Transport','Transport'))}</span></button><button type="button" data-run-full aria-pressed="${full}"><i class="fa-solid fa-${full?'compress':'expand'}" aria-hidden="true"></i><span>${esc(full?t('Zamknij pełny ekran','Exit full screen'):t('Pełny ekran','Full screen'))}</span></button></nav>`;
    if(!cur) return `<section class="run act act-done${full?' act-full':''}" aria-label="${esc(t('Zwiedzanie','Sightseeing'))}">${head}<div class="act-card"><span class="act-big" aria-hidden="true">🎉</span><h5>${esc(t('Dzień zwiedzania zakończony','Sightseeing day done'))}</h5><p>${esc(t(`Odwiedzone: ${done}${skipped?` · pominięte: ${skipped}`:''}.`,`Visited: ${done}${skipped?` · skipped: ${skipped}`:''}.`))}</p><button type="button" class="ds-primary" data-run-stop><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i> ${esc(t('Zakończ dzień','Finish the day'))}</button></div>${nav}</section>`;
    const st=runStatus(cur, cur), c=catInfo(catOf(cur),t), link=gdir&&mv?gdir(mv):'';
    const here=st==='here';
    const main=here?`<button type="button" class="ds-primary" data-run-visited="${esc(cur.id)}"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('Oznacz jako odwiedzone','Mark as visited'))}</button>`
      :link?`<a class="ds-primary" href="${esc(link)}" target="_blank" rel="noopener"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> ${esc(t('Prowadź do miejsca','Navigate there'))}</a>`
      :`<button type="button" class="ds-primary" data-run-here="${esc(cur.id)}"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc(t('Jestem na miejscu','I am here'))}</button>`;
    const sec=[here?'':link?`<button type="button" class="act-b" data-run-here="${esc(cur.id)}"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${esc(t('Jestem na miejscu','I am here'))}</button>`:'',
      photos?`<button type="button" class="act-b" data-xp-photo="${esc(cur.id)}" data-xp-photo-name="${esc(cur.name)}"><i class="fa-solid fa-camera" aria-hidden="true"></i> ${esc(t('Zdjęcie','Photo'))}<span class="cam-n" data-photo-n="${esc(cur.id)}" hidden></span></button>`:'',
      `<button type="button" class="act-b" data-run-extend="${esc(cur.id)}"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> +15 min</button>`,
      `<button type="button" class="act-b" data-run-break="15"><i class="fa-solid fa-mug-hot" aria-hidden="true"></i> ${esc(t('Przerwa','Break'))}</button>`,
      `<button type="button" class="act-b" data-run-skip="${esc(cur.id)}"><i class="fa-solid fa-forward" aria-hidden="true"></i> ${esc(t('Pomiń','Skip'))}</button>`,
      `<button type="button" class="act-b" data-jr-add><i class="fa-solid fa-plus" aria-hidden="true"></i> ${esc(t('Dodaj','Add'))}</button>`].join('');
    const card=`<div class="act-card"><div class="act-ctop">${runStatusHtml(st,t)}${e?`<small>${esc(t(`Planowo ${e.arrive}–${e.leave}`,`Planned ${e.arrive}–${e.leave}`))}</small>`:''}</div>
      <h5><button type="button" class="act-name" data-tl-open="${esc(cur.id)}" aria-haspopup="dialog">${esc(cur.name)}</button></h5>
      <p class="act-meta"><i class="fa-solid fa-${c.icon}" style="color:${c.col}" aria-hidden="true"></i> ${esc(c.label)}${mv&&!here?` · <i class="fa-solid fa-${MODE_IC[mv.mode]||'route'}" aria-hidden="true"></i> ${esc(t(`${mv.min} min${mv.km!=null?` · ${kmTx(mv.km,t)}`:''}`,`${mv.min} min${mv.km!=null?` · ${kmTx(mv.km,t)}`:''}`))}${mv.verified||mv.scheduled?'':' ≈'}`:''}${mv?.mode==='ferry'?` · ${esc(t('łódź/prom - sprawdź godziny','boat - check times'))}`:''}</p>
      ${cur.note?`<p class="run-note">${esc(cur.note)}</p>`:''}
      ${main}<div class="act-sec" role="group" aria-label="${esc(t('Inne działania','More actions'))}">${sec}</div></div>`;
    const replan=late>=15?`<div class="act-late" role="status"><p><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> ${esc(t(`Reszta dnia skończy się ${fmtMin(late,t)} później, niż planowano.`,`The rest of the day ends ${fmtMin(late,t)} later than planned.`))}</p><div class="act-late-b"><button type="button" class="btn-ghost" data-run-replan><i class="fa-solid fa-scissors" aria-hidden="true"></i> ${esc(t('Zaproponuj zmiany','Suggest changes'))}</button>${ai?aiButton('rest', aiBusy, t('Przelicz plan','Replan'), t):''}</div></div>`:'';
    const upcoming=next?`<p class="run-next"><i class="fa-solid fa-forward" aria-hidden="true"></i> ${esc(t('Dalej','Next'))}: <b>${esc(next.name)}</b>${nextE?` · ${esc(nextE.arrive)}`:''}</p>`:'';
    return `<section class="run act${full?' act-full':''}" aria-label="${esc(t('Zwiedzanie','Sightseeing'))}">${head}${card}${replan}${proposal?proposalHtml(proposal,t):''}${upcoming}
      <button type="button" class="btn-ghost run-stop" data-run-stop>${esc(t('Zakończ zwiedzanie na dziś','Finish sightseeing for today'))}</button>${nav}</section>`;
  }
  // Propozycja przy opóźnieniu: pomijamy od końca dnia miejsca bez rezerwacji (najpierw te z niższym priorytetem),
  // aż reszta dnia się zmieści. Nic się nie zmienia bez „Zastosuj zmiany”.
  function trimPlan(plan, day, late){
    const rest=dayPlaces(plan, day).filter(p=>!p.visited&&!p.skipped), cur=rest[0];
    const pool=rest.filter(p=>p!==cur && !(p.fixed?.day===day)).map((p,i)=>({p,i})).sort((a,b)=>((a.p.priority==='must')-(b.p.priority==='must'))||(b.i-a.i));
    const out=[]; let left=late;
    for(const {p} of pool){ if(left<=0) break; out.push(p.id); left-=pmin(p); }
    return out;
  }
  // ---------- Odkrywaj: w okolicy (etap 7) ----------
  const DISC_CATS=[['history','landmark','Historia','History'],['museum','building-columns','Muzea','Museums'],['nature','mountain-sun','Natura','Nature'],['view','binoculars','Widoki','Viewpoints'],['beach','umbrella-beach','Plaże','Beaches'],['family','child-reaching','Dla rodzin','Family'],['food','utensils','Jedzenie','Food'],['shopping','bag-shopping','Zakupy','Shopping'],['activity','person-swimming','Aktywnie','Activities'],['hidden','gem','Mniej znane','Hidden gems']];
  const CAT_IC=Object.fromEntries(DISC_CATS.map(([k,i])=>[k,i]));
  const ago=(iso,t)=>{ if(!iso) return ''; const d=Math.max(0,Math.round((Date.now()-Date.parse(iso))/86400000)); return d===0?t('dziś','today'):d===1?t('wczoraj','yesterday'):t(`${d} dni temu`,`${d} days ago`); };
  function discoverHtml({from='centre', radius=2, cats=[], data=null, busy=false, err='', open='', saved=new Set(), hasHome=false, edit=true, t=PL, view='list'}={}){
    const fromBtn=(v,i,pl,en,dis=false)=>`<button type="button" data-disc-from="${v}" class="${from===v?'on':''}" aria-pressed="${from===v}" ${dis?'disabled':''}><i class="fa-solid fa-${i}" aria-hidden="true"></i> ${esc(t(pl,en))}</button>`;
    const head=`<div class="disc-ctl"><div class="xa-seg" role="group" aria-label="${esc(t('Szukaj wokół','Search around'))}">${fromBtn('centre','city','Centrum','Centre')}${fromBtn('home','bed','Nocleg','Stay',!hasHome)}${fromBtn('me','location-crosshairs','Tu jestem','Near me')}</div>
      <label class="xa-field disc-r"><span>${esc(t('Promień','Radius'))}</span><select data-disc-radius>${[0.5,1,2,3,5,10].map(r=>`<option value="${r}" ${+radius===r?'selected':''}>${r<1?`${r*1000} m`:`${r} km`}</option>`).join('')}</select></label></div>
      <div class="xp-filter disc-cats" role="group" aria-label="${esc(t('Rodzaje miejsc','Kinds of places'))}">${DISC_CATS.map(([k,i,pl,en])=>`<button type="button" class="xa-kind${cats.includes(k)?' on':''}" data-disc-cat="${k}" aria-pressed="${cats.includes(k)}"><i class="fa-solid fa-${i}" aria-hidden="true"></i> ${esc(t(pl,en))}</button>`).join('')}</div>`;
    if(busy && !data) return `${head}<p class="xa-note"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${esc(t('Szukamy miejsc w okolicy…','Looking for places nearby…'))}</p>`;
    if(err && !data?.places?.length) return `${head}<div class="xa-empty"><p>${esc(err)}</p><button type="button" class="btn-ghost" data-disc-refresh>${esc(t('Spróbuj ponownie','Try again'))}</button></div>`;
    if(!data) return head;
    const f=data.freshness||{};
    const fresh=`<p class="disc-fresh${f.stale?' stale':''}" role="status"><i class="fa-solid fa-${f.stale?'triangle-exclamation':'database'}" aria-hidden="true"></i> ${esc(f.stale?(data.message||t('Pokazujemy zapisane wcześniej informacje.','Showing previously saved information.')):t(`Informacje z ${ago(f.oldest,t)}${f.live?' (odświeżone teraz)':''}`,`Information from ${ago(f.oldest,t)}${f.live?' (refreshed now)':''}`))} · <button type="button" class="xa-linkbtn" data-disc-refresh ${busy?'disabled':''}>${esc(busy?t('Odświeżanie…','Refreshing…'):t('Odśwież informacje','Refresh information'))}</button></p>`;
    const card=p=>{ const isOpen=open===p.key, kmTx=p.km!=null?(p.km<1?`${Math.round(p.km*1000)} m`:`${(Math.round(p.km*10)/10)} km`):'';
      return `<li class="xp-card${isOpen?' open':''}"><div class="xp-card-main">${p.image?`<img class="xp-thumb" src="${esc(p.image)}" alt="" loading="lazy">`:`<span class="xp-thumb xp-ic"><i class="fa-solid fa-${CAT_IC[p.category]||'location-dot'}" aria-hidden="true"></i></span>`}
        <button type="button" class="xp-name" data-disc-open="${esc(p.key)}" aria-expanded="${isOpen}"><b>${esc(p.name)}</b><small>${esc([(c=>c?t(c[2],c[3]):'')(DISC_CATS.find(c=>c[0]===p.category)), p.visitMin?`${p.visitMin} min`:'', kmTx, p.hidden?t('mniej znane','hidden gem'):''].filter(Boolean).join(' · '))}</small></button>
        ${edit?(saved.has(p.key)?`<span class="xp-saved"><i class="fa-solid fa-bookmark" aria-hidden="true"></i> ${esc(t('Zapisane','Saved'))}</span>`:`<button type="button" class="btn-ghost xp-save" data-disc-save="${esc(p.key)}"><i class="fa-regular fa-bookmark" aria-hidden="true"></i> ${esc(t('Zapisz','Save'))}</button>`):''}</div>
        ${isOpen?`<div class="xp-det">${p.desc?`<p>${esc(p.desc)}</p>`:''}${p.openingHours?`<p><i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(t('Godziny (wg OpenStreetMap, sprawdź przed wyjściem)','Hours (from OpenStreetMap, check before you go)'))}: ${esc(p.openingHours)}</p>`:''}${p.accessibility?`<p><i class="fa-solid fa-wheelchair" aria-hidden="true"></i> ${esc(p.accessibility==='yes'?t('dostępne dla wózków','wheelchair accessible'):p.accessibility==='limited'?t('częściowo dostępne','partly accessible'):t('niedostępne dla wózków','not wheelchair accessible'))}</p>`:''}
          <div class="xp-detbtns">${p.website?`<a class="btn-ghost" href="${esc(p.website)}" target="_blank" rel="noopener">${esc(t('Strona','Website'))}</a>`:''}${p.sourceUrl?`<a class="btn-ghost" href="${esc(p.sourceUrl)}" target="_blank" rel="noopener">${esc(p.source==='wikipedia'?'Wikipedia':'OpenStreetMap')}</a>`:''}</div></div>`:''}</li>`; };
    const views=`<div class="xa-seg disc-view" role="group" aria-label="${esc(t('Widok','View'))}"><button type="button" data-disc-view="list" class="${view!=='map'?'on':''}" aria-pressed="${view!=='map'}"><i class="fa-solid fa-list" aria-hidden="true"></i> ${esc(t('Lista','List'))}</button><button type="button" data-disc-view="map" class="${view==='map'?'on':''}" aria-pressed="${view==='map'}"><i class="fa-solid fa-map" aria-hidden="true"></i> ${esc(t('Mapa','Map'))}</button></div>`;
    const sel=open?data.places.find(p=>p.key===open):null;
    if(view==='map') return `${head}${fresh}${views}<div class="disc-mapwrap"><div class="disc-map" id="discMap" role="img" aria-label="${esc(t('Mapa miejsc w okolicy','Map of places nearby'))}"></div></div>${sel?`<ul class="xp-cards disc-sel">${card(sel)}</ul>`:''}<small class="xa-note">${esc(data.attribution||'')}</small>`;
    return `${head}${fresh}${views}${data.places.length?`<ul class="xp-cards">${data.places.map(card).join('')}</ul>`:`<p class="xa-note">${esc(t('Nic tu nie znaleźliśmy - zwiększ promień albo wybierz inne rodzaje.','Nothing found - widen the radius or pick other kinds.'))}</p>`}<small class="xa-note">${esc(data.attribution||'')}</small>`;
  }
  // Własne miejsce z linku mapy albo współrzędnych: Google Maps (@lat,lon, ?q=lat,lon, !3d…!4d…), OpenStreetMap
  // (#map=z/lat/lon, mlat/mlon), Apple Maps (ll=), geo:lat,lon i „lat, lon”. Zwraca {lat, lon} albo null.
  function parseMapLink(text){
    const s=String(text||'').trim(), ok=(a,b)=>{ const lat=+a, lon=+b; return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&!(lat===0&&lon===0)?{lat:+lat.toFixed(6), lon:+lon.toFixed(6)}:null; };
    const tries=[/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|ll|sll|destination|daddr)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i, /#map=\d+\/(-?\d+\.\d+)\/(-?\d+\.\d+)/, /^geo:(-?\d+\.\d+),(-?\d+\.\d+)/i, /^\s*(-?\d{1,2}\.\d{3,})\s*[, ]\s*(-?\d{1,3}\.\d{3,})\s*$/];
    for(const re of tries){ const m=s.match(re); if(m){ const p=ok(m[1],m[2]); if(p) return p; } }
    const ml=s.match(/mlat=(-?\d+\.\d+).*?mlon=(-?\d+\.\d+)/); return ml?ok(ml[1],ml[2]):null;
  }

  /* ---------- Moje miejsca (redesign): pogrupowana lista, filtry, zaznaczanie, menu miejsca ---------- */
  // Kategoria miejsca: ikona, kolor, nazwa (zamiast jednej pinezki dla wszystkiego).
  const PCAT={church:['church','#7E6BB5','Kościoły','Churches'], monument:['monument','#B5853A','Pomniki','Monuments'], history:['landmark','#B5853A','Zabytki','Landmarks'], square:['landmark','#B5853A','Zabytki','Landmarks'], castle:['chess-rook','#8E6E4E','Zamki','Castles'],
    museum:['building-columns','#3F6FB5','Muzea','Museums'], nature:['mountain-sun','#3F8A62','Natura','Nature'], park:['tree','#3F8A62','Parki','Parks'], beach:['umbrella-beach','#2E9BB8','Plaże','Beaches'], view:['binoculars','#C9663F','Widoki','Viewpoints'],
    food:['utensils','#C9473A','Posiłek','Meal'], sight:['landmark','#B5853A','Atrakcja','Attraction'], shopping:['bag-shopping','#B5537E','Zakupy','Shopping'], family:['child-reaching','#D49A2A','Dla rodzin','Family'], activity:['person-swimming','#2E9BB8','Aktywnie','Activities'], hidden:['gem','#7E6BB5','Mniej znane','Hidden gems'],
    // Rodzaje aktywności dnia (nie wszystko jest „zwiedzaniem”): kawa, spacer, odpoczynek, transport.
    cafe:['mug-hot','#8E6E4E','Kawa','Coffee'], walk:['person-walking','#3F8A62','Spacer','Walk'], rest:['couch','#5C7FA8','Odpoczynek','Rest'], transport:['bus','#3F6FB5','Transport','Transport']};
  const NAME_CAT=[[/kawiarn|caf[eé]\b|coffee|kafić|kafana|espresso/i,'cafe'],[/konoba|restaur|pizz|bistro|tavern|trattori|osteri|gostion|bar\b|grill|obiad|lunch|kolacj/i,'food'],[/spacer|promenad|walk\b|szlak|trail/i,'walk'],
    [/kości[oó]ł|katedr|bazylik|church|cathedral|basilica|chapel|kaplic|cerkiew|klasztor|monaster|abbey|opactw|sanktuar|chiesa|duomo|iglesia|crkva|kirche/i,'church'],
    [/muze|museum|galeri|gallery|pinakotek/i,'museum'],[/zamek|zamk|castle|twierdz|\bfort|bastion|mury|walls?\b|wieża|tower|tvrđ|kula|mincet|minčet|kastel|citadel/i,'castle'],
    [/pałac|palace|palazzo|ratusz|town hall|pomnik|monument|statue|fontann|fountain|brama|gate|łuk\b|arch\b/i,'monument'],[/plaż|beach|plaža|playa|spiaggia|zatok|\bbay\b|cove/i,'beach'],
    [/park|ogród|garden|wysp|island|otok|góra|mount|jezior|lake|wodospad|waterfall|rezerwat|forest/i,'nature'],[/punkt widokowy|viewpoint|widok|belvedere|panoram|lookout|mirador/i,'view'],
    [/ulic|street|plac\b|square|rynek|stradun|placa|piazza|deptak|promenad/i,'square']];
  // Kategoria z rodzaju miejsca, a gdy go brak - z nazwy (katedra → kościół, mury/wieża → zamek, ulica → zabytek…).
  const catOf=p=>{ if(PCAT[p.kind]) return p.kind; const n=String(p.name||''); const hit=NAME_CAT.find(([re])=>re.test(n)); return hit?hit[1]:'other'; };
  const catInfo=(k,t)=>{ const c=PCAT[k]; return c?{icon:c[0], col:c[1], label:t(c[2],c[3])}:{icon:'location-dot', col:'#5C7FA8', label:t('Inne','Other')}; };
  const DUR=[['short',t=>t('do 30 min','up to 30 min'),m=>m<=30],['mid',t=>t('30–90 min','30–90 min'),m=>m>30&&m<=90],['long',t=>t('ponad 1,5 h','over 1.5 h'),m=>m>90]];
  const SORTS=[['day','Wg dni','By day'],['name','Nazwa','Name'],['dur','Czas zwiedzania','Visit time'],['added','Data dodania','Date added']];
  const MP_DEFAULT={day:'', cat:'', dur:'', sort:'day'};
  const mpActive=f=>['day','cat','dur'].filter(k=>f[k]).length+(f.sort&&f.sort!=='day'?1:0);
  const pmin=p=>Math.round(p.min||60);
  // Lista miejsc po filtrach (filter: 'all' | 'none'; f: dzień, kategoria, czas, sortowanie).
  function mpList(plan, filter='all', f=MP_DEFAULT){
    const dur=DUR.find(d=>d[0]===f.dur);
    let list=plan.places.filter(p=>(filter!=='none'||!p.day) && (!f.day||(f.day==='none'?!p.day:p.day===f.day)) && (!f.cat||catOf(p)===f.cat) && (!dur||dur[2](pmin(p))));
    const byName=(a,b)=>String(a.name).localeCompare(String(b.name),'pl');
    if(f.sort==='name') list.sort(byName);
    else if(f.sort==='dur') list.sort((a,b)=>pmin(b)-pmin(a)||byName(a,b));
    else if(f.sort==='added') list.sort((a,b)=>(b.added||0)-(a.added||0)||byName(a,b));
    else list.sort((a,b)=>(a.day||'').localeCompare(b.day||'')||(a.order??0)-(b.order??0)||(b.added||0)-(a.added||0));
    return list;
  }
  // Grupy: najpierw nieprzypisane, potem dni podróży po kolei (także puste - można do nich przypisać).
  function mpGroups(plan, days, list){
    const g=[{key:'none', day:'', title:null, items:list.filter(p=>!p.day)}];
    days.forEach((d,i)=>g.push({key:d.value, day:d.value, n:i+1, label:d.label, items:list.filter(p=>p.day===d.value)}));
    const known=new Set(days.map(d=>d.value)); for(const p of list) if(p.day && !known.has(p.day) && !g.some(x=>x.key===p.day)) g.push({key:p.day, day:p.day, label:p.day, items:list.filter(x=>x.day===p.day)});
    return g;
  }
  const sumMin=items=>items.reduce((a,p)=>a+pmin(p),0);
  const placesWord=(n,t)=>t(`${n} ${n===1?'miejsce':n%10>=2&&n%10<=4&&(n%100<10||n%100>=20)?'miejsca':'miejsc'}`,`${n} place${n===1?'':'s'}`);
  function mpRow(p, {days, selecting, sel, showDay, edit, t}){
    const c=catInfo(catOf(p),t), on=sel.has(p.id), i=days.findIndex(d=>d.value===p.day);
    const meta=[fmtMin(pmin(p),t), p.priority==='must'?`<span class="xp-must">${esc(t('obowiązkowe','must see'))}</span>`:'', p.fixed?`<i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(p.fixed.time||'')}`:'', p.visited?`<span class="mp-done"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(t('odwiedzone','visited'))}</span>`:'', showDay?`<span class="mp-dayref">${esc(p.day?(i>=0?t(`Dzień ${i+1}`,`Day ${i+1}`):p.day):t('bez dnia','no day'))}</span>`:''].filter(Boolean).join(' · ');
    return `<li class="mp-row${on?' sel':''}${p.visited?' done':''}" data-mp-row="${esc(p.id)}"${edit&&!selecting?` draggable="true"`:''}>
      ${selecting?`<label class="mp-check"><input type="checkbox" data-mp-pick="${esc(p.id)}" ${on?'checked':''} aria-label="${esc(t(`Zaznacz: ${p.name}`,`Select: ${p.name}`))}"></label>`:''}
      <span class="mp-ic" style="--c:${c.col}" title="${esc(c.label)}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span>
      <span class="mp-tx"><b>${esc(p.name)}</b><small>${meta}</small></span>
      ${edit&&!selecting?`<button type="button" class="mp-more" data-mp-menu="${esc(p.id)}" aria-haspopup="dialog" aria-label="${esc(t(`Działania: ${p.name}`,`Actions: ${p.name}`))}"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button>`:''}</li>`;
  }
  // Moje miejsca (krok 1): wybrane miejsca bez dni - dni układa się w kroku 2 („Plan dni”). Tu: filtry, zaznaczanie
  // do usunięcia, menu miejsca, własne miejsce (adres, link z mapy) i wycieczka jednodniowa do innego miasta.
  function collectionHtml(plan, {days=[], filter='all', f=MP_DEFAULT, sel=new Set(), selecting=false, edit=true, t=PL, save='', add=''}={}){
    const all=plan.places, none=all.filter(p=>!p.day).length, nf=mpActive(f);
    const bar=`<div class="mp-bar"><div class="mp-seg" role="group" aria-label="${esc(t('Pokaż','Show'))}">
        <button type="button" data-xp-filter="all" aria-pressed="${filter==='all'}" class="${filter==='all'?'on':''}">${esc(t('Wszystkie','All'))} <span class="xa-count">${all.length}</span></button>
        <button type="button" data-xp-filter="none" aria-pressed="${filter==='none'}" class="${filter==='none'?'on':''}" title="${esc(t('Jeszcze nie w planie dni','Not in a day plan yet'))}">${esc(t('Do zaplanowania','To plan'))}${none?` <span class="xa-count">${none}</span>`:''}</button>
        <button type="button" class="mp-ibtn${nf?' on':''}" data-mp-filters aria-haspopup="dialog" aria-label="${esc(t('Filtry i sortowanie','Filters and sorting'))}" title="${esc(t('Filtry','Filters'))}"><i class="fa-solid fa-sliders" aria-hidden="true"></i>${nf?` <span class="xa-count">${nf}</span>`:''}</button></div>
      ${edit&&all.length?`<button type="button" class="mp-selbtn${selecting?' on':''}" data-mp-select aria-pressed="${selecting}" aria-label="${esc(selecting?t('Zakończ zaznaczanie','Stop selecting'):t('Zaznacz','Select'))}" title="${esc(selecting?t('Gotowe','Done'):t('Zaznacz','Select'))}"><i class="fa-${selecting?'solid fa-xmark':'regular fa-square-check'}" aria-hidden="true"></i></button>`:''}</div>`;
    const own=edit&&!selecting?`<section class="mp-own" aria-label="${esc(t('Dodaj własne','Add your own'))}">${add}</section>`:'';
    if(!all.length) return `${save}<div class="xa-empty"><i class="fa-regular fa-bookmark" aria-hidden="true"></i><p>${esc(t('Nie masz jeszcze wybranych miejsc. W „Odkrywaj” albo „Zapytaj Podavo AI” wybierz, co chcesz zobaczyć, albo dodaj własne miejsce.','No places chosen yet. Pick what you want to see in “Discover” or “Ask Podavo AI”, or add your own place.'))}</p><button type="button" class="btn-grad" data-xa-tab="attr"><i class="fa-solid fa-compass" aria-hidden="true"></i> ${esc(t('Odkrywaj','Discover'))}</button></div>${own}`;
    const list=mpList(plan, filter, f), o={days, selecting, sel, edit, t};
    let body='';
    if(!list.length) body=`<p class="xa-note mp-empty">${esc(nf?t('Żadne miejsce nie pasuje do filtrów.','No place matches the filters.'):t('Wszystkie miejsca są już w planie dni.','Every place is already in a day plan.'))}${nf?` <button type="button" class="btn-link" data-mp-clear>${esc(t('Wyczyść filtry','Clear filters'))}</button>`:''}</p>`;
    else body=`${selecting?`<div class="mp-gsel"><label><input type="checkbox" data-mp-pickall ${list.every(p=>sel.has(p.id))?'checked':''}> ${esc(t(`Zaznacz wszystkie widoczne (${list.length})`,`Select all shown (${list.length})`))}</label></div>`:''}<ul class="mp-list">${list.map(p=>mpRow(p,{...o, showDay:!!p.day})).join('')}</ul>`;
    const foot=!selecting&&days.length?`<button type="button" class="btn-grad mp-toplan" data-xa-tab="plan">${esc(t('Dalej: Plan dni','Next: Day plans'))} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>`:'';
    const bb=(a,icon,label,full,on,cls='')=>`<button type="button" class="mp-bb${cls}" data-mp-bulk="${a}" ${on?'':'disabled'} aria-label="${esc(full)}" title="${esc(full)}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><span>${esc(label)}</span></button>`;
    const bulk=selecting?`<div class="mp-bulk" role="toolbar" aria-label="${esc(t('Działania na zaznaczonych','Actions on selected'))}"><span class="mp-bcount" aria-live="polite"><b>${sel.size}</b><small>${esc(t('zazn.','sel.'))}</small></span>${bb('remove','trash-can',t('Usuń','Remove'),t('Usuń z moich miejsc','Remove from my places'),sel.size,' mp-danger')}</div>`:'';
    return `${save}${bar}<div class="mp-cols"><div class="mp-main">${body}${own}${foot}</div></div>${bulk}`;
  }
  // Okna (na telefonie od dołu, na komputerze obok): filtry, menu miejsca, wybór dnia, czas zwiedzania, potwierdzenie.
  const sheet=(title, body, t, cls='')=>`<div class="xp-modal mp-sheet ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}" data-mp-sheet data-pv-trap><div class="xp-modal-box"><div class="mp-shead"><h4>${esc(title)}</h4><button type="button" class="tp-sheet-x" data-mp-close aria-label="${esc(t('Zamknij','Close'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>${body}</div></div>`;
  // Okno otwarte z innego okna (np. „Zmień czas wizyty” z okna miejsca): strzałka „Wróć” przed tytułem, obok ×.
  const withBack=(html, t=PL)=>html.replace('<div class="mp-shead">', ()=>`<div class="mp-shead"><button type="button" class="mp-back" data-mp-back aria-label="${esc(t('Wróć','Back'))}" title="${esc(t('Wróć','Back'))}"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>`);
  function filtersSheetHtml(plan, f=MP_DEFAULT, {days=[], t=PL}={}){
    const cats=[...new Set(plan.places.map(catOf))], chip=(k,v,l,on)=>`<button type="button" class="xa-kind${on?' on':''}" data-mp-f="${k}" data-v="${esc(v)}" aria-pressed="${on}">${l}</button>`;
    return sheet(t('Filtry i sortowanie','Filters and sorting'), `
      <fieldset class="mp-fs"><legend>${esc(t('Dzień','Day'))}</legend><div class="mp-chips">${chip('day','',esc(t('Każdy','Any')),!f.day)}${chip('day','none',esc(t('Nieprzypisane','Unassigned')),f.day==='none')}${days.map((d,i)=>chip('day',d.value,esc(t(`Dzień ${i+1}`,`Day ${i+1}`)),f.day===d.value)).join('')}</div></fieldset>
      ${cats.length>1?`<fieldset class="mp-fs"><legend>${esc(t('Rodzaj miejsca','Kind of place'))}</legend><div class="mp-chips">${chip('cat','',esc(t('Wszystkie','All')),!f.cat)}${cats.map(k=>{ const c=catInfo(k,t); return chip('cat',k,`<i class="fa-solid fa-${c.icon}" aria-hidden="true"></i> ${esc(c.label)}`,f.cat===k); }).join('')}</div></fieldset>`:''}
      <fieldset class="mp-fs"><legend>${esc(t('Czas zwiedzania','Visit time'))}</legend><div class="mp-chips">${chip('dur','',esc(t('Dowolny','Any')),!f.dur)}${DUR.map(([k,l])=>chip('dur',k,esc(l(t)),f.dur===k)).join('')}</div></fieldset>
      <fieldset class="mp-fs"><legend>${esc(t('Sortuj','Sort'))}</legend><div class="mp-chips">${SORTS.map(([k,pl,en])=>chip('sort',k,esc(t(pl,en)),(f.sort||'day')===k)).join('')}</div></fieldset>
      <div class="mp-sacts"><button type="button" class="btn-ghost" data-mp-clear>${esc(t('Wyczyść','Clear'))}</button><button type="button" class="btn-grad" data-mp-close>${esc(t('Pokaż miejsca','Show places'))}</button></div>`, t);
  }
  function placeSheetHtml(p, {days=[], t=PL, info=false}={}){
    const c=catInfo(catOf(p),t), i=days.findIndex(d=>d.value===p.day);
    const btn=(act,icon,label,extra='')=>`<button type="button" class="mp-act${extra}" data-mp-act="${act}" data-mp-pid="${esc(p.id)}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i> ${esc(label)}</button>`;
    return sheet(p.name, `<p class="mp-ssub"><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span> ${esc(c.label)} · ${esc(fmtMin(pmin(p),t))} · ${esc(p.day?(i>=0?t(`Dzień ${i+1} · ${days[i].label}`,`Day ${i+1} · ${days[i].label}`):p.day):t('bez dnia','no day'))}</p>
      <div class="mp-acts">${btn('min','hourglass-half',t('Zmień czas zwiedzania','Change visit time'))}${btn('info','circle-info',t('Informacje o miejscu','About this place'))}${p.lat!=null?btn('map','map-location-dot',t('Pokaż na mapie','Show on the map')):''}${btn('remove','trash-can',t('Usuń z moich miejsc','Remove from my places'),' mp-danger')}</div>
      ${info?`<div class="mp-info">${info}</div>`:''}`, t, 'mp-place');
  }
  function daySheetHtml(plan, {days=[], current='', count=1, t=PL}={}){
    return sheet(count>1?t(`Dzień dla ${placesWord(count,t)}`,`Day for ${placesWord(count,t)}`):t('Wybierz dzień','Choose a day'), `<ul class="mp-days">${days.map((d,i)=>{ const items=plan.places.filter(p=>p.day===d.value); return `<li><button type="button" class="mp-day${d.value===current?' on':''}" data-mp-day="${esc(d.value)}" ${d.value===current?'aria-current="true"':''}><b>${esc(t(`Dzień ${i+1}`,`Day ${i+1}`))}</b> <span>${esc(d.label)}</span><small>${esc(items.length?`${placesWord(items.length,t)} · ${fmtMin(sumMin(items),t)}`:t('brak miejsc','no places'))}</small></button></li>`; }).join('')}</ul>${days.length?'':`<p class="xa-note">${esc(t('Podróż nie ma jeszcze dni - ustaw daty podróży.','The trip has no days yet - set the trip dates.'))}</p>`}`, t);
  }
  function minSheetHtml(p, t=PL){
    return sheet(t('Czas zwiedzania','Visit time'), `<p class="mp-ssub">${esc(p.name)}</p><div class="mp-chips mp-mins">${[15,30,45,60,90,120,150,180,240,300].map(m=>`<button type="button" class="xa-kind${pmin(p)===m?' on':''}" data-mp-min="${m}" data-mp-pid="${esc(p.id)}" aria-pressed="${pmin(p)===m}">${esc(fmtMin(m,t))}</button>`).join('')}</div>`, t);
  }
  /* Wybrane miejsca (Miejsca do zwiedzania): pełna lista z usuwaniem pojedynczo (×) albo wszystkich naraz. Usunięcie
     zdejmuje miejsce także z planu dnia; każdą zmianę cofa „Cofnij” w powiadomieniu. */
  function chosenSheetHtml(plan, {days=[], t=PL, armed=false}={}){
    const list=plan.places||[];
    const row=p=>{ const c=catInfo(catOf(p),t), di=p.day?days.findIndex(d=>d.value===p.day):-1;
      return `<li class="ch-row"><span class="mp-ic" style="--c:${c.col}"><i class="fa-solid fa-${c.icon}" aria-hidden="true"></i></span><span class="jr-ctx"><b>${esc(p.name)}</b><small>${esc(c.label)}${p.day?` · ${esc(di>=0?t(`Dzień ${di+1}`,`Day ${di+1}`):p.day)}`:''}</small></span><button type="button" class="ch-del" data-ch-del="${esc(p.id)}" aria-label="${esc(t(`Usuń: ${p.name}`,`Remove: ${p.name}`))}" title="${esc(t('Usuń','Remove'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></li>`; };
    const body=list.length?`<p class="xa-note">${esc(t('Usunięte miejsce znika też z planu dnia. Zmianę cofniesz w powiadomieniu.','A removed place also leaves its day plan. You can undo it from the notice.'))}</p><ul class="ch-list">${list.map(row).join('')}</ul>
      <div class="ap-foot ch-foot"><button type="button" class="btn-ghost" data-mp-close>${esc(t('Gotowe','Done'))}</button><button type="button" class="btn-ghost ch-all${armed?' armed':''}" data-ch-all><i class="fa-solid fa-trash-can" aria-hidden="true"></i> ${esc(armed?t(`Na pewno? Usuń ${placesWord(list.length,t)}`,`Sure? Remove ${placesWord(list.length,t)}`):t(`Usuń wszystkie (${list.length})`,`Remove all (${list.length})`))}</button></div>`
      :`<p class="xa-note">${esc(t('Nie masz już wybranych miejsc.','No places chosen.'))}</p><div class="ap-foot ch-foot"><button type="button" class="btn-ghost" data-mp-close>${esc(t('Gotowe','Done'))}</button><button type="button" class="ds-primary" data-ap-step1 data-mp-close>${esc(t('Szukaj miejsc','Find places'))}</button></div>`;
    return sheet(t(`Wybrane miejsca (${list.length})`,`Chosen places (${list.length})`), body, t, 'mp-full ch-sheet');
  }
  function confirmSheetHtml(n, t=PL){
    return sheet(t('Usunąć z moich miejsc?','Remove from my places?'), `<p>${esc(t(`${placesWord(n,t)} zniknie z Twoich miejsc i z planów dni. Tego nie można cofnąć.`,`${placesWord(n,t)} will be removed from your places and the day plans. This cannot be undone.`))}</p><div class="mp-sacts"><button type="button" class="btn-ghost" data-mp-close>${esc(t('Anuluj','Cancel'))}</button><button type="button" class="btn-grad mp-danger" data-mp-confirm-remove>${esc(t('Usuń','Remove'))}</button></div>`, t);
  }
  // Szczegóły miejsca w menu „Informacje o miejscu”: priorytet, rezerwacja, notatka, odwiedzone (dotychczasowe pola).
  function placeInfoHtml(p, {days=[], t=PL}={}){
    return `<div class="xp-prio" role="group" aria-label="${esc(t('Priorytet','Priority'))}">${PRIO.map(([k,pl,en])=>`<button type="button" class="xa-kind${(p.priority||'pref')===k?' on':''}" data-xp-prio="${esc(p.id)}" data-v="${k}" aria-pressed="${(p.priority||'pref')===k}">${esc(t(pl,en))}</button>`).join('')}</div>
      ${p.desc?`<p class="mp-desc">${esc(p.desc)}</p>`:''}
      <div class="xp-row2"><label class="xa-field"><span>${esc(t('Rezerwacja: dzień','Booking: day'))}</span><select data-xp-fixday="${esc(p.id)}"><option value="">${esc(t('Brak','None'))}</option>${days.map((d,i)=>`<option value="${esc(d.value)}" ${p.fixed?.day===d.value?'selected':''}>${esc(t(`Dzień ${i+1}`,`Day ${i+1}`))}</option>`).join('')}</select></label>
      <label class="xa-field"><span>${esc(t('godzina','time'))}</span><input type="time" step="900" data-xp-fixtime="${esc(p.id)}" value="${esc(p.fixed?.time||'')}"></label></div>
      <label class="xa-field"><span>${esc(t('Notatka','Note'))}</span><textarea rows="2" maxlength="400" data-xp-pnote="${esc(p.id)}" placeholder="${esc(t('np. bilety online, wejście od strony portu','e.g. tickets online, enter from the harbour'))}">${esc(p.note||'')}</textarea></label>
      <div class="xp-detbtns">${p.skipped?`<button type="button" class="btn-ghost" data-xp-unskip="${esc(p.id)}"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> ${esc(t('Przywróć do planu dnia','Back to the day plan'))}</button>`:''}<label class="xp-check"><input type="checkbox" data-xp-visited="${esc(p.id)}" ${p.visited?'checked':''}> ${esc(t('Odwiedzone','Visited'))}</label>${p.url?`<a class="btn-ghost" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(t('Więcej o miejscu','More about it'))}</a>`:''}</div>`;
  }
  // Przypisanie wielu miejsc naraz; zmieniony dzień ma nową kolejność, więc trasa liczy się od nowa.
  function assignMany(plan, ids, day){ for(const id of ids) assign(plan, id, day); return plan; }

  /* Zwiedzanie na szerokim ekranie (od 1360 px): lewa kolumna obok Planu dni - wybrane miejsca bez dnia (jednym
     kliknięciem do wybranego dnia) i lista „Okolica” (atrakcje z Wikipedii, gotowy HTML z PVX.attrListHtml). */
  function wsSideHtml(plan, {day='', dayLabel='', edit=true, attr='', t=PL}={}){
    const pool=unassigned(plan||{places:[]}).filter(p=>!p.skipped);
    const mins=p=>Number(p.min)>0?`<small>${esc(Number(p.min)>=60?t(`${Math.round(p.min/6)/10} godz.`,`${Math.round(p.min/6)/10} h`):t(`${Math.round(p.min)} min`,`${Math.round(p.min)} min`))}</small>`:'';
    const rows=pool.map(p=>`<li class="ws-row"><span class="ws-tx"><b>${esc(p.name)}</b>${mins(p)}</span>${edit&&day?`<button type="button" class="ws-add" data-ws-assign="${esc(p.id)}" aria-label="${esc(t(`Dodaj do: ${dayLabel||day} - ${p.name}`,`Add to ${dayLabel||day}: ${p.name}`))}" title="${esc(t(`Dodaj do: ${dayLabel||day}`,`Add to ${dayLabel||day}`))}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>`:''}</li>`).join('');
    const free=`<section class="ws-sec ws-free" aria-labelledby="wsFreeH"><h5 id="wsFreeH"><i class="fa-regular fa-bookmark" aria-hidden="true"></i> ${esc(t('Wybrane bez dnia','Chosen, no day yet'))} <span class="ws-n">${pool.length}</span></h5>
      ${pool.length?`<ul class="ws-list">${rows}</ul>`:`<p class="xa-note">${esc(t('Wszystkie wybrane miejsca mają już dzień. Dodaj nowe z listy poniżej.','Every chosen place already has a day. Add more from the list below.'))}</p>`}</section>`;
    return `<aside class="xa-ws-side" aria-label="${esc(t('Miejsca do zwiedzania','Places to visit'))}">${free}<section class="ws-sec ws-attr" aria-labelledby="wsAttrH"><h5 id="wsAttrH"><i class="fa-solid fa-landmark" aria-hidden="true"></i> ${esc(t('Okolica','Nearby'))}</h5>${attr}</section></aside>`;
  }

  root.PVP={PICK_FIRST, withBack, catOf, catInfo, dayRows, daySum, dayPickHtml, endPickHtml, endKind, startKind, setEnds, orderProposalHtml, placeAboutHtml, infoBtn, proposalHtml, fitDay, wsSideHtml, subPlanSheetHtml, subTotal, activeHtml, runStatus, runDelay, trimPlan, progressHtml, dayPanelHtml, freeTimeHtml, addRowHtml, addPlaceSheetHtml, planPlaceSheetHtml, journeyHeadHtml, nextStopHtml, stepsHtml, editorHtml, segmentSheetHtml, DISC_ICON:CAT_IC, discoverHtml, parseMapLink, DISC_CATS, buildTimeline, timelineHtml, runHtml, current, summary, DEFAULTS, MAX_DAY, newPlan, fromGroups, toGroups, syncDay, assign, move, dayPlaces, unassigned, settingsFor, dayStats, optimise, distribute, routeLen, tabsHtml, collectionHtml, filtersSheetHtml, placeSheetHtml, daySheetHtml, minSheetHtml, confirmSheetHtml, chosenSheetHtml, placeInfoHtml, assignMany, mpList, mpGroups, MP_DEFAULT, PCAT, dayHeadHtml, settingsHtml, saveHtml, clock, toMin, id};
})(typeof window!=='undefined'?window:globalThis);
