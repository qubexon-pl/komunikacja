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
  const phone=()=>matchMedia('(max-width: 599.98px)').matches;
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

  function cats(){
    const c=[], ph=phone();
    // Profil i aplikacje: the same account in the other Podavo apps, and the admin panel.
    const apps=[];
    if(shown($('cleanBtn'))){
      apps.push(`<li><span class="acct-row is-current" aria-current="true"><span class="acct-row__icon acct-app acct-app--voyage"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i></span><span class="acct-row__text"><strong>podavo.voyage</strong><small>${L('Tu jesteś','You are here')}</small></span><i class="fa-solid fa-check acct-row__chev" aria-hidden="true"></i></span></li>`);
      apps.push(row({icon:'fa-solid fa-broom',label:'podavo.clean',hint:L('Przejdź - bez ponownego logowania','Switch - no second sign-in'),act:'cleanBtn',cls:'acct-row--clean'}));
    }
    if(shown($('groupBtn'))) apps.push(row({icon:'fa-solid fa-table-cells-large',label:L('Wszystkie aplikacje Podavo','All Podavo apps'),hint:L('Jedno konto we wszystkich aplikacjach','One account in every app'),act:'groupBtn'}));
    const adminLink=src.querySelector('.admin-link a');
    if(admin()&&adminLink) apps.push(row({icon:'fa-solid fa-sliders',label:L('Panel administratora','Admin panel'),hint:L('Użytkownicy, plany, agenci AI','Users, plans, AI agents'),act:'admin'}));
    if(apps.length) c.push({key:'profile',label:L('Profil i aplikacje','Profile and apps'),icon:'fa-regular fa-user',html:section('profile',L('Aplikacje Podavo','Podavo apps'),apps,`<p class="acct-note">${L('Jedno konto - przechodzisz między aplikacjami bez ponownego logowania.','One account - move between apps without signing in again.')}</p>`)});
    // Wygląd i język
    const pl=!en();
    const lang=`<li class="acct-row acct-row--static"><span class="acct-row__icon"><i class="fa-solid fa-language" aria-hidden="true"></i></span><span class="acct-row__text"><strong>${L('Język','Language')}</strong><small>${L('Polski · PL','English · EN')}</small></span>`+
      `<span class="acct-seg" role="group" aria-label="${L('Zmień język','Change language')}"><button type="button" data-lang="pl" lang="pl" aria-pressed="${pl}">PL</button><button type="button" data-lang="en" lang="en" aria-pressed="${!pl}">EN</button></span></li>`;
    // Phones: the PL/EN switch is only here (not in the top bar), so it comes first, right after the photos of all trips.
    // Installing from the browser is in the desktop side menu; phones have it here, among the shortcuts.
    const side=$('sideInstall'), web=ph&&!!side&&!side.hidden;
    const inst=web?[row({icon:'fa-solid fa-download',label:L('Zainstaluj aplikację','Install app'),hint:L('Z przeglądarki, na ekranie początkowym','From the browser, on your home screen'),act:'sideInstall'})]:[];
    if(ph) c.unshift({key:'quick',html:section('quick',L('Na skróty','Shortcuts'),[...(guest()?[]:[row({icon:'fa-regular fa-images',label:L('Moje zdjęcia','My photos'),hint:L('Ze wszystkich podróży','From every trip'),act:'myphotos'})]),...inst,lang])});
    c.push({key:'look',label:L('Wygląd i język','Look and language'),icon:'fa-solid fa-palette',html:section('look',ph?L('Wygląd','Look'):L('Wygląd i język','Look and language'),[
      row({icon:dark()?'fa-solid fa-moon':'fa-regular fa-sun',label:L('Motyw','Theme'),hint:dark()?L('Ciemny - stuknij, aby zmienić na jasny','Dark - tap for light'):L('Jasny - stuknij, aby zmienić na ciemny','Light - tap for dark'),act:'themeBtn',chev:false}),
      ...(ph?[]:[lang])])});
    // Bezpieczeństwo i logowanie (phones: signing out is the last row of the page)
    const out=[];
    if(!guest()){
      const del=$('deleteAccountBtn'), sec=[];
      if(shown($('passwordBtn'))) sec.push(row({icon:'fa-solid fa-key',label:L('Hasło','Password'),hint:L('Opcjonalne, wspólne dla aplikacji Podavo','Optional, shared by every Podavo app'),act:'passwordBtn'}));
      if(shown(del)) sec.push(row({icon:'fa-regular fa-trash-can',label:L('Usuń konto','Delete account'),hint:del.disabled?(del.title||L('Niedostępne','Not available')):L('Usuwa Twoje dane w podavo.voyage','Deletes your podavo.voyage data'),act:'deleteAccountBtn',cls:'acct-row--danger'+(del.disabled?' is-disabled':'')}));
      if(shown($('logoutBtn'))) (ph?out:sec).push(row({icon:'fa-solid fa-arrow-right-from-bracket',label:L('Wyloguj się','Sign out'),act:'logoutBtn',chev:false,cls:'acct-row--logout'}));
      if(sec.length) c.push({key:'security',label:L('Bezpieczeństwo i logowanie','Security and sign-in'),icon:'fa-solid fa-shield-halved',html:section('security',L('Bezpieczeństwo i logowanie','Security and sign-in'),sec)});
    }
    // Pomoc i informacje
    const help=[];
    if(shown($('tourBtn'))) help.push(row({icon:'fa-regular fa-compass',label:L('Przewodnik po aplikacji','App tour'),hint:L('Co możesz zrobić w podavo.voyage','What you can do in podavo.voyage'),act:'tourBtn'}));
    if(shown($('aboutBtn'))) help.push(row({icon:'fa-solid fa-circle-info',label:L('O aplikacji','About the app'),hint:L('Źródła danych i wersja','Data sources and version'),act:'aboutBtn'}));
    if(window.VoyageSupport?.available()) help.unshift(row({icon:'fa-solid fa-heart',label:L('Wesprzyj Voyage','Support Voyage'),hint:L('Dobrowolna wpłata na rozwój aplikacji','A voluntary payment towards the app'),act:'support'}));
    help.push(row({icon:'fa-solid fa-user-shield',label:L('Prywatność i cookies','Privacy and cookies'),hint:L('Twoje dane, prawa i zgody','Your data, rights and consent'),act:'privacy'}));
    // With the shortcut above, this row stays only for what it adds: the Android app (Google Play or the APK file).
    if(shown($('installBtn'))&&(!web||$('installBtn').dataset.file)) help.push(row({icon:'fa-solid fa-download',label:$('installBtn').textContent.trim()||L('Pobierz aplikację','Download the app'),hint:L('Na ekranie początkowym, z powiadomieniami','On your home screen, with notifications'),act:'installBtn'}));
    if(help.length) c.push({key:'help',label:L('Pomoc i informacje','Help and information'),icon:'fa-regular fa-life-ring',html:section('help',L('Pomoc i informacje','Help and information'),help)});
    if(out.length) c.push({key:'out',html:`<section class="acct-card acct-section"><ul class="acct-rows">${out.join('')}</ul></section>`});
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
  }

  function open(){
    if(!panel.hidden) return;
    lastFocus=document.activeElement;
    render(); panel.hidden=false; btn.setAttribute('aria-expanded','true');
    document.documentElement.classList.add('acct-open');
    requestAnimationFrame(()=>panel.classList.add('is-in'));
    panel.querySelector('.acct-close')?.focus({preventScroll:true});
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
  // Konto opens by itself after the language switch and after the back arrow of the admin panel (/plan?account=1, read in app.js).
  let reopen=false; try{ reopen=askAccount; }catch(err){}
  try{ if(sessionStorage.getItem(REOPEN)){ sessionStorage.removeItem(REOPEN); reopen=true; } }catch(err){}
  // As soon as the session is known (guest or signed in, administrator), without waiting for every picture and map script.
  if(reopen) Promise.resolve(typeof sessionUser!=='undefined'?sessionUser:null).catch(()=>{}).then(open);

  // Capture phase: the account button opens the page, never the old dropdown.
  btn.addEventListener('click',e=>{ e.preventDefault(); e.stopPropagation(); panel.hidden?open():close(); },true);

  panel.addEventListener('click',e=>{
    if(e.target.closest('[data-close]')){ close(); return; }
    const c=e.target.closest('.acct-nav [data-cat]');
    if(c){ cat=c.dataset.cat; render(); panel.querySelector(`.acct-nav [data-cat="${cat}"]`)?.focus({preventScroll:true}); return; }
    // The language switch (assets/i18n.js) reloads the page: Konto opens again after it.
    if(e.target.closest('[data-lang]')){ try{ sessionStorage.setItem(REOPEN,'1'); }catch(err){} return; }
    const a=e.target.closest('[data-act]'); if(!a) return;
    const act=a.dataset.act;
    if(a.classList.contains('is-disabled')) return;
    if(act==='themeBtn'){ $('themeBtn').click(); render(); panel.querySelector('[data-act="themeBtn"]')?.focus({preventScroll:true}); return; }
    if(act==='privacy'){ location.href=window.ONWARD?.native?'/privacy.html':'/privacy'; return; }
    if(act==='support'){ close(false); window.VoyageSupport?.open(btn); return; }
    if(act==='myphotos'){ close(false); window.PVPHOTOS?.(); return; }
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
