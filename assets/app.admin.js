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

  /* ---------- zakładki ---------- */
  // Karty z liczbami (jak w Podavo Clean) otwierają swoją sekcję.
  document.querySelectorAll('[data-go]').forEach((k) => k.addEventListener('click', () => document.querySelector(`.adm-tab[data-tab="${k.dataset.go}"]`)?.click()));
  document.querySelectorAll('.adm-tab').forEach((tab) => tab.addEventListener('click', () => {
    document.querySelectorAll('.adm-tab').forEach((t) => { const on = t === tab; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); $('tab-' + t.dataset.tab).hidden = !on; });
    document.querySelectorAll('[data-tab-extra]').forEach((el) => { el.hidden = el.dataset.tabExtra !== tab.dataset.tab; });
    history.replaceState(null, '', '#' + tab.dataset.tab);
    if (tab.dataset.tab === 'users' && !USERS.loaded) loadUsers();
    if (tab.dataset.tab === 'keys') loadPlkStatus();
    if (tab.dataset.tab === 'users') loadUserLimit();
    if (tab.dataset.tab === 'plans') loadPlans();
    if (tab.dataset.tab === 'ai') { loadLlm(); loadAgents(); }
    if (tab.dataset.tab === 'infra') loadInfra();
  }));

  /* ---------- wspólne ustawienia ---------- */
  const f = Object.fromEntries(['sIdle', 'sThr', 'sThrLbl', 'sRefresh', 'sRefreshLbl', 'sTiles', 'gBox', 'sGkey', 'sTraffic', 'sRt', 'sStatic', 'sPks', 'sPksRt', 'sPksStatic', 'sProxy', 'sProxyCustom', 'sTrains', 'sWeather', 'sDemo'].map((id) => [id, $(id)]));
  function fill(cfg) {
    const idle = String(cfg.idleLogoutMinutes ?? 60);
    if (![...f.sIdle.options].some((o) => o.value === idle)) f.sIdle.add(new Option(`${idle} minut`, idle));
    f.sIdle.value = idle;
    f.sThr.value = cfg.threshold; f.sThrLbl.textContent = cfg.threshold; f.sRefresh.value = cfg.refresh; f.sRefreshLbl.textContent = cfg.refresh;
    f.sTiles.value = cfg.tiles; f.sGkey.value = cfg.gkey || ''; f.sTraffic.checked = cfg.traffic !== false;
    f.sRt.value = (cfg.rtUrls || []).join('\n'); f.sStatic.value = (cfg.staticUrls || []).join('\n');
    f.sPks.checked = cfg.pks !== false; f.sPksRt.value = (cfg.pksRtUrls || []).join('\n'); f.sPksStatic.value = (cfg.pksStaticUrls || []).join('\n');
    f.sProxy.value = cfg.proxy === 'custom' ? 'custom' : 'auto'; f.sProxyCustom.value = cfg.proxyCustom || '';
    f.sTrains.checked = cfg.trains !== false; f.sWeather.checked = cfg.weather !== false; f.sDemo.checked = !!cfg.demo;
    syncVisibility();
  }
  function read() {
    return {
      idleLogoutMinutes: +f.sIdle.value, threshold: +f.sThr.value, refresh: +f.sRefresh.value,
      tiles: f.sTiles.value, gkey: f.sGkey.value.trim(), traffic: f.sTraffic.checked,
      rtUrls: lines(f.sRt.value), staticUrls: lines(f.sStatic.value),
      pks: f.sPks.checked, pksRtUrls: lines(f.sPksRt.value), pksStaticUrls: lines(f.sPksStatic.value),
      proxy: f.sProxy.value, proxyCustom: f.sProxy.value === 'custom' ? f.sProxyCustom.value.trim() : '',
      trains: f.sTrains.checked, weather: f.sWeather.checked, demo: f.sDemo.checked,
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
    $('prPromo').checked = !!p.promoFree; $('prNote').value = p.promoNote || '';
    $('prMonthly').value = p.monthlyFee; $('prMonthlyTrips').value = p.monthlyTrips; $('prTrip').value = p.tripFee; $('prFree').value = p.freeTrips;
    $('pricingMeta').textContent = p.updatedAt ? `Ostatnia zmiana: ${when(p.updatedAt)}${p.updatedBy ? `, ${p.updatedBy}` : ''}` : 'Obowiązują ceny domyślne.';
    syncPromo();
  }
  function syncPromo() { $('prNote').hidden = !$('prPromo').checked; }
  $('prPromo').addEventListener('change', syncPromo);
  function fillPayu(st) {
    $('puMode').value = st.mode || 'sandbox'; $('puPos').value = st.posId || ''; $('puClient').value = st.clientId || '';
    $('puSecret').value = ''; $('puSecond').value = '';
    $('puSecret').placeholder = st.hasClientSecret ? 'zapisany — wklej nowy, aby zastąpić' : 'wklej client_secret';
    $('puSecond').placeholder = st.hasSecondKey ? 'zapisany — wklej nowy, aby zastąpić' : 'wklej drugi klucz';
    $('payuState').innerHTML = st.configured
      ? `<span class="adm-badge ok">włączone</span> Płatności działają${st.sandbox ? ' w <b>sandboxie</b> (karty testowe PayU)' : ' na <b>produkcji</b>'}.`
      : '<span class="adm-badge">wyłączone</span> Uzupełnij wszystkie cztery pola, aby włączyć płatności.';
    $('puNotify').textContent = location.origin + '/api/payu/notify';
  }
  function paymentRow(p) {
    const what = p.kind === 'subscription' ? 'Abonament (miesiąc)' : 'Jedna podróż';
    return `<tr><td class="small">${when(p.createdAt)}</td><td><b>${esc(p.name || p.email || '—')}</b><div class="text-soft small">${esc(p.email || '')}</div></td>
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
    const pricing = { promoFree: $('prPromo').checked, promoNote: $('prNote').value.trim(), monthlyFee: Number($('prMonthly').value), monthlyTrips: Number($('prMonthlyTrips').value), tripFee: Number($('prTrip').value), freeTrips: Number($('prFree').value) };
    $('pricingSave').disabled = true;
    try { fillPricing((await api('/api/admin/pricing', { method: 'PUT', body: JSON.stringify({ pricing }) })).pricing); message($('plansMsg'), pricing.promoFree ? 'Zapisano. Teraz wszystko jest za darmo.' : 'Zapisano. Nowe podróże są teraz płatne według tych cen.', 'ok'); }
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
    $('llmKey').placeholder = llmHasKey ? 'zapisany — wklej nowy, aby zastąpić' : 'wklej klucz';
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
        <p class="col-12 small text-soft mb-0">${a.via === 'foundry' ? `<i class="fa-solid fa-cloud" aria-hidden="true"></i> Odpowiada agent Foundry <b>${a.sharedAgent ? esc(a.sharedAgent) : `${esc(a.foundryAgent)}${a.foundryVersion ? ` v${esc(a.foundryVersion)}` : ''}`}</b>${a.sharedFrom ? ` (z karty „${esc(a.sharedFrom)}”, bo model w „Połączenie z modelem” nie jest ustawiony)` : ''}${a.key === 'agent' ? '. Aplikacja najpierw sama zbiera atrakcje, miejsca i pogodę i podaje je agentowi, a kolejność i godziny przystanków liczy sama (agent z Foundry nie wywołuje narzędzi aplikacji).' : '.'}` : a.foundryAgent ? '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Agent Foundry jest wpisany, ale brak adresu projektu — odpowiada model.' : 'Odpowiada model z „Połączenie z modelem”.'}</p>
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
    if (r.model) $('agentsModel').textContent = r.model.enabled ? `Model: ${r.model.label} · ${r.model.model}.` : r.agents.some((a) => a.via === 'foundry') ? 'Model nie jest ustawiony — karty bez własnego agenta Foundry korzystają z agenta Foundry z innej karty.' : 'Model nie jest ustawiony — agenci nie działają.';
    if (r.foundry) {
      const f = r.foundry;
      $('fdEndpoint').value = f.fromPanel ? f.endpoint : ''; $('fdEndpoint').placeholder = !f.fromPanel && f.endpoint ? f.endpoint : 'https://zasob.services.ai.azure.com/api/projects/projekt';
      $('fdKey').value = ''; $('fdKeyClear').checked = false; $('fdKey').placeholder = f.hasPanelKey ? 'zapisany (wklej nowy, aby zastąpić)' : 'bez klucza';
      const authTxt = { 'service-principal': 'jednostka usługi (FOUNDRY_TENANT_ID, FOUNDRY_CLIENT_ID, FOUNDRY_CLIENT_SECRET), jak w Clean', 'api-key': 'klucz API', 'managed-identity': 'tożsamość zarządzana aplikacji (potrzebuje roli „Azure AI User” na projekcie)' }[f.auth] || f.auth;
      $('fdStatus').textContent = f.endpoint ? `Projekt: ${f.endpoint}${f.fromPanel ? '' : ' (ze zmiennej środowiskowej)'}. Logowanie: ${authTxt}.` : 'Projekt Foundry nie jest ustawiony — agenci używają modelu z „Połączenie z modelem”.';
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
      out.innerHTML = `<p class="mb-1"><i class="fa-solid ${r.ok ? 'fa-circle-check' : 'fa-circle-xmark'}" aria-hidden="true"></i> <b>${r.ok ? 'Działa' : 'Nie działa'}</b> · ${secs(r.ms)} — ${esc(r.message)}</p>${!r.ok && r.step ? `<p class="small mb-0">${esc(STEP_HINT[r.step] || STEP_HINT.other)}</p>` : ''}`;
    } catch (err) { out.className = 'adm-agent-result bad'; out.textContent = err.message; }
    finally { btn.disabled = false; }
  });

  /* ---------- infrastruktura ---------- */
  const pctTxt = (v) => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);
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
      <div class="adm-stats">${tile('Żądania (24 h)', r.app.requests.toLocaleString('pl-PL'))}${tile('Błędy 5xx', r.app.errors5xx)}${tile('Średni czas odpowiedzi', r.app.responseAvgMs === null ? '—' : r.app.responseAvgMs + ' ms')}${tile('Ten proces', r.process.rssMb + ' MB', `działa ${Math.round(r.process.uptimeSec / 3600)} h · ${esc(r.process.node)}`)}</div>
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

  /* ---------- start ---------- */
  (async function start() {
    try {
      const { user } = await api('/api/auth/me');
      if (!user) { location.assign('/login?returnTo=' + encodeURIComponent('/admin')); return; }
      if (!user.canAdminister) { location.assign('/plan'); return; }
      $('admWho').textContent = user.displayName || user.email;
    } catch (e) { message($('settingsMsg'), e.message, 'err'); }
    await loadSettings();
    startIdle(+f.sIdle.value);
    loadUsers();
    const tab = location.hash.slice(1);
    if (['users', 'plans', 'ai', 'infra', 'keys'].includes(tab)) document.querySelector(`.adm-tab[data-tab="${tab}"]`)?.click();
  })();
})();
