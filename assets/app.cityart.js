/* City pictures for podavo.voyage: one hand-composed flat illustration per destination, with the landmark that the
   city is known for (Rzym → Koloseum, Barcelona → Sagrada Família, Paryż → wieża Eiffla …), in Podavo colours.
   Drawn here as plain SVG (no filters, no masks — those painted black on Android), built once per city and kept
   in memory. PVCA.url(name) → data: URL or '' when the city is not in the catalogue (then the old scene is used).
   Scene: viewBox 800×300, everything important within x 130–670 so it survives a phone crop. Local drawing
   coordinates: ground at y=0, up is negative, x=0 is the centre of the picture. */
(function(root){
  'use strict';
  const C={navy:'#2D3E63', ink:'#24324F', slate:'#4A5B7E', stone:'#EADBBE', stone2:'#D6C29E', stone3:'#C2A97F', sand:'#E5C48E',
    terra:'#C9663F', terra2:'#A9512F', brick:'#B4603F', brick2:'#8F4A33', white:'#FBF7EE', cream:'#F3EAD6', blue:'#5C7FA8', blue2:'#7B9AC0',
    pale:'#B9CFE6', gold:'#E9B949', green:'#5E9C82', green2:'#8DB9A0', green3:'#3F7A62', copper:'#6FB3A0', water:'#4F8FC0', water2:'#3E7AAE',
    foam:'#CFE7F5', grey:'#8E9AAE', grey2:'#B7C0CE', red:'#C9473A', yellow:'#F0C24E', pink:'#E7A38C', rock:'#8A7C6E', rock2:'#6F6459',
    snow:'#FFFFFF', lead:'#8993A6', night:'#22305A'};
  const f=(n)=>Math.round(n*10)/10;
  const R=(x,y,w,h,fill,ex='')=>`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${ex?' '+ex:''}/>`;
  const P=(d,fill,ex='')=>`<path d="${d}" fill="${fill}"${ex?' '+ex:''}/>`;
  const O=(x,y,r,fill,ex='')=>`<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${fill}"${ex?' '+ex:''}/>`;
  const E=(x,y,rx,ry,fill,ex='')=>`<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${ex?' '+ex:''}/>`;
  const L=(d,col,w=2,ex='')=>`<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${ex?' '+ex:''}/>`;
  const G=(tr,s)=>`<g transform="${tr}">${s}</g>`;
  const tri=(x,y,w,h,fill)=>P(`M${f(x)} ${f(y)}L${f(x+w/2)} ${f(y-h)}L${f(x+w)} ${f(y)}Z`,fill);
  // a row of arched openings, tops rounded; x0 = left edge of the first one
  const arches=(x0,y,n,step,w,h,fill)=>{ let d=''; for(let i=0;i<n;i++){ const x=x0+i*step; d+=`M${f(x)} ${f(y+h)}V${f(y+w/2)}A${f(w/2)} ${f(w/2)} 0 0 1 ${f(x+w)} ${f(y+w/2)}V${f(y+h)}Z`; } return P(d,fill); };
  const wins=(x0,y0,cols,rows,dx,dy,w,h,fill)=>{ let d=''; for(let r=0;r<rows;r++) for(let c=0;c<cols;c++) d+=`M${f(x0+c*dx)} ${f(y0+r*dy)}h${f(w)}v${f(h)}h${f(-w)}Z`; return P(d,fill); };
  const merlons=(x0,y,w,n,mw,mh,fill)=>{ let d=''; const step=w/n; for(let i=0;i<n;i++) d+=`M${f(x0+i*step)} ${f(y)}h${f(mw)}v${f(-mh)}h${f(-mw)}Z`; return P(d,fill); };
  let SEED=1; const rnd=()=>((SEED=(SEED*1103515245+12345)>>>0)/4294967296);

  /* ---------- small parts ---------- */
  const K={};
  // tower: square tower with a choice of roof; x = centre
  K.tower=(x,{w=30,h=150,col=C.sand,roof='pyramid',rc=C.terra,rh=null,belfry=true,clock=false,top='',wc=C.navy,bands=0,bc=null,lean=0}={})=>{
    let s=R(x-w/2,-h,w,h,col); const y=-h;
    if(bands) for(let i=1;i<=bands;i++) s+=R(x-w/2,-h*i/(bands+1),w,3,bc||C.stone3);
    if(belfry) s+=arches(x-w/2+w*.14,y+10,2,w*.42,w*.3,w*.42,wc);
    if(clock) s+=O(x,y+w*.95,w*.26,C.white)+L(`M${x} ${y+w*.95}v${-w*.18}M${x} ${y+w*.95}h${w*.13}`,C.navy,1.6);
    const H=rh??(roof==='spire'?w*2.4:roof==='needle'?w*3.2:w*.9);
    if(roof==='pyramid') s+=tri(x-w/2-3,y,w+6,H,rc);
    else if(roof==='spire'||roof==='needle') s+=P(`M${x-w/2-2} ${y}L${x} ${y-H}L${x+w/2+2} ${y}Z`,rc);
    else if(roof==='cone') s+=P(`M${x-w/2-4} ${y}L${x} ${y-H}L${x+w/2+4} ${y}Z`,rc);
    else if(roof==='onion') s+=R(x-w*.3,y-w*.2,w*.6,w*.2,col)+P(`M${x-w*.36} ${y-w*.2}C${x-w*.55} ${y-w*.55} ${x-w*.1} ${y-w*.7} ${x} ${y-w*1.05}C${x+w*.1} ${y-w*.7} ${x+w*.55} ${y-w*.55} ${x+w*.36} ${y-w*.2}Z`,rc)+L(`M${x} ${y-w*1.05}v-12`,rc,2);
    else if(roof==='helm') s+=P(`M${x-w/2-2} ${y}L${x-w*.3} ${y-H*.55}L${x} ${y-H}L${x+w*.3} ${y-H*.55}L${x+w/2+2} ${y}Z`,rc);
    else if(roof==='dome') s+=P(`M${x-w/2} ${y}A${w/2} ${w*.6} 0 0 1 ${x+w/2} ${y}Z`,rc)+L(`M${x} ${y-w*.6}v-10`,rc,2);
    else if(roof==='crenel') s+=merlons(x-w/2,y,w,Math.max(3,Math.round(w/9)),w/Math.max(3,Math.round(w/9))*.55,6,col);
    else if(roof==='flat') s+=R(x-w/2-3,y-4,w+6,4,C.stone3);
    else if(roof==='baroque') s+=P(`M${x-w/2} ${y}Q${x-w/2} ${y-w*.5} ${x-w*.18} ${y-w*.55}Q${x-w*.3} ${y-w*.85} ${x} ${y-w*1.1}Q${x+w*.3} ${y-w*.85} ${x+w*.18} ${y-w*.55}Q${x+w/2} ${y-w*.5} ${x+w/2} ${y}Z`,rc)+R(x-w*.09,y-w*1.45,w*.18,w*.38,rc)+P(`M${x-w*.09} ${y-w*1.45}L${x} ${y-w*1.9}L${x+w*.09} ${y-w*1.45}Z`,rc);
    const tip=roof==='onion'?y-w*1.05-12:roof==='dome'?y-w*.6-10:roof==='baroque'?y-w*1.9:roof==='crenel'||roof==='flat'?y-6:y-H;
    if(top==='gold') s+=O(x,tip-3,3.5,C.gold);
    else if(top==='cross') s+=L(`M${x} ${tip}v-12M${x-4} ${tip-8}h8`,C.navy,1.8);
    else if(top==='flag') s+=L(`M${x} ${tip}v-18`,C.navy,1.6)+P(`M${x} ${tip-18}l14 4l-14 5Z`,C.red);
    else if(top==='statue') s+=P(`M${x-3} ${tip}l1 -10a2 2 0 1 1 4 0l1 10Z`,C.gold);
    return lean?G(`rotate(${lean} ${x} 0)`,s):s;
  };
  // gable-roofed or flat house front; x = left edge
  K.house=(x,{w=40,h=70,col=C.cream,rc=C.terra,roof='gable',rh=null,win=C.navy,cols=null,rows=null,door=true,step=false}={})=>{
    let s=R(x,-h,w,h,col); const H=rh??w*.45;
    if(roof==='gable') s+=tri(x-2,-h,w+4,H,rc);
    else if(roof==='hip') s+=P(`M${x-3} ${-h}L${x+w*.25} ${-h-H*.8}L${x+w*.75} ${-h-H*.8}L${x+w+3} ${-h}Z`,rc);
    else if(roof==='step'){ const n=4, sw=w/(n*2-1); let d=`M${x} ${-h}`; for(let i=0;i<n;i++) d+=`V${f(-h-H*(i+1)/n)}H${f(x+sw*(i+1))}`; for(let i=n-1;i>=0;i--) d+=`V${f(-h-H*i/n)}H${f(x+w-sw*i)}`; s+=P(d+'Z',col)+P(`M${x} ${-h}h${w}`,'none'); }
    else if(roof==='bell') s+=P(`M${x} ${-h}C${x} ${-h-H*.5} ${x+w*.25} ${-h-H*.6} ${x+w*.3} ${-h-H}H${x+w*.7}C${x+w*.75} ${-h-H*.6} ${x+w} ${-h-H*.5} ${x+w} ${-h}Z`,col)+O(x+w/2,-h-H*.62,w*.09,win);
    else if(roof==='neck') s+=P(`M${x} ${-h}Q${x+w*.15} ${-h-H*.35} ${x+w*.28} ${-h-H*.4}V${-h-H}H${x+w*.72}V${-h-H*.4}Q${x+w*.85} ${-h-H*.35} ${x+w} ${-h}Z`,col)+tri(x+w*.26,-h-H,w*.48,8,col);
    else if(roof==='flat') s+=R(x-2,-h-4,w+4,4,rc);
    const c=cols??Math.max(1,Math.round(w/16)), r=rows??Math.max(1,Math.floor((h-16)/20)), ww=Math.min(8,w/c*.45), dx=w/c;
    s+=wins(x+dx/2-ww/2,-h+10,c,r-(door?1:0)||1,dx,20,ww,11,win);
    if(door) s+=P(`M${x+w/2-5} 0v-14a5 5 0 0 1 10 0v14Z`,win);
    return s;
  };
  // a row of houses from x0 to x1, colours cycling
  K.row=(x0,x1,{cols=[C.cream,C.pink,C.yellow,C.green2,C.blue2],roofs=['gable'],h=[60,95],rc=C.terra,win=C.navy,seed=3,gap=1}={})=>{
    SEED=seed; let s='', x=x0, i=0;
    while(x<x1-10){ const w=Math.min(x1-x, 30+rnd()*22), hh=h[0]+rnd()*(h[1]-h[0]); s+=K.house(x,{w,h:hh,col:cols[i%cols.length],rc,roof:roofs[i%roofs.length],win,door:w>30}); x+=w+gap; i++; }
    return s;
  };
  K.dome=(x,y,{r=50,col=C.lead,drum=0,dc=C.stone,ribs=0,rib=C.white,lantern=true,lc=null,tall=1}={})=>{
    let s=''; if(drum){ s+=R(x-r*.92,y-drum,r*1.84,drum,dc)+arches(x-r*.8,y-drum+6,5,r*.34,r*.16,drum-12,C.navy); y-=drum; }
    s+=P(`M${x-r} ${y}C${x-r} ${y-r*.9*tall} ${x-r*.45} ${y-r*1.1*tall} ${x} ${y-r*1.12*tall}C${x+r*.45} ${y-r*1.1*tall} ${x+r} ${y-r*.9*tall} ${x+r} ${y}Z`,col);
    for(let i=1;i<=ribs;i++){ const t=i/(ribs+1)*2-1; s+=L(`M${x+t*r} ${y}Q${x+t*r*.75} ${y-r*.8*tall} ${x} ${y-r*1.1*tall}`,rib,1.6); }
    if(lantern){ s+=R(x-r*.12,y-r*1.12*tall-r*.28,r*.24,r*.3,lc||dc)+P(`M${x-r*.14} ${y-r*1.12*tall-r*.28}L${x} ${y-r*1.12*tall-r*.55}L${x+r*.14} ${y-r*1.12*tall-r*.28}Z`,lc||col)+O(x,y-r*1.12*tall-r*.6,2.5,C.gold); }
    return s;
  };
  K.columns=(x,y,{w=180,h=70,n=8,col=C.white,shade=C.stone2,ped=true,pc=null,steps=true}={})=>{
    let s=''; if(steps) s+=R(x-w/2-10,y-6,w+20,6,shade)+R(x-w/2-5,y-11,w+10,5,col);
    const b=y-(steps?11:0), cw=w/(n*1.9), step=(w-cw)/(n-1);
    for(let i=0;i<n;i++) s+=R(x-w/2+i*step,b-h,cw,h,col)+R(x-w/2+i*step+cw*.62,b-h,cw*.22,h,shade,'opacity=".55"');
    s+=R(x-w/2-4,b-h-12,w+8,12,col)+R(x-w/2-4,b-h-5,w+8,2,shade);
    if(ped) s+=P(`M${x-w/2-6} ${b-h-12}L${x} ${b-h-12-w*.16}L${x+w/2+6} ${b-h-12}Z`,pc||col)+P(`M${x-w/2+10} ${b-h-15}L${x} ${b-h-12-w*.13}L${x+w/2-10} ${b-h-15}Z`,shade,'opacity=".5"');
    return s;
  };
  K.walls=(x0,x1,{h=50,col=C.stone2,top=C.stone3,towers=[],tw=34,th=80,round=true,roof=null,rc=C.terra}={})=>{
    let s=R(x0,-h,x1-x0,h,col)+merlons(x0,-h,x1-x0,Math.round((x1-x0)/14),8,7,col)+R(x0,-h*.35,x1-x0,2,top,'opacity=".6"');
    for(const tx of towers){ s+=round?R(tx-tw/2,-th,tw,th,col)+P(`M${tx-tw/2} ${-th}h${tw}`,'none'):R(tx-tw/2,-th,tw,th,col); s+=R(tx-tw/2+tw*.15,-th*.75,tw*.7,2,top,'opacity=".5"')+(roof?P(`M${tx-tw/2-3} ${-th}L${tx} ${-th-tw*(roof==='tall'?1.4:.8)}L${tx+tw/2+3} ${-th}Z`,rc):merlons(tx-tw/2,-th,tw,4,tw/4*.55,7,col))+R(tx-2.5,-th*.6,5,9,C.navy); }
    return s;
  };
  K.hill=(x0,x1,h,col,{peak=.5,y=0}={})=>{ const pk=x0+(x1-x0)*peak; return P(`M${x0} ${y}C${x0+(pk-x0)*.4} ${y-h*.2} ${pk-(pk-x0)*.45} ${y-h} ${pk} ${y-h}C${pk+(x1-pk)*.45} ${y-h} ${x1-(x1-pk)*.4} ${y-h*.2} ${x1} ${y}Z`,col); };
  K.rockHill=(x0,x1,h,col=C.rock,{y=0,seed=5}={})=>{ SEED=seed; let d=`M${x0} ${y}`; const n=9; for(let i=0;i<=n;i++){ const t=i/n, x=x0+(x1-x0)*t, k=Math.sin(Math.PI*t); d+=`L${f(x)} ${f(y-h*(k*.85+.15*rnd())*(i===0||i===n?0:1))}`; } return P(d+`L${x1} ${y}Z`,col); };
  K.palm=(x,{h=90,lean=6,col=C.green3}={})=>{
    const tx=x+lean, ty=-h; let s=L(`M${x} 0Q${x+lean*.2} ${-h*.5} ${tx} ${ty}`,'#9A7650',5);
    for(const [dx,dy] of [[-34,10],[-26,-8],[-8,-16],[12,-14],[30,-4],[34,12],[-18,16],[18,18]]) s+=P(`M${tx} ${ty}Q${tx+dx*.5} ${ty+dy*.5-10} ${tx+dx} ${ty+dy}Q${tx+dx*.45} ${ty+dy*.35-2} ${tx} ${ty}Z`,col);
    return s;
  };
  K.pine=(x,{h=60,col=C.green3,snow=false}={})=>tri(x-h*.32,0,h*.64,h*.55,col)+tri(x-h*.25,-h*.32,h*.5,h*.45,col)+tri(x-h*.17,-h*.62,h*.34,h*.38,col)+(snow?tri(x-h*.08,-h*.83,h*.16,h*.17,C.snow):'')+R(x-2,-4,4,4,'#7A5A3A');
  K.umbrellaPine=(x,{h=70}={})=>L(`M${x} 0Q${x+4} ${-h*.5} ${x+8} ${-h}`,'#8A6A48',5)+E(x+8,-h-6,38,12,C.green3)+E(x+2,-h-12,26,8,'#4F8A6C');
  K.cypress=(x,{h=70}={})=>P(`M${x} ${-h}C${x+9} ${-h*.6} ${x+9} ${-h*.15} ${x+5} 0H${x-5}C${x-9} ${-h*.15} ${x-9} ${-h*.6} ${x} ${-h}Z`,C.green3);
  K.boat=(x,{col=C.white,sail=false,mast=false,c2=C.red}={})=>P(`M${x-22} -8H${x+22}L${x+15} 2H${x-15}Z`,col)+R(x-22,-8,44,2,c2)+(mast||sail?L(`M${x} -8V-48`,C.navy,1.6):'')+(sail?P(`M${x+2} -46L${x+20} -12H${x+2}Z`,C.white):'');
  K.water=(y=0,{col=C.water,h=60,foam=true}={})=>R(-420,y,840,h,col)+(foam?L(`M-400 ${y+10}Q-300 ${y+4} -200 ${y+10}T0 ${y+10}T200 ${y+10}T400 ${y+10}`,C.foam,3,'opacity=".75"')+L(`M-380 ${y+26}Q-280 ${y+20} -180 ${y+26}T20 ${y+26}T220 ${y+26}T420 ${y+26}`,C.foam,2.5,'opacity=".55"'):'');
  K.mountains=(x0,x1,h,{col='#8EA6C6',snow=true,seed=2,y=0,n=4}={})=>{ SEED=seed; let d=`M${x0} ${y}`, caps=''; const step=(x1-x0)/n; for(let i=0;i<n;i++){ const px=x0+step*(i+.5)+(rnd()-.5)*step*.3, ph=h*(.6+rnd()*.4); d+=`L${f(px)} ${f(y-ph)}`; if(snow) caps+=P(`M${f(px-ph*.22)} ${f(y-ph*.78)}L${f(px)} ${f(y-ph)}L${f(px+ph*.22)} ${f(y-ph*.78)}L${f(px+ph*.08)} ${f(y-ph*.72)}L${f(px-ph*.06)} ${f(y-ph*.8)}Z`,C.snow,'opacity=".95"'); } return P(d+`L${x1} ${y}Z`,col)+caps; };
  K.volcano=(x,{w=520,h=170,col='#8C7564',snow=false,smoke=false,two=false}={})=>{
    let s=P(`M${x-w/2} 0L${x-w*.12} ${-h}Q${x} ${-h*1.04} ${x+w*.12} ${-h}L${x+w/2} 0Z`,col);
    if(two) s=P(`M${x-w/2} 0Q${x-w*.25} ${-h*.7} ${x-w*.1} ${-h}Q${x} ${-h*.92} ${x+w*.06} ${-h*.78}Q${x+w*.25} ${-h*.62} ${x+w/2} 0Z`,col);
    if(snow) s+=P(`M${x-w*.2} ${-h*.66}L${x-w*.12} ${-h}Q${x} ${-h*1.04} ${x+w*.12} ${-h}L${x+w*.2} ${-h*.66}L${x+w*.1} ${-h*.74}L${x} ${-h*.64}L${x-w*.09} ${-h*.75}Z`,C.snow);
    if(smoke) s+=O(x+6,-h-14,12,'#C9CED6','opacity=".9"')+O(x+22,-h-30,16,'#D7DBE1','opacity=".85"')+O(x+46,-h-44,20,'#E2E5EA','opacity=".75"');
    return s;
  };
  K.lighthouse=(x,{h=110,c1=C.white,c2=C.red,base=true}={})=>{ let s=P(`M${x-13} 0L${x-8} ${-h}H${x+8}L${x+13} 0Z`,c1); for(let i=1;i<4;i+=2) s+=P(`M${x-13+5*i/4} ${-h*i/4}L${x-13+5*(i+1)/4} ${-h*(i+1)/4}H${x+13-5*(i+1)/4}L${x+13-5*i/4} ${-h*i/4}Z`,c2); return s+R(x-12,-h-4,24,4,C.navy)+R(x-6,-h-16,12,12,C.yellow)+P(`M${x-8} ${-h-16}L${x} ${-h-26}L${x+8} ${-h-16}Z`,C.navy)+(base?R(x-22,-6,44,6,C.stone2):''); };
  K.ferris=(x,y,r,{col=C.navy,cab=C.red}={})=>{ let s=L(`M${x-r*.55} 0L${x} ${y}L${x+r*.55} 0`,col,4)+O(x,y,r,'none',`stroke="${col}" stroke-width="3"`); for(let i=0;i<12;i++){ const a=i/12*Math.PI*2, cx=x+Math.cos(a)*r, cy=y+Math.sin(a)*r; s+=L(`M${x} ${y}L${f(cx)} ${f(cy)}`,col,1.2)+E(cx,cy+3,4.5,3.5,cab); } return s+O(x,y,5,col); };
  K.windmill=(x,{h=70,col=C.white,roof='#8A6A48'}={})=>{ let s=P(`M${x-17} 0L${x-14} ${-h}H${x+14}L${x+17} 0Z`,col)+P(`M${x-16} ${-h}Q${x} ${-h-26} ${x+16} ${-h}Z`,roof)+P(`M${x-4} 0v-14a4 4 0 0 1 8 0v14Z`,C.navy); const cy=-h-4; for(let i=0;i<6;i++){ const a=i/6*Math.PI*2+.3, ex=x+Math.cos(a)*44, ey=cy+Math.sin(a)*44; s+=L(`M${x} ${cy}L${f(ex)} ${f(ey)}`,C.ink,1.6)+P(`M${f(x+Math.cos(a)*12)} ${f(cy+Math.sin(a)*12)}L${f(ex)} ${f(ey)}L${f(ex+Math.cos(a+1.3)*12)} ${f(ey+Math.sin(a+1.3)*12)}Z`,C.white,'opacity=".9"'); } return s+O(x,cy,4,C.ink); };
  K.minaret=(x,{h=170,col=C.white,cap=C.lead,w=9}={})=>R(x-w/2,-h,w,h,col)+R(x-w*.85,-h*.62,w*1.7,4,col)+R(x-w*.85,-h*.82,w*1.7,4,col)+P(`M${x-w/2} ${-h}L${x} ${-h-w*3.2}L${x+w/2} ${-h}Z`,cap)+L(`M${x} ${-h-w*3.2}v-8`,C.gold,1.5);
  K.cable=(x0,x1,ty,dy,col)=>L(`M${x0} ${ty}Q${(x0+x1)/2} ${dy*2-ty} ${x1} ${ty}`,col,2.5);
  K.tram=(x,{col=C.yellow}={})=>R(x-34,-30,68,26,col,'rx="6"')+R(x-34,-14,68,4,C.white)+wins(x-29,-26,5,1,12,0,9,9,C.navy)+O(x-20,-3,4,C.navy)+O(x+20,-3,4,C.navy)+L(`M${x} -30l-10 -14h20`,C.navy,1.4);
  K.aurora=()=>P('M-420 -220C-260 -280 -120 -150 40 -230S300 -280 420 -200L420 -170C300 -250 160 -130 40 -200S-260 -250 -420 -190Z','#7FE0B0','opacity=".55"')+P('M-420 -180C-240 -240 -80 -120 100 -190S320 -230 420 -160L420 -145C320 -210 140 -105 100 -170S-240 -215 -420 -165Z','#9AE6D0','opacity=".4"');
  K.gondola=(x)=>P(`M${x-40} -6Q${x} 6 ${x+40} -6Q${x+46} -14 ${x+42} -18Q${x+38} -8 ${x+30} -6Z`,C.ink)+L(`M${x+22} -10L${x+30} -38`,C.ink,1.5)+P(`M${x+27} -38h7v-11h-7Z`,C.red)+O(x+30,-52,3,C.ink);

  /* ---------- landmarks (centred on x) ---------- */
  const M={};
  M.colosseum=(x,{w=320,h=125,ruin=true,col=C.stone}={})=>{
    const l=x-w/2, r=x+w/2, body=ruin?`M${l} 0V${-h}H${x+w*.12}L${x+w*.22} ${-h*.78}L${x+w*.3} ${-h*.7}L${r} ${-h*.56}V0Z`:`M${l} 0V${-h}H${r}V0Z`;
    let s=(ruin?R(x,-h*.86,w*.48,h*.86,C.stone3):'')+P(body,col);
    const inner=arches(l+10,-h*.3,Math.floor((w-14)/22),22,13,h*.26,C.ink)+arches(l+10,-h*.62,Math.floor((w-14)/22),22,13,h*.24,C.ink)+wins(l+14,-h*.9,Math.floor((w-20)/30),1,30,0,7,10,C.ink);
    return s+`<clipPath id="cc"><path d="${body}"/></clipPath><g clip-path="url(#cc)" opacity=".85">${inner}${R(l,-h*.35,w,3,C.stone3)+R(l,-h*.66,w,3,C.stone3)+R(l,-h*.82,w,3,C.stone3)}</g>`+arches(l+10,-h*.3+h*.32,0,22,13,h*.26,C.ink);
  };
  M.sagrada=(x)=>{
    const spire=(cx,h,w,c)=>P(`M${cx-w/2} 0V${-h*.55}Q${cx-w/2} ${-h*.92} ${cx} ${-h}Q${cx+w/2} ${-h*.92} ${cx+w/2} ${-h*.55}V0Z`,c)+L(`M${cx} ${-h*.25}V${-h*.78}`,C.ink,2,'stroke-dasharray="3 7" opacity=".7"')+O(cx,-h-5,5,[C.gold,C.red,C.yellow][Math.round(h)%3]);
    let s=R(x-120,-78,240,78,C.stone3)+tri(x-112,-78,64,40,C.stone2)+tri(x+48,-78,64,40,C.stone2)+tri(x-32,-78,64,52,C.stone2);
    for(const [dx,h,w] of [[-95,150,22],[-70,182,24],[70,182,24],[95,150,22],[-42,205,26],[42,205,26]]) s+=spire(x+dx,h,w,C.stone2);
    s+=spire(x,248,34,C.stone)+L(`M${x} -258v-20M${x-8} -270h16`,C.white,3);
    return s+arches(x-24,-50,3,17,11,44,C.ink);
  };
  M.eiffel=(x,{h=245}={})=>{
    const k=h/240, out=`M${x-72*k} 0Q${x-46*k} ${-62*k} ${x-30*k} ${-82*k}L${x-15*k} ${-150*k}L${x-5*k} ${-212*k}L${x} ${-240*k}L${x+5*k} ${-212*k}L${x+15*k} ${-150*k}L${x+30*k} ${-82*k}Q${x+46*k} ${-62*k} ${x+72*k} 0H${x+50*k}Q${x} ${-66*k} ${x-50*k} 0Z`;
    return `<defs><pattern id="lat" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 0L8 8M8 0L0 8" stroke="#6A7EA6" stroke-width="1"/></pattern></defs>`+P(out,'#4A5B7E')+P(out,'url(#lat)')+R(x-40*k,-86*k,80*k,7*k,C.navy)+R(x-20*k,-152*k,40*k,6*k,C.navy)+R(x-7*k,-214*k,14*k,5*k,C.navy)+L(`M${x} ${-240*k}v${-14*k}`,C.navy,2);
  };
  M.bigBen=(x)=>{
    let s=K.ferris(x-150,-100,88,{col:C.slate,cab:C.white});
    s+=R(x+18,-62,150,62,C.sand)+wins(x+26,-54,9,2,16,22,6,12,C.stone3);
    for(let i=0;i<10;i++) s+=tri(x+20+i*15,-62,8,14,C.sand);
    s+=R(x-17,-172,34,172,C.sand)+R(x-21,-190,42,20,C.sand)+O(x,-180,13,C.white)+L(`M${x} -180v-9M${x} -180h7`,C.navy,1.8)+R(x-14,-205,28,15,C.sand)+P(`M${x-17} -205L${x} -250L${x+17} -205Z`,C.navy)+L(`M${x} -250v-10`,C.navy,2);
    for(let i=0;i<5;i++) s+=R(x-12+i*6,-165,2,140,C.stone3,'opacity=".7"');
    return s;
  };
  M.acropolis=(x)=>{
    let s=K.rockHill(x-250,x+250,72,'#C8B08A',{seed:9});
    return s+G(`translate(0 -66)`,K.columns(x,0,{w:200,h:52,n:8,col:C.cream,shade:C.stone3,ped:true}));
  };
  M.pisa=(x)=>{
    let s=R(x-190,-56,120,56,C.cream)+tri(x-194,-56,128,24,C.cream)+K.dome(x-130,-70,{r:20,col:C.lead,lantern:true,dc:C.cream})+arches(x-184,-46,7,16,10,26,C.stone3);
    let t=R(x-24,-180,48,180,'#F4EDDD')+R(x-17,-200,34,20,'#F4EDDD');
    for(let i=0;i<7;i++) t+=arches(x-22,-176+i*25,5,9,6,16,C.stone3)+R(x-24,-180+i*25,48,2,C.stone2);
    return s+G(`rotate(5 ${x} 0)`,t);
  };
  M.florence=(x)=>{
    let s=R(x-140,-62,190,62,C.cream);
    for(let i=0;i<5;i++) s+=R(x-140,-58+i*12,190,2,C.green,'opacity=".7"');
    s+=K.dome(x-40,-62,{r:56,col:C.terra,drum:28,dc:C.cream,ribs:4,rib:C.white,lc:C.cream,tall:1.15});
    s+=R(x+92,-185,32,185,C.cream)+wins(x+97,-170,2,6,14,26,7,14,C.green)+R(x+90,-190,36,6,C.stone3);
    return s+K.cypress(x-170,{h:60})+K.cypress(x+150,{h:70});
  };
  M.milanDuomo=(x)=>{
    let s=P(`M${x-140} 0V-80L${x} -118L${x+140} -80V0Z`,'#EDE5D6')+L(`M${x-140} -80L${x} -118L${x+140} -80`,'#BFB29A',2);
    for(let i=0;i<=14;i++){ const px=x-140+i*20, top=-80-(i<=7?i:14-i)*5.4; s+=P(`M${px-3} ${top}L${px} ${top-30-(i%3)*8}L${px+3} ${top}Z`,'#C9BCA4')+R(px-2,top,4,-top,'#D9CEBA'); }
    s+=P(`M${x-5} -118L${x} -218L${x+5} -118Z`,'#C9BCA4')+P(`M${x-2} -218l2 -10l2 10Z`,C.gold);
    return s+arches(x-110,-70,6,40,12,52,C.stone3)+P(`M${x-10} 0v-34a10 10 0 0 1 20 0v34Z`,C.ink);
  };
  M.cologne=(x)=>{
    const col='#7E8899';
    let s=R(x-120,-90,240,90,col)+tri(x-50,-90,100,40,'#6E7889');
    for(const dx of [-50,50]){ s+=R(x+dx-24,-170,48,170,col)+P(`M${x+dx-24} -170L${x+dx} -265L${x+dx+24} -170Z`,col)+L(`M${x+dx-10} -160V-30M${x+dx+10} -160V-30`,'#5F6A7C',2)+arches(x+dx-14,-150,2,16,10,40,'#4F5A6C'); for(let k=0;k<4;k++) s+=P(`M${x+dx-28+k*18} -170l3 -18l3 18Z`,col); }
    return s+arches(x-110,-70,4,22,12,44,'#4F5A6C')+arches(x+24,-70,4,22,12,44,'#4F5A6C');
  };
  M.stephansdom=(x)=>{
    let s=R(x-40,-60,190,60,'#CDBB97')+P(`M${x-40} -60L${x-20} -128H${x+130}L${x+150} -60Z`,C.yellow)+`<defs><pattern id="zz" width="16" height="12" patternUnits="userSpaceOnUse"><path d="M0 12L8 2L16 12" stroke="${C.green3}" stroke-width="3" fill="none"/></pattern></defs>`+P(`M${x-40} -60L${x-20} -128H${x+130}L${x+150} -60Z`,'url(#zz)');
    s+=R(x-70,-120,40,120,'#B9A684')+P(`M${x-70} -120L${x-50} -255L${x-30} -120Z`,'#B9A684')+L(`M${x-50} -235V-120`,'#8F7D5E',1.5,'stroke-dasharray="4 5"');
    return s+K.ferris(x+225,-82,62,{col:C.slate,cab:C.red});
  };
  M.tyn=(x)=>{
    let s=R(x-120,-70,240,70,C.cream)+K.house(x-120,{w:80,h:70,col:C.cream,roof:'step',rc:C.cream,door:false})+K.house(x+40,{w:80,h:70,col:'#F1D9B5',roof:'bell',door:false});
    for(const dx of [-30,30]){ s+=R(x+dx-17,-140,34,140,'#5D6478')+P(`M${x+dx-19} -140L${x+dx} -215L${x+dx+19} -140Z`,'#3E4559'); for(const ex of [-19,19]) s+=P(`M${x+dx+ex-4} -140L${x+dx+ex} -172L${x+dx+ex+4} -140Z`,'#3E4559')+O(x+dx+ex,-174,2.5,C.gold); s+=O(x+dx,-218,3,C.gold); }
    return s;
  };
  M.parliamentHU=(x)=>{
    let s=R(x-240,-58,480,58,'#EFE6D2')+R(x-240,-66,480,8,C.terra)+arches(x-232,-48,22,21.5,10,34,C.stone3);
    for(let i=0;i<=16;i++) s+=P(`M${x-240+i*30-2} -66l2 -18l2 18Z`,'#EFE6D2');
    for(const dx of [-70,70]) s+=R(x+dx-7,-140,14,74,'#EFE6D2')+P(`M${x+dx-8} -140L${x+dx} -172L${x+dx+8} -140Z`,C.terra);
    s+=K.dome(x,-66,{r:44,col:C.terra,drum:30,dc:'#EFE6D2',ribs:4,rib:'#EFE6D2',lantern:false,tall:1.25})+P(`M${x-6} -150L${x} -200L${x+6} -150Z`,C.terra);
    return s+K.water(0,{col:C.water,h:60});
  };
  M.mosque=(x,{col='#BCC3D0',cap=C.lead,minarets=[-150,-118,118,150]}={})=>{
    let s='';
    for(const m of minarets) s+=K.minaret(x+m,{h:180,col,cap});
    s+=R(x-100,-62,200,62,col)+arches(x-90,-50,8,23,13,30,'#7D879B');
    for(const dx of [-78,78]) s+=K.dome(x+dx,-62,{r:24,col:cap,lantern:false});
    for(const dx of [-44,44]) s+=K.dome(x+dx,-80,{r:34,col:cap,lantern:false})+R(x+dx-34,-80,68,18,col);
    return s+R(x-58,-104,116,42,col)+K.dome(x,-104,{r:62,col:cap,lantern:false,tall:.9})+L(`M${x} -160v-14`,C.gold,2);
  };
  M.canal=(x,{w=460,cols=['#7A4B36','#5D3B2E','#B7814F','#3E3A3F','#8C5A3C','#A8693E'],roofs=['step','bell','neck','gable'],win=C.white,water=true,boat=true,seed=4,h=[100,150]}={})=>{
    let s=K.row(x-w/2,x+w/2,{cols,roofs,h,rc:'#5D3B2E',win,seed,gap:0});
    if(water) s+=K.water(0,{col:C.water2})+(boat?K.boat(x+60,{col:C.white,c2:C.green}):'');
    return s;
  };
  M.santorini=(x)=>{
    let s=K.water(-8,{col:'#2F86C2'})+P(`M${x-420} 0V-120Q${x-260} -150 ${x-120} -110Q${x} -80 ${x+60} -40Q${x+90} -10 ${x+110} 0Z`,'#B07A5E');
    SEED=12; for(let i=0;i<22;i++){ const hx=x-300+rnd()*350, hy=-118+((hx-(x-300))/350)*90+rnd()*14; s+=R(hx,hy-18,22+rnd()*14,20+rnd()*8,C.white); }
    for(const [dx,dy] of [[-160,-110],[-40,-76],[-230,-122]]) s+=R(x+dx-14,dy,28,20,C.white)+P(`M${x+dx-14} ${dy}A14 14 0 0 1 ${x+dx+14} ${dy}Z`,'#2E6DB4')+L(`M${x+dx} ${dy-14}v-8M${x+dx-3} ${dy-19}h6`,C.white,1.5);
    return s;
  };
  M.windmills=(x)=>{
    let s=R(x-260,-36,520,36,C.white);
    for(const [dx,h] of [[-150,72],[-40,84],[70,72]]) s+=K.windmill(x+dx,{h});
    return s+wins(x-250,-28,14,1,38,0,8,12,'#2E6DB4');
  };
  M.edinburgh=(x)=>{
    let s=K.rockHill(x-300,x+300,110,C.rock2,{seed:7})+P(`M${x-300} 0Q${x-200} -60 ${x-120} -70L${x+160} -80Q${x+240} -50 ${x+300} 0Z`,C.green3,'opacity=".6"');
    s+=G('translate(0 -100)',K.walls(x-170,x+150,{h:44,col:'#9C958C',top:'#7C766E',towers:[x-140,x-20,x+110],tw:32,th:74})+K.house(x-90,{w:60,h:62,col:'#A9A298',rc:'#5F5A54',door:false})+K.tower(x+40,{w:26,h:96,col:'#A9A298',roof:'pyramid',rc:'#5F5A54',belfry:false,top:'flag'}));
    return s;
  };
  M.suspension=(x,{col=C.red,span=300,th=180,deck=-70,stone=false,water=true}={})=>{
    const a=x-span/2, b=x+span/2; let s=water?K.water(-10,{col:C.water}):'';
    const tower=(tx)=>stone?R(tx-16,-th,32,th,C.stone2)+R(tx-10,-th*.65,20,th*.35,C.stone3):R(tx-9,-th,6,th,col)+R(tx+3,-th,6,th,col)+R(tx-9,-th+10,18,6,col)+R(tx-9,-th*.55,18,6,col);
    s+=R(x-420,deck-6,840,8,stone?C.slate:col);
    s+=L(`M${x-420} ${deck+20}Q${a-60} ${deck-40} ${a} ${-th+6}`,col,2.5)+K.cable(a,b,-th+6,deck-6,col)+L(`M${b} ${-th+6}Q${b+60} ${deck-40} ${x+420} ${deck+20}`,col,2.5);
    for(let i=1;i<14;i++){ const t=i/14, xx=a+t*span, yy=(-th+6)*(1-4*t*(1-t))+(deck-6)*4*t*(1-t); s+=L(`M${f(xx)} ${f(yy)}V${deck-4}`,col,1); }
    return s+tower(a)+tower(b);
  };
  M.archBridge=(x,{col='#4A4F5C',span=420,rise=160,deck=null,lower=-30,water=true,arch=true}={})=>{
    const a=x-span/2, b=x+span/2; let s=water?K.water(-6,{col:C.water}):'';
    s+=L(`M${a} 0Q${x} ${-rise*2} ${b} 0`,col,9)+L(`M${a+14} 0Q${x} ${-rise*2+30} ${b-14} 0`,col,4,'opacity=".7"');
    for(let i=1;i<12;i++){ const t=i/12, xx=a+t*span, yy=-rise*4*t*(1-t); s+=L(`M${f(xx)} ${f(yy)}L${f(xx)} ${deck!=null&&deck<yy?deck:yy}`,col,1.5); }
    if(deck!=null) s+=R(x-420,deck-6,840,7,col);
    if(lower!=null) s+=R(a-10,lower-6,span+20,6,col);
    return s;
  };
  M.belem=(x)=>{
    let s=K.water(-8,{col:C.water})+R(x-70,-56,140,50,'#EDE2C8')+merlons(x-70,-56,140,9,9,8,'#EDE2C8')+R(x-30,-150,60,100,'#EDE2C8')+merlons(x-30,-150,60,5,7,8,'#EDE2C8')+arches(x-18,-128,2,22,12,26,C.ink)+R(x-30,-100,60,4,C.stone3);
    for(const dx of [-30,30]) s+=R(x+dx-6,-162,12,16,'#EDE2C8')+P(`M${x+dx-7} -162A7 8 0 0 1 ${x+dx+7} -162Z`,'#EDE2C8');
    for(const dx of [-70,70]) s+=R(x+dx-6,-70,12,14,'#EDE2C8')+P(`M${x+dx-7} -70A7 8 0 0 1 ${x+dx+7} -70Z`,'#EDE2C8');
    return s;
  };
  M.lisbon=(x)=>G(`translate(${-x*.4+60} 0) scale(.65) translate(${x*.6} -60)`,M.suspension(x,{col:'#C2452D',span:320,th:150,deck:-60,water:false}))+M.belem(x-60)+K.tram(x+150);
  M.giralda=(x)=>{
    let s=R(x+20,-70,170,70,'#D9BE8E')+arches(x+30,-58,6,26,14,40,C.stone3)+R(x-30,-182,60,182,'#D7A875');
    s+=`<defs><pattern id="sb" width="12" height="14" patternUnits="userSpaceOnUse"><path d="M6 0L12 7L6 14L0 7Z" stroke="#B7895A" stroke-width="1.3" fill="none"/></pattern></defs>`+R(x-24,-170,48,110,'url(#sb)');
    s+=R(x-20,-222,40,40,C.cream)+arches(x-15,-216,2,18,12,24,C.ink)+R(x-13,-246,26,24,C.cream)+R(x-8,-262,16,16,C.cream)+P(`M${x-6} -262Q${x} -280 ${x+6} -262Z`,C.gold)+P(`M${x-2} -280l2 -14l3 14Z`,C.gold);
    return s+K.palm(x-110,{h:96,lean:-8})+K.palm(x+230,{h:84,lean:6});
  };
  M.niceProm=(x)=>{
    let s=K.water(-6,{col:'#3B8DC9'})+R(x-260,-14,520,8,C.stone2);
    s+=R(x-40,-128,200,114,C.white)+wins(x-32,-118,9,4,22,22,10,12,C.navy)+R(x+100,-170,52,42,C.white)+P(`M${x+98} -170Q${x+126} -230 ${x+154} -170Z`,C.pink)+O(x+126,-216,3,C.gold);
    for(const dx of [-220,-140,-70,200,250]) s+=K.palm(x+dx,{h:110,lean:dx>0?6:-6});
    return s;
  };
  M.marseille=(x)=>{
    let s=K.rockHill(x-300,x+300,120,'#C9B48C',{seed:4})+K.water(-8,{col:C.water});
    const b=-112; s+=G(`translate(0 ${b}) scale(1.5) translate(0 0)`,R(x-60,-40,120,40,C.cream)+wins(x-56,-36,6,1,20,0,10,4,C.green3)+R(x-14,-120,28,80,C.cream)+R(x-14,-100,28,4,C.green3)+R(x-14,-70,28,4,C.green3)+arches(x-9,-110,1,18,18,24,C.ink)+K.dome(x-34,-40,{r:14,col:C.cream,lantern:false})+K.dome(x+34,-40,{r:14,col:C.cream,lantern:false})+P(`M${x-5} -120l3 -28h4l3 28Z`,C.gold)+O(x,-152,4,C.gold));
    return s+K.boat(x-190,{mast:true})+K.boat(x-110,{sail:true})+K.boat(x+160,{mast:true,c2:C.blue});
  };
  M.brandenburg=(x)=>{
    let s=R(x+120,-240,8,240,'#9AA4B5')+O(x+124,-168,24,'#9AA4B5')+R(x+120,-196,8,16,'#9AA4B5')+L(`M${x+124} -240v-26`,C.red,3);
    s+=K.columns(x-40,0,{w:200,h:82,n:6,col:'#E5D6B4',shade:C.stone3,ped:false,steps:false})+R(x-150,-110,220,18,'#E5D6B4')+R(x-140,-60,40,60,'#E5D6B4')+R(x+20,-60,40,60,'#E5D6B4');
    return s+P(`M${x-62} -110l4 -14l8 -6l4 6h22l6 -8l4 8l4 14Z`,C.copper)+P(`M${x-44} -134l6 -14l4 10Z`,C.copper);
  };
  M.munich=(x)=>{
    let s=K.mountains(-420,420,90,{col:'#B4C3D8',seed:5,y:-30})+R(x-70,-90,140,90,'#B8664A')+tri(x-74,-90,148,64,'#8F4A33');
    for(const dx of [-42,42]) s+=R(x+dx-20,-180,40,180,'#B8664A')+wins(x+dx-6,-160,1,5,0,26,12,14,C.ink)+P(`M${x+dx-20} -180C${x+dx-24} -210 ${x+dx-12} -224 ${x+dx} -228C${x+dx+12} -224 ${x+dx+24} -210 ${x+dx+20} -180Z`,C.copper)+L(`M${x+dx} -228v-10`,C.gold,2);
    return s+K.row(x-260,x-80,{seed:8,h:[60,85],cols:[C.cream,C.yellow,C.pink]})+K.row(x+80,x+260,{seed:9,h:[60,85],cols:[C.pink,C.cream,C.green2]});
  };
  M.elbphil=(x)=>{
    let s=K.water(-6,{col:C.water2})+R(x-160,-90,320,84,'#9B5136')+wins(x-150,-82,16,3,19.5,24,10,14,'#6F3624');
    s+=P(`M${x-160} -90V-140Q${x-120} -170 ${x-80} -150Q${x-40} -190 ${x} -160Q${x+40} -200 ${x+80} -158Q${x+120} -184 ${x+160} -150V-90Z`,'#BFD6EA');
    for(let i=0;i<5;i++) s+=L(`M${x-160} ${-100-i*9}Q${x} ${-110-i*14} ${x+160} ${-100-i*9}`,C.white,1.4,'opacity=".8"');
    return s+K.boat(x+220,{mast:true});
  };
  M.skyline=(x,{seed=6,n=8,river=true}={})=>{
    SEED=seed; let s='';
    for(let i=0;i<n;i++){ const w=30+rnd()*24, h=110+rnd()*120, xx=x-230+i*(460/n); const col=[C.blue,'#6D8FB8',C.slate,'#8FAACB'][i%4]; s+=R(xx,-h,w,h,col)+wins(xx+5,-h+8,Math.floor((w-6)/8),Math.floor((h-16)/12),8,12,4,6,'#CFE0F2'); if(rnd()>.6) s+=P(`M${xx+w/2-2} ${-h}l2 -26l2 26Z`,col); }
    return s+(river?K.water(-4,{col:C.water2}):'');
  };
  M.stockholm=(x)=>{
    let s=K.water(-6,{col:C.water})+R(x-140,-70,220,64,'#A85A3E')+arches(x-130,-30,9,24,14,24,'#7E3F2B')+R(x+40,-200,46,194,'#A85A3E')+wins(x+50,-180,2,4,18,30,8,16,'#7E3F2B')+R(x+44,-226,38,26,C.copper)+P(`M${x+44} -226L${x+63} -246L${x+82} -226Z`,C.copper)+L(`M${x+63} -246v-16`,C.gold,2);
    for(const dx of [-8,0,8]) s+=P(`M${x+63+dx-4} -264l2 -5l2 3l2 -3l2 5Z`,C.gold);
    return s+K.boat(x-210,{sail:true})+K.row(x+110,x+260,{seed:3,h:[50,80],cols:[C.yellow,C.terra,C.cream]});
  };
  M.arctic=(x)=>{
    let s=K.mountains(-420,420,170,{col:'#5D6E99',seed:11,y:-10,n:5})+K.water(-8,{col:'#33497A'});
    for(let i=0;i<6;i++){ const w=150-i*18, h=150-i*18; s+=P(`M${x-w/2} -8L${x} ${-8-h}L${x+w/2} -8Z`,i%2?'#E9EEF6':C.white); }
    return s+L(`M${x} -158v-14M${x-5} -166h10`,C.gold,2);
  };
  M.helsinki=(x)=>{
    let s=R(x-170,-30,340,30,C.stone2)+R(x-150,-38,300,8,C.stone3)+K.columns(x,-38,{w:120,h:60,n:6,col:C.white,shade:'#D7DCE4',ped:true,steps:false})+R(x-90,-122,180,24,C.white);
    s+=K.dome(x,-122,{r:40,col:C.copper,drum:30,dc:C.white,lc:C.white});
    for(const dx of [-80,80]) s+=R(x+dx-10,-140,20,22,C.white)+K.dome(x+dx,-140,{r:12,col:C.copper,lantern:false});
    return s;
  };
  M.hallgrim=(x)=>{
    let s=K.mountains(-420,420,110,{col:'#9FB0C8',seed:3,y:-20,n:5});
    for(let i=0;i<7;i++){ const h=36+i*21, w=11; s+=R(x-30-(7-i)*w,-h,w,h,'#D9DCE0')+R(x+30+(6-i)*w,-h,w,h,'#D9DCE0')+R(x-30-(7-i)*w+w-2,-h,2,h,'#BFC4CC')+R(x+30+(6-i)*w,-h,2,h,'#BFC4CC'); }
    s+=R(x-30,-200,60,200,'#E4E6EA')+P(`M${x-30} -200L${x} -246L${x+30} -200Z`,'#E4E6EA')+L(`M${x} -246v-12M${x-4} -252h8`,C.navy,1.5)+O(x,-186,9,C.white,'stroke="#9AA1AE"')+arches(x-12,-170,1,24,24,40,'#6E7484')+P(`M${x-14} 0v-40a14 14 0 0 1 28 0v40Z`,'#6E7484');
    return s;
  };
  M.tallinn=(x)=>{
    let s=K.walls(x-220,x+220,{h:56,col:'#B9AE9C',top:'#8E8576',towers:[x-170,x-60,x+90,x+190],tw:30,th:90,roof:'tall',rc:'#C0563A'});
    s+=R(x+10,-130,34,130,'#B9AE9C')+P(`M${x+8} -130L${x+27} -250L${x+46} -130Z`,C.copper)+O(x+27,-253,3,C.gold);
    return s+K.row(x-220,x-120,{seed:6,h:[50,70],cols:[C.yellow,C.pink,C.green2],rc:'#C0563A'});
  };
  M.riga=(x)=>{
    let s=K.house(x-150,{w:90,h:110,col:'#B85A3C',roof:'step',door:true,win:C.white})+K.row(x+50,x+240,{seed:5,h:[70,105],cols:[C.yellow,C.blue2,C.cream,C.pink],rc:C.terra});
    s+=R(x-40,-140,60,140,'#A05A3E')+R(x-34,-170,48,30,'#A05A3E')+P(`M${x-34} -170Q${x-10} -190 ${x-22} -205L${x-10} -205Q${x-26} -220 ${x-10} -236L${x-10} -290L${x+2} -236Q${x+18} -220 ${x+2} -205L${x+14} -205Q${x+2} -190 ${x+14} -170Z`,C.copper)+O(x-4,-292,3,C.gold);
    return s;
  };
  M.liver=(x)=>{
    let s=K.water(-6,{col:C.water2})+R(x-110,-130,220,124,'#A7A9AE')+wins(x-100,-120,11,5,20,22,8,12,'#6C7079');
    for(const dx of [-75,75]) s+=R(x+dx-18,-190,36,60,'#A7A9AE')+O(x+dx,-170,12,C.white)+L(`M${x+dx} -170v-8M${x+dx} -170h6`,C.navy,1.5)+K.dome(x+dx,-190,{r:18,col:'#8C9095',lantern:false})+P(`M${x+dx-10} -214l6 -10l4 4l6 -12l2 10l6 2l-10 6Z`,C.copper);
    return s;
  };
  M.dublin=(x)=>{
    let s=K.row(x-260,x+260,{seed:2,h:[70,110],cols:['#B9603F','#C98B4A','#7E8F7A','#A35D4A','#E2C08F'],roof:['flat'],rc:'#7E6A5A'})+K.water(-6,{col:C.water2});
    return s+L(`M${x-150} -6Q${x} -70 ${x+150} -6`,C.white,6)+L(`M${x-150} -26H${x+150}`,C.white,3)+L(`M${x-130} -26V-44M${x+130} -26V-44M${x} -48V-62`,C.navy,1.6)+O(x-130,-46,3,C.yellow)+O(x+130,-46,3,C.yellow);
  };
  M.cliffs=(x,{col='#7A6E62',top=C.green,tower=true}={})=>{
    let s=K.water(-8,{col:C.water2})+P(`M${x-420} -8V-170L${x-160} -160L${x-40} -120L${x+60} -104L${x+130} -60L${x+170} -8Z`,col)+P(`M${x-420} -170L${x-160} -160L${x-40} -120L${x+60} -104L${x+130} -60L${x+128} -70L${x+56} -114L${x-42} -132L${x-160} -172L${x-420} -184Z`,top);
    for(let i=0;i<5;i++) s+=L(`M${x-400+i*70} -150V-20`,'#685D52',2,'opacity=".6"');
    return s+(tower?R(x-190,-196,16,26,C.stone2)+merlons(x-190,-196,16,3,3,4,C.stone2):'');
  };
  M.twoTowers=(x)=>K.row(x-260,x+260,{seed:4,h:[50,80],cols:[C.terra,'#D9935B',C.yellow,'#C77B54'],roof:['hip'],rc:'#A44E32'})+R(x-40,-225,26,225,'#B6704D')+R(x-44,-231,34,8,'#B6704D')+G(`rotate(4 ${x+20} 0)`,R(x+8,-150,24,150,'#B6704D'))+arches(x-150,-30,10,30,16,30,'#8F4E33');
  M.mole=(x)=>K.mountains(-420,420,120,{col:'#B4C3D8',seed:7,y:-20})+R(x-60,-80,120,80,'#D9CDB5')+K.columns(x,0,{w:110,h:60,n:8,col:'#E8DFCB',shade:C.stone3,ped:false,steps:false})+P(`M${x-50} -80Q${x-30} -120 ${x-12} -170H${x+12}Q${x+30} -120 ${x+50} -80Z`,'#9AA3B1')+R(x-12,-196,24,26,'#E8DFCB')+P(`M${x-6} -196L${x} -250L${x+6} -196Z`,'#9AA3B1')+O(x,-251,3,C.gold);
  M.venice=(x)=>{
    let s=R(x-200,-90,250,84,'#F0D8C8')+arches(x-196,-30,12,20.5,13,24,'#A9776A');
    s+=`<defs><pattern id="dp" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M5 0L10 5L5 10L0 5Z" fill="#E7C2AE"/></pattern></defs>`+R(x-200,-90,250,56,'url(#dp)')+wins(x-186,-80,8,1,30,0,12,18,'#A9776A');
    s+=R(x+90,-180,34,174,'#B6603F')+R(x+86,-202,42,24,C.cream)+arches(x+92,-198,2,16,10,18,C.ink)+P(`M${x+86} -202L${x+107} -236L${x+128} -202Z`,C.copper)+O(x+107,-240,3,C.gold);
    return s+K.water(-6,{col:'#4C9BB5'})+K.gondola(x-60)+K.gondola(x+200);
  };
  M.naples=(x)=>K.volcano(x-60,{w:560,h:150,col:'#8E9BB6',two:true})+K.water(-8,{col:C.water})+R(x-240,-56,120,48,'#D9C8A6')+merlons(x-240,-56,120,8,8,8,'#D9C8A6')+K.umbrellaPine(x+170,{h:80})+K.row(x+40,x+140,{seed:2,h:[40,60],cols:[C.yellow,C.pink,C.terra]}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -8)"');
  M.etna=(x)=>K.volcano(x,{w:640,h:175,col:'#7D7380',snow:true,smoke:true})+K.row(x-260,x+260,{seed:11,h:[40,64],cols:[C.cream,'#D9C8A6',C.yellow,C.pink],rc:C.terra})+K.dome(x-60,-64,{r:26,col:C.lead,drum:16,dc:C.cream})+K.palm(x+150,{h:90});
  M.palermo=(x)=>R(x-120,-80,240,80,'#D9BC8C')+arches(x-110,-60,6,40,16,40,'#A98A5C')+[[-80,-80,22],[-20,-80,26],[40,-80,22],[100,-80,18],[-50,-120,18]].map(([dx,y,r])=>R(x+dx-r,y-6,r*2,6,'#D9BC8C')+P(`M${x+dx-r} ${y-6}A${r} ${r} 0 0 1 ${x+dx+r} ${y-6}Z`,'#C9473A')).join('')+R(x-70,-120,40,40,'#D9BC8C')+K.palm(x-210,{h:110})+K.palm(x+200,{h:96});
  M.split=(x)=>K.water(-8,{col:C.water})+R(x-260,-16,520,8,C.stone2)+K.row(x-200,x-40,{seed:3,h:[50,70],cols:[C.cream,'#E8D8B8'],rc:C.terra})+K.row(x+60,x+240,{seed:4,h:[50,70],cols:['#E8D8B8',C.cream],rc:C.terra})+(()=>{ let s=''; const ws=[56,50,44,38,32]; let y=-16; ws.forEach((w,i)=>{ s+=R(x+10-w/2,y-34,w,34,C.cream)+arches(x+10-w/2+6,y-30,2,w/2-3,w/4,22,C.ink); y-=34; }); return s+P(`M${x-8} ${y}L${x+10} ${y-40}L${x+28} ${y}Z`,C.stone3); })()+K.palm(x-110,{h:80})+K.palm(x+120,{h:86});
  M.dubrovnik=(x)=>K.water(-8,{col:'#2F86C2'})+K.row(x-230,x+200,{seed:7,h:[60,90],cols:['#EDE0C6','#E2D2B0'],rc:'#C25A35',roofs:['hip']}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -30)"')+K.walls(x-260,x+240,{h:46,col:'#D6C6A2',top:'#B9A780',towers:[x+160],tw:40,th:80})+G('translate(0 0)',R(x-260,-150,60,104,'#D6C6A2')+merlons(x-260,-150,60,5,7,8,'#D6C6A2'))+K.tower(x+40,{w:22,h:130,col:'#E5D7B6',roof:'dome',rc:C.copper,top:'cross'});
  M.whiteTower=(x)=>K.water(-8,{col:C.water})+R(x-260,-16,520,8,C.stone2)+R(x-50,-160,100,144,C.white)+merlons(x-50,-160,100,8,7,8,C.white)+R(x-50,-120,100,3,C.stone2)+R(x-22,-190,44,30,C.white)+merlons(x-22,-190,44,4,6,7,C.white)+wins(x-40,-140,5,4,18,30,5,10,C.navy)+L(`M${x} -197v-22`,C.navy,1.5)+P(`M${x} -219l16 5l-16 6Z`,'#2E6DB4')+K.palm(x-150,{h:90})+K.palm(x+150,{h:84});
  M.rhodes=(x)=>K.water(-8,{col:C.water})+K.walls(x-240,x+240,{h:70,col:'#D8C29A',top:'#B9A27A',towers:[x-30,x+30],tw:44,th:120})+arches(x-14,-52,1,28,28,44,C.ink)+K.windmill(x-170,{h:64})+K.windmill(x+170,{h:64});
  M.fortSea=(x,{bell=true}={})=>K.water(-8,{col:C.water})+K.rockHill(x-240,x+160,80,'#A09382',{seed:3})+G('translate(0 -70)',K.walls(x-140,x+80,{h:40,col:'#D8C8A6',top:'#B9A780',towers:[x-110,x+50],tw:36,th:60}))+(bell?K.tower(x+190,{w:24,h:120,col:C.cream,roof:'dome',rc:C.terra,top:'cross'}):'')+K.cypress(x+120,{h:70});
  M.chania=(x)=>K.water(-8,{col:C.water})+R(x-260,-16,280,8,C.stone2)+K.row(x-260,x-40,{seed:5,h:[50,80],cols:[C.yellow,C.pink,C.cream,'#E59E6E'],roof:['flat'],rc:'#C77A50'})+R(x-30,-52,80,40,'#EDE2C8')+K.dome(x+10,-52,{r:30,col:'#E5D8BC',lantern:false})+K.dome(x-22,-52,{r:10,col:'#E5D8BC',lantern:false})+P(`M${x+170} -12L${x+178} -130H${x+194}L${x+202} -12Z`,'#E3CFA4')+R(x+174,-138,24,8,'#E3CFA4')+R(x+178,-156,16,18,'#E3CFA4')+P(`M${x+176} -156L${x+186} -168L${x+196} -156Z`,'#C9B080');
  M.valletta=(x)=>K.water(-8,{col:'#2F86C2'})+P(`M${x-280} -8L${x-260} -80H${x+260}L${x+280} -8Z`,'#D9C49A')+P(`M${x-280} -8L${x-260} -80L${x-230} -80L${x-250} -8Z`,'#C4AE83')+K.row(x-240,x+240,{seed:9,h:[30,55],cols:['#E8D6AE','#DCC79C'],roof:['flat'],rc:'#C9B488'}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -80)"')+K.dome(x-30,-120,{r:34,col:'#9CA6B6',drum:22,dc:'#E8D6AE'})+R(x+60,-190,22,110,'#E8D6AE')+P(`M${x+58} -190L${x+71} -250L${x+84} -190Z`,'#9CA6B6')+P(`M${x-150} -10Q${x-120} 2 ${x-90} -10L${x-94} -18H${x-146}Z`,'#2E6DB4')+R(x-146,-22,52,4,C.yellow)+R(x-146,-18,52,3,C.red);
  M.sofia=(x)=>K.mountains(-420,420,140,{col:'#A6B6CC',seed:4,y:-20,n:3})+R(x-150,-70,300,70,'#E6DDCB')+arches(x-130,-52,8,34,14,40,C.stone3)+[[-110,-70,18,C.copper],[110,-70,18,C.copper],[-60,-96,24,C.gold],[60,-96,24,C.gold]].map(([dx,y,r,c])=>R(x+dx-r,y-20,r*2,20,'#E6DDCB')+K.dome(x+dx,y-20,{r,col:c,lantern:false})).join('')+R(x-46,-150,92,54,'#E6DDCB')+K.dome(x,-150,{r:46,col:C.gold,lc:C.gold})+K.tower(x+190,{w:30,h:150,col:'#E6DDCB',roof:'dome',rc:C.gold,top:'cross'});
  M.athenaeum=(x)=>R(x-170,-60,340,60,'#EFE6D2')+K.columns(x,0,{w:150,h:70,n:6,col:C.cream,shade:C.stone3,ped:true})+R(x-60,-128,120,40,'#EFE6D2')+K.dome(x,-128,{r:62,col:'#7E8BA2',lc:'#EFE6D2',ribs:5,rib:'#9CA8BD'})+K.pine(x-230,{h:80})+K.pine(x+230,{h:70});
  M.antalya=(x)=>K.mountains(-420,420,170,{col:'#9AA9C2',seed:9,y:-30,n:5})+K.water(-8,{col:'#2F86C2'})+R(x-260,-30,300,22,'#C9B78E')+K.row(x-240,x-30,{seed:5,h:[40,60],cols:[C.cream,C.white,C.yellow],roof:['flat'],rc:C.stone3}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -30)"')+R(x+40,-200,26,192,'#B65F42')+L(`M${x+46} -195V-20M${x+53} -195V-20M${x+60} -195V-20`,'#8F4532',2)+R(x+34,-208,38,8,'#B65F42')+P(`M${x+42} -208L${x+53} -240L${x+64} -208Z`,C.lead)+K.palm(x+150,{h:100})+K.palm(x+220,{h:84});
  M.telaviv=(x)=>K.water(-8,{col:'#2F86C2'})+R(x-300,-20,600,12,'#EBD7A8')+M.skyline(x+60,{seed:3,n:6,river:false}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -20)"')+R(x-200,-160,40,140,'#D8BD8A')+R(x-206,-176,52,16,'#D8BD8A')+O(x-180,-140,12,C.white)+L(`M${x-180} -140v-8M${x-180} -140h6`,C.navy,1.5)+P(`M${x-206} -176L${x-180} -200L${x-154} -176Z`,'#B89A68')+K.palm(x-260,{h:96});
  M.bagrati=(x)=>K.mountains(-420,420,150,{col:'#A6B6CC',seed:2,y:-30,n:4})+K.hill(-420,420,70,C.green,{peak:.5})+G('translate(0 -64)',R(x-90,-50,180,50,'#D9C9A2')+tri(x-96,-50,192,30,'#7E8F7A')+R(x-26,-120,52,70,'#D9C9A2')+P(`M${x-30} -120L${x} -170L${x+30} -120Z`,'#7E8F7A')+arches(x-12,-108,1,24,24,40,C.ink)+L(`M${x} -170v-14M${x-5} -178h10`,C.gold,2));
  M.ararat=(x)=>P(`M${x-420} -10L${x-160} -230L${x-40} -150L${x+80} -180L${x+300} -10Z`,'#9FB0C8')+P(`M${x-220} -178L${x-160} -230L${x-100} -180L${x-128} -186L${x-160} -168L${x-190} -186Z`,C.snow)+P(`M${x+50} -160L${x+80} -180L${x+112} -158L${x+80} -164Z`,C.snow)+K.row(x-280,x+280,{seed:8,h:[40,70],cols:['#E3A58C','#D98F78','#EBC0A8'],roof:['flat'],rc:'#B9725C'});
  M.baku=(x)=>K.water(-8,{col:C.water})+K.hill(-420,420,70,'#C9B48C',{peak:.6})+[[-60,170],[0,200],[60,170]].map(([dx,h])=>P(`M${x+dx-26} -60Q${x+dx-34} ${-60-h*.6} ${x+dx+4} ${-60-h}Q${x+dx+30} ${-60-h*.5} ${x+dx+26} -60Z`,'#5C86C2')+L(`M${x+dx-20} -80Q${x+dx-18} ${-60-h*.6} ${x+dx+2} ${-60-h+12}`,'#A8C5EA',2)).join('');
  M.madrid=(x)=>K.row(x-260,x-60,{seed:3,h:[80,120],cols:['#EFE2C8','#E8D2AE'],roof:['flat'],rc:C.stone3})+K.row(x+90,x+260,{seed:4,h:[80,120],cols:['#E8D2AE','#EFE2C8'],roof:['flat'],rc:C.stone3})+P(`M${x-60} 0V-120Q${x+15} -140 ${x+90} -120V0Z`,'#F2E9D8')+wins(x-50,-110,6,4,23,24,8,14,C.ink)+K.columns(x+15,-120,{w:80,h:24,n:6,col:'#F2E9D8',shade:C.stone3,ped:false,steps:false})+K.dome(x+15,-156,{r:36,col:'#2F3744',lantern:false,ribs:2,rib:C.gold})+P(`M${x+12} -196l3 -28l3 28Z`,C.gold)+P(`M${x+6} -222q9 -10 18 0`,C.gold);
  M.malaga=(x)=>K.hill(x-60,x+300,110,'#B9A880',{peak:.6})+G('translate(0 -96)',K.walls(x+30,x+240,{h:26,col:'#C9AE7E',top:'#A98E60',towers:[x+60,x+150,x+220],tw:20,th:40}))+R(x-200,-110,150,110,'#D9C3A0')+arches(x-190,-90,5,28,14,46,'#A88F68')+R(x-200,-190,48,80,'#D9C3A0')+K.tower(x-176,{w:40,h:0,col:'#D9C3A0',roof:'baroque',rc:'#B49A74',belfry:false})+K.palm(x-20,{h:96})+K.palm(x+40,{h:80});
  M.alicante=(x)=>K.water(-8,{col:'#2F86C2'})+K.rockHill(x-120,x+300,170,'#C8A36F',{seed:2})+G('translate(0 -150)',K.walls(x+40,x+170,{h:24,col:'#D7BD8D',top:'#B39566',towers:[x+60,x+150],tw:18,th:36}))+R(x-280,-18,300,10,C.stone2)+K.palm(x-240,{h:96})+K.palm(x-170,{h:88})+K.palm(x-100,{h:100})+K.palm(x-30,{h:84});
  M.valencia=(x)=>K.walls(x-200,x+200,{h:40,col:'#D4BE96',top:'#B39A70'})+[-60,60].map(dx=>R(x+dx-40,-170,80,170,'#D4BE96')+merlons(x+dx-40,-170,80,6,8,9,'#D4BE96')+R(x+dx-40,-110,80,3,'#B39A70')+arches(x+dx-16,-150,1,32,32,40,C.ink)).join('')+R(x-20,-130,40,130,'#C9B088')+P(`M${x-20} 0v-60a20 20 0 0 1 40 0v60Z`,C.ink)+merlons(x-20,-130,40,3,7,8,'#C9B088')+K.palm(x-250,{h:80})+K.palm(x+250,{h:90});
  M.palma=(x)=>K.water(-8,{col:'#2F86C2'})+R(x-260,-40,520,32,'#D9C49A')+R(x-170,-150,300,110,'#D6B98A')+P(`M${x-170} -150L${x-20} -180L${x+130} -150Z`,'#C9A978')+O(x-20,-118,18,'#C9A978')+O(x-20,-118,12,'#7E6A4C');
  M.palmaFull=(x)=>M.palma(x)+[-160,-110,-60,40,90,130].map(dx=>R(x+dx-5,-190,10,150,'#D6B98A')+P(`M${x+dx-6} -190L${x+dx} -206L${x+dx+6} -190Z`,'#D6B98A')).join('')+K.palm(x+200,{h:96})+K.windmill(x-220,{h:56});
  M.dunes=(x)=>K.water(-8,{col:'#2F86C2'})+P(`M${x-420} -8Q${x-300} -90 ${x-180} -60Q${x-80} -110 ${x+20} -50Q${x+120} -80 ${x+180} -8Z`,'#E9C98B')+P(`M${x-420} -8Q${x-320} -50 ${x-200} -30Q${x-100} -60 ${x} -24L${x+60} -8Z`,'#DDB572')+K.lighthouse(x+230,{h:120,c1:'#EDE2C8',c2:'#C9A978'})+K.palm(x+150,{h:84});
  M.lanzarote=(x)=>P(`M${x-420} 0Q${x-300} -170 ${x-160} -120Q${x-60} -190 ${x+60} -110Q${x+200} -170 ${x+420} -40V0Z`,'#8E4E3A')+P(`M${x-420} 0Q${x-240} -80 ${x-60} -60Q${x+120} -90 ${x+420} -20V0Z`,'#3B3437')+K.row(x-160,x+160,{seed:6,h:[30,46],cols:[C.white],roof:['flat'],rc:C.white,win:C.green3})+K.palm(x-200,{h:80})+K.palm(x+210,{h:90});
  M.dalt=(x)=>K.water(-8,{col:'#2F86C2'})+K.rockHill(x-260,x+260,110,'#C9B48C',{seed:6})+K.walls(x-200,x+200,{h:70,col:'#DCC9A2',top:'#BCA77F',towers:[x-150,x+150],tw:34,th:90}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -40)"')+K.row(x-140,x+120,{seed:2,h:[30,50],cols:[C.white],roof:['flat'],rc:C.white}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -110)"')+K.tower(x+50,{w:30,h:70,col:'#E8DCC0',roof:'flat'}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -150)"');
  M.azores=(x)=>K.hill(-420,420,140,C.green3,{peak:.3})+K.hill(-100,420,110,C.green,{peak:.7})+R(x-110,-90,220,90,C.white)+[[-70,30],[0,40],[70,30]].map(([dx,w])=>P(`M${x+dx-w/2} 0V-40A${w/2} ${w/2} 0 0 1 ${x+dx+w/2} -40V0Z`,C.ink)).join('')+R(x-110,-90,220,10,'#2F3744')+P(`M${x-20} -90h40v-30l-20 -16l-20 16Z`,C.white)+L(`M${x-110} -45H${x+110}`,'#2F3744',2);
  M.algarve=(x)=>K.water(-8,{col:'#2C8FB8'})+P(`M${x-420} -8V-150Q${x-260} -170 ${x-160} -120V-8Z`,'#D49A5E')+P(`M${x-60} -8V-140Q${x+20} -160 ${x+110} -130V-8H${x+70}V-60A40 40 0 0 0 ${x-20} -60V-8Z`,'#D49A5E')+P(`M${x+180} -8V-90Q${x+230} -110 ${x+260} -80V-8Z`,'#C88A50')+L(`M${x-40} -130Q${x+30} -146 ${x+100} -124`,C.green,6);
  M.porto=(x)=>K.row(x-300,x+300,{seed:5,h:[70,110],cols:['#E7B46A','#D6735A','#E9D6B0','#7FA8C9','#C9584B'],rc:'#B65335',roofs:['hip']}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -40)"')+M.archBridge(x,{col:'#3D4250',span:380,rise:150,deck:-150,lower:-40,water:true})+P(`M${x-230} -6Q${x-190} 4 ${x-150} -6L${x-156} -14H${x-224}Z`,'#6E4A33')+O(x-200,-22,8,'#8A5E3E')+O(x-182,-22,8,'#8A5E3E');
  M.girona=(x)=>M.canal(x,{cols:['#E08A52','#E9C46A','#C9584B','#F2D7A6','#D9935B','#9FB7C9'],roofs:['flat'],win:'#6B4A3A',seed:3,h:[90,130],boat:false,w:520})+K.tower(x+60,{w:40,h:200,col:'#D9C3A0',roof:'baroque',rc:'#BCA47E'});
  M.uk=(x,{tower=null}={})=>K.row(x-260,x+260,{seed:7,h:[60,100],cols:['#A9573F','#B8694E','#9A4E3A','#C47A5A'],roof:['gable'],rc:'#5F4A44',win:C.cream});
  M.gothicTower=(x,{col='#B7A585',h=190}={})=>R(x-24,-h,48,h,col)+arches(x-14,-h+16,2,16,10,40,C.ink)+P(`M${x-26} ${-h}L${x} ${-h-60}L${x+26} ${-h}Z`,col)+[-24,24].map(d=>P(`M${x+d-4} ${-h}l4 -22l4 22Z`,col)).join('')+O(x,-h*.55,10,C.white)+L(`M${x} ${-h*.55}v-7M${x} ${-h*.55}h5`,C.navy,1.4);
  M.tyne=(x)=>M.archBridge(x,{col:'#5C8F6E',span:440,rise:130,deck:-70,lower:null})+K.row(x-260,x-160,{seed:3,h:[60,90],cols:['#A9573F','#C9B488'],rc:'#5F4A44'});
  M.belfast=(x)=>K.water(-8,{col:C.water2})+[-150,-30].map(dx=>R(x+dx-50,-170,8,162,C.yellow)+R(x+dx+42,-170,8,162,C.yellow)+R(x+dx-56,-182,112,14,C.yellow)+R(x+dx-50,-150,100,6,C.yellow)).join('')+P(`M${x+80} -8L${x+90} -130L${x+140} -150L${x+170} -110L${x+220} -140L${x+240} -8Z`,'#B7C2CF')+L(`M${x+100} -100L${x+220} -110M${x+96} -60L${x+230} -70`,'#97A3B2',2);
  M.malmo=(x)=>K.water(-8,{col:C.water})+(()=>{ let s=''; for(let i=0;i<9;i++){ const y=-12-i*26, sh=Math.sin(i*.45)*12; s+=P(`M${x-22+sh} ${y}L${x-18-sh} ${y-24}H${x+18-sh}L${x+22+sh} ${y}Z`,i%2?'#E6EBF2':C.white); } return s; })()+R(x-2,-252,4,18,'#9AA4B5')+R(x+120,-150,6,142,'#8E9AAE')+R(x+60,-70,360,6,'#8E9AAE')+[0,1,2,3,4].map(i=>L(`M${x+123} -150L${x+40+i*22} -70M${x+123} -150L${x+206+i*22} -70`,'#8E9AAE',1)).join('');
  M.gothenburg=(x)=>K.water(-8,{col:C.water2})+R(x-160,-6,280,6,'#5D6478')+P(`M${x-150} -8H${x+90}L${x+70} 10H${x-130}Z`,C.white)+R(x-150,-12,240,4,C.red)+[-100,-30,40].map(dx=>L(`M${x+dx} -12V-170`,C.navy,2)+[0,1,2].map(k=>P(`M${x+dx-24} ${-150+k*42}H${x+dx+24}L${x+dx+20} ${-118+k*42}H${x+dx-20}Z`,C.white)).join('')).join('')+R(x+150,-210,50,202,C.red)+R(x+150,-150,50,8,C.white)+R(x+150,-100,50,8,C.white)+R(x+150,-210,50,10,C.white);
  M.osloHall=(x)=>K.water(-8,{col:C.water})+K.mountains(-420,420,90,{col:'#7F9AB9',seed:6,y:-30,snow:false})+R(x-110,-90,220,82,'#A65F44')+[-70,70].map(dx=>R(x+dx-26,-200,52,192,'#A65F44')+wins(x+dx-16,-190,3,8,12,22,6,12,'#7E4531')+R(x+dx-26,-200,52,6,'#7E4531')).join('')+R(x-20,-130,40,40,'#A65F44')+O(x,-110,10,C.gold);
  M.bryggen=(x)=>K.mountains(-420,420,150,{col:'#6F8B78',seed:3,y:-20,snow:false,n:3})+K.water(-8,{col:C.water2})+(()=>{ let s=''; const cols=['#C9473A','#E9C46A','#F3EAD6','#C9473A','#E2853E','#F3EAD6','#C9473A','#E9C46A']; for(let i=0;i<8;i++){ const xx=x-240+i*60; s+=R(xx,-110,56,102,cols[i])+P(`M${xx-2} -110L${xx+28} -150L${xx+58} -110Z`,cols[i])+wins(xx+8,-100,3,3,15,26,7,12,C.ink)+L(`M${xx+28} -150V-8`,'#00000022',1); } return s; })();
  M.preikestolen=(x)=>K.water(0,{col:'#3C79A8'})+P(`M${x-420} 0V-160Q${x-300} -190 ${x-200} -170L${x-120} -200L${x+40} -200L${x+40} 0Z`,'#7D7F86')+P(`M${x+40} -200L${x+40} 0H${x-20}L${x-30} -150Z`,'#6A6C73')+P(`M${x-420} -160Q${x-300} -190 ${x-200} -170L${x-120} -200L${x-120} -206L${x-200} -178Q${x-300} -198 ${x-420} -170Z`,C.green)+K.mountains(40,420,150,{col:'#8C9BB2',seed:4,y:0,snow:false,n:3})+O(x+10,-210,4,C.red);
  M.nidaros=(x)=>R(x-140,-100,280,100,'#7F8C8C')+arches(x-128,-80,8,32,16,56,'#5A6565')+O(x,-130,22,'#5A6565')+O(x,-130,16,'#9AC0D8')+P(`M${x-140} -100L${x} -150L${x+140} -100Z`,'#7F8C8C')+R(x-20,-210,40,70,'#7F8C8C')+P(`M${x-22} -210L${x} -270L${x+22} -210Z`,C.copper)+[-140,140].map(d=>R(x+d-14,-160,28,60,'#7F8C8C')+P(`M${x+d-15} -160L${x+d} -190L${x+d+15} -160Z`,C.copper)).join('');
  M.lapland=(x)=>K.aurora()+P('M-420 -40Q-200 -70 0 -50T420 -40V0H-420Z','#EEF3FA')+[-300,-240,-170,190,250,310].map((dx,i)=>K.pine(dx,{h:70+(i%3)*16,col:'#2F5A4A',snow:true})).join('')+R(x-60,-70,120,70,'#8A5A3A')+P(`M${x-72} -70L${x} -120L${x+72} -70Z`,C.white)+wins(x-40,-52,2,1,60,0,20,18,C.yellow)+P(`M${x+90} -18l6 -20l10 -2l4 -14l4 14l18 2l4 20h-6l-2 -12h-26l-4 12Z`,'#7A5A44')+L(`M${x+118} -54l-6 -12M${x+118} -54l6 -12M${x+114} -60l-8 -2M${x+122} -60l8 -2`,'#7A5A44',1.6);
  M.turku=(x)=>K.water(-8,{col:C.water})+R(x-140,-90,280,82,C.white)+[-90,0,90].map((dx,i)=>R(x+dx-26,-120-i%2*30,52,40+i%2*30,C.white)+tri(x+dx-30,-120-i%2*30,60,50,'#5D6478')).join('')+wins(x-120,-70,10,2,24,26,5,12,C.ink);
  M.vilnius=(x)=>K.hill(x-300,x+80,120,C.green3,{peak:.6})+G('translate(-60 -116)',R(x-30,-70,60,70,'#B65F42')+merlons(x-30,-70,60,5,7,8,'#B65F42')+wins(x-18,-56,3,2,14,26,5,12,C.ink)+L(`M${x} -78v-30`,C.navy,1.5)+P(`M${x} -108h22v6h-22Z`,C.yellow)+P(`M${x} -102h22v6h-22Z`,C.green)+P(`M${x} -96h22v6h-22Z`,C.red))+R(x+100,-80,140,80,C.white)+K.columns(x+170,0,{w:120,h:56,n:6,col:C.white,shade:'#D7DCE4',ped:true,steps:false})+K.tower(x+70,{w:30,h:170,col:C.white,roof:'flat',top:'cross'});
  M.kaunas=(x)=>K.water(-8,{col:C.water})+K.walls(x-160,x+60,{h:60,col:'#B65F42',top:'#8F4532',towers:[x-110],tw:60,th:110,roof:'cone',rc:'#7E3E2C'})+K.row(x+80,x+260,{seed:2,h:[60,80],cols:[C.cream,C.yellow,C.pink]});
  M.belgrade=(x)=>K.water(-8,{col:C.water})+R(x-140,-90,280,82,C.white)+K.dome(x,-90,{r:74,col:'#4F8F78',drum:30,dc:C.white,lc:C.white})+[-110,110].map(d=>R(x+d-22,-150,44,60,C.white)+K.dome(x+d,-150,{r:20,col:'#4F8F78',lantern:true,lc:C.white})).join('')+O(x,-230,4,C.gold);
  M.sarajevo=(x)=>K.hill(-420,420,140,'#7E9B74',{peak:.7})+K.row(x-240,x+240,{seed:5,h:[40,60],cols:[C.white,C.cream],roof:['hip'],rc:C.terra})+K.minaret(x+130,{h:180,col:C.white,cap:C.lead})+R(x+40,-90,60,40,C.white)+K.dome(x+70,-90,{r:30,col:C.lead,lantern:false})+G('translate(0 0)',P(`M${x-80} 0V-60L${x-104} -70L${x-60} -110L${x-16} -70L${x-40} -60V0Z`,'#8A5E3E')+P(`M${x-110} -70Q${x-60} -150 ${x-10} -70Z`,C.copper));
  M.skopje=(x)=>K.mountains(-420,420,150,{col:'#9FB0C8',seed:8,y:-30})+K.water(-8,{col:C.water})+L(`M${x-220} -10Q${x-180} -60 ${x-140} -10Q${x-100} -60 ${x-60} -10Q${x-20} -60 ${x+20} -10Q${x+60} -60 ${x+100} -10Q${x+140} -60 ${x+180} -10`,'#C8B898',10)+R(x-230,-56,420,12,'#C8B898')+G('translate(0 -60)',K.walls(x+120,x+280,{h:30,col:'#C8B898',top:'#A8977A',towers:[x+140,x+260],tw:22,th:46}));
  M.ohrid=(x)=>K.mountains(-420,420,130,{col:'#93A6C0',seed:10,y:-20,snow:false})+K.water(-8,{col:'#3E86B8'})+K.rockHill(x-260,x+80,100,'#9C8A72',{seed:3})+G('translate(-60 -96)',R(x-40,-40,80,40,'#D7B48A')+P(`M${x-44} -40L${x} -60L${x+44} -40Z`,C.terra)+R(x-14,-80,28,40,'#D7B48A')+P(`M${x-17} -80L${x} -100L${x+17} -80Z`,C.terra)+L(`M${x} -100v-10M${x-4} -106h8`,C.navy,1.5));
  M.ljubljana=(x)=>K.hill(x-120,x+300,140,C.green3,{peak:.65})+G('translate(0 -134)',K.walls(x+120,x+240,{h:30,col:'#E1D7C3',top:'#BDB29C',towers:[x+140],tw:26,th:70}))+K.water(-8,{col:'#4FA79B'})+L(`M${x-200} -14Q${x-120} -40 ${x-40} -14`,C.white,8)+L(`M${x-210} -28Q${x-120} -50 ${x-30} -28`,C.white,3)+K.tower(x-120,{w:30,h:120,col:'#EAD2B8',roof:'baroque',rc:C.copper})+P(`M${x+40} -16l8 -14l10 -2l6 -10l6 8l10 2l-4 8l8 8Z`,C.green3);
  M.zagreb=(x)=>R(x-90,-110,180,110,'#E3DCCB')+arches(x-80,-90,4,44,18,60,'#B8AE99')+[-40,40].map(d=>R(x+d-18,-200,36,90,'#E3DCCB')+P(`M${x+d-20} -200L${x+d} -290L${x+d+20} -200Z`,'#E3DCCB')+arches(x+d-8,-190,1,16,16,30,C.ink)).join('')+R(x+140,-60,120,60,C.cream)+`<defs><pattern id="tl" width="14" height="10" patternUnits="userSpaceOnUse"><rect width="7" height="5" fill="#C9473A"/><rect x="7" y="5" width="7" height="5" fill="#2E5FA8"/><rect x="7" width="7" height="5" fill="#F3EAD6"/><rect y="5" width="7" height="5" fill="#F3EAD6"/></pattern></defs>`+P(`M${x+136} -60L${x+200} -120L${x+264} -60Z`,'url(#tl)');
  M.sibiu=(x)=>(()=>{ let s=''; const cols=[C.yellow,C.pink,C.green2,C.cream,'#E59E6E']; for(let i=0;i<5;i++){ const xx=x-250+i*100; s+=R(xx,-80,96,80,cols[i])+P(`M${xx-4} -80L${xx+48} -170L${xx+100} -80Z`,C.terra)+P(`M${xx+34} -110Q${xx+48} -126 ${xx+62} -110Q${xx+48} -104 ${xx+34} -110Z`,C.ink)+E(xx+48,-112,3,4,C.white)+wins(xx+12,-62,3,1,28,0,10,14,C.navy); } return s; })()+K.tower(x+10,{w:34,h:210,col:C.cream,roof:'helm',rc:'#7E8F7A',rh:70,top:'gold'});
  M.debrecen=(x)=>R(x-120,-110,240,110,'#E8C46A')+K.columns(x,0,{w:110,h:70,n:6,col:'#F3E2A8',shade:'#D4B05A',ped:true,steps:false})+[-90,90].map(d=>R(x+d-24,-200,48,200,'#E8C46A')+arches(x+d-10,-185,1,20,20,30,C.ink)+O(x+d,-140,10,C.white)+K.dome(x+d,-200,{r:24,col:'#7E8F7A',lantern:true,lc:'#E8C46A'})).join('');
  M.kishinev=(x)=>R(x-90,-120,180,120,'#EFE6D2')+P(`M${x-36} 0V-64A36 36 0 0 1 ${x+36} -64V0Z`,C.sky2||'#CFE3F3')+R(x-96,-130,192,12,C.stone3)+[-80,-56,56,80].map(d=>R(x+d-6,-118,12,118,'#E3D8C0')).join('')+K.tower(x+200,{w:34,h:150,col:'#EFE6D2',roof:'dome',rc:C.gold,top:'cross'})+K.pine(x-200,{h:90})+K.pine(x-250,{h:70});
  M.izmir=(x)=>K.water(-8,{col:'#2F86C2'})+R(x-260,-16,520,8,C.stone2)+R(x-22,-170,44,154,'#EFE2C4')+R(x-30,-16,60,6,'#EFE2C4')+O(x,-130,11,C.white)+L(`M${x} -130v-7M${x} -130h5`,C.navy,1.4)+R(x-28,-176,56,8,'#D9C49A')+R(x-14,-206,28,30,'#EFE2C4')+K.dome(x,-206,{r:14,col:'#D9C49A',lantern:true,lc:'#EFE2C4'})+K.palm(x-150,{h:110})+K.palm(x+150,{h:100});
  M.bodrum=(x)=>K.water(-8,{col:'#2F86C2'})+K.rockHill(x-80,x+260,70,'#C2AE88',{seed:1})+G('translate(0 -60)',K.walls(x-20,x+220,{h:40,col:'#D9C49A',top:'#B9A27A',towers:[x+40,x+180],tw:34,th:90}))+K.row(x-280,x-80,{seed:4,h:[30,50],cols:[C.white],roof:['flat'],rc:C.white,win:'#2E6DB4'})+K.boat(x-200,{sail:true})+K.boat(x-110,{mast:true,c2:'#2E6DB4'});
  M.navagio=(x)=>K.water(-8,{col:'#2CB3C9'})+P(`M${x-420} -8V-190Q${x-220} -210 ${x-160} -140Q${x-120} -60 ${x-60} -8Z`,'#E8E1D2')+P(`M${x+420} -8V-180Q${x+220} -200 ${x+150} -130Q${x+110} -60 ${x+60} -8Z`,'#E1D9C8')+P(`M${x-80} -8Q${x} -26 ${x+80} -8Z`,'#F1E6CC')+P(`M${x-26} -14L${x+22} -18L${x+30} -8L${x-30} -6Z`,'#8A6A4C')+L(`M${x-4} -16V-36`,'#6E5440',2);
  M.cyprus=(x)=>K.water(-8,{col:'#2F86C2'})+R(x-260,-16,520,8,C.stone2)+K.tower(x-30,{w:34,h:150,col:'#E2CFA4',roof:'baroque',rc:'#CDB687',top:'cross'})+R(x-80,-80,100,64,'#E2CFA4')+arches(x-74,-64,3,30,16,36,C.ink)+[-200,-130,110,180,240].map(d=>K.palm(x+d,{h:90+(d%3)*6})).join('');
  M.paphos=(x)=>K.water(-8,{col:'#2F86C2'})+R(x+40,-90,110,82,'#D8C49C')+merlons(x+40,-90,110,7,9,9,'#D8C49C')+P(`M${x+80} -8v-30h30v30Z`,C.ink)+R(x-260,-16,300,8,C.stone2)+K.boat(x-60,{mast:true})+K.boat(x-150,{c2:'#2E6DB4'})+[-230,-190,220].map(d=>K.palm(x+d,{h:90})).join('');
  M.tirana=(x)=>K.mountains(-420,420,170,{col:'#93A6C0',seed:12,y:-20,n:3})+(()=>{ let s=''; const cols=['#E9C46A','#D6735A','#7FA8C9','#9BC48A','#E7A38C','#C9A5D9']; for(let i=0;i<6;i++){ const xx=x-260+i*90, h=80+(i%3)*24; s+=R(xx,-h,80,h,cols[i])+wins(xx+8,-h+10,4,Math.floor(h/24),18,22,8,12,C.white); } return s; })()+R(x+80,-180,30,180,'#D8BE92')+R(x+76,-190,38,14,'#D8BE92')+O(x+95,-160,9,C.white)+P(`M${x+76} -190L${x+95} -214L${x+114} -190Z`,C.terra);
  M.montenegro=(x)=>K.mountains(-420,420,200,{col:'#7F95B3',seed:13,y:-10,snow:false,n:4})+K.water(-8,{col:'#3A86B5'})+K.row(x-200,x+120,{seed:9,h:[40,60],cols:['#EAD9B6','#E1CFA8'],rc:C.terra,roofs:['hip']})+K.tower(x+160,{w:26,h:110,col:'#EAD9B6',roof:'pyramid',rc:C.terra,top:'cross'})+K.boat(x-240,{sail:true});
  M.blackSea=(x)=>K.water(-8,{col:'#3A86B5'})+R(x-420,-20,840,12,'#EDD7A6')+R(x+20,-64,200,6,'#8E7A5E')+L(`M${x+30} -58V-16M${x+90} -58V-16M${x+150} -58V-16M${x+210} -58V-16`,'#8E7A5E',4)+R(x-170,-80,100,60,'#EFE6D2')+K.dome(x-120,-80,{r:38,col:C.gold,drum:24,dc:'#EFE6D2',lc:C.gold})+[-260,-230,280,320].map(d=>K.umbrellaPine(x+d,{h:60})).join('');
  M.luxembourg=(x)=>K.hill(-420,420,90,C.green3,{peak:.5})+L(`M${x-220} -20Q${x} -160 ${x+220} -20`,'#C9BB9A',14)+R(x-260,-110,520,14,'#C9BB9A')+L(`M${x-150} -100Q${x-120} -60 ${x-90} -50`,'#C9BB9A',6)+L(`M${x+150} -100Q${x+120} -60 ${x+90} -50`,'#C9BB9A',6)+K.tower(x+230,{w:28,h:180,col:'#D6CBB0',roof:'spire',rc:'#5D6478'}).replace(/<rect/,'<rect');
  M.erasmus=(x)=>K.water(-8,{col:C.water2})+R(x-420,-60,840,8,C.white)+P(`M${x-60} -60L${x-20} -260L${x} -258L${x-30} -60Z`,C.white)+[0,1,2,3,4,5].map(i=>L(`M${x-20} ${-250+i*12}L${x+60+i*40} -60M${x-22} ${-246+i*12}L${x-260+i*30} -60`,'#D6DCE6',1.2)).join('')+[[150,0],[200,0],[250,0]].map(([dx])=>G(`rotate(45 ${x+dx} -100)`,R(x+dx-18,-118,36,36,C.yellow))).join('');
  M.evoluon=(x)=>K.hill(-420,420,40,C.green,{peak:.5})+P(`M${x-60} -20L${x-40} -60H${x+40}L${x+60} -20Z`,'#B9C0CB')+E(x,-66,150,22,'#D2D7DF')+E(x,-74,130,16,'#E4E8EE')+P(`M${x-120} -76Q${x} -130 ${x+120} -76Z`,'#C3C9D3')+L(`M${x-200} -6h30M${x-190} -6a10 10 0 1 1 0 .1M${x-160} -6a10 10 0 1 1 0 .1`,C.navy,2);
  M.brussels=(x)=>K.row(x-260,x-40,{seed:2,h:[100,140],cols:['#D9C08A','#C9A86E','#E0CDA0'],roofs:['step','bell','neck'],rc:'#8E6E44',win:'#5D4A2E'})+K.row(x+60,x+260,{seed:5,h:[100,140],cols:['#C9A86E','#E0CDA0','#D9C08A'],roofs:['bell','step'],rc:'#8E6E44',win:'#5D4A2E'})+R(x-40,-110,100,110,'#D8CBAE')+arches(x-34,-90,4,24,12,40,'#8E7E62')+R(x-10,-200,40,90,'#D8CBAE')+P(`M${x-12} -200L${x+10} -280L${x+32} -200Z`,'#D8CBAE')+L(`M${x+10} -280v-12`,C.gold,3)+O(x+10,-294,4,C.gold);
  M.fourviere=(x)=>K.hill(x-300,x+300,120,C.green3,{peak:.5})+K.water(-8,{col:C.water})+K.row(x-280,x+280,{seed:4,h:[30,50],cols:['#E9B87A','#E79A6E','#F0D4A0','#E8A07A'],rc:C.terra}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -8)"')+G('translate(0 -112)',R(x-70,-56,140,56,C.white)+[-70,-30,30,70].map(d=>R(x+d-9,-86,18,86,C.white)+merlons(x+d-9,-86,18,2,6,6,C.white)).join('')+arches(x-50,-40,4,28,12,26,C.ink));
  M.toulouse=(x)=>K.water(-8,{col:C.water})+R(x-150,-80,300,72,'#C97B5E')+arches(x-140,-64,9,32,14,30,'#9F5A42')+(()=>{ let s='', y=-80, w=70; for(let i=0;i<5;i++){ s+=R(x-w/2,y-30,w,30,'#C97B5E')+arches(x-w/2+6,y-26,2,w/2-3,w/4,18,'#9F5A42'); y-=30; w-=10; } return s+P(`M${x-w/2-4} ${y}L${x} ${y-60}L${x+w/2+4} ${y}Z`,'#A85E44'); })();
  M.bordeaux=(x)=>R(x-220,-100,440,100,'#EDE2C8')+wins(x-210,-90,20,3,21.5,28,9,16,'#8E7E62')+R(x-226,-104,452,6,C.stone3)+K.columns(x,0,{w:90,h:84,n:4,col:'#EDE2C8',shade:C.stone3,ped:true,steps:false})+R(x-420,0,840,40,'#B9D3E6')+R(x-220,8,440,30,'#D8E4EC','opacity=".7"')+K.tram(x+260,{col:C.white});
  M.nantes=(x)=>K.water(-8,{col:C.water})+K.walls(x-180,x+180,{h:70,col:'#E1D7C3',top:'#BDB29C',towers:[x-160,x-40,x+80,x+170],tw:42,th:110,roof:'cone',rc:'#5D6478'})+R(x-120,-150,140,80,'#EAE2D2')+tri(x-124,-150,148,46,'#5D6478');
  M.glasgow=(x)=>K.water(-8,{col:C.water2})+R(x-40,-200,16,192,'#3D4250')+R(x-160,-210,260,16,'#3D4250')+L(`M${x-32} -210L${x-150} -194M${x-32} -210L${x+90} -194`,'#3D4250',2)+R(x+60,-194,4,40,'#3D4250')+L(`M${x+140} -10Q${x+220} -140 ${x+300} -10`,C.white,6)+[0,1,2,3].map(i=>L(`M${x+160+i*30} -${40+(i%2)*40}V-12`,C.white,1.2)).join('')+R(x-300,-90,180,82,'#C9B9A0');
  M.manchester=(x)=>K.row(x-260,x-40,{seed:5,h:[70,110],cols:['#A9573F','#B8694E','#9A4E3A'],roof:['flat'],rc:'#5F4A44',win:C.cream})+K.row(x+60,x+260,{seed:6,h:[70,110],cols:['#9A4E3A','#A9573F'],roof:['flat'],rc:'#5F4A44',win:C.cream})+M.gothicTower(x+10,{col:'#BBA98A',h:180});
  M.birmingham=(x)=>K.water(0,{col:'#5C7F86',h:40,foam:false})+K.row(x-260,x+260,{seed:12,h:[80,120],cols:['#A9573F','#9A4E3A','#B8694E'],roof:['gable'],rc:'#5F4A44',win:C.cream}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 0)"')+P(`M${x-120} 6H${x+60}L${x+56} 18H${x-116}Z`,C.green3)+R(x-110,-6,150,12,C.red)+R(x-80,-14,60,8,C.green3)+R(x-110,-2,150,3,C.yellow)+M.gothicTower(x+190,{col:'#C9B9A0',h:150});
  M.leeds=(x)=>R(x-160,-90,320,90,'#BDB29C')+K.columns(x,0,{w:160,h:76,n:8,col:'#CFC5B0',shade:'#A79C86',ped:false,steps:true})+R(x-30,-180,60,90,'#CFC5B0')+O(x,-150,14,C.white)+L(`M${x} -150v-9M${x} -150h7`,C.navy,1.5)+K.dome(x,-180,{r:30,col:'#A79C86',tall:1.2,lc:'#CFC5B0'});
  M.nottingham=(x)=>K.rockHill(x-280,x+280,100,'#B8885E',{seed:4})+G('translate(0 -96)',R(x-140,-70,280,70,'#D6C6A2')+wins(x-130,-60,9,2,30,28,10,16,C.ink)+R(x-146,-76,292,8,C.stone3)+K.columns(x,0,{w:90,h:50,n:4,col:'#E0D2B2',shade:C.stone3,ped:true,steps:false}));
  M.aberdeen=(x)=>K.water(-8,{col:C.water2})+R(x-200,-110,320,102,'#9DA3AD')+wins(x-190,-100,14,3,22,28,8,16,'#5D636D')+[-180,-100,-20,60].map(d=>P(`M${x+d-6} -110l6 -44l6 44Z`,'#9DA3AD')).join('')+R(x+20,-200,40,90,'#9DA3AD')+P(`M${x+18} -200L${x+40} -250L${x+62} -200Z`,'#9DA3AD')+K.boat(x+180,{mast:true,col:C.red,c2:C.white});
  M.cork=(x)=>K.water(-8,{col:C.water2})+R(x-120,-110,240,102,'#CFC3AA')+arches(x-110,-90,5,46,20,56,'#8E8470')+O(x,-128,18,'#8E8470')+P(`M${x-120} -110L${x} -150L${x+120} -110Z`,'#CFC3AA')+[-100,0,100].map((d,i)=>R(x+d-15,i===1?-180:-160,30,i===1?70:50,'#CFC3AA')+P(`M${x+d-16} ${i===1?-180:-160}L${x+d} ${i===1?-245:-215}L${x+d+16} ${i===1?-180:-160}Z`,'#BFB296')).join('');
  M.reykjavik=M.hallgrim;
  // Poland
  M.pkin=(x)=>K.row(x-260,x+260,{seed:2,h:[50,90],cols:['#C9CFD8','#B7C0CE','#DDE2EA'],roof:['flat'],rc:'#8E9AAE',win:'#6B778B'})+R(x-90,-110,180,110,'#E3D7BE')+R(x-60,-170,120,60,'#E3D7BE')+R(x-38,-230,76,60,'#E3D7BE')+wins(x-80,-100,10,4,16,24,6,14,'#9C8F74')+R(x-24,-260,48,30,'#E3D7BE')+O(x,-246,8,C.white)+P(`M${x-12} -260L${x} -300L${x+12} -260Z`,'#E3D7BE')+L(`M${x} -300v-14`,'#9C8F74',2)+[-90,90,-60,60].map(d=>P(`M${x+d-5} ${Math.abs(d)>80?-110:-170}l5 -14l5 14Z`,'#E3D7BE')).join('');
  M.gdansk=(x)=>K.water(-8,{col:C.water2})+K.row(x-260,x-40,{seed:3,h:[90,130],cols:['#C9584B','#E9C46A','#9FB7C9','#E8D6AE'],roofs:['step','gable','bell'],rc:C.terra})+R(x-30,-130,120,122,'#B65F42')+R(x-30,-150,120,20,'#5A3A2C')+R(x-10,-150,80,8,'#7A4E3A')+P(`M${x-36} -150L${x+30} -190L${x+96} -150Z`,'#5A3A2C')+R(x+100,-60,150,52,'#7A5A44');
  M.wawel=(x)=>K.hill(x-300,x+300,80,C.green3,{peak:.5})+G('translate(0 -76)',R(x-160,-60,320,60,'#E5D6B0')+wins(x-150,-52,12,2,26,26,8,12,'#8E7E62')+tri(x-164,-60,328,26,C.terra)+K.tower(x-110,{w:30,h:100,col:'#E5D6B0',roof:'baroque',rc:C.copper,belfry:true})+K.tower(x+40,{w:40,h:110,col:'#E5D6B0',roof:'helm',rc:C.gold,rh:40,belfry:true,top:'cross'})+K.dome(x+100,-60,{r:22,col:C.gold}))+K.water(-8,{col:C.water});
  M.mariacki=(x)=>K.row(x-270,x-110,{seed:3,h:[60,90],cols:[C.cream,C.yellow,C.pink]})+K.row(x+110,x+270,{seed:4,h:[60,90],cols:[C.pink,C.cream,C.green2]})+R(x-70,-100,160,100,'#B6603F')+tri(x-74,-100,168,46,'#8F4A33')+arches(x-50,-80,4,32,14,50,'#7E3F2B')
    +R(x-104,-200,44,200,'#B6603F')+wins(x-90,-186,1,5,0,30,16,16,'#7E3F2B')+P(`M${x-108} -200L${x-82} -248L${x-56} -200Z`,C.copper)+[-108,-56].map(d=>P(`M${x+d-4} -200l4 -18l4 18Z`,C.copper)).join('')+P(`M${x-88} -232h12l-6 -8Z`,C.gold)+L(`M${x-82} -248v-8`,C.gold,2)
    +R(x+48,-170,38,170,'#B6603F')+wins(x+60,-156,1,4,0,30,14,16,'#7E3F2B')+K.dome(x+67,-170,{r:20,col:C.copper,lantern:true,lc:C.copper});
  M.wroclaw=(x)=>K.row(x-260,x+260,{seed:6,h:[80,120],cols:[C.yellow,C.pink,C.green2,C.cream,C.blue2],roofs:['step','bell','gable'],rc:C.terra})+R(x-90,-120,180,120,'#D9C3A0')+P(`M${x-94} -120L${x} -170L${x+94} -120Z`,C.terra)+P(`M${x-70} -120l10 -40l10 40Z`,'#D9C3A0')+P(`M${x+50} -120l10 -40l10 40Z`,'#D9C3A0')+O(x,-100,12,C.white)+K.tower(x+60,{w:24,h:200,col:'#D9C3A0',roof:'helm',rc:C.copper,rh:60,top:'gold'});
  M.spodek=(x)=>M.skyline(x+40,{seed:9,n:6,river:false}).replace(/<rect/g,'<rect opacity=".45"')+K.hill(-420,420,30,C.green,{peak:.5})+P(`M${x-110} -24L${x-60} -66H${x+60}L${x+110} -24Z`,'#7E8BA2')+P(`M${x-190} -72Q${x} -40 ${x+190} -72L${x+140} -118Q${x} -138 ${x-140} -118Z`,'#B7C0CE')+P(`M${x-140} -118Q${x} -138 ${x+140} -118Q${x} -160 ${x-140} -118Z`,'#9AA4B5')+L(`M${x-180} -76Q${x} -46 ${x+180} -76`,'#6F7B91',2)+[-150,-100,-50,0,50,100,150].map(d=>L(`M${x+d} ${-60-Math.abs(d)*.02}L${x+d*.75} -120`,'#8E99AC',1.2)).join('');
  M.poznan=(x)=>K.row(x-260,x-80,{seed:2,h:[80,110],cols:[C.yellow,C.green2,C.pink],rc:C.terra})+K.row(x+80,x+260,{seed:3,h:[80,110],cols:[C.blue2,C.yellow,C.pink],rc:C.terra})+R(x-80,-130,160,130,'#EDE2C8')+arches(x-72,-110,5,30,16,50,'#9C8F74')+R(x-80,-150,160,20,'#EDE2C8')+arches(x-72,-146,5,30,16,14,'#9C8F74')+K.tower(x,{w:30,h:150,col:'#EDE2C8',roof:'baroque',rc:'#7E8F7A',belfry:true}).replace(/<rect x="[^"]*" y="-150"[^>]*\/>/,'')+O(x,-170,8,C.white);
  M.rzeszow=(x)=>K.row(x-260,x+260,{seed:7,h:[70,100],cols:[C.cream,C.yellow,C.pink,C.green2],rc:C.terra})+R(x-90,-110,180,110,'#EADCC0')+K.tower(x-70,{w:28,h:150,col:'#EADCC0',roof:'helm',rc:C.copper,rh:44,top:'cross'})+K.tower(x+70,{w:28,h:150,col:'#EADCC0',roof:'helm',rc:C.copper,rh:44,top:'cross'})+K.tower(x,{w:34,h:170,col:'#EADCC0',roof:'crenel'});

  /* ---------- background ---------- */
  function sky(kind, seed){
    SEED=seed; const night=kind==='night';
    const g=night?['#1E2B55','#3D5A8A']:kind==='warm'?['#F9E2B8','#F3C9A0']:kind==='cold'?['#E3ECF6','#C7DAEE']:['#F7E6C4','#CFE3F3'];
    let s=`<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${g[0]}"/><stop offset="1" stop-color="${g[1]}"/></linearGradient></defs><rect width="800" height="300" fill="url(#s)"/>`;
    if(night){ for(let i=0;i<30;i++) s+=O(rnd()*800,rnd()*150,rnd()*1.4+.4,C.white,'opacity=".8"'); s+=O(640,62,20,'#F3EAD6'); }
    else { s+=O(600+rnd()*130,54+rnd()*30,30,kind==='warm'?'#F6B85A':'#F4C75E','opacity=".95"'); for(let i=0;i<2;i++){ const cx=120+rnd()*520, cy=40+rnd()*40; s+=E(cx,cy,40,11,C.white,'opacity=".75"')+E(cx+24,cy-8,22,10,C.white,'opacity=".75"'); } }
    return s;
  }
  // background layer behind the landmark: soft hills, sea or a pale skyline
  function back(kind, seed){
    SEED=seed+3;
    if(kind==='hills') return K.hill(-420,180,70,'#A9C9B4',{peak:.4})+K.hill(-60,420,60,'#9CC3AE',{peak:.6});
    if(kind==='city'){ let s='', x=-400; while(x<400){ const w=30+rnd()*40, h=30+rnd()*70; s+=R(x,-h,w,h,'#AFC3DC','opacity=".75"'); x+=w+4; } return s; }
    if(kind==='alps') return K.mountains(-420,420,130,{col:'#B4C3D8',seed});
    return '';
  }
  const GROUND={grass:'#8DB9A0', pave:'#C9C1B0', sand:'#E7D3A6', snow:'#F1F5FA', dark:'#2E3D5E', none:''};
  function compose(def, name){
    const seed=[...name].reduce((a,c)=>(a*31+c.charCodeAt(0))>>>0,7);
    const [mk, opts={}]=def, g=opts.ground??'grass', GY=opts.gy??262;
    let body=back(opts.back??'city', seed);
    const sc=opts.scale??1, lm=M[mk](0, opts.o||{});
    body+=sc===1?lm:G(`scale(${sc})`,lm);
    const ground=GROUND[g]?R(-420,0,840,60,GROUND[g]):'';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300" preserveAspectRatio="xMidYMid slice">${sky(opts.sky||'day', seed)}<g transform="translate(400 ${GY})">${ground}${body}</g></svg>`;
  }

  /* ---------- catalogue: city → landmark. Names in Polish, English and local spelling (lower case, no accents). ---------- */
  const W={sky:'warm'}, SEA={ground:'none', back:'hills'}, NOB={back:'none'};
  const CITIES=[
    [['rzym','rome','roma','fiumicino','ciampino'], 'colosseum', {sky:'warm'}],
    [['barcelona'], 'sagrada', {sky:'warm', scale:.9}],
    [['paryz','paris','beauvais','orly','charles de gaulle'], 'eiffel', {back:'city', scale:1}],
    [['londyn','london','stansted','luton','gatwick','heathrow'], 'bigBen', {back:'city', scale:.95}],
    [['ateny','athens','athina'], 'acropolis', {sky:'warm', back:'city'}],
    [['piza','pisa'], 'pisa', {}],
    [['florencja','florence','firenze'], 'florence', {sky:'warm', back:'hills'}],
    [['mediolan','milan','milano','malpensa','linate','bergamo'], 'milanDuomo', {}],
    [['kolonia','cologne','koln'], 'cologne', {}],
    [['wieden','vienna','wien'], 'stephansdom', {scale:.95}],
    [['praga','prague','praha'], 'tyn', {}],
    [['budapeszt','budapest'], 'parliamentHU', {ground:'none', o:{}, back:'hills', water:true}],
    [['stambul','istanbul','sabiha'], 'mosque', {sky:'warm', scale:.95}],
    [['amsterdam'], 'canal', {ground:'none', back:'none'}],
    [['santoryn','santorini','thira'], 'santorini', {ground:'none', back:'none', sky:'warm'}],
    [['mykonos'], 'windmills', {ground:'none', back:'none', sky:'warm'}],
    [['edynburg','edinburgh'], 'edinburgh', {back:'none'}],
    [['lizbona','lisbon','lisboa'], 'lisbon', {ground:'none', back:'hills', sky:'warm'}],
    [['sewilla','seville','sevilla'], 'giralda', {sky:'warm', ground:'sand'}],
    [['nicea','nice'], 'niceProm', {ground:'none', back:'hills', sky:'warm'}],
    [['marsylia','marseille'], 'marseille', {ground:'none', back:'none', sky:'warm'}],
    [['berlin'], 'brandenburg', {ground:'pave'}],
    [['monachium','munich','munchen','memmingen'], 'munich', {back:'none'}],
    [['hamburg'], 'elbphil', {ground:'none'}],
    [['frankfurt'], 'skyline', {ground:'none', o:{seed:6}}],
    [['sztokholm','stockholm','arlanda','skavsta'], 'stockholm', {ground:'none'}],
    [['tromso'], 'arctic', {ground:'none', back:'none', sky:'night'}],
    [['helsinki'], 'helsinki', {ground:'pave', sky:'cold'}],
    [['reykjavik'], 'hallgrim', {back:'none', sky:'cold', ground:'pave'}],
    [['tallin','tallinn'], 'tallinn', {}],
    [['ryga','riga'], 'riga', {ground:'pave', scale:.85}],
    [['liverpool'], 'liver', {ground:'none'}],
    [['dublin'], 'dublin', {ground:'none', back:'none'}],
    [['shannon','cliffs'], 'cliffs', {ground:'none', back:'none'}],
    [['bolonia','bologna'], 'twoTowers', {sky:'warm', ground:'pave'}],
    [['turyn','turin','torino'], 'mole', {back:'none'}],
    [['wenecja','venice','venezia','treviso'], 'venice', {ground:'none', back:'none', sky:'warm'}],
    [['neapol','naples','napoli'], 'naples', {ground:'none', back:'none', sky:'warm'}],
    [['katania','catania'], 'etna', {back:'none', sky:'warm'}],
    [['palermo'], 'palermo', {sky:'warm', ground:'sand'}],
    [['split'], 'split', {ground:'none', back:'hills', sky:'warm'}],
    [['dubrownik','dubrovnik'], 'dubrovnik', {ground:'none', back:'hills', sky:'warm'}],
    [['saloniki','thessaloniki','salonika'], 'whiteTower', {ground:'none', back:'city', sky:'warm'}],
    [['rodos','rhodes'], 'rhodes', {ground:'none', back:'none', sky:'warm'}],
    [['korfu','corfu','kerkyra'], 'fortSea', {ground:'none', back:'hills', sky:'warm'}],
    [['heraklion','iraklion','kreta','crete'], 'fortSea', {ground:'none', back:'hills', sky:'warm', o:{bell:false}}],
    [['chania'], 'chania', {ground:'none', back:'hills', sky:'warm'}],
    [['malta','valletta'], 'valletta', {ground:'none', back:'none', sky:'warm'}],
    [['sofia'], 'sofia', {back:'none', ground:'pave'}],
    [['bukareszt','bucharest','bucuresti'], 'athenaeum', {ground:'pave'}],
    [['antalya'], 'antalya', {ground:'none', back:'none', sky:'warm'}],
    [['tel awiw','tel aviv'], 'telaviv', {ground:'none', back:'none', sky:'warm'}],
    [['kutaisi','tbilisi','batumi'], 'bagrati', {back:'none'}],
    [['erywan','yerevan'], 'ararat', {back:'none', sky:'warm', ground:'pave'}],
    [['baku'], 'baku', {ground:'none', back:'none', sky:'warm'}],
    [['madryt','madrid'], 'madrid', {ground:'pave', sky:'warm'}],
    [['malaga'], 'malaga', {sky:'warm', back:'none', ground:'sand'}],
    [['alicante'], 'alicante', {ground:'none', back:'none', sky:'warm'}],
    [['walencja','valencia'], 'valencia', {sky:'warm', ground:'sand'}],
    [['palma','majorka','mallorca'], 'palmaFull', {ground:'none', back:'none', sky:'warm'}],
    [['teneryfa','tenerife'], 'volcanoSea', {ground:'none', back:'none', sky:'warm', o:{snow:true}}],
    [['gran canaria','las palmas','fuerteventura'], 'dunes', {ground:'none', back:'none', sky:'warm'}],
    [['lanzarote'], 'lanzarote', {ground:'none', back:'none', sky:'warm'}],
    [['ibiza'], 'dalt', {ground:'none', back:'none', sky:'warm'}],
    [['minorka','menorca','mahon'], 'menorca', {ground:'none', back:'none', sky:'warm'}],
    [['madera','madeira','funchal'], 'madeira', {ground:'none', back:'none', sky:'warm'}],
    [['ponta delgada','azory','azores'], 'azores', {back:'none', ground:'grass'}],
    [['faro','algarve'], 'algarve', {ground:'none', back:'none', sky:'warm'}],
    [['porto','oporto'], 'porto', {ground:'none', back:'none', sky:'warm'}],
    [['girona'], 'girona', {ground:'none', back:'none', sky:'warm'}],
    [['reus','tarragona'], 'tarragona', {ground:'none', back:'none', sky:'warm'}],
    [['bilbao'], 'bilbao', {ground:'none', back:'none'}],
    [['dortmund','dusseldorf','weeze','stuttgart','hahn'], 'tvRiver', {ground:'none'}],
    [['norymberga','nuremberg','nurnberg'], 'nuremberg', {back:'none'}],
    [['drezno','dresden'], 'dresden', {ground:'none'}],
    [['lipsk','leipzig'], 'leipzig', {ground:'pave'}],
    [['hanower','hannover','hanover'], 'hannover', {ground:'pave'}],
    [['brema','bremen'], 'bremen', {ground:'pave'}],
    [['karlsruhe','baden-baden'], 'karlsruhe', {ground:'grass'}],
    [['salzburg'], 'salzburg', {back:'none'}],
    [['innsbruck'], 'innsbruck', {back:'none'}],
    [['graz'], 'graz', {back:'none'}],
    [['zurych','zurich'], 'zurich', {ground:'none', back:'none'}],
    [['genewa','geneva','geneve'], 'geneva', {ground:'none', back:'none'}],
    [['bazylea','basel','miluza','mulhouse'], 'basel', {ground:'none'}],
    [['luksemburg','luxembourg'], 'luxembourg', {back:'none'}],
    [['rotterdam'], 'erasmus', {ground:'none'}],
    [['eindhoven'], 'evoluon', {back:'city'}],
    [['bruksela','brussels','bruxelles','charleroi'], 'brussels', {ground:'pave', scale:.85}],
    [['lyon'], 'fourviere', {ground:'none', back:'none'}],
    [['tuluza','toulouse'], 'toulouse', {ground:'none', sky:'warm'}],
    [['bordeaux'], 'bordeaux', {ground:'none', back:'city'}],
    [['nantes'], 'nantes', {ground:'none'}],
    [['glasgow'], 'glasgow', {ground:'none'}],
    [['manchester'], 'manchester', {ground:'pave'}],
    [['birmingham'], 'birmingham', {ground:'none'}],
    [['leeds'], 'leeds', {ground:'pave'}],
    [['newcastle'], 'tyne', {ground:'none'}],
    [['belfast'], 'belfast', {ground:'none'}],
    [['bristol'], 'clifton', {ground:'none', back:'none'}],
    [['east midlands','nottingham'], 'nottingham', {back:'city'}],
    [['aberdeen'], 'aberdeen', {ground:'none'}],
    [['cork'], 'cork', {ground:'none'}],
    [['kopenhaga','copenhagen','kobenhavn'], 'nyhavn', {ground:'none', back:'none'}],
    [['billund','aalborg','aarhus'], 'danish', {back:'none'}],
    [['malmo'], 'malmo', {ground:'none'}],
    [['goteborg','gothenburg'], 'gothenburg', {ground:'none'}],
    [['oslo','torp'], 'osloHall', {ground:'none', back:'none'}],
    [['bergen'], 'bryggen', {ground:'none', back:'none'}],
    [['stavanger'], 'preikestolen', {ground:'none', back:'none'}],
    [['trondheim'], 'nidaros', {ground:'pave'}],
    [['rovaniemi','laponia','lapland'], 'lapland', {ground:'none', back:'none', sky:'night'}],
    [['turku'], 'turku', {ground:'none'}],
    [['wilno','vilnius'], 'vilnius', {back:'none', ground:'pave'}],
    [['kowno','kaunas'], 'kaunas', {ground:'none'}],
    [['belgrad','belgrade','beograd','nisz','nis'], 'belgrade', {ground:'none'}],
    [['sarajewo','sarajevo'], 'sarajevo', {back:'none'}],
    [['skopje'], 'skopje', {ground:'none', back:'none'}],
    [['ochryda','ohrid'], 'ohrid', {ground:'none', back:'none'}],
    [['lublana','ljubljana'], 'ljubljana', {ground:'none', back:'none'}],
    [['zagrzeb','zagreb'], 'zagreb', {ground:'pave', scale:.85}],
    [['pula'], 'pula', {ground:'none', back:'none', sky:'warm'}],
    [['zadar'], 'zadar', {ground:'none', back:'hills', sky:'warm'}],
    [['tivat','podgorica','czarnogora','montenegro','kotor'], 'montenegro', {ground:'none', back:'none'}],
    [['tirana'], 'tirana', {back:'none', ground:'pave'}],
    [['prisztina','pristina','prishtina'], 'pristina', {back:'none', ground:'pave'}],
    [['warna','varna','burgas'], 'blackSea', {ground:'none', back:'none', sky:'warm'}],
    [['kluz','cluj','cluj-napoca'], 'cluj', {ground:'pave'}],
    [['timisoara'], 'timisoara', {ground:'pave'}],
    [['jassy','iasi'], 'iasi', {ground:'pave', scale:.88}],
    [['sybin','sibiu'], 'sibiu', {ground:'pave'}],
    [['kiszyniow','chisinau','kishinev'], 'kishinev', {ground:'pave'}],
    [['bratyslawa','bratislava'], 'bratislava', {ground:'none', back:'none'}],
    [['koszyce','kosice'], 'kosice', {ground:'pave'}],
    [['brno'], 'brno', {back:'none'}],
    [['ostrawa','ostrava'], 'ostrava', {back:'none'}],
    [['debreczyn','debrecen'], 'debrecen', {ground:'pave'}],
    [['izmir'], 'izmir', {ground:'none', back:'city', sky:'warm'}],
    [['bodrum','dalaman'], 'bodrum', {ground:'none', back:'none', sky:'warm'}],
    [['kos'], 'kos', {ground:'none', back:'none', sky:'warm'}],
    [['zakynthos','zante'], 'navagio', {ground:'none', back:'none', sky:'warm'}],
    [['larnaka','larnaca','cypr','cyprus'], 'cyprus', {ground:'none', back:'none', sky:'warm'}],
    [['pafos','paphos'], 'paphos', {ground:'none', back:'none', sky:'warm'}],
    [['bari','brindisi'], 'bari', {ground:'none', back:'none', sky:'warm'}],
    [['cagliari','olbia','sardynia','sardinia'], 'sardinia', {ground:'none', back:'none', sky:'warm'}],
    [['werona','verona'], 'verona', {ground:'pave', sky:'warm'}],
    [['genua','genoa','genova'], 'genoa', {ground:'none', back:'none'}],
    [['triest','trieste'], 'trieste', {ground:'none', back:'none'}],
    [['warszawa','warsaw','modlin','chopin'], 'pkin', {ground:'pave', scale:.82}],
    [['gdansk'], 'gdansk', {ground:'none'}],
    [['krakow','cracow'], 'mariacki', {ground:'pave'}],
    [['wroclaw'], 'wroclaw', {ground:'pave'}],
    [['katowice'], 'spodek', {back:'none'}],
    [['poznan'], 'poznan', {ground:'pave'}],
    [['rzeszow'], 'rzeszow', {ground:'pave'}],
  ];
  // composed variants that reuse the parts above
  M.volcanoSea=(x,{snow=false}={})=>K.volcano(x,{w:640,h:200,col:'#9B7E6A',snow})+K.water(-8,{col:'#2F86C2'})+K.row(x+140,x+280,{seed:5,h:[30,50],cols:[C.white,C.cream],roof:['flat'],rc:C.white}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -8)"')+K.palm(x-200,{h:90})+K.palm(x-150,{h:76});
  M.menorca=(x)=>K.water(-8,{col:'#2CB3C9'})+K.rockHill(x-420,x+40,90,'#C9B48C',{seed:9})+K.lighthouse(x-140,{h:110,c1:C.white,c2:C.white}).replace(/<rect([^>]*)y="-1[0-9]{2}"/,'<rect$1y="-120"')+P(`M${x+40} -8Q${x+160} -40 ${x+420} -60V-8Z`,'#B8A47C')+K.boat(x+60,{sail:true});
  M.madeira=(x)=>K.water(-8,{col:C.water2})+P(`M${x-420} -8V-200Q${x-200} -230 ${x-60} -150Q${x+60} -100 ${x+140} -8Z`,'#5E8A5A')+K.row(x-300,x-60,{seed:8,h:[30,50],cols:[C.white,C.cream],roof:['hip'],rc:C.terra}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -110)"')+K.tower(x+40,{w:26,h:110,col:C.white,roof:'pyramid',rc:'#3E4A5E',top:'cross'})+K.palm(x+150,{h:86})+K.boat(x+250,{sail:true});
  M.tarragona=(x)=>K.water(-8,{col:'#2F86C2'})+R(x-260,-90,300,82,'#D9C3A0')+arches(x-250,-80,8,36,22,60,'#A88F68')+M.colosseum(x+150,{w:200,h:70,ruin:true,col:'#D9C3A0'}).replace(/<clipPath id="cc">/,'<clipPath id="cc2">').replace(/url\(#cc\)/,'url(#cc2)');
  M.bilbao=(x)=>K.mountains(-420,420,120,{col:'#7F9B86',seed:4,snow:false,y:-20})+K.water(-8,{col:C.water2})+P(`M${x-160} -8Q${x-170} -90 ${x-90} -100Q${x-60} -160 ${x} -120Q${x+40} -180 ${x+80} -110Q${x+150} -120 ${x+170} -8Z`,'#C3CAD4')+L(`M${x-100} -40Q${x} -120 ${x+120} -40M${x-60} -80Q${x+20} -150 ${x+90} -90`,'#E8ECF1',3)+K.row(x+180,x+300,{seed:3,h:[50,80],cols:[C.cream,C.pink]});
  M.tvRiver=(x)=>K.water(-8,{col:C.water2})+M.skyline(x-120,{seed:4,n:5,river:false}).replace(/<rect/g,'<rect opacity=".85"')+R(x+90,-250,10,242,'#B7BFCB')+E(x+95,-180,20,10,'#B7BFCB')+R(x+80,-196,30,10,'#9AA4B5')+L(`M${x+95} -250v-24`,C.red,3)+K.row(x+140,x+280,{seed:6,h:[50,80],cols:[C.cream,C.yellow,C.pink]});
  M.nuremberg=(x)=>K.rockHill(x-280,x+280,90,C.rock,{seed:2})+G('translate(0 -86)',K.walls(x-160,x+140,{h:46,col:'#C99A73',top:'#A97A55',towers:[x+100],tw:46,th:110,roof:'cone',rc:'#A94E33'})+K.house(x-120,{w:90,h:70,col:'#C99A73',rc:'#A94E33',door:false})+K.tower(x-20,{w:30,h:100,col:'#C99A73',roof:'helm',rc:'#A94E33',rh:40}))+K.row(x-280,x+280,{seed:4,h:[40,60],cols:[C.cream,'#F1E2C8'],rc:'#A94E33'});
  M.dresden=(x)=>K.water(-8,{col:C.water})+R(x-260,-56,520,48,'#D9CDB6')+wins(x-250,-48,22,1,23,0,8,16,'#8E826D')+R(x-60,-120,120,64,'#D9CDB6')+K.dome(x,-120,{r:56,col:'#B3A48A',tall:1.3,lc:'#D9CDB6'})+[-60,60].map(d=>K.tower(x+d,{w:16,h:0,col:'#D9CDB6',roof:'baroque',rc:'#B3A48A',belfry:false}).replace(/^/,'').replace(/<path/,'<path transform="translate(0 -120)"')).join('')+K.tower(x+180,{w:30,h:160,col:'#D9CDB6',roof:'baroque',rc:'#7E8F7A'});
  M.leipzig=(x)=>K.hill(-420,420,40,C.green,{peak:.5})+R(x-160,-20,320,20,'#9A8E7E')+R(x-90,-140,180,120,'#8E8476')+K.dome(x,-140,{r:70,col:'#7E7568',lantern:false,tall:.7})+[-70,-35,0,35,70].map(d=>P(`M${x+d-8} -40v-60h16v60Z`,'#6F6659')).join('')+R(x-420,-14,840,10,'#B9D3E6');
  M.hannover=(x)=>K.water(0,{col:C.water,h:40,foam:false})+R(x-200,-90,400,90,'#D9C3A0')+wins(x-190,-80,16,3,24,26,8,14,'#8E7A5A')+R(x-50,-150,100,60,'#D9C3A0')+K.dome(x,-150,{r:46,col:C.copper,tall:1.3,lc:'#D9C3A0'})+[-200,200].map(d=>P(`M${x+d-24} -90L${x+d} -130L${x+d+24} -90Z`,C.copper)).join('');
  M.bremen=(x)=>K.row(x-260,x-90,{seed:4,h:[90,120],cols:['#C9A06E','#B88E5E'],roofs:['step'],rc:'#8E6E44'})+R(x-90,-110,200,110,'#8F5A3C')+arches(x-80,-40,6,32,18,40,'#6E4430')+wins(x-80,-100,6,2,32,26,14,16,C.cream)+R(x-90,-114,200,6,C.copper)+tri(x-30,-114,80,50,'#8F5A3C')+K.tower(x+170,{w:34,h:190,col:'#8F5A3C',roof:'spire',rc:C.copper})+K.tower(x+215,{w:34,h:190,col:'#8F5A3C',roof:'spire',rc:C.copper});
  M.karlsruhe=(x)=>R(x-220,-70,440,70,'#F0E3C4')+wins(x-210,-60,22,2,19.5,28,8,16,'#8E7E62')+tri(x-224,-70,448,30,'#7E8F7A')+R(x-30,-200,60,130,'#F0E3C4')+K.dome(x,-200,{r:30,col:'#7E8F7A',lantern:true,lc:'#F0E3C4'})+[-300,300].map(d=>L(`M${x} 0L${x+d} -30`,'#7E9B74',3)).join('');
  M.salzburg=(x)=>K.mountains(-420,420,150,{col:'#9FB0C8',seed:3,y:-30})+K.hill(x-80,x+300,130,C.green3,{peak:.55})+G('translate(0 -128)',K.walls(x+30,x+250,{h:50,col:C.white,top:'#C9CFD8',towers:[x+60,x+180],tw:40,th:80,roof:'cone',rc:'#8E9AAE'}))+K.row(x-280,x+120,{seed:5,h:[50,80],cols:[C.cream,C.yellow,C.pink],rc:'#8E9AAE'})+K.dome(x-120,-90,{r:32,col:C.copper,drum:20,dc:C.white})+[-160,-80].map(d=>K.tower(x+d,{w:20,h:110,col:C.white,roof:'baroque',rc:C.copper})).join('');
  M.innsbruck=(x)=>K.mountains(-420,420,210,{col:'#8EA2C0',seed:6,y:-20,n:5})+K.row(x-280,x+280,{seed:3,h:[70,100],cols:[C.yellow,C.pink,C.cream,C.green2,C.blue2],roofs:['hip'],rc:C.terra})+R(x-30,-140,60,40,'#E8D7B0')+P(`M${x-34} -140L${x} -170L${x+34} -140Z`,C.gold);
  M.graz=(x)=>K.hill(x-200,x+200,140,C.green3,{peak:.5})+G('translate(0 -138)',K.tower(x,{w:40,h:70,col:'#EFE6D2',roof:'helm',rc:'#3E4A5E',rh:44,clock:true}))+K.row(x-280,x+280,{seed:7,h:[50,80],cols:[C.cream,C.yellow,C.pink],rc:C.terra});
  M.zurich=(x)=>K.mountains(-420,420,90,{col:'#B4C3D8',seed:2,y:-40})+K.water(-8,{col:C.water})+R(x-90,-110,180,102,'#D9CDB6')+[-40,40].map(d=>R(x+d-22,-210,44,110,'#D9CDB6')+arches(x+d-10,-195,1,20,20,30,C.ink)+K.dome(x+d,-210,{r:22,col:'#7E8F7A',lantern:false,tall:1.4})).join('')+K.row(x+110,x+280,{seed:3,h:[60,90],cols:[C.cream,C.pink,C.yellow]});
  M.geneva=(x)=>K.mountains(-420,420,150,{col:'#A9B8CE',seed:8,y:-20})+K.water(-8,{col:'#3E8FC4'})+P(`M${x-8} -8C${x-10} -120 ${x-4} -200 ${x} -250C${x+4} -200 ${x+12} -120 ${x+8} -8Z`,C.white,'opacity=".9"')+E(x+14,-248,16,10,C.white,'opacity=".8"')+K.row(x-280,x-80,{seed:6,h:[60,90],cols:[C.cream,'#E8DCC0']}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -8)"');
  M.basel=(x)=>K.water(-8,{col:C.water})+R(x-120,-100,240,92,'#C46A52')+tri(x-124,-100,248,60,'#8F4A33')+[-60,60].map(d=>R(x+d-20,-180,40,80,'#C46A52')+P(`M${x+d-22} -180L${x+d} -250L${x+d+22} -180Z`,'#C46A52')+arches(x+d-8,-170,1,16,16,30,C.ink)).join('')+`<defs><pattern id="bt" width="12" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L6 0L12 8" stroke="${C.yellow}" stroke-width="2" fill="none"/></pattern></defs>`+tri(x-124,-100,248,60,'url(#bt)');
  M.clifton=(x)=>P(`M${x-420} 0V-160L${x-180} -150L${x-150} 0Z`,'#7F7568')+P(`M${x+420} 0V-160L${x+180} -150L${x+150} 0Z`,'#7F7568')+P(`M${x-420} -160L${x-180} -150L${x-182} -160L${x-420} -172Z`,C.green)+P(`M${x+420} -160L${x+180} -150L${x+182} -160L${x+420} -172Z`,C.green)+R(x-150,-20,300,20,C.water2)+M.suspension(x,{col:'#4A4F5C',span:340,th:230,deck:-150,stone:true,water:false});
  M.nyhavn=(x)=>M.canal(x,{cols:['#E9C46A','#C9584B','#7FA8C9','#E2853E','#F3EAD6','#9BC48A','#E7A38C'],roofs:['gable','gable','hip'],win:C.ink,seed:6,h:[80,110],boat:false})+[[-150],[-30],[100]].map(([d])=>K.boat(x+d,{mast:true,col:[C.white,C.red,'#2E6DB4'][Math.abs(d)%3]})).join('');
  M.danish=(x)=>K.hill(-420,420,50,C.green,{peak:.5})+K.row(x-260,x+260,{seed:9,h:[50,70],cols:['#E9C46A','#C9584B','#F3EAD6','#E2853E'],rc:'#5D6478'})+[-200,180].map(d=>L(`M${x+d} 0V-160`,C.white,4)+L(`M${x+d} -160l-30 -24M${x+d} -160l34 -8M${x+d} -160l-4 38`,C.white,3)).join('');
  M.kos=(x)=>K.water(-8,{col:'#2F86C2'})+K.walls(x-200,x+60,{h:60,col:'#D8C49C',top:'#B9A27A',towers:[x-170,x+30],tw:36,th:90}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -8)"')+K.palm(x+120,{h:110})+K.palm(x+190,{h:96})+K.boat(x+260,{sail:true});
  M.bari=(x)=>K.water(-8,{col:'#2F86C2'})+R(x-150,-110,240,102,'#E9DDC2')+tri(x-154,-110,248,50,'#E9DDC2')+O(x-30,-120,12,'#B9A780')+R(x+90,-180,40,172,'#E9DDC2')+arches(x+98,-168,1,24,24,40,C.ink)+P(`M${x+88} -180L${x+110} -210L${x+132} -180Z`,'#D6C8AA')+R(x-260,-16,100,8,C.stone2)+K.boat(x+220,{c2:'#2E6DB4'});
  M.sardinia=(x)=>K.water(-8,{col:'#2CB3C9'})+K.rockHill(x-420,x-60,120,'#C9A57A',{seed:5})+K.rockHill(x+80,x+420,90,'#B9956A',{seed:6})+P(`M${x-80} -8Q${x} -24 ${x+100} -8Z`,'#F3E6C8')+K.tower(x-200,{w:30,h:90,col:'#D8C49C',roof:'crenel'}).replace(/<(rect|path|circle|ellipse)/g,'<$1 transform="translate(0 -100)"')+K.boat(x+20,{sail:true});
  M.verona=(x)=>M.colosseum(x,{w:340,h:100,ruin:false,col:'#E2B79A'})+K.cypress(x-200,{h:80})+K.cypress(x+200,{h:80});
  M.pula=(x)=>K.water(-8,{col:'#2F86C2'})+M.colosseum(x,{w:300,h:120,ruin:false,col:'#E8DCC6'}).replace(/<rect/,'<rect')+K.boat(x+250,{sail:true});
  M.zadar=(x)=>K.water(-8,{col:'#2F86C2'})+R(x-260,-20,520,12,C.stone2)+R(x-160,-80,140,60,'#E8DCC6')+K.dome(x-90,-80,{r:30,col:'#E8DCC6',lantern:false,tall:.9})+K.tower(x+40,{w:30,h:160,col:'#E8DCC6',roof:'pyramid',rc:C.stone3,top:'cross'})+L(`M${x+120} -14H${x+260}`,C.white,4,'stroke-dasharray="6 4"');
  M.pristina=(x)=>K.mountains(-420,420,120,{col:'#A6B6CC',seed:14,y:-20,snow:false})+R(x-100,-90,200,90,C.white)+K.dome(x,-90,{r:40,col:'#7E8F7A',lantern:true,lc:C.white})+K.minaret(x+150,{h:170})+K.row(x-280,x-110,{seed:4,h:[50,70],cols:[C.cream,C.pink,C.yellow]});
  M.cluj=(x)=>K.row(x-260,x+260,{seed:3,h:[60,90],cols:[C.cream,C.yellow,C.pink,C.green2],rc:C.terra})+R(x-110,-110,220,110,'#B9A98E')+tri(x-114,-110,228,60,'#8E7A5E')+K.tower(x+90,{w:44,h:190,col:'#B9A98E',roof:'spire',rc:'#8E7A5E',rh:90});
  M.timisoara=(x)=>R(x-120,-100,240,100,'#E9DDC2')+`<defs><pattern id="ro" width="12" height="10" patternUnits="userSpaceOnUse"><path d="M0 10L6 0L12 10" fill="#7E9B5A"/><path d="M0 10L6 3L12 10" fill="#E9C46A"/></pattern></defs>`+[-80,80,0].map((d,i)=>R(x+d-20,i===2?-200:-150,40,i===2?100:50,'#E9DDC2')+P(`M${x+d-22} ${i===2?-200:-150}L${x+d} ${i===2?-270:-200}L${x+d+22} ${i===2?-200:-150}Z`,'url(#ro)')).join('')+P(`M${x-124} -100L${x} -140L${x+124} -100Z`,'url(#ro)');
  M.iasi=(x)=>R(x-220,-110,440,110,'#D9CDB6')+wins(x-210,-100,20,3,21.5,30,8,18,'#8E826D')+[-220,-140,140,220].map(d=>P(`M${x+d-4} -110l4 -30l4 30Z`,'#D9CDB6')).join('')+R(x-30,-230,60,120,'#D9CDB6')+O(x,-190,14,C.white)+P(`M${x-32} -230L${x} -280L${x+32} -230Z`,'#5D6478')+K.columns(x,0,{w:80,h:60,n:4,col:'#E5DBC6',shade:C.stone3,ped:false,steps:false});
  M.bratislava=(x)=>K.water(-8,{col:C.water})+K.hill(x-300,x+300,100,C.green3,{peak:.5})+G('translate(0 -96)',R(x-110,-80,220,80,C.white)+wins(x-100,-70,9,2,24,30,8,14,'#5D6478')+tri(x-114,-80,228,26,C.terra)+[-110,110].map(d=>R(x+d-16,-120,32,120,C.white)+tri(x+d-18,-120,36,28,C.terra)).join(''))+K.tower(x+260,{w:22,h:130,col:'#C9C1B0',roof:'needle',rc:C.copper,top:'gold'});
  M.kosice=(x)=>R(x-120,-110,240,110,'#B9A98E')+arches(x-110,-90,6,38,16,60,'#8E7A5E')+`<defs><pattern id="ks" width="12" height="10" patternUnits="userSpaceOnUse"><path d="M0 10L6 0L12 10" fill="#C9473A"/><path d="M0 10L6 4L12 10" fill="#E9C46A"/></pattern></defs>`+P(`M${x-124} -110L${x} -170L${x+124} -110Z`,'url(#ks)')+K.tower(x-90,{w:44,h:200,col:'#B9A98E',roof:'baroque',rc:'#7E8F7A'});
  M.brno=(x)=>K.hill(x-300,x+200,110,C.green3,{peak:.55})+G('translate(0 -104)',R(x-90,-60,180,60,'#D9CDB6')+tri(x-94,-60,188,40,'#6E7889')+[-40,40].map(d=>R(x+d-14,-120,28,60,'#D9CDB6')+P(`M${x+d-16} -120L${x+d} -200L${x+d+16} -120Z`,'#3E4559')).join(''))+K.row(x-280,x+280,{seed:6,h:[40,60],cols:[C.cream,C.yellow,C.pink],rc:C.terra});
  M.ostrava=(x)=>K.hill(-420,420,40,C.green,{peak:.5})+R(x-140,-170,60,170,'#6E7889')+L(`M${x-110} -170V-250`,'#6E7889',8)+R(x-60,-120,140,120,'#8E6A5A')+[x+120,x+180].map(cx=>R(cx-12,-200,24,200,'#8E9AAE')+L(`M${cx} -200v-20`,C.red,2)).join('')+P(`M${x-40} -120L${x+10} -200L${x+60} -120Z`,'#BFC9D9');
  M.genoa=(x)=>K.water(-8,{col:C.water})+K.row(x-280,x+60,{seed:5,h:[60,110],cols:[C.yellow,C.pink,'#E59E6E',C.cream],roofs:['flat'],rc:'#C77A50'})+R(x+150,-40,60,32,'#D9CDB6')+R(x+158,-170,44,130,'#E8E0CE')+R(x+164,-210,32,40,'#E8E0CE')+R(x+160,-216,40,8,'#5D6478')+R(x+170,-232,20,16,C.yellow)+P(`M${x+168} -232L${x+180} -244L${x+192} -232Z`,'#5D6478')+K.boat(x+260,{mast:true});
  M.trieste=(x)=>K.water(-8,{col:C.water})+K.rockHill(x-60,x+280,60,'#A0927F',{seed:2})+G('translate(0 -50)',R(x+40,-90,160,90,C.white)+merlons(x+40,-90,160,10,9,9,C.white)+R(x+160,-130,40,40,C.white)+merlons(x+160,-130,40,3,8,8,C.white)+wins(x+50,-76,7,2,20,30,8,16,'#5D6478'))+K.row(x-280,x-60,{seed:3,h:[60,90],cols:[C.cream,'#E8DCC0',C.yellow]});

  const norm=(s)=>String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/ł/g,'l').replace(/ø/g,'o').replace(/æ/g,'ae').replace(/[()\/-]/g,' ').replace(/\s+/g,' ').trim();
  const INDEX=[]; for(const [names, mk, opts] of CITIES) for(const n of names) INDEX.push([norm(n), [mk, opts], norm(names[0])]);
  INDEX.sort((a,b)=>b[0].length-a[0].length);
  function find(name){
    const n=norm(name); if(!n) return null;
    const first=n.split(',')[0].trim();
    for(const [k, def, city] of INDEX) if(first===k||first.startsWith(k+' ')||first.endsWith(' '+k)) return {key:city, def};
    return null;
  }
  const CACHE=new Map();
  function svg(name){ const m=find(name); if(!m) return ''; if(CACHE.has(m.key)) return CACHE.get(m.key); let s=''; try{ s=compose(m.def, m.key); }catch(e){ s=''; } CACHE.set(m.key, s); return s; }
  function url(name){ const s=svg(name); return s?'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(s):''; }
  root.PVCA={has:(name)=>!!find(name), find, svg, url, CITIES, LANDMARKS:M};
})(typeof window!=='undefined'?window:globalThis);
