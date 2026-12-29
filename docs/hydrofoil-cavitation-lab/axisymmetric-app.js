'use strict';
const $=id=>document.getElementById(id),numbers=['radius','length','panels','speed','density','ambientPressure','vapourPressure'],controls=[...numbers,'geometry','cavityMode'];
let result=null,kept=null,curves=null,worker=null,yaw=-.55,pitch=.40,drag=null;
const num=v=>Number(v).toPrecision(5),short=v=>String(Number(Number(v).toPrecision(4))),esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const CP_NOTE=' Cp depends on the body shape only. A change of vapour pressure, ambient pressure or speed changes σ, the pressures, the liquid speed and the area below vapour pressure, not Cp.';
/* Every quantity on the surface follows from Cp and the operating condition. Its value at Cp = -sigma belongs to vapour pressure. */
const dynamic=r=>.5*r.inputs.density*r.inputs.speed**2,sigmaOf=r=>r.inception.cavitationNumber,ratioOf=r=>r.inputs.length/(2*r.inputs.radius);
/* Measured drag at the sigma of a solved case, and the kinematic viscosity of water at 20 °C (m²/s) for the Reynolds number next to it. */
const measured=r=>r.cavity?MeasuredError.dragAt(ratioOf(r),sigmaOf(r)):null,WATER=1.004e-6;
const QUANTITIES={
 cp:{label:'Cp',title:'Pressure coefficient Cp',unit:'',signed:true,negativeUp:true,of:cp=>cp},
 cpSigma:{label:'Cp + σ',title:'Cp + σ, zero at vapour pressure',unit:'',signed:true,negativeUp:true,of:(cp,r)=>cp+sigmaOf(r)},
 pressure:{label:'p',title:'Absolute pressure p',unit:'kPa',of:(cp,r)=>(r.inputs.ambientPressure+cp*dynamic(r))/1000},
 gauge:{label:'p − p∞',title:'Pressure relative to the free stream p − p∞',unit:'kPa',signed:true,of:(cp,r)=>cp*dynamic(r)/1000},
 margin:{label:'p − pᵥ',title:'Pressure above vapour pressure p − pᵥ',unit:'kPa',signed:true,of:(cp,r)=>(r.inputs.ambientPressure-r.inputs.vapourPressure+cp*dynamic(r))/1000},
 speed:{label:'|V|',title:'Liquid speed on the surface |V|',unit:'m/s',floor:0,of:(cp,r)=>r.inputs.speed*Math.sqrt(Math.max(0,1-cp))}
};
/* Curves against sigma for one body: ratios to the size of the body. a = length/diameter, radius 1. */
const SWEEP={
 length:{title:'Cavity length / body length',of:(v,a)=>v.length/(2*a)},
 diameter:{title:'Largest cavity diameter / body diameter',of:v=>v.maximumRadius},
 volume:{title:'Cavity volume / body volume',of:(v,a)=>v.volume/(4*Math.PI*a/3)},
 drag:{title:'Drag coefficient C_D',of:v=>v.dragCoefficient},
 detachment:{title:'Start of the cavity: distance from the front / body length',axis:'Distance from the front / body length',of:(v,a)=>(v.detachmentX+a)/(2*a)},
 pressure:{title:'Pressure coefficient Cp along the body for several σ'}
};
const quantity=()=>QUANTITIES[$('quantity').value],withUnit=(v,q)=>short(v)+(q.unit?' '+q.unit:''),shown=()=>kept&&result?[result,kept]:result?[result]:[];
/* Round tick values inside [lo, hi], about n of them. */
function ticks(lo,hi,n=6){const raw=(hi-lo)/n,p=10**Math.floor(Math.log10(raw)),step=p*[1,2,2.5,5,10].find(k=>k*p>=raw*.999),out=[];for(let k=Math.ceil(lo/step-1e-9);k*step<=hi+1e-9*step;k++)out.push(Number((k*step).toPrecision(10)));return out;}
const caseName=r=>`${r.cavity?'with cavity':'fully wetted'}, U = ${short(r.inputs.speed)} m/s, σ = ${short(sigmaOf(r))}`;
function status(message,state='ready'){$('status').textContent=message;$('status').dataset.state=state;}
function error(message){status(message,'error');$('errorMessage').textContent=message;if(!$('errorDialog').open)$('errorDialog').showModal();}
function shapeControl(){const sphere=$('geometry').value==='sphere',cavity=$('cavityMode').value==='developed';if(sphere)$('length').value=2*Number($('radius').value);$('length').disabled=sphere||$('solve').disabled;$('panelsRow').hidden=cavity;$('cavityNote').hidden=!cavity;$('wetNote').hidden=cavity;}
function busy(value){$('solve').disabled=$('sweepRun').disabled=value;$('cancel').disabled=!value;for(const k of [...controls,'open'])$(k).disabled=value;shapeControl();}
function invalidate(){result=null;MeasuredError.show($('measuredError'),null);for(const k of ['metrics','body3d','profile','diagnostics','shape'])$(k).replaceChildren();$('shapeFigure').hidden=$('comparison').hidden=true;$('probe').textContent='Solve, then click a surface band to read its values.';for(const k of ['csv','svg','keep','shapeCsv'])$(k).disabled=true;shapeControl();showSigma();if(curves&&Math.abs(curves.ratio-Number($('length').value)/(2*Number($('radius').value)))>1e-9)curves=null;drawSweep();status('Inputs changed. Solve again.');}
/* The cavitation number of the present inputs, before anything is solved. */
function showSigma(){const v=Object.fromEntries(['speed','density','ambientPressure','vapourPressure'].map(k=>[k,Number($(k).value)])),s=2*(v.ambientPressure-v.vapourPressure)/(v.density*v.speed**2);$('sigmaNow').textContent=Number.isFinite(s)&&s>0?'Cavitation number σ = '+num(s):'';}
function validate(o){
 if(!['sphere','prolate'].includes(o.geometry))throw Error('Choose a sphere or prolate spheroid.');
 for(const k of numbers)if(!Number.isFinite(o[k]))throw Error('Every input must be a finite number.');
 if(o.radius<=0||o.length<=0||o.speed<=0||o.density<=0||o.vapourPressure<0||o.ambientPressure<=o.vapourPressure)throw Error('Use positive dimensions, density and speed, and absolute ambient pressure above vapour pressure.');
 if(!Number.isInteger(o.panels)||o.panels<16||o.panels>512)throw Error('Use 16–512 meridional panels.');
 if(o.geometry==='prolate'&&o.length<2*o.radius)throw Error('A prolate spheroid must be at least as long as its diameter.');
 if((o.yawDeg??0)!==0||(o.incidenceDeg??0)!==0)throw Error('Axisymmetric flow requires zero incidence and yaw.');
 if(o.cavityMode&&!['fully-wetted','developed'].includes(o.cavityMode))throw Error('Choose fully wetted flow or a developed cavity.');
 return o;
}
const inputs=()=>validate({geometry:$('geometry').value,cavityMode:$('cavityMode').value,...Object.fromEntries(numbers.map(k=>[k,Number($(k).value)]))});
function download(name,text,type){const a=document.createElement('a'),u=URL.createObjectURL(new Blob([text],{type}));a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000);}
/* Blue is low, red is high. Quantities with a sign have green at zero, the others in the middle of the range. */
function colour(v,range){const {lo,hi,signed}=range,t=signed?(v>=0?v/Math.max(hi,1e-10):v/Math.max(-lo,1e-10)):2*(v-lo)/Math.max(hi-lo,1e-10)-1,q=Math.max(-1,Math.min(1,t));return q>=0?`rgb(${Math.round(255*q)},${Math.round(255*(1-q))},0)`:`rgb(0,${Math.round(255*(1+q))},${Math.round(-255*q)})`;}
function automaticRange(){const q=quantity(),all=shown().flatMap(r=>r.surface.map(v=>q.of(v.cp,r)));return {lo:Math.min(...all),hi:Math.max(...all),signed:!!q.signed};}
/* Range of the colours: that of all cases on the screen, or the two numbers of the user. */
function colourRange(){
 const auto=automaticRange();if($('range').value!=='fixed')return auto;
 const lo=Number($('rangeMin').value),hi=Number($('rangeMax').value);return $('rangeMin').value!==''&&$('rangeMax').value!==''&&hi>lo?{lo,hi,signed:auto.signed,fixed:true}:auto;
}
function fillRange(){const a=automaticRange();if(Number.isFinite(a.lo)){$('rangeMin').value=short(a.lo);$('rangeMax').value=short(a.hi);}}
/* What the 3-D view shows of a case: the body, and the cavity up to `limit` body lengths behind the front. */
function drawnPart(r,limit){
 const body=r.nodes,lo=body[0].x,length=body[body.length-1].x-lo;if(!r.cavity)return {body,cavity:null,lo,hi:lo+length};
 const all=r.cavity.shape,cavity=all.filter(p=>p.x<=lo+limit*length);return {body,cavity,lo,hi:Math.max(lo+length,cavity[cavity.length-1].x),cut:cavity.length<all.length};
}
const rotated=(part,x,y,z)=>{x-=(part.lo+part.hi)/2;const a=Math.cos(yaw)*x-Math.sin(yaw)*y,b=Math.sin(yaw)*x+Math.cos(yaw)*y;return [a,Math.cos(pitch)*z-Math.sin(pitch)*b,Math.sin(pitch)*z+Math.cos(pitch)*b];};
const ringPoints=(part,p,n)=>Array.from({length:n},(_,k)=>rotated(part,p.x,p.r*Math.cos(2*Math.PI*k/n),p.r*Math.sin(2*Math.PI*k/n)));
function fit(part,w,h){const all=[...part.body,...(part.cavity||[])].flatMap(p=>ringPoints(part,p,24));return Math.min(w/(2*Math.max(...all.map(v=>Math.abs(v[0])))||1),h/(2*Math.max(...all.map(v=>Math.abs(v[1])))||1));}
function outline(points){                                      // convex hull; the cavity is a convex body
 const p=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]),turn=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]),half=list=>{const h=[];for(const v of list){while(h.length>1&&turn(h[h.length-2],h[h.length-1],v)<=0)h.pop();h.push(v);}h.pop();return h;};
 return [...half(p),...half(p.reverse())];
}
function bodyBands(r,which,cx,cy,part,scale,range){
 const N=r.surface.length,nodes=part.body,az=24,q=quantity(),at=v=>(cx+scale*v[0]).toFixed(2)+','+(cy-scale*v[1]).toFixed(2),items=[],rings=nodes.map(p=>ringPoints(part,p,az));let back='';
 const low=i=>i>=0&&i<N&&(r.cavity?r.surface[i].inCavity:r.surface[i].cp<-sigmaOf(r)),edge=(a,b)=>`<path class="edge" d="M${at(a)}L${at(b)}" stroke="#000" stroke-width="2.6" stroke-linecap="round"/>`;
 for(let i=0;i<N;i++){
  const c=colour(q.of(r.surface[i].cp,r),range),here=low(i),first=here!==low(i-1),last=here!==low(i+1);
  for(let k=0;k<az;k++){const j=(k+1)%az,p=[rings[i][k],rings[i+1][k],rings[i+1][j],rings[i][j]];items.push({z:(p[0][2]+p[1][2]+p[2][2]+p[3][2])/4,s:`<polygon data-case="${which}" data-band="${i}" points="${p.map(at).join(' ')}" fill="${c}" stroke="${$('wire').checked?'#253c50':c}" stroke-width=".55"/>`+(first?edge(p[0],p[3]):'')+(last?edge(p[1],p[2]):'')});}
 }
 if(part.cavity){                                             // its outline behind everything, and rings that pass in front of or behind the body
  const c=part.cavity,end=c[c.length-1],start=c[0].x,rm=x=>{let k=1;while(k<c.length-1&&c[k].x<x)k++;const a=c[k-1],b=c[k];return a.r+(b.r-a.r)*(x-a.x)/(b.x-a.x);};
  back=`<polygon class="cavity" points="${outline(c.flatMap(p=>ringPoints(part,p,48))).map(at).join(' ')}" fill="#d3e6f8" stroke="#2f7fc4" stroke-width="1.3" pointer-events="none"/>`;
  for(let i=1;i<=12;i++){const x=i===12?end.x:start+(end.x-start)*i/12,ring=ringPoints(part,{x,r:i===12?end.r:rm(x)},48);for(let k=0;k<48;k+=2){const a=ring[k],b=ring[k+1],d=ring[(k+2)%48];items.push({z:b[2],s:`<path d="M${at(a)}L${at(b)}L${at(d)}" fill="none" stroke="#2f7fc4" stroke-width="${i===12?1.6:.8}" stroke-opacity=".75" pointer-events="none"/>`});}}
 }
 return back+items.sort((a,b)=>a.z-b.z).map(v=>v.s).join('');
}
function drawBody(){
 if(!result)return;const cases=shown(),W=900,H=430,q=quantity(),range=colourRange(),two=cases.length>1,at=v=>650+210*(v-range.lo)/(range.hi-range.lo||1),parts=cases.map(r=>drawnPart(r,two?5:9)),box=two?[400,265]:[760,275],scale=Math.min(...parts.map(p=>fit(p,...box)));
 let s=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(q.title)} on the surface of the body, ${two?'two cases':esc(caseName(result))}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" fill="#172536"><text x="20" y="28" font-size="18">${esc(q.title)}${q.unit?' ('+q.unit+')':''}${two?'':result.cavity?' · developed cavity':' · fully wetted flow'}</text>`;
 if(two)s+=`<text x="225" y="56" text-anchor="middle" font-size="15">Current: ${esc(caseName(result))}</text><text x="675" y="56" text-anchor="middle" font-size="15">Kept: ${esc(caseName(kept))}</text>`;
 s+='</g>'+(two?bodyBands(result,0,225,212,parts[0],scale,range)+bodyBands(kept,1,675,212,parts[1],scale,range):bodyBands(result,0,W/2,205,parts[0],scale,range));
 for(let i=0;i<60;i++)s+=`<rect x="${650+i*3.5}" y="371" width="3.7" height="13" fill="${colour(range.lo+(range.hi-range.lo)*(i+.5)/60,range)}"/>`;
 s+=`<g font-family="Arial,sans-serif" font-size="13" fill="#172536"><text x="650" y="365">${esc(q.label)}${q.unit?' ('+q.unit+')':''}${range.fixed?', fixed range':''}</text>`;
 const marks=[[range.lo,'start'],[range.hi,'end']];if(range.signed&&range.lo<0&&range.hi>0&&at(0)>705&&at(0)<805)marks.push([0,'middle']);
 for(const [v,anchor]of marks)s+=`<path d="M${at(v)} 384v5" stroke="#172536"/><text x="${at(v)}" y="402" text-anchor="${anchor}">${short(v)}</text>`;
 const notes=[];if(cases.some(r=>!r.cavity))notes.push('Between the black lines'+(two&&cases.some(r=>r.cavity)?' (wetted case)':'')+': below vapour pressure');if(cases.some(r=>r.cavity))notes.push('Light blue: cavity'+(parts.some(p=>p.cut)?', only its first part is drawn':'')+'. Black line: its start');notes.push('Drag to rotate, click to read.');
 notes.forEach((t,i)=>{s+=`<text x="20" y="${420-18*(notes.length-1-i)}">${t}</text>`;});$('body3d').innerHTML=s+'</g></svg>';
}
/* Axes and grid of a plot with the box m inside W x H. */
function axes(W,H,m,xs,ys,X,Y,xLabel,yLabel){
 let s='';for(const x of xs)s+=`<path d="M${X(x).toFixed(2)} ${m.t}V${H-m.b}" stroke="#e2e8ef"/><text x="${X(x).toFixed(2)}" y="${H-m.b+23}" text-anchor="middle" font-size="13">${x}</text>`;
 for(const y of ys)s+=`<path d="M${m.l} ${Y(y).toFixed(2)}H${W-m.r}" stroke="#e2e8ef"/><text x="${m.l-9}" y="${(Y(y)+5).toFixed(2)}" text-anchor="end" font-size="13">${y}</text>`;
 return s+`<path d="M${m.l} ${m.t}V${H-m.b}H${W-m.r}" fill="none" stroke="#8494a3"/><text x="${(m.l+W-m.r)/2}" y="${H-12}" text-anchor="middle" font-size="15">${esc(xLabel)}</text><text transform="translate(22 ${(m.t+H-m.b)/2}) rotate(-90)" text-anchor="middle" font-size="15">${esc(yLabel)}</text>`;
}
function drawProfile(){
 const cases=shown(),q=quantity(),two=cases.length>1,W=900,H=410,m={l:90,r:25,t:92,b:58},of=(r,key)=>r.surface.filter(v=>Number.isFinite(v[key])).map(v=>[v.x,q.of(v[key],r)]);
 const lines=cases.map((r,i)=>({points:of(r,'cp'),c:i?'#b24d15':'#075eb7',dash:'',level:q.of(-sigmaOf(r),r)}));if(!two)lines.push({points:of(result,'referenceCp'),c:'#44525f',dash:'6 4'});
 const all=lines.flatMap(l=>l.points),xs=cases.flatMap(r=>r.nodes.map(v=>v.x)),curve=all.map(v=>v[1]),lo=Math.min(...curve),hi=Math.max(...curve),reach=.6*(hi-lo);
 for(const l of lines)l.near=l.level>=lo-reach&&l.level<=hi+reach;
 const ys=[...curve,...lines.filter(l=>l.near).map(l=>l.level)],xmin=Math.min(...xs),xmax=Math.max(...xs),ylo=Math.min(...ys),yhi=Math.max(...ys),pad=(yhi-ylo)*.08||.1,bottom=q.floor===undefined?ylo-pad:Math.max(q.floor,ylo-pad),span=yhi+pad-bottom;
 const X=x=>m.l+(x-xmin)/(xmax-xmin)*(W-m.l-m.r),Y=y=>{const t=(y-bottom)/span;return m.t+(q.negativeUp?t:1-t)*(H-m.t-m.b);};
 let s=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(q.title)} along the body axis"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" fill="#172536"><text x="20" y="25" font-size="18">${esc(q.title)} along the body axis</text>`;
 const legend=two?[['#075eb7','','Current: '+caseName(result)],['#b24d15','','Kept: '+caseName(kept)]]:result.cavity?[['#075eb7','','With the cavity'],['#44525f','6 4','Fully wetted flow, exact']]:[['#075eb7','','This solver'],['#44525f','6 4','Exact fully wetted solution']];
 legend.forEach(([c,d,t],i)=>{const x=22+i*(two?430:200);s+=`<path d="M${x} 47h28" stroke="${c}" stroke-width="2.4" stroke-dasharray="${d}"/><text x="${x+36}" y="52" font-size="14">${esc(t)}</text>`;});
 const vapour=lines.filter(l=>l.level!==undefined),same=!two||vapour[0].level===vapour[1].level,level=(same?[vapour[0]]:vapour).map(l=>withUnit(l.level,q)+(l.near?'':' (off scale)')).join(' and ');
 s+=`<path d="M22 71h28" stroke="#111" stroke-width="2" stroke-dasharray="2 4"/><text x="58" y="76" font-size="14">Vapour pressure: ${esc(q.label)} = ${esc(level)}</text>`;
 s+=axes(W,H,m,ticks(xmin,xmax),ticks(bottom,bottom+span,5),X,Y,'Axial position x (m)',q.label+(q.unit?' ('+q.unit+')':'')+(q.negativeUp?' · negative upward':''));
 for(const l of lines){s+=`<path class="curve" d="${l.points.map((v,i)=>(i?'L':'M')+X(v[0]).toFixed(2)+' '+Y(v[1]).toFixed(2)).join(' ')}" fill="none" stroke="${l.c}" stroke-width="2.4" stroke-dasharray="${l.dash}"/>`;if(l.near)s+=`<path class="level" d="M${m.l} ${Y(l.level)}H${W-m.r}" stroke="${two&&!same?l.c:'#111'}" stroke-width="2" stroke-dasharray="2 4" fill="none"/>`;}
 const wetPair=two&&cases.every(r=>!r.cavity),any=cases.some(r=>r.cavity);
 $('profile').innerHTML='<div class="plot">'+s+'</g></svg></div><figcaption>Values at the band centres. '+(any?'The flat part of a curve is the body surface inside the cavity, at vapour pressure. ':'')+(wetPair?'With the same body the two Cp curves coincide; the other quantities show the change of the operating condition.':any?'':'The exact solution of fully wetted potential flow is taken at the same stations.')+' No measured curve is shown.</figcaption>';
}
/* Section through the axis at equal scales: body, cavity, and the mirror image that closes it. */
function drawShape(){
 const cases=shown().filter(r=>r.cavity);$('shapeFigure').hidden=!cases.length;if(!cases.length)return;
 const names=cases.map(r=>[r===result?'#075eb7':'#b24d15','',(cases.length>1||kept?(r===result?'Current: ':'Kept: '):'Cavity, ')+(cases.length>1||kept?caseName(r):'σ = '+short(sigmaOf(r)))]);names.push(['#66788a','5 4','Mirror image that closes it']);let x=22,row=0,legend='';            // an entry that does not fit goes on the next line
 for(const [c,d,t]of names){const w=35+7.4*t.length;if(x>22&&x+w>890){x=22;row++;}legend+=`<path d="M${x} ${45+24*row}h28" stroke="${c}" stroke-width="2.2" stroke-dasharray="${d}"/><text x="${x+35}" y="${50+24*row}" font-size="14">${esc(t)}</text>`;x+=w+20;}
 const W=900,m={l:80,r:25,t:62+24*row,b:58},xmin=Math.min(...cases.map(r=>r.nodes[0].x)),xmax=Math.max(...cases.map(r=>r.cavity.closure[r.cavity.closure.length-1].x)),rmax=1.06*Math.max(...cases.map(r=>r.cavity.maximumRadius)),k=Math.min((W-m.l-m.r)/(xmax-xmin),340/(2*rmax)),h=Math.max(90,2*rmax*k),H=m.t+h+m.b,x0=m.l+((W-m.l-m.r)-k*(xmax-xmin))/2,X=x=>x0+k*(x-xmin),Y=r=>m.t+h/2-k*r;
 const path=(p,close)=>`M${p.map(v=>X(v.x).toFixed(2)+' '+Y(v.r).toFixed(2)).join('L')}`+(close?'L'+p.slice().reverse().map(v=>X(v.x).toFixed(2)+' '+Y(-v.r).toFixed(2)).join('L')+'Z':''),both=p=>path(p)+path(p.map(v=>({x:v.x,r:-v.r})));
 let s=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H.toFixed(0)}" role="img" aria-label="Section of the body and the cavity at equal scales"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" fill="#172536"><text x="20" y="25" font-size="18">Shape of the cavity, equal scales</text>`;
 const plot=axes(W,H,m,ticks(xmin,xmax,7),ticks(-h/2/k,h/2/k,h>200?5:3),X,Y,'Axial position x (m)','Radius (m)');
 $('shape').innerHTML=s+legend+plot+cases.slice().reverse().map(r=>{const c=r===result?'#075eb7':'#b24d15';return `<path d="${path(r.cavity.shape,true)}" fill="${c}" fill-opacity=".09" stroke="none"/><path d="${path(r.nodes,true)}" fill="#c9d2db" stroke="${c}" stroke-width="1"/><path class="shape" d="${both(r.cavity.shape)}" fill="none" stroke="${c}" stroke-width="2.2"/><path d="${both(r.cavity.closure)}" fill="none" stroke="#66788a" stroke-width="1.4" stroke-dasharray="5 4"/>`;}).join('')+'</g></svg>';
}
/* Curves against the cavitation number for the present body. */
function drawSweep(){
 $('sweep').replaceChildren();$('sweepCsv').disabled=$('sweepQuantity').disabled=!curves;if(!curves)return;
 const key=$('sweepQuantity').value,q=SWEEP[key],a=curves.ratio,W=900,H=410,m={l:90,r:25,t:62,b:58},rows=curves.rows;let points,xLabel='Cavitation number σ',yLabel=q.axis||q.title,flip=false,legend='';
 if(key==='pressure'){                                        // five cavitation numbers, dark is low
  const top=rows[0].sigma,low=rows[rows.length-1].sigma,want=Array.from({length:5},(_,k)=>low+(top-low)*k/4),pick=[...new Set(want.map(s=>rows.reduce((b,v,i)=>Math.abs(v.sigma-s)<Math.abs(rows[b].sigma-s)?i:b,0)))],blues=['#08306b','#1f5fa8','#4a90cf','#86b7e0','#b5d3ec'];
  points=pick.map((i,k)=>({c:blues[k],name:'σ = '+short(rows[i].sigma),p:[...rows[i].wall.x.map((x,j)=>[x/(2*a),rows[i].wall.cp[j]]),[.5,-rows[i].sigma]]}));xLabel='Axial position / body length';yLabel='Cp · negative upward';flip=true;
 }else points=[{c:'#075eb7',p:rows.map(v=>[v.sigma,q.of(v,a)])}];
 const all=points.flatMap(l=>l.p),xmax=key==='pressure'?.5:Math.max(...all.map(v=>v[0])),xmin=key==='pressure'?-.5:0,lo=Math.min(...all.map(v=>v[1])),hi=Math.max(...all.map(v=>v[1])),ylo=key==='pressure'||key==='diameter'||key==='detachment'?lo-.06*(hi-lo):0,yhi=hi+.06*(hi-lo),X=x=>m.l+(x-xmin)/(xmax-xmin)*(W-m.l-m.r),Y=y=>{const t=(y-ylo)/(yhi-ylo);return m.t+(flip?t:1-t)*(H-m.t-m.b);};
 let s=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(q.title)} against the cavitation number"><rect width="100%" height="100%" fill="white"/><g font-family="Arial,sans-serif" fill="#172536"><text x="20" y="25" font-size="18">${esc(q.title)}</text>`;
 if(key==='pressure')points.forEach((l,i)=>{const x=22+i*172;legend+=`<path d="M${x} 45h28" stroke="${l.c}" stroke-width="2.6"/><text x="${x+35}" y="50" font-size="14">${l.name}</text>`;});
 else legend=`<text x="22" y="50" font-size="14">${a===1?'Sphere':'Spheroid, length = '+short(a)+' diameters'}</text>`;
 const tests=key==='drag'?MeasuredError.dragTests(a):[];let lines='';            // measured lines, or the band between the lowest and the highest of them, inside the sigma of the tests
 for(const t of tests){const [s0,s1]=t.sigma||[Math.min(...rows.map(v=>v.sigma)),xmax],at=(x,i)=>X(x).toFixed(2)+' '+Y(t.a[i]+t.b*x).toFixed(2);lines+=`<path class="measured" d="M${at(s0,0)}L${at(s1,0)}${t.a[0]===t.a[1]?'':`L${at(s1,1)}L${at(s0,1)}Z`}" fill="${t.a[0]===t.a[1]?'none':'#172536'}" fill-opacity=".25" stroke="#172536" stroke-width="1.6" stroke-dasharray="${t.sigma?'':'7 4'}"/>`;}
 if(tests.length)legend+=`<path d="M285 45h28" stroke="#075eb7" stroke-width="2.4"/><text x="320" y="50" font-size="14">calculated</text><path d="M405 45h28" stroke="#172536" stroke-width="1.6" stroke-dasharray="${tests[0].sigma?'':'7 4'}"/><text x="440" y="50" font-size="14">measured: ${tests.map(t=>t.tests).join(', ')}</text>`;
 s+=legend+axes(W,H,m,ticks(xmin,xmax),ticks(ylo,yhi,5),X,Y,xLabel,yLabel)+lines+points.map(l=>`<path class="sweep" d="${l.p.map((v,i)=>(i?'L':'M')+X(v[0]).toFixed(2)+' '+Y(v[1]).toFixed(2)).join('')}" fill="none" stroke="${l.c}" stroke-width="2.4"/>`).join('');
 if(result?.cavity&&key!=='pressure'&&Math.abs(ratioOf(result)-a)<1e-9){const c=result.cavity,R=result.inputs.radius,v={length:c.length/R,maximumRadius:c.maximumRadius/R,volume:c.volume/R**3,dragCoefficient:c.dragCoefficient,detachmentX:c.detachmentX/R},x=sigmaOf(result),y=q.of(v,a);
  /* The text stands at the nearest free place: above the curve on the right or on the left of the point, or below it on the right where no measured line runs. */
  const text='solved case, '+short(y),long=10+7.6*text.length,px=X(x),py=Y(y),line=points[0].p.map(v=>[X(v[0]),Y(v[1])]),places=[];
  const heights=(a,b)=>[py,...line.slice(1).flatMap((q,i)=>{const p=line[i],l=Math.min(p[0],q[0]),r=Math.max(p[0],q[0]),at=z=>p[1]+(q[1]-p[1])*(Math.min(r,Math.max(l,z))-p[0])/(q[0]-p[0]);return r<a||l>b?[]:[at(a),at(b)];})];
  if(px+long<W){const u=heights(px,px+long),low=Math.max(...u),below=Math.min(low+17,H-m.b-4);places.push([Math.min(...u)-9,1]);if(!tests.length&&below>=low+11)places.push([below,1]);}
  if(px-long>m.l)places.push([Math.min(...heights(px-long,px))-9,-1]);
  const [ty,side]=places.sort((u,v)=>Math.abs(u[0]-py)-Math.abs(v[0]-py))[0];
  if(x<=xmax&&y<=yhi)s+=`<circle class="present" cx="${px}" cy="${py}" r="5.5" fill="#075eb7" stroke="white" stroke-width="1.6"/><text x="${px+10*side}" y="${ty}" ${side<0?'text-anchor="end" ':''}font-size="14">${text}</text>`;}
 $('sweep').innerHTML=s+'</g></svg>';
}
/* Part of the wet surface with Cp < -sigma. Cp is linear between the band centres along the meridian. */
function belowVapour(r){
 const s=r.surface,n=r.nodes,level=-sigmaOf(r),dist=(a,b)=>Math.hypot(b.x-a.x,b.r-a.r),band=(a,b)=>Math.PI*(a.r+b.r)*dist(a,b);let area=0,total=0,from=null,to=null;
 for(let i=0;i<s.length;i++)total+=band(n[i],n[i+1]);if(r.cavity)return {area,total,percent:0,from,to};
 for(let i=0;i+1<s.length;i++){
  const a=s[i],b=s[i+1],k=n[i+1],la=dist(a,k),l=la+dist(k,b),at=t=>t<=la?{x:a.x+(k.x-a.x)*t/la,r:a.r+(k.r-a.r)*t/la}:{x:k.x+(b.x-k.x)*(t-la)/(l-la),r:k.r+(b.r-k.r)*(t-la)/(l-la)};
  if(a.cp>=level&&b.cp>=level)continue;const cross=l*(level-a.cp)/(b.cp-a.cp),t0=a.cp<level?0:cross,t1=b.cp<level?l:cross,p=at(t0),e=at(t1);
  area+=t0<la&&t1>la?band(p,k)+band(k,e):band(p,e);if(from===null||p.x<from)from=p.x;if(to===null||e.x>to)to=e.x;
 }
 return {area,total,percent:100*area/total,from,to};
}
const squareMetres=v=>v===0?'0':v<.1?short(v*1e4)+' cm²':short(v)+' m²',cubicMetres=v=>v<1e-2?short(v*1e6)+' cm³':short(v)+' m³',percent=v=>(100*v).toFixed(1)+' %';
function display(r,note=''){
 result=r;const m=r.diagnostics;$('keep').disabled=$('csv').disabled=$('svg').disabled=false;$('shapeCsv').disabled=!r.cavity;let rows,d;
 if(r.cavity){
  const c=r.cavity,L=r.inputs.length,D=2*r.inputs.radius;
  rows=[['Cavitation number σ',num(sigmaOf(r))],['Cavity length',short(c.length)+' m · '+short(c.length/L)+' body lengths'],['Cavity ends behind the body by',short(c.behindBody)+' m'],['Largest cavity diameter',short(2*c.maximumRadius)+' m · '+short(2*c.maximumRadius/D)+' × body'],['Cavity volume',cubicMetres(c.volume)+' · '+short(c.volumeRatio)+' × body'],['The cavity starts at',c.detachmentAngle===null?`x = ${short(c.detachmentX)} m`:`${c.detachmentAngle.toFixed(1)}° from the front`],['Drag coefficient C_D',num(c.dragCoefficient)+' · '+short(c.dragForce)+' N',measured(r)?.label],['Body surface inside the cavity',percent(1-c.wettedShare)],['Liquid speed on the cavity',num(c.surfaceSpeed)+' m/s']];
  d=[['Lowest Cp + σ on the wetted wall (must not be negative)',m.minimumCpPlusSigma],['Smallest gap between cavity and body (m, must not be negative)',m.minimumGap],['Drag from the pressure against the momentum balance (relative)',m.momentumDifference],['Residual of the equations',m.residual],['Panels of the closed contour, final mesh',m.meridionalPanels],['Panels, standard mesh',m.standardPanels],['Change of the cavity length on the finer mesh (relative)',m.meshChange.length],['Change of the volume',m.meshChange.volume],['Change of C_D',m.meshChange.dragCoefficient],['Runtime (s)',m.seconds]];
  status(`Developed cavity solved. The liquid pressure is vapour pressure on the cavity and above it on the wetted front. The cavity ends ${short(c.behindBody)} m behind the body. The model has no viscosity: on a real smooth body the boundary layer moves the start of the cavity downstream, and the cavity is narrower and the drag lower than calculated.`);
 }else{
  const cpError=Math.max(...r.surface.map(v=>Math.abs(v.cp-v.referenceCp))),low=belowVapour(r),min=Math.min(...r.surface.map(v=>v.pressure));
  rows=[['Cavitation number σ',num(sigmaOf(r))],['Lowest Cp on the surface',num(r.inception.sampledMinimumCp)],['Lowest pressure (wet flow)',num(min/1000)+' kPa abs.'],['Highest liquid speed',num(QUANTITIES.speed.of(r.inception.sampledMinimumCp,r))+' m/s'],['Wet area below vapour pressure',low.area?squareMetres(low.area)+' · '+low.percent.toFixed(1)+' %':'none'],['Its axial range',low.area?short(low.from)+' to '+short(low.to)+' m':'none'],['Vapour pressure is reached at',`σ = ${num(r.inception.sampledInceptionSigma)}`],['Panels / runtime',m.meridionalPanels+' / '+num(m.seconds)+' s'],['Max Cp difference from exact',num(cpError)]];
  d=[['Collocation normal residual / U',m.maxNormalResidualRatio],['Net source flux Q / (U S)',m.netSourceFluxRatio],['Source antisymmetry diagnostic',m.sourceAntisymmetryError],['Ideal pressure-drag diagnostic',m.pressureDragCoefficient],['Meridional quadrature order',m.quadratureOrder]];
  status((note?note+' The fully wetted flow is shown. ':'')+(r.inception.pressureBelowVapour?`The wet-flow pressure is below vapour pressure on ${low.percent.toFixed(1)} % of the surface. This is a sign that a cavity can form. It is not the size of the cavity, because a cavity changes the pressure around it. Choose “Developed cavity” above to calculate the cavity.`+CP_NOTE:'Three-dimensional fully wetted potential flow solved. No sampled pressure is below vapour pressure; this is not a guarantee against inception from unmodelled nuclei or viscous effects.'+CP_NOTE),r.inception.pressureBelowVapour?'warning':'ready');
 }
 $('metrics').innerHTML=rows.map(([a,b,below])=>`<div class="metric"><span>${esc(a)}</span><strong>${esc(b)}</strong>${below?`<small>${esc(below)}</small>`:''}</div>`).join('');$('diagnostics').innerHTML='<tr><th>Numerical check</th><th>Value</th></tr>'+d.map(([a,b])=>`<tr><td>${esc(a)}</td><td>${Number.isInteger(b)?b:num(b)}</td></tr>`).join('');
 MeasuredError.show($('measuredError'),MeasuredError.axisymmetric(ratioOf(r),Boolean(r.cavity),sigmaOf(r),r.cavity?.dragCoefficient,2*r.inputs.radius*r.inputs.speed/WATER));
 if($('range').value==='fixed'&&$('rangeMin').value==='')fillRange();redraw();
}
function unresolved(r){
 const v=r.inputs;status(r.message+(r.limitSigma?` With the present pressure and density that is a speed above ${short(Math.sqrt(2*(v.ambientPressure-v.vapourPressure)/(v.density*r.limitSigma)))} m/s.`:'')+' No result is shown.','warning');
}
function drawComparison(){
 $('comparison').hidden=!(kept&&result);$('drop').hidden=!kept;if(!kept||!result)return;
 const rows=[['Body',r=>(r.geometry==='sphere'?'Sphere':'Prolate spheroid')+', R = '+short(r.inputs.radius)+' m, L = '+short(r.inputs.length)+' m'],['Flow',r=>r.cavity?'Developed cavity':'Fully wetted'],['Speed (m/s)',r=>short(r.inputs.speed)],['Ambient pressure (kPa abs.)',r=>short(r.inputs.ambientPressure/1000)],['Vapour pressure (kPa abs.)',r=>short(r.inputs.vapourPressure/1000)],['Cavitation number σ',r=>num(sigmaOf(r))],['Lowest Cp',r=>num(r.inception.sampledMinimumCp)],['Lowest pressure (kPa abs.)',r=>num(Math.min(...r.surface.map(v=>v.pressure))/1000)],['Lowest p − pᵥ (kPa)',r=>r.cavity?'0':num(QUANTITIES.margin.of(r.inception.sampledMinimumCp,r))],['Highest liquid speed (m/s)',r=>num(QUANTITIES.speed.of(r.inception.sampledMinimumCp,r))],['Wet area below vapour pressure',r=>{const b=belowVapour(r);return b.area?squareMetres(b.area)+' · '+b.percent.toFixed(1)+' %':'none';}]];
 if(shown().some(r=>r.cavity)){const c=f=>r=>r.cavity?f(r.cavity,r):'no cavity';rows.push(['Cavity length (m)',c(v=>short(v.length))],['Largest cavity diameter (m)',c(v=>short(2*v.maximumRadius))],['Cavity volume',c(v=>cubicMetres(v.volume))],['Body surface inside the cavity',c(v=>percent(1-v.wettedShare))],['Drag coefficient C_D',r=>r.cavity?num(r.cavity.dragCoefficient):'0 in ideal flow']);if(shown().some(measured))rows.push(['Measured C_D at this σ',c((_,r)=>measured(r)?.value||'no test known')]);}
 $('comparisonTable').innerHTML='<tr><th></th><th>Current case</th><th>Kept case</th></tr>'+rows.map(([a,f])=>`<tr><td>${esc(a)}</td><td>${esc(f(result))}</td><td>${esc(f(kept))}</td></tr>`).join('');
}
function redraw(){drawComparison();drawSweep();if(!result)return;drawBody();drawProfile();drawShape();}
/* One calculation at a time in the background; done(data) gets the last message. */
function start(message,text,done){
 busy(true);status(text,'running');const active=worker=new Worker('axisymmetric-worker.js?v=0.4.0'),end=()=>{active.terminate();worker=null;busy(false);};
 active.onmessage=e=>{if(worker!==active)return;if(e.data.type==='progress'){status(e.data.message,'running');return;}end();if(e.data.type==='error')error(e.data.message);else done(e.data);};
 active.onerror=e=>{if(worker!==active)return;end();error(e.message||'Worker failed. Serve this module over HTTP.');};active.postMessage(message);
}
$('settings').addEventListener('submit',e=>{e.preventDefault();try{const o=inputs();invalidate();start(o,'Assembling the boundary system…',d=>d.type==='unresolved'?unresolved(d.result):display(d.result,d.note));}catch(e){busy(false);error(e.message);}});
$('sweepRun').onclick=()=>{try{const o=inputs(),text=$('status').textContent,state=$('status').dataset.state;start({type:'sweep',ratio:o.length/(2*o.radius)},'Calculating the cavities of this body…',d=>{curves=d.result;drawSweep();status(text,state);});}catch(e){busy(false);error(e.message);}};
$('settings').addEventListener('change',invalidate);$('settings').addEventListener('input',showSigma);$('cancel').onclick=()=>{worker?.terminate();worker=null;busy(false);invalidate();status('Cancelled. No completed result is shown.');};$('dismiss').onclick=()=>$('errorDialog').close();
$('wire').onchange=drawBody;$('quantity').onchange=()=>{if(result)fillRange();redraw();};$('sweepQuantity').onchange=drawSweep;
$('range').onchange=()=>{const fixed=$('range').value==='fixed';$('fixedRange').hidden=!fixed;if(fixed&&result)fillRange();redraw();};$('rangeMin').oninput=$('rangeMax').oninput=()=>redraw();
$('keep').onclick=()=>{if(!result)return;kept=result;redraw();$('probe').textContent='Case kept: '+caseName(kept)+'. Change the inputs and solve again to compare.';};$('drop').onclick=()=>{kept=null;redraw();$('probe').textContent='Comparison removed.';};$('resetView').onclick=()=>{yaw=-.55;pitch=.40;drawBody();};
$('body3d').onpointerdown=e=>{if(!result)return;drag={x:e.clientX,y:e.clientY,yaw,pitch,moved:false};$('body3d').setPointerCapture(e.pointerId);};
$('body3d').onpointermove=e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.moved=Math.abs(dx)+Math.abs(dy)>3;yaw=drag.yaw+dx*.008;pitch=Math.max(-1.5,Math.min(1.5,drag.pitch+dy*.008));drawBody();};
$('body3d').onpointerup=e=>{if(drag&&!drag.moved){const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-band]'),i=target?Number(target.getAttribute('data-band')):-1,r=target&&target.getAttribute('data-case')==='1'?kept:result,p=r?.surface[i];if(p)$('probe').textContent=(kept?(r===kept?'Kept case, ':'Current case, '):'')+`band ${i+1}${p.inCavity?', inside the cavity':''}: x ${num(p.x)} m · r ${num(p.r)} m · `+Object.values(QUANTITIES).map(q=>(p.inCavity&&q.label==='|V|'?'speed on the cavity ':q.label+' ')+withUnit(q.of(p.cp,r),q)).join(' · ');}drag=null;};
$('save').onclick=()=>{try{download('axisymmetric-body-case.json',JSON.stringify({schema:'axisymmetric-bem-case',version:1,inputs:inputs(),result},null,2),'application/json');}catch(e){error(e.message);}};
$('csv').onclick=()=>{if(!result)return;download('axisymmetric-surface.csv',['x_m,r_m,Cp,current_pressure_Pa,exact_wetted_Cp,collocation_normal_velocity_residual_over_U,speed_m_s,Cp_plus_sigma,pressure_minus_vapour_Pa,case,sigma,inside_cavity',...shown().flatMap(r=>r.surface.map(v=>[v.x,v.r,v.cp,v.pressure,v.referenceCp,v.normalVelocityResidualRatio??'',QUANTITIES.speed.of(v.cp,r),QUANTITIES.cpSigma.of(v.cp,r),1000*QUANTITIES.margin.of(v.cp,r),r===result?'current':'kept',sigmaOf(r),v.inCavity?1:0].join(',')))].join('\n'),'text/csv');};
$('shapeCsv').onclick=()=>{if(!result?.cavity)return;download('axisymmetric-cavity-shape.csv',['x_m,r_m,part,case,sigma',...shown().filter(r=>r.cavity).flatMap(r=>[...r.cavity.shape.map(p=>[p,'cavity']),...r.cavity.closure.map(p=>[p,'mirror image'])].map(([p,part])=>[p.x,p.r,part,r===result?'current':'kept',sigmaOf(r)].join(',')))].join('\n'),'text/csv');};
$('sweepCsv').onclick=()=>{if(!curves)return;const a=curves.ratio;download('axisymmetric-cavity-against-sigma.csv',['sigma,cavity_length_over_body_length,largest_cavity_diameter_over_body_diameter,cavity_volume_over_body_volume,drag_coefficient,start_distance_from_front_over_body_length,measured_drag_coefficient_low,measured_drag_coefficient_high',...curves.rows.map(v=>[v.sigma,...['length','diameter','volume','drag','detachment'].map(k=>SWEEP[k].of(v,a)),...['low','high'].map(k=>MeasuredError.dragAt(a,v.sigma)?.[k]??'')].join(','))].join('\n'),'text/csv');};
$('svg').onclick=()=>{if(!result)return;let y=0,body='';for(const id of ['body3d','profile','shape','sweep']){const v=$(id).querySelector('svg');if(!v)continue;const h=Number(v.getAttribute('viewBox').split(' ')[3]);body+=`<svg y="${y}" width="900" height="${h}" viewBox="0 0 900 ${h}">${v.innerHTML}</svg>`;y+=h+15;}
 download('axisymmetric-body.svg',`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${y+30}"><rect width="100%" height="100%" fill="white"/>${body}<text x="20" y="${y+12}" font-family="Arial,sans-serif" font-size="14">${result.cavity?'Axisymmetric free-surface BEM: potential flow, cavity closed by a mirror image of the front.':'Fully wetted axisymmetric BEM; no cavity calculated.'}</text></svg>`,'image/svg+xml');};
$('open').onclick=()=>$('file').click();$('file').onchange=async()=>{try{const f=$('file').files[0];if(!f)return;if(f.size>5e6)throw Error('Case file exceeds 5 MB.');const d=JSON.parse(await f.text());if(d.schema!=='axisymmetric-bem-case'||d.version!==1)throw Error('Open an axisymmetric BEM case JSON; 2D hydrofoil and Wing Lab files use separate models.');const o={cavityMode:'fully-wetted',...validate(d.inputs)};if((o.yawDeg??0)!==0||(o.incidenceDeg??0)!==0)throw Error('This axisymmetric mode requires zero incidence and yaw.');if(![...$('panels').options].some(v=>Number(v.value)===o.panels))$('panels').add(new Option(String(o.panels)+' · imported',String(o.panels)));for(const k of controls)$(k).value=o[k];invalidate();status('Case inputs restored. Solve again; stored results are not trusted as a fresh calculation.');}catch(e){error(e.message);}finally{$('file').value='';}};
shapeControl();showSigma();drawSweep();
