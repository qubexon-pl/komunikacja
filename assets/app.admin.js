"use strict";
// Panel administratora (/admin): wspólne ustawienia dla wszystkich, administratorzy i limit kont, ceny i PayU,
// połączenie z modelem AI, analiza infrastruktury Azure i klucz PKP PLK.
// Serwer wpuszcza tu tylko administratorów; te same sprawdzenia mają wszystkie zapytania poniżej.
(function(){
  const DEFAULTS = window.VOYAGE_DEFAULTS;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (iso) => iso ? new Date(iso).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }) : '–';
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('pl-PL', { dateStyle: 'medium' }) : '–';
  const lines = (t) => t.split(/\s*\n\s*/).map((s) => s.trim()).filter(Boolean);
  async function api(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) { location.assign('/login?returnTo=' + encodeURIComponent('/admin')); throw new Error('Zaloguj się ponownie.'); }
    if (!response.ok) throw new Error(body.error || 'Nie udało się. Spróbuj ponownie.');
    return body;
  }
  function message(el, text, kind = 'ok') { el.hidden = !text; el.textContent = text || ''; el.className = `adm-msg ${kind}`; }
  /** Podavo's own confirm dialog (like Clean's useConfirm) instead of the browser's confirm box; resolves true/false. */
  function confirmDialog({ title, text = '', confirmLabel = 'Potwierdź', cancelLabel = 'Anuluj', danger = false }) {
    return new Promise((resolve) => {
      const back = document.createElement('div');
      back.className = 'adm-modal';
      back.innerHTML = `<div class="adm-modal__card" role="alertdialog" aria-modal="true" aria-labelledby="admModalTitle" aria-describedby="admModalText">
        <h2 class="adm-modal__title" id="admModalTitle">${esc(title)}</h2>
        ${text ? `<p class="adm-modal__text" id="admModalText">${esc(text)}</p>` : ''}
        <div class="adm-modal__actions">
          <button type="button" class="adm-modal__btn adm-modal__btn--ghost" data-a="no">${esc(cancelLabel)}</button>
          <button type="button" class="adm-modal__btn${danger ? ' adm-modal__btn--danger' : ''}" data-a="yes">${esc(confirmLabel)}</button>
        </div></div>`;
      const before = document.activeElement;
      const done = (value) => {
        document.removeEventListener('keydown', onKey, true);
        back.classList.add('is-closing');
        setTimeout(() => back.remove(), 160);
        if (before && before.focus) before.focus();
        resolve(value);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); done(false); }
        if (e.key === 'Tab') { // keep focus on the two buttons
          const b = [...back.querySelectorAll('button')], i = b.indexOf(document.activeElement);
          e.preventDefault(); b[(i + (e.shiftKey ? b.length - 1 : 1)) % b.length].focus();
        }
      };
      back.addEventListener('click', (e) => {
        if (e.target === back) return done(false);
        const a = e.target.closest('[data-a]');
        if (a) done(a.dataset.a === 'yes');
      });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(back);
      back.querySelector('[data-a="yes"]').focus();
    });
  }

  /* ---------- zakładki ---------- */
  // Karty z liczbami (jak w Podavo Clean) otwierają swoją sekcję.
  document.querySelectorAll('[data-go]').forEach((k) => k.addEventListener('click', () => document.querySelector(`.adm-tab[data-tab="${k.dataset.go}"]`)?.click()));
  document.querySelectorAll('.adm-tab').forEach((tab) => tab.addEventListener('click', () => {
    document.querySelectorAll('.adm-tab').forEach((t) => { const on = t === tab; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); $('tab-' + t.dataset.tab).hidden = !on; });
    document.querySelectorAll('[data-tab-extra]').forEach((el) => { el.hidden = el.dataset.tabExtra !== tab.dataset.tab; });
    history.replaceState(null, '', '#' + tab.dataset.tab);
    if (tab.dataset.tab === 'users' && !USERS.loaded) loadUsers();
    if (tab.dataset.tab === 'keys') { loadPlkStatus(); loadMailStatus(); }
    if (tab.dataset.tab === 'users') loadUserLimit();
    if (tab.dataset.tab === 'plans') loadPlans();
    if (tab.dataset.tab === 'ai') { loadLlm(); loadAgents(); }
    if (tab.dataset.tab === 'infra') loadInfra();
    if (tab.dataset.tab === 'perf') loadPerf(); else stopPerfPolling();
  }));

  /* ---------- wspólne ustawienia ---------- */
  const f = Object.fromEntries(['sIdle', 'sThr', 'sThrLbl', 'sRefresh', 'sRefreshLbl', 'sTiles', 'gBox', 'sGkey', 'sTraffic', 'sRt', 'sStatic', 'sPks', 'sPksRt', 'sPksStatic', 'sProxy', 'sProxyCustom', 'sTrains', 'sWeather', 'sDemo', 'sPartner'].map((id) => [id, $(id)]));
  function fill(cfg) {
    const idle = String(cfg.idleLogoutMinutes ?? 60);
    if (![...f.sIdle.options].some((o) => o.value === idle)) f.sIdle.add(new Option(`${idle} minut`, idle));
    f.sIdle.value = idle;
    f.sThr.value = cfg.threshold; f.sThrLbl.textContent = cfg.threshold; f.sRefresh.value = cfg.refresh; f.sRefreshLbl.textContent = cfg.refresh;
    f.sTiles.value = cfg.tiles; f.sGkey.value = cfg.gkey || ''; f.sTraffic.checked = cfg.traffic !== false;
    f.sRt.value = (cfg.rtUrls || []).join('\n'); f.sStatic.value = (cfg.staticUrls || []).join('\n');
    f.sPks.checked = cfg.pks !== false; f.sPksRt.value = (cfg.pksRtUrls || []).join('\n'); f.sPksStatic.value = (cfg.pksStaticUrls || []).join('\n');
    f.sProxy.value = cfg.proxy === 'custom' ? 'custom' : 'auto'; f.sProxyCustom.value = cfg.proxyCustom || '';
    f.sTrains.checked = cfg.trains !== false; f.sWeather.checked = cfg.weather !== false; f.sDemo.checked = !!cfg.demo; f.sPartner.checked = cfg.partner !== false;
    syncVisibility();
  }
  function read() {
    return {
      idleLogoutMinutes: +f.sIdle.value, threshold: +f.sThr.value, refresh: +f.sRefresh.value,
      tiles: f.sTiles.value, gkey: f.sGkey.value.trim(), traffic: f.sTraffic.checked,
      rtUrls: lines(f.sRt.value), staticUrls: lines(f.sStatic.value),
      pks: f.sPks.checked, pksRtUrls: lines(f.sPksRt.value), pksStaticUrls: lines(f.sPksStatic.value),
      proxy: f.sProxy.value, proxyCustom: f.sProxy.value === 'custom' ? f.sProxyCustom.value.trim() : '',
      trains: f.sTrains.checked, weather: f.sWeather.checked, demo: f.sDemo.checked, partner: f.sPartner.checked,
    };
  }
  // Serwer trzyma tylko to, co różni się od domyślnych: gdy domyślne się zmienią, wszyscy dostaną nowe.
  function onlyChanged(cfg) {
    const out = {};
    for (const [k, v] of Object.entries(cfg)) if (JSON.stringify(v) !== JSON.stringify(DEFAULTS[k])) out[k] = v;
    return out;
  }
  function syncVisibility() {
    f.gBox.style.display = f.sTiles.value === 'google' ? '' : 'none';
    f.sProxyCustom.style.display = f.sProxy.value === 'custom' ? '' : 'none';
  }
  f.sThr.addEventListener('input', () => { f.sThrLbl.textContent = f.sThr.value; });
  f.sRefresh.addEventListener('input', () => { f.sRefreshLbl.textContent = f.sRefresh.value; });
  f.sTiles.addEventListener('change', syncVisibility);
  f.sProxy.addEventListener('change', syncVisibility);
  function showMeta(shared) {
    $('stUpdated').textContent = shared.updatedAt ? when(shared.updatedAt) : 'domyślne';
    $('settingsMeta').textContent = shared.updatedAt ? `Ostatnia zmiana: ${when(shared.updatedAt)}${shared.updatedBy ? `, ${shared.updatedBy}` : ''}` : 'Obowiązują ustawienia domyślne.';
  }
  async function loadSettings() {
    try { const shared = await api('/api/settings'); fill({ ...DEFAULTS, ...shared.settings }); showMeta(shared); }
    catch (e) { message($('settingsMsg'), e.message, 'err'); fill(DEFAULTS); }
  }
  $('resetSettings').addEventListener('click', () => { fill(DEFAULTS); message($('settingsMsg'), 'Przywrócono domyślne w formularzu. Zapisz, aby obowiązywały wszystkich.', 'info'); });
  $('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cfg = read();
    if (cfg.proxy === 'custom' && !cfg.proxyCustom) { message($('settingsMsg'), 'Wpisz adres własnego pośrednika CORS albo wybierz „Automatycznie”.', 'err'); return; }
    const btn = $('saveSettings'); btn.disabled = true;
    try {
      const shared = await api('/api/settings', { method: 'PUT', body: JSON.stringify({ settings: onlyChanged(cfg) }) });
      fill({ ...DEFAULTS, ...shared.settings }); showMeta(shared);
      try { localStorage.setItem('voyage.shared', JSON.stringify(shared.settings)); } catch (err) {} // ta przeglądarka od razu
      message($('settingsMsg'), 'Zapisano. Ustawienia obowiązują teraz wszystkich użytkowników.', 'ok');
    } catch (err) { message($('settingsMsg'), err.message, 'err'); }
    finally { btn.disabled = false; }
  });

  /* ---------- użytkownicy ---------- */
  const USERS = { loaded: false, me: '', timer: null };
  function userRow(u) {
    const self = u.id === USERS.me;
    const locked = u.fromConfig || (self && u.isAdmin);
    const note = u.fromConfig ? '<span class="adm-badge">ADMIN_EMAILS</span>' : self ? '<span class="adm-badge">to Ty</span>' : '';
    return `<tr>
      <td><b>${esc(u.displayName || u.email)}</b> ${note}<div class="text-soft small">${esc(u.email)}</div></td>
      <td class="text-soft small">${day(u.createdAt)}</td>
      <td class="text-end"><div class="form-check form-switch d-inline-block m-0">
        <input class="form-check-input" type="checkbox" role="switch" data-user="${esc(u.id)}" ${u.isAdmin ? 'checked' : ''} ${locked ? 'disabled' : ''}
          aria-label="Administrator: ${esc(u.displayName || u.email)}" title="${u.fromConfig ? 'Ustawione w konfiguracji serwera (ADMIN_EMAILS)' : self ? 'Nie możesz odebrać uprawnień samemu sobie' : ''}">
      </div></td></tr>`;
  }
  async function loadUsers() {
    const q = $('userSearch').value.trim();
    try {
      const data = await api('/api/admin/users?q=' + encodeURIComponent(q));
      USERS.loaded = true; USERS.me = data.me;
      $('stUsers').textContent = data.total; $('stAdmins').textContent = data.admins; $('stRecent').textContent = data.recent;
      const meta = $('admMeta'); if (meta) { meta.textContent = `${data.total} ${data.total === 1 ? 'konto' : data.total % 10 >= 2 && data.total % 10 <= 4 && (data.total % 100 < 10 || data.total % 100 >= 20) ? 'konta' : 'kont'}${data.recent ? ` · ${data.recent} nowe w 30 dni` : ''}`; meta.hidden = false; }
      $('usersBody').innerHTML = data.users.length ? data.users.map(userRow).join('') : `<tr><td colspan="3" class="text-soft">${q ? 'Nikt nie pasuje do wyszukiwania.' : 'Brak użytkowników.'}</td></tr>`;
    } catch (e) { message($('usersMsg'), e.message, 'err'); $('usersBody').innerHTML = ''; }
  }
  $('userSearch').addEventListener('input', () => { clearTimeout(USERS.timer); USERS.timer = setTimeout(loadUsers, 300); });
  $('usersBody').addEventListener('change', async (e) => {
    const box = e.target.closest('[data-user]'); if (!box) return;
    box.disabled = true;
    try {
      const { user } = await api('/api/admin/users/' + encodeURIComponent(box.dataset.user), { method: 'PUT', body: JSON.stringify({ isAdmin: box.checked }) });
      message($('usersMsg'), user.isAdmin ? `${user.displayName || user.email} jest teraz administratorem.` : `${user.displayName || user.email} nie jest już administratorem.`, 'ok');
      loadUsers();
    } catch (err) { box.checked = !box.checked; message($('usersMsg'), err.message, 'err'); }
    finally { box.disabled = false; }
  });

  /* ---------- limit użytkowników ---------- */
  const zl = (n) => Number(n || 0).toLocaleString('pl-PL', { style: 'currency', currency: 'PLN' });
  function syncLimitInput() { $('ulCustom').hidden = $('ulPreset').value !== 'custom'; }
  function showLimit(state) {
    const limit = state.limit;
    const preset = [...$('ulPreset').options].some((o) => o.value === String(limit || 0)) ? String(limit || 0) : 'custom';
    $('ulPreset').value = preset; $('ulCustom').value = preset === 'custom' ? limit : ''; syncLimitInput();
    const share = limit ? Math.min(100, Math.round((state.count / limit) * 100)) : 0;
    $('ulBar').style.width = share + '%'; $('ulBar').className = share >= 90 ? 'hot' : '';
    $('ulNote').textContent = limit
      ? `${state.count} z ${limit} kont zajętych (${share}%).${state.count >= limit ? ' Limit osiągnięty: nowe osoby nie wejdą.' : ''}`
      : `${state.count} kont, bez limitu.`;
  }
  async function loadUserLimit() {
    try { showLimit(await api('/api/admin/user-limit')); } catch (e) { $('ulNote').textContent = e.message; }
  }
  $('ulPreset').addEventListener('change', syncLimitInput);
  $('ulSave').addEventListener('click', async () => {
    const v = $('ulPreset').value === 'custom' ? Number($('ulCustom').value) : Number($('ulPreset').value);
    $('ulSave').disabled = true;
    try { const state = await api('/api/admin/user-limit', { method: 'PUT', body: JSON.stringify({ limit: v || null }) }); showLimit(state); message($('usersMsg'), state.limit ? `Zapisano: najwyżej ${state.limit} kont.` : 'Zapisano: bez limitu kont.', 'ok'); }
    catch (e) { message($('usersMsg'), e.message, 'err'); }
    finally { $('ulSave').disabled = false; }
  });

  /* ---------- plany i płatności ---------- */
  const STATUS = { NEW: 'Nowa', PENDING: 'W toku', WAITING_FOR_CONFIRMATION: 'Czeka na potwierdzenie', COMPLETED: 'Opłacona', CANCELED: 'Anulowana' };
  function fillPricing(p) {
    $('prPromo').checked = !!p.promoFree; $('prPaid').checked = !p.promoFree; $('prPaypal').value = p.paypal || ''; $('prNote').value = p.promoNote || '';
    $('prMonthly').value = p.monthlyFee; $('prMonthlyTrips').value = p.monthlyTrips; $('prTrip').value = p.tripFee; $('prFree').value = p.freeTrips;
    $('pricingMeta').textContent = p.updatedAt ? `Ostatnia zmiana: ${when(p.updatedAt)}${p.updatedBy ? `, ${p.updatedBy}` : ''}` : 'Obowiązują ceny domyślne.';
    syncPromo();
  }
  // Wsparcie albo abonament, nigdy oba naraz: jeden wybór (promoFree) włącza jedno i wyłącza drugie.
  let payuReady = null;
  function syncPromo() {
    const support = $('prPromo').checked;
    $('prSupportBox').hidden = !support;
    $('prPayuWarn').hidden = support || payuReady !== false;
    for (const id of ['prMonthly', 'prMonthlyTrips', 'prTrip', 'prFree']) $(id).disabled = support;
  }
  $('prPromo').addEventListener('change', syncPromo); $('prPaid').addEventListener('change', syncPromo);
  function fillPayu(st) {
    payuReady = !!st.configured; syncPromo();
    $('puMode').value = st.mode || 'sandbox'; $('puPos').value = st.posId || ''; $('puClient').value = st.clientId || '';
    $('puSecret').value = ''; $('puSecond').value = '';
    $('puSecret').placeholder = st.hasClientSecret ? 'zapisany - wklej nowy, aby zastąpić' : 'wklej client_secret';
    $('puSecond').placeholder = st.hasSecondKey ? 'zapisany - wklej nowy, aby zastąpić' : 'wklej drugi klucz';
    $('payuState').innerHTML = st.configured
      ? `<span class="adm-badge ok">włączone</span> Płatności działają${st.sandbox ? ' w <b>sandboxie</b> (karty testowe PayU)' : ' na <b>produkcji</b>'}.`
      : '<span class="adm-badge">wyłączone</span> Uzupełnij wszystkie cztery pola, aby włączyć płatności.';
    $('puNotify').textContent = location.origin + '/api/payu/notify';
  }
  function paymentRow(p) {
    const what = p.kind === 'subscription' ? 'Abonament (miesiąc)' : 'Jedna podróż';
    return `<tr><td class="small">${when(p.createdAt)}</td><td><b>${esc(p.name || p.email || '-')}</b><div class="text-soft small">${esc(p.email || '')}</div></td>
      <td class="small">${what}</td><td class="text-end">${zl(p.amount)}</td>
      <td><span class="adm-badge ${p.status === 'COMPLETED' ? 'ok' : p.status === 'CANCELED' ? 'bad' : ''}">${STATUS[p.status] || esc(p.status)}</span>${p.orderId ? `<div class="text-soft small" title="Zamówienie w PayU">${esc(p.orderId)}</div>` : ''}</td></tr>`;
  }
  async function loadPlans() {
    try { fillPricing((await api('/api/admin/pricing')).pricing); } catch (e) { message($('plansMsg'), e.message, 'err'); }
    try { fillPayu(await api('/api/admin/payu')); } catch (e) { $('payuState').textContent = e.message; }
    try {
      const { payments, totals } = await api('/api/admin/payments');
      $('pmPaid').textContent = totals.paid; $('pmTotal').textContent = zl(totals.total); $('pmLast30').textContent = zl(totals.last30); $('pmSubs').textContent = totals.subscribers;
      $('paymentsBody').innerHTML = payments.length ? payments.map(paymentRow).join('') : '<tr><td colspan="5" class="text-soft">Nikt jeszcze nie płacił.</td></tr>';
    } catch (e) { $('paymentsBody').innerHTML = `<tr><td colspan="5" class="text-soft">${esc(e.message)}</td></tr>`; }
  }
  $('pricingForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pricing = { promoFree: $('prPromo').checked, promoNote: $('prNote').value.trim(), paypal: $('prPaypal').value.trim(), monthlyFee: Number($('prMonthly').value), monthlyTrips: Number($('prMonthlyTrips').value), tripFee: Number($('prTrip').value), freeTrips: Number($('prFree').value) };
    $('pricingSave').disabled = true;
    try { fillPricing((await api('/api/admin/pricing', { method: 'PUT', body: JSON.stringify({ pricing }) })).pricing); message($('plansMsg'), pricing.promoFree ? 'Zapisano. Wszystko jest za darmo, wsparcie włączone, abonament wyłączony.' : 'Zapisano. Nowe podróże są płatne według tych cen, wsparcie wyłączone.', 'ok'); }
    catch (err) { message($('plansMsg'), err.message, 'err'); }
    finally { $('pricingSave').disabled = false; }
  });
  $('payuForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { mode: $('puMode').value, posId: $('puPos').value.trim(), clientId: $('puClient').value.trim(), clientSecret: $('puSecret').value.trim(), secondKey: $('puSecond').value.trim() };
    $('payuSave').disabled = true;
    try { fillPayu(await api('/api/admin/payu', { method: 'PUT', body: JSON.stringify(body) })); message($('plansMsg'), 'Zapisano ustawienia PayU.', 'ok'); }
    catch (err) { message($('plansMsg'), err.message, 'err'); }
    finally { $('payuSave').disabled = false; }
  });

  /* ---------- AI: połączenie z modelem ---------- */
  const LLM_FIELDS = {
    auto: { help: 'Voyage używa ustawień aplikacji w Azure (VOYAGE_* lub TIDY_*, tak jak Podavo Clean). Wybierz dostawcę, aby ustawić model tutaj.' },
    foundry: { endpoint: 'Zasób Foundry (nazwa) albo adres https://…services.ai.azure.com/anthropic/', model: 'Wdrożenie Claude (domyślnie claude-opus-5-5)', key: true, clear: true, help: 'Bez klucza aplikacja łączy się tożsamością zarządzaną (rola „Cognitive Services User” na zasobie Foundry). Rozliczane w subskrypcji Azure.' },
    'azure-openai': { endpoint: 'Adres zasobu, np. https://moj-zasob.openai.azure.com', model: 'Nazwa wdrożenia', key: true, clear: true, help: 'Bez klucza aplikacja łączy się tożsamością zarządzaną (rola „Cognitive Services OpenAI User”).' },
    openai: { endpoint: 'Adres API (opcjonalnie, domyślnie https://api.openai.com/v1)', model: 'Model, np. gpt-5', key: true, help: 'Klucz z platform.openai.com → API keys.' },
    claude: { model: 'Model (domyślnie claude-opus-5-5)', key: true, help: 'Klucz z console.anthropic.com → API keys.' },
    off: { help: 'Funkcje AI są ukryte dla wszystkich, reszta aplikacji działa jak zwykle.' },
  };
  let llmHasKey = false;
  function syncLlm() {
    const cfg = LLM_FIELDS[$('llmProvider').value] || LLM_FIELDS.auto;
    document.querySelector('[data-llm="endpoint"]').hidden = !cfg.endpoint; $('llmEndpointLbl').textContent = cfg.endpoint || '';
    document.querySelector('[data-llm="model"]').hidden = !cfg.model; $('llmModelLbl').textContent = cfg.model || '';
    document.querySelector('[data-llm="key"]').hidden = !cfg.key;
    $('llmKeyClearBox').hidden = !(cfg.clear && llmHasKey);
    document.querySelectorAll('[data-llm="tune"]').forEach((el) => { el.hidden = ['auto', 'off'].includes($('llmProvider').value); });
    $('llmKey').placeholder = llmHasKey ? 'zapisany - wklej nowy, aby zastąpić' : 'wklej klucz';
    $('llmHelp').textContent = cfg.help || '';
  }
  function fillLlm({ llm, active }) {
    llmHasKey = !!llm.hasApiKey;
    $('llmProvider').value = llm.provider; $('llmEndpoint').value = llm.endpoint || ''; $('llmModel').value = llm.model || '';
    $('llmKey').value = ''; $('llmKeyClear').checked = false; $('llmEffort').value = llm.effort || 'low'; $('llmTimeout').value = llm.timeoutSec || 60;
    $('llmActive').textContent = active.provider === 'none' ? 'nic (AI wyłączone)' : `${active.label}${active.model ? ` · ${active.model}` : ''}`;
    $('llmMeta').textContent = llm.updatedAt ? `Ostatnia zmiana: ${when(llm.updatedAt)}${llm.updatedBy ? `, ${llm.updatedBy}` : ''}` : '';
    syncLlm();
  }
  async function loadLlm() { try { fillLlm(await api('/api/admin/llm')); } catch (e) { message($('llmMsg'), e.message, 'err'); } }
  $('llmProvider').addEventListener('change', syncLlm);
  $('llmForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { provider: $('llmProvider').value, endpoint: $('llmEndpoint').value.trim(), model: $('llmModel').value.trim(), apiKey: $('llmKey').value.trim(), apiKeyClear: $('llmKeyClear').checked, effort: $('llmEffort').value, timeoutSec: Number($('llmTimeout').value) || 60 };
    $('llmSave').disabled = true;
    try { fillLlm(await api('/api/admin/llm', { method: 'PUT', body: JSON.stringify(body) })); message($('llmMsg'), 'Zapisano. Wszystkie instancje aplikacji użyją tego modelu w ciągu minuty.', 'ok'); }
    catch (err) { message($('llmMsg'), err.message, 'err'); }
    finally { $('llmSave').disabled = false; }
  });
  $('llmTest').addEventListener('click', async () => {
    $('llmTest').disabled = true; message($('llmMsg'), 'Sprawdzam zapisane połączenie…', 'info');
    try {
      const r = await api('/api/admin/llm/test', { method: 'POST', body: '{}' });
      message($('llmMsg'), r.ok ? `Działa: ${r.provider} · ${r.model}, odpowiedź w ${(r.ms / 1000).toFixed(1)} s.` : `Nie działa (${r.provider} · ${r.model}): ${r.error || 'zła odpowiedź'}`, r.ok ? 'ok' : 'err');
    } catch (err) { message($('llmMsg'), err.message, 'err'); }
    finally { $('llmTest').disabled = false; }
  });

  /* ---------- agenci AI (jak w Podavo Clean: nazwa, włącznik, limity, instrukcje, sprawdzenie) ---------- */
  const STEP_HINT = {
    config: 'Brak konfiguracji: ustaw model w „Połączenie z modelem” powyżej i zapisz.',
    off: 'Agent jest wyłączony.',
    auth: 'Brak dostępu do modelu: sprawdź klucz API albo rolę tożsamości zarządzanej („Cognitive Services User”) na zasobie. Dla agenta Foundry: rola „Azure AI User” na projekcie albo FOUNDRY_TENANT_ID/CLIENT_ID/CLIENT_SECRET jak w Clean.',
    http: 'Dostawca modelu odpowiedział błędem: sprawdź adres i nazwę modelu lub wdrożenia (wielkość liter). Dla agenta Foundry: nazwę i wersję agenta w projekcie.',
    timeout: 'Agent nie odpowiedział w czasie: zwiększ jego limit czasu albo wybierz szybszy model lub niższą staranność.',
    refused: 'Model odmówił odpowiedzi lub zadziałał filtr treści. Sprawdź dodatkowe instrukcje agenta.',
    format: 'Model nie odpowiedział poprawnym JSON. Spróbuj innego modelu (Claude lub GPT z obsługą JSON schema).',
    contract: 'Agent odpowiada, ale bez treści, której potrzebuje aplikacja. Sprawdź dodatkowe instrukcje agenta.',
    other: 'Zobacz komunikat powyżej i logi aplikacji.',
  };
  const secs = (ms) => (ms / 1000).toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' s';
  function agentCard(a) {
    const st = a.stats;
    return `<div class="adm-agent" data-agent="${esc(a.key)}">
      <div class="adm-agent-head">
        <div><h3 class="adm-h3 m-0">${esc(a.title)}</h3><p class="text-soft small mb-0">${esc(a.what)}</p></div>
        <div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" id="ag-on-${a.key}" data-f="enabled" ${a.enabled ? 'checked' : ''}><label class="form-check-label small" for="ag-on-${a.key}">${a.enabled ? 'Włączony' : 'Wyłączony'}</label></div>
      </div>
      <div class="row g-2 mt-1">
        <div class="col-sm-8"><label class="form-label small" for="ag-name-${a.key}">Nazwa agenta (widzą ją podróżni)</label><input class="form-control" id="ag-name-${a.key}" data-f="name" maxlength="40" value="${esc(a.name)}" placeholder="${esc(a.defaultName)}"></div>
        <div class="col-sm-4"><label class="form-label small" for="ag-t-${a.key}">Limit czasu (s)</label><input class="form-control" id="ag-t-${a.key}" data-f="timeoutSec" type="number" min="10" max="300" step="5" value="${a.timeoutSec}"></div>
        <div class="col-sm-6"><label class="form-label small" for="ag-fa-${a.key}">Agent Foundry (nazwa, opcjonalnie)</label><input class="form-control" id="ag-fa-${a.key}" data-f="foundryAgent" maxlength="63" value="${esc(a.foundryAgent || '')}" placeholder="pusto = model z „Połączenie z modelem”" autocomplete="off" spellcheck="false"></div>
        <div class="col-sm-3"><label class="form-label small" for="ag-mt-${a.key}">Limit tokenów odpowiedzi</label><input class="form-control" id="ag-mt-${a.key}" data-f="maxOutputTokens" type="number" min="0" max="64000" step="100" value="${a.maxOutputTokens || ''}" placeholder="${a.key === 'agent' ? 'wg dni: ≤3 → 5000, więcej → 8000' : 'bez limitu'}"></div>
        <div class="col-sm-3"><label class="form-label small" for="ag-fv-${a.key}">Wersja agenta</label><input class="form-control" id="ag-fv-${a.key}" data-f="foundryVersion" inputmode="numeric" maxlength="6" value="${esc(a.foundryVersion || '')}" placeholder="najnowsza"></div>
        <p class="col-12 small text-soft mb-0">${a.via === 'foundry' ? `<i class="fa-solid fa-cloud" aria-hidden="true"></i> Odpowiada agent Foundry <b>${a.sharedAgent ? esc(a.sharedAgent) : `${esc(a.foundryAgent)}${a.foundryVersion ? ` v${esc(a.foundryVersion)}` : ''}`}</b>${a.sharedFrom ? ` (z karty „${esc(a.sharedFrom)}”, bo model w „Połączenie z modelem” nie jest ustawiony)` : ''}${a.key === 'agent' ? '. Aplikacja najpierw sama zbiera atrakcje, miejsca i pogodę i podaje je agentowi, a kolejność i godziny przystanków liczy sama (agent z Foundry nie wywołuje narzędzi aplikacji).' : '.'}` : a.foundryAgent ? '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Agent Foundry jest wpisany, ale brak adresu projektu - odpowiada model.' : 'Odpowiada model z „Połączenie z modelem”.'}</p>
        <div class="col-12"><label class="form-label small" for="ag-i-${a.key}">Dodatkowe instrukcje (opcjonalnie)</label><textarea class="form-control" id="ag-i-${a.key}" data-f="instructions" rows="2" maxlength="1000" placeholder="np. Proponuj też miejsca mniej znane turystom. Odpowiadaj krótko.">${esc(a.instructions)}</textarea></div>
      </div>
      <p class="small text-soft mt-2 mb-1">Od ${when(AG.since)}: ${st.calls} wywołań, ${st.ok} udanych, ${st.errors} błędów${st.avgMs !== null ? `, średnio ${secs(st.avgMs)}` : ''}${st.lastAt ? `, ostatnio ${when(st.lastAt)}` : ''}.</p>
      ${a.lastError ? `<div class="adm-msg err small mb-2"><b>Ostatni błąd (${when(a.lastError.at)}):</b> ${esc(a.lastError.message)}</div>` : ''}
      <button type="button" class="btn-ghost" data-agent-test="${esc(a.key)}"><i class="fa-solid fa-plug" aria-hidden="true"></i> Sprawdź agenta</button>
      <div class="adm-agent-result" role="status" aria-live="polite"></div>
    </div>`;
  }
  const AG = { since: null };
  function fillAgents(r) {
    AG.since = r.since;
    $('agentsList').innerHTML = r.agents.map(agentCard).join('');
    if (r.model) $('agentsModel').textContent = r.model.enabled ? `Model: ${r.model.label} · ${r.model.model}.` : r.agents.some((a) => a.via === 'foundry') ? 'Model nie jest ustawiony - karty bez własnego agenta Foundry korzystają z agenta Foundry z innej karty.' : 'Model nie jest ustawiony - agenci nie działają.';
    if (r.foundry) {
      const f = r.foundry;
      $('fdEndpoint').value = f.fromPanel ? f.endpoint : ''; $('fdEndpoint').placeholder = !f.fromPanel && f.endpoint ? f.endpoint : 'https://zasob.services.ai.azure.com/api/projects/projekt';
      $('fdKey').value = ''; $('fdKeyClear').checked = false; $('fdKey').placeholder = f.hasPanelKey ? 'zapisany (wklej nowy, aby zastąpić)' : 'bez klucza';
      const authTxt = { 'service-principal': 'jednostka usługi (FOUNDRY_TENANT_ID, FOUNDRY_CLIENT_ID, FOUNDRY_CLIENT_SECRET), jak w Clean', 'api-key': 'klucz API', 'managed-identity': 'tożsamość zarządzana aplikacji (potrzebuje roli „Azure AI User” na projekcie)' }[f.auth] || f.auth;
      $('fdStatus').textContent = f.endpoint ? `Projekt: ${f.endpoint}${f.fromPanel ? '' : ' (ze zmiennej środowiskowej)'}. Logowanie: ${authTxt}.` : 'Projekt Foundry nie jest ustawiony - agenci używają modelu z „Połączenie z modelem”.';
    }
    $('agentsMeta').textContent = r.updatedAt ? `Ostatnia zmiana: ${when(r.updatedAt)}${r.updatedBy ? `, ${r.updatedBy}` : ''}` : 'Obowiązują ustawienia domyślne.';
  }
  async function loadAgents() { try { fillAgents(await api('/api/admin/ai-agents')); } catch (e) { $('agentsList').innerHTML = `<div class="adm-msg err">${esc(e.message)}</div>`; } }
  function readAgents() {
    const out = {};
    document.querySelectorAll('.adm-agent[data-agent]').forEach((card) => {
      const v = (f) => card.querySelector(`[data-f="${f}"]`);
      out[card.dataset.agent] = { enabled: v('enabled').checked, name: v('name').value.trim(), timeoutSec: Number(v('timeoutSec').value) || undefined, instructions: v('instructions').value, foundryAgent: v('foundryAgent').value.trim(), foundryVersion: v('foundryVersion').value.trim(), maxOutputTokens: v('maxOutputTokens').value.trim() };
    });
    return out;
  }
  const saveAgents = () => api('/api/admin/ai-agents', { method: 'PUT', body: JSON.stringify({ agents: readAgents(), foundry: { endpoint: $('fdEndpoint').value.trim(), apiKey: $('fdKey').value.trim(), apiKeyClear: $('fdKeyClear').checked } }) });
  $('agentsList').addEventListener('change', (e) => { if (e.target.matches('[data-f="enabled"]')) e.target.nextElementSibling.textContent = e.target.checked ? 'Włączony' : 'Wyłączony'; });
  $('agentsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('agentsSave').disabled = true;
    try { await saveAgents(); await loadAgents(); message($('agentsMsg'), 'Zapisano. Agenci działają z nowymi ustawieniami w ciągu minuty.', 'ok'); }
    catch (err) { message($('agentsMsg'), err.message, 'err'); }
    finally { $('agentsSave').disabled = false; }
  });
  $('agentsList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-agent-test]'); if (!btn) return;
    const out = btn.nextElementSibling;
    btn.disabled = true; out.className = 'adm-agent-result'; out.textContent = btn.dataset.agentTest === 'agent' ? 'Sprawdzam… agent korzysta z narzędzi, to może potrwać do 2 minut.' : 'Sprawdzam…';
    try {
      // The check runs with what is saved: save the form first, so what is typed is what is checked.
      await saveAgents();
      const r = await api('/api/admin/ai-agents/test', { method: 'POST', body: JSON.stringify({ agent: btn.dataset.agentTest }) });
      out.className = `adm-agent-result ${r.ok ? 'ok' : 'bad'}`;
      out.innerHTML = `<p class="mb-1"><i class="fa-solid ${r.ok ? 'fa-circle-check' : 'fa-circle-xmark'}" aria-hidden="true"></i> <b>${r.ok ? 'Działa' : 'Nie działa'}</b> · ${secs(r.ms)} - ${esc(r.message)}</p>${!r.ok && r.step ? `<p class="small mb-0">${esc(STEP_HINT[r.step] || STEP_HINT.other)}</p>` : ''}`;
    } catch (err) { out.className = 'adm-agent-result bad'; out.textContent = err.message; }
    finally { btn.disabled = false; }
  });

  /* ---------- infrastruktura ---------- */
  const pctTxt = (v) => (v === null || v === undefined ? '-' : `${Math.round(v)}%`);
  function bars(points, unit = '') {
    if (!points?.length) return '<p class="text-soft small">Brak danych.</p>';
    const top = Math.max(1, ...points.map((p) => p.value));
    return `<div class="adm-bars" role="img" aria-label="Wykres godzinowy">${points.map((p) => `<span style="height:${Math.max(2, Math.round((p.value / top) * 100))}%" title="${new Date(p.at).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}: ${Math.round(p.value * 10) / 10}${unit}"></span>`).join('')}</div>`;
  }
  const tile = (label, value, sub = '') => `<div class="adm-stat"><span class="lbl">${label}</span><b>${value}</b>${sub ? `<span class="text-soft small">${sub}</span>` : ''}</div>`;
  function renderInfra(r) {
    const out = [];
    out.push(`<ul class="adm-advice">${r.advice.map((a) => `<li class="${a.level}"><i class="fa-solid ${a.level === 'warn' ? 'fa-triangle-exclamation' : a.level === 'info' ? 'fa-circle-info' : 'fa-circle-check'}" aria-hidden="true"></i> ${esc(a.text)}</li>`).join('')}</ul>`);
    if (r.azureError) out.push(`<div class="adm-msg err">${esc(r.azureError)}</div>`);
    if (r.plan) out.push(`<h3 class="adm-h3">Plan App Service · ${esc(r.plan.name || '')} (${esc(r.plan.sku)}, ${esc(r.plan.tier)}, instancje: ${r.plan.workers})</h3>
      <div class="adm-stats">${tile('Procesor średnio', pctTxt(r.plan.cpuAvg))}${tile('Procesor szczyt', pctTxt(r.plan.cpuMax))}${tile('Pamięć średnio', pctTxt(r.plan.memAvg))}${tile('Pamięć szczyt', pctTxt(r.plan.memMax))}</div>
      <p class="small text-soft mb-1">Procesor, co godzinę</p>${bars(r.plan.cpu, '%')}`);
    if (r.app) out.push(`<h3 class="adm-h3">Aplikacja · ${esc(r.resources.app)} (${esc(r.app.state)})</h3>
      <div class="adm-stats">${tile('Żądania (24 h)', r.app.requests.toLocaleString('pl-PL'))}${tile('Błędy 5xx', r.app.errors5xx)}${tile('Średni czas odpowiedzi', r.app.responseAvgMs === null ? '-' : r.app.responseAvgMs + ' ms')}${tile('Ten proces', r.process.rssMb + ' MB', `działa ${Math.round(r.process.uptimeSec / 3600)} h · ${esc(r.process.node)}`)}</div>
      <p class="small text-soft mb-1">Żądania, co godzinę</p>${bars(r.app.requestsHourly)}`);
    if (r.database) out.push(`<h3 class="adm-h3">Baza Azure SQL · ${esc(r.database.name || '')}</h3>
      <div class="adm-stats">${tile('Stan', esc(r.database.status))}${tile('Warstwa', esc(r.database.sku), r.database.freeLimit ? 'darmowy limit' : '')}${tile('Procesor szczyt', pctTxt(r.database.cpuMax), `średnio ${pctTxt(r.database.cpuAvg)}`)}${tile('Miejsce', pctTxt(r.database.storagePct))}</div>`);
    if (!r.app && r.process) out.push(`<h3 class="adm-h3">Ten proces</h3><div class="adm-stats">${tile('Pamięć', r.process.rssMb + ' MB')}${tile('Sterta', r.process.heapMb + ' MB')}${tile('Działa', Math.round(r.process.uptimeSec / 3600) + ' h')}${tile('Node', esc(r.process.node))}</div>`);
    const days = r.visitors.days;
    out.push(`<h3 class="adm-h3">Odwiedziny (liczone przez aplikację od ${when(r.visitors.since)})</h3>` + (days.length
      ? `<div class="table-responsive"><table class="table adm-table"><thead><tr><th>Dzień</th><th class="text-end">Odwiedzający</th><th class="text-end">Zalogowani</th></tr></thead><tbody>${days.map((d) => `<tr><td>${day(d.day)}</td><td class="text-end">${d.visitors}</td><td class="text-end">${d.signedIn}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="text-soft small">Jeszcze nikt nie odwiedził strony od uruchomienia aplikacji.</p>'));
    out.push(`<p class="text-soft small mb-0">Stan z ${when(r.at)}. Metryki Azure odświeżają się co 5 minut. Liczniki odwiedzin są w pamięci tej instancji i zerują się przy restarcie.</p>`);
    $('infraBody').innerHTML = out.join('');
  }
  async function loadInfra() {
    $('infraReload').disabled = true;
    try { renderInfra(await api('/api/admin/infra')); } catch (e) { $('infraBody').innerHTML = `<div class="adm-msg err">${esc(e.message)}</div>`; }
    finally { $('infraReload').disabled = false; }
  }
  $('infraReload').addEventListener('click', loadInfra);

  /* ---------- Wydajność: test obciążenia z przeglądarki (src/perf-test.js), jak w Podavo Clean ---------- */
  const PERF_PROFILE = { smoke: 'Szybki', standard: 'Standard', stress: 'Obciążenie', custom: 'Własny' };
  const PERF_HINT = { smoke: 'Sprawdzenie, czy wszystko odpowiada.', standard: 'Typowy ruch w ciągu dnia.', stress: 'Szczyt: gdzie zaczynają rosnąć czasy odpowiedzi.', custom: 'Własna liczba użytkowników i czas.' };
  const PERF_TARGET = {
    local: { title: 'podavo.voyage - serwer', text: 'Aplikacja i baza danych, bez internetu. Najczystszy pomiar kodu i bazy.' },
    public: { title: 'podavo.voyage - przez internet', text: 'Jak użytkownik: przez publiczny adres (Azure, HTTPS).' },
  };
  const PERF_VERDICT = { ok: ['ok', 'Dobrze'], warn: ['warn', 'Do obserwacji'], bad: ['bad', 'Źle'], pending: ['warn', 'Trwa'] };
  const PERF_STATUS = { running: 'trwa', done: 'zakończony', stopped: 'zatrzymany', failed: 'błąd' };
  const msTxt = (n) => (n >= 1000 ? `${(n / 1000).toLocaleString('pl-PL', { maximumFractionDigits: 2 })} s` : `${n} ms`);
  const pctOf = (a, b) => (b ? `${((a / b) * 100).toLocaleString('pl-PL', { maximumFractionDigits: 1 })}%` : '0%');
  const whenShort = (iso) => new Date(iso).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const nf = (n) => Number(n || 0).toLocaleString('pl-PL');
  const pill = (v) => `<span class="perf-pill ${PERF_VERDICT[v][0]}">${PERF_VERDICT[v][1]}</span>`;
  const PERF = { info: null, target: 'local', profile: 'smoke', timer: 0, busy: false };
  function stopPerfPolling() { clearInterval(PERF.timer); PERF.timer = 0; }
  async function loadPerf() {
    try {
      PERF.info = await api('/api/admin/perf');
      renderPerf();
    } catch (e) { message($('perfMsg'), e.message, 'err'); }
    const running = PERF.info?.current?.status === 'running';
    // While a test runs, the numbers refresh every 2 s.
    if (running && !PERF.timer) PERF.timer = setInterval(loadPerf, 2000);
    if (!running) stopPerfPolling();
  }
  function choice(name, value, on, title, text, disabled = false) {
    return `<label class="perf-choice${on ? ' is-on' : ''}${disabled ? ' is-off' : ''}"><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}><strong>${esc(title)}</strong><small>${esc(text)}</small></label>`;
  }
  function renderPerf() {
    const info = PERF.info; if (!info) return;
    const running = info.current?.status === 'running';
    $('perfTargets').innerHTML = '<legend>Co testujemy</legend>' + Object.keys(PERF_TARGET).map((t) => choice('perf-target', t, PERF.target === t, PERF_TARGET[t].title, info.targets[t] ? PERF_TARGET[t].text : 'Niedostępne: ustaw APP_BASE_URL (https).', !info.targets[t])).join('');
    $('perfProfiles').innerHTML = '<legend>Obciążenie</legend>' + [...Object.keys(info.profiles), 'custom'].map((p) => { const s = info.profiles[p]; return choice('perf-profile', p, PERF.profile === p, PERF_PROFILE[p] || p, s ? `${s.users} użytk. · ${s.seconds} s` : PERF_HINT.custom); }).join('');
    for (const fs of [$('perfTargets'), $('perfProfiles')]) fs.disabled = running || PERF.busy;
    $('perfCustom').hidden = PERF.profile !== 'custom';
    const shape = info.profiles[PERF.profile];
    $('perfHint').textContent = shape ? `${PERF_HINT[PERF.profile]} Rozruch ${shape.rampSeconds} s, przerwa między żądaniami ok. ${shape.thinkMs} ms.` : '';
    $('perfStart').hidden = running; $('perfStop').hidden = !running; $('perfStart').disabled = PERF.busy;
    renderPerfRun(info.current);
    $('perfHistory').innerHTML = !info.history.length ? '<p class="text-soft small">Jeszcze nie było testów.</p>'
      : `<div class="table-responsive"><table class="table adm-table perf-table"><thead><tr><th>Kiedy</th><th>Co</th><th>Obciążenie</th><th class="num">Żądania</th><th class="num">Na sekundę</th><th class="num">p95</th><th class="num">Błędy</th><th class="num">CPU</th><th>Wynik</th></tr></thead><tbody>${info.history.map((h) => `<tr><td>${esc(whenShort(h.startedAt))}<small>${esc(h.by || '')}</small></td><td>${esc(PERF_TARGET[h.target]?.title || h.target)}</td><td>${esc(PERF_PROFILE[h.profile] || h.profile)} · ${h.users} × ${h.seconds} s</td><td class="num">${nf(h.requests)}</td><td class="num">${nf(h.rps)}</td><td class="num">${msTxt(h.p95)}</td><td class="num">${pctOf(h.errors, h.requests)}</td><td class="num">${h.cpu !== undefined ? `${h.cpu}%` : '-'}</td><td>${pill(h.verdict)}${h.status !== 'done' ? `<small>${PERF_STATUS[h.status] || h.status}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function perfChart(run) {
    const pts = run.timeline || []; if (pts.length < 2) return '';
    const W = 640, H = 140, P = 24, maxReq = Math.max(1, ...pts.map((p) => p.requests)), maxP95 = Math.max(1, ...pts.map((p) => p.p95)), bw = (W - P * 2) / pts.length, x = (i) => P + i * bw;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${(x(i) + bw / 2).toFixed(1)},${(H - P - (p.p95 / maxP95) * (H - P * 2)).toFixed(1)}`).join(' ');
    const bars = pts.map((p, i) => { const h = (p.requests / maxReq) * (H - P * 2), eh = (p.errors / maxReq) * (H - P * 2); return `<rect x="${x(i) + 1}" y="${H - P - h}" width="${Math.max(1, bw - 2)}" height="${h}" class="perf-bar" rx="2"/>${p.errors ? `<rect x="${x(i) + 1}" y="${H - P - eh}" width="${Math.max(1, bw - 2)}" height="${eh}" class="perf-err"/>` : ''}`; }).join('');
    return `<figure class="perf-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Przebieg testu: do ${maxReq} żądań na 5 s, p95 do ${msTxt(maxP95)}">${bars}<path d="${line}" class="perf-line"/><text x="${P}" y="14" class="perf-lbl">${maxReq} żądań / 5 s</text><text x="${W - P}" y="14" text-anchor="end" class="perf-lbl perf-lbl-line">p95 do ${msTxt(maxP95)}</text><text x="${P}" y="${H - 6}" class="perf-lbl">0 s</text><text x="${W - P}" y="${H - 6}" text-anchor="end" class="perf-lbl">${pts.at(-1).t} s</text></svg><figcaption class="small text-soft">Słupki: żądania co 5 s (czerwone - błędy). Linia: 95% odpowiedzi w tym czasie.</figcaption></figure>`;
  }
  function renderPerfRun(run) {
    const box = $('perfRun'); box.hidden = !run; if (!run) return;
    const live = run.status === 'running', progress = Math.min(100, (run.elapsedMs / (run.options.seconds * 1000)) * 100);
    box.innerHTML = `<h2 class="adm-h2 perf-title"><i class="fa-solid fa-chart-line" aria-hidden="true"></i> ${live ? 'Test trwa' : 'Ostatni test'} ${pill(run.verdict)}</h2>
      <p class="small text-soft">${esc(PERF_TARGET[run.options.target]?.title || run.options.target)} · ${esc(PERF_PROFILE[run.options.profile] || run.options.profile)} · ${run.options.users} użytk. × ${run.options.seconds} s · ${esc(whenShort(run.startedAt))} · ${esc(run.by || '')} · ${PERF_STATUS[run.status]}</p>
      ${live ? `<div class="perf-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress)}" aria-label="Postęp testu"><span style="width:${progress}%"></span></div>` : ''}
      ${run.note ? `<div class="adm-msg info"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(run.note)}</div>` : ''}
      <div class="adm-stats perf-kpis">${tile('Żądania', nf(run.requests))}${tile('Na sekundę', nf(run.rps))}${tile('95% odpowiedzi w', msTxt(run.p95), `mediana ${msTxt(run.p50)} · 99%: ${msTxt(run.p99)}`)}${tile('Błędy', `<span class="${run.errors ? 'perf-bad' : ''}">${pctOf(run.errors, run.requests)}</span>`, `${nf(run.errors)} żądań`)}</div>
      ${run.server ? `<p class="small perf-server">Serwer: CPU procesu <b>${run.server.cpuPercent}%</b> · opóźnienie pętli zdarzeń p99 <b>${run.server.loopP99Ms} ms</b> (max ${run.server.loopMaxMs} ms) · pamięć ${run.server.rssMb} MB${run.options.target === 'local' ? '<span class="text-soft"> - generator ruchu działa na tym samym serwerze, więc CPU obejmuje też jego pracę.</span>' : ''}</p>` : ''}
      ${perfChart(run)}
      <div class="table-responsive"><table class="table adm-table perf-table"><thead><tr><th>Adres</th><th class="num">Żądania</th><th class="num">Średnio</th><th class="num">Mediana</th><th class="num">95%</th><th class="num">99%</th><th class="num">Max</th><th class="num">Błędy</th><th>Kody</th></tr></thead><tbody>${run.endpoints.map((e) => `<tr><td>${esc(e.label)}</td><td class="num">${nf(e.count)}</td><td class="num">${msTxt(e.avg)}</td><td class="num">${msTxt(e.p50)}</td><td class="num">${msTxt(e.p95)}</td><td class="num">${msTxt(e.p99)}</td><td class="num">${msTxt(e.max)}</td><td class="num">${e.errors ? `<span class="perf-bad">${e.errors}</span>` : '<i class="fa-solid fa-check perf-ok" aria-label="brak"></i>'}</td><td class="small">${esc(Object.entries(e.codes).map(([c, n]) => `${c}×${n}`).join(' · '))}</td></tr>`).join('')}</tbody></table></div>`;
  }
  $('tab-perf').addEventListener('change', (e) => {
    if (e.target.name === 'perf-target') PERF.target = e.target.value;
    if (e.target.name === 'perf-profile') PERF.profile = e.target.value;
    if (e.target.name === 'perf-target' || e.target.name === 'perf-profile') renderPerf();
  });
  $('perfStart').addEventListener('click', async () => {
    const info = PERF.info; if (!info) return;
    const custom = Object.fromEntries([...document.querySelectorAll('[data-perf]')].map((i) => [i.dataset.perf, +i.value]));
    const shape = PERF.profile === 'custom' ? custom : info.profiles[PERF.profile];
    const ok = await confirmDialog({
      title: 'Uruchomić test wydajności?',
      text: `${PERF_TARGET[PERF.target].title}: ${shape.users} równoczesnych użytkowników przez ${shape.seconds} s. Test tylko czyta dane, ale obciążenie jest prawdziwe - prawdziwi użytkownicy mogą odczuć spowolnienie. Najlepiej poza godzinami szczytu.`,
      confirmLabel: 'Uruchom test',
    });
    if (!ok) return;
    PERF.busy = true; message($('perfMsg'), ''); renderPerf();
    try {
      await api('/api/admin/perf/start', { method: 'POST', body: JSON.stringify({ target: PERF.target, profile: PERF.profile, ...(PERF.profile === 'custom' ? custom : {}) }) });
    } catch (e) { message($('perfMsg'), e.message, 'err'); }
    PERF.busy = false;
    loadPerf();
  });
  $('perfStop').addEventListener('click', async () => {
    try { await api('/api/admin/perf/stop', { method: 'POST', body: '{}' }); } catch (e) { message($('perfMsg'), e.message, 'err'); }
    loadPerf();
  });

  /* ---------- klucz PKP PLK (zapisanego klucza serwer nigdy nie odsyła) ---------- */
  const OLD_PLK_KEY = 'rzbus.plk.old';
  async function loadPlkStatus() {
    const note = $('sPlkNote');
    try {
      const { configured, updatedAt } = await api('/api/settings/plk-key');
      try { const old = JSON.parse(localStorage.getItem(OLD_PLK_KEY)); if (old && !$('sPlk').value) $('sPlk').value = old; } catch (e) {}
      note.textContent = configured ? `Klucz zapisany na serwerze (${day(updatedAt)}). Wklej nowy, aby go zastąpić.` : 'Klucza nie ma jeszcze na serwerze.';
    } catch (e) { note.textContent = e.message; }
  }
  $('sPlkSave').addEventListener('click', async (e) => {
    const note = $('sPlkNote'), key = $('sPlk').value.trim();
    if (!key) { note.textContent = 'Wklej klucz API PKP PLK.'; return; }
    e.currentTarget.disabled = true; note.textContent = 'Sprawdzam klucz w PKP PLK…';
    try {
      await api('/api/settings/plk-key', { method: 'PUT', body: JSON.stringify({ key }) });
      try { localStorage.removeItem(OLD_PLK_KEY); } catch (err) {}
      $('sPlk').value = ''; note.textContent = 'Zapisano. Klucz działa teraz dla wszystkich użytkowników.';
    } catch (err) { note.textContent = err.message; }
    finally { $('sPlkSave').disabled = false; }
  });

  /* ---------- wysyłanie e-maili: co jest ustawione (serwer nie odsyła wartości) i wiadomość testowa ---------- */
  const MAIL_PROVIDER = { infobip: 'Infobip', smtp: 'SMTP', sendgrid: 'SendGrid', console: 'konsola serwera (tylko lokalnie)' };
  const MAIL_STATE = { set: ['fa-circle-check', 'ustawione'], missing: ['fa-circle-xmark', 'brak'], unresolved: ['fa-triangle-exclamation', 'Azure nie może odczytać sekretu z Key Vault'] };
  async function loadMailStatus() {
    try {
      const { enabled, provider, settings } = await api('/api/admin/email');
      message($('mailMsg'), enabled ? `Włączone, wysyła ${MAIL_PROVIDER[provider] || provider}.` : 'Wyłączone: brakuje ustawień.', enabled ? 'ok' : 'err');
      $('mailSettings').innerHTML = settings.map((s) => { const [icon, label] = MAIL_STATE[s.state]; return `<li><i class="fa-solid ${icon}" aria-hidden="true"></i> <code>${esc(s.name)}</code>: ${label}</li>`; }).join('');
      $('mailTest').disabled = !enabled;
    } catch (e) { message($('mailMsg'), e.message, 'err'); }
  }
  $('mailTest').addEventListener('click', async () => {
    $('mailTest').disabled = true; message($('mailMsg'), 'Wysyłam…', 'ok');
    try { const { sentTo } = await api('/api/admin/email/test', { method: 'POST', body: '{}' }); message($('mailMsg'), `Wysłano na ${sentTo}. Jeśli nie dotrze, sprawdź spam.`, 'ok'); }
    catch (e) { message($('mailMsg'), e.message, 'err'); }
    finally { $('mailTest').disabled = false; }
  });

  /* ---------- wylogowanie po bezczynności, tak jak w aplikacji (ten sam znacznik, wspólny dla kart) ---------- */
  const IDLE_KEY = 'podavo-voyage-last-activity';
  let idleTimer = null, signingOut = false, idleMinutes = DEFAULTS.idleLogoutMinutes;
  const lastActivity = () => { try { return +localStorage.getItem(IDLE_KEY) || 0; } catch (e) { return 0; } };
  const tooLong = () => idleMinutes > 0 && lastActivity() && Date.now() - lastActivity() >= idleMinutes * 60000;
  async function idleSignOut() {
    if (signingOut) return; signingOut = true; clearInterval(idleTimer);
    try { localStorage.removeItem(IDLE_KEY); } catch (e) {}
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (e) {}
    location.assign('/login?powod=bezczynnosc&returnTo=' + encodeURIComponent('/admin'));
  }
  function markActivity() {
    if (tooLong()) { idleSignOut(); return; }
    if (Date.now() - lastActivity() > 15000) { try { localStorage.setItem(IDLE_KEY, String(Date.now())); } catch (e) {} }
  }
  function startIdle(minutes) {
    idleMinutes = Number.isFinite(+minutes) ? +minutes : DEFAULTS.idleLogoutMinutes;
    if (!(matchMedia('(any-pointer: fine)').matches && matchMedia('(any-hover: hover)').matches)) return;
    if (tooLong()) { idleSignOut(); return; }
    markActivity();
    for (const ev of ['mousemove', 'mousedown', 'keydown', 'wheel', 'scroll', 'touchstart']) addEventListener(ev, markActivity, { passive: true });
    idleTimer = setInterval(() => { if (tooLong()) idleSignOut(); }, 30000);
  }

  /* ---------- pasek u góry ---------- */
  // Administrator zaczyna w panelu (server.js); „Moje podróże” otwiera jego podróże albo stronę, którą chciał otworzyć.
  // Strzałka wraca do Konta, gdy panel otwarto stamtąd; po zalogowaniu nie ma dokąd wracać.
  try {
    const from = new URL(document.referrer);
    $('admBack').hidden = from.origin !== location.origin || /^\/(admin|sso|login)(\/|$)/.test(from.pathname);
  } catch (e) {}
  const wanted = new URLSearchParams(location.search).get('dalej');
  if (wanted) $('admTrips').href = '/admin/podroze?dalej=' + encodeURIComponent(wanted);
  api('/api/auth/config').then((c) => { window.PVEMBED?.setParent(c.groupUrl); $('admGroup').hidden = !c.groupUrl; }).catch(() => {});
  // Menu zamyka dotknięcie obok i Escape.
  const menu = $('admMenu');
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.open = false; });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !menu.open) return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });
  // W ramce Podavo wylogowuje cała aplikacja (Voyage razem z nią); gdy nie odpowie, wylogowujemy tutaj.
  $('admLogout').addEventListener('click', (e) => {
    if (!window.PVEMBED?.embedded || !window.PVEMBED.post({ type: 'podavo:logout' })) return;
    e.preventDefault();
    setTimeout(() => location.assign('/wyloguj'), 2500);
  });

  /* ---------- start ---------- */
  (async function start() {
    try {
      const { user } = await api('/api/auth/me');
      if (!user) { location.assign('/login?returnTo=' + encodeURIComponent('/admin')); return; }
      if (!user.canAdminister) { location.assign('/plan'); return; }
      $('admWho').textContent = user.displayName || user.email;
      window.PVEMBED?.ready(); // w ramce Podavo: panel jest gotowy, można schować ekran ładowania
    } catch (e) { message($('settingsMsg'), e.message, 'err'); }
    await loadSettings();
    startIdle(+f.sIdle.value);
    loadUsers();
    const tab = location.hash.slice(1);
    if (['users', 'plans', 'ai', 'infra', 'perf', 'keys'].includes(tab)) document.querySelector(`.adm-tab[data-tab="${tab}"]`)?.click();
  })();
})();
