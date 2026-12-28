/* Developed cavity on a sphere or a prolate spheroid in axial flow. Steady axisymmetric free-surface BEM, version 0.1.0.
 *
 * Model. Potential flow of speed U past one closed contour: wetted front of the body + cavity + mirror image of the front
 * (Riabouchinsky's closure). The liquid pressure on the cavity is the vapour pressure, so its speed is U sqrt(1 + sigma).
 * Method. A ring vortex sheet on the contour, with strength equal to the liquid speed q, keeps the inside at rest. Stokes'
 * stream function psi = r^2/2 - integral of q G ds therefore vanishes on the contour. G is the stream function of a vortex
 * ring (complete elliptic integrals). q is linear on straight meridian panels. Unknowns: q at the wall nodes, the radius of
 * the cavity nodes and the cavity speed; Newton's method with exact derivatives.
 * Detachment. Smooth (Brillouin-Villat): the square-root term of the wall speed ahead of the cavity is zero. Then the wall
 * pressure stays above vapour pressure and the cavity stays outside the body. Nothing is fitted to measurements.
 * Limits. Axial flow, no viscosity, no gravity. The cavity must end behind the body; a cavity that closes on the body wall
 * is not modelled and is reported as unresolved.
 * Inside the solver lengths are in units of the largest body radius and speeds in units of U; x = 0 is the body centre.
 */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AxisymmetricBodyCavity=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const VERSION='0.1.0',I2=1/(2*Math.PI),MAX_RATIO=8,MIN_SIGMA=.01;
  class Stop extends Error{constructor(message,code){super(message);this.code=code;}}
  const fail=(message,code='NO_SOLUTION')=>{throw new Stop(message,code);};
  let deadline=Infinity;const guard=()=>{if(Date.now()>deadline)fail('The time limit was reached.','TIME_LIMIT');};
  const interp=(x,xs,ys)=>{const n=xs.length;if(x<=xs[0])return ys[0];if(x>=xs[n-1])return ys[n-1];let lo=0,hi=n-1;while(hi-lo>1){const k=(lo+hi)>>1;if(xs[k]<=x)lo=k;else hi=k;}return ys[lo]+(ys[hi]-ys[lo])*(x-xs[lo])/(xs[hi]-xs[lo]);};

  // ------------------------------------------------------------------ quadrature on [0,1]
  function gauss(n){
    const t=new Float64Array(n),w=new Float64Array(n);
    for(let i=0;i<Math.ceil(n/2);i++){
      let z=Math.cos(Math.PI*(i+.75)/(n+.5)),d=1;
      for(let k=0;k<40;k++){let a=1,b=0;for(let j=1;j<=n;j++){const c=b;b=a;a=((2*j-1)*z*b-(j-1)*c)/j;}d=n*(z*a-b)/(z*z-1);const s=a/d;z-=s;if(Math.abs(s)<2e-16)break;}
      t[i]=.5*(1-z);t[n-1-i]=.5*(1+z);w[i]=w[n-1-i]=1/((1-z*z)*d*d);
    }
    return {t,w,n};
  }
  const toEnd=g=>({n:g.n,t:g.t.map(u=>u**4),w:g.w.map((w,i)=>4*w*g.t[i]**3)});   // t = u^4: points crowd at t = 0, where the integrand has a logarithm
  const FAR=gauss(3),MID=gauss(5),NEAR=gauss(10),END=toEnd(gauss(14)),CLOSE=toEnd(gauss(24));

  // ------------------------------------------------------------------ vortex ring of radius R seen from (d, r)
  /* V = G, dG/dr, dG/dR, dG/dr + dG/dR (in the last one the parts in 1/distance cancel analytically). */
  const V=new Float64Array(4);
  function ring(d,r,R){
    const s=r+R,a2=d*d+s*s,h2=d*d+(r-R)*(r-R),a=Math.sqrt(a2),m1=h2/a2;let p=1,b=Math.sqrt(m1),sum=.5*(1-m1),w=1;
    for(let k=0;k<20;k++){const c=.5*(p-b);sum+=w*c*c;const n=.5*(p+b);b=Math.sqrt(p*b);p=n;w*=2;if(c<1e-9*p)break;}
    const K=Math.PI/(2*p),E=K*(1-sum),f=I2/a,e=E/h2;
    V[0]=f*((d*d+r*r+R*R)*K-a2*E);V[1]=r*f*(K+(R*R-r*r-d*d)*e);V[2]=R*f*(K+(r*r-R*R-d*d)*e);V[3]=s*f*(K-E);
  }
  /* psi_i = r_i^2/2 - sum_j C_ij q_j at the nodes i = 1..M of the front half; the mirror image about x = xm is included.
   * D_ij is the derivative of that sum with respect to r_j. */
  function influence(x,r,q,xm,C,D){
    const N=x.length,M=N-1;C.fill(0);if(D)D.fill(0);
    for(let i=1;i<N;i++){
      guard();const px=x[i],pr=r[i],o=i*N;
      for(let j=0;j<M;j++){
        const xa=x[j],ra=r[j],dx=x[j+1]-xa,dr=r[j+1]-ra,L=Math.sqrt(dx*dx+dr*dr),tr=dr/L,qa=q?q[j]:0,qb=q?q[j+1]:0,k=o+j,atA=i===j,atB=i===j+1;
        for(let image=0;image<2;image++){
          if(image&&i===M)break;                             // on the mirror plane both parts are equal: counted twice below
          const both=i===M?2:1;
          if(!image&&(atA||atB)){
            for(let g=0;g<END.n;g++){
              const u=END.t[g],t=atA?u:1-u,w=both*END.w[g],R=ra+t*dr;ring(px-xa-t*dx,pr,R);const G=w*L*V[0];C[k]+=(1-t)*G;C[k+1]+=t*G;
              if(D){const qv=qa+(qb-qa)*t,e=w*qv*tr*V[0],f=w*L*qv,z=f*u*V[2],p=f*V[3]-z;if(atA){D[k]+=p-e;D[k+1]+=z+e;}else{D[k+1]+=p+e;D[k]+=z-e;}}
            }
          }else{
            const ax=image?2*xm-xa:xa,sx=image?-dx:dx,e1=(px-ax)**2+(pr-ra)**2,e2=(px-ax-sx)**2+(pr-ra-dr)**2,z2=Math.min(e1,e2)/(L*L),rule=z2<4?NEAR:z2<36?MID:FAR;
            for(let g=0;g<rule.n;g++){
              const t=rule.t[g],w=both*rule.w[g],R=ra+t*dr;ring(px-ax-t*sx,pr,R);const G=w*L*V[0];C[k]+=(1-t)*G;C[k+1]+=t*G;
              if(D){const qv=qa+(qb-qa)*t,e=w*qv*tr*V[0],f=w*L*qv,z=f*V[2];D[k]+=(1-t)*z-e;D[k+1]+=t*z+e;D[o+i]+=f*V[1];}
            }
          }
        }
      }
    }
  }
  function solveLinear(A,b,n){
    for(let k=0;k<n;k++){
      let p=k,big=Math.abs(A[k*n+k]);for(let i=k+1;i<n;i++){const v=Math.abs(A[i*n+k]);if(v>big){big=v;p=i;}}
      if(!(big>0))fail('The system of equations is singular.');
      if(p!==k){for(let j=k;j<n;j++){const t=A[k*n+j];A[k*n+j]=A[p*n+j];A[p*n+j]=t;}const t=b[k];b[k]=b[p];b[p]=t;}
      const d=A[k*n+k];for(let i=k+1;i<n;i++){const f=A[i*n+k]/d;if(f){for(let j=k+1;j<n;j++)A[i*n+j]-=f*A[k*n+j];b[i]-=f*b[k];}}
    }
    for(let i=n-1;i>=0;i--){let s=b[i];for(let j=i+1;j<n;j++)s-=A[i*n+j]*b[j];b[i]=s/A[i*n+i];}
    return b;
  }
  function leastSquares(cols,b){                             // Householder QR; overwrites its arguments
    const m=b.length,n=cols.length,R=new Float64Array(n);
    for(let k=0;k<n;k++){const c=cols[k];let s=0;for(let i=k;i<m;i++)s+=c[i]*c[i];s=Math.sqrt(s);if(!(s>0))fail('The starting problem is singular.');if(c[k]>0)s=-s;R[k]=s;c[k]-=s;const h=-s*c[k];for(let j=k+1;j<=n;j++){const t=j<n?cols[j]:b;let v=0;for(let i=k;i<m;i++)v+=c[i]*t[i];v/=h;for(let i=k;i<m;i++)t[i]-=v*c[i];}}
    const z=new Float64Array(n);for(let k=n-1;k>=0;k--){let s=b[k];for(let j=k+1;j<n;j++)s-=cols[j][k]*z[j];z[k]=s/R[k];}return z;
  }
  /* Speeds on a given closed contour that is its own mirror image about x = xm (fully wetted body, no cavity). */
  function speeds(x,r,xm){
    const N=x.length,M=N-1,C=new Float64Array(N*N),A=new Float64Array(M*M),b=new Float64Array(M);influence(x,r,null,xm,C,null);
    for(let i=1;i<N;i++){for(let j=1;j<N;j++)A[(i-1)*M+j-1]=C[i*N+j]/r[i];b[i-1]=.5*r[i];}
    const q=new Float64Array(N);q.set(solveLinear(A,b,M),1);return q;
  }
  /* Free-surface problem for given wall nodes 0..iD (node 0 on the axis), cavity stations iD..M (M on the mirror plane) and
   * a starting shape. Unknowns: q_1..q_(iD-1), r_(iD+1)..r_M, qc. */
  function freeSurface(x,r,iD,xm,{q=null,qc=null,tol=2e-12,maxit=40}={}){
    const N=x.length,M=N-1,C=new Float64Array(N*N),D=new Float64Array(N*N),J=new Float64Array(M*M),f=new Float64Array(M);r=Float64Array.from(r);
    if(!q){                                                  // wall speeds and one cavity speed that best satisfy psi = 0 on the starting shape
      influence(x,r,null,xm,C,null);const cols=Array.from({length:iD},()=>new Float64Array(M)),b=new Float64Array(M);
      for(let i=1;i<N;i++){const s=1/r[i];b[i-1]=.5*r[i];for(let j=1;j<iD;j++)cols[j-1][i-1]=C[i*N+j]*s;let c=0;for(let j=iD;j<N;j++)c+=C[i*N+j];cols[iD-1][i-1]=c*s;}
      const z=leastSquares(cols,b);q=new Float64Array(N);for(let j=1;j<iD;j++)q[j]=z[j-1];qc=z[iD-1];
    }
    q=Float64Array.from(q);
    const residual=()=>{for(let i=iD;i<N;i++)q[i]=qc;influence(x,r,q,xm,C,D);let big=0;for(let i=1;i<N;i++){let v=.5*r[i]*r[i];for(let j=1;j<N;j++)v-=C[i*N+j]*q[j];f[i-1]=v/r[i];big=Math.max(big,Math.abs(f[i-1]));}return big;};
    let res=residual(),steps=0;
    for(;steps<maxit&&res>tol;steps++){
      for(let i=1;i<N;i++){
        const o=(i-1)*M,s=1/r[i];let c=0;for(let j=iD;j<N;j++)c-=C[i*N+j];
        for(let j=1;j<iD;j++)J[o+j-1]=-C[i*N+j]*s;for(let j=iD+1;j<N;j++)J[o+j-2]=((i===j?r[i]:0)-D[i*N+j])*s;J[o+M-1]=c*s;
      }
      const z=solveLinear(J,f.map(v=>-v),M),q0=q.slice(),r0=r.slice(),c0=qc,before=res;let step=Math.min(1,.2/Math.max(Math.abs(z[M-1]),1e-300)),ok=false;
      for(let j=iD+1;j<N;j++)step=Math.min(step,.25*r[j]/Math.max(Math.abs(z[j-2]),1e-300));
      for(let k=0;k<12&&!ok;k++){for(let j=1;j<iD;j++)q[j]=q0[j]+step*z[j-1];for(let j=iD+1;j<N;j++)r[j]=r0[j]+step*z[j-2];qc=c0+step*z[M-1];res=residual();ok=Number.isFinite(res)&&(res<before*(1-1e-3*step)||steps<4&&res<2*before);if(!ok)step*=.5;}
      if(!ok){q=q0;r=r0;qc=c0;res=residual();break;}
    }
    if(!(res<1e-9))fail('The shape of the cavity did not converge (residual '+res.toExponential(1)+').');
    for(let i=iD;i<N;i++)q[i]=qc;return {x,r,q,qc,iD,xm,sigma:qc*qc-1,residual:res,steps};
  }

  // ------------------------------------------------------------------ body and mesh
  /* Meridian x = -a cos t, r = sin t, t = 0 at the front; a = length/diameter. Arc length from the front by Gauss integration. */
  function spheroid(a){
    const K=720,g=gauss(4),S=new Float64Array(K+1),speed=t=>Math.hypot(a*Math.sin(t),Math.cos(t)),arc=(p,e)=>{let s=0;for(let k=0;k<4;k++)s+=g.w[k]*speed(p+(e-p)*g.t[k]);return s*(e-p);};
    for(let k=0;k<K;k++)S[k+1]=S[k]+arc(Math.PI*k/K,Math.PI*(k+1)/K);
    const T=Float64Array.from({length:K+1},(_,k)=>Math.PI*k/K),cell=t=>Math.min(K-1,Math.max(0,Math.floor(t*K/Math.PI))),length=t=>S[cell(t)]+arc(T[cell(t)],t);
    const e2=1-1/(a*a),e=Math.sqrt(e2),Lx=a-1<1e-6?1/3:(1-e2)*(Math.atanh(e)-e)/(e2*e),top=1/(1-Lx);
    return {a,length,angle:s=>{let t=interp(s,S,T);for(let k=0;k<3;k++)t-=(length(t)-s)/speed(t);return t;},x:t=>-a*Math.cos(t),r:t=>Math.sin(t),slope:t=>Math.cos(t)/(a*Math.sin(t)),
      radius:x=>Math.sqrt(Math.max(0,1-(x/a)**2)),wetCp:x=>{const c=-x/a,s2=Math.max(0,1-c*c);return 1-top*top*s2/(s2+c*c/(a*a));},inceptionSigma:top*top-1};     // wetCp: exact fully wetted flow
  }
  /* Nodes on [0,l]; local size min(hmax, hA + growth x, hB + growth (l - x))/m. */
  function stations(l,hA,hB,hmax,growth,m,cells=0){
    const K=2400,X=new Float64Array(K+1),I=new Float64Array(K+1),half=K/2,ea=Math.log1p(.5*l/hA)/half,eb=Math.log1p(.5*l/hB)/half,size=x=>Math.min(hmax,hA+growth*x,hB+growth*(l-x));
    for(let k=0;k<=half;k++){X[k]=hA*Math.expm1(k*ea);X[K-k]=l-hB*Math.expm1(k*eb);}X[half]=.5*l;X[K]=l;
    for(let k=1;k<=K;k++)I[k]=I[k-1]+.5*(1/size(X[k])+1/size(X[k-1]))*(X[k]-X[k-1]);
    const n=cells||Math.max(6,Math.ceil(m*I[K])),out=new Float64Array(n+1);for(let i=1;i<n;i++)out[i]=interp(I[K]*i/n,I,X);out[n]=l;return out;
  }
  /* ln(q/qc) = a1 d^.5 + a3 d^1.5 + a5 d^2.5 at the distance d ahead of the detachment point. a1 = 0 is smooth detachment. */
  function detachment(p,share=.15){
    const {x,r,q,iD,qc}=p,d=[];let s=0;for(let i=iD;i>0;i--){s+=Math.hypot(x[i]-x[i-1],r[i]-r[i-1]);d.push(s);}
    let k=0;while(k<d.length-1&&d[k]<share*s)k++;k=Math.min(d.length-1,Math.max(6,k));const R=d[k-1],b=Float64Array.from({length:k},(_,i)=>{const v=q[iD-1-i];if(!(v>0))fail('The flow reverses ahead of the detachment point.');return Math.log(v/qc);});
    return leastSquares([.5,1.5,2.5].map(e=>Float64Array.from({length:k},(_,i)=>(d[i]/R)**e)),b)[0]/Math.sqrt(R);
  }
  /* Cavity for a given detachment parameter t and mirror plane xm. guess: a neighbouring solution; cells: fixed panel numbers. */
  function cavity(body,t,xm,{m=1,guess=null,cells=null,hD=.006,hw=.05,growth=.1,hc=.016}={}){
    const xD=body.x(t),rD=body.r(t),l=xm-xD;if(!(t>.1&&t<Math.PI-.2&&l>.05))fail('The search left the range of the model.');
    const sD=body.length(t),h0=Math.min(hD,.02*sD),hl=Math.max(.03,hc*l*Math.min(1,(20/l)**.45)),ws=stations(sD,Math.min(hw,.12/body.a),h0,hw,growth,m,cells&&cells[0]),cs=stations(l,h0,hl,hl,growth,m,cells&&cells[1]),iD=ws.length-1,N=iD+cs.length,x=new Float64Array(N),r=new Float64Array(N);
    ws.forEach((s,i)=>{const v=i===iD?t:body.angle(s);x[i]=body.x(v);r[i]=i?body.r(v):0;});
    const slope=Math.max(.02,body.slope(t)),top=Math.min(.45*rD+.12*l,.5*slope*l+.05),e=Math.max(2,slope*l/top);
    for(let i=1;i<cs.length;i++){const u=cs[i]/l;x[iD+i]=i===cs.length-1?xm:xD+cs[i];r[iD+i]=rD+(guess?interp(u,guess.u,guess.h):top*(1-(1-u)**e));}
    let start={};if(guess){const q=new Float64Array(N);for(let i=1;i<iD;i++)q[i]=interp(ws[i]/sD,guess.v,guess.w);start={q,qc:guess.qc};}
    const p=freeSurface(x,r,iD,xm,start);return Object.assign(p,{body,t,xD,rD,l,m,cells:[iD,cs.length-1],xE:2*xm-xD,guess:{u:cs.map(s=>s/l),h:p.r.slice(iD).map(v=>v-rD),v:ws.map(s=>s/sD),w:p.q.slice(0,iD+1),qc:p.qc}});
  }
  /* Small quasi-Newton search (Broyden); run(z) gives {p,f}, limit(z) the largest step. */
  function broyden(run,z,dz,tol,limit,slope=null,maxit=30){
    let {p,f}=run(z);const k=z.length,J=new Float64Array(k*k);
    if(slope&&k===1)J[0]=slope;else for(let j=0;j<k;j++){const y=z.slice();y[j]+=dz[j];const e=run(y).f;for(let i=0;i<k;i++)J[i*k+j]=(e[i]-f[i])/dz[j];}
    for(let it=0;it<maxit;it++){
      if(f.every(v=>Math.abs(v)<tol)){if(k===1)p.guess.slope=J[0];return p;}
      let s=Array.from(solveLinear(J.slice(),Float64Array.from(f,v=>-v),k)),next=null;const top=limit(z),cut=Math.min(1,...s.map((v,i)=>top[i]/Math.max(Math.abs(v),1e-300)));s=s.map(v=>v*cut);
      for(let n=0;n<6&&!next;n++){try{next=run(z.map((v,i)=>v+s[i]));}catch(e){if(e.code!=='NO_SOLUTION')throw e;s=s.map(v=>.5*v);}}
      if(!next)fail('The search for the detachment point found no solvable neighbour.');
      const ss=s.reduce((a,v)=>a+v*v,0);for(let i=0;i<k;i++){let v=next.f[i]-f[i];for(let j=0;j<k;j++)v-=J[i*k+j]*s[j];for(let j=0;j<k;j++)J[i*k+j]+=v*s[j]/ss;}
      z=z.map((v,i)=>v+s[i]);({p,f}=next);
    }
    return fail('The search for the detachment point did not converge.');
  }
  /* Smooth detachment for a given mirror plane xm, or for a given cavitation number. */
  function smooth(body,{t,xm,sigma=null,m=1,guess=null,tol=1e-9,share=.15,...rest}){
    let last=guess,cells=null;
    const run=z=>{const p=cavity(body,z[0],sigma===null?xm:z[1],{m,guess:last,cells,...rest});last=p.guess;cells=cells||p.cells;const f=[detachment(p,share)];if(sigma!==null)f.push(p.sigma-sigma);return {p,f};};
    return sigma===null?broyden(run,[t],[.01],tol,()=>[.12],guess&&guess.slope):broyden(run,[t,xm],[.01,.02*(xm-body.x(t))],tol,z=>[.12,.25*(z[1]-body.x(z[0]))]);
  }

  // ------------------------------------------------------------------ results and checks
  /* Axial speed on the mirror plane at the radius R > maximum cavity radius. */
  function planeSpeed(p,R){
    const {x,r,q,xm}=p,M=x.length-1;let s=0;
    for(let j=0;j<M;j++){
      const dx=x[j+1]-x[j],dr=r[j+1]-r[j],L=Math.hypot(dx,dr),e1=(xm-x[j])**2+(R-r[j])**2,e2=(xm-x[j+1])**2+(R-r[j+1])**2,near=Math.min(e1,e2)<9*L*L,rule=near?CLOSE:MID;
      for(let g=0;g<rule.n;g++){const t=near&&e2<e1?1-rule.t[g]:rule.t[g];ring(xm-x[j]-t*dx,R,r[j]+t*dr);s+=2*rule.w[g]*L*(q[j]+(q[j+1]-q[j])*t)*V[1];}
    }
    return 1-s/R;
  }
  const PLANE=gauss(20);
  function report(p){
    const {body,x,r,q,qc,iD,xm,xD,xE,sigma}=p,N=x.length,g=FAR,a=body.a;let CD=0,vol=0,wet=0,margin=Infinity,marginX=0,gap=Infinity,gapX=null,loss=0;
    for(let i=0;i<iD;i++){
      for(let k=0;k<3;k++){const t=g.t[k],v=q[i]+(q[i+1]-q[i])*t;CD+=2*g.w[k]*(qc*qc-v*v)*(r[i]+(r[i+1]-r[i])*t)*(r[i+1]-r[i]);}
      wet+=Math.PI*(r[i]+r[i+1])*Math.hypot(x[i+1]-x[i],r[i+1]-r[i]);const c=qc*qc-q[i]*q[i];if(c<margin){margin=c;marginX=x[i];}
    }
    for(let i=iD;i<N-1;i++)vol+=2*Math.PI*(x[i+1]-x[i])*(r[i]*r[i]+r[i]*r[i+1]+r[i+1]*r[i+1])/3;
    const hidden=(u,v)=>Math.PI*((v-u)-(v**3-u**3)/(3*a*a)),rear=Math.min(a,xE),solid=[];let area=0;
    for(let i=iD+1;i<N;i++)for(const v of i<N-1?[x[i],2*xm-x[i]]:[x[i]])if(v<rear){const d=r[i]-body.radius(v);if(d<gap){gap=d;gapX=v;}}
    // Momentum balance of the liquid between infinity and the mirror plane: C_D = sigma rm^2 - 2 int (u - 1)^2 r dr. Independent of the wall pressures.
    const rm=r[N-1];for(let k=0;k<PLANE.n;k++){const s=PLANE.t[k],R=rm/(1-s),u=planeSpeed(p,R)-1;loss+=2*PLANE.w[k]*u*u*R*rm/(1-s)**2;}
    return {sigma,cavitySpeed:qc,detachmentAngle:p.t*180/Math.PI,detachmentX:xD,detachmentRadius:p.rD,endX:xE,middleX:xm,length:xE-xD,maximumRadius:rm,volume:vol-hidden(xD,rear),wettedArea:wet,dragCoefficient:CD,
      momentumDrag:sigma*rm*rm-loss,minimumMargin:margin,minimumMarginX:marginX,minimumGap:gap,minimumGapX:gapX,smoothness:detachment(p),residual:p.residual,panels:2*(N-1),wallPanels:iD};
  }
  /* The checks every shown cavity has to pass. */
  function judge(v,body,drag=.005){
    const failed=[];
    if(!(v.minimumMargin>=0))failed.push('the pressure on the wetted wall falls below vapour pressure');
    if(!(v.minimumGap>=-1e-9))failed.push('the cavity cuts the body');
    if(!(Math.abs(v.momentumDrag-v.dragCoefficient)<=drag*v.dragCoefficient))failed.push(`the drag differs from the momentum balance by more than ${100*drag} %`);
    if(!(v.endX>=body.a))failed.push('the cavity ends on the body');
    return failed;
  }
  /* From a cavity of moderate length to the wanted cavitation number, in steps of the length. */
  function approach(body,sigma){
    let p=firstCavity(body),power=1.1;
    for(let k=0;k<60;k++){
      const e=Math.log(p.sigma/sigma);if(Math.abs(e)<.05)return p;
      if(e<0&&p.xE<body.a)throw Object.assign(new Stop('','CLOSES_ON_BODY'),{near:p});
      let step=Math.max(-.35,Math.min(.5,e*power)),n=null;
      for(let i=0;i<6&&!n;i++){try{n=smooth(body,{t:p.t,xm:p.xD+p.l*Math.exp(step),guess:p.guess,tol:1e-5});}catch(err){if(err.code!=='NO_SOLUTION')throw err;step*=.5;}}
      if(!n)fail('The step to the next cavity length failed.');
      const change=Math.log(p.sigma/n.sigma);if(change*step>0)power=Math.max(.3,Math.min(6,step/change));p=n;
    }
    return fail('The wanted cavitation number was not reached.');
  }
  /* The shortest cavity that ends behind the body: it has the largest cavitation number of this model. p: a solution to start from. */
  function shortest(body,p){
    for(let k=0;k<40;k++){if(Math.abs(p.xE-body.a)<1e-5*body.a)return p;const l=.5*(body.a-p.xD);p=smooth(body,{t:p.t,xm:p.xD+Math.max(l,.65*p.l),guess:p.guess,tol:1e-6});}
    return fail('The shortest cavity was not found.');
  }
  function firstCavity(body){
    for(const [deg,xm] of [[60,3],[52,3],[45,3],[60,body.a],[50,body.a],[40,1.5*body.a]]){try{return smooth(body,{t:deg*Math.PI/180,xm,tol:1e-5});}catch(e){if(e.code!=='NO_SOLUTION')throw e;}}
    return fail('No starting cavity was found for this body.');
  }
  /* Unit problem: a = length/diameter, sigma = cavitation number. */
  function solveUnit({ratio:a,sigma,maxSeconds=120,fine=2}){
    const started=Date.now(),out=(status,code,message,more={})=>({version:VERSION,status,code,message,ratio:a,sigma,seconds:(Date.now()-started)/1000,...more});
    if(!(a>=1&&a<=MAX_RATIO))return out('refused','BODY_RANGE',`This cavity solver takes bodies with a length of 1 to ${MAX_RATIO} diameters.`);
    if(!(sigma>=MIN_SIGMA))return out('refused','SIGMA_RANGE',`This cavity solver was tested for σ of ${MIN_SIGMA} and more.`);
    const body=spheroid(a);
    if(sigma>=body.inceptionSigma)return out('no-cavity','WETTED',`No cavity: in fully wetted flow the lowest pressure of this body is above vapour pressure for σ above ${body.inceptionSigma.toPrecision(4)}.`,{inceptionSigma:body.inceptionSigma});
    deadline=started+1000*maxSeconds;
    try{
      const near=approach(body,sigma),coarse=smooth(body,{t:near.t,xm:near.xm,sigma,guess:near.guess}),first=report(coarse);
      if(coarse.xE<a)throw Object.assign(new Stop('','CLOSES_ON_BODY'),{near:coarse});
      const p=smooth(body,{t:coarse.t,xm:coarse.xm,sigma,m:fine,guess:coarse.guess}),v=report(p),failed=[...judge(first,body,.02).map(s=>s+' (standard mesh)'),...judge(v,body)];
      const change={};for(const k of ['length','maximumRadius','volume','dragCoefficient'])change[k]=v[k]/first[k]-1;change.detachmentAngle=v.detachmentAngle-first.detachmentAngle;
      if(Math.max(Math.abs(change.length),Math.abs(change.volume),Math.abs(change.dragCoefficient))>.02)failed.push('the result changes by more than 2 % on the finer mesh');
      const result={body:{ratio:a,inceptionSigma:body.inceptionSigma},values:v,standardMesh:first,meshChange:change,contour:{x:Array.from(p.x),r:Array.from(p.r),q:Array.from(p.q),detachment:p.iD}};
      return failed.length?out('unresolved','CHECK_FAILED','A cavity was calculated but it fails a check: '+failed.join('; ')+'.',result):out('solved','OK','',result);
    }catch(e){
      if(!(e instanceof Stop))throw e;
      if(e.code==='TIME_LIMIT')return out('unresolved',e.code,'The time limit was reached before the checks were complete.');
      if(e.code!=='CLOSES_ON_BODY')return out('unresolved',e.code,'No cavity was found that passes the checks. '+e.message);
      let limit=null;try{deadline=Date.now()+20000;limit=shortest(body,e.near).sigma;}catch(x){if(!(x instanceof Stop))throw x;}
      return out('unresolved',e.code,'At this σ the cavity would end on the body. '+(limit?`This model needs a cavity that ends behind the body, for this shape σ below ${limit.toPrecision(3)}. `:'This model needs a cavity that ends behind the body. ')+'A cavity that closes on the wall is not modelled. This does not mean that there is no cavity.',{limitSigma:limit,inceptionSigma:body.inceptionSigma});
    }finally{deadline=Infinity;}
  }
  /* Cp at some 40 stations of the wetted wall. */
  function wall(p){
    const x=[],cp=[];let s=0,last=-1;for(let i=0;i<=p.iD;i++){if(i)s+=Math.hypot(p.x[i]-p.x[i-1],p.r[i]-p.r[i-1]);if(i===p.iD||s-last>=.03){x.push(p.x[i]);cp.push(1-p.q[i]**2);last=s;}}
    return {x,cp};
  }
  /* Cavities of one body from the shortest that ends behind it to about a tenth of that cavitation number, on the standard mesh. */
  function sweep({ratio:a,points=26,lowest=.09,maxSeconds=90}){
    if(!(a>=1&&a<=MAX_RATIO))fail(`This cavity solver takes bodies with a length of 1 to ${MAX_RATIO} diameters.`,'BODY_RANGE');
    deadline=Date.now()+1000*maxSeconds;
    try{
      const body=spheroid(a),rows=[];let p=shortest(body,firstCavity(body));const end=Math.max(MIN_SIGMA,lowest*p.sigma);
      for(let k=0;k<4*points;k++){
        const v=report(p);if(!judge({...v,endX:Math.max(v.endX,a)},body,.02).length)rows.push({...v,wall:wall(p)});if(p.sigma<=end)break;
        p=smooth(body,{t:p.t,xm:p.xD+p.l*Math.exp(1.15*Math.log(1/lowest)/(points-1)),guess:p.guess,tol:1e-6});
      }
      return {version:VERSION,ratio:a,rows:rows.map(({sigma,length,maximumRadius,volume,dragCoefficient,detachmentX,detachmentAngle,endX,wall})=>({sigma,length,maximumRadius,volume,dragCoefficient,detachmentX,detachmentAngle,endX,wall}))};
    }finally{deadline=Infinity;}
  }
  /* Case of the page: dimensions in m, pressures in Pa. The result has the fields of the fully wetted solver and `cavity`. */
  function solve(o,options={}){
    const R=o.radius,a=o.geometry==='sphere'?1:o.length/(2*R),dynamic=.5*o.density*o.speed**2,sigma=(o.ambientPressure-o.vapourPressure)/dynamic,u=solveUnit({ratio:a,sigma,...options});
    const inputs={geometry:o.geometry,radius:R,length:2*a*R,speed:o.speed,density:o.density,ambientPressure:o.ambientPressure,vapourPressure:o.vapourPressure,cavityMode:'developed',yawDeg:0,incidenceDeg:0},base={version:VERSION,model:'Axisymmetric free-surface BEM with a developed cavity',status:u.status,code:u.code,message:u.message,geometry:o.geometry,inputs,cavitationNumber:sigma,seconds:u.seconds,limitSigma:u.limitSigma??null};
    if(u.status!=='solved')return base;
    const body=spheroid(a),{contour:c,values:v,standardMesh,meshChange}=u,iD=c.detachment,nodes=[],surface=[],keep=[0];let s=0;const S=c.x.map((x,i)=>i?s+=Math.hypot(x-c.x[i-1],c.r[i]-c.r[i-1]):0),t=v.detachmentAngle*Math.PI/180;
    for(let i=1;i<iD;i++)if(S[i]-S[keep[keep.length-1]]>=.02&&S[iD]-S[i]>=.012)keep.push(i);keep.push(iD);
    for(const i of keep)nodes.push({x:c.x[i],r:c.r[i]});const rear=Math.max(12,Math.round((Math.PI-t)/.07));for(let k=1;k<=rear;k++){const z=t+(Math.PI-t)*k/rear;nodes.push({x:body.x(z),r:k===rear?0:body.r(z)});}
    for(let i=0;i<nodes.length-1;i++){
      const inCavity=i>=keep.length-1,x=.5*(nodes[i].x+nodes[i+1].x),r=.5*(nodes[i].r+nodes[i+1].r),q=inCavity?v.cavitySpeed:interp(.5*(S[keep[i]]+S[keep[i+1]]),S,c.q),cp=inCavity?-sigma:1-q*q;
      surface.push({x:x*R,r:r*R,cp,tangentVelocityRatio:q,pressure:o.ambientPressure+cp*dynamic,referenceCp:body.wetCp(x),inCavity});
    }
    const N=c.x.length,front=c.x.map((x,i)=>({x,r:c.r[i]})),half=front.slice(iD),mirror=p=>({x:2*v.middleX-p.x,r:p.r}),scale=p=>({x:p.x*R,r:p.r*R}),bodyVolume=4*Math.PI*a/3;
    let bodyArea=0;for(let i=0;i<nodes.length-1;i++)bodyArea+=Math.PI*(nodes[i].r+nodes[i+1].r)*Math.hypot(nodes[i+1].x-nodes[i].x,nodes[i+1].r-nodes[i].r);
    return {...base,nodes:nodes.map(scale),surface,
      inception:{cavitationNumber:sigma,sampledMinimumCp:-sigma,sampledInceptionSigma:body.inceptionSigma,pressureBelowVapour:false,interpretation:'Steady potential flow with a developed cavity at vapour pressure.'},
      cavity:{shape:[...half,...half.slice(0,-1).reverse().map(mirror)].map(scale),closure:front.slice(0,iD+1).reverse().map(mirror).map(scale),detachmentX:v.detachmentX*R,detachmentRadius:v.detachmentRadius*R,detachmentAngle:o.geometry==='sphere'?v.detachmentAngle:null,endX:v.endX*R,length:v.length*R,behindBody:(v.endX-a)*R,maximumRadius:v.maximumRadius*R,maximumRadiusX:v.middleX*R,volume:v.volume*R**3,volumeRatio:v.volume/bodyVolume,dragCoefficient:v.dragCoefficient,dragForce:v.dragCoefficient*dynamic*Math.PI*R*R,surfaceSpeed:v.cavitySpeed*o.speed,wettedShare:v.wettedArea/bodyArea},
      diagnostics:{meridionalPanels:v.panels,wallPanels:v.wallPanels,residual:v.residual,minimumCpPlusSigma:v.minimumMargin,minimumGap:v.minimumGap*R,momentumDifference:v.momentumDrag/v.dragCoefficient-1,standardPanels:standardMesh.panels,meshChange,seconds:u.seconds}};
  }
  return {VERSION,MAX_RATIO,MIN_SIGMA,solve,solveUnit,sweep,_parts:{gauss,ring,V,influence,solveLinear,speeds,freeSurface,spheroid,stations,detachment,cavity,smooth,report,judge,approach,shortest,firstCavity,planeSpeed,interp,leastSquares}};
});
