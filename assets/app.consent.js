"use strict";
/* Consent for partner links (Travelpayouts Drive, src/travelpayouts.js). The server puts Drive's code in the page as
   <script type="text/plain" data-consent="partner">, which a browser does not run. It runs only after "Zgadzam się".
   A refusal is kept too, so the question comes back only after 6 months. /privacy shows the choice and changes it. */
(function(){
  const KEY='podavo.consent', VERSION=1, ASK_AGAIN_MS=182*86400000;
  const native=!!(window.ONWARD && window.ONWARD.native);
  const en=document.documentElement.lang==='en', L=(pl,e)=>en?e:pl;

  function read(){
    try{
      const c=JSON.parse(localStorage.getItem(KEY)||'null');
      return c && c.v===VERSION && typeof c.partner==='boolean' && Date.now()-c.at<ASK_AGAIN_MS ? c : null;
    }catch(e){ return null; }
  }
  function write(partner){ try{ localStorage.setItem(KEY, JSON.stringify({v:VERSION, partner, at:Date.now()})); }catch(e){ /* asked again next time */ } }

  let started=false;
  function start(){
    if(started) return;
    document.querySelectorAll('script[type="text/plain"][data-consent="partner"]').forEach(code=>{
      started=true;
      const s=document.createElement('script'); s.textContent=code.textContent;
      document.head.appendChild(s);
    });
  }
  function choose(partner){
    const before=read();
    write(partner);
    document.getElementById('pvConsent')?.remove();
    if(partner) start();
    // A script that already ran cannot be stopped: the page opens again without it.
    else if(started || (before && before.partner)){ location.reload(); return; }
    show();
  }
  function ask(){
    const box=document.createElement('section');
    box.id='pvConsent'; box.className='pv-consent'; box.setAttribute('aria-labelledby','pvConsentH');
    box.innerHTML=`<h2 id="pvConsentH">${L('Linki partnerskie','Partner links')}</h2>
      <p>${L('Za Twoją zgodą Travelpayouts (Hongkong) zapisze cookies i zobaczy treść odwiedzanych stron oraz kliknięcia, abyśmy dostali prowizję od rezerwacji. Bez zgody wszystko działa tak samo.','If you agree, Travelpayouts (Hong Kong) will save cookies and see the content of pages you visit and your clicks, so we earn a commission on bookings. Everything works the same if you decline.')} <a href="/privacy">${L('Prywatność i cookies','Privacy and cookies')}</a></p>
      <div class="pv-consent__btns"><button type="button" data-consent-set="no">${L('Nie zgadzam się','Decline')}</button><button type="button" data-consent-set="yes">${L('Zgadzam się','Agree')}</button></div>`;
    document.body.appendChild(box);
  }
  // The choice on /privacy.
  function show(){
    const c=read();
    document.querySelectorAll('[data-consent-state]').forEach(p=>{
      p.textContent=native?L('Aplikacja na telefon nie używa linków partnerskich Travelpayouts.','The phone app does not use Travelpayouts partner links.')
        :!c?L('Nie wybrano. Travelpayouts jest wyłączony.','Not chosen yet. Travelpayouts is off.')
        :c.partner?L('Zgoda udzielona. Możesz ją wycofać w każdej chwili.','You agreed. You can withdraw at any time.')
        :L('Brak zgody. Travelpayouts jest wyłączony.','You declined. Travelpayouts is off.');
    });
    document.querySelectorAll('.pp-choice__btns').forEach(b=>{ b.hidden=native; b.style.display=native?'none':''; });
    document.querySelectorAll('.pp-choice [data-consent-set]').forEach(b=>b.setAttribute('aria-pressed', String(!!c && c.partner===(b.dataset.consentSet==='yes'))));
  }
  function init(){
    if(native) document.querySelectorAll('[data-pp-home]').forEach(a=>a.setAttribute('href','/index.html'));
    if(native) document.querySelectorAll('a[href="/privacy"]').forEach(a=>a.setAttribute('href','/privacy.html'));
    document.addEventListener('click',e=>{ const b=e.target.closest('[data-consent-set]'); if(b) choose(b.dataset.consentSet==='yes'); });
    show();
    if(native || !document.querySelector('script[type="text/plain"][data-consent="partner"]')) return;
    const c=read();
    if(!c) ask(); else if(c.partner) start();
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
