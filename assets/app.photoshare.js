"use strict";
/* „Udostępnij” in Moje zdjęcia: showing my photos to chosen people who have a Podavo account.
   PVPhotoShare.open(items, { t, onDone }) opens one window for one or many photos (items as in TripPhotos.library()):
   the people from the photos' trips to tick at once, a search among all accounts (the same one as for sharing a trip,
   /api/trip-invites/people: a stranger's address stays masked), and who sees the photos already, with a way to take
   it back. A photo that is only on this device goes to my account first. People without an account cannot be chosen. */
(function(){
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COLORS = ['#2878D0', '#20A995', '#B4610F', '#7B5BD6', '#DC5555', '#173B70'];
  const color = (id) => COLORS[[...String(id)].reduce((s, c) => s + c.charCodeAt(0), 0) % COLORS.length];
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
  const nPhotos = (k, en) => en ? `${k} ${k === 1 ? 'photo' : 'photos'}` : `${k} ${k === 1 ? 'zdjęcie' : k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 12 || k % 100 > 14) ? 'zdjęcia' : 'zdjęć'}`;

  // Everyone who sees at least one of the photos: [{ id, name, n }], n = how many of them.
  function access(items){
    const m = new Map();
    for(const p of items) for(const x of p.sharedWith || []){ if(!m.has(x.id)) m.set(x.id, { id: x.id, name: x.name, n: 0 }); m.get(x.id).n++; }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function open(items, { t, onDone } = {}){
    const TP = window.TripPhotos; if(!TP || !window.PVUI || !items.length) return;
    const en = document.documentElement.lang === 'en';
    t = t || ((pl, e) => en ? e : pl);
    const S = { chosen: new Map(), trip: [], found: null, note: '', busy: false, changed: false, seq: 0, timer: null };
    items = items.map(p => ({ ...p, sharedWith: [...(p.sharedWith || [])] }));
    const sheet = window.PVUI.sheet.open({ id: 'photo-share', title: t(`Udostępnij ${nPhotos(items.length)}`, `Share ${nPhotos(items.length, true)}`),
      html: `<div class="ps"><label class="ps-label" for="psFind">${t('Komu?', 'Who with?')}</label>`
        + `<input id="psFind" class="ps-find" type="search" placeholder="${t('Imię lub adres e-mail', 'Name or e-mail address')}" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="psHint">`
        + `<small class="ps-hint" id="psHint">${t('Tylko osoby z kontem Podavo. Zobaczą zdjęcia w „Moje zdjęcia”.', 'Only people with a Podavo account. They see the photos in “My photos”.')}</small>`
        + `<div data-ps-people></div><div data-ps-access></div></div>`,
      footer: `<p class="ps-msg" role="status"></p><button type="button" class="btn-grad" data-ps-go disabled>${t('Udostępnij', 'Share')}</button>`,
      onClose(){ clearTimeout(S.timer); S.seq++; if(S.changed) onDone && onDone(); } });
    const $ = (s) => sheet.el.querySelector(s), go = $('[data-ps-go]'), input = $('#psFind');
    const say = (text, ok) => { const m = $('.ps-msg'); m.textContent = text || ''; m.classList.toggle('ok', !!ok); };

    const row = (p, sub) => { const on = S.chosen.has(p.id), all = access(items).some(x => x.id === p.id && x.n === items.length);
      return `<li><button type="button" class="ps-person${on ? ' on' : ''}" data-ps-pick="${esc(p.id)}" aria-pressed="${on}" ${all || S.busy ? 'disabled' : ''}>`
        + `<span class="tp-avatar sm" style="background:${color(p.id)}" aria-hidden="true">${esc(initials(p.name))}</span><span class="ps-tx"><b>${esc(p.name || '-')}</b>${all ? `<small>${t('już widzi', 'can see already')}</small>` : sub ? `<small>${esc(sub)}</small>` : ''}</span>`
        + `<span class="ps-tick" aria-hidden="true"><i class="fa-solid fa-check"></i></span></button></li>`; };
    const group = (title, rows) => rows.length ? `<h3 class="ps-h">${title}</h3><ul class="ps-list">${rows.join('')}</ul>` : '';
    function paint(){
      const focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.psPick : '';
      const listed = new Set(S.found ? S.found.map(p => p.id) : S.trip.map(p => p.id));
      const rest = [...S.chosen.values()].filter(p => !listed.has(p.id)); // chosen earlier, not in the list below
      $('[data-ps-people]').innerHTML = group(t('Wybrane', 'Chosen'), rest.map(p => row(p, p.email)))
        + (S.found ? group(t('Znalezione', 'Found'), S.found.map(p => row(p, p.email))) : group(t('Z tej podróży', 'From this trip'), S.trip.map(p => row(p))))
        + (S.note ? `<p class="ps-note">${esc(S.note)}</p>` : '');
      const who = access(items);
      $('[data-ps-access]').innerHTML = who.length ? `<h3 class="ps-h">${t('Kto już widzi', 'Who can see')}</h3><ul class="ps-list">${who.map(p => `<li class="ps-has">`
        + `<span class="tp-avatar sm" style="background:${color(p.id)}" aria-hidden="true">${esc(initials(p.name))}</span><span class="ps-tx"><b>${esc(p.name || '-')}</b>${items.length > 1 ? `<small>${t(`${p.n} z ${items.length}`, `${p.n} of ${items.length}`)}</small>` : ''}</span>`
        + `<button type="button" class="ps-off" data-ps-off="${esc(p.id)}" ${S.busy ? 'disabled' : ''} aria-label="${esc(t(`Przestań udostępniać: ${p.name}`, `Stop sharing with ${p.name}`))}">${t('Cofnij', 'Stop')}</button></li>`).join('')}</ul>` : '';
      go.disabled = S.busy || !S.chosen.size; go.setAttribute('aria-busy', String(S.busy));
      if(focus) sheet.el.querySelector(`[data-ps-pick="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    }

    async function find(q){
      const seq = ++S.seq;
      let r, b = {};
      try{ r = await window.fetch('/api/trip-invites/people?' + new URLSearchParams({ q })); b = await r.json().catch(() => ({})); }catch(e){ r = null; }
      if(seq !== S.seq) return;
      S.found = (r && r.ok && b.people) || [];
      S.note = !r ? t('Brak połączenia.', 'No connection.') : !r.ok ? b.error || t('Nie udało się wyszukać.', 'Search failed.') : S.found.length ? ''
        : b.email && !b.registered ? t('Ta osoba nie ma konta Podavo. Zdjęcia można udostępnić tylko osobom z kontem.', 'This person has no Podavo account. Photos can only be shared with people who have one.')
        : b.registered ? t('To adres Twojego konta.', 'This is your own account.')
        : q.length < 3 ? t('Wpisz co najmniej 3 znaki, aby wyszukać wszystkich.', 'Type at least 3 characters to search everyone.') : t('Nikogo nie znaleźliśmy.', 'Nobody found.');
      paint();
    }
    input.addEventListener('input', () => {
      clearTimeout(S.timer); S.seq++;
      const q = input.value.trim();
      if(!q){ S.found = null; S.note = ''; paint(); return; }
      S.timer = setTimeout(() => find(q), 250);
    });

    async function send(){
      const people = [...S.chosen.values()];
      S.busy = true; say(''); paint();
      const ids = [], failed = [];
      let done = false;
      try{
        for(const [i, p] of items.entries()){
          if(!p.serverId && items.length > 1) say(t(`Wysyłanie na Twoje konto: ${i + 1} z ${items.length}…`, `Uploading to your account: ${i + 1} of ${items.length}…`));
          else if(!p.serverId) say(t('Wysyłanie na Twoje konto…', 'Uploading to your account…'));
          try{ if(!p.serverId){ p.serverId = await TP.toAccount(p.id); S.changed = true; } ids.push(p.serverId); }catch(e){ failed.push(e.message); }
        }
        if(!ids.length) throw new Error(failed[0]);
        for(let i = 0; i < ids.length; i += 200) await TP.share(ids.slice(i, i + 200), people.map(p => p.id));
        S.changed = true; done = true;
        const got = new Set(ids);
        for(const p of items) if(got.has(p.serverId)) for(const u of people) if(!p.sharedWith.some(x => x.id === u.id)) p.sharedWith.push({ id: u.id, name: u.name });
        S.chosen.clear();
      }catch(e){ say(e.message); }
      S.busy = false; paint();
      if(!done) return;
      if(failed.length){ say(t(`Udostępniono ${nPhotos(ids.length)}. Nie udało się: ${failed.length}. ${failed[0]}`, `Shared ${nPhotos(ids.length, true)}. Failed: ${failed.length}. ${failed[0]}`)); return; }
      if(typeof window.toast === 'function') window.toast(t(`Udostępniono ${nPhotos(ids.length)}: ${people.map(p => p.name).join(', ')}`, `Shared ${nPhotos(ids.length, true)} with ${people.map(p => p.name).join(', ')}`));
      sheet.close();
    }
    async function stop(id){
      S.busy = true; say(''); paint();
      try{
        for(const p of items) if(p.serverId && p.sharedWith.some(x => x.id === id)){ await TP.unshare(p.serverId, id); S.changed = true; p.sharedWith = p.sharedWith.filter(x => x.id !== id); }
        say(t('Ta osoba już nie widzi zdjęć.', 'This person no longer sees the photos.'), true);
      }catch(e){ say(e.message); }
      S.busy = false; paint();
    }
    sheet.el.addEventListener('click', (e) => {
      const pick = e.target.closest('[data-ps-pick]'), off = e.target.closest('[data-ps-off]');
      if(S.busy) return;
      if(pick){
        const id = pick.dataset.psPick, p = S.chosen.get(id) || [...(S.found || []), ...S.trip].find(x => x.id === id);
        if(S.chosen.has(id)) S.chosen.delete(id); else if(S.chosen.size >= 20) say(t('Najwyżej 20 osób naraz.', 'At most 20 people at once.')); else S.chosen.set(id, p);
        paint();
      } else if(off) stop(off.dataset.psOff);
      else if(e.target.closest('[data-ps-go]')) send();
    });
    paint();
    TP.tripPeople([...new Set(items.map(p => p.tripId))]).then(list => { if(sheet.el.isConnected){ S.trip = list; paint(); } });
  }
  window.PVPhotoShare = { open, access };
})();
