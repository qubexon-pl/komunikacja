/* Web Push in the browser (the same mechanism as in Tidy): subscribes this device to notifications sent by the
   server (src/push.js), so they arrive even when Podavo is closed. Works in the installed app on Android and on
   computers, and on iPhone/iPad (iOS 16.4+) once Podavo is added to the home screen. Exposed as window.PVPUSH.
   The Android app (APK) has no Web Push: there the same calls go through Firebase (second half of this file). */
(function(root){
  'use strict';
  const FLAG='podavo.push', OFF='podavo.push.off', EVENT='podavo-push-change';
  const get=k=>{ try{ return localStorage.getItem(k); }catch(e){ return null; } };
  const set=(k,v)=>{ try{ if(v) localStorage.setItem(k,'1'); else localStorage.removeItem(k); }catch(e){} };
  const native=()=>{ const c=root.Capacitor; return !!(c && c.isNativePlatform && c.isNativePlatform()); };
  // The Android app's push plugin; null on iOS and in a build without a Firebase file (register() would crash there).
  const FB=native() && root.Capacitor.getPlatform()==='android' && root.ONWARD_CONFIG?.push===true ? root.Capacitor.Plugins?.PushNotifications||null : null;
  const supported=()=>typeof navigator!=='undefined' && 'serviceWorker' in navigator && 'PushManager' in root && 'Notification' in root;
  const ios=()=>/iPad|iPhone|iPod/.test(navigator.userAgent||'') || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const standalone=()=>!!(root.matchMedia && root.matchMedia('(display-mode: standalone)').matches) || navigator.standalone===true;
  const active=()=>get(FLAG)==='1';
  const turnedOff=()=>get(OFF)==='1';
  let lastError='';
  const changed=()=>root.dispatchEvent(new Event(EVENT));

  function keyBytes(b64){
    const s=atob(b64.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-b64.length%4)%4));
    return Uint8Array.from(s,c=>c.charCodeAt(0));
  }
  async function post(path, body){
    const r=await fetch('/api/push/'+path,{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body||{})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(data.error||'HTTP '+r.status);
    return data;
  }
  // On a first visit the worker is registered after the page loads, so wait for it (up to 10 s).
  async function registration(){
    if(!supported()) return null;
    const now=await navigator.serviceWorker.getRegistration();
    if(now && now.active) return now;
    const timeout=new Promise(res=>setTimeout(()=>res(null),10000));
    return (await Promise.race([navigator.serviceWorker.ready, timeout])) || now || null;
  }
  async function serverPush(){
    try{ const r=await fetch('/api/push/key'); return r.ok ? await r.json() : {}; }catch(e){ return {}; }
  }
  const serverKey=async()=>(await serverPush()).publicKey||null;

  // What the switch can show: 'native' (an app build without push), 'ios-install' (Safari outside
  // the home screen), 'unsupported', 'blocked', 'off-server', 'on' or 'off'.
  async function state(){
    if(FB) return appState();
    if(native()) return 'native';
    if(!supported()) return ios() && !standalone() ? 'ios-install' : 'unsupported';
    if(Notification.permission==='denied') return 'blocked';
    if(!(await serverKey())) return 'off-server';
    return active() && Notification.permission==='granted' && !turnedOff() ? 'on' : 'off';
  }

  // Subscribes this device. `ask`: request the permission first (only from a tap).
  async function enable(ask=true){
    lastError='';
    if(FB) return appEnable(ask);
    if(!supported()) return false;
    try{
      if(ask && Notification.permission==='default') await Notification.requestPermission();
      if(Notification.permission!=='granted'){ lastError=Notification.permission==='denied'?'blocked':'dismissed'; changed(); return false; }
      const reg=await registration(); if(!reg){ lastError='not-ready'; changed(); return false; }
      const key=await serverKey(); if(!key){ lastError='off-server'; set(FLAG,false); changed(); return false; }
      let sub=await reg.pushManager.getSubscription();
      if(sub && sub.options && sub.options.applicationServerKey){
        // The server's keys changed: subscribe again with the new one.
        const cur=new Uint8Array(sub.options.applicationServerKey), want=keyBytes(key);
        if(cur.length!==want.length || cur.some((b,i)=>b!==want[i])){ await sub.unsubscribe().catch(()=>{}); sub=null; }
      }
      if(!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:keyBytes(key)});
      await post('subscribe', sub.toJSON());
      set(FLAG,true); set(OFF,false); changed();
      return true;
    }catch(e){
      console.warn('push subscribe', e);
      lastError=e && e.name==='NotAllowedError'?'blocked':'failed';
      set(FLAG,false); changed();
      return false;
    }
  }
  // Switched off here, or signing out: this device stops getting the account's notifications.
  async function disable(byUser=true){
    set(FLAG,false); if(byUser) set(OFF,true);
    if(FB){ await appDisable(); changed(); return; }
    try{
      const reg=supported()?await registration():null, sub=reg?await reg.pushManager.getSubscription():null;
      if(sub){ await post('unsubscribe',{endpoint:sub.endpoint}).catch(()=>{}); await sub.unsubscribe().catch(()=>{}); }
    }catch(e){}
    changed();
  }
  // After sign-in: refresh this device's subscription on the server (keys may have changed, the row may be gone).
  function resume(){
    if(FB){ if(active() && !turnedOff()) enable(false); return; }
    if(active() && !turnedOff() && supported() && Notification.permission==='granted') enable(false);
  }

  /* ---------- Android app: Firebase (@capacitor/push-notifications, src/fcm.js) ---------- */
  const TOKEN='podavo.push.token', CHANNEL='podavo'; // the channel is also named in src/fcm.js and AndroidManifest.xml
  const savedToken=()=>get(TOKEN)||'';
  const keepToken=t=>{ try{ if(t) localStorage.setItem(TOKEN,t); else localStorage.removeItem(TOKEN); }catch(e){} };
  const allowed=async()=>(await FB.checkPermissions()).receive;
  let waiting=null; // enable() waiting for Firebase's answer

  async function appState(){
    if((await allowed().catch(()=>''))==='denied') return 'blocked';
    if(!(await serverPush()).app) return 'off-server';
    return active() && !turnedOff() && (await allowed().catch(()=>''))==='granted' ? 'on' : 'off';
  }
  function askToken(){
    return new Promise((ok,fail)=>{
      const timer=setTimeout(()=>{ waiting=null; fail(new Error('timeout')); },20000);
      const end=fn=>v=>{ clearTimeout(timer); waiting=null; fn(v); };
      waiting={ok:end(ok), fail:end(fail)};
      FB.register().catch(e=>waiting?.fail(e));
    });
  }
  async function saveToken(token){
    const old=savedToken();
    await post('subscribe',{token});
    keepToken(token);
    if(old && old!==token) await post('unsubscribe',{token:old}).catch(()=>{});
  }
  async function appEnable(ask){
    try{
      let may=await allowed();
      if(ask && may!=='granted') may=(await FB.requestPermissions()).receive;
      if(may!=='granted'){ lastError=may==='denied'?'blocked':'dismissed'; changed(); return false; }
      if(!(await serverPush()).app){ lastError='off-server'; changed(); return false; }
      // Importance 4: shown at the top of the screen. The name is what the phone's settings list.
      const en=root.document?.documentElement.lang==='en';
      await FB.createChannel({id:CHANNEL, name:en?'Trips and price alerts':'Podróże i alerty cenowe', importance:4, visibility:0, vibration:true}).catch(()=>{});
      await saveToken(await askToken());
      set(FLAG,true); set(OFF,false); changed();
      return true;
    }catch(e){
      console.warn('push register', e && e.message);
      // A refresh at the start of the app that failed (no network) leaves the switch as it was.
      lastError='failed'; if(ask) set(FLAG,false); changed();
      return false;
    }
  }
  async function appDisable(){
    const token=savedToken(); keepToken('');
    if(token) await post('unsubscribe',{token}).catch(()=>{});
    await FB.unregister().catch(()=>{});
  }
  if(FB){
    FB.addListener('registration',r=>{
      const token=r && r.value; if(!token) return;
      if(waiting) waiting.ok(token);
      else if(active() && !turnedOff() && token!==savedToken()) saveToken(token).catch(()=>{}); // Firebase changed the address
    });
    FB.addListener('registrationError',e=>{ waiting?.fail(new Error(e && e.error || 'registration')); });
    // A tapped notification opens its page. Only paths of this app: a notification never opens another address.
    FB.addListener('pushNotificationActionPerformed',a=>{
      const url=String(a?.notification?.data?.url||'');
      if(/^\/(?![\/\\])/.test(url)) root.location.assign(url);
    });
  }

  const test=()=>post('test');

  root.PVPUSH={state, enable, disable, resume, test, active, error:()=>lastError, EVENT};
})(typeof window!=='undefined'?window:globalThis);
