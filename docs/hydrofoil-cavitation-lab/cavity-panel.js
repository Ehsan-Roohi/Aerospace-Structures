/* Steady cavity panel method for NACA four-digit sections (wetted, partial cavity, supercavity).
 *
 * Linear-strength vortex panels with the stream-function boundary condition on ONE closed contour:
 * the wetted wall plus the cavity surface. Flow tangency on wall and cavity, the prescribed cavity
 * speed, smooth (Brillouin-Villat) detachment and cavity closure are solved together by Newton's
 * method for a GIVEN cavitation number. Cavity length, shape and detachment are results, and the
 * regime is found, not prescribed.
 *
 * Conventions: chord 1, free stream 1 at angle alpha. The contour runs counter-clockwise
 * (rear, upper side, nose, lower side, rear) and gamma is the fluid speed along it, so gamma = -q
 * on the upper and +q on the lower side. s is arclength from the start of the mean line (0,0), positive
 * on the upper side. A cavity on the lower side is computed as an upper-side cavity of the mirror image.
 * Where the liquid on the lower side then falls below vapour pressure, a second cavity is added there. It is
 * either part of a supercavity with both sides detached, or a pocket: a partial cavity with its own end.
 *
 * Admission: Cp + sigma >= 0 on every wetted node and a non-negative cavity-to-section gap at every
 * cavity node and at the trailing edge, with a floating-point roundoff allowance only. Nothing is clipped or shifted.
 * Scope: inviscid, steady, two-dimensional. No shedding, no re-entrant jet, no experimental
 * accuracy qualification. Reference implementation: validation/cavity-panel/cavpanel.py.
 */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.CavityPanel=Object.freeze(api);
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const VERSION='0.3.1',Q=1/(2*Math.PI),RAD=Math.PI/180;
  const SCOPE='Steady inviscid 2-D free-streamline solution with an algebraic closure. No viscosity, cloud shedding, re-entrant jet, erosion or experimental accuracy qualification.';
  // Between these length/chord limits experiments show an oscillating cavity (Brennen 1995, section 8.8).
  const UNSTEADY=[.75,4/3];
  const fail=(message,code='NO_SOLUTION')=>{const e=new Error(message);e.code=code;throw e;};
  // Failures of one numerical attempt may be retried or reported; budget and cancellation may not.
  const isAttempt=e=>['NO_SOLUTION','AT_NOSE','GIVEN_UP'].includes(e.code);
  const atNose=()=>fail('the detachment point runs to the tip of the nose','AT_NOSE');
  let guard=()=>{},used=0,allowed=Infinity;
  /* Gives an attempt at most n evaluations of the flow: a search that needs more is not converging. */
  const within=(n,f)=>{const keep=allowed;allowed=Math.min(keep,used+n);try{return f();}finally{allowed=keep;}};
  /* The same for one Newton solve inside a search: the search goes on with a smaller step. */
  const capped=(n,f)=>{try{return within(n,f);}catch(e){if(e.code==='GIVEN_UP'&&used<allowed)fail('Newton needs too many steps');throw e;}};

  // ------------------------------------------------------------------ small numerical tools
  function linspace(a,b,n){const r=new Float64Array(n),d=(b-a)/(n-1);for(let i=0;i<n;i++)r[i]=a+i*d;r[n-1]=b;return r;}
  function interp(x,xp,fp){
    const n=xp.length;if(x<=xp[0])return fp[0];if(x>=xp[n-1])return fp[n-1];
    let lo=0,hi=n-1;while(hi-lo>1){const k=(lo+hi)>>1;if(xp[k]<=x)lo=k;else hi=k;}
    return fp[lo]+(fp[hi]-fp[lo])*(x-xp[lo])/(xp[hi]-xp[lo]);
  }
  const reversed=a=>a.slice().reverse();
  // Dense LU with partial pivoting; A (row-major n x n) and b are overwritten.
  function solveLinear(A,b,n){
    for(let k=0;k<n;k++){
      let p=k,big=Math.abs(A[k*n+k]);
      for(let i=k+1;i<n;i++){const v=Math.abs(A[i*n+k]);if(v>big){big=v;p=i;}}
      if(!(big>0)||!Number.isFinite(big))fail('Singular linear system');
      const rk=k*n;
      if(p!==k){const rp=p*n;for(let j=k;j<n;j++){const v=A[rk+j];A[rk+j]=A[rp+j];A[rp+j]=v;}const v=b[k];b[k]=b[p];b[p]=v;}
      const d=1/A[rk+k];
      for(let i=k+1;i<n;i++){
        const ri=i*n,f=A[ri+k]*d;if(f===0)continue;
        for(let j=k+1;j<n;j++)A[ri+j]-=f*A[rk+j];
        b[i]-=f*b[k];
      }
    }
    for(let i=n-1;i>=0;i--){const ri=i*n;let s=b[i];for(let j=i+1;j<n;j++)s-=A[ri+j]*b[j];b[i]=s/A[ri+i];}
    return b;
  }
  // Least squares by Householder QR; columns and b are overwritten.
  function leastSquares(cols,b){
    const m=b.length,n=cols.length,R=new Float64Array(n);
    for(let k=0;k<n;k++){
      const c=cols[k];let s=0;for(let i=k;i<m;i++)s+=c[i]*c[i];
      s=Math.sqrt(s);if(!(s>0))fail('Rank-deficient least squares');
      if(c[k]>0)s=-s;R[k]=s;c[k]-=s;
      const h=-s*c[k];
      for(let j=k+1;j<=n;j++){const t=j<n?cols[j]:b;let v=0;for(let i=k;i<m;i++)v+=c[i]*t[i];v/=h;for(let i=k;i<m;i++)t[i]-=v*c[i];}
    }
    const z=new Float64Array(n);
    for(let k=n-1;k>=0;k--){let s=b[k];for(let j=k+1;j<n;j++)s-=cols[j][k]*z[j];z[k]=s/R[k];}
    return z;
  }

  // ------------------------------------------------------------------ section
  const GX=[.2386191860831969,.6612093864662645,.9324695142031521],GW=[.4679139345726910,.3607615730481386,.1713244923791704];
  /* NACA four-digit section with closed trailing edge. The station x = p^2 on the mean line is smooth at the
   * nose; the half thickness is laid off normal to the mean line. camber < 0 gives the mirror image. The
   * curvature of the mean line jumps at x = position, and so does that of the wall. */
  function naca4(t,camber=0,position=.4){
    const a=[.2969,-.1260,-.3516,.2843,-.1036].map(v=>5*t*v),K=400,jump=Math.sqrt(position);
    const half=p=>{const x=p*p;return p*a[0]+x*(a[1]+x*(a[2]+x*(a[3]+x*a[4])));};
    const slope=p=>{const x=p*p;return a[0]+p*(2*a[1]+x*(4*a[2]+x*(6*a[3]+x*8*a[4])));};
    const second=p=>{const x=p*p;return 2*a[1]+x*(12*a[2]+x*(30*a[3]+x*56*a[4]));};
    const mean=x=>{const d=x<position?position**2:(1-position)**2,e=x<position?0:1-2*position;return [camber*(e+(2*position-x)*x)/d,2*camber*(position-x)/d,-2*camber/d];};
    /* [x, y, x', y', x'', y''] with respect to p on the upper (side = 1) or lower (side = -1) surface. */
    const at=(p,side)=>{
      const h=p===1?0:half(p),h1=slope(p),h2=second(p);
      if(!camber)return [p*p,side*h,2*p,side*h1,2,side*h2];
      const [y,z,z1]=mean(p*p),q=1+z*z,c=1/Math.sqrt(q),s=z*c,u=z1/q*2*p,v=z1/q*2-2*z*z1*z1/(q*q)*4*p*p;    // mean line, its direction and turning rates
      return [p*p-side*h*s,y+side*h*c,2*p-side*(h1*s+h*c*u),2*p*z+side*(h1*c-h*s*u),2-side*(h2*s+2*h1*c*u-h*s*u*u+h*c*v),4*p*p*z1+2*z+side*(h2*c-2*h1*s*u-h*c*u*u-h*s*v)];
    };
    const surface=side=>{
      const speed=p=>{const [,,u,v]=at(p,side);return Math.sqrt(u*u+v*v);};
      const gauss=(p0,p1)=>{const c=.5*(p0+p1),h=.5*(p1-p0);let s=0;for(let k=0;k<3;k++)s+=GW[k]*(speed(c+h*GX[k])+speed(c-h*GX[k]));return s*h;};
      const arc=(p0,p1)=>camber&&p0<jump&&p1>jump?gauss(p0,jump)+gauss(jump,p1):gauss(p0,p1);
      const S=new Float64Array(K+1);for(let k=0;k<K;k++)S[k+1]=S[k]+arc(k/K,(k+1)/K);
      /* Forward-most point: with camber it leaves p = 0 for the side towards which the section curves. */
      let tip=0;if(side*camber>0){tip=a[0]*Math.sin(Math.atan(mean(0)[1]))*side*.5;for(let k=0;k<20;k++){const w=at(tip,side);tip-=w[2]/w[4];}}
      const param=s=>{                                       // p at distance s >= 0 along this side
        if(s<=0)return 0;if(s>=S[K])return 1;
        let lo=0,hi=K;while(hi-lo>1){const k=(lo+hi)>>1;if(S[k]<=s)lo=k;else hi=k;}
        const p0=lo/K;let p=p0+(s-S[lo])/(S[hi]-S[lo])/K;
        for(let k=0;k<4;k++)p-=(S[lo]+arc(p0,p)-s)/speed(p);
        return p;
      };
      const length=p=>{const k=Math.min(K-1,Math.floor(p*K));return S[k]+arc(k/K,p);};
      const station=x=>{                                     // p at abscissa x behind the forward-most point
        x=Math.min(1,Math.max(at(tip,side)[0],x));if(!camber)return Math.sqrt(x);
        let lo=tip,hi=1,p=Math.min(1,Math.max(tip,Math.sqrt(Math.max(x,0))));
        for(let k=0;k<60;k++){
          const w=at(p,side),e=w[0]-x;if(e===0)break;if(e>0)hi=p;else lo=p;
          let q=p-e/w[2];if(!(q>=lo&&q<=hi))q=.5*(lo+hi);if(Math.abs(q-p)<1e-16)break;p=q;
        }
        return p;
      };
      return {speed,param,length,station,smax:S[K],tip};
    };
    const up=surface(1),low=camber?surface(-1):up,on=s=>s<0?[low.param(-s),-1,low]:[up.param(s),1,up];
    return {thickness:t,camber,position,nose:1.1019*t*t,smin:-low.smax,smax:up.smax,sTip:camber>0?up.length(up.tip):camber<0?-low.length(low.tip):0,area:sectionArea(p=>half(p),p=>Math.sqrt(1+mean(p*p)[1]**2)),
      noseAngle:Math.atan(mean(0)[1]),at:(p,side)=>at(p,side).slice(0,2),
      sUpper:x=>up.length(up.station(x)),sLower:x=>-low.length(low.station(x)),
      yUpper:x=>at(up.station(x),1)[1],yLower:x=>at(low.station(x),-1)[1],
      pos(s){const [p,side]=on(s);return at(p,side).slice(0,2);},
      tangent(s){const [p,side,f]=on(s),w=at(p,side),q=f.speed(p);return [side*w[2]/q,side*w[3]/q];},
      normal(s){const [tx,ty]=this.tangent(s);return [-ty,tx];},
      curvature(s){const [p,side,f]=on(s),w=at(p,side);return -side*(w[2]*w[5]-w[3]*w[4])/f.speed(p)**3;}};
  }
  /* Area between two curves laid off by the half thickness on both sides of the mean line. */
  function sectionArea(half,stretch){const K=400;let a=0;for(let k=0;k<K;k++){const c=(k+.5)/K,h=.5/K;for(let j=0;j<3;j++)for(const p of[c+h*GX[j],c-h*GX[j]])a+=GW[j]*h*half(p)*stretch(p)*4*p;}return a;}

  // ------------------------------------------------------------------ mesh
  /* Cell sizes at the nose and at a detachment point: fixed values, reduced for thin noses (radius
   * 1.1019 t^2) and for cavities that start very close to the nose. */
  const noseSize=(wall,h)=>Math.min(h,h/.01578*wall.nose);
  /* Nodes from s0 to s1 with local size min(hmax, h_k + growth*|s-s_k|)/m. 'fixed' keeps the number of
   * cells of a neighbouring case: a search then sees a smooth function instead of jumps of one cell. */
  function spaced(s0,s1,features,hmax,growth,m,fixed=0){
    const lo=Math.min(s0,s1),hi=Math.max(s0,s1),raw=new Float64Array(4001+3000*features.length);
    raw.set(linspace(lo,hi,4001));let c=4001;
    for(const [x,h]of features){                             // resolve the size function near every feature
      const a=Math.max(h*1e-3,1e-9),e=Math.log((hi-lo)/a)/1499;
      for(let k=0;k<1500;k++){const r=k===1499?hi-lo:a*Math.exp(k*e);raw[c++]=Math.min(hi,Math.max(lo,x+r));raw[c++]=Math.min(hi,Math.max(lo,x-r));}
    }
    raw.sort();let n=1;for(let k=1;k<raw.length;k++)if(raw[k]!==raw[n-1])raw[n++]=raw[k];
    const I=new Float64Array(n);let prev=0;
    for(let k=0;k<n;k++){
      let h=hmax;for(const [x,hk]of features)h=Math.min(h,hk+growth*Math.abs(raw[k]-x));
      const v=1/h;if(k)I[k]=I[k-1]+.5*(v+prev)*(raw[k]-raw[k-1]);prev=v;
    }
    const cells=Math.abs(fixed/(m*I[n-1])-1)<.2?fixed:Math.max(2,Math.ceil(m*I[n-1])),out=new Float64Array(cells+1);
    for(let i=0,k=0;i<=cells;i++){const v=I[n-1]*i/cells;while(k<n-2&&I[k+1]<=v)k++;out[i]=raw[k]+(raw[k+1]-raw[k])*(v-I[k])/(I[k+1]-I[k]);}
    out[0]=lo;out[cells]=hi;return s1>s0?out:out.reverse();
  }

  // ------------------------------------------------------------------ kernel
  /* psi(P_i) = psi_inf(P_i) + sum_j C_ij gamma_j for piecewise linear gamma, with C[i*N+j].
   * When Dx, Dy are given they receive the exact derivative of psi_i (taken AT node i, which moves
   * with the node) with respect to node k. A field point that coincides with a panel end sees only
   * the panel length. Coincidence is tested by position: first and last node are the same point. */
  function influence(x,y,g,rows,C,Dx,Dy){
    const N=x.length,n=N-1,T=new Float64Array(4*n);
    for(let j=0;j<n;j++){const ex=x[j+1]-x[j],ey=y[j+1]-y[j],L=Math.sqrt(ex*ex+ey*ey);T[4*j]=ex/L;T[4*j+1]=ey/L;T[4*j+2]=L;T[4*j+3]=Math.log(L);}
    C.fill(0);if(Dx){Dx.fill(0);Dy.fill(0);}
    for(let i=0;i<rows;i++){
      const r=i*N,px=x[i],py=y[i];let ox=0,oy=0,rx=px-x[0],ry=py-y[0],ra2=rx*rx+ry*ry,la=0,atA=Math.abs(rx)<1e-14&&Math.abs(ry)<1e-14;
      if(!atA)la=.5*Math.log(ra2);
      for(let j=0;j<n;j++){
        const tx=T[4*j],ty=T[4*j+1],L=T[4*j+2],qx=px-x[j+1],qy=py-y[j+1],rb2=qx*qx+qy*qy,atB=Math.abs(qx)<1e-14&&Math.abs(qy)<1e-14,lb=atB?0:.5*Math.log(rb2),k=r+j;
        if(atA||atB){
          const l=T[4*j+3],near=.5*L*l-.75*L,far=.5*L*l-.25*L;
          C[k]-=Q*(atA?near:far);C[k+1]-=Q*(atA?far:near);
          if(Dx){const n1=.5*l-.25,f1=.5*l+.25,FL=Q*(atA?g[j]*n1+g[j+1]*f1:g[j]*f1+g[j+1]*n1);Dx[k]+=FL*tx;Dy[k]+=FL*ty;Dx[k+1]-=FL*tx;Dy[k+1]-=FL*ty;}
        }else{
          const xi=rx*tx+ry*ty,eta=ry*tx-rx*ty,beta=Math.atan2(eta*L,ra2-xi*L),dl=la-lb;
          const I0=(L-xi)*lb+xi*la-L+eta*beta,I1=.5*(rb2*lb-ra2*la)-.25*(rb2-ra2)+xi*I0,w1=I1/L;
          C[k]-=Q*(I0-w1);C[k+1]-=Q*w1;
          if(Dx){
            const g0=g[j]*Q,dg=(g[j+1]-g[j])*Q/L;
            const Fx=g0*dl+dg*(xi*dl-L+eta*beta),Fy=g0*beta+dg*(xi*beta-eta*dl),FL=g0*lb+dg*(L*lb-w1),R=(Fx*eta-Fy*xi)/L;
            const bx=FL*tx-R*ty,by=FL*ty+R*tx,sx=Fx*tx-Fy*ty,sy=Fx*ty+Fy*tx;   // d/db and d/dP
            Dx[k]+=bx+sx;Dy[k]+=by+sy;Dx[k+1]-=bx;Dy[k+1]-=by;ox-=sx;oy-=sy;
          }
        }
        rx=qx;ry=qy;ra2=rb2;la=lb;atA=atB;
      }
      if(Dx){Dx[r+i]+=ox;Dy[r+i]+=oy;}
    }
    return C;
  }
  /* Fluid velocity at points that are not on the contour. */
  function velocity(P,x,y,g,alpha){
    const n=x.length-1,ca=Math.cos(alpha),sa=Math.sin(alpha);
    return P.map(([px,py])=>{
      let u=ca,v=sa;
      for(let j=0;j<n;j++){
        const ex=x[j+1]-x[j],ey=y[j+1]-y[j],L=Math.sqrt(ex*ex+ey*ey),tx=ex/L,ty=ey/L,rx=px-x[j],ry=py-y[j],xi=rx*tx+ry*ty,eta=ry*tx-rx*ty,ra2=rx*rx+ry*ry;
        const dl=.5*Math.log(ra2/((px-x[j+1])**2+(py-y[j+1])**2)),beta=Math.atan2(eta*L,ra2-xi*L),g0=g[j]*Q,dg=(g[j+1]-g[j])*Q/L;
        const Fx=g0*dl+dg*(xi*dl-L+eta*beta),Fy=g0*beta+dg*(xi*beta-eta*dl);
        u-=Fx*ty+Fy*tx;v+=Fx*tx-Fy*ty;
      }
      return [u,v];
    });
  }
  /* Stream function at a point, which may be a node of the contour: one row of influence() times gamma, plus the free stream. */
  function streamFunction(px,py,x,y,g,alpha){
    let v=py*Math.cos(alpha)-px*Math.sin(alpha);
    for(let j=0;j<x.length-1;j++){
      const ex=x[j+1]-x[j],ey=y[j+1]-y[j],L=Math.sqrt(ex*ex+ey*ey),tx=ex/L,ty=ey/L,rx=px-x[j],ry=py-y[j],qx=px-x[j+1],qy=py-y[j+1],atA=Math.abs(rx)<1e-14&&Math.abs(ry)<1e-14;
      if(atA||Math.abs(qx)<1e-14&&Math.abs(qy)<1e-14){const l=.5*L*Math.log(L),near=l-.75*L,far=l-.25*L;v-=Q*(atA?g[j]*near+g[j+1]*far:g[j]*far+g[j+1]*near);continue;}
      const xi=rx*tx+ry*ty,eta=ry*tx-rx*ty,ra2=rx*rx+ry*ry,rb2=qx*qx+qy*qy,la=.5*Math.log(ra2),lb=.5*Math.log(rb2);
      const I0=(L-xi)*lb+xi*la-L+eta*Math.atan2(eta*L,ra2-xi*L),w1=(.5*(rb2*lb-ra2*la)-.25*(rb2-ra2)+xi*I0)/L;v-=Q*(g[j]*(I0-w1)+g[j+1]*w1);
    }
    return v;
  }
  /* Forces of a nodal pressure-like quantity on an open polyline whose fluid side is on the right. */
  function forces(x,y,cp,from,to,alpha){
    let fx=0,fy=0;for(let i=from;i<to;i++){const p=.5*(cp(i)+cp(i+1));fx-=p*(y[i+1]-y[i]);fy+=p*(x[i+1]-x[i]);}
    const ca=Math.cos(alpha),sa=Math.sin(alpha);return {CL:fy*ca-fx*sa,CD:fx*ca+fy*sa};
  }

  // ------------------------------------------------------------------ fully wetted section
  function solveWetted(wall,alpha,m){
    const s=spaced(wall.smax,wall.smin,[[wall.smax,.004],[0,noseSize(wall,.0015)],[wall.smin,.004]],.02,.1,m),N=s.length,n=N-1,x=new Float64Array(N),y=new Float64Array(N);
    s.forEach((v,i)=>{[x[i],y[i]]=wall.pos(v);});x[n]=x[0];y[n]=y[0];
    const C=influence(x,y,null,n,new Float64Array(N*N)),M=N+1,A=new Float64Array(M*M),b=new Float64Array(M),ca=Math.cos(alpha),sa=Math.sin(alpha);
    for(let i=0;i<n;i++){for(let j=0;j<N;j++)A[i*M+j]=C[i*N+j];A[i*M+N]=-1;b[i]=x[i]*sa-y[i]*ca;}
    A[n*M]=A[n*M+n]=1;                                       // Kutta
    for(const [j,v]of[[0,1],[1,-2],[2,1],[n,-1],[n-1,2],[n-2,-1]])A[N*M+j]=v;   // regular mean speed at the trailing edge
    const g=solveLinear(A,b,M).slice(0,N),cp=g.map(v=>1-v*v);let k=0;for(let i=1;i<N;i++)if(cp[i]<cp[k])k=i;
    return {s,x,y,g,cp,cpMin:cp[k],sMin:s[k],xMin:x[k],nodes:n,...forces(x,y,i=>cp[i],0,n,alpha)};
  }

  // ------------------------------------------------------------------ Newton core
  /* Contour with fixed wall nodes, movable cavity nodes and prescribed-speed law gamma = qc*(G0 + A*G1)
   * at cavity and detachment nodes. ampFree: the recovery amplitude A is an unknown (partial cavity).
   * teWet: the coincident first/last node is a wetted trailing edge. */
  class Problem{
    constructor({x,y,alpha,wet,law,move,ampFree,teWet,A,qc,second=null}){
      const N=x.length;Object.assign(this,{x,y,alpha,N,n:N-1,wet,law,move,ampFree,teWet,A,qc,second,psi0:0,g:new Float64Array(N),history:[]});
      this.M=this.n+(teWet?2:0);
      if(wet.length+move.length+2+(ampFree?1:0)+(second?2:0)!==this.M)fail('the mesh does not fit the cavity');
      this.C=new Float64Array(N*N);this.Dx=new Float64Array(N*N);this.Dy=new Float64Array(N*N);
    }
    applyLaw(){for(const [i,g0,g1]of this.law)this.g[i]=this.qc*(g0+this.A*g1);const t=this.second;if(t)for(const [i,g0,g1]of t.law)this.g[i]=t.qc*(g0+t.A*g1);}
    /* Wall speeds that best satisfy tangency for the starting shape. */
    initialSpeeds(){
      this.applyLaw();const {N,n,x,y,g,C,wet}=this,given=this.second?[...this.law,...this.second.law]:this.law,m=n+(this.teWet?1:0),ca=Math.cos(this.alpha),sa=Math.sin(this.alpha);
      influence(x,y,null,n,C);
      const cols=Array.from(wet,j=>{const c=new Float64Array(m);for(let i=0;i<n;i++)c[i]=C[i*N+j];if(this.teWet&&(j===0||j===n))c[n]=1;return c;}),one=new Float64Array(m),b=new Float64Array(m);
      one.fill(-1,0,n);cols.push(one);
      for(let i=0;i<n;i++){let v=y[i]*ca-x[i]*sa;for(const [j]of given)v+=C[i*N+j]*g[j];b[i]=-v;}
      const z=leastSquares(cols,b);wet.forEach((j,k)=>{g[j]=z[k];});this.psi0=z[wet.length];
    }
    /* Residual; the influence matrix and its shape derivative are kept for the Jacobian. */
    residual(){
      this.applyLaw();const {N,n,x,y,g,C}=this,r=new Float64Array(this.M),ca=Math.cos(this.alpha),sa=Math.sin(this.alpha);
      influence(x,y,g,n,C,this.Dx,this.Dy);
      for(let i=0;i<n;i++){let v=y[i]*ca-x[i]*sa-this.psi0;for(let j=0,k=i*N;j<N;j++,k++)v+=C[k]*g[j];r[i]=v;}
      if(this.teWet){r[n]=g[0]+g[n];r[n+1]=(g[0]-2*g[1]+g[2])-(g[n]-2*g[n-1]+g[n-2]);}
      return r;
    }
    jacobian(){
      const {N,n,M,C,Dx,Dy,wet,move,law,second}=this,J=new Float64Array(M*M),gx=-Math.sin(this.alpha),gy=Math.cos(this.alpha),nw=wet.length,nm=move.length;
      for(let i=0;i<n;i++){
        const r=i*M,c=i*N;
        for(let k=0;k<nw;k++)J[r+k]=C[c+wet[k]];
        for(let k=0;k<nm;k++){const {nodes,dx,dy}=move[k];let v=0;for(const j of nodes)v+=Dx[c+j]*dx+Dy[c+j]*dy+(j===i?gx*dx+gy*dy:0);J[r+nw+k]=v;}
        let dq=0,da=0;for(const [j,g0,g1]of law){dq+=C[c+j]*(g0+this.A*g1);da+=C[c+j]*g1;}
        J[r+nw+nm]=dq;J[r+nw+nm+1]=-1;if(this.ampFree)J[r+nw+nm+2]=this.qc*da;
        if(second){const k=r+nw+nm+2+(this.ampFree?1:0);dq=0;da=0;for(const [j,g0,g1]of second.law){dq+=C[c+j]*(g0+second.A*g1);da+=C[c+j]*g1;}J[k]=dq;J[k+1]=second.qc*da;}
      }
      if(this.teWet){const at=new Map(Array.from(wet,(j,k)=>[j,k]));J[n*M+at.get(0)]=J[n*M+at.get(n)]=1;for(const [j,v]of[[0,1],[1,-2],[2,1],[n,-1],[n-1,2],[n-2,-1]])J[(n+1)*M+at.get(j)]+=v;}
      return J;
    }
    step(z,f){
      const {wet,move,g,x,y}=this,nw=wet.length,nm=move.length;
      wet.forEach((j,k)=>{g[j]+=f*z[k];});
      for(let k=0;k<nm;k++)for(const j of move[k].nodes){x[j]+=f*z[nw+k]*move[k].dx;y[j]+=f*z[nw+k]*move[k].dy;}
      this.qc+=f*z[nw+nm];this.psi0+=f*z[nw+nm+1];if(this.ampFree)this.A+=f*z[nw+nm+2];
      if(this.second){const k=nw+nm+2+(this.ampFree?1:0);this.second.qc+=f*z[k];this.second.A+=f*z[k+1];}
    }
    /* Damped Newton; dmax limits the cavity displacement per iteration. The first steps may raise the
     * residual; later ones must lower it, which stops the two sheets of the closed tail from trading
     * places for ever. A run without progress is given up early. */
    solve(tol=1e-11,maxit=60,dmax=.03){
      const nw=this.wet.length,nm=this.move.length,size=r=>r.reduce((a,v)=>Math.max(a,Math.abs(v)),0),norm=r=>Math.sqrt(r.reduce((a,v)=>a+v*v,0));
      let r=this.residual(),res=size(r);this.history=[res];
      for(let it=0;it<maxit&&!(res<tol);it++){
        guard();if(it>=20&&res>.3*Math.min(...this.history.slice(0,-8)))fail('Newton stopped making progress: residual '+res.toExponential(2));
        const z=solveLinear(this.jacobian(),r.map(v=>-v),this.M),late=it>=8;let f=1,big=0;
        for(let k=nw;k<nw+nm;k++)big=Math.max(big,Math.abs(z[k]));
        if(big>dmax)f=dmax/big;if(Math.abs(z[nw+nm])*f>.1)f=.1/Math.abs(z[nw+nm]);
        const pair=this.second,k2=nw+nm+2+(this.ampFree?1:0),keep2=pair&&[pair.qc,pair.A];if(pair&&Math.abs(z[k2])*f>.1)f=.1/Math.abs(z[k2]);
        const keep=[this.x.slice(),this.y.slice(),this.g.slice(),this.qc,this.psi0,this.A],norm0=norm(r);let done=false;
        for(let k=0;k<12&&!done;k++){
          if(++used>allowed)fail('no convergence within the allotted steps','GIVEN_UP');this.step(z,f);r=this.residual();const v=norm(r);
          if(Number.isFinite(v)&&v<(late?1-1e-3*f:1.5)*norm0)done=true;
          else{this.x.set(keep[0]);this.y.set(keep[1]);this.g.set(keep[2]);[this.qc,this.psi0,this.A]=keep.slice(3);if(pair)[pair.qc,pair.A]=keep2;f*=.5;}
        }
        if(!done)fail('Newton line search failed at iteration '+it);
        res=size(r);this.history.push(res);
      }
      if(!(res<Math.max(tol,1e-9)))fail('Newton did not converge: residual '+res.toExponential(2));
      return this;
    }
    release(){this.C=this.Dx=this.Dy=null;return this;}      // converged problems keep only the solution
  }

  // ------------------------------------------------------------------ pocket: a partial cavity on the lower side
  /* Wall stations from s0 (upper detachment) round the nose to s1, with a pocket from sd to se < sd on the way. */
  function pocketWall(wall,s0,s1,h0,h1,hN,{sd,se,lam=.15,guess=null,hD=.0003,hE=.004},hw,growth,m,cells=[]){
    if(!(sd<wall.sTip-.05*wall.nose&&se<sd-.004&&se>wall.smin+.004))fail('the search left the range of the model');
    const l=sd-se,sT=se+lam*l,hc=Math.min(.015,.08*l);hE=Math.min(hE,.015*l);hD=Math.min(hD,.021*fromTip(wall,sd));
    const front=spaced(s0,sd,[[s0,h0],[0,hN],[sd,hD]],hw,growth,m,cells[0]),cav=spaced(sd,se,[[sd,hD],[se,hE],[sT,2*hE]],hc,growth,m,cells[1]),rear=spaced(se,s1,[[se,hE],[s1,h1]],hw,growth,m,cells[2]);
    return {s:[...front,...cav.slice(1),...rear.slice(1)],front,cav,rear,sd,se,sT,lam,guess,cells:[front,cav,rear].map(v=>v.length-1)};
  }
  /* Displaces the pocket's nodes (contour index i0 onwards) and returns what the Newton core needs. */
  function pocketNodes(wall,q,i0,x,y,qc){
    const {cav,sd,se,sT,guess}=q,l=sd-se,f=s=>s<sT?(sT-s)/(sT-se):0,h0=t=>guess?interp(t,guess.t,guess.h):.01*l*4*t**1.2*(1-t)**1.5,law=[],move=[];q.i0=i0;q.i1=i0+cav.length-1;
    cav.forEach((s,i)=>{const [bx,by]=wall.pos(s);x[i0+i]=bx;y[i0+i]=by;law.push([i0+i,1,-f(s)]);if(i&&i<cav.length-1){const [nx,ny]=wall.normal(s),h=h0((sd-s)/l);x[i0+i]+=h*nx;y[i0+i]+=h*ny;move.push({nodes:[i0+i],dx:nx,dy:ny});}});
    return {move,second:{law,qc:guess?guess.qc:qc,A:guess?guess.A:.35}};
  }
  function pocketHeights(p){
    const q=p.pocket,h=new Float64Array(q.cav.length);for(let i=1;i<q.cav.length-1;i++){const [bx,by]=p.wall.pos(q.cav[i]),[nx,ny]=p.wall.normal(q.cav[i]);h[i]=(p.x[q.i0+i]-bx)*nx+(p.y[q.i0+i]-by)*ny;}
    q.h=h;q.qc=p.second.qc;q.A=p.second.A;return p;
  }
  const pocketGuess=p=>({t:Array.from(p.pocket.cav,s=>(p.pocket.sd-s)/(p.pocket.sd-p.pocket.se)),h:Array.from(p.pocket.h),qc:p.second.qc,A:p.second.A});

  // ------------------------------------------------------------------ supercavity
  /* Distance along the wall from the forward-most point: the length scale at a detachment point. */
  const fromTip=(wall,s)=>Math.abs(s-wall.sTip);
  /* Close to the nose the cavity follows the wall, y ~ sqrt(x), or its form for a nose turned by the mean line.
   * This part is taken out before a shape is interpolated to a new start; otherwise the start has a kink at
   * the detachment point. */
  function nosePart(wall,x){
    if(!(x<.3))return 0;
    const b=1.4845*wall.thickness*Math.sin(wall.noseAngle);
    return 1.4845*wall.thickness*Math.cos(wall.noseAngle)*(.5*(b+Math.sqrt(Math.max(0,b*b+4*x))))*(1-x/.3)**2;
  }
  /* Moves the contact of the two sheets behind the cavity to where they meet in a cusp. At a common station the difference
   * of the two stream-function equations is thickness*W, with W the velocity between the sheets. It vanishes at an open
   * station (W = 0) and at a closed one (thickness = 0), so the equations alone also allow sheets that stick together
   * too early. Free surfaces need thickness >= 0 and W >= 0: a closed station with W < 0 is opened to the thickness
   * where W = 0 (more than 'seen' chords), the stations behind it to the cusp through the second and third open station
   * ahead, and the system is solved again. */
  function settleTail(p,iDu,iDl,seen=1e-5){
    const {x,y,g,n,alpha}=p,common=[];for(let i=Math.min(iDu,n-iDl)-1;i>0;i--)if(Math.abs(x[i]-x[n-i])<1e-13)common.push(i);
    const open=(i,d)=>{const c=.5*(y[i]+y[n-i]);y[i]=c+.5*d;y[n-i]=c-.5*d;};
    const between=(i,d)=>{const a=y[i],b=y[n-i];open(i,d);const v=(streamFunction(x[i],y[i],x,y,g,alpha)-streamFunction(x[n-i],y[n-i],x,y,g,alpha))/d;y[i]=a;y[n-i]=b;return v;};
    for(p.reopened=0;p.reopened<40;p.reopened++){
      const k=common.findIndex(i=>y[i]-y[n-i]<1e-8&&between(i,seen)<0),i=common[k];if(k<0)return p;
      let lo=seen,hi=4*seen;while(between(i,hi)<0){lo=hi;hi*=2;if(hi>.2)fail('the closed tail of the cavity does not settle');}
      for(let k=0;k<12;k++){const d=Math.sqrt(lo*hi);if(between(i,d)<0)lo=d;else hi=d;}
      const [e,f]=[common[k-2],common[k-3]],a=k>2?y[e]-y[n-e]:0,b=k>2?y[f]-y[n-f]:0;
      if(b>a&&a>0){const root=a**(2/3),slope=(b**(2/3)-root)/(x[e]-x[f]);for(const j of common.slice(k)){const v=Math.max(root-slope*(x[j]-x[e]),0)**1.5;if(v>0)open(j,j===i?Math.max(v,hi):v);}}
      if(!(y[i]-y[n-i]>=hi))open(i,hi);
      p.solve();
    }
    fail('the closed tail of the cavity does not settle');
  }
  /* Cavity that detaches at sDu (upper) and sDl (lower) and closes behind the section. From
   * xT = length - lam*(length-xD), with xD the front-most detachment, the surface speed falls linearly,
   * q = qc*(1-amp*xi), and the cavity ends where the two surfaces meet. 'length' is the end of the computed contour; behind the meeting
   * point the two sheets coincide and cancel (see cavityEnd). */
  function supercavity(wall,alpha,sDu,sDl,length,{m=1,lam=.15,amp=.6,guess=null,sigma0=.5,hD=.0006,hN=noseSize(wall,.003),hw=.03,hc=.06*Math.max(1,length/8),hE=.006,growth=.12,cells=[],pocket=null}={}){
    if(!(sDu>wall.sTip&&sDu<.95*wall.smax&&sDl>=wall.smin&&sDl<wall.sTip-.05*wall.nose&&length>1.002&&length<400))fail('the search left the range of the model');
    const hu=Math.min(hD,.03*fromTip(wall,sDu)),hl=Math.min(hD,.03*fromTip(wall,sDl)),pu=wall.pos(sDu),pl=wall.pos(sDl),bag=pocket&&pocketWall(wall,sDu,sDl,hu,hl,Math.min(hN,noseSize(wall,.0015)),pocket,hw,growth,m,cells[4]),sw=bag?bag.s:spaced(sDu,sDl,[[sDu,hu],[0,hN],[sDl,hl]],hw,growth,m,cells[0]),Lu=length-pu[0],Ll=length-pl[0],xT=length-lam*Math.max(Lu,Ll);
    // Both surfaces share their stations behind xc: where they coincide, unequal nodes would make the polylines cross.
    const xc=Math.max(xT,1+.1*(length-1)),aft=spaced(length,xc,[[length,hE],[xT,4*hE]],hc,growth,m,cells[1]),above=spaced(xc,pu[0],[[pu[0],hu],[length,hE],[xT,4*hE]],hc,growth,m,cells[2]),below=spaced(pl[0],xc,[[pl[0],hl],[length,hE],[xT,4*hE]],hc,growth,m,cells[3]);
    const xu=[...aft,...above.slice(1)],xl=[...below.slice(0,-1),...reversed(aft)];
    const f=x=>x>xT?(x-xT)/(length-xT):0,nu=xu.length,nl=xl.length,nw=sw.length-2,N=nu+nw+nl,n=N-1,iDu=nu-1,iDl=nu+nw,x=new Float64Array(N),y=new Float64Array(N);
    let yE,qc,up,lo;
    if(guess){
      ({yE,qc}=guess);
      const y0=pu[1]-nosePart(wall,pu[0]);up=(t,x)=>interp(t,guess.tu,guess.du)+y0+(yE-y0)*t+nosePart(wall,x);lo=t=>interp(t,guess.tl,guess.dl)+pl[1]+(yE-pl[1])*t;
    }else{
      yE=pl[1]+.6*Math.tan(alpha)*Ll;qc=Math.sqrt(1+sigma0);const T=.25*sigma0*length+.02;
      up=t=>pu[1]+(yE-pu[1])*t+T*2*Math.sqrt(Math.max(t*(1-t),0))*(1-t**6);lo=t=>pl[1]+(yE-pl[1])*t-.15*T*4*t*(1-t);
    }
    for(let i=0;i<nu;i++){x[i]=xu[i];y[i]=up((xu[i]-pu[0])/Lu,xu[i]);}
    for(let i=0;i<nw;i++)[x[nu+i],y[nu+i]]=wall.pos(sw[i+1]);
    for(let i=0;i<nl;i++){x[iDl+i]=xl[i];y[iDl+i]=lo((xl[i]-pl[0])/Ll);}
    x[0]=x[n]=length;y[0]=y[n]=yE;[x[iDu],y[iDu]]=pu;[x[iDl],y[iDl]]=pl;
    const law=[],move=[],wet=[];
    for(let i=0;i<=iDu;i++)law.push([i,-1,f(x[i])]);for(let i=iDl;i<=n;i++)law.push([i,1,-f(x[i])]);
    for(let i=1;i<iDu;i++)move.push({nodes:[i],dx:0,dy:1});for(let i=iDl+1;i<n;i++)move.push({nodes:[i],dx:0,dy:1});move.push({nodes:[0,n],dx:0,dy:1});
    const extra=bag&&pocketNodes(wall,bag,iDu+bag.front.length-1,x,y,qc);if(extra)move.push(...extra.move);
    for(let i=iDu+1;i<iDl;i++)if(!bag||i<bag.i0||i>bag.i1)wet.push(i);
    const p=new Problem({x,y,alpha,wet,law,move,ampFree:false,teWet:false,A:amp,qc,second:extra?extra.second:null});
    p.initialSpeeds();p.solve();settleTail(p,iDu,iDl);
    Object.assign(p.release(),{kind:'super',iDu,iDl,sw,wall,length,lam,sDu,sDl,xT,m,pocket:bag,cells:[sw,aft,above,below].map(v=>v.length-1)});if(bag){p.cells[4]=bag.cells;pocketHeights(p);}return p;
  }
  /* Shape of a converged supercavity in normalised form, to start a neighbouring case. */
  function superGuess(p){
    const {x,y,iDu,iDl,n}=p,yE=y[0],tu=[],du=[],tl=[],dl=[],rest=i=>y[i]-nosePart(p.wall,x[i]),y0=rest(iDu);
    for(let i=iDu;i>=0;i--){const t=(x[i]-x[iDu])/(x[0]-x[iDu]);tu.push(t);du.push(rest(i)-(y0+(yE-y0)*t));}
    for(let i=iDl;i<=n;i++){const t=(x[i]-x[iDl])/(x[n]-x[iDl]);tl.push(t);dl.push(y[i]-(y[iDl]+(yE-y[iDl])*t));}
    return {tu,du,tl,dl,yE,qc:p.qc};
  }

  // ------------------------------------------------------------------ partial cavity
  /* Upper-side cavity from sD to the reattachment point sE. The recovery amplitude is an unknown,
   * fixed by finite velocity at the reattachment point; the trailing edge is wetted. */
  const reach=(wall,s)=>Math.max(fromTip(wall,s),.3*wall.nose);  // length scale at the detachment point; keeps the mesh finite when it passes the nose
  function partialCavity(wall,alpha,sD,sE,{m=1,lam=.15,guess=null,sigma0=1,hD=.0003,hN=noseSize(wall,.0015),hw=.03,hc=.015,hE=.004,hT=.004,growth=.12,cells=[],pocket=null}={}){
    if(!(sD>-.5&&sD<sE-.004&&sE<wall.smax))fail('the search left the range of the model');
    hD=Math.min(hD,.021*reach(wall,sD));
    const sT=sE-lam*(sE-sD),aft=spaced(wall.smax,sE,[[wall.smax,hT],[sE,hE]],hw,growth,m,cells[0]),cav=spaced(sE,sD,[[sE,hE],[sD,hD],[0,hN],[sT,2*hE]],hc,growth,m,cells[1]),bag=pocket&&pocketWall(wall,sD,wall.smin,hD,hT,hN,pocket,hw,growth,m,cells[4]),fore=bag?Float64Array.from(bag.s):spaced(sD,wall.smin,[[sD,hD],[0,hN],[wall.smin,hT]],hw,growth,m,cells[2]);
    const f=s=>s>sT?(s-sT)/(sE-sT):0,iE=aft.length-1,iD=iE+cav.length-1,N=iD+fore.length,n=N-1,x=new Float64Array(N),y=new Float64Array(N),law=[],move=[],wet=[];
    aft.forEach((s,i)=>{[x[i],y[i]]=wall.pos(s);});fore.forEach((s,i)=>{[x[iD+i],y[iD+i]]=wall.pos(s);});
    const h0=t=>guess?interp(t,guess.t,guess.h):.1*(sE-sD)*4*t**1.2*(1-t)**1.5,qc=guess?guess.qc:Math.sqrt(1+sigma0),A=guess?guess.A:.35;
    for(let i=1;i<cav.length-1;i++){
      const s=cav[i],[bx,by]=wall.pos(s),[nx,ny]=wall.normal(s),h=h0((s-sD)/(sE-sD));
      x[iE+i]=bx+h*nx;y[iE+i]=by+h*ny;move.push({nodes:[iE+i],dx:nx,dy:ny});
    }
    x[n]=x[0];y[n]=y[0];cav.forEach((s,i)=>law.push([iE+i,-1,f(s)]));
    const extra=bag&&pocketNodes(wall,bag,iD+bag.front.length-1,x,y,qc);if(extra)move.push(...extra.move);
    for(let i=0;i<iE;i++)wet.push(i);for(let i=iD+1;i<=n;i++)if(!bag||i<bag.i0||i>bag.i1)wet.push(i);
    const p=new Problem({x,y,alpha,wet,law,move,ampFree:true,teWet:true,A,qc,second:extra?extra.second:null});
    p.initialSpeeds();p.solve();
    const h=new Float64Array(cav.length);
    for(let i=1;i<cav.length-1;i++){const [bx,by]=wall.pos(cav[i]),d=move[i-1];h[i]=(x[iE+i]-bx)*d.dx+(y[iE+i]-by)*d.dy;}
    Object.assign(p.release(),{kind:'partial',iE,iD,cav,fore,aft,wall,sD,sE,sT,lam,h,m,pocket:bag,length:x[iE],cells:[aft,cav,fore].map(v=>v.length-1)});if(bag){p.cells[4]=bag.cells;pocketHeights(p);}return p;
  }
  function partialGuess(p){return {t:reversed(p.cav.map(s=>(s-p.sD)/(p.sE-p.sD))),h:reversed(p.h),qc:p.qc,A:p.A};}

  // ------------------------------------------------------------------ diagnostics
  /* Coefficient a1 of ln(q/qc) = a1*r^.5 + a3*r^1.5 + a5*r^2.5 on the wall ahead of detachment.
   * a1 > 0: liquid below cavity pressure ahead of the cavity (point too far aft); a1 < 0: the cavity
   * would cut the wall; a1 = 0: smooth detachment. The fit uses the wall within 15 % of the distance from
   * the nose, at most 3 % of the chord. */
  function detachment(p,side='upper'){
    let r,first,dir,sD,span;
    if(side==='pocket'){sD=p.pocket.sd;r=reversed(p.pocket.front.slice(1,-1).map(s=>s-sD));first=p.pocket.i0-1;dir=-1;}
    else if(p.kind==='super'&&side==='upper'){sD=p.sDu;r=p.sw.slice(1,-1).map(s=>sD-s);first=p.iDu+1;dir=1;}
    else if(p.kind==='super'){sD=p.sDl;r=reversed(p.sw.slice(1,-1).map(s=>s-sD));first=p.iDl-1;dir=-1;}
    else{sD=p.sD;r=p.fore.slice(1,-1).map(s=>sD-s);first=p.iD+1;dir=1;span=reach(p.wall,sD);}
    const tip=fromTip(p.wall,sD);let k=0;while(k<r.length&&r[k]<Math.min(.15*(span||tip),.03))k++;k=Math.min(r.length,Math.max(6,k));
    // False solutions have their stagnation point close ahead of an upper cavity (at most 0.6 of the way to the tip of the nose); in true ones it lies near the tip or beyond (0.84 or more).
    let ahead=k;if(p.kind==='super'&&side==='upper')while(ahead<r.length&&r[ahead]<.7*tip)ahead++;
    for(let i=0;i<ahead;i++)if(!(p.g[first+dir*i]*p.g[first-dir]>0))fail('the flow reverses ahead of the detachment point');
    const R=r[k-1],cols=[.5,1.5,2.5].map(e=>Float64Array.from({length:k},(_,i)=>(r[i]/R)**e)),b=Float64Array.from({length:k},(_,i)=>Math.log(Math.abs(p.g[first+dir*i])/p.qc));
    return leastSquares(cols,b)[0]/Math.sqrt(R);
  }
  /* Point where the upper and lower surfaces of a supercavity meet. Both are free streamlines with the same
   * speed, so they meet in a cusp and the thickness falls like (xe-x)^1.5. The end is the zero of this law
   * through the second and third open station (thickness > thin); the first is too close to the contact.
   * Also returned: smallest thickness ahead of it, largest thickness, and by how much the two sheets cross
   * behind it. There the sheets coincide, so any crossing is numerical noise. */
  function cavityEnd(p,thin=1e-4){
    const ux=reversed(p.x.slice(0,p.iDu+1)),uy=reversed(p.y.slice(0,p.iDu+1)),lx=p.x.slice(p.iDl),ly=p.y.slice(p.iDl);
    const xs=[...new Set([...ux,...lx])].filter(v=>v>=Math.max(1,lx[0])).sort((a,b)=>a-b),th=xs.map(v=>interp(v,ux,uy)-interp(v,lx,ly));
    let j=th.length-1;while(j>=0&&!(th[j]>thin))j--;
    let xe=xs[xs.length-1];
    if(j>=0&&j+1<xs.length)xe=.5*(xs[j]+xs[j+1]);
    if(j>=2&&j+1<xs.length&&th[j-2]>th[j-1]&&th[j-1]>thin){const a=th[j-1]**(2/3),b=th[j-2]**(2/3);xe=Math.min(Math.max(xs[j-1]+(xs[j-1]-xs[j-2])*a/(b-a),xs[j]),xs[j+1]);}
    const body=th.slice(0,j+1),tail=th.slice(j+1);
    return {x:xe,y:.5*(interp(xe,ux,uy)+interp(xe,lx,ly)),minThickness:body.length?Math.min(...body):0,maxThickness:Math.max(...th),tailCrossing:tail.reduce((a,v)=>Math.max(a,-v),0)};
  }
  /* Force coefficients from the pressure on the section's own surface. Under the cavity that is the cavity pressure as far as
   * the cavity speed is constant; under the closure zone it is the pressure of the cavity surface at the same station.
   * The closure zone of a short supercavity starts ahead of the trailing edge. */
  function surfaceLoads(p){
    const {x,y,g,n,qc,alpha,wall}=p,over=i=>qc*qc-g[i]*g[i];
    if(p.kind==='partial'){
      const X=Float64Array.from(x),Y=Float64Array.from(y);p.cav.forEach((s,i)=>{[X[p.iE+i],Y[p.iE+i]]=wall.pos(s);});p.pocket?.cav.forEach((s,i)=>{[X[p.pocket.i0+i],Y[p.pocket.i0+i]]=wall.pos(s);});
      return forces(X,Y,over,0,n,alpha);
    }
    let X0=x,Y0=y;if(p.pocket){X0=Float64Array.from(x);Y0=Float64Array.from(y);p.pocket.cav.forEach((s,i)=>{[X0[p.pocket.i0+i],Y0[p.pocket.i0+i]]=wall.pos(s);});}
    const out=forces(X0,Y0,over,p.iDu,p.iDl,alpha),q=v=>qc*(1-p.A*(v-p.xT)/(p.length-p.xT));
    for(const [i,upper]of[[p.iDu,true],[p.iDl,false]]){
      const a=Math.max(p.xT,x[i]);if(!(a<1))continue;
      const X=upper?reversed(linspace(a,1,65)):linspace(a,1,65),f=forces(X,X.map(v=>upper?wall.yUpper(v):wall.yLower(v)),k=>qc*qc-q(X[k])**2,0,64,alpha);
      out.CL+=f.CL;out.CD+=f.CD;
    }
    return out;
  }
  /* Loads, extents and field checks of a converged solution. */
  function report(p){
    const {x,y,g,n,qc,alpha,wall}=p,sigma=qc*qc-1,over=i=>1-g[i]*g[i]+sigma,round=64*Number.EPSILON,out={kind:p.kind,sigma,nodes:n,meshFactor:p.m,residual:p.history[p.history.length-1]};
    let Gamma=0;for(let i=0;i<n;i++)Gamma-=.5*(g[i]+g[i+1])*Math.sqrt((x[i+1]-x[i])**2+(y[i+1]-y[i])**2);
    const closed=forces(x,y,over,0,n,alpha);                 // whole closed contour: drag must vanish, lift must equal 2*Gamma
    Object.assign(out,{Gamma,forceBalanceDrag:closed.CD,forceBalanceLift:closed.CL-2*Gamma},surfaceLoads(p));
    const wet=[];let gap=Infinity,gapX=null;const see=(v,at)=>{if(v<gap){gap=v;gapX=at;}};
    if(p.kind==='super'){
      const {iDu,iDl}=p,end=cavityEnd(p);
      Object.assign(out,{xDetachUpper:x[iDu],xDetachLower:x[iDl],length:end.x,yEnd:end.y,maxThickness:end.maxThickness,minThicknessBehindSection:end.minThickness,tailCrossing:end.tailCrossing,contourEnd:p.length,xConstantPressureEnd:p.xT,
        effectiveRecoveryFraction:(end.x-p.xT)/(end.x-Math.min(x[iDu],x[iDl])),effectiveRecoveryAmplitude:p.A*(end.x-p.xT)/(p.length-p.xT)});
      for(let i=1;i<iDu;i++)if(x[i]<1)see(y[i]-wall.yUpper(x[i]),x[i]);
      for(let i=iDl+1;i<n;i++)if(x[i]<1)see(wall.yLower(x[i])-y[i],x[i]);
      see(end.minThickness,end.x);
      // Between two stations the surfaces must not cut the trailing edge (1,0) either.
      {const at=(i,e)=>{for(;i!==e;i+=Math.sign(e-i)){const j=i+Math.sign(e-i);if((x[i]-1)*(x[j]-1)<0)return y[i]+(y[j]-y[i])*(1-x[i])/(x[j]-x[i]);}return null;},u=at(iDu,0),l=at(iDl,n);if(u!==null)see(u,1);if(l!==null)see(-l,1);}
      let area=0;for(let i=0;i<n;i++)area+=.5*(x[i]*y[i+1]-x[i+1]*y[i]);
      out.cavityArea=area-wall.area;
      for(let i=iDu+1;i<iDl;i++)if(!p.pocket||i<p.pocket.i0||i>p.pocket.i1)wet.push(i);
    }else{
      const {iE,iD}=p,k=p.cav.length-1;
      Object.assign(out,{xDetachUpper:x[iD],xDetachLower:null,detachmentAcrossNose:p.sD<wall.sTip,length:x[iE],yEnd:y[iE],recoveryAmplitude:p.A,maxThickness:p.h.reduce((s,v)=>Math.max(s,v),0)});
      let area=0;const e=i=>p.h[i]+.5*wall.curvature(p.cav[i])*p.h[i]**2;
      for(let i=0;i<k;i++)area+=.5*(e(i)+e(i+1))*(p.cav[i]-p.cav[i+1]);
      out.cavityArea=area;for(let i=1;i<k;i++)see(p.h[i],x[iE+i]);
      for(let i=0;i<iE;i++)wet.push(i);for(let i=iD+1;i<=n;i++)if(!p.pocket||i<p.pocket.i0||i>p.pocket.i1)wet.push(i);
    }
    if(p.pocket){const q=p.pocket;for(let i=1;i<q.cav.length-1;i++)see(q.h[i],x[q.i0+i]);out.pocket={xDetach:x[q.i0],xEnd:x[q.i1],sigma:q.qc*q.qc-1,recoveryAmplitude:q.A,maxThickness:Math.max(...q.h)};if(p.kind==='partial'){const e=i=>q.h[i]+.5*wall.curvature(q.cav[i])*q.h[i]**2;for(let i=0;i<q.cav.length-1;i++)out.cavityArea+=.5*(e(i)+e(i+1))*(q.cav[i]-q.cav[i+1]);}}
    const margin={upper:null,lower:null};
    for(const i of wet){const side=g[i]<0?'upper':'lower',v=over(i);if(!margin[side]||v<margin[side].value)margin[side]={value:v,x:x[i]};}
    out.margin=margin;out.minimumMargin=Math.min(margin.upper?.value??Infinity,margin.lower?.value??Infinity);out.minimumGap=gap;out.minimumGapX=gapX;
    // normal velocity at panel midpoints, just outside the contour
    const P=[],nx=[],ny=[],ds=[];
    for(let i=0;i<n;i++){const ex=x[i+1]-x[i],ey=y[i+1]-y[i],L=Math.sqrt(ex*ex+ey*ey);ds.push(L);nx.push(ey/L);ny.push(-ex/L);P.push([.5*(x[i]+x[i+1])+1e-7*ey,.5*(y[i]+y[i+1])-1e-7*ex]);}
    let sum=0,len=0,max=0,end=0;velocity(P,x,y,g,alpha).forEach(([u,v],i)=>{const w=u*nx[i]+v*ny[i],e=w*w*ds[i];sum+=e;if(i===0||i===n-1)end+=e;len+=ds[i];max=Math.max(max,Math.abs(w));});
    out.normalVelocityRms=Math.sqrt(sum/len);out.normalVelocityMax=max;out.normalVelocityEndShare=sum>0?end/sum:0;
    const scale=Math.max(1,sigma,...wet.map(i=>g[i]*g[i])),tol=round*scale;
    out.checks={pressure:out.minimumMargin>=-tol,gap:gap>=-tol,closed:p.kind==='partial'||out.tailCrossing<=1e-6,field:out.normalVelocityRms<=NORMAL_VELOCITY_LIMIT};
    out.accepted=out.checks.pressure&&out.checks.gap&&out.checks.closed&&out.checks.field;
    return out;
  }
  const SECOND_SEARCH=600;                                   // Newton steps spent on a further solution once one is found
  const NORMAL_VELOCITY_LIMIT=3e-3;                          // rms of un/U between the nodes; a numerical-resolution gate

  // ------------------------------------------------------------------ outer solves
  /* Small dense Broyden search; run(x,near) -> {p,f}, where near is the solution at the current point (none at
   * the first call); limit(x) = largest step per variable. */
  function broyden(run,x0,dx,tol,limit,maxit=25){
    let x=x0.slice(),{p,f}=run(x);const k=x.length,J=new Float64Array(k*k);
    for(let j=0;j<k;j++){const z=x.slice();z[j]+=dx[j];const e=run(z,p).f;for(let i=0;i<k;i++)J[i*k+j]=(e[i]-f[i])/dx[j];}
    for(let it=0;it<maxit;it++){
      if(f.every(v=>Math.abs(v)<tol))return p;
      let step=Array.from(solveLinear(J.slice(),Float64Array.from(f,v=>-v),k));
      const cut=Math.min(1,...step.map((v,i)=>limit(x)[i]/Math.max(Math.abs(v),1e-300)));step=step.map(v=>v*cut);
      let next=null;
      for(let t=0;t<6&&!next;t++){try{next=run(x.map((v,i)=>v+step[i]),p);}catch(e){if(e.code!=='NO_SOLUTION')throw e;step=step.map(v=>.5*v);}}
      if(!next)fail('no solvable neighbour in the detachment search');
      const ss=step.reduce((a,v)=>a+v*v,0);
      for(let i=0;i<k;i++){let v=next.f[i]-f[i];for(let j=0;j<k;j++)v-=J[i*k+j]*step[j];for(let j=0;j<k;j++)J[i*k+j]+=v*step[j]/ss;}
      x=x.map((v,i)=>v+step[i]);({p,f}=next);
    }
    fail('the detachment search did not converge');
  }
  /* Cold start: an easy length on the coarse mesh, then continuation in length. */
  function startSupercavity(wall,alpha,sDu,sDl,length,m){
    let l=sDl<=wall.smin+1e-12?1.2:2,p=null,f=1.35;m=Math.min(m,1);
    for(const sigma0 of[.3/(l-.5),.2,.5,.8]){try{p=supercavity(wall,alpha,sDu,sDl,l,{m,sigma0});break;}catch(e){if(!isAttempt(e))throw e;}}
    if(!p)fail('no converged starting shape');
    while(Math.abs(l-length)>1e-12){
      const next=length>l?Math.min(length,1+(l-1)*f):Math.max(length,1+(l-1)/f);
      try{p=supercavity(wall,alpha,sDu,sDl,next,{m,guess:superGuess(p)});l=next;}
      catch(e){if(!isAttempt(e))throw e;f=1+.5*(f-1);if(f<1.01)throw e;}
    }
    return superGuess(p);
  }
  /* Smoothly detached supercavity for a given contour length, or for a given cavitation number.
   * sDl = null keeps the lower detachment at the trailing edge (one-sided cavity). */
  function solveSupercavity(wall,alpha,sDu,sDl,length,{sigma=null,guess=null,m=1,tol=2e-5,maxit=25,...rest}={}){
    const two=sDl!==null,lower=two?sDl:wall.smin,start=guess||startSupercavity(wall,alpha,sDu,lower,length,m);let last=start,cells;
    function run(z,near){
      if(z[0]<wall.sTip+.05*wall.nose)atNose();              // the upper surface is stored as y(x), which cannot turn around the nose
      const from=guess=>{
        const p=capped(30,()=>supercavity(wall,alpha,z[0],two?z[1]:lower,sigma===null?length:z[z.length-1],{...rest,guess,m,cells})),f=[detachment(p)];
        if(two)f.push(detachment(p,'lower'));if(sigma!==null)f.push(p.qc**2-1-sigma);last=superGuess(p);cells=cells||p.cells;return {p,f};
      };
      try{return from(last);}catch(e){if(e.code!=='NO_SOLUTION'||!near)throw e;return from(superGuess(near));}      // the last shape first, then the nearest
    }
    const z=[sDu],dz=[.03*fromTip(wall,sDu)],part=[a=>.25*fromTip(wall,a)];
    if(two){z.push(sDl);dz.push(.03*fromTip(wall,sDl));part.push(part[0]);}
    if(sigma!==null){z.push(length);dz.push(.02*length);part.push(a=>.2*Math.abs(a));}
    return broyden(run,z,dz,tol,v=>v.map((a,i)=>part[i](a)),maxit);
  }
  /* Partial cavity of given reattachment point with smooth detachment. */
  function solvePartial(wall,alpha,sE,sD,{guess=null,tol=2e-5,...rest}={}){
    let last=guess,cells;
    return broyden(z=>{const p=partialCavity(wall,alpha,z[0],sE,{...rest,guess:last,cells}),f=[detachment(p)];last=partialGuess(p);cells=cells||p.cells;return {p,f};},[sD],[.03*reach(wall,sD)],tol,v=>[.25*reach(wall,v[0])]);
  }

  // ------------------------------------------------------------------ direct problem: sigma given
  const attempt=f=>{try{return {value:f()};}catch(e){if(!isAttempt(e))throw e;return {error:e.message,code:e.code};}};
  /* Follow the partial cavity from short to long; sigma falls to a minimum and then rises again. */
  function partialBranch(wall,alpha,sigma,sPeak,tell,see=()=>{}){
    let guess=null,sD=wall.sTip+1.1*sPeak,a=null,b=null;
    const x0=wall.pos(sD)[0],first=x0<.02?.05:x0+.05,stations=[first];for(let l=first+.05;l<.93;l+=.04)stations.push(l);
    const run=(l,m)=>{tell({stage:'Partial cavity',length:l});const p=within(guess?100:250,()=>solvePartial(wall,alpha,wall.sUpper(l),sD,{guess,m,sigma0:Math.max(sigma,.9),hE:Math.min(.004,.015*l),hc:Math.min(.015,.08*l)}));guess=partialGuess(p);sD=p.sD;see(p);return [l,p.qc**2-1,p];};
    for(const l of stations){
      let v;try{v=run(l,1);}catch(e){if(!isAttempt(e)||!a)throw e;return {minimum:a[1],minimumLength:a[0],open:true};}
      if(a&&v[1]>a[1])return {minimum:a[1],minimumLength:a[0]};                    // target below the branch minimum
      if(v[1]<=sigma){
        b=v;
        for(const d of a?[]:[.04,.03,.02,.015,.01]){                                 // just below inception: shorter cavities
          const s=x0<.02?d:x0+d,u=attempt(()=>run(s,1)).value;if(!u||u[1]<=0)return {short:b[0]};
          if(u[1]>sigma){a=u;break;}b=u;
        }
        if(!a)return {short:b[0]};
        break;
      }
      a=v;
    }
    if(!b)return {minimum:a[1],minimumLength:a[0],open:true};
    const root=(m,p0,p1)=>{
      let u=p0,v=p1;
      for(let k=0;k<12;k++){const w=run(u[0]+(sigma-u[1])*(v[0]-u[0])/(v[1]-u[1]),m);if(Math.abs(w[1]-sigma)<2e-6)return {p:w[2],pair:[v,w]};u=v;v=w;}
      fail('the partial-cavity length did not converge to the target cavitation number');
    };
    const c=root(1,a,b);return {p:c.p,refine:m=>{const l=c.p.length,s=(c.pair[1][1]-c.pair[0][1])/(c.pair[1][0]-c.pair[0][0]),u=run(l,m);if(Math.abs(u[1]-sigma)<2e-6)return u[2];return root(m,u,[l+1e-3,u[1]+1e-3*s]).p;}};
  }
  /* Cavity with a pocket, both smoothly detached and at the same pressure. Unknowns: detachment and end of the main
   * cavity, detachment of the pocket. With the pocket's end se given, the cavitation number is a result; with sigma
   * given, se is the fourth unknown. 'near' is a neighbouring solution, with or without a pocket. */
  function solvePocket(wall,alpha,near,{sigma=null,se=null,z,m=1,tol=2e-5,maxit=25}){
    const partial=near.kind==='partial',size=s=>partial?reach(wall,s):fromTip(wall,s);let guess=partial?partialGuess(near):superGuess(near),bag=near.pocket?pocketGuess(near):null,cells;
    const end=v=>se??v[3],at=(v,g,b)=>{
      const pocket={sd:v[1],se:end(v),guess:b};
      if(!partial)return supercavity(wall,alpha,v[0],wall.smin,v[2],{guess:g,m,cells,pocket});
      const l=wall.pos(v[2])[0];return partialCavity(wall,alpha,v[0],v[2],{guess:g,m,cells,pocket,hE:Math.min(.004,.015*l),hc:Math.min(.015,.08*l)});
    };
    const run=(v,last)=>{
      if(!partial&&v[0]<wall.sTip+.05*wall.nose)atNose();
      const from=(g,b)=>{
        const p=capped(40,()=>at(v,g,b)),f=[detachment(p),detachment(p,'pocket'),p.second.qc**2-p.qc**2];if(sigma!==null)f.push(p.qc**2-1-sigma);
        guess=partial?partialGuess(p):superGuess(p);bag=pocketGuess(p);cells=cells||p.cells;return {p,f};
      };
      try{return from(guess,bag);}catch(e){if(e.code!=='NO_SOLUTION'||!last)throw e;return from(partial?partialGuess(last):superGuess(last),pocketGuess(last));}
    };
    const l0=z[1]-end(z),dz=[.03*size(z[0]),.02*l0,partial?.02*(z[2]-z[0]):.02*z[2],-.02*l0],most=v=>{const l=v[1]-end(v);return [.25*size(v[0]),.3*l,partial?.1*(v[2]-v[0]):.05*v[2],.2*l];};
    return broyden(run,z,dz.slice(0,z.length),tol,most,maxit);
  }
  /* 'base' has liquid slightly below vapour pressure on its lower side. A short pocket is started there and made
   * longer: sigma falls, until it reaches the target. Returns {none: reason} when it does not. */
  function pocketBranch(wall,alpha,sigma,base,tell){
    const low=report(base).margin.lower,partial=base.kind==='partial',main=partial?[base.sD,base.sE]:[base.sDu,base.length];
    const point=(x,p)=>({x,p,s:p.qc**2-1,z:[partial?p.sD:p.sDu,p.pocket.sd,partial?p.sE:p.length]});
    const at=(near,x,z)=>{tell({stage:'Second cavity on the other side',length:x});return point(x,within(near===base?150:80,()=>solvePocket(wall,alpha,near,{se:wall.sLower(x),z})));};
    if(low.x>.9)return {none:'the lowest pressure on that side lies close to the trailing edge'};
    let a=null,b=null,old=null,why='';                       // a: sigma above the target, b: below it
    for(const d of[.06,.1,.15,.03]){                         // the smooth detachment point lies a little ahead of the pressure minimum
      if(low.x+d>.95)continue;const r=attempt(()=>at(base,low.x+d,[main[0],wall.sLower(low.x-.15*d),main[1]]));
      if(r.value){if(r.value.s>sigma)a=r.value;else b=r.value;break;}
      why=r.error;
    }
    if(!a&&!b)fail('the second cavity could not be started: '+why);
    while(!a){                                               // the target lies between the onset and the first pocket
      const x=low.x+.6*(b.x-low.x);if(x-low.x<.02)return {none:'the second cavity is shorter than the shortest one this model resolves'};
      const r=attempt(()=>at(b.p,x,b.z));if(r.error)fail('the second cavity could not be shortened: '+r.error);
      if(r.value.s>sigma)a=r.value;else b=r.value;
    }
    for(let step=.06;!b;){
      if(a.x>=.97)return {none:'this branch ends at sigma = '+a.s.toFixed(4)+', where the second cavity reaches the trailing edge'};
      const slope=old?(a.s-old.s)/(a.x-old.x):0,x=Math.min(.97,a.x+(slope<0?Math.min(step,Math.max(.02,1.15*(sigma-a.s)/slope)):step)),h=old?(x-a.x)/(a.x-old.x):0;
      const r=attempt(()=>at(a.p,x,a.z.map((v,i)=>old?v+h*(v-old.z[i]):v)));
      if(r.error){step=.5*(x-a.x);if(step<.008)return {none:'this branch could be followed to sigma = '+a.s.toFixed(4)+' only, above the target'};continue;}
      if(r.value.s<=sigma)b=r.value;else if(r.value.s>=a.s)return {none:'this branch ends at sigma = '+a.s.toFixed(4)+', above the target'};else{old=a;a=r.value;step=Math.min(.12,1.5*step);}
    }
    const t=(a.s-sigma)/(a.s-b.s),near=t<.5?a:b,all=q=>[...q.z,q.p.pocket.se],za=all(a),zb=all(b);
    const solved=(p,z,o={})=>within(150,()=>solvePocket(wall,alpha,p,{sigma,z,...o})),p=solved(near.p,za.map((v,i)=>v+t*(zb[i]-v)));
    const go=(q,m,tol)=>attempt(()=>solved(q,all(point(0,q)),{m,tol,maxit:8})).value,polish=(q,m)=>go(q,m,2e-7/(m*m))||go(q,m,2e-7)||q;      // the first wetted node moves closer to the detachment on a finer mesh
    return {p:polish(p,1),refine:m=>polish(solved(p,all(point(0,p)),{m}),m)};
  }
  /* Supercavities for the target cavitation number. The one-sided cavity (lower side wetted) starts at
   * length 1.2 and is continued in sigma. Where the liquid on its lower side falls below vapour pressure
   * a second cavity has to form there: that solution starts the cavity with both sides detached. */
  function supercavityFamily(wall,alpha,sigma,sPeak,tell){
    const next=(w,a,p,o)=>solveSupercavity(w,a,o.sDu??p.sDu,p.sDl>p.wall.smin+1e-12?o.sDl??p.sDl:null,o.length??p.length,{...o,guess:superGuess(p)});
    const stage=two=>two?'Supercavity, both sides detached':'Supercavity, lower side wetted',lowest=p=>report(p).margin.lower;
    /* The admission check is strict, so the detachment condition is converged further where the mesh allows it. */
    const polish=(p,m)=>attempt(()=>within(100,()=>next(wall,alpha,p,{sigma,m,tol:2e-7,maxit:8}))).value||p;
    function follow(p,two,see=()=>{}){
      let s=p.qc**2-1,step=.3,old=null,nose=null;if(!(s>0))fail('no starting cavity with a positive cavitation number');      // step in ln(sigma)
      for(;;){
        see(p);
        const d=Math.log(sigma/s),last=Math.abs(d)<=step,s2=last?sigma:s*Math.exp(Math.sign(d)*step);tell({stage:stage(two),length:p.length});
        let first={length:p.length*(s/s2)**(two?1:.1)};
        if(old){                                               // secant through the last two cavities
          const h=Math.log(s2/s)/Math.log(s/old.s),go=k=>p[k]*Math.min(1.35,Math.max(.7,1+h*(1-old.p[k]/p[k])));
          first={length:Math.max(1.01,p.length*(p.length/old.p.length)**h),sDu:go('sDu'),...(two?{sDl:go('sDl')}:{})};
        }
        try{const q=within(200,()=>next(wall,alpha,p,{sigma:s2,...first}));old={s,p};p=q;s=s2;nose=null;if(last){p=polish(p,1);see(p);return p;}}
        catch(e){if(!isAttempt(e))throw e;if(e.code==='AT_NOSE')nose=e;step=.5*Math.min(step,Math.abs(d));if(!(step>=.008))throw nose||e;}
      }
    }
    /* A direct start, or continuation from NACA 0012 at 4 degrees. Behind a thin nose at high incidence short
     * cavities detach at the tip of the nose, so the start is longer. On a thick section at small incidence the
     * one-sided cavity of length 1.2 already has far too little pressure on the lower side: the start is shorter. */
    function begin(two){
      const easy=(w,a,s,l)=>attempt(()=>within(250,()=>two?solveSupercavity(w,a,w.sTip+1.68*s,w.sLower(.135),l):solveSupercavity(w,a,w.sTip+1.24*s,null,l)));
      const usable=r=>r.value&&r.value.qc>1.01&&(two||lowest(r.value).value>-.3),first=two?2:1.2;
      let r=easy(wall,alpha,sPeak,first);if(usable(r))return r.value;
      for(const l of r.code==='AT_NOSE'?(two?[3,4.5]:[1.5,2,3]):two?[]:[1.1,1.05]){r=easy(wall,alpha,sPeak,l);if(usable(r))return r.value;}
      let p=easy(naca4(.12),4*RAD,.02282,first).value;if(!p)fail('no converged starting cavity');
      for(let f=0,step=.25;f<1;){
        const t=Math.min(1,f+step),w=t===1?wall:naca4(.12+(wall.thickness-.12)*t,wall.camber*t,wall.position),a=4*RAD+(alpha-4*RAD)*t;tell({stage:'Continuation to this section and incidence'});
        try{p=within(120,()=>next(w,a,p,{}));f=t;step*=1.5;}catch(e){if(!isAttempt(e))throw e;step*=.5;if(step<.02)throw e;}
      }
      return p;
    }
    /* First guess for both sides: the lower cavity leaves the wall at x, follows it to the trailing edge
     * and continues along the lower surface of the one-sided cavity. The smooth detachment point lies ahead
     * of the pressure minimum of the one-sided flow, where the detachment coefficient varies steeply. */
    function detachLower(p,part){
      const x=Math.min(.9,part*lowest(p).x),sDl=wall.sLower(x),g=superGuess(p),[xD,yD]=wall.pos(sDl),L=p.length,lx=p.x.slice(p.iDl),ly=p.y.slice(p.iDl),xs=[...linspace(xD,1,200),...lx.filter(v=>v>1)];
      g.tl=xs.map(v=>(v-xD)/(L-xD));g.dl=xs.map(v=>(v<=1?wall.yLower(v):interp(v,lx,ly))-(yD+(g.yE-yD)*(v-xD)/(L-xD)));
      return solveSupercavity(wall,alpha,p.sDu,sDl,L,{sigma:p.qc**2-1,guess:g});
    }
    const broken=[];                                         // one-sided solutions with a lower-side violation
    const branch=p=>({p,refine:m=>polish(next(wall,alpha,p,{sigma,m}),m)});
    return {broken,
      upper(){tell({stage:stage(false)});return branch(follow(begin(false),false,p=>{if(lowest(p).value<0)broken.push(p);}));},
      both(){
        tell({stage:stage(true)});
        let spare=null;                                      // converged, but with an unclean closure: another start may do better
        for(const q of broken)for(const part of[.6,1]){
          const p=attempt(()=>follow(within(200,()=>detachLower(q,part)),true)).value;if(!p)continue;
          const c=report(p).checks;if(c.closed&&c.field||!c.pressure||!c.gap)return branch(p);
          spare=spare||p;
        }
        return branch(spare||follow(begin(true),true));
      }
    };
  }

  // ------------------------------------------------------------------ driver
  function configuration(input={}){
    const sigma=input.sigma,naca=String(input.geometry?.naca??input.naca??'0012').trim(),alpha=input.alpha??4,settings={resolution:0,maxSeconds:300,...(input.settings||{})};
    if(typeof sigma!=='number'||!Number.isFinite(sigma)||sigma<=0)throw Error('Cavitation number must be a finite positive number.');
    if(!/^\d{4}$/.test(naca))throw Error('Enter a four-digit NACA section, for example 0012, 2412 or 4415.');
    const camber=Number(naca[0])/100,position=Number(naca[1])/10,thickness=Number(naca.slice(2))/100;
    if(camber>0&&position===0)throw Error('A cambered NACA section needs a nonzero second digit (camber location).');
    if(camber===0&&position!==0)throw Error('For a symmetric section, use 00 followed by thickness, for example 0012.');
    if(thickness<.04||thickness>.2)throw Error('This hydrofoil model supports NACA thicknesses from 04 to 20 percent.');
    if(typeof alpha!=='number'||!Number.isFinite(alpha)||Math.abs(alpha)>10)throw Error('Use a finite incidence from -10 to 10 degrees.');
    if(![0,1,2,4].includes(settings.resolution))throw Error('Choose mesh 0 (automatic), 1, 2 or 4.');
    if(!Number.isFinite(settings.maxSeconds)||settings.maxSeconds<1||settings.maxSeconds>600)throw Error('Use a time budget from 1 to 600 seconds.');
    return {sigma,naca,thickness,camber,position:camber?position:.4,alpha,settings};
  }
  const REGIME={partial:'Partial cavity',pair:'Partial cavities · both sides',upper:'Supercavity · lower side wetted',pocket:'Supercavity · partial cavity on the lower side',both:'Supercavity · both sides detached'};
  /* Curves for display and export, in the caller's orientation (a lower-side cavity is solved as its mirror image). */
  function curves(p,r,mirror){
    const {x,y,g,n,wall}=p,sg=mirror?-1:1,cp=i=>1-g[i]*g[i],pt=i=>[x[i],sg*y[i]],outline=[];
    for(const side of[1,-1])for(let k=0;k<=160;k++){const q=side>0?k:160-k,[a,b]=wall.at(Math.cos(Math.PI*q/320),side);if(side>0||k)outline.push([a,sg*b]);}
    let nose=0,up,lo,upper=[],lower=[];
    if(p.kind==='super'){
      const {iDu,iDl}=p,E=[r.length,sg*r.yEnd];for(let i=iDu;i>=0&&x[i]<r.length;i--)upper.push(pt(i));for(let i=iDl;i<=n&&x[i]<r.length;i++)lower.push(pt(i));upper.push(E);lower.push(E);
      nose=iDu+1+p.sw.slice(1,-1).findIndex(s=>s<=wall.sTip);
      up=[];for(let i=nose;i>=iDu;i--)up.push([x[i],cp(i)]);up.push([1,-r.sigma]);lo=[];for(let i=nose;i<=iDl;i++)lo.push([x[i],cp(i)]);if(x[iDl]<1)lo.push([1,-r.sigma]);
    }else{
      const {iE,iD}=p;for(let i=iD;i>=iE;i--)upper.push(pt(i));for(const s of reversed(p.cav)){const [a,b]=wall.pos(s);lower.push([a,sg*b]);}
      nose=iD+p.fore.findIndex(s=>s<=wall.sTip);up=[];for(let i=nose;i>=iD;i--)up.push([x[i],cp(i)]);up.push([x[iE],-r.sigma]);for(let i=iE;i>=0;i--)up.push([x[i],cp(i)]);lo=[];for(let i=nose;i<=n;i++)lo.push([x[i],cp(i)]);
    }
    const q=p.pocket,pocket=q&&{surface:Array.from(q.cav,(s,i)=>pt(q.i0+i)),wall:Array.from(q.cav,s=>{const [a,b]=wall.pos(s);return [a,sg*b];})};
    return {...(q?{pocket:{side:mirror?'upper':'lower',...r.pocket,...pocket}}:{}),section:outline,cavity:mirror?{upper:lower,lower:upper}:{upper,lower},pressure:mirror?{upper:lo,lower:up}:{upper:up,lower:lo}};
  }
  function solve(input={},hooks={}){
    const cfg=configuration(input),{sigma,camber,settings:st}=cfg,start=Date.now(),seconds=()=>(Date.now()-start)/1000;
    /* The cavity lies on the upper side of the calculation: a cavity on the lower side is solved in the mirrored frame. */
    const frame=mirror=>({mirror,wall:naca4(cfg.thickness,mirror?-camber:camber,cfg.position),alpha:(mirror?-1:1)*cfg.alpha*RAD});
    let {mirror,wall,alpha}=frame(!camber&&cfg.alpha<0);
    const notes=[],trials=[],solutions=[],warnings=[];let wetted=null,partial=null,steps=0,limit=Infinity;used=0;allowed=Infinity;
    const tell=row=>hooks.onProgress?.({phase:'cavity-panel',...row,elapsedSeconds:seconds()});
    guard=()=>{
      if(++steps>limit)fail('search limit reached','SEARCH_LIMIT');
      if(hooks.isCancelled?.())fail('Cancelled','CANCELLED');
      if(seconds()>st.maxSeconds)fail('The calculation reached its time budget.','TIME_BUDGET');
    };
    const result=(status,code,reason,extra={})=>({solver:'cavity-panel',version:VERSION,mode:'forward',status,code,reason,acceptedForDisplay:false,cavityPresent:false,scope:SCOPE,
      target:{sigma},geometry:{naca:cfg.naca,thickness:cfg.thickness,camber,camberPosition:cfg.position,alpha:cfg.alpha},settings:st,wetted,partialBranch:partial,solutions,trials,notes,warnings,experimentalValidation:false,elapsedSeconds:seconds(),...extra});
    const name=regime=>mirror&&regime!=='both'?{upper:'Supercavity · upper side wetted',partial:'Partial cavity · lower side',pair:REGIME.pair,pocket:'Supercavity · partial cavity on the upper side'}[regime]:REGIME[regime];
    const entry=(regime,p)=>{const r=report(p);return {regime,side:regime==='both'?'both':mirror?'lower':'upper',label:name(regime),...r,...(mirror?{CL:-r.CL,xDetachUpper:r.xDetachLower,xDetachLower:r.xDetachUpper,margin:{upper:r.margin.lower,lower:r.margin.upper}}:{}),unsteadyRange:r.length>UNSTEADY[0]&&r.length<UNSTEADY[1],...curves(p,r,mirror)};};
    /* Solve one branch, refine it, and keep it only when every admission check passes on the mesh shown. */
    function admit(regime,branch){
      const summary=v=>({meshFactor:v.meshFactor,nodes:v.nodes,length:v.length,CL:v.CL,CD:v.CD});
      let best=entry(regime,branch.p);const meshes=[summary(best)],{pressure,gap}=best.checks;
      if(pressure&&gap&&st.resolution!==1){                  // a solution that only misses a resolution check is judged on the finer mesh
        const target=st.resolution||2;
        try{tell({stage:'Mesh check, '+target+'x finer'});const fine=entry(regime,branch.refine(target));meshes.push(summary(fine));best=fine;}
        catch(e){if(e.code==='CANCELLED'||!e.code)throw e;const text=name(regime)+': the finer mesh was not completed ('+e.message.replace(/\.$/,'')+')'+(best.accepted?'; the standard mesh is shown.':'.');notes.push(text);if(best.accepted)warnings.push(text);}
      }
      best.meshes=meshes;if(meshes.length>1)best.meshChange={length:meshes[1].length-meshes[0].length,CL:meshes[1].CL-meshes[0].CL,CD:meshes[1].CD-meshes[0].CD};
      if(best.accepted){solutions.push(best);return true;}
      const c=best.checks,m=best.margin,low=m.upper&&(!m.lower||m.upper.value<=m.lower.value)?['upper',m.upper]:['lower',m.lower],why=[];
      if(!c.pressure)why.push('the liquid on the '+low[0]+' side falls below vapour pressure (Cp + sigma = '+low[1].value.toExponential(2)+' at x/c = '+low[1].x.toFixed(3)+')');
      if(!c.gap)why.push('the cavity surface cuts the section or itself (gap/c = '+best.minimumGap.toExponential(2)+' at x/c = '+best.minimumGapX.toFixed(3)+')');
      if(!c.closed)why.push('the two cavity surfaces cross behind the closure point');
      if(!c.field)why.push(best.normalVelocityEndShare>.5?'the cavity ends too bluntly for this closure model':'the flow field is not resolved on this mesh'+(st.resolution===1?'; a finer mesh may resolve it':''));
      notes.push(name(regime)+' found numerically but rejected: '+why.join('; ')+'.');trials.push(best);return false;
    }
    try{
      tell({stage:'Fully wetted flow'});guard();
      const coarse=solveWetted(wall,alpha,2),fine=solveWetted(wall,alpha,4),change=Math.abs(fine.cpMin-coarse.cpMin),outline=Array.from(fine.x,(v,i)=>[v,(mirror?-1:1)*fine.y[i]]);
      wetted={cpMin:fine.cpMin,xCpMin:fine.xMin,inceptionSigma:-fine.cpMin,cpMinMeshChange:change,CL:(mirror?-1:1)*fine.CL,CD:fine.CD,nodes:[coarse.nodes,fine.nodes]};
      const side=f=>{const a=[];fine.s.forEach((s,i)=>{if(f(s))a.push([fine.x[i],fine.cp[i]]);});return a;},up=reversed(side(s=>s>=wall.sTip)),lo=side(s=>s<=wall.sTip),pressure=mirror?{upper:lo,lower:up}:{upper:up,lower:lo};
      const lowestOf=f=>{let k=-1;fine.s.forEach((s,i)=>{if(f(s)&&(k<0||fine.cp[i]<fine.cp[k]))k=i;});return {cpMin:fine.cp[k],x:fine.x[k],distance:fromTip(wall,fine.s[k])};};
      const sides=camber?{upper:lowestOf(s=>s>wall.sTip),lower:lowestOf(s=>s<wall.sTip)}:null;if(sides)wetted.sides=sides;
      if(sigma+fine.cpMin>change)return result('fully-wetted','NO_CAVITY_REQUIRED','The fully wetted flow stays above vapour pressure everywhere on both meshes, so this model needs no cavity.',{acceptedForDisplay:true,section:outline,pressure});
      if(sigma+fine.cpMin>=0)return result('unresolved','WET_PREFLIGHT_MARGIN_UNRESOLVED','The lowest wetted pressure equals vapour pressure within the mesh uncertainty: this condition is at the inception limit.',{section:outline,pressure});
      /* Cavities on one side of the section, or starting from it: the partial cavity, then the supercavities. */
      const search=(sPeak,primary)=>{
        const dry=[],a=attempt(()=>partialBranch(wall,alpha,sigma,sPeak,tell,p=>{if(report(p).margin.lower?.value<0)dry.push(p);})),where=primary?'':mirror?' on the lower side':' on the upper side';let found=null;
        if(a.error)notes.push('Partial cavity'+where+': no converged solution ('+a.error+').');
        else if(a.value.p){found={found:true};admit('partial',a.value);}
        else if(a.value.short){
          found={found:false,shorterThan:a.value.short};
          if(primary){partial=found;return {short:a.value.short};}
          notes.push('Partial cavity'+where+': shorter than l/c = '+a.value.short.toFixed(2)+', the shortest one this model resolves.');
        }
        else{found={found:false,minimumSigma:a.value.minimum,atLength:a.value.minimumLength};notes.push(a.value.open?'Partial cavity'+where+': none up to l/c = '+a.value.minimumLength.toFixed(2)+' (sigma there '+a.value.minimum.toFixed(4)+').':'Partial cavity'+where+': none; this branch ends at sigma = '+a.value.minimum.toFixed(4)+' (l/c about '+a.value.minimumLength.toFixed(2)+'), above the target.');}
        if(primary)partial=found;
        /* Liquid below vapour pressure on the other side: a second cavity has to form there. */
        const failures=a.error?[a.code]:[],nearest=list=>list.reduce((a,b)=>report(b).margin.lower.value>report(a).margin.lower.value?b:a),second=(regime,list)=>{
          const b=attempt(()=>pocketBranch(wall,alpha,sigma,nearest(list),tell));
          if(b.error){failures.push(b.code);notes.push(name(regime)+': no converged solution ('+b.error+').');}
          else if(b.value.none)notes.push(name(regime)+': none, because '+b.value.none+'.');else admit(regime,b.value);
        };
        if(dry.length&&!solutions.length)second('pair',dry);
        const solved=solutions.length,family=supercavityFamily(wall,alpha,sigma,sPeak,tell);if(solved)limit=steps+SECOND_SEARCH;
        for(const regime of['upper','both','pocket']){
          try{if(regime==='pocket'){if(family.broken.length)second(regime,family.broken);break;}
            const b=attempt(()=>family[regime]());if(b.error){failures.push(b.code);notes.push(name(regime)+': no converged solution ('+b.error+').');if(b.code==='AT_NOSE'&&(regime==='upper'||!family.broken.length))break;}else if(admit(regime,b.value))break;
            else if(regime==='upper'&&trials[trials.length-1].checks.pressure){notes.push(name('both')+': not searched, because the liquid beside the one-sided cavity stays above vapour pressure.');break;}}
          catch(e){if(!solved||e.code!=='TIME_BUDGET'&&e.code!=='SEARCH_LIMIT')throw e;notes.push('The search for a second steady solution stopped at '+(e.code==='TIME_BUDGET'?'the time budget.':SECOND_SEARCH+' Newton steps.'));break;}
        }
        return {failures};
      };
      /* A symmetric section is searched from its suction side. A cambered one starts on the side with the lower
       * wetted pressure; the other side follows when it also lies below vapour pressure and nothing was found. */
      const from=!sides||sides.upper.cpMin<=sides.lower.cpMin?'upper':'lower',other=from==='upper'?'lower':'upper',below=sides&&sigma+sides[other].cpMin<0;
      if(sides)({mirror,wall,alpha}=frame(from==='lower'));
      const main=search(sides?sides[from].distance:Math.abs(fine.sMin),true);
      if(main.short)return result('unresolved','CAVITY_TOO_SHORT','Just below the inception limit the steady cavity is shorter than l/c = '+main.short.toFixed(2)+', the shortest one this model resolves. No shape is shown.',{section:outline,pressure});
      const failures=main.failures;
      if(below&&!solutions.length){({mirror,wall,alpha}=frame(from!=='lower'));failures.push(...search(sides[other].distance,false).failures);}
      const none=' This is not a prediction that cavitation is absent.',open=(code,reason)=>result('unresolved',code,reason+none,{section:outline,pressure});
      if(!solutions.length&&failures.includes('AT_NOSE'))return open('DETACHMENT_AT_NOSE','The search leads to a cavity that starts at the tip of the nose, which this version does not resolve.');
      if(!solutions.length&&failures.length)return open('SEARCH_NOT_CONVERGED','The search did not converge for every type of cavity, so this condition stays unresolved.');
      if(!solutions.length)return open('NO_ADMISSIBLE_STEADY_SOLUTION','No steady solution of this model passes every check at this condition.');
      if(solutions[0].unsteadyRange)warnings.push('Length/chord between 0.75 and 4/3: experiments report an oscillating cavity here (Brennen 1995, section 8.8). Read this as a steady reference state, not as a prediction.');
      if(solutions.some(v=>v.pocket))warnings.push('A second, partial cavity lies on the other side of the section. Its end is modelled in the same way as that of a partial cavity.');
      if(solutions.some(v=>v.regime==='partial'||v.regime==='pair'))warnings.push('Partial cavities depend on the closure model. Against published tables with another closure, lift differed by -6 to +3 % and drag by -7 to +7 %. In two water-tunnel experiments the cavity was much shorter than calculated at 6° and more.');
      if(!camber&&alpha===0&&solutions.some(v=>v.regime!=='both'&&v.regime!=='pair'))warnings.push('At zero incidence a cavity that differs between the two sides has an equally valid mirror image. The calculation does not decide between them.');
      if(below&&solutions[0].side===from)warnings.push('In fully wetted flow the '+other+' side also falls below vapour pressure. A cavity that starts there alone was not searched, because this solution already passes every check.');
      if(solutions.length>1)warnings.push('Two steady solutions exist at this condition. The calculation does not decide which one occurs; the first is drawn, the second is listed.');
      return result('cavity-solved','STEADY_SOLUTION_PASSED_CHECKS','A steady solution was found at the target cavitation number and passes every check.',{acceptedForDisplay:true,cavityPresent:true});
    }catch(e){
      if(e.code!=='CANCELLED'&&e.code!=='TIME_BUDGET')throw e;
      return result(e.code==='CANCELLED'?'cancelled':'budget-exhausted',e.code,e.message,{solutions:[]});
    }finally{guard=()=>{};}
  }
  return {VERSION,SCOPE,REGIME,UNSTEADY,configuration,solve,
    parts:{naca4,spaced,influence,velocity,streamFunction,settleTail,solveLinear,leastSquares,solveWetted,supercavity,superGuess,partialCavity,partialGuess,detachment,cavityEnd,report,solveSupercavity,solvePartial,Problem,pocketWall,solvePocket,pocketBranch}};
});
