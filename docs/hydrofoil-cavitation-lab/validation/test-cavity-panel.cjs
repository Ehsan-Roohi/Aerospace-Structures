'use strict';
/* Checks of cavity-panel.js. No answer is stored in the solver: the reference numbers only show at
 * which layer a difference would enter.
 *   node validation/test-cavity-panel.cjs layers            kernel, wall, mesh, Newton system, report
 *   node validation/test-cavity-panel.cjs case <U> [alpha] [naca]  one case against the Python solver
 *   node validation/test-cavity-panel.cjs logic [part]      input guards, budget, cancellation, symmetry, page text
 *   node validation/test-cavity-panel.cjs list              the reference cases
 *   node validation/test-cavity-panel.cjs map <naca> <alpha> <U> [mesh]  one row of coverage.csv (map alone: its header)
 * Reference: validation/cavity-panel/layers.json and speeds.json, written by the Python implementation. */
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
  const solve=P.Problem.prototype.solve;
  for(const [name,f]of Object.entries(make)){
    const r=R[name],seen={};
    P.Problem.prototype.solve=function(...a){const q=this.residual(),J=this.jacobian(),M=this.M;seen.x=this.x.slice();seen.y=this.y.slice();seen.q=q;seen.g=this.g.slice();
      // the Python system lists the unknowns in the same order: wall speeds, displacements, qc, psi0, A
      seen.row=Array.from({length:M},(_,i)=>{let v=0;for(let j=0;j<M;j++)v+=J[i*M+j]*Math.cos(j);return v;});seen.col=Array.from({length:M},(_,j)=>{let v=0;for(let i=0;i<M;i++)v+=Math.cos(i)*J[i*M+j];return v;});return solve.apply(this,a);};
    let p;try{p=f();}finally{P.Problem.prototype.solve=solve;}
    near(name+': starting nodes',[seen.x,seen.y],[r.X0.map(v=>v[0]),r.X0.map(v=>v[1])],1e-8);near(name+': starting speeds',seen.g,r.gam0,2e-5);near(name+': residual',seen.q,r.r0,1e-5);near(name+': Jacobian by rows',seen.row,r.Jrow,1e-4);near(name+': Jacobian by columns',seen.col,r.Jcol,1e-4);
    near(name+': solved shape',[p.x,p.y],[r.X.map(v=>v[0]),r.X.map(v=>v[1])],1e-7);near(name+': solved speeds',p.g,r.gam,1e-6);near(name+': detachment coefficient',P.detachment(p),r.a1,1e-5);if(r.a1_lower!==undefined)near(name+': lower detachment coefficient',P.detachment(p,'lower'),r.a1_lower,1e-5);
    const q=P.report(p),e=r.report;near(name+': sigma, length, CL, CD',[q.sigma,q.length,q.CL,q.CD],[e.sigma,e.length,e.CL,e.CD],1e-6);near(name+': circulation, force balance',[q.Gamma,q.forceBalanceDrag,q.forceBalanceLift],[e.Gamma,e.closed_CD,e.closed_CL_minus_2Gamma],1e-7);near(name+': margins',[q.margin.upper.value,q.margin.lower.value],[e.min_margin_upper,e.min_margin_lower],1e-6);near(name+': normal velocity',[q.normalVelocityRms,q.normalVelocityMax],[e.rms_vn_mid,e.max_vn_mid],1e-5);
    const area=name==='partial'?e.cavity_area:e.contour_area;if(name==='partial')near(name+': cavity area',q.cavityArea,area,1e-6);
    console.log('     '+name+': nodes '+p.n+' and '+e.nodes+', Newton steps '+(p.history.length-1)+' and '+e.iterations);assert.strictEqual(p.n,e.nodes);
  }
}
/* Length limit: 5e-4 of the length. The reference meets sigma only to 2e-5 and l varies like sigma^-2; the end point is
 * also extrapolated from mesh stations. One mesh refinement changes the length by 0.1 to 0.3 percent.
 * A second solution is a short supercavity at high sigma. Its thin tail closes so gradually that the end point is
 * defined only to about 0.01 chord: hence the wider limit. Its contour can also end at the closure point or just behind
 * it. Both forms satisfy the equations, and at 12.5 m/s their drag differs by 1e-4. The reference file holds both there
 * (otherForm); the browser solution must match one of them within the same limits. */
function oneCase(U,alpha,naca){
  const c=read('speeds.json').cases.find(v=>v.U===U&&v.alpha===alpha&&(v.naca||'0012')===naca);if(!c)throw Error('No reference case');
  const r=S.solve({sigma:c.sigma,naca,alpha,settings:{resolution:1,maxSeconds:600}}),got=r.status==='fully-wetted'?[{regime:'wetted',length:0,CL:r.wetted.CL,CD:r.wetted.CD}]:r.solutions,bad=[];
  const line='U '+U+' alpha '+alpha+(naca==='0012'?'':' NACA '+naca)+': '+r.status+' in '+r.elapsedSeconds.toFixed(1)+' s';
  if(got.length!==c.solutions.length)bad.push('found '+got.map(v=>v.regime)+', reference '+c.solutions.map(v=>v.regime));
  else got.forEach((v,i)=>{
    const e=c.solutions[i],differs=e=>[['length',i?1e-2:5e-4*Math.max(1,e.length)],['CL',5e-5],['CD',5e-5],['xDetachUpper',2e-5],['xDetachLower',1e-4]].filter(([k,tol])=>e[k]!==undefined&&!(Math.abs(v[k]-e[k])<=tol)).map(([k])=>v.regime+' '+k+' '+v[k]+' instead of '+e[k]);
    if(v.regime!==e.regime)bad.push('regime '+v.regime+' instead of '+e.regime);const d=differs(e);if(d.length&&!(e.otherForm&&!differs(e.otherForm).length))bad.push(...d);
  });
  console.log((bad.length?'FAIL ':'pass ')+line+got.map(v=>' | '+v.regime+' l '+v.length.toFixed(4)+' CL '+v.CL.toFixed(5)+' CD '+v.CD.toFixed(5)+(v.margin?' margin '+v.minimumMargin.toExponential(1)+' gap '+v.minimumGap.toExponential(1)+' un '+v.normalVelocityRms.toExponential(1):'')).join('')+(bad.length?'\n     '+bad.join('\n     '):'')+r.notes.map(v=>'\n     - '+v).join(''));
  if(bad.length)process.exitCode=1;
}
function logic(only){
  const check=(name,ok,info='')=>{console.log((ok?'pass ':'FAIL ')+name+(info?'  ('+info+')':''));if(!ok)process.exitCode=1;},rejects=f=>{try{f();return false;}catch(e){return !e.code;}};
  const run=(U,alpha=4,settings={},hooks={},naca='0012')=>S.solve({sigma:198.33694/U**2,naca,alpha,settings:{resolution:1,maxSeconds:600,...settings}},hooks),fluid={rho:998.158,U:20};
  const text=(r,alpha)=>{const rows=V.rows(r,.16,fluid),all=[V.message(r,alpha),V.guidance(r),V.caption(r),V.diagnostics(r),...rows.flat()];return rows.every(v=>v.length===2&&v.every(t=>typeof t==='string'&&t))&&!all.some(t=>/undefined|NaN|Infinity|unavailable|\[object/.test(t));};
  const csv=r=>V.csv(r,.16).every(l=>/^-?[\d.e-]+,-?[\d.e-]+,[a-z-]+-m$/.test(l));
  const parts={
    guards(){
      const base={sigma:.5,naca:'0012',alpha:4},bad={'cambered section':{naca:'2412'},'too thin':{naca:'0003'},'too thick':{naca:'0021'},'zero thickness':{naca:'0000'},'incidence 10.1':{alpha:10.1},'incidence as text':{alpha:'4'},'incidence NaN':{alpha:NaN},'sigma 0':{sigma:0},'sigma negative':{sigma:-1},'sigma missing':{sigma:undefined},'sigma infinite':{sigma:Infinity},'mesh 3':{settings:{resolution:3}},'budget 0':{settings:{maxSeconds:0}},'budget 601':{settings:{maxSeconds:601}}};
      for(const [name,v]of Object.entries(bad))check('rejects '+name,rejects(()=>S.configuration({...base,...v}))&&rejects(()=>S.solve({...base,...v})));
      check('accepts the limits',['0004','0020'].every(naca=>[-10,10].every(alpha=>S.configuration({sigma:.1,naca,alpha}).settings.resolution===0)));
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
      const r=run(25.5);check('no admissible solution stays unresolved',r.status==='unresolved'&&r.code==='NO_ADMISSIBLE_STEADY_SOLUTION'&&!r.acceptedForDisplay&&!r.cavityPresent);
      check('rejected solutions are kept with their reason',r.trials.length===2&&r.trials.every(v=>!v.accepted)&&r.notes.filter(v=>/rejected/.test(v)).length===2&&text(r,4)&&!V.csv(r,.16).length);
    },
    limits(){
      const thin=run(13,8,{},{},'0006'),blunt=run(13,8,{resolution:2}),coarse=run(13,8);
      check('cavity starting at the nose tip stays unresolved',thin.status==='unresolved'&&thin.code==='DETACHMENT_AT_NOSE'&&!thin.acceptedForDisplay&&!thin.solutions.length&&text(thin,8));
      check('too blunt a cavity end is rejected, with its reason',blunt.status==='unresolved'&&blunt.code==='NO_ADMISSIBLE_STEADY_SOLUTION'&&blunt.trials.length===1&&!blunt.trials[0].checks.field&&blunt.notes.some(v=>/ends too bluntly/.test(v))&&text(blunt,8),'normal velocity '+blunt.trials[0]?.normalVelocityRms.toExponential(1));
      check('a finer mesh does not change that, and the standard mesh does not promise it',blunt.trials[0].normalVelocityRms>.9*coarse.trials[0].normalVelocityRms&&coarse.notes.some(v=>/ends too bluntly/.test(v)));
      check('no second search beside a lower side above vapour pressure',blunt.trials[0].checks.pressure&&blunt.notes.some(v=>/not searched/.test(v)));
      const zero=run(22,0);check('one-sided cavity at zero incidence is marked as one of two',zero.solutions[0]?.regime==='upper'&&zero.warnings.some(v=>/mirror image/.test(v))&&!run(30,0).warnings.some(v=>/mirror image/.test(v)));
    },
    tip(){
      const p=run(20,8,{},{},'0004').solutions[0];check('a supercavity that starts close to the tip of a thin nose is found',p?.regime==='upper'&&p.accepted&&p.xDetachUpper<2e-5&&Math.abs(p.length-1.392)<2e-3,'cavity end '+p?.length.toFixed(4)+', upper detachment '+p?.xDetachUpper.toExponential(1));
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
function mapRow(naca,alpha,U,resolution){
  if(naca===undefined)return console.log('naca,alpha_deg,speed_m_s,sigma,status,code,regime,cavity_end_x_c,CL,CD,second_regime,second_cavity_end_x_c,second_CL,second_CD');
  const sigma=198.3369387964318/U**2,r=S.solve({sigma,naca,alpha,settings:{resolution,maxSeconds:600}}),f=(v,d)=>(Math.abs(v)<.5*10**-d?0:v).toFixed(d),put=v=>v?[v.regime,f(v.length,4),f(v.CL,5),f(v.CD,5)]:['','','',''];
  console.log([naca,alpha,U,sigma.toFixed(6),r.status,r.code,...(r.status==='fully-wetted'?['wetted','',f(r.wetted.CL,5),'']:put(r.solutions[0])),...put(r.solutions[1])].join(','));
}
const [mode='layers',...arg]=process.argv.slice(2);
if(mode==='layers')layers();else if(mode==='case')oneCase(+arg[0],+(arg[1]??4),arg[2]||'0012');else if(mode==='logic')logic(arg[0]);else if(mode==='list')console.log(read('speeds.json').cases.map(c=>c.U+' '+c.alpha+(c.naca?' '+c.naca:'')).join('\n'));else if(mode==='map')mapRow(arg[0],+arg[1],+arg[2],+(arg[3]??0));else throw Error('Unknown mode '+mode);
