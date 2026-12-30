/*
 * Truss studio: shows the finished drawing of the Truss Lab as a shaded, solid structure in the light viewport.
 *
 * It only reads the drawing made by truss_ui.js (positions, colours, line widths) and adds one layer behind the
 * members. The layer is marked data-studio, takes no pointer events, is hidden from screen readers and is left out
 * of the PNG/SVG export and of the print. Labels, handles, hit areas and all numbers stay those of truss_ui.js.
 * Without this file, or if it fails, the page shows the plain drawing.
 */
window.TrussStudio=(()=>{
 'use strict';
 const NS='http://www.w3.org/2000/svg';
 // Ink of the plain drawing -> dark side, body and lit side of the solid. The colour words of the page stay true.
 const INK={
  '#086ac7':['#0b3f7a','#1f6fc6','#a9cdf2'],   // tension: blue
  '#b65009':['#7a3407','#d4680f','#f8c79c'],   // compression: orange
  '#71849a':['#5b6875','#a3aeb9','#e6eaee'],   // zero force
  '#365e80':['#55616d','#a7b1bb','#eceff2'],   // not solved yet: plain steel
  '#e58a00':['#8a6206','#efb52b','#fdebb8'],   // selected
  '#db8500':['#8a6206','#efb52b','#fdebb8'],
  '#a328ae':['#57174f','#93258a','#d9a3d3'],   // applied force: purple
  '#9b249f':['#57174f','#93258a','#d9a3d3'],
  '#08754c':['#1f5a41','#3f8f6b','#a9d6c1'],   // reaction and support: green
  x:['#7f1c1c','#c62f2f','#efb0b0'],y:['#1c5a2c','#2f8f45','#b2ddbb']
 };
 // A small force has a pale tube, the largest force of the model the full colour; the legend uses the same scale.
 const PALE={'#086ac7':['#5f7184','#b3c3d3','#e9eff5'],'#b65009':['#82705f','#d6c3b1','#f4ebe2']};
 const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)),mix=(a,b,t)=>'#'+rgb(a).map((v,i)=>Math.round(v+(rgb(b)[i]-v)*t).toString(16).padStart(2,'0')).join('');
 const inkOf=(c,t=1)=>PALE[c]&&t<1?INK[c].map((v,i)=>mix(PALE[c][i],v,Math.max(0,t))):INK[c]||INK['#365e80'];
 /** Colour of the tube for a force that is the fraction t (-1 to 1) of the largest force. */
 const forceColour=t=>t===0?INK['#71849a'][1]:inkOf(t>0?'#086ac7':'#b65009',Math.abs(t))[1];
 const f=v=>String(Math.round(v*100)/100);
 const nums=d=>(String(d).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)||[]).map(Number);
 const stroke=(a,b,colour,width,more='')=>`<path d="M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}" stroke="${colour}" stroke-width="${f(width)}"${more}/>`;
 const poly=(pts,fill,more='')=>`<path d="M${pts.map(p=>f(p[0])+' '+f(p[1])).join('L')}Z" fill="${fill}"${more}/>`;
 const move=(p,d,k=1)=>[p[0]+d[0]*k,p[1]+d[1]*k];
 const DEPTH=[7,-6];                       // how far a solid reaches back on the screen (px of the drawing)

 /** Unit vector along a->b, its normal on the lit side (light from the upper left) and the length. */
 function frame(a,b){
  const x=b[0]-a[0],y=b[1]-a[1],L=Math.hypot(x,y)||1,u=[x/L,y/L];let n=[-u[1],u[0]];
  if(n[0]*-.42+n[1]*-.9<0)n=[-n[0],-n[1]];
  return {u,n,L};
 }
 /** Round bar between two points: dark side, body, lit side, glint. */
 function tube(a,b,ink,w,cap='butt'){
  const {n}=frame(a,b),o=k=>[move(a,n,k*w),move(b,n,k*w)],c=` stroke-linecap="${cap}"`;
  return stroke(a,b,'#26323d',w+1.6,c)+stroke(a,b,ink[0],w,c)+stroke(...o(.07),ink[1],w*.78,c)+stroke(...o(.19),ink[2],w*.26,c+' stroke-opacity=".75"');
 }
 /** Steel rope: dark core with bright strands. */
 const rope=(a,b,ink,w)=>stroke(a,b,'#26323d',w+1.4)+stroke(a,b,ink[0],w)+stroke(a,b,ink[1],w*.72,' stroke-dasharray="7 4"')+stroke(a,b,ink[2],w*.26,' stroke-dasharray="7 4"');
 /** Solid arrow from tail to tip: round shaft and a cone. */
 function arrow(tail,tip,ink,w=5,head=17,half=8.5){
  const {u,n,L}=frame(tail,tip),h=Math.min(head,L*.62),neck=move(tip,u,-h),k=half*h/head;
  return tube(tail,move(neck,u,2),ink,w)+poly([tip,move(neck,n,k),move(neck,n,-k)],ink[0],' stroke="#26323d" stroke-width="1" stroke-linejoin="round"')+poly([tip,move(neck,n,k),neck],ink[1])+poly([tip,move(neck,n,k*.82),move(neck,n,k*.38)],ink[2],' fill-opacity=".6"');
 }
 /** Outline of a convex shape and its copy pulled back. */
 function hull(points){
  const p=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]),half=list=>{const h=[];for(const q of list){while(h.length>1&&cross(h.at(-2),h.at(-1),q)<=0)h.pop();h.push(q);}h.pop();return h;};
  return [...half(p),...half([...p].reverse())];
 }
 function block(front,d,side,face){
  const back=front.map(p=>move(p,d)),ridge=front.map((p,i)=>`M${f(p[0])} ${f(p[1])}L${f(back[i][0])} ${f(back[i][1])}`).join('');
  return poly(hull([...front,...back]),side,' stroke="#1f4d39" stroke-width="1.3" stroke-linejoin="round"')+`<path d="${ridge}" stroke="#1f4d39" stroke-width=".7"/>`+poly(front,face,' stroke="#1f4d39" stroke-width=".9" stroke-linejoin="round"');
 }
 /** Bearing block under a node: bracket and base plate, with two rollers when the support can slide. */
 function bearing(transform,roller){
  const turn=(/rotate\((-?[\d.e]+)\)/.exec(transform)||[0,0])[1]*Math.PI/180,c=Math.cos(turn),s=Math.sin(turn),d=[DEPTH[0]*c+DEPTH[1]*s,-DEPTH[0]*s+DEPTH[1]*c],base=roller?37:28;
  let out=block([[-25,base],[25,base],[25,base+5],[-25,base+5]],d,'#2b6b4e','url(#tsPlateGreen)');
  if(roller)for(const x of [-9,9])out+=stroke([x,32],move([x,32],d),'#38444f',11,' stroke-linecap="round"')+stroke([x,32],move([x,32],d),'#8b96a1',9.4,' stroke-linecap="round"')+`<circle cx="${x}" cy="32" r="4.8" fill="url(#tsPin)"/><circle cx="${x}" cy="32" r="1.3" fill="#38444f"/>`;
  out+=block([[-4.5,2],[4.5,2],[17,roller?27:28],[-17,roller?27:28]],d,'#2b6b4e','url(#tsGreen)');
  let hatch='';for(let x=-21;x<=21;x+=7)hatch+=`M${x} ${base+6}l-5 6`;
  return `<g transform="${transform}">${out}<path d="${hatch}" stroke="#3c7a5d" stroke-width="1.1" stroke-linecap="round"/></g>`;
 }
 /** Scale bar in mm at the lower right. scale: px of the drawing per mm. */
 function ruler(scale){
  if(!(scale>0))return '';
  const most=210/scale,p=10**Math.floor(Math.log10(most)),L=[5,2,1].map(k=>k*p).find(v=>v<=most),x0=936-L*scale,q=L*scale/4,label=(x,s)=>`<text x="${f(x)}" y="521" text-anchor="middle" font-size="12.5" fill="#1e2a35">${s}</text>`;
  return [0,1,2,3].map(i=>`<rect x="${f(x0+i*q)}" y="499" width="${f(q)}" height="6" fill="${i%2?'#ffffff':'#1e2a35'}"/>`).join('')+`<rect x="${f(x0)}" y="499" width="${f(4*q)}" height="6" stroke="#1e2a35" fill="none"/>`+label(x0,'0')+label(x0+2*q,Number((L/2).toPrecision(6)))+label(x0+4*q,`${Number(L.toPrecision(6))} mm`);
 }
 const DEFS=`<defs>
  <radialGradient id="tsPlate" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="#e4e8eb"/><stop offset=".55" stop-color="#b7bfc7"/><stop offset="1" stop-color="#87929d"/></radialGradient>
  <radialGradient id="tsPin" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#dfe3e7"/><stop offset="1" stop-color="#97a2ad"/></radialGradient>
  <radialGradient id="tsGold" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="#fff6d8"/><stop offset=".45" stop-color="#f3c14a"/><stop offset="1" stop-color="#b98310"/></radialGradient>
  <radialGradient id="tsBlue" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="#dbe6fb"/><stop offset=".45" stop-color="#4b76d8"/><stop offset="1" stop-color="#1a3f9c"/></radialGradient>
  <linearGradient id="tsGreen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6db393"/><stop offset="1" stop-color="#3f8a67"/></linearGradient>
  <linearGradient id="tsPlateGreen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#62a988"/><stop offset="1" stop-color="#4a9371"/></linearGradient>
 </defs>`;

 function build(svg,info){
  const all=s=>[...svg.querySelectorAll(s)],nodes=all('[data-node] circle').map(c=>[+c.getAttribute('cx'),+c.getAttribute('cy')]);
  const lengths=all('[data-member]').map(g=>{const v=nums(g.querySelectorAll('path')[1].getAttribute('d'));return Math.hypot(v[2]-v[0],v[3]-v[1]);}),k=Math.max(.4,Math.min(1,Math.min(...lengths,90)/90));   // k: slimmer parts where the members are short on the screen
  const forces=info?.forces,most=forces?Math.max(...forces.map(Math.abs),1e-8):1;
  const members=all('[data-member]').map(g=>{
   const line=g.querySelectorAll('path')[1],v=nums(line.getAttribute('d')),a=[v[0],v[1]],b=[v[2],v[3]],{u,L}=frame(a,b),t=Math.min(11*k,L*.3);
   return {a:move(a,u,t),b:move(b,u,-t),ink:inkOf(line.getAttribute('stroke'),forces?Math.abs(forces[+g.dataset.member])/most:1),picked:+line.getAttribute('stroke-width')>4,wire:line.hasAttribute('stroke-dasharray'),faint:+line.getAttribute('opacity')<1};
  });
  const supports=all('[data-restraint]').map(g=>({t:g.getAttribute('transform'),roller:!!g.querySelector('circle')}));
  let out=DEFS+supports.map(s=>bearing(s.t,s.roller)).join('');
  for(const m of members){
   if(m.picked)out+=stroke(m.a,m.b,'#efb52b',18*k,' stroke-opacity=".3" stroke-linecap="round"');
   out+=m.wire?`<g opacity="${m.faint?.45:1}">${rope(m.a,m.b,m.ink,(m.picked?6.5:5)*k)}</g>`:tube(m.a,m.b,m.ink,(m.picked?12:10)*k);
  }
  for(const p of nodes)out+=`<circle cx="${f(p[0])}" cy="${f(p[1])}" r="${f(16*k)}" fill="url(#tsPlate)" stroke="#38444f" stroke-width="1.1"/>`;
  // Arrows end at the rim of the pin, so their heads are not hidden by it.
  const along=(p,ink,w,head,half,reach)=>{const v=nums(p.getAttribute('d')),a=[v[0],v[1]],b=[v[2],v[3]],{u}=frame(a,b);return arrow(move(a,u,-reach),move(b,u,-13),ink,w,head,half);};
  for(const p of all('[data-line-load] [data-line-intensity]'))out+=along(p,inkOf(p.getAttribute('stroke')),3.4,11,5.5,10);
  for(const g of all('[data-force]')){const p=g.querySelectorAll('path')[1];out+=along(p,inkOf(p.getAttribute('stroke')),6.6,22,11.5,22);}
  for(const p of all('[data-reaction-arrow]'))out+=along(p,inkOf(p.getAttribute('stroke')),6.6,22,11.5,22);
  // Axes: x to the right (red), y up (green), z towards the viewer (blue).
  out+=arrow([30,490],[80,490],INK.x,3.6,12,5.5)+arrow([30,490],[30,438],INK.y,3.6,12,5.5)+'<circle cx="30" cy="490" r="5.5" fill="url(#tsBlue)" stroke="#38444f"/>';
  return out+ruler(info?.scale);
 }
 /** Called after every redraw with the element that holds the drawing; info: {forces (N, one per member) or null, scale (px per mm)}. */
 function dress(host,info){
  const svg=host.querySelector('svg');host.classList.remove('is-studio');if(!svg)return false;
  try{
   const layer=document.createElementNS(NS,'g');layer.dataset.studio='1';layer.setAttribute('aria-hidden','true');layer.setAttribute('pointer-events','none');layer.setAttribute('fill','none');
   layer.innerHTML=build(svg,info);
   const first=svg.querySelector('[data-member],[data-line-load],[data-restraint],[data-support-rotate],[data-force],[data-reaction],[data-node],#trussGuides');
   svg.insertBefore(layer,first?.parentNode===svg?first:null);host.classList.add('is-studio');return true;
  }catch(error){svg.querySelector('[data-studio]')?.remove();console.warn('Truss studio is off:',error.message);return false;}
 }
 return {dress,forceColour};
})();
