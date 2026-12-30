"use strict";
// „Wesprzyj Voyage”: dobrowolna wpłata na rozwój aplikacji, otwierana z Konta i serduszkiem na górnym pasku. PayPal.Me otwiera stronę PayPala; BLIK jest
// wyłączony, dopóki nie działają płatności PayU. Administrator wybiera w /admin → Plany i płatności: wsparcie
// albo abonament (src/plans.js, promoFree), i ustawia tam nazwę PayPal.Me. Wpłata niczego nie odblokowuje. W aplikacji na iOS okna nie ma (zasady App Store dla wpłat poza zakupami w aplikacji).
(function(){
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const L = (pl, en) => document.documentElement.lang === 'en' ? en : pl;
  let pricing = null;
  const load = () => fetch('/api/pricing').then((r) => r.ok ? r.json() : null).then((d) => { if(d?.pricing) pricing = d.pricing; }).catch(() => {});
  const ready = load();
  const paypal = () => /^[A-Za-z0-9]{1,20}$/.test(pricing?.paypal || '') ? `https://paypal.me/${pricing.paypal}` : '';
  const available = () => pricing?.promoFree === true && !!paypal() && window.ONWARD?.platform !== 'ios';

  let back = null;
  function close(){ const box = document.getElementById('supSheet'); if(!box) return; box.remove(); document.removeEventListener('keydown', onKey); back?.focus?.({ preventScroll: true }); }
  function onKey(e){
    if(e.key === 'Escape'){ close(); return; }
    if(e.key !== 'Tab') return;
    const f = [...document.querySelectorAll('#supSheet a[href], #supSheet button:not([disabled])')], first = f[0], last = f[f.length - 1];
    if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
  }
  function open(from){
    if(!available()) return;
    close(); back = from || document.activeElement;
    const box = document.createElement('div');
    box.id = 'supSheet'; box.className = 'pw-sheet';
    box.innerHTML = `<div class="pw-card" role="dialog" aria-modal="true" aria-labelledby="supTitle">
      <button type="button" class="pw-x" data-sup-close aria-label="${L('Zamknij', 'Close')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      <span class="pw-kicker">Podavo Voyage</span>
      <h2 id="supTitle">${L('Wesprzyj Voyage', 'Support Voyage')}</h2>
      <p class="pw-lead">${L('Wszystko kosztuje i u nas nie jest inaczej. Na razie bierzemy to na siebie, ale jeżeli możesz, dorzuć się do utrzymania i rozwoju Voyage. Każda kwota pomaga.', 'Everything costs money, and Voyage is no different. For now we cover it ourselves, but if you can, chip in towards running and improving it. Any amount helps.')}</p>
      <div class="pw-options">
        <a class="pw-opt best" href="${esc(paypal())}" target="_blank" rel="noopener noreferrer"><span class="pw-name"><i class="fa-brands fa-paypal" aria-hidden="true"></i> PayPal</span><span>${L('Otworzy się strona PayPala', 'Opens the PayPal page')}</span></a>
        <button type="button" class="pw-opt" disabled><span class="pw-name"><i class="fa-solid fa-mobile-screen" aria-hidden="true"></i> BLIK</span><span>${L('Wkrótce', 'Coming soon')}</span></button>
      </div>
      <p class="pw-note">${L('Wpłata jest dobrowolna i nie odblokowuje dodatkowych funkcji.', 'Payment is voluntary and does not unlock any extra features.')}</p></div>`;
    box.addEventListener('click', (e) => { if(e.target === box || e.target.closest('[data-sup-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.append(box);
    box.querySelector('a').focus();
  }
  // Serduszko na górnym pasku: ukryte, dopóki nie wiadomo, że wsparcie jest włączone.
  const heart = document.getElementById('supportBtn');
  if(heart){
    heart.addEventListener('click', () => open(heart));
    ready.then(() => { heart.title = L('Wesprzyj Voyage', 'Support Voyage'); heart.setAttribute('aria-label', heart.title); heart.hidden = !available(); });
  }
  window.VoyageSupport = { available, open, close, ready };
})();
