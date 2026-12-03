/* iPhone-style drop-down lists for every <select> in the app.

   A tap, click or keyboard opening of a single-choice <select> shows a floating, rounded list anchored to the field
   (below it, or above when there is more room there) instead of the system menu. The page behind is dimmed and
   blurred, the chosen option is highlighted and scrolled into view, and the list scrolls on its own.

   The <select> stays the source of truth: picking an option sets its value and fires "input" and "change" exactly
   like the native menu, so screens need no changes. Selects added later (rendered by the app) work too, because the
   listener sits on the document.

   Keyboard: Enter, Space, Alt+Down, F4 and the arrow keys open the list; inside it Up/Down, Home/End, PageUp/PageDown
   and type-ahead move, Enter or Space picks, Escape or Tab closes. The list is a labelled listbox whose highlighted
   option is announced through aria-activedescendant.

   Opt out: <select multiple>, <select size="2+"> and <select data-native> keep the system menu.

   Pure helper place() is exported for tests in node:vm. */
(function(root){
  'use strict';
  const GAP=6, EDGE=8, MIN_W=180, MAX_H=420, ROW=44;

  /* Where the list goes. rect: the field's box; vw/vh: the viewport; want: the list's natural height.
     Below the field when it fits (or when there is more room below), otherwise above. */
  function place(rect, vw, vh, want, natural=0){
    const below=vh-rect.bottom-GAP-EDGE, above=rect.top-GAP-EDGE;
    const need=Math.min(want, MAX_H, ROW*5);
    const down=below>=need || below>=above;
    const maxH=Math.max(ROW*2, Math.min(MAX_H, down?below:above));
    const h=Math.min(want, maxH);
    const width=Math.min(Math.max(rect.width, MIN_W, Math.min(natural, 360)), vw-EDGE*2);
    const left=Math.min(Math.max(EDGE, rect.left), vw-EDGE-width);
    const top=down ? rect.bottom+GAP : rect.top-GAP-h;
    return {top:Math.round(top), left:Math.round(left), width:Math.round(width), maxHeight:Math.round(maxH), down};
  }

  const api={place};
  root.PVSelect=api;
  const d=root.document;
  if(!d || !root.addEventListener) return;

  const eligible=el=>el && el.tagName==='SELECT' && !el.multiple && !(el.size>1) && !el.disabled
    && !el.hasAttribute('data-native') && !el.closest('[data-native-selects]');

  function labelOf(sel){
    const a=sel.getAttribute('aria-label'); if(a) return a;
    const by=sel.getAttribute('aria-labelledby'); if(by){ const t=by.split(/\s+/).map(id=>d.getElementById(id)?.textContent||'').join(' ').trim(); if(t) return t; }
    const l=sel.labels?.[0]; if(l){ const c=l.cloneNode(true); c.querySelectorAll('select').forEach(x=>x.remove()); const t=c.textContent.replace(/\s+/g,' ').trim(); if(t) return t; }
    return sel.title||'';
  }

  let cur=null, seq=0, lastTouch=0;

  function close(pick, why){
    if(!cur) return;
    const c=cur; cur=null;
    if(pick!=null && pick!==c.sel.selectedIndex){
      c.sel.selectedIndex=pick;
      c.sel.dispatchEvent(new Event('input', {bubbles:true}));
      c.sel.dispatchEvent(new Event('change', {bubbles:true}));
    }
    c.sel.classList.remove('pv-sel-open');
    c.sel.removeAttribute('aria-expanded');
    root.removeEventListener('resize', c.onWin);
    root.removeEventListener('scroll', c.onScroll, true);
    c.layer.classList.remove('show');
    setTimeout(()=>c.layer.remove(), 160);
    if(why!=='tab' && c.sel.isConnected) c.sel.focus({preventScroll:true});
  }

  function open(sel, byKey){
    if(cur) close(null, 'code');
    if(!sel.options.length) return;
    const id=`pv-sel-${++seq}`;
    const layer=d.createElement('div'); layer.className='pv-sel-layer';
    const field=d.createElement('div'); field.className='pv-sel-field'; field.setAttribute('aria-hidden','true');
    const list=d.createElement('div'); list.className='pv-sel-list'; list.id=id;
    list.setAttribute('role','listbox'); list.tabIndex=-1;
    const name=labelOf(sel); if(name) list.setAttribute('aria-label', name);

    // rows: optgroup headers and options, in order
    const rows=[]; let idx=0;
    const addOpt=(o)=>{
      const i=idx++;
      if(o.hidden) return;
      const r=d.createElement('div'); r.className='pv-sel-opt'; r.id=`${id}-${i}`; r.dataset.i=i;
      r.setAttribute('role','option'); r.setAttribute('aria-selected', o.selected?'true':'false');
      if(o.disabled || o.parentElement?.disabled){ r.setAttribute('aria-disabled','true'); r.classList.add('is-off'); }
      if(o.selected) r.classList.add('is-sel');
      const t=d.createElement('span'); t.className='pv-sel-text'; t.textContent=o.label||o.textContent; r.appendChild(t);
      const ck=d.createElement('i'); ck.className='pv-sel-check fa-solid fa-check'; ck.setAttribute('aria-hidden','true'); r.appendChild(ck);
      list.appendChild(r); rows.push(r);
    };
    for(const ch of sel.children){
      if(ch.tagName==='OPTGROUP'){
        const g=d.createElement('div'); g.className='pv-sel-group'; g.setAttribute('role','presentation'); g.textContent=ch.label; list.appendChild(g);
        for(const o of ch.children) if(o.tagName==='OPTION') addOpt(o);
      } else if(ch.tagName==='OPTION') addOpt(ch);
    }
    if(!rows.length) return;

    // the field, drawn again above the dimmed page so the user sees what they are choosing for
    // A select drawn inside a styled box (a pill with an icon, e.g. the map's "Moje punkty…") names that box with
    // data-pv-sel-anchor: the field is redrawn as that box, with its icon, and the list lines up with it.
    const anchor=sel.closest('[data-pv-sel-anchor]')||sel, box=()=>anchor.getBoundingClientRect();
    const cs=root.getComputedStyle(sel), acs=anchor===sel?cs:root.getComputedStyle(anchor), rect=box();
    Object.assign(field.style, {top:`${rect.top}px`, left:`${rect.left}px`, width:`${rect.width}px`, height:`${rect.height}px`,
      borderRadius:acs.borderRadius, font:cs.font, paddingLeft:acs.paddingLeft});
    if(anchor!==sel){ field.classList.add('pv-sel-anchored'); const ic=anchor.querySelector(':scope > i'); if(ic){ const c=ic.cloneNode(true); c.classList.add('pv-sel-lead'); field.appendChild(c); } }
    const ft=d.createElement('span'); ft.textContent=sel.selectedOptions[0]?.label||''; field.appendChild(ft);
    const fc=d.createElement('i'); fc.className='fa-solid fa-chevron-up'; field.appendChild(fc);

    layer.append(field, list);
    // inside a Bootstrap modal the list must live in the modal, or its focus trap pulls focus back out
    (sel.closest('.modal, dialog')||d.body).appendChild(layer);

    const position=()=>{
      const r=box();
      Object.assign(field.style, {top:`${r.top}px`, left:`${r.left}px`, width:`${r.width}px`, height:`${r.height}px`});
      Object.assign(list.style, {maxHeight:'none', width:'max-content'});
      const natural=Math.max(Math.ceil(list.getBoundingClientRect().width)+2, anchor!==sel?280:0); // a box-anchored list gets room for longer names
      list.style.width=`${Math.max(r.width, MIN_W)}px`;
      const p=place(r, root.innerWidth, root.innerHeight, list.scrollHeight, natural);
      Object.assign(list.style, {top:`${p.top}px`, left:`${p.left}px`, width:`${p.width}px`, maxHeight:`${p.maxHeight}px`});
      list.classList.toggle('up', !p.down);
    };
    position();

    const enabled=()=>rows.filter(r=>!r.classList.contains('is-off'));
    let active=rows.find(r=>r.classList.contains('is-sel'))||enabled()[0]||rows[0];
    const setActive=(r, scroll=true)=>{
      if(!r) return;
      active?.classList.remove('is-active'); active=r; r.classList.add('is-active');
      list.setAttribute('aria-activedescendant', r.id);
      if(scroll){
        const top=r.offsetTop, bot=top+r.offsetHeight;
        if(top<list.scrollTop) list.scrollTop=top-4;
        else if(bot>list.scrollTop+list.clientHeight) list.scrollTop=bot-list.clientHeight+4;
      }
    };
    setActive(active, false);
    list.scrollTop=Math.max(0, active.offsetTop-(list.clientHeight-active.offsetHeight)/2);

    let typed='', typedAt=0;
    list.addEventListener('keydown', e=>{
      const en=enabled(), i=en.indexOf(active), page=Math.max(1, Math.floor(list.clientHeight/ROW)-1);
      let next=null;
      switch(e.key){
        case 'ArrowDown': next=en[Math.min(en.length-1, i+1)]; break;
        case 'ArrowUp': if(e.altKey){ close(+active.dataset.i, 'key'); e.preventDefault(); return; } next=en[Math.max(0, i-1)]; break;
        case 'Home': next=en[0]; break;
        case 'End': next=en[en.length-1]; break;
        case 'PageDown': next=en[Math.min(en.length-1, i+page)]; break;
        case 'PageUp': next=en[Math.max(0, i-page)]; break;
        case 'Enter': case ' ':
          if(e.key===' ' && typed && Date.now()-typedAt<700) break;
          e.preventDefault(); e.stopPropagation(); close(active.classList.contains('is-off')?null:+active.dataset.i, 'key'); return;
        case 'Escape': e.preventDefault(); e.stopPropagation(); close(null, 'escape'); return;
        case 'Tab': close(null, 'tab'); return; // let the browser move focus on from the field
        default:
          if(e.key.length===1 && !e.ctrlKey && !e.metaKey && !e.altKey){
            typed=(Date.now()-typedAt>700?'':typed)+e.key.toLowerCase(); typedAt=Date.now();
            const from=typed.length===1?i+1:i, order=[...en.slice(from), ...en.slice(0, from)];
            next=order.find(r=>r.textContent.trim().toLowerCase().startsWith(typed));
          }
      }
      if(next){ e.preventDefault(); list.classList.add('kb'); setActive(next); }
    });
    list.addEventListener('pointermove', e=>{ const r=e.target.closest('.pv-sel-opt'); if(r && r!==active && !r.classList.contains('is-off') && e.pointerType==='mouse') setActive(r, false); });
    list.addEventListener('click', e=>{
      const r=e.target.closest('.pv-sel-opt'); if(!r || r.classList.contains('is-off')) return;
      close(+r.dataset.i, 'pick');
    });
    // a click (or tap) anywhere outside the list closes it without changing the value
    layer.addEventListener('pointerdown', e=>{ if(!list.contains(e.target)){ e.preventDefault(); } });
    layer.addEventListener('click', e=>{ if(!list.contains(e.target)) close(null, 'backdrop'); });

    const onWin=()=>close(null, 'resize');
    const onScroll=e=>{ if(e.target!==list && !list.contains(e.target)) position(); };
    root.addEventListener('resize', onWin);
    root.addEventListener('scroll', onScroll, true);

    if(byKey) list.classList.add('kb');
    sel.classList.add('pv-sel-open');
    sel.setAttribute('aria-expanded','true');
    cur={sel, layer, list, onWin, onScroll};
    root.requestAnimationFrame?root.requestAnimationFrame(()=>layer.classList.add('show')):layer.classList.add('show');
    list.focus({preventScroll:true});
  }

  // Mouse: open on press (the system menu also opens on press); touch: on lift, so a scroll that starts on a field
  // still scrolls the page.
  let touch=null;
  d.addEventListener('mousedown', e=>{
    const s=e.target; if(e.button!==0 || !eligible(s)) return;
    if(Date.now()-lastTouch<800){ e.preventDefault(); return; } // the mouse event a browser sends after a tap
    e.preventDefault(); s.focus({preventScroll:true}); open(s);
  }, true);
  d.addEventListener('touchstart', e=>{
    const s=e.target; if(!eligible(s) || e.touches.length!==1) { touch=null; return; }
    touch={s, x:e.touches[0].clientX, y:e.touches[0].clientY};
  }, {capture:true, passive:true});
  d.addEventListener('touchend', e=>{
    const t=touch; touch=null; if(!t || e.target!==t.s) return;
    const p=e.changedTouches[0]; if(Math.hypot(p.clientX-t.x, p.clientY-t.y)>10) return;
    e.preventDefault(); lastTouch=Date.now(); open(t.s);
  }, {capture:true, passive:false});
  d.addEventListener('click', e=>{ if(eligible(e.target)) e.preventDefault(); }, true);
  d.addEventListener('keydown', e=>{
    const s=e.target; if(!eligible(s) || cur) return;
    const k=e.key;
    if(k==='Enter' || k===' ' || k==='F4' || k==='ArrowDown' || k==='ArrowUp'){ e.preventDefault(); open(s, true); }
  }, true);

  api.open=s=>eligible(s)&&open(s);
  api.close=()=>close(null, 'code');
  api.isOpen=()=>!!cur;
})(typeof window!=='undefined'?window:this);

/* In-app time picker for every <input type="time"> on a touch screen.

   The Android clock dialog (and the one in the installed app's WebView) is drawn by the system: on narrow phones its
   "Ustaw" button runs off the edge and it cannot be styled. A tap on a time field opens this sheet instead: the
   hours as a grid (00–23), the minutes as a grid in the field's step (15 min → 00 15 30 45), and Wyczyść / Anuluj /
   Ustaw that always fit. The <input> stays the source of truth: "Ustaw" sets its value and fires "input" and "change".

   Mouse and keyboard keep the browser's own field (you can type the time there). Opt out: data-native.
   Pure helper timeSteps() is exported for tests in node:vm. */
(function(root){
  'use strict';
  const api=root.PVSelect||(root.PVSelect={});
  // The minutes offered for a step in seconds (the input's step attribute): 900 → [0,15,30,45]; anything under 5 min → every 5 min.
  function timeSteps(step){
    const m=Math.round((Number(step)||60)/60);
    const every=m>=5&&m<=60&&60%m===0?m:5;
    const out=[]; for(let i=0;i<60;i+=every) out.push(i); return out;
  }
  api.timeSteps=timeSteps;
  const d=root.document;
  if(!d || !root.addEventListener) return;

  const en=()=>d.documentElement.lang==='en';
  const T=(pl,e)=>en()?e:pl;
  const pad=n=>String(n).padStart(2,'0');
  const eligible=el=>el && el.tagName==='INPUT' && el.type==='time' && !el.disabled && !el.readOnly
    && !el.hasAttribute('data-native') && !el.closest('[data-native-selects]');
  function labelOf(inp){
    const a=inp.getAttribute('aria-label'); if(a) return a;
    const l=inp.labels?.[0]; if(l){ const c=l.cloneNode(true); c.querySelectorAll('input,select').forEach(x=>x.remove()); const t=c.textContent.replace(/\s+/g,' ').trim(); if(t) return t; }
    return inp.title||T('Godzina','Time');
  }

  let cur=null;
  function close(value){
    if(!cur) return;
    const c=cur; cur=null;
    if(value!=null && value!==c.inp.value){
      c.inp.value=value;
      c.inp.dispatchEvent(new Event('input', {bubbles:true}));
      c.inp.dispatchEvent(new Event('change', {bubbles:true}));
    }
    root.removeEventListener('keydown', c.onKey, true);
    c.layer.classList.remove('show');
    setTimeout(()=>c.layer.remove(), 160);
  }

  function open(inp){
    if(cur) close(null);
    const mins=timeSteps(inp.step);
    const m0=/^(\d{2}):(\d{2})/.exec(inp.value||'');
    let h=m0?+m0[1]:null, m=m0?+m0[2]:null;
    if(m!=null && !mins.includes(m)) m=mins.reduce((a,b)=>Math.abs(b-m)<Math.abs(a-m)?b:a, mins[0]);

    const layer=d.createElement('div'); layer.className='pv-time-layer';
    const box=d.createElement('div'); box.className='pv-time'; box.setAttribute('role','dialog'); box.setAttribute('aria-modal','true');
    const name=labelOf(inp); box.setAttribute('aria-label', name);
    const head=d.createElement('div'); head.className='pv-time-head';
    const ttl=d.createElement('span'); ttl.className='pv-time-ttl'; ttl.textContent=name;
    const x=d.createElement('button'); x.type='button'; x.className='pv-time-x'; x.setAttribute('aria-label',T('Zamknij','Close'));
    x.innerHTML='<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
    head.append(ttl, x);
    const show=d.createElement('output'); show.className='pv-time-show'; show.setAttribute('aria-live','polite');
    const grid=(label, items, fmt, cls)=>{
      const w=d.createElement('div'); w.className=`pv-time-sec ${cls}`;
      const l=d.createElement('span'); l.className='pv-time-lbl'; l.textContent=label;
      const g=d.createElement('div'); g.className='pv-time-grid'; g.setAttribute('role','group'); g.setAttribute('aria-label', label);
      for(const v of items){ const b=d.createElement('button'); b.type='button'; b.className='pv-time-cell'; b.dataset.v=v; b.textContent=fmt(v); g.appendChild(b); }
      w.append(l, g); return w;
    };
    const hrs=grid(T('Godzina','Hour'), [...Array(24).keys()], pad, 'pv-time-h');
    const mns=grid(T('Minuty','Minutes'), mins, v=>`:${pad(v)}`, 'pv-time-m');
    const btns=d.createElement('div'); btns.className='pv-time-btns';
    const mk=(cls,txt)=>{ const b=d.createElement('button'); b.type='button'; b.className=cls; b.textContent=txt; return b; };
    const clr=mk('btn-ghost pv-time-clear', T('Wyczyść','Clear'));
    const ok=mk('btn-grad pv-time-ok', T('Ustaw','Set'));
    if(!inp.required) btns.append(clr);
    btns.append(ok);
    box.append(head, show, hrs, mns, btns);
    layer.appendChild(box);
    (inp.closest('.modal, dialog')||d.body).appendChild(layer);

    const paint=()=>{
      show.textContent=`${h==null?'--':pad(h)}:${m==null?'--':pad(m)}`;
      hrs.querySelectorAll('.pv-time-cell').forEach(b=>{ const on=+b.dataset.v===h; b.classList.toggle('is-sel',on); b.setAttribute('aria-pressed',on); });
      mns.querySelectorAll('.pv-time-cell').forEach(b=>{ const on=+b.dataset.v===m; b.classList.toggle('is-sel',on); b.setAttribute('aria-pressed',on); });
      ok.disabled=h==null;
    };
    paint();
    hrs.addEventListener('click', e=>{ const b=e.target.closest('.pv-time-cell'); if(!b) return; h=+b.dataset.v; if(m==null) m=mins[0]; paint(); });
    mns.addEventListener('click', e=>{ const b=e.target.closest('.pv-time-cell'); if(!b) return; m=+b.dataset.v; paint(); });
    ok.addEventListener('click', ()=>{ if(h!=null) close(`${pad(h)}:${pad(m??0)}`); });
    clr.addEventListener('click', ()=>close(''));
    x.addEventListener('click', ()=>close(null));
    layer.addEventListener('click', e=>{ if(e.target===layer) close(null); });
    const onKey=e=>{ if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); close(null); } };
    root.addEventListener('keydown', onKey, true);
    cur={inp, layer, onKey};
    root.requestAnimationFrame?root.requestAnimationFrame(()=>layer.classList.add('show')):layer.classList.add('show');
    (hrs.querySelector('.is-sel')||hrs.querySelector('.pv-time-cell')).focus({preventScroll:true});
    hrs.querySelector('.is-sel')?.scrollIntoView?.({block:'nearest'});
  }

  // Touch only, on lift (a scroll that starts on the field still scrolls). Cancelling the tap stops the system clock.
  let touch=null, lastTouch=0;
  d.addEventListener('touchstart', e=>{
    const s=e.target; if(!eligible(s) || e.touches.length!==1){ touch=null; return; }
    touch={s, x:e.touches[0].clientX, y:e.touches[0].clientY};
  }, {capture:true, passive:true});
  d.addEventListener('touchend', e=>{
    const t=touch; touch=null; if(!t || e.target!==t.s) return;
    const p=e.changedTouches[0]; if(Math.hypot(p.clientX-t.x, p.clientY-t.y)>10) return;
    e.preventDefault(); lastTouch=Date.now(); t.s.blur(); open(t.s);
  }, {capture:true, passive:false});
  // the click (and mousedown) a browser sends after a tap must not open the system clock
  const swallow=e=>{ if(eligible(e.target) && Date.now()-lastTouch<800) e.preventDefault(); };
  d.addEventListener('mousedown', swallow, true);
  d.addEventListener('click', swallow, true);
  // a touch-only device: the field never takes focus for typing, so the system clock never opens from focus either
  d.addEventListener('pointerdown', e=>{ if(e.pointerType==='touch' && eligible(e.target)) e.preventDefault(); }, true);

  api.openTime=s=>eligible(s)&&open(s);
  api.closeTime=()=>close(null);
  api.isTimeOpen=()=>!!cur;
})(typeof window!=='undefined'?window:this);
