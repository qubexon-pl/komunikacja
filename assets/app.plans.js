"use strict";
// Plany płatne (src/plans.js): okno „Wybierz plan”, gdy podróże w planie się skończyły, i powrót z PayU (/plan?platnosc=<id>).
// Ceny i promocję ustawia administrator w /admin → Plany i płatności. Gdy wszystko jest za darmo, to okno się nie pojawia.
(function(){
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const zl = (n) => Number(n || 0).toLocaleString('pl-PL', { style: 'currency', currency: 'PLN' });
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' }) : '';
  const trips = (n) => `${n} ${n === 1 ? 'podróż' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'podróże' : 'podróży'}`;

  function close(){ document.getElementById('pwSheet')?.remove(); document.removeEventListener('keydown', onKey); }
  function onKey(e){ if(e.key === 'Escape') close(); }
  function sheet(inner){
    close();
    const box = document.createElement('div');
    box.id = 'pwSheet'; box.className = 'pw-sheet';
    box.innerHTML = `<div class="pw-card" role="dialog" aria-modal="true" aria-labelledby="pwTitle">
      <button type="button" class="pw-x" data-plan-close aria-label="Zamknij"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>${inner}</div>`;
    box.addEventListener('click', (e) => { if(e.target === box || e.target.closest('[data-plan-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.append(box);
    box.querySelector('button:not(.pw-x), a')?.focus();
    return box;
  }

  async function pay(kind, button){
    const note = document.getElementById('pwNote');
    button.disabled = true; note.textContent = 'Łączę z PayU…';
    try{
      const r = await fetch('/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) });
      const body = await r.json().catch(() => ({}));
      if(!r.ok) throw new Error(body.error || 'Nie udało się rozpocząć płatności.');
      location.assign(body.redirectUri);
    }catch(e){ note.textContent = e.message; button.disabled = false; }
  }

  // plan: z odpowiedzi 402 przy zapisie podróży albo z GET /api/plan.
  function paywall(plan, { payments = true } = {}){
    const p = plan.prices;
    const box = sheet(`
      <span class="pw-kicker">Podavo Voyage</span>
      <h2 id="pwTitle">Zapisz kolejną podróż</h2>
      <p class="pw-lead">Twoje podróże w planie się skończyły${plan.subscriptionUntil && plan.subscriptionLeft === 0 ? ` (abonament do ${day(plan.subscriptionUntil)} ma już ${trips(p.monthlyTrips)} w tym miesiącu)` : ''}. Wybierz, jak chcesz zapisać tę podróż:</p>
      <div class="pw-options">
        <button type="button" class="pw-opt best" data-kind="subscription">
          <span class="pw-name">Abonament</span>
          <b>${zl(p.monthlyFee)}<small> / miesiąc</small></b>
          <span>${trips(p.monthlyTrips)} co miesiąc</span>
        </button>
        <button type="button" class="pw-opt" data-kind="trip">
          <span class="pw-name">Jedna podróż</span>
          <b>${zl(p.tripFee)}</b>
          <span>płacisz tylko za tę podróż</span>
        </button>
      </div>
      <p class="pw-note" id="pwNote" role="status">${payments ? 'Płatność przez PayU: BLIK, przelew lub karta.' : 'Płatności online nie są jeszcze włączone. Spróbuj później.'}</p>`);
    box.querySelectorAll('[data-kind]').forEach((b) => {
      b.disabled = !payments;
      b.addEventListener('click', () => pay(b.dataset.kind, b));
    });
  }

  // Powrót z PayU: czekamy, aż płatność się zakończy (PayU potwierdza w kilka sekund), i mówimy, co dalej.
  async function afterPayment(id){
    const url = new URL(location.href); url.searchParams.delete('platnosc'); history.replaceState(history.state, '', url);
    const box = sheet(`<span class="pw-kicker">Płatność</span><h2 id="pwTitle">Sprawdzam płatność…</h2><p class="pw-lead" id="pwNote" role="status">To potrwa chwilę.</p>`);
    for(let i = 0; i < 20 && document.body.contains(box); i++){
      try{
        const r = await fetch('/api/payments/' + encodeURIComponent(id));
        const body = await r.json().catch(() => ({}));
        if(!r.ok) throw new Error(body.error || 'Nie znaleziono płatności.');
        const { payment, plan } = body;
        if(payment.status === 'COMPLETED'){
          box.querySelector('h2').textContent = 'Opłacone, dziękujemy!';
          box.querySelector('#pwNote').innerHTML = payment.kind === 'subscription'
            ? `Abonament działa do ${esc(day(plan.subscriptionUntil))}. Możesz zapisać ${esc(trips(plan.subscriptionLeft))} w tym miesiącu — zapisz podróż jeszcze raz.`
            : 'Możesz zapisać jedną podróż — zapisz ją jeszcze raz.';
          return;
        }
        if(payment.status === 'CANCELED'){
          box.querySelector('h2').textContent = 'Płatność anulowana';
          box.querySelector('#pwNote').textContent = 'Nic nie zostało pobrane. Możesz spróbować ponownie przy zapisie podróży.';
          return;
        }
      }catch(e){ box.querySelector('#pwNote').textContent = e.message; return; }
      await new Promise((res) => setTimeout(res, 3000));
    }
    if(document.body.contains(box)) box.querySelector('#pwNote').textContent = 'PayU jeszcze potwierdza płatność. Gdy skończy, podróże pojawią się w Twoim planie same.';
  }

  async function show(){
    try{
      const r = await fetch('/api/plan'); if(!r.ok) return;
      const { plan, payments } = await r.json();
      paywall(plan, { payments });
    }catch(e){}
  }

  window.VoyagePlans = { paywall, show, close };
  const id = new URLSearchParams(location.search).get('platnosc');
  if(id && /^[0-9a-f-]{36}$/i.test(id)) (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', () => afterPayment(id)) : afterPayment(id));
})();
