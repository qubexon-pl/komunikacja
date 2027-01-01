/* /tv/link: approves the code a TV is showing (assets/app.tv.js), from a phone that is signed in. */
(function(){
  'use strict';
  const en=!/^pl/i.test(navigator.language||'pl'), $=id=>document.getElementById(id), t=(a,b)=>en?b:a;
  if(en){ document.documentElement.lang='en'; document.title='Sign in the TV | podavo.voyage'; document.querySelectorAll('[data-en]').forEach(e=>{ e.textContent=e.dataset.en; }); }
  const shape=v=>{ const c=v.toUpperCase().replace(/[^A-Z]/g,'').slice(0,8); return c.length>4?`${c.slice(0,4)}-${c.slice(4)}`:c; };
  $('code').value=shape(new URLSearchParams(location.search).get('code')||'');
  $('code').addEventListener('input',()=>{ $('code').value=shape($('code').value); });
  fetch('/api/auth/me').then(r=>r.json()).then(b=>{ if(b.user) $('who').textContent=t('Konto: ','Account: ')+b.user.email; }).catch(()=>{});
  $('form').addEventListener('submit',async e=>{
    e.preventDefault(); const b=$('form').querySelector('button'); b.disabled=true; $('note').textContent='';
    try{
      const r=await fetch('/api/auth/tv/approve',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({code:$('code').value})}), d=await r.json().catch(()=>({}));
      if(r.status===401){ location.href='/login?returnTo='+encodeURIComponent('/tv/link?code='+$('code').value); return; }
      if(!r.ok) throw new Error(r.status===400&&en?'This code has expired or is wrong. Check the code on the TV.':d.error);
      $('form').hidden=true; document.querySelector('h1').textContent=t('Telewizor zalogowany','The TV is signed in');
      $('note').textContent=t('Za chwilę pokaże Twoje podróże. Wylogujesz go przyciskiem na ekranie telewizora.','It will show your trips in a moment. To sign it out, use the button on the TV screen.');
    }catch(x){ $('note').textContent=x.message||t('Nie udało się. Spróbuj ponownie.','That did not work. Try again.'); b.disabled=false; }
  });
})();
