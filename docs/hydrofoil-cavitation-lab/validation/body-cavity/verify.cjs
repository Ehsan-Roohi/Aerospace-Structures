/* Checks of ../../axisymmetric-body-cavity.js.   node verify.cjs [part ...]   parts: wetted disk waid sphere mesh numerics bodies refusals
 * Prints one line per check and writes the numbers of each part to results-<part>.json next to this file (or to the folder in OUT). */
'use strict';
const fs=require('fs'),path=require('path'),B=require('../../axisymmetric-body-cavity.js'),P=B._parts,PUBLISHED=require('./published-sphere.json');
const {speeds,freeSurface,spheroid,stations,smooth,report,approach,shortest,firstCavity,interp,gauss}=P,out=process.env.OUT||__dirname;let bad=0,good=0;
const check=(ok,text)=>{ok?good++:bad++;console.log((ok?'pass ':'FAIL ')+text);},save=(part,data)=>fs.writeFileSync(path.join(out,`results-${part}.json`),JSON.stringify({version:B.VERSION,part,...data},(k,v)=>typeof v==='number'?Number(v.toPrecision(9)):v,1)),pct=v=>(100*v).toFixed(3)+' %';
/* Speed on the axis inside the contour, from the closed formula of a vortex ring on its axis (no elliptic integrals). It has to vanish. */
function insideSpeed(p){
  const {x,r,q,xm}=p,M=x.length-1,g=gauss(8),at=X=>{let s=0;for(let j=0;j<M;j++)for(let k=0;k<8;k++){const t=g.t[k],R=r[j]+(r[j+1]-r[j])*t,L=Math.hypot(x[j+1]-x[j],r[j+1]-r[j]),w=g.w[k]*L*(q[j]+(q[j+1]-q[j])*t)*R*R/2,X1=x[j]+(x[j+1]-x[j])*t;s+=w*((X-X1)**2+R*R)**-1.5+w*((X-2*xm+X1)**2+R*R)**-1.5;}return 1-s;};
  let big=0;for(let k=0;k<=60;k++){const X=x[0]+.1+(xm-x[0]-.1)*k/60;big=Math.max(big,Math.abs(at(X)));}return big;
}
const line=v=>({sigma:v.sigma,detachmentAngle:v.detachmentAngle,detachmentX:v.detachmentX,length:v.length,endX:v.endX,maximumRadius:v.maximumRadius,volume:v.volume,dragCoefficient:v.dragCoefficient,momentumDrag:v.momentumDrag,minimumMargin:v.minimumMargin,minimumGap:v.minimumGap,residual:v.residual,panels:v.panels});
/* Disk of radius 1 with its mirror image at the distance 2 xm: the cavity starts at the sharp edge. Same equations, other front. */
let old=null;
function disk(xm,h0,m){
  const S=xm**(2/3),ws=stations(1,.05,h0,.05,.12,m),cs=stations(S,h0,.03*S,.03*S,.12,m),iD=ws.length-1,N=iD+cs.length,x=new Float64Array(N),r=new Float64Array(N);
  for(let i=0;i<=iD;i++)r[i]=ws[i];for(let i=1;i<cs.length;i++){const u=cs[i]/S;x[iD+i]=i===cs.length-1?xm:cs[i]**1.5;r[iD+i]=old?1+interp(u,old.u,old.h):1+(.25*Math.sqrt(xm)+.45)*Math.sin(Math.PI/2*u);}
  let start={};if(old){const q=new Float64Array(N);for(let i=1;i<iD;i++)q[i]=interp(ws[i],old.w,old.q);start={q,qc:old.qc};}
  const p=freeSurface(x,r,iD,xm,start);old={u:Array.from(cs,s=>s/S),h:Array.from(p.r.slice(iD),v=>v-1),w:Array.from(ws),q:Array.from(p.q.slice(0,iD+1)),qc:p.qc};
  const g=gauss(3);p.CD=0;for(let i=0;i<iD;i++)for(let k=0;k<3;k++){const v=p.q[i]+(p.q[i+1]-p.q[i])*g.t[k];p.CD+=2*g.w[k]*(p.qc**2-v*v)*(r[i]+(r[i+1]-r[i])*g.t[k])*(r[i+1]-r[i]);}p.panels=2*(N-1);return p;
}
const PARTS={
  wetted(){                                                    // no cavity: exact potential flow
    const rows=[];for(const a of [1,2,5]){const e=[];for(const M of [20,40,80,160]){
      const b=spheroid(a),x=new Float64Array(M+1),r=new Float64Array(M+1);for(let i=0;i<=M;i++){const t=i*Math.PI/(2*M);x[i]=i===M?0:b.x(t);r[i]=i?b.r(t):0;}
      const q=speeds(x,r,0);let err=0;for(let i=1;i<=M;i++)err=Math.max(err,Math.abs(q[i]-Math.sqrt(1-b.wetCp(x[i]))));e.push(err);rows.push({ratio:a,panels:2*M,largestSpeedError:err});}
      check(e[3]<4e-4&&e[2]/e[3]>3.7,`wetted body, length ${a} diameters: largest error of the speed ${e.map(v=>v.toExponential(1)).join(', ')} on 40 to 320 panels`);}
    save('wetted',{rows});
  },
  disk(){                                                      // converged disk of the C1 solver, L/R = 8 (../c1-cavity.html)
    const ref={sigma:.3175128589,maximumRadius:1.973745607,dragCoefficient:1.100647866},rows=[];
    for(const m of [1,2,4]){old=null;let p;for(const h of [.05,.01,.002,4e-4,1e-4])p=disk(4,h,m);const v={panels:p.panels,sigma:p.sigma,maximumRadius:p.r[p.r.length-1],dragCoefficient:p.CD};rows.push(v);
      if(m===4)check(Object.keys(ref).every(k=>Math.abs(v[k]/ref[k]-1)<2e-4),`disk with L/R = 8 against the C1 solver: sigma ${pct(v.sigma/ref.sigma-1)}, largest radius ${pct(v.maximumRadius/ref.maximumRadius-1)}, C_D ${pct(v.dragCoefficient/ref.dragCoefficient-1)}`);}
    save('disk',{reference:ref,rows});
  },
  waid(){                                                      // the four disks of ../c1-waid-experiment.html
    const rows=[];for(const [sigma,a0,b0] of [[.1312,5.76002,.91030],[.1417,5.25830,.86437],[.15356,4.77986,.81846],[.17178,4.18283,.75779]]){
      old=null;let a=10,p;for(const h of [.05,.01,.002])p=disk(a,h,2);for(let k=0;k<20&&Math.abs(Math.log(p.sigma/sigma))>.06;k++){a*=Math.exp(Math.max(-.06,Math.min(.06,Math.log(p.sigma/sigma))));p=disk(a,.002,2);}
      let b=a*(p.sigma/sigma)**1.1,fa=Math.log(p.sigma/sigma);disk(b,4e-4,2);a=b;p=disk(a,1e-4,2);fa=Math.log(p.sigma/sigma);b=a*Math.exp(1.1*fa);for(let k=0;k<8;k++){p=disk(b,1e-4,2);const f=Math.log(p.sigma/sigma);if(Math.abs(f)<1e-8)break;const n=Math.exp(Math.log(b)-f*(Math.log(b)-Math.log(a))/(f-fa));a=b;fa=f;b=n;}
      let n=p.r.length-1,top=p.r[n];while(p.r[n-1]>top-.024)n--;const flat=(p.xm-(p.x[n-1]+(p.x[n]-p.x[n-1])*(top-.024-p.r[n-1])/(p.r[n]-p.r[n-1])))/2;   // distance from the widest place, in d, over which the radius falls by 0.012 d (the reading bound of the radius)
      const v={sigma:p.sigma,a0:p.xm/2,b0:(top-1)/2,c1:{a0,b0},radiusWithin0012dOfItsMaximumOver:flat,waidFit:{a0:.54*p.sigma**-1.118,b0:.267*p.sigma**-.568}};rows.push(v);check(Math.abs(p.sigma/sigma-1)<1e-7&&Math.abs(v.a0/a0-1)<1e-3&&Math.abs(v.b0/b0-1)<1e-3,`disk at sigma ${sigma}: a0/d ${v.a0.toFixed(4)} (${pct(v.a0/a0-1)} from the C1 solver), b0/d ${v.b0.toFixed(4)} (${pct(v.b0/b0-1)}); radius within 0.012 d of its maximum over ${flat.toFixed(2)} d`);}
    save('waid',{rows});
  },
  sphere(){                                                    // published calculations and measurements
    const rows=[],F=PUBLISHED,b=spheroid(1);let near=null;
    F.sigma.forEach((sigma,i)=>{const r=B.solveUnit({ratio:1,sigma});if(r.status!=='solved'){check(false,`sphere at ${sigma}: ${r.message}`);return;}const v=r.values,row={...line(v),dragOnCavitySpeed:v.dragCoefficient/(1+sigma),radiusRatioSquared:1/v.maximumRadius**2,halfLengthFromFront:v.middleX+1,brennen:{angle:F.detachment_angle_deg.brennen_1969_unbounded[i],drag:F.drag_coefficient_of_the_figure.brennen_1969_unbounded[i],radius:F.b_over_d_squared.brennen_1969_unbounded[i],halfLength:1/F.b_over_half_length.brennen_1969_unbounded[i]},armstrong:{angle:F.detachment_angle_deg.armstrong_tadman_1954[i],drag:F.drag_coefficient_of_the_figure.armstrong_tadman_1954[i]},measuredDrag:F.drag_coefficient_of_the_figure.measured_mean_line_eisenberg_pond_1948[i]};rows.push(row);
      check(Math.abs(row.detachmentAngle-row.brennen.angle)<1.2&&Math.abs(row.dragOnCavitySpeed/row.brennen.drag-1)<.035,`sphere at sigma ${sigma}: starts at ${v.detachmentAngle.toFixed(1)} deg (Brennen ${row.brennen.angle}), C_D/(1+sigma) ${row.dragOnCavitySpeed.toFixed(4)} (Brennen ${row.brennen.drag}, ${pct(row.dragOnCavitySpeed/row.brennen.drag-1)})`);});
    const curve=B.sweep({ratio:1,points:40,lowest:.03}).rows.map(({wall,...v})=>v),shapes=[.1,.2,.3,.5,.7].map(sigma=>{const n=approach(b,sigma),p=smooth(b,{t:n.t,xm:n.xm,sigma,guess:n.guess}),X=[],R=[];p.x.forEach((x,i)=>{if(i>=p.iD&&(i===p.iD||i===p.x.length-1||(i-p.iD)%3===0)){X.push(x);R.push(p.r[i]);}});return {sigma,xm:p.xm,x:X,r:R};});
    const table=[.01,.02,.05,.1,.2,.3,.4,.5,.6,.7].map(sigma=>{const r=B.solveUnit({ratio:1,sigma});check(r.status==='solved',`sphere at sigma ${sigma}: ${r.status}`);return {...line(r.values),meshChange:r.meshChange.length};});
    save('sphere',{rows,table,curve,shapes});
  },
  mesh(){                                                      // standard mesh, twice and four times as fine
    const rows=[];for(const [a,sigma] of [[1,.02],[1,.1],[1,.2],[1,.5],[1,.7],[2,.1],[2,.25],[5,.05]]){const b=spheroid(a),n=approach(b,sigma),v=[1,2,4].map(m=>{const p=smooth(b,{t:n.t,xm:n.xm,sigma,m,guess:n.guess});return {...line(report(p)),insideSpeed:insideSpeed(p)};});rows.push({ratio:a,sigma,meshes:v});
      const d=k=>Math.abs(v[1][k]/v[2][k]-1);check(d('length')<.0025&&d('dragCoefficient')<.0015&&d('volume')<.005,`mesh, length ${a} diameters, sigma ${sigma}: from 2x to 4x the length changes ${pct(d('length'))}, the volume ${pct(d('volume'))}, C_D ${pct(d('dragCoefficient'))}, the start ${Math.abs(v[1].detachmentAngle-v[2].detachmentAngle).toFixed(3)} deg`);
      check(v[1].insideSpeed<2e-3,`speed inside the contour (exact value 0) at most ${v.map(e=>e.insideSpeed.toExponential(1)).join(', ')} U on the three meshes`);}
    save('mesh',{rows});
  },
  numerics(){                                                  // numerical choices that should not matter
    const rows=[];for(const [a,sigma] of [[1,.2],[1,.5],[2,.1],[5,.05]]){const b=spheroid(a),n=approach(b,sigma),base={t:n.t,xm:n.xm,sigma,m:2,guess:n.guess},ref=report(smooth(b,base));for(const [name,o] of [['detachment fitted over 8 % instead of 15 % of the wall',{share:.08}],['first panels three times finer',{hD:.002}],['slower stretching of the mesh',{growth:.05}]]){const v=report(smooth(b,{...base,...o}));rows.push({ratio:a,sigma,choice:name,...line(v)});check(Math.abs(v.length/ref.length-1)<2e-3&&Math.abs(v.dragCoefficient/ref.dragCoefficient-1)<5e-4,`length ${a}, sigma ${sigma}, ${name}: cavity length ${pct(v.length/ref.length-1)}, C_D ${pct(v.dragCoefficient/ref.dragCoefficient-1)}, start ${(v.detachmentAngle-ref.detachmentAngle).toFixed(3)} deg`);}}
    save('numerics',{rows});
  },
  bodies(list){                                                // the whole range of bodies
    const rows=[];for(const a of list||[1,1.05,1.1,1.25,1.5,2,2.5,3,4,5,6,7,7.6,8]){const b=spheroid(a),top=shortest(b,firstCavity(b)).sigma;rows.push({ratio:a,inceptionSigma:b.inceptionSigma,limitSigma:top,cases:[]});const R=rows[rows.length-1];let ok=0,n=0,worst={margin:1,gap:1,drag:0,change:0};
      for(const f of [.995,.9,.75,.6,.45,.3,.2,.1]){const sigma=top*f;if(sigma<B.MIN_SIGMA)continue;n++;const r=B.solveUnit({ratio:a,sigma});R.cases.push({status:r.status,message:r.message,seconds:r.seconds,...(r.values?line(r.values):{sigma})});if(r.status!=='solved')continue;ok++;const v=r.values;worst={margin:Math.min(worst.margin,v.minimumMargin),gap:Math.min(worst.gap,v.minimumGap),drag:Math.max(worst.drag,Math.abs(v.momentumDrag/v.dragCoefficient-1)),change:Math.max(worst.change,Math.abs(r.meshChange.length))};}
      check(ok===n,`length ${a} diameters: ${ok} of ${n} solved for sigma ${(top*.1).toFixed(3)} to ${top.toFixed(4)}; lowest Cp + sigma ${worst.margin.toExponential(1)}, smallest gap ${worst.gap.toExponential(1)}, momentum balance ${pct(worst.drag)}, length change with the mesh ${pct(worst.change)}`);}
    save('bodies'+(list?'-'+list.join('_'):''),{rows});
  },
  refusals(){
    const say=(o,status,code)=>{const r=B.solveUnit(o);check(r.status===status&&r.code===code&&!r.values,`length ${o.ratio}, sigma ${o.sigma}: ${r.status}, ${r.message.slice(0,90)}`);};
    say({ratio:1,sigma:1.3},'no-cavity','WETTED');say({ratio:1,sigma:.8},'unresolved','CLOSES_ON_BODY');say({ratio:1,sigma:1.2},'unresolved','CLOSES_ON_BODY');say({ratio:3,sigma:.22},'unresolved','CLOSES_ON_BODY');say({ratio:12,sigma:.02},'refused','BODY_RANGE');say({ratio:.9,sigma:.2},'refused','BODY_RANGE');say({ratio:1,sigma:.005},'refused','SIGMA_RANGE');
    const t=B.solveUnit({ratio:1,sigma:.1,maxSeconds:.05});check(t.status==='unresolved'&&t.code==='TIME_LIMIT','time limit is reported as such');
    const o={radius:.05,length:.1,speed:20,density:998.2,ambientPressure:101325,vapourPressure:2339,geometry:'sphere'},r=B.solve(o),s=.05,c=r.cavity,u=B.solveUnit({ratio:1,sigma:r.cavitationNumber}).values;
    check(Math.abs(c.length/(u.length*s)-1)<1e-12&&Math.abs(c.volume/(u.volume*s**3)-1)<1e-12&&Math.abs(c.dragForce/(u.dragCoefficient*.5*998.2*400*Math.PI*s*s)-1)<1e-12,'dimensions of the page result');
    const big=B.solve({...o,radius:.5,length:1});check(Math.abs(big.cavity.length/c.length-10)<1e-9&&Math.abs(big.cavity.dragCoefficient/c.dragCoefficient-1)<1e-12,'a body ten times larger has a cavity ten times longer and the same C_D');
    check(r.surface.every(v=>v.cp>=-r.cavitationNumber-1e-12)&&r.nodes[0].r===0&&r.nodes[r.nodes.length-1].r===0&&r.nodes.length===r.surface.length+1,'surface of the page result: Cp not below -sigma, closed body');
  }
};
const [names,lists]=[process.argv.slice(2).filter(a=>!a.includes('=')),Object.fromEntries(process.argv.slice(2).filter(a=>a.includes('=')).map(a=>{const [k,v]=a.split('=');return [k,v.split(',').map(Number)];}))];
for(const n of names.length?names:Object.keys(lists).length?[]:Object.keys(PARTS))PARTS[n]();for(const [k,v] of Object.entries(lists))PARTS[k](v);
console.log(`${good} pass, ${bad} fail`);process.exitCode=bad?1:0;
