'use strict';
/* Checks of cavity-panel.js. No answer is stored in the solver: the reference numbers only show at
 * which layer a difference would enter.
 *   node validation/test-cavity-panel.cjs layers            kernel, wall, mesh, Newton system, report
 *   node validation/test-cavity-panel.cjs layers-cambered   the same layers for sections with camber
 *   node validation/test-cavity-panel.cjs cambered [index]  solutions of cambered sections against the Python solver
 *   node validation/test-cavity-panel.cjs case <U> [alpha] [naca]  one case against the Python solver, which has no second cavity
 *   node validation/test-cavity-panel.cjs logic [part]      input guards, budget, cancellation, symmetry, page text
 *   node validation/test-cavity-panel.cjs list              the reference cases
 *   node validation/test-cavity-panel.cjs map <naca> <alpha> <U> [mesh]  one row of coverage.csv (map alone: its header)
 * Reference: validation/cavity-panel/layers.json, layers-cambered.json, speeds.json and cambered.json, written by the Python implementation. */
const fs=require('fs'),path=require('path'),assert=require('assert'),S=require('../cavity-panel.js'),V=require('../cavity-panel-view.js'),P=S.parts;
const read=f=>JSON.parse(fs.readFileSync(path.join(__dirname,'cavity-panel',f),'utf8'));
const flat=a=>Array.isArray(a)||ArrayBuffer.isView(a)?Array.from(a).flatMap(flat):[a];
function near(name,a,b,tol){a=flat(a);b=flat(b);assert.strictEqual(a.length,b.length,name+': lengths '+a.length+' and '+b.length);const e=a.reduce((m,v,i)=>Math.max(m,Math.abs(v-b[i])),0);console.log((e<=tol?'pass ':'FAIL ')+name.padEnd(44)+' max difference '+e.toExponential(2)+'  limit '+tol.toExponential(0));if(!(e<=tol))process.exitCode=1;}
const RAD=Math.PI/180;
function layers(){
  // The Python wall is a spline through 1200 points per side, this one is exact: tangents differ by 1e-7, so starting speeds and Cp do too.
  const R=read('layers.json'),k=R.kernel,N=k.X.length,x=Float64Array.from(k.X,v=>v[0]),y=Float64Array.from(k.X,v=>v[1]),g=Float64Array.from(k.g),A=()=>new Float64Array(N*N),C=A(),Dx=A(),Dy=A();
  P.influence(x,y,g,N,C,Dx,Dy);near('influence matrix',C,k.C,1e-14);near('shape derivative d/dx',Dx,k.D.map(r=>r.map(v=>v[0])),1e-13);near('shape derivative d/dy',Dy,k.D.map(r=>r.map(v=>v[1])),1e-13);near('velocity off the contour',P.velocity(k.P,x,y,g,.07),k.V,1e-13);
  for(const [t,w]of Object.entries(R.walls)){const W=P.naca4(+t);near('wall '+t+' arclength',W.smax,w.smax,1e-9);near('wall '+t+' position',w.s.map(s=>W.pos(s)),w.pos,1e-9);near('wall '+t+' tangent',w.s.slice(1,-1).map(s=>W.tangent(s)),w.tangent.slice(1,-1),1e-6);near('wall '+t+' s at x',w.x.map(W.sUpper),w.s_upper,1e-7);}
  near('mesh, wall side',P.spaced(.05,-1,[[.05,.0006],[0,.003],[-1,.0006]],.03,.12,1),R.spaced[0],1e-10);near('mesh, cavity side',P.spaced(1.2,.0138,[[.0138,.0006],[1.2,.006],[1.02,.024]],.06,.12,1),R.spaced[1],1e-10);
  const w=P.naca4(.12),al=4*RAD,wet=P.solveWetted(w,al,4);near('wetted Cp minimum',wet.cpMin,R.wetted.cp_min,1e-7);near('wetted lift',wet.CL,R.wetted.CL,1e-9);
  const su=R.walls['0.12'].s_upper,make={one:()=>P.supercavity(w,al,su[0],w.smin,1.2,{sigma0:.3/.7}),two:()=>P.supercavity(w,al,su[1],-su[2],2,{sigma0:.2}),partial:()=>P.partialCavity(w,al,1.1*R.wetted.s,w.sUpper(.3),{hD:.0003,hN:.0015,hE:.004,hc:.015,sigma0:1})};
  for(const [name,f]of Object.entries(make))inner(name,f,R[name],{});
}
/* One Newton solve of a cavity with given ends: starting shape, residual, Jacobian, solution and its report. */
function inner(name,f,r,limit){
  const solve=P.Problem.prototype.solve,seen={},tol={nodes:1e-8,speeds:2e-5,residual:1e-5,jacobian:1e-4,shape:1e-7,solved:1e-6,detachment:1e-5,loads:1e-6,balance:1e-7,margin:1e-6,normal:1e-5,...limit};
  P.Problem.prototype.solve=function(...a){
    if(seen.q)return solve.apply(this,a);                     // a later solve with the tail opened further
    seen.x=this.x.slice();seen.y=this.y.slice();             // the layers below are compared at the nodes and speeds of the reference
    const keep=[this.x.slice(),this.y.slice(),this.g.slice(),this.psi0];this.x.set(r.X0.map(v=>v[0]));this.y.set(r.X0.map(v=>v[1]));this.initialSpeeds();seen.g=this.g.slice();
    this.g.set(r.gam0);this.psi0=r.psi00;const q=this.residual(),J=this.jacobian(),M=this.M;seen.q=q;
    // the Python system lists the unknowns in the same order: wall speeds, displacements, qc, psi0, A
    seen.row=Array.from({length:M},(_,i)=>{let v=0;for(let j=0;j<M;j++)v+=J[i*M+j]*Math.cos(j);return v;});seen.col=Array.from({length:M},(_,j)=>{let v=0;for(let i=0;i<M;i++)v+=Math.cos(i)*J[i*M+j];return v;});
    this.x.set(keep[0]);this.y.set(keep[1]);this.g.set(keep[2]);this.psi0=keep[3];return solve.apply(this,a);};
  let p;try{p=f();}finally{P.Problem.prototype.solve=solve;}
  near(name+': starting nodes',[seen.x,seen.y],[r.X0.map(v=>v[0]),r.X0.map(v=>v[1])],tol.nodes);near(name+': starting speeds',seen.g,r.gam0,tol.speeds);near(name+': residual',seen.q,r.r0,tol.residual);near(name+': Jacobian by rows',seen.row,r.Jrow,tol.jacobian);near(name+': Jacobian by columns',seen.col,r.Jcol,tol.jacobian);
  near(name+': solved shape',[p.x,p.y],[r.X.map(v=>v[0]),r.X.map(v=>v[1])],tol.shape);near(name+': solved speeds',p.g,r.gam,tol.solved);near(name+': detachment coefficient',P.detachment(p),r.a1,tol.detachment);if(r.a1_lower!==undefined)near(name+': lower detachment coefficient',P.detachment(p,'lower'),r.a1_lower,tol.detachment);
  const q=P.report(p),e=r.report;near(name+': sigma, length, CL, CD',[q.sigma,q.length,q.CL,q.CD],[e.sigma,e.length,e.CL,e.CD],tol.loads);near(name+': circulation, force balance',[q.Gamma,q.forceBalanceDrag,q.forceBalanceLift],[e.Gamma,e.closed_CD,e.closed_CL_minus_2Gamma],tol.balance);near(name+': margins',[q.margin.upper.value,q.margin.lower.value],[e.min_margin_upper,e.min_margin_lower],tol.margin);near(name+': normal velocity',[q.normalVelocityRms,q.normalVelocityMax],[e.rms_vn_mid,e.max_vn_mid],tol.normal);
  if(p.kind==='partial')near(name+': cavity area',q.cavityArea,e.cavity_area,tol.loads);
  console.log('     '+name+': nodes '+p.n+' and '+e.nodes+', Newton steps '+(p.history.length-1)+' and '+e.iterations);assert.strictEqual(p.n,e.nodes);
}
/* '4412' is the section, '-4412' its mirror image. */
const section=code=>P.naca4(+code.slice(-2)/100,(code[0]==='-'?-1:1)*code.at(-4)/100,code.at(-3)/10);
/* Limits fixed before the first comparison. The curvature of the mean line jumps at the position of maximum camber. The
 * Python wall is a cubic spline there (stations about 1e-3 apart), so its position is off by about 3e-8 and its direction by
 * up to 1e-4 close to that point; everywhere else the limits of the symmetric sections would do. */
function layersCambered(){
  const R=read('layers-cambered.json'),loose={nodes:2e-7,speeds:1e-4,shape:1e-6,solved:1e-5,detachment:2e-5,loads:2e-6,balance:1e-6,margin:1e-5};
  for(const [c,w]of Object.entries(R.walls)){
    const W=section(c),jump=s=>Math.abs(Math.abs(W.pos(s)[0])-W.position)<.05,inside=w.s.slice(1,-1);near('wall '+c+' arclength, tip',[W.smin,W.smax,W.sTip],[w.smin,w.smax,w.sTip],2e-7);near('wall '+c+' position',w.s.map(s=>W.pos(s)),w.pos,2e-7);
    const far=inside.filter(s=>!jump(s)),close=inside.filter(jump),of=(list,a)=>list.map(s=>a[inside.indexOf(s)]);
    near('wall '+c+' tangent',far.map(s=>W.tangent(s)),of(far,w.tangent.slice(1,-1)),1e-6);if(close.length)near('wall '+c+' tangent at maximum camber',close.map(s=>W.tangent(s)),of(close,w.tangent.slice(1,-1)),1e-4);
    const calm=far.filter(s=>Math.abs(s)>=.01);near('wall '+c+' curvature',calm.map(s=>W.curvature(s)),of(calm,w.curvature),1e-2);
    near('wall '+c+' s at x',[w.x.map(W.sUpper),w.x.map(W.sLower)],[w.s_upper,w.s_lower],2e-7);near('wall '+c+' y at x',[w.x.map(W.yUpper),w.x.map(W.yLower)],[w.y_upper,w.y_lower],2e-7);
  }
  for(const [k,w]of Object.entries(R.wetted)){const [c,a]=k.split(' '),q=P.solveWetted(section(c),a*RAD,4);assert.strictEqual(q.nodes+1,w.n);near('wetted '+c+' at '+a+': Cp minimum, lift',[q.cpMin,q.CL],[w.cp_min,w.CL],2e-6);}
  for(const name of['one','short','two','mirror']){const r=R[name],w=section(r.section);inner(name,()=>P.supercavity(w,r.alpha*RAD,r.sDu,name==='one'||name==='short'?w.smin:r.sDl,r.length,{sigma0:r.sigma0}),r,loose);}
  for(const name of['partial','lowerPartial']){const r=R[name];inner(name,()=>P.partialCavity(section(r.section),r.alpha*RAD,r.sD,r.sE,{hD:.0003,hN:.0015,hE:.004,hc:.015,sigma0:r.sigma0}),r,loose);}
}
/* The Python sweeps prescribe the length and find sigma. Here sigma is given: the same solution must be among those found. */
function cambered(only){
  const cases=read('cambered.json').cases,todo=only===undefined?cases.keys():[+only];
  for(const k of todo){
    const e=cases[k],r=S.solve({sigma:e.sigma,naca:e.naca,alpha:e.alpha,settings:{resolution:1,maxSeconds:600}}),v=r.solutions.find(q=>q.regime===e.regime&&q.side===e.side),bad=[];
    if(!v)bad.push('reference '+e.regime+' on the '+e.side+' side, l '+e.length.toFixed(4)+', CL '+e.CL.toFixed(5));
    else for(const [key,tol]of[['length',5e-4*Math.max(1,e.length)],['CL',1e-4],['CD',1e-4],['xDetachUpper',5e-5],['xDetachLower',2e-4]])if(e[key]!==null&&!(Math.abs(v[key]-e[key])<=tol))bad.push(key+' '+v[key]+' instead of '+e[key]);
    console.log((bad.length?'FAIL ':'pass ')+'NACA '+e.naca+' alpha '+e.alpha+' sigma '+e.sigma.toFixed(5)+': '+r.status+' in '+r.elapsedSeconds.toFixed(1)+' s'+r.solutions.map(q=>' | '+q.regime+' '+q.side+' l '+q.length.toFixed(4)+' CL '+q.CL.toFixed(5)+' CD '+q.CD.toFixed(5)).join('')+(bad.length?'\n     '+bad.join('\n     ')+r.notes.map(n=>'\n     - '+n).join(''):''));
    if(bad.length)process.exitCode=1;
  }
}
/* Length limit: 5e-4 of the length. The reference meets sigma only to 2e-5 and l varies like sigma^-2; the end point is
 * also extrapolated from mesh stations. One mesh refinement changes the length by 0.1 to 0.3 percent. */
function oneCase(U,alpha,naca){
  const c=read('speeds.json').cases.find(v=>v.U===U&&v.alpha===alpha&&(v.naca||'0012')===naca);if(!c)throw Error('No reference case');
  const r=S.solve({sigma:c.sigma,naca,alpha,settings:{resolution:1,maxSeconds:600}}),got=r.status==='fully-wetted'?[{regime:'wetted',length:0,CL:r.wetted.CL,CD:r.wetted.CD}]:r.solutions.filter(v=>!v.pocket),extra=r.solutions.filter(v=>v.pocket),bad=[];
  const line='U '+U+' alpha '+alpha+(naca==='0012'?'':' NACA '+naca)+': '+r.status+' in '+r.elapsedSeconds.toFixed(1)+' s';
  if(got.length!==c.solutions.length)bad.push('found '+got.map(v=>v.regime)+', reference '+c.solutions.map(v=>v.regime));
  else got.forEach((v,i)=>{
    const e=c.solutions[i];if(v.regime!==e.regime)bad.push('regime '+v.regime+' instead of '+e.regime);
    for(const [k,tol]of[['length',5e-4*Math.max(1,e.length)],['CL',5e-5],['CD',5e-5],['xDetachUpper',2e-5],['xDetachLower',1e-4]])if(e[k]!==undefined&&!(Math.abs(v[k]-e[k])<=tol))bad.push(v.regime+' '+k+' '+v[k]+' instead of '+e[k]);
  });
  console.log((bad.length?'FAIL ':'pass ')+line+got.map(v=>' | '+v.regime+' l '+v.length.toFixed(4)+' CL '+v.CL.toFixed(5)+' CD '+v.CD.toFixed(5)+(v.margin?' margin '+v.minimumMargin.toExponential(1)+' gap '+v.minimumGap.toExponential(1)+' un '+v.normalVelocityRms.toExponential(1):'')).join('')+extra.map(v=>' | not in the reference: '+v.regime+' l '+v.length.toFixed(4)+' and '+v.pocket.xEnd.toFixed(4)+' CL '+v.CL.toFixed(5)+' CD '+v.CD.toFixed(5)).join('')+(bad.length?'\n     '+bad.join('\n     '):'')+r.notes.map(v=>'\n     - '+v).join(''));
  if(bad.length)process.exitCode=1;
}
function logic(only){
  const check=(name,ok,info='')=>{console.log((ok?'pass ':'FAIL ')+name+(info?'  ('+info+')':''));if(!ok)process.exitCode=1;},rejects=f=>{try{f();return false;}catch(e){return !e.code;}};
  const run=(U,alpha=4,settings={},hooks={},naca='0012')=>S.solve({sigma:198.33694/U**2,naca,alpha,settings:{resolution:1,maxSeconds:600,...settings}},hooks),fluid={rho:998.158,U:20};
  const text=(r,alpha)=>{const rows=V.rows(r,.16,fluid),all=[V.message(r,alpha),V.guidance(r),V.caption(r),V.diagnostics(r),...rows.flat()];return rows.every(v=>v.length===2&&v.every(t=>typeof t==='string'&&t))&&!all.some(t=>/undefined|NaN|Infinity|unavailable|\[object/.test(t));};
  const csv=r=>V.csv(r,.16).every(l=>/^-?[\d.e-]+,-?[\d.e-]+,[a-z-]+-m$/.test(l));
  const parts={
    guards(){
      const base={sigma:.5,naca:'0012',alpha:4},bad={'camber without its position':{naca:'2012'},'position without camber':{naca:'0412'},'five digits':{naca:'23012'},'cambered and too thin':{naca:'2403'},'cambered and too thick':{naca:'4421'},'too thin':{naca:'0003'},'too thick':{naca:'0021'},'zero thickness':{naca:'0000'},'incidence 10.1':{alpha:10.1},'incidence as text':{alpha:'4'},'incidence NaN':{alpha:NaN},'sigma 0':{sigma:0},'sigma negative':{sigma:-1},'sigma missing':{sigma:undefined},'sigma infinite':{sigma:Infinity},'mesh 3':{settings:{resolution:3}},'budget 0':{settings:{maxSeconds:0}},'budget 601':{settings:{maxSeconds:601}}};
      for(const [name,v]of Object.entries(bad))check('rejects '+name,rejects(()=>S.configuration({...base,...v}))&&rejects(()=>S.solve({...base,...v})));
      check('accepts the limits',['0004','0020','1104','9920'].every(naca=>[-10,10].every(alpha=>S.configuration({sigma:.1,naca,alpha}).settings.resolution===0)));
    },
    budget(){
      const r=run(40,4,{maxSeconds:1});check('time budget ends the run',r.status==='budget-exhausted'&&r.code==='TIME_BUDGET'&&r.elapsedSeconds<3,r.elapsedSeconds.toFixed(1)+' s');check('nothing is shown',!r.acceptedForDisplay&&!r.cavityPresent&&!r.solutions.length&&text(r,4));
    },
    cancel(){
      let n=0;const r=run(40,4,{},{isCancelled:()=>++n>30});check('cancellation ends the run',r.status==='cancelled'&&!r.acceptedForDisplay&&!r.solutions.length,n+' polls');
      const w=run(5);check('a new run starts clean',w.status==='fully-wetted'&&w.acceptedForDisplay&&text(w,4)&&csv(w));
    },
    inception(){
      const s0=run(5).wetted.inceptionSigma,at=s=>S.solve({sigma:s,naca:'0012',alpha:4,settings:{resolution:1}});
      const above=at(s0+.01),edge=at(s0-1e-7),below=at(s0-.001);
      check('above inception: no cavity',above.status==='fully-wetted'&&above.acceptedForDisplay,'inception sigma '+s0.toFixed(4));
      check('at inception: unresolved',edge.status==='unresolved'&&!edge.acceptedForDisplay,edge.code);check('just below inception: unresolved, never no cavity',below.status==='unresolved'&&!below.acceptedForDisplay&&text(below,4),below.code);
    },
    mirror(){
      const a=run(20,4),b=run(20,-4),p=a.solutions[0],q=b.solutions[0];
      check('negative incidence is the mirror image',p.length===q.length&&p.CL===-q.CL&&p.CD===q.CD&&p.xDetachUpper===q.xDetachLower&&p.margin.upper.value===q.margin.lower.value);
      check('its curves are mirrored',p.cavity.upper.every((v,i)=>v[0]===q.cavity.lower[i][0]&&v[1]===-q.cavity.lower[i][1])&&p.pressure.lower.every((v,i)=>v[1]===q.pressure.upper[i][1]));
      check('labels follow the wetted side',/lower side wetted/.test(p.label)&&/upper side wetted/.test(q.label)&&text(a,4)&&text(b,-4)&&csv(a)&&csv(b));
    },
    symmetric(){
      const r=run(30,0),p=r.solutions[0];check('zero incidence: symmetric supercavity',p?.regime==='both'&&Math.abs(p.CL)<1e-8&&Math.abs(p.xDetachUpper-p.xDetachLower)<1e-6,'CL '+p?.CL.toExponential(1)+', cavity end '+p?.length.toFixed(4));
      check('upper and lower cavity surfaces mirror each other',p.cavity.upper.every((v,i)=>Math.abs(v[1]+p.cavity.lower[i][1])<1e-7));
    },
    gap(){
      const r=run(32,6,{},{},'0009');check('no admissible solution stays unresolved',r.status==='unresolved'&&r.code==='NO_ADMISSIBLE_STEADY_SOLUTION'&&!r.acceptedForDisplay&&!r.cavityPresent);
      check('rejected solutions are kept with their reason',r.trials.length===2&&r.trials.every(v=>!v.accepted)&&r.notes.filter(v=>/rejected/.test(v)).length===2&&r.notes.some(v=>/partial cavity on the lower side: none/.test(v))&&text(r,6)&&!V.csv(r,.16).length);
    },
    limits(){
      const thin=run(13,8,{},{},'0006'),blunt=run(13,8,{resolution:2}),coarse=run(13,8);
      check('cavity starting at the nose tip stays unresolved',thin.status==='unresolved'&&thin.code==='DETACHMENT_AT_NOSE'&&!thin.acceptedForDisplay&&!thin.solutions.length&&text(thin,8));
      check('too blunt a cavity end is rejected, with its reason',blunt.status==='unresolved'&&blunt.code==='NO_ADMISSIBLE_STEADY_SOLUTION'&&blunt.trials.length===1&&!blunt.trials[0].checks.field&&blunt.notes.some(v=>/ends too bluntly/.test(v))&&text(blunt,8),'normal velocity '+blunt.trials[0]?.normalVelocityRms.toExponential(1));
      check('a finer mesh does not change that, and the standard mesh does not promise it',blunt.trials[0].normalVelocityRms>.9*coarse.trials[0].normalVelocityRms&&coarse.notes.some(v=>/ends too bluntly/.test(v)));
      check('no second search beside a lower side above vapour pressure',blunt.trials[0].checks.pressure&&blunt.notes.some(v=>/not searched/.test(v)));
      const zero=run(22,0);check('one-sided cavity at zero incidence is marked as one of two',zero.solutions[1]?.regime==='upper'&&zero.warnings.some(v=>/mirror image/.test(v))&&!run(30,0).warnings.some(v=>/mirror image/.test(v)));
    },
    second(){
      // Between the supercavity on one side and the one on both sides the lower side needs a partial cavity of its own.
      const at=(sigma,alpha,naca='0012')=>S.solve({sigma,naca,alpha,settings:{resolution:1,maxSeconds:600}}),r=at(.3,4),[p]=r.solutions,same=(a,b)=>a.every((v,i)=>v[0]===b[i][0]&&v[1]===-b[i][1]);
      check('NACA 0012, 4 degrees, sigma 0.3: supercavity with a partial cavity on the lower side',p?.regime==='pocket'&&p.accepted&&p.pocket.side==='lower'&&/partial cavity on the lower side/.test(p.label)&&p.pocket.xDetach<p.pocket.xEnd&&p.pocket.xEnd<1&&p.length>1,'cavity ends '+p?.length.toFixed(4)+' and '+p?.pocket.xEnd.toFixed(4)+', CL '+p?.CL.toFixed(4));
      check('both cavities have the target pressure',Math.abs(p.sigma-.3)<1e-5&&Math.abs(p.pocket.sigma-.3)<1e-5,'sigma '+p.sigma.toFixed(7)+' and '+p.pocket.sigma.toFixed(7));
      const m=at(.3,-4),q=m.solutions[0];check('its mirror image at -4 degrees',q?.regime==='pocket'&&q.length===p.length&&q.CL===-p.CL&&q.CD===p.CD&&q.pocket.side==='upper'&&/partial cavity on the upper side/.test(q.label)&&same(p.pocket.surface,q.pocket.surface)&&text(m,-4)&&csv(m));
      const g=V.geometry(r,160),lines=V.csv(r,.16);check('the page draws, lists and exports the second cavity',g.fills.length===3&&g.series.at(-1).points.every((v,i)=>v[1]===p.pocket.surface[i][1]*160)&&V.rows(r,.16,fluid).some(v=>v[0]==='Second cavity, lower side')&&lines.some(v=>v.endsWith('cavity-second-lower-m'))&&text(r,4)&&csv(r)&&/and, on the lower side, 0\.7/.test(V.message(r,4)));
      const z=at(.38,0),[u,o]=z.solutions;check('zero incidence: equal partial cavities on both sides, and the supercavity as second solution',u?.regime==='pair'&&!V.rows(z,.16,fluid).some(v=>/detachment/.test(v[0])&&v[1]==='none')&&Math.abs(u.CL)<1e-5&&Math.abs(u.length-u.pocket.xEnd)<1e-4&&Math.abs(u.maxThickness-u.pocket.maxThickness)<1e-5&&o?.regime==='upper'&&text(z,0)&&csv(z),'cavity ends '+u?.length.toFixed(5)+' and '+u?.pocket.xEnd.toFixed(5));
    },
    tip(){
      const p=run(20,8,{},{},'0004').solutions[0];check('a supercavity that starts close to the tip of a thin nose is found',p?.regime==='upper'&&p.accepted&&p.xDetachUpper<2e-5&&Math.abs(p.length-1.392)<2e-3,'cavity end '+p?.length.toFixed(4)+', upper detachment '+p?.xDetachUpper.toExponential(1));
    },
    camber(){
      const same=(a,b)=>Math.abs(a-b)<1e-10,flat=P.naca4(.12),w=P.naca4(.12,.04,.4),m=P.naca4(.12,-.04,.4),a=P.solveWetted(w,6*RAD,2),b=P.solveWetted(m,-6*RAD,2);
      check('wetted flow about the mirrored section is the mirror image',same(a.CL,-b.CL)&&same(a.CD,b.CD)&&same(a.cpMin,b.cpMin)&&same(a.sMin,-b.sMin),'CL '+a.CL.toFixed(6));
      const both=(v,al,u,l)=>P.report(P.supercavity(v,al,v.sUpper(u),v.sLower(l),2,{sigma0:.25})),c=both(w,-4*RAD,.3,.006),d=both(m,4*RAD,.006,.3);
      check('and so is a cavity on both sides',Math.abs(c.sigma-d.sigma)<1e-8&&Math.abs(c.CL+d.CL)<1e-8&&Math.abs(c.length-d.length)<1e-7&&Math.abs(c.xConstantPressureEnd-d.xConstantPressureEnd)<1e-12,'sigma '+c.sigma.toFixed(8)+' and '+d.sigma.toFixed(8));
      const cavity=v=>P.report(P.supercavity(v,4*RAD,v.sUpper(.0138),v.smin,1.4,{sigma0:.4})),p=cavity(flat),q=cavity(P.naca4(.12,1e-9,.4));
      check('vanishing camber gives the symmetric section',Math.abs(p.sigma-q.sigma)<1e-7&&Math.abs(p.CL-q.CL)<1e-7&&Math.abs(p.length-q.length)<1e-6,'sigma '+p.sigma.toFixed(8)+' and '+q.sigma.toFixed(8));
    },
    lower(){
      const at=(sigma,alpha)=>S.solve({sigma,naca:'4412',alpha,settings:{resolution:1,maxSeconds:600}}),r=at(1.4924916,-6),[p]=r.solutions;
      check('a cavity on the lower side of a cambered section is found and named',p?.regime==='partial'&&p.side==='lower'&&/lower side/.test(p.label)&&p.xDetachUpper===null&&p.xDetachLower>0&&p.CL<0&&text(r,-6)&&csv(r),p?.label+', CL '+p?.CL.toFixed(4));
      const w=P.naca4(.12,.04,.4),y=p.cavity.lower.filter(v=>v[0]>.02&&v[0]<.29);check('its surface lies below the section, and the page draws and exports that side',y.length>20&&y.every(v=>v[1]<w.yLower(v[0]))&&V.geometry(r,160).series[1].points.every((v,i)=>v[1]===p.cavity.lower[i][1]*160)&&V.csv(r,.16).some(v=>v.endsWith('cavity-lower-m'))&&!V.csv(r,.16).some(v=>v.endsWith('cavity-upper-m')));
      const u=at(.41295,4),s=u.solutions[0],o=at(.7641,0);check('a cavity on the upper side',s?.regime==='upper'&&s.side==='upper'&&/lower side wetted/.test(s.label)&&s.CL>0&&text(u,4)&&csv(u),s?.label+', CL '+s?.CL.toFixed(4));
      check('zero incidence is not special for a cambered section',o.solutions[0]?.side==='upper'&&!o.warnings.some(v=>/mirror image/.test(v))&&text(o,0));
      const both=at(.29,-4);check('both wetted sides are examined',both.wetted.sides.lower.cpMin<both.wetted.sides.upper.cpMin&&both.wetted.cpMin===both.wetted.sides.lower.cpMin&&both.solutions[0]?.regime==='both'&&both.solutions[0].side==='both'&&text(both,-4)&&csv(both));
    },
    loads(){
      // The same loads by another quadrature: wetted nodes, and under the closure zone the closure law itself on the wall (midpoint rule).
      const w=P.naca4(.12),al=4*RAD,N=2e4,sum=(...v)=>v.reduce(([X,Y],[x,y])=>[X+x,Y+y]),turn=([X,Y],a=al)=>[Y*Math.cos(a)-X*Math.sin(a),X*Math.cos(a)+Y*Math.sin(a)];
      const wetted=(p,a,b)=>{let X=0,Y=0;for(let i=a;i<b;i++){const f=p.qc**2-.5*(p.g[i]**2+p.g[i+1]**2);X-=f*(p.y[i+1]-p.y[i]);Y+=f*(p.x[i+1]-p.x[i]);}return[X,Y];};
      const closure=(p,s0,s1,xi)=>{let X=0,Y=0,a=w.pos(s0);for(let k=1;k<=N;k++){const s=s0+(s1-s0)*(k-.5)/N,b=w.pos(s0+(s1-s0)*k/N),f=p.qc**2*(1-(1-p.A*xi(s,w.pos(s)[0]))**2);X-=f*(b[1]-a[1]);Y+=f*(b[0]-a[0]);a=b;}return[X,Y];};
      const agree=(name,p,Z,a=al)=>{const r=P.report(p),W=p.kind==='super'?wetted(p,p.iDu,p.iDl):sum(wetted(p,0,p.iE),wetted(p,p.iD,p.n)),t=turn(sum(W,Z),a),z=turn(Z,a),e=Math.max(Math.abs(r.CL-t[0]),Math.abs(r.CD-t[1]));
        check('loads of '+name+': pressure on the section\'s own surface',e<1e-4&&Math.max(...z.map(Math.abs))>1e-3,'CL '+r.CL.toFixed(5)+', CD '+r.CD.toFixed(5)+', of which closure zone '+z.map(v=>v.toFixed(5))+', difference '+e.toExponential(1));return r;};
      const p=P.partialCavity(w,al,w.sUpper(.0138),w.sUpper(.5),{hD:.0003,hN:.0015,hE:.004,hc:.015,sigma0:1.1});agree('a partial cavity',p,closure(p,p.sE,p.sT,s=>(s-p.sT)/(p.sE-p.sT)));
      const behind=p=>(s,x)=>(x-p.xT)/(p.length-p.xT),shorter=(a,su,sl,l0,sigma0,l)=>P.supercavity(w,a,su,sl,l,{guess:P.superGuess(P.supercavity(w,a,su,sl,l0,{sigma0}))}),q=shorter(al,w.sUpper(.0138),w.smin,1.2,.3/.7,1.1);agree('a short supercavity',q,closure(q,w.smax,w.sUpper(q.xT),behind(q)));
      const pocket=(p,q=p.pocket)=>{let X=0,Y=0,a=w.pos(q.sT);for(let k=1;k<=N;k++){const s=q.sT+(q.se-q.sT)*(k-.5)/N,b=w.pos(q.sT+(q.se-q.sT)*k/N),f=p.second.qc**2*(1-(1-p.second.A*(s-q.sT)/(q.se-q.sT))**2);X-=f*(b[1]-a[1]);Y+=f*(b[0]-a[0]);a=b;}return[X,Y];};
      const two=(name,p,Z,a)=>{const r=P.report(p),i=p.pocket.i0,j=p.pocket.i1,W=p.kind==='super'?sum(wetted(p,p.iDu,i),wetted(p,j,p.iDl)):sum(wetted(p,0,p.iE),wetted(p,p.iD,i),wetted(p,j,p.n)),t=turn(sum(W,Z,pocket(p)),a),e=Math.max(Math.abs(r.CL-t[0]),Math.abs(r.CD-t[1]));
        check('loads of '+name,e<1e-4,'CL '+r.CL.toFixed(5)+', CD '+r.CD.toFixed(5)+', difference '+e.toExponential(1));};
      const c=P.pocketBranch(w,al,.3,P.solveSupercavity(w,al,w.sUpper(.0206),null,1.25,{sigma:.306}),()=>{}).p;two('a supercavity with a partial cavity on the lower side',c,c.xT<1?closure(c,w.smax,w.sUpper(c.xT),behind(c)):[0,0],al);
      const d=P.pocketBranch(w,0,.38,P.solvePartial(w,0,w.sUpper(.2),w.sUpper(.1),{sigma0:.4,hE:.003,hc:.015}),()=>{}).p;two('partial cavities on both sides',d,closure(d,d.sE,d.sT,s=>(s-d.sT)/(d.sE-d.sT)),0);
      const b=shorter(0,w.sUpper(.1),w.sLower(.1),1.3,.4,1.12),r=agree('a short cavity on both sides',b,sum(closure(b,w.smax,w.sUpper(b.xT),behind(b)),closure(b,w.sLower(b.xT),w.smin,behind(b))),0);
      check('and without lift at zero incidence',Math.abs(r.CL)<1e-9,'CL '+r.CL.toExponential(1));
    },
    partial(){
      const r=run(12.5),[p,q]=r.solutions;check('two solutions are both reported',p?.regime==='partial'&&q?.regime==='upper'&&r.warnings.length>=2&&text(r,4)&&csv(r));
      const g=V.geometry(r,160),c=V.pressure(r);check('curves for the page',g.series.length===2&&g.fills.length===2&&c.series.length===3&&[...g.series,...c.series].every(v=>v.points.flat().every(Number.isFinite)));
      const row=(a,k)=>{const n=run(11,a,{},{},'0006');return text(n,a)&&n.solutions[0].regime==='partial'&&V.rows(n,.16,fluid).find(v=>v[0]===k)[1];};
      check('a cavity that starts past the nose tip says so',row(7,'Upper detachment x/c')==='below 0.0001, on the lower side of the nose'&&row(-7,'Lower detachment x/c')==='below 0.0001, on the upper side of the nose');
    }
  };
  for(const k of only?[only]:Object.keys(parts))parts[k]();
}
/* One condition in water at 20 C and 1 atm, as a row of validation/cavity-panel/coverage.csv (written with the automatic mesh, the setting of the page). */
function mapRow(naca,alpha,U,resolution){                      // sections with camber have two more columns, the side of each cavity
  if(naca===undefined||naca==='cambered')return console.log('naca,alpha_deg,speed_m_s,sigma,status,code,regime,cavity_end_x_c,CL,CD,second_regime,second_cavity_end_x_c,second_CL,second_CD'+(naca?',side,second_side':''));
  const sigma=198.3369387964318/U**2,r=S.solve({sigma,naca,alpha,settings:{resolution,maxSeconds:600}}),f=(v,d)=>(Math.abs(v)<.5*10**-d?0:v).toFixed(d),put=v=>v?[v.regime,f(v.length,4),f(v.CL,5),f(v.CD,5)]:['','','',''];
  console.log([naca,alpha,U,sigma.toFixed(6),r.status,r.code,...(r.status==='fully-wetted'?['wetted','',f(r.wetted.CL,5),'']:put(r.solutions[0])),...put(r.solutions[1]),...(/^00/.test(naca)?[]:[r.solutions[0]?.side||'',r.solutions[1]?.side||''])].join(','));
}
const [mode='layers',...arg]=process.argv.slice(2);
if(mode==='layers')layers();else if(mode==='layers-cambered')layersCambered();else if(mode==='cambered')cambered(arg[0]);else if(mode==='case')oneCase(+arg[0],+(arg[1]??4),arg[2]||'0012');else if(mode==='logic')logic(arg[0]);else if(mode==='list')console.log(read('speeds.json').cases.map(c=>c.U+' '+c.alpha+(c.naca?' '+c.naca:'')).join('\n'));else if(mode==='map')mapRow(arg[0],+arg[1],+arg[2],+(arg[3]??0));else throw Error('Unknown mode '+mode);
