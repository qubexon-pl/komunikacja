"use strict";
/* Consents, each asked and withdrawn on its own; /privacy shows and changes both:
   partner  Travelpayouts Drive (src/travelpayouts.js). The server puts Drive's code in the page as
            <script type="text/plain" data-consent="partner">, which a browser does not run. It runs only after "Zgadzam się".
   maps     Google Maps inside the app: the embedded route map and the Google base map (app.js). Google may set cookies and
            sees the IP address and the route, so its map loads only after the person asks for it.
   A refusal is kept too, so a question comes back only after 6 months. Loaded before app.js, which asks PVCONSENT.has('maps'). */
(function(){
  const KEYS={partner:'podavo.consent', maps:'podavo.consent.maps'}, VERSION=1, ASK_AGAIN_MS=182*86400000;
  const native=!!(window.ONWARD && window.ONWARD.native);
  const en=document.documentElement.lang==='en', L=(pl,e)=>en?e:pl;

  function read(kind){
    try{
      const c=JSON.parse(localStorage.getItem(KEYS[kind])||'null');
      return c && c.v===VERSION && typeof c.yes==='boolean' && Date.now()-c.at<ASK_AGAIN_MS ? c : null;
    }catch(e){ return null; }
  }
  const has=(kind)=>!!read(kind)?.yes;
  const session={}; // without storage the answer holds until the page closes
  function write(kind, yes){ session[kind]=yes; try{ localStorage.setItem(KEYS[kind], JSON.stringify({v:VERSION, yes, at:Date.now()})); }catch(e){ /* asked again next time */ } }
  window.PVCONSENT={ has:(kind)=>has(kind) || session[kind]===true };

  let started=false;
  function start(){
    if(started) return;
    document.querySelectorAll('script[type="text/plain"][data-consent="partner"]').forEach(code=>{
      started=true;
      const s=document.createElement('script'); s.textContent=code.textContent;
      document.head.appendChild(s);
    });
  }
  function choose(kind, yes){
    const before=has(kind);
    write(kind, yes);
    if(kind==='partner'){
      document.getElementById('pvConsent')?.remove();
      if(yes) start();
    }
    // A script that already ran cannot be stopped: the page opens again without it.
    if(!yes && (before || (kind==='partner' && started))){ location.reload(); return; }
    show();
    if(kind==='maps') window.dispatchEvent(new Event('pv-maps-consent'));
  }
  function ask(){
    const box=document.createElement('section');
    box.id='pvConsent'; box.className='pv-consent'; box.setAttribute('aria-labelledby','pvConsentH');
    box.innerHTML=`<h2 id="pvConsentH">${L('Linki partnerskie','Partner links')}</h2>
      <p>${L('Za Twoją zgodą Travelpayouts (Hongkong) zapisze cookies i zobaczy treść odwiedzanych stron oraz kliknięcia, abyśmy dostali prowizję od rezerwacji. Bez zgody wszystko działa tak samo.','If you agree, Travelpayouts (Hong Kong) will save cookies and see the content of pages you visit and your clicks, so we earn a commission on bookings. Everything works the same if you decline.')} <a href="/privacy">${L('Prywatność i cookies','Privacy and cookies')}</a></p>
      <div class="pv-consent__btns"><button type="button" data-consent-kind="partner" data-consent-set="no">${L('Nie zgadzam się','Decline')}</button><button type="button" data-consent-kind="partner" data-consent-set="yes">${L('Zgadzam się','Agree')}</button></div>`;
    document.body.appendChild(box);
  }
  // The choices on /privacy.
  function show(){
    const text={
      partner:native?L('Aplikacja na telefon nie używa linków partnerskich Travelpayouts.','The phone app does not use Travelpayouts partner links.'):null,
      maps:null,
    };
    for(const kind of Object.keys(KEYS)){
      const c=read(kind), name=kind==='maps'?L('Mapa Google','The Google map'):'Travelpayouts';
      const state=text[kind] || (!c?L(`Nie wybrano. ${name}: wyłączone.`,`Not chosen yet. ${name} is off.`)
        :c.yes?L('Zgoda udzielona. Możesz ją wycofać w każdej chwili.','You agreed. You can withdraw at any time.')
        :L(`Brak zgody. ${name}: wyłączone.`,`You declined. ${name} is off.`));
      document.querySelectorAll(`[data-consent-state="${kind}"]`).forEach(p=>{ p.textContent=state; });
      document.querySelectorAll(`.pp-choice [data-consent-kind="${kind}"]`).forEach(b=>{
        b.setAttribute('aria-pressed', String(!!c && c.yes===(b.dataset.consentSet==='yes')));
        b.hidden=!!text[kind];
      });
    }
  }
  function init(){
    if(native) document.querySelectorAll('[data-pp-home]').forEach(a=>a.setAttribute('href','/index.html'));
    if(native) document.querySelectorAll('a[href="/privacy"]').forEach(a=>a.setAttribute('href','/privacy.html'));
    document.addEventListener('click',e=>{ const b=e.target.closest('[data-consent-set]'); if(b && KEYS[b.dataset.consentKind]) choose(b.dataset.consentKind, b.dataset.consentSet==='yes'); });
    show();
    if(native || !document.querySelector('script[type="text/plain"][data-consent="partner"]')) return;
    const c=read('partner');
    if(!c) ask(); else if(c.yes) start();
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
