/* Konto: the account page opened from the account button in the top bar, laid out like Konto in Podavo Clean.
   Phones: a full-screen page with the profile card and grouped sections (small uppercase heading, rows with an icon tile,
   a title, a hint and a chevron). Desktop: "Profil i ustawienia" with the profile card, the categories on the left and
   the chosen category on the right.
   The old dropdown in index.html stays in the page, hidden, as the single source of what the account can do: every row
   here presses the matching item there (so login, admin, app switch, install, about, tour, theme, password, deleting the
   account and signing out keep their own handlers), and a row is shown only when its item is shown. */
(function account(){
  'use strict';
  const btn=document.getElementById('userMenu');
  const src=btn&&btn.parentElement.querySelector('.dropdown-menu');
  if(!btn||!src) return;
  btn.removeAttribute('data-bs-toggle');
  btn.classList.remove('dropdown-toggle');
  btn.setAttribute('aria-haspopup','dialog');
  btn.setAttribute('aria-controls','accountPanel');
  btn.setAttribute('aria-expanded','false');
  // Signed in: the person's initial in a circle, as the avatar in Podavo Clean (guests keep the person icon).
  const ava=document.createElement('span'); ava.className='acct-ava'; ava.setAttribute('aria-hidden','true');
  btn.insertBefore(ava,btn.firstChild);
  const nameEl=document.getElementById('currentUser');
  const syncAva=()=>{ const n=(nameEl?.textContent||'').trim(); ava.textContent=(n&&n!=='Konto'&&n!=='Account')?n[0].toUpperCase():''; btn.classList.toggle('has-ava',!!ava.textContent); };
  if(nameEl) new MutationObserver(syncAva).observe(nameEl,{childList:true,characterData:true,subtree:true});
  syncAva();
  src.classList.add('acct-source');
  src.setAttribute('aria-hidden','true');

  const en=()=>document.documentElement.lang==='en';
  const L=(pl,e)=>en()?e:pl;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const desktop=()=>matchMedia('(min-width: 992px)').matches;
  const $=id=>document.getElementById(id);
  // An item of the old menu counts when its <li> is not hidden by the page (guest / account / admin / phone-only / hidden).
  const shown=el=>{ const li=el&&(el.closest('li')||el); if(!li||li.hidden) return false; const d=getComputedStyle(li).display; return d!=='none'; };
  const guest=()=>document.body.classList.contains('guest');
  const admin=()=>document.body.classList.contains('admin');
  const dark=()=>{ const t=document.documentElement.getAttribute('data-theme'); return t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches; };

  let me=null;
  const loadMe=()=>fetch('/api/auth/me',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(j=>{ me=j&&j.user||null; }).catch(()=>{});

  const panel=document.createElement('div');
  panel.id='accountPanel'; panel.className='acct'; panel.hidden=true;
  panel.setAttribute('role','dialog'); panel.setAttribute('aria-modal','true'); panel.setAttribute('aria-labelledby','acctTitle');
  document.body.appendChild(panel);
  let cat='profile', lastFocus=null;

  const row=({id,icon,label,hint,tone,act,chev=true,cls=''})=>
    `<li><button type="button" class="acct-row${cls?' '+cls:''}" data-act="${esc(act)}"${id?` id="${id}"`:''}>`+
    `<span class="acct-row__icon"><i class="${icon}" aria-hidden="true"></i></span>`+
    `<span class="acct-row__text"><strong>${esc(label)}</strong>${hint?`<small${tone?` class="is-${tone}"`:''}>${esc(hint)}</small>`:''}</span>`+
    (chev?'<i class="fa-solid fa-chevron-right acct-row__chev" aria-hidden="true"></i>':'')+`</button></li>`;
  const section=(key,title,rows,extra='')=>rows.length||extra?
    `<section class="acct-card acct-section" data-cat="${key}" aria-labelledby="acct-h-${key}"><h2 id="acct-h-${key}">${esc(title)}</h2>${extra}<ul class="acct-rows">${rows.join('')}</ul></section>`:'';

  /* ---------- Twoje zdjęcia: the cloud photos of every trip and the 5 GB of space they share ---------- */
  const LIB={state:'idle', photos:[], usage:null, open:new Set()};
  const PER_TRIP=12;
  const size=n=>{ const gb=n/1024**3; const v=gb>=1?`${gb.toFixed(1)} GB`:`${Math.max(0,Math.round(n/1024**2))} MB`; return en()?v:v.replace('.',','); };
  const plural=(k)=>en()?`${k} ${k===1?'photo':'photos'}`:`${k} ${k===1?'zdjęcie':k%10>=2&&k%10<=4&&(k%100<12||k%100>14)?'zdjęcia':'zdjęć'}`;
  function loadLib(){
    if(guest()||!window.TripPhotos||LIB.state==='loading') return;
    LIB.state='loading';
    fetch('/api/photos/library',{credentials:'same-origin'}).then(r=>r.ok?r.json():Promise.reject(r.status)).then(j=>{
      LIB.photos=j.photos||[]; LIB.usage=j.usage||null; LIB.state='ok';
    }).catch(()=>{ LIB.state='error'; }).finally(()=>{ if(!panel.hidden) rerender(); });
  }
  function quotaHtml(u){
    const pct=u.limit?Math.min(100,Math.round(100*u.used/u.limit)):0, left=Math.max(0,u.limit-u.used);
    const tone=pct>=100?'full':pct>=90?'warn':'';
    const hint=pct>=100?L('Brak miejsca: nowe zdjęcia zostają tylko w telefonie. Usuń niepotrzebne, aby zrobić miejsce.','No space left: new photos stay on your phone only. Delete some to make room.')
      :pct>=90?L(`Zostało tylko ${size(left)}.`,`Only ${size(left)} left.`):L(`Zostało ${size(left)} na zdjęcia ze wszystkich podróży.`,`${size(left)} left for photos from all your trips.`);
    return `<div class="acct-quota${tone?' is-'+tone:''}"><div class="acct-quota__top"><strong>${L(`${size(u.used)} z ${size(u.limit)}`,`${size(u.used)} of ${size(u.limit)}`)}</strong><small>${pct}% · ${esc(plural(u.count||0))}</small></div>`+
      `<div class="acct-quota__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${L('Wykorzystane miejsce w chmurze','Cloud space used')}"><i style="width:${pct}%"></i></div>`+
      `<small class="acct-quota__hint">${esc(hint)}</small></div>`;
  }
  function photosHtml(){
    let body;
    if(LIB.state==='error') body=`<p class="acct-note">${L('Nie udało się wczytać zdjęć.','Could not load your photos.')} <button type="button" class="acct-link" data-photos-reload>${L('Spróbuj ponownie','Try again')}</button></p>`;
    else if(LIB.state!=='ok') body=`<p class="acct-note"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${L('Wczytywanie zdjęć…','Loading photos…')}</p>`;
    else {
      const groups=new Map();
      for(const p of LIB.photos){ if(!groups.has(p.tripId)) groups.set(p.tripId,[]); groups.get(p.tripId).push(p); }
      const trips=[...groups].map(([tid,list])=>{
        const f=typeof findTrip==='function'?findTrip(tid):null;
        const name=f&&typeof tripName==='function'?tripName(f):L('Podróż','Trip');
        const all=LIB.open.has(tid), shown=all?list:list.slice(0,PER_TRIP), bytes=list.reduce((s,p)=>s+(p.size||0),0);
        const tiles=shown.map(p=>`<figure class="acct-ph"><img data-cloud="${esc(p.id)}" alt="${esc(p.caption||p.placeName||L('Zdjęcie z podróży','Trip photo'))}" decoding="async">`+
          (p.placeName?`<figcaption>${esc(p.placeName)}</figcaption>`:'')+
          `<button type="button" class="acct-ph__x" data-photos-del="${esc(p.id)}" data-trip="${esc(tid)}" aria-label="${L('Usuń zdjęcie z chmury','Delete photo from the cloud')}">×</button></figure>`).join('');
        return `<div class="acct-phtrip"><div class="acct-phtrip__head"><span><strong>${esc(name)}</strong><small>${esc(plural(list.length))} · ${size(bytes)}</small></span>`+
          (f&&typeof openTrip==='function'?`<button type="button" class="acct-link" data-photos-trip="${esc(tid)}">${L('Otwórz podróż','Open trip')}</button>`:'')+`</div>`+
          `<div class="acct-phgrid">${tiles}</div>`+
          (list.length>PER_TRIP?`<button type="button" class="acct-link acct-phmore" data-photos-more="${esc(tid)}">${all?L('Pokaż mniej','Show less'):L(`Pokaż wszystkie (${list.length})`,`Show all (${list.length})`)}</button>`:'')+`</div>`;
      }).join('');
      body=(LIB.usage?quotaHtml(LIB.usage):'')+(trips||`<p class="acct-note">${L('Nie masz jeszcze zdjęć w chmurze. Włącz „Kopia w chmurze” przy zdjęciach podróży.','No photos in the cloud yet. Turn on “Cloud backup” in a trip’s photos.')}</p>`);
    }
    return section('photos',L('Twoje zdjęcia','Your photos'),[],`<div class="acct-photos">${body}</div>`);
  }
  // Thumbnails load as they scroll into view (a phone photo is several MB).
  let phObs=null;
  function hydratePhotos(){
    if(phObs) phObs.disconnect();
    const imgs=[...panel.querySelectorAll('img[data-cloud]')]; if(!imgs.length||!window.TripPhotos?.preview) return;
    const load=img=>{ if(img.dataset.loaded) return; img.dataset.loaded='1'; TripPhotos.preview(img.dataset.cloud).then(u=>{ if(u) img.src=u; else img.closest('figure')?.classList.add('no-thumb'); }).catch(()=>{}); };
    if(!('IntersectionObserver' in window)){ imgs.forEach(load); return; }
    phObs=new IntersectionObserver(es=>es.forEach(e=>{ if(e.isIntersecting){ load(e.target); phObs.unobserve(e.target); } }),{root:panel.querySelector('.acct-scroll'),rootMargin:'300px'});
    imgs.forEach(i=>phObs.observe(i));
  }
  // Repaint keeping focus and scroll, for updates that come while Konto is open.
  function rerender(){
    const f=document.activeElement, key=f&&panel.contains(f)?(f.id?'#'+CSS.escape(f.id):[...f.attributes].filter(a=>a.name.startsWith('data-')).map(a=>`[${a.name}="${CSS.escape(a.value)}"]`).join('')):'';
    const top=panel.querySelector('.acct-scroll')?.scrollTop||0;
    render();
    const sc=panel.querySelector('.acct-scroll'); if(sc) sc.scrollTop=top;
    ((key&&panel.querySelector(key))||panel.querySelector('.acct-close'))?.focus({preventScroll:true});
  }

  function cats(){
    const c=[];
    // Profil i aplikacje: the same account in the other Podavo apps, and the admin panel.
    const apps=[];
    if(shown($('cleanBtn'))){
      apps.push(`<li><span class="acct-row is-current" aria-current="true"><span class="acct-row__icon acct-app acct-app--voyage"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i></span><span class="acct-row__text"><strong>podavo.voyage</strong><small>${L('Tu jesteś','You are here')}</small></span><i class="fa-solid fa-check acct-row__chev" aria-hidden="true"></i></span></li>`);
      apps.push(row({icon:'fa-solid fa-broom',label:'podavo.clean',hint:L('Przejdź — bez ponownego logowania','Switch — no second sign-in'),act:'cleanBtn',cls:'acct-row--clean'}));
    }
    if(shown($('groupBtn'))) apps.push(row({icon:'fa-solid fa-table-cells-large',label:L('Wszystkie aplikacje Podavo','All Podavo apps'),hint:L('Jedno konto we wszystkich aplikacjach','One account in every app'),act:'groupBtn'}));
    const adminLink=src.querySelector('.admin-link a');
    if(admin()&&adminLink) apps.push(row({icon:'fa-solid fa-sliders',label:L('Panel administratora','Admin panel'),hint:L('Użytkownicy, plany, agenci AI','Users, plans, AI agents'),act:'admin'}));
    if(apps.length) c.push({key:'profile',label:L('Profil i aplikacje','Profile and apps'),icon:'fa-regular fa-user',html:section('profile',L('Aplikacje Podavo','Podavo apps'),apps,`<p class="acct-note">${L('Jedno konto — przechodzisz między aplikacjami bez ponownego logowania.','One account — move between apps without signing in again.')}</p>`)});
    if(!guest()&&window.TripPhotos) c.push({key:'photos',label:L('Twoje zdjęcia','Your photos'),icon:'fa-regular fa-images',html:photosHtml()});
    // Wygląd i język
    const pl=!en();
    const lang=`<li class="acct-row acct-row--static"><span class="acct-row__icon"><i class="fa-solid fa-language" aria-hidden="true"></i></span><span class="acct-row__text"><strong>${L('Język','Language')}</strong><small>${L('Polski · PL','English · EN')}</small></span>`+
      `<span class="acct-seg" role="group" aria-label="${L('Zmień język','Change language')}"><button type="button" data-lang="pl" lang="pl" aria-pressed="${pl}">PL</button><button type="button" data-lang="en" lang="en" aria-pressed="${!pl}">EN</button></span></li>`;
    c.push({key:'look',label:L('Wygląd i język','Look and language'),icon:'fa-solid fa-palette',html:section('look',L('Wygląd i język','Look and language'),[
      row({icon:dark()?'fa-solid fa-moon':'fa-regular fa-sun',label:L('Motyw','Theme'),hint:dark()?L('Ciemny — stuknij, aby zmienić na jasny','Dark — tap for light'):L('Jasny — stuknij, aby zmienić na ciemny','Light — tap for dark'),act:'themeBtn',chev:false}),
      lang])});
    // Bezpieczeństwo i logowanie
    if(!guest()){
      const del=$('deleteAccountBtn'), sec=[];
      if(shown($('passwordBtn'))) sec.push(row({icon:'fa-solid fa-key',label:L('Hasło','Password'),hint:L('Opcjonalne, wspólne dla aplikacji Podavo','Optional, shared by every Podavo app'),act:'passwordBtn'}));
      if(shown(del)) sec.push(row({icon:'fa-regular fa-trash-can',label:L('Usuń konto','Delete account'),hint:del.disabled?(del.title||L('Niedostępne','Not available')):L('Usuwa Twoje dane w podavo.voyage','Deletes your podavo.voyage data'),act:'deleteAccountBtn',cls:'acct-row--danger'+(del.disabled?' is-disabled':'')}));
      if(shown($('logoutBtn'))) sec.push(row({icon:'fa-solid fa-arrow-right-from-bracket',label:L('Wyloguj się','Sign out'),act:'logoutBtn',chev:false,cls:'acct-row--logout'}));
      if(sec.length) c.push({key:'security',label:L('Bezpieczeństwo i logowanie','Security and sign-in'),icon:'fa-solid fa-shield-halved',html:section('security',L('Bezpieczeństwo i logowanie','Security and sign-in'),sec)});
    }
    // Pomoc i informacje
    const help=[];
    if(shown($('tourBtn'))) help.push(row({icon:'fa-regular fa-compass',label:L('Przewodnik po aplikacji','App tour'),hint:L('Co możesz zrobić w podavo.voyage','What you can do in podavo.voyage'),act:'tourBtn'}));
    if(shown($('aboutBtn'))) help.push(row({icon:'fa-solid fa-circle-info',label:L('O aplikacji','About the app'),hint:L('Źródła danych i wersja','Data sources and version'),act:'aboutBtn'}));
    if(shown($('installBtn'))) help.push(row({icon:'fa-solid fa-download',label:$('installBtn').textContent.trim()||L('Pobierz aplikację','Download the app'),hint:L('Na ekranie początkowym, z powiadomieniami','On your home screen, with notifications'),act:'installBtn'}));
    if(help.length) c.push({key:'help',label:L('Pomoc i informacje','Help and information'),icon:'fa-regular fa-life-ring',html:section('help',L('Pomoc i informacje','Help and information'),help)});
    return c;
  }

  function who(){
    if(guest()) return `<section class="acct-card acct-who acct-who--guest" aria-label="${L('Profil','Profile')}"><span class="acct-avatar acct-avatar--guest"><i class="fa-regular fa-user" aria-hidden="true"></i></span>`+
      `<div class="acct-id"><strong>${L('Nie jesteś zalogowany','You are not signed in')}</strong><small>${L('Zaloguj się, żeby zapisywać podróże i ulubione na wszystkich urządzeniach.','Sign in to keep trips and favourites on all your devices.')}</small></div>`+
      `<button type="button" class="acct-btn" data-act="login">${L('Zaloguj się','Sign in')}</button></section>`;
    const name=(me&&(me.displayName||me.name))||$('currentUser')?.textContent.trim()||L('Konto','Account');
    const email=me&&me.email&&me.email!==name?me.email:'';
    const initial=(name.trim()[0]||'?').toUpperCase();
    return `<section class="acct-card acct-who" aria-label="${L('Profil','Profile')}"><span class="acct-avatar" aria-hidden="true">${esc(initial)}</span>`+
      `<div class="acct-id"><strong>${esc(name)}</strong>${email?`<small>${esc(email)}</small>`:''}`+
      `<span class="acct-chips"><span class="acct-chip is-on">podavo.voyage</span>${admin()?`<span class="acct-chip">${L('Administrator','Administrator')}</span>`:''}</span>`+
      `<small class="acct-hint">${L('Jedno konto Podavo we wszystkich aplikacjach Podavo.','One Podavo account in every Podavo app.')}</small></div></section>`;
  }

  function render(){
    const list=cats(), wide=desktop();
    if(!list.some(c=>c.key===cat)) cat=list[0]?.key||'look';
    const title=wide?L('Profil i ustawienia','Profile and settings'):L('Konto','Account');
    const nav=wide?`<nav class="acct-card acct-nav" aria-label="${L('Kategorie ustawień','Settings categories')}"><ul>${list.map(c=>`<li><button type="button" data-cat="${c.key}"${c.key===cat?' aria-current="true"':''}><i class="${c.icon}" aria-hidden="true"></i>${esc(c.label)}</button></li>`).join('')}</ul></nav>`:'';
    const body=wide?(list.find(c=>c.key===cat)?.html||''):list.map(c=>c.html).join('');
    panel.classList.toggle('acct--wide',wide);
    panel.innerHTML=`<div class="acct-scrim" data-close></div><div class="acct-sheet">`+
      `<header class="acct-head"><h1 id="acctTitle">${esc(title)}</h1><button type="button" class="acct-close" data-close aria-label="${L('Zamknij','Close')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></header>`+
      `<div class="acct-scroll">${who()}<div class="acct-grid">${nav}<div class="acct-main">${body}</div></div></div></div>`;
    hydratePhotos();
  }

  function open(){
    if(!panel.hidden) return;
    lastFocus=document.activeElement;
    render(); panel.hidden=false; btn.setAttribute('aria-expanded','true');
    document.documentElement.classList.add('acct-open');
    requestAnimationFrame(()=>panel.classList.add('is-in'));
    panel.querySelector('.acct-close')?.focus({preventScroll:true});
    if(!guest()) loadLib();
    if(!guest()&&!me) loadMe().then(()=>{ if(!panel.hidden){ const f=document.activeElement?.id; render(); (f&&document.getElementById(f)||panel.querySelector('.acct-close'))?.focus({preventScroll:true}); } });
  }
  function close(focusBack=true){
    if(panel.hidden) return;
    panel.classList.remove('is-in'); panel.hidden=true; btn.setAttribute('aria-expanded','false');
    document.documentElement.classList.remove('acct-open');
    if(focusBack) (lastFocus&&lastFocus.isConnected?lastFocus:btn).focus?.({preventScroll:true});
  }
  window.PVACCOUNT={open,close};
  const REOPEN='podavo.account.reopen';
  try{ if(sessionStorage.getItem(REOPEN)){ sessionStorage.removeItem(REOPEN); window.addEventListener('load',()=>setTimeout(open,300)); } }catch(err){}

  // Capture phase: the account button opens the page, never the old dropdown.
  btn.addEventListener('click',e=>{ e.preventDefault(); e.stopPropagation(); panel.hidden?open():close(); },true);

  panel.addEventListener('click',e=>{
    if(e.target.closest('[data-close]')){ close(); return; }
    const c=e.target.closest('.acct-nav [data-cat]');
    if(c){ cat=c.dataset.cat; render(); panel.querySelector(`.acct-nav [data-cat="${cat}"]`)?.focus({preventScroll:true}); return; }
    const more=e.target.closest('[data-photos-more]');
    if(more){ const t=more.dataset.photosMore; LIB.open.has(t)?LIB.open.delete(t):LIB.open.add(t); rerender(); return; }
    if(e.target.closest('[data-photos-reload]')){ LIB.state='idle'; loadLib(); rerender(); return; }
    const trip=e.target.closest('[data-photos-trip]');
    if(trip){ close(false); openTrip(trip.dataset.photosTrip); return; }
    const del=e.target.closest('[data-photos-del]');
    if(del){
      const id=del.dataset.photosDel, tid=del.dataset.trip;
      const ask=window.askConfirm?window.askConfirm(L('Usunąć to zdjęcie z chmury?','Delete this photo from the cloud?'),{ok:L('Usuń zdjęcie','Delete photo'),danger:true,detail:L('Zwolni miejsce na koncie. Kopia na tym urządzeniu, jeśli jest, zostaje.','This frees space on your account. A copy on this device, if any, stays.')}):Promise.resolve(confirm(L('Usunąć to zdjęcie z chmury?','Delete this photo from the cloud?')));
      ask.then(async ok=>{
        if(!ok) return;
        del.disabled=true; del.closest('.acct-ph')?.classList.add('is-removing');
        try{
          await TripPhotos.deleteCloud(id,tid);
          const p=LIB.photos.find(x=>x.id===id); LIB.photos=LIB.photos.filter(x=>x.id!==id);
          if(p&&LIB.usage){ LIB.usage.used=Math.max(0,LIB.usage.used-(p.size||0)); LIB.usage.count=Math.max(0,(LIB.usage.count||1)-1); }
        }catch(err){ if(typeof toast==='function') toast(L('Nie udało się usunąć zdjęcia.','Could not delete the photo.')); }
        rerender();
      });
      return;
    }
    // The language switch (assets/i18n.js) reloads the page: Konto opens again after it.
    if(e.target.closest('[data-lang]')){ try{ sessionStorage.setItem(REOPEN,'1'); }catch(err){} return; }
    const a=e.target.closest('[data-act]'); if(!a) return;
    const act=a.dataset.act;
    if(a.classList.contains('is-disabled')) return;
    if(act==='themeBtn'){ $('themeBtn').click(); render(); panel.querySelector('[data-act="themeBtn"]')?.focus({preventScroll:true}); return; }
    const target=act==='login'?$('loginLink'):act==='admin'?src.querySelector('.admin-link a'):$(act);
    close(false);
    target?.click();
  });
  panel.addEventListener('keydown',e=>{
    if(e.key==='Escape'){ e.preventDefault(); close(); return; }
    if(e.key!=='Tab') return;
    const f=[...panel.querySelectorAll('button:not([disabled]),a[href]')].filter(el=>el.offsetParent!==null);
    if(!f.length) return;
    const first=f[0], last=f[f.length-1];
    if(e.shiftKey&&document.activeElement===first){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey&&document.activeElement===last){ e.preventDefault(); first.focus(); }
  });
  // Phone ↔ desktop (rotation, resizing): the same page in the other layout.
  matchMedia('(min-width: 992px)').addEventListener?.('change',()=>{ if(!panel.hidden) render(); });
  // Leaving through the bottom bar or the side menu closes Konto.
  document.addEventListener('click',e=>{ if(!panel.hidden&&e.target.closest('.bottom-nav a, .view-tab')) close(false); },true);
})();
