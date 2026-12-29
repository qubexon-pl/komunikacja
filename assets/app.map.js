/* Jeden komponent mapy dla Podavo.voyage (etap 8, docs/TRIP_DASHBOARD.md).
   Podkład: styl Podavo z OpenFreeMap rysowany przez MapLibre GL (app.mapstyle.js, most maplibre-gl-leaflet), a nad
   nim warstwa Leaflet - znaczniki, trasy, okna - wspólna dla wszystkich map aplikacji. Ten moduł daje:
   • rejestr map: każda mapa jest zapisana z kontenerem; mapa, której kontener zniknął ze strony (np. po
     przerysowaniu), jest zamykana - z nią kontekst WebGL MapLibre (przeglądarka pozwala tylko na kilkanaście),
   • style tras według sposobu podróży (pieszo, autem, łódź/prom, komunikacja, lot) i weryfikacji (linia ciągła =
     trasa po drogach, przerywana = szacunek),
   • znaczniki z numerem, startem i wyróżnieniem wybranego punktu,
   • dopasowanie widoku z marginesami na nakładki (pasek narzędzi u góry, podsumowanie u dołu),
   • grupowanie gęstych punktów (klastry) bez dodatkowej biblioteki,
   • „Moja lokalizacja” - tylko po zgodzie, kropka z dokładnością,
   • zwięzłe przyciski powiększenia i wymagane podpisy źródeł mapy. */
(function(root){
  'use strict';
  const L=()=>root.L;
  const LIVE=new Set();

  // ---------- rejestr: nie trzymamy map, których nie widać ----------
  function track(map, name=''){ map._pvName=name; LIVE.add(map); return map; }
  function sweep(){ let n=0; for(const m of [...LIVE]){ const el=m.getContainer?.(); if(!el || !el.isConnected){ try{ m.remove(); }catch(e){} m._pvGone=true; LIVE.delete(m); n+=1; } } return n; }
  const count=()=>LIVE.size;
  // Nowa mapa z zwięzłym powiększaniem i podpisem źródeł; zwraca też warstwę na znaczniki.
  function create(el, {name='', interactive=true, wheel=false, maxZoom=19, persist=false}={}){
    sweep();
    const m=L().map(el, {zoomControl:false, attributionControl:true, maxZoom, scrollWheelZoom:wheel, dragging:interactive, touchZoom:interactive, doubleClickZoom:interactive, boxZoom:false, keyboard:interactive, tap:true});
    m.attributionControl.setPrefix(false);
    if(interactive) L().control.zoom({position:'bottomright', zoomInTitle:'+', zoomOutTitle:'−'}).addTo(m);
    m.getContainer().classList.add('pv-map');
    // persist: mapa przenoszona między widokami (np. mapa podróży) - zamyka ją jej właściciel, nie rejestr.
    return persist?m:track(m, name);
  }

  // ---------- style tras ----------
  const MODE={
    walk:{color:'#2b8a3e', weight:5, dash:null, est:'2 9'},
    car:{color:'#1c7ed6', weight:5, dash:null, est:'8 8'},
    ferry:{color:'#0b7285', weight:5, dash:'12 8', est:'12 8'},
    transit:{color:'#7048e8', weight:5, dash:null, est:'8 8'},
    flight:{color:'#173B65', weight:3, dash:'2 8', est:'2 8'},
    back:{color:'#868e96', weight:4, dash:'6 8', est:'6 8'},
  };
  function routeStyle(mode='walk', verified=true){ const s=MODE[mode]||MODE.walk; return {color:s.color, weight:verified?s.weight:Math.max(3,s.weight-1), opacity:verified?.9:.7, dashArray:verified?s.dash:s.est, lineJoin:'round', lineCap:'round', className:`pv-route pv-route-${mode}${verified?'':' est'}`}; }
  // Odcinki jednej trasy (każdy ze swoim sposobem) jako jedna grupa warstw.
  function drawRoute(layer, segments, {verified=true}={}){
    const out=[];
    for(const s of segments||[]) if(Array.isArray(s.points)&&s.points.length>1){ const pl=L().polyline(s.points, routeStyle(s.mode, verified)); if(s.mode==='ferry') pl.bindTooltip('Łódź / prom - sprawdź godziny rejsów', {sticky:true}); pl.addTo(layer); out.push(pl); }
    return out;
  }

  // ---------- znaczniki ----------
  function numberIcon(n, {sel=false, done=false, tone=''}={}){ return L().divIcon({className:`xa-pin pv-num${sel?' sel':''}${done?' done':''}${tone?` t-${tone}`:''}`, html:`<span>${done?'✓':n}</span>`, iconSize:sel?[36,36]:[28,28], iconAnchor:sel?[18,18]:[14,14]}); }
  // Miejsce do zobaczenia: złota pinezka z logo Podavo z granatowym środkiem i ikoną rodzaju miejsca; odwiedzone - turkusowy środek z ptaszkiem.
  // Nocleg (hotel): cała pinezka zielona z białym łóżkiem, żeby nie mylić jej z odwiedzonym miejscem.
  function placeIcon(icon='location-dot', {done=false, small=false, hotel=false}={}){ return L().divIcon({className:`pv-place${hotel?' hotel':done?' done':''}${small?' sm':''}`, html:`<span class="pv-place-drop"></span><span class="pv-place-core"><i class="fa-solid fa-${done?'check':icon==='location-dot'?'star':icon}" aria-hidden="true"></i></span>`, iconSize:hotel?[40,48]:small?[24,29]:[34,41], iconAnchor:hotel?[20,48]:small?[12,29]:[17,41], popupAnchor:hotel?[0,-44]:small?[0,-26]:[0,-37]}); }
  function startIcon(kind='centre'){ return L().divIcon({className:'xa-pin xa-pin-start', html:`<i class="fa-solid fa-${kind==='home'?'bed':kind==='centre'?'city':kind==='me'?'location-crosshairs':'location-dot'}"></i>`, iconSize:[30,30], iconAnchor:[15,15]}); }
  function select(marks, key, n){ for(const [k,m] of marks||[]){ const i=m.options?._pvN; if(i==null) continue; m.setIcon(numberIcon(i, {sel:k===key, done:m.options._pvDone})); m.setZIndexOffset(k===key?1000:0); } }

  // ---------- dopasowanie widoku z marginesami na nakładki ----------
  function fitSmart(map, pts, {maxZoom=16, fallback=null}={}){
    if(!map) return;
    const box=map.getContainer(), wrap=box.closest('.xa-mapwrap, .tp-map-box, .disc-mapwrap')||box.parentElement;
    const top=(wrap?.querySelector('.xa-maptools')?.offsetHeight||0)+12, bottom=(wrap?.querySelector('.xa-mapsum, .xa-mapclose')?.offsetHeight||0)+16;
    if(pts?.length>1) map.fitBounds(L().latLngBounds(pts), {paddingTopLeft:[24, top+8], paddingBottomRight:[48, bottom+8], maxZoom});
    else if(pts?.length===1) map.setView(pts[0], Math.min(maxZoom, 16));
    else if(fallback) map.setView(fallback, 14);
  }

  // ---------- klastry ----------
  // Punkty bliżej niż ~48 px łączą się w kółko z liczbą; kliknięcie przybliża. Przeliczane po zmianie powiększenia.
  function cluster(map, layer, points, {icon, popup, onClick, px=48}={}){
    const draw=()=>{
      layer.clearLayers();
      // Zachłannie: punkt dołącza do pierwszej grupy, której środek jest bliżej niż px (bez granic siatki).
      const z=map.getZoom(), groups=[];
      for(const p of points){ const pt=map.project([p.lat,p.lon], z); const g=groups.find(g=>Math.hypot(g.x-pt.x, g.y-pt.y)<px);
        if(g){ g.items.push(p); g.x=(g.x*(g.items.length-1)+pt.x)/g.items.length; g.y=(g.y*(g.items.length-1)+pt.y)/g.items.length; } else groups.push({x:pt.x, y:pt.y, items:[p]}); }
      for(const g of groups.map(x=>x.items)){
        if(g.length===1 || z>=map.getMaxZoom()){ for(const p of g){ const m=L().marker([p.lat,p.lon], {icon:icon(p), title:p.name||'', keyboard:false}); if(popup) m.bindPopup(popup(p)); if(onClick) m.on('click', ()=>onClick(p)); m.addTo(layer); } continue; }
        const lat=g.reduce((a,p)=>a+p.lat,0)/g.length, lon=g.reduce((a,p)=>a+p.lon,0)/g.length;
        L().marker([lat,lon], {icon:L().divIcon({className:'pv-cluster', html:`<span>${g.length}</span>`, iconSize:[38,38], iconAnchor:[19,19]}), keyboard:false})
          .on('click', ()=>map.fitBounds(L().latLngBounds(g.map(p=>[p.lat,p.lon])), {padding:[40,40], maxZoom:Math.min(map.getMaxZoom(), z+3)})).addTo(layer);
      }
    };
    map.off('zoomend', map._pvCluster); map._pvCluster=draw; map.on('zoomend', draw); draw();
    return draw;
  }

  // ---------- moja lokalizacja (za zgodą) ----------
  function locate(map, {onFound, onError, follow=true}={}){
    if(!root.navigator?.geolocation){ onError?.(new Error('no geolocation')); return; }
    root.navigator.geolocation.getCurrentPosition(pos=>{
      const at=[pos.coords.latitude, pos.coords.longitude], acc=Math.min(2000, pos.coords.accuracy||50);
      map._pvMe?.remove(); map._pvMe=L().layerGroup([L().circle(at,{radius:acc, color:'#1c7ed6', weight:1, fillColor:'#1c7ed6', fillOpacity:.12, interactive:false}), L().circleMarker(at,{radius:7, color:'#fff', weight:3, fillColor:'#1c7ed6', fillOpacity:1})]).addTo(map);
      if(follow) map.setView(at, Math.max(map.getZoom(), 15));
      onFound?.({lat:at[0], lon:at[1], accuracy:acc});
    }, e=>onError?.(e), {enableHighAccuracy:true, timeout:10000, maximumAge:60000});
  }
  // Przycisk lokalizacji jako kontrolka mapy.
  function locateControl(map, opts={}){
    const C=L().Control.extend({options:{position:'bottomright'}, onAdd(){ const b=L().DomUtil.create('button','pv-locate'); b.type='button'; b.title=opts.title||'Moja lokalizacja'; b.setAttribute('aria-label', b.title); b.innerHTML='<i class="fa-solid fa-location-crosshairs" aria-hidden="true"></i>'; L().DomEvent.disableClickPropagation(b); L().DomEvent.on(b,'click',()=>locate(map,opts)); return b; }});
    return new C().addTo(map);
  }

  root.PVMap={placeIcon, create, track, sweep, count, MODE, routeStyle, drawRoute, numberIcon, startIcon, select, fitSmart, cluster, locate, locateControl};
})(typeof window!=='undefined'?window:globalThis);
