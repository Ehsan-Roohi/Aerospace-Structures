/* Steady cavity panel method for NACA four-digit sections (wetted, partial cavity, supercavity).
 *
 * Linear-strength vortex panels with the stream-function boundary condition on ONE closed contour:
 * the wetted wall plus the cavity surface. Flow tangency on wall and cavity, the prescribed cavity
 * speed, smooth (Brillouin-Villat) detachment and a rounded cavity end with a stagnation point are
 * solved together by Newton's method for a GIVEN cavitation number. Cavity length, shape and
 * detachment are results, and the regime is found, not prescribed.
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
  const VERSION='0.4.0',Q=1/(2*Math.PI),RAD=Math.PI/180;
  const SCOPE='Steady inviscid 2-D free-streamline solution. The cavity end is modelled: rounded, with a stagnation point. No viscosity, cloud shedding, re-entrant jet, erosion or experimental accuracy qualification.';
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
  /* The same with cubics; the slope at a point is that of the parabola through it and its neighbours. */
  function smooth(x,xp,fp){
    const n=xp.length;if(x<=xp[0])return fp[0];if(x>=xp[n-1])return fp[n-1];
    let lo=0,hi=n-1;while(hi-lo>1){const k=(lo+hi)>>1;if(xp[k]<=x)lo=k;else hi=k;}
    const rise=i=>(fp[i+1]-fp[i])/(xp[i+1]-xp[i]),h=xp[hi]-xp[lo],t=(x-xp[lo])/h,s=rise(lo);
    const m0=lo>0?rise(lo-1)+(s-rise(lo-1))*(xp[lo]-xp[lo-1])/(xp[hi]-xp[lo-1]):s,m1=hi<n-1?s+(rise(hi)-s)*h/(xp[hi+1]-xp[lo]):s;
    return fp[lo]+h*t*(m0+t*((3*s-2*m0-m1)+t*(m0+m1-2*s)));
  }
  const reversed=a=>a.slice().reverse();
  /* Gaussian elimination with partial pivoting; A (n x n, by rows) and b are overwritten. Four pivot rows at a time are taken off the rows below
   * them: the same operations in the same order as one at a time, with fewer passes through memory. */
  function solveLinear(A,b,n){
    for(let k0=0;k0<n;k0+=4){
      const e=Math.min(n,k0+4);
      for(let k=k0;k<e;k++){                                  // the pivot columns
        const rk=k*n;let p=k,big=Math.abs(A[rk+k]);
        for(let i=k+1;i<n;i++){const v=Math.abs(A[i*n+k]);if(v>big){big=v;p=i;}}
        if(!(big>0)||!Number.isFinite(big))fail('Singular linear system');
        if(p!==k){const rp=p*n;for(let j=k0;j<n;j++){const v=A[rk+j];A[rk+j]=A[rp+j];A[rp+j]=v;}const v=b[k];b[k]=b[p];b[p]=v;}
        const d=1/A[rk+k];
        for(let i=k+1;i<n;i++){const ri=i*n,f=A[ri+k]*=d;for(let j=k+1;j<e;j++)A[ri+j]-=f*A[rk+j];}
      }
      for(let k=k0;k<e;k++)for(let i=k+1;i<e;i++){const ri=i*n,rk=k*n,f=A[ri+k];for(let j=e;j<n;j++)A[ri+j]-=f*A[rk+j];b[i]-=f*b[k];}
      const r0=k0*n,r1=r0+n,r2=r1+n,r3=r2+n,b0=b[k0],b1=b[k0+1],b2=b[k0+2],b3=b[k0+3];
      for(let i=e;i<n;i++){                                   // the rows below
        const ri=i*n,f0=A[ri+k0],f1=A[ri+k0+1],f2=A[ri+k0+2],f3=A[ri+k0+3];
        for(let j=e;j<n;j++)A[ri+j]=A[ri+j]-f0*A[r0+j]-f1*A[r1+j]-f2*A[r2+j]-f3*A[r3+j];
        b[i]=b[i]-f0*b0-f1*b1-f2*b2-f3*b3;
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
  /* ln(z-s) integrated against 1 and s/L over a panel of length L whose first end lies at -xi (along) and eta (across) from the
   * field point, seen from at least 10 L away: series about the middle of the panel. The closed form loses 1e-16/L there. */
  function farPanel(L,xi,eta){
    const a=.5*L,c=xi-a,m=c*c+eta*eta,ur=a*c/m,ui=-a*eta/m;let pr=1,pi=0,even=0,odd=0;                // u = a/(c+i*eta), |u| < 0.05
    for(let k=1;k<=8;k++){const t=pr*ur-pi*ui;pi=pr*ui+pi*ur;pr=t;if(k%2)odd+=pr/(k*(k+2));else even+=pr/(k*(k+1));}
    const I0=L*(.5*Math.log(m)-even);return [I0,.5*I0-a*odd];
  }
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
          let I0=(L-xi)*lb+xi*la-L+eta*beta,w1=(.5*(rb2*lb-ra2*la)-.25*(rb2-ra2)+xi*I0)/L;
          if(L<1e-3&&(xi-.5*L)**2+eta*eta>100*L*L)[I0,w1]=farPanel(L,xi,eta);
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

  // ------------------------------------------------------------------ closure
  /* The end of a cavity is rounded and has a stagnation point. The speed is constant up to a short zone at the end and falls
   * there as q = qc*sqrt(1-xi^2), xi = 0..1 along the zone, the speed at the rear of a round body. The zone is half as long as
   * the cavity is thick where the zone starts (a half circle), or as long as it is thick for a cavity that ends on the wall (a
   * quarter circle). Its length is an unknown of the Newton system and this rule is the equation for it; no number is fitted.
   * The stations of the zone keep their angle, CELLS of them on the standard mesh. Those ahead of the zone slide along, less
   * and less over SLIDE zone lengths.
   * The zone of a very thin cavity on the wall is too small to matter: its thickness grows like c*sqrt(d) with the distance d from
   * the end, so that the zone is about 1.6*c^2 long. Below POINT chords it is left out: the speed is constant up to the end itself. */
  const CELLS=10,SLIDE=6,POINT=1e-5,POINT_CELL=3e-5;
  const slow=xi=>Math.sqrt(Math.max(0,1-Math.min(1,Math.max(0,xi))**2));
  const capCells=m=>Math.max(3,Math.round(CELLS*m)),capCell=(zone,m)=>zone*Math.sin(.5*Math.PI/capCells(m))*m;   // cell at the start of the zone, for spaced(), which divides by m
  /* Distances from the end, from 0 to the length of the zone (or to 'reach' if that is shorter), equally spaced in angle. */
  function capStations(zone,m,reach=zone,cells=0){const a=Math.acos(1-Math.min(reach,zone)/zone),N=cells||Math.max(2,Math.round(capCells(m)*a/(.5*Math.PI)));return Array.from({length:N+1},(_,i)=>i===N?Math.min(reach,zone):zone*(1-Math.cos(a*i/N)));}
  /* How far a node at distance d from the end moves away from it per unit growth of the zone. */
  const slide=(d,zone,room)=>d<=zone?d/zone:Math.max(0,1-(d-zone)/Math.min(SLIDE*zone,.8*room));
  /* Abscissa for shapes with a round end, where the thickness goes like the root of the distance: 0 at the start, 1 at the end. */
  const round=t=>1-Math.sqrt(Math.max(0,1-t));
  /* Solves again on a mesh made for the zone when its length has changed much from the starting value. */
  function rebuilt(make,o,next){
    let p=make(o);
    for(let k=0;k<6&&(Math.abs(Math.log(p.grown))>.08||p.pocket&&Math.abs(Math.log(p.pocket.grown))>.08);k++)p=make(next(p));
    return p;
  }

  // ------------------------------------------------------------------ Newton core
  /* Contour with fixed wall nodes, movable cavity nodes and a prescribed speed gamma = qc*(G0 + A*G1) at the cavity nodes.
   * second: law, qc, A and ramp of a second cavity. A is an unknown when 'ramp' is set (linear law of a start, see wallCavity).
   * zones: closure zones, each with its length, the motion dx, dy of its nodes per unit length, the stations 'cut' whose speed
   * depends on the length, and the rule for the length: tie(x,y) = its residual 'value' and gradient ax, ay at some nodes.
   * pairs: common stations a, b of the two surfaces near the end of a supercavity. The difference of their two equations is
   * thickness*W, W being the velocity between the surfaces, and vanishes also for surfaces that stick together or have
   * changed places. So it is divided by the thickness h (times its starting value h0), which has to stay positive.
   * teWet: the coincident first/last node is a wetted trailing edge. */
  const EDGE=n=>[[0,1],[1,-2],[2,1],[n,-1],[n-1,2],[n-2,-1]];  // wetted trailing edge: the same second difference of the speed on both sides
  class Problem{
    constructor({x,y,alpha,wet,law,move,teWet,qc,ramp=false,A=0,second=null,zones=[],pairs=[]}){
      const N=x.length;Object.assign(this,{x,y,alpha,N,n:N-1,wet,law,move,teWet,qc,ramp,A,second,zones,pairs,psi0:0,g:new Float64Array(N),history:[]});
      this.at={qc:wet.length+move.length,second:wet.length+move.length+2+(ramp?1:0),zones:this.n+(teWet?2:0)};this.M=this.at.zones+zones.length;
      if(this.at.second+(second?second.ramp?2:1:0)!==this.at.zones)fail('the mesh does not fit the cavity');
      this.C=new Float64Array(N*N);this.Dx=new Float64Array(N*N);this.Dy=new Float64Array(N*N);
    }
    applyLaw(){for(const t of[this,this.second])if(t)for(const [i,g0,g1]of t.law)this.g[i]=t.qc*(g0+t.A*g1);}
    /* Wall speeds that best satisfy tangency for the starting shape. */
    initialSpeeds(){
      this.applyLaw();const {N,n,x,y,g,C,wet}=this,given=this.second?[...this.law,...this.second.law]:this.law,m=n+(this.teWet?2:0),ca=Math.cos(this.alpha),sa=Math.sin(this.alpha);
      influence(x,y,null,n,C);
      const cols=Array.from(wet,j=>{const c=new Float64Array(m);for(let i=0;i<n;i++)c[i]=C[i*N+j];if(this.teWet){if(j===0||j===n)c[n]=1;for(const [k,v]of EDGE(n))if(k===j)c[n+1]=v;}return c;}),one=new Float64Array(m),b=new Float64Array(m);
      one.fill(-1,0,n);cols.push(one);
      for(let i=0;i<n;i++){let v=y[i]*ca-x[i]*sa;for(const [j]of given)v+=C[i*N+j]*g[j];b[i]=-v;}
      const z=leastSquares(cols,b);wet.forEach((j,k)=>{g[j]=z[k];});this.psi0=z[wet.length];
    }
    /* Residual; the influence matrix and its shape derivative are kept for the Jacobian. */
    residual(){
      this.applyLaw();const {N,n,x,y,g,C}=this,r=new Float64Array(this.M),ca=Math.cos(this.alpha),sa=Math.sin(this.alpha);
      influence(x,y,g,n,C,this.Dx,this.Dy);
      for(let i=0;i<n;i++){let v=y[i]*ca-x[i]*sa-this.psi0;for(let j=0,k=i*N;j<N;j++,k++)v+=C[k]*g[j];r[i]=v;}
      for(const q of this.pairs){q.h=y[q.a]-y[q.b];q.d=r[q.a]-r[q.b];r[q.a]=q.d*q.h0/q.h;}
      if(this.teWet){r[n]=g[0]+g[n];r[n+1]=(g[0]-2*g[1]+g[2])-(g[n]-2*g[n-1]+g[n-2]);}
      this.zones.forEach((t,q)=>{r[this.at.zones+q]=t.tie(x,y).value;});
      return r;
    }
    jacobian(){
      const {N,n,M,C,Dx,Dy,x,y,wet,move,zones,at}=this,J=new Float64Array(M*M),gx=-Math.sin(this.alpha),gy=Math.cos(this.alpha),nw=wet.length;
      const cavities=[[this,at.qc,at.qc+2]];if(this.second)cavities.push([this.second,at.second,at.second+1]);
      for(let i=0;i<n;i++){
        const r=i*M,c=i*N,moved=(j,dx,dy)=>Dx[c+j]*dx+Dy[c+j]*dy+(j===i?gx*dx+gy*dy:0);
        for(let k=0;k<nw;k++)J[r+k]=C[c+wet[k]];
        for(let k=0;k<move.length;k++){const {nodes,dx,dy}=move[k];let v=0;for(const j of nodes)v+=moved(j,dx,dy);J[r+nw+k]=v;}
        for(const [t,kq,kA]of cavities){let dq=0,da=0;for(const [j,g0,g1]of t.law){dq+=C[c+j]*(g0+t.A*g1);da+=C[c+j]*g1;}J[r+kq]=dq;if(t.ramp)J[r+kA]=t.qc*da;}
        J[r+at.qc+1]=-1;
        zones.forEach((z,q)=>{
          let v=0;z.nodes.forEach((j,p)=>{v+=moved(j,z.dx[p],z.dy[p]);});
          for(const [k,sign,d]of z.cut){const u=d/z.length;if(u>0&&u<1)v-=C[c+this.law[k][0]]*this.qc*sign*(1-u)*Math.sqrt(u/(2-u))/z.length;}
          J[r+at.zones+q]=v;
        });
      }
      for(const q of this.pairs){
        const ra=q.a*M,rb=q.b*M,f=q.h0/q.h,e=q.d*q.h0/(q.h*q.h);
        for(let k=0;k<M;k++)J[ra+k]=(J[ra+k]-J[rb+k])*f;J[ra+nw+q.ka]-=e;J[ra+nw+q.kb]+=e;
      }
      if(this.teWet){const k=new Map(Array.from(wet,(j,k)=>[j,k]));J[n*M+k.get(0)]=J[n*M+k.get(n)]=1;for(const [j,v]of EDGE(n))J[(n+1)*M+k.get(j)]=v;}
      zones.forEach((t,q)=>{
        const r=(at.zones+q)*M,{nodes,ax,ay}=t.tie(x,y),along=(j,dx,dy)=>nodes.reduce((v,i,p)=>i===j?v+ax[p]*dx+ay[p]*dy:v,0);
        move.forEach((w,k)=>{for(const j of w.nodes)J[r+nw+k]+=along(j,w.dx,w.dy);});
        zones.forEach((z,e)=>{let v=0;z.nodes.forEach((j,p)=>{v+=along(j,z.dx[p],z.dy[p]);});J[r+at.zones+e]=v;});
      });
      return J;
    }
    step(z,f){
      const {wet,move,g,x,y,at}=this,nw=wet.length,shift=(j,d,dx,dy)=>{x[j]+=d*dx;y[j]+=d*dy;};
      wet.forEach((j,k)=>{g[j]+=f*z[k];});move.forEach((w,k)=>{for(const j of w.nodes)shift(j,f*z[nw+k],w.dx,w.dy);});
      this.qc+=f*z[at.qc];this.psi0+=f*z[at.qc+1];if(this.ramp)this.A+=f*z[at.qc+2];
      if(this.second){this.second.qc+=f*z[at.second];if(this.second.ramp)this.second.A+=f*z[at.second+1];}
      this.zones.forEach((t,q)=>{const d=f*z[at.zones+q];t.length+=d;t.nodes.forEach((j,p)=>shift(j,d,t.dx[p],t.dy[p]));for(const [k,sign,a]of t.cut)this.law[k][1]=sign*slow(1-a/t.length);});
    }
    /* Everything a step changes, and back to it. */
    state(){return {x:this.x.slice(),y:this.y.slice(),g:this.g.slice(),own:[this.qc,this.psi0,this.A],second:this.second&&[this.second.qc,this.second.A],zones:this.zones.map(t=>[t.length,t.cut.map(([k])=>this.law[k][1])])};}
    restore(s){
      this.x.set(s.x);this.y.set(s.y);this.g.set(s.g);[this.qc,this.psi0,this.A]=s.own;if(s.second)[this.second.qc,this.second.A]=s.second;
      this.zones.forEach((t,q)=>{const [length,speeds]=s.zones[q];t.length=length;t.cut.forEach(([k],i)=>{this.law[k][1]=speeds[i];});});
    }
    /* Largest fraction of the step z that keeps the changes small: displacements within dmax, cavity speeds within 0.1, a common
     * station loses at most 80 % of its thickness, a zone changes by at most 40 % of its length. */
    fraction(z,dmax){
      const {at}=this,nw=this.wet.length;let f=1,big=0;for(let k=nw;k<at.qc;k++)big=Math.max(big,Math.abs(z[k]));
      if(big>dmax)f=dmax/big;const most=(v,limit)=>{if(Math.abs(v)*f>limit)f=limit/Math.abs(v);};
      most(z[at.qc],.1);for(const q of this.pairs){const dh=z[nw+q.ka]-z[nw+q.kb];if(dh*f<-.8*q.h)f=-.8*q.h/dh;}
      if(this.second)most(z[at.second],.1);this.zones.forEach((t,q)=>most(z[at.zones+q],.4*t.length));
      return f;
    }
    /* Close to an end on the wall the flow nearly stands still. There the equations have false solutions with single nodes on the wrong side
     * of the wall: the end of the cavity is folded. */
    folded(){return this.zones.some(t=>t.end&&t.end.some(([k,bx,by,nx,ny])=>!((this.x[k]-bx)*nx+(this.y[k]-by)*ny>0)));}
    /* Damped Newton. The first steps may raise the residual, later ones must lower it. A run without progress is given up early, but not
     * close to a solution: where a closure zone is tiny a full step can raise the residual once and converge after that, so a few full
     * steps are tried first. */
    solve(tol=1e-11,maxit=60,dmax=.03){
      const size=r=>r.reduce((a,v)=>Math.max(a,Math.abs(v)),0),norm=r=>Math.sqrt(r.reduce((a,v)=>a+v*v,0));
      let r=this.residual(),res=size(r);this.history=[res];
      const full=()=>{
        if(!(res<1e-4))return false;const keep=this.state();r=this.residual();
        for(let k=0,v=res;k<6&&v<.01;k++){
          if(++used>allowed)fail('no convergence within the allotted steps','GIVEN_UP');const z=solveLinear(this.jacobian(),r.map(q=>-q),this.M);
          this.step(z,this.fraction(z,dmax));r=this.residual();v=size(r);this.history.push(v);if(v<tol){res=v;return true;}
        }
        this.restore(keep);return false;
      };
      for(let it=0;it<maxit&&!(res<tol);it++){
        guard();if(it>=20&&res>.3*Math.min(...this.history.slice(0,-8))){if(res<1e-9||full())break;fail('Newton stopped making progress: residual '+res.toExponential(2));}
        const z=solveLinear(this.jacobian(),r.map(v=>-v),this.M),keep=this.state(),norm0=norm(r),late=it>=8;let f=this.fraction(z,dmax),done=false;
        for(let k=0;k<12&&!done;k++){
          if(++used>allowed)fail('no convergence within the allotted steps','GIVEN_UP');this.step(z,f);r=this.residual();const v=norm(r);
          if(Number.isFinite(v)&&v<(late?1-1e-3*f:1.5)*norm0)done=true;else{this.restore(keep);f*=.5;}
        }
        if(!done){if(res<1e-9||full())break;fail('Newton line search failed at iteration '+it);}
        res=size(r);this.history.push(res);
      }
      if(!(res<Math.max(tol,1e-9)))fail('Newton did not converge: residual '+res.toExponential(2));
      if(this.folded())fail('the end of the cavity is folded');
      return this;
    }
    release(){this.C=this.Dx=this.Dy=null;return this;}      // converged problems keep only the solution
  }

  // ------------------------------------------------------------------ cavities that end on the wall
  /* Distance along the wall from the forward-most point: the length scale at a detachment point. */
  const fromTip=(wall,s)=>Math.abs(s-wall.sTip);
  const reach=(wall,s)=>Math.max(fromTip(wall,s),.3*wall.nose);  // the same for a partial cavity; keeps the mesh finite when its start passes the nose
  /* Stations from the start sD of a cavity to its end sE: larger s on the upper side, smaller s for a pocket on the lower side.
   * 'ramp' marks the simpler law of a first start: the speed falls linearly over the last 15 % to an end value (1-A)*qc that is an
   * unknown. That cavity ends tangentially and Newton's method finds it from a rough shape; its shape starts the rounded end. */
  const RAMP=.15;
  function wallCavity(sD,sE,{ramp=false,guess=null,extra=[]},hD,hE,hc,growth,m,cells=0){
    const d=Math.sign(sE-sD),l=d*(sE-sD),length=ramp?RAMP*l:Math.min(.4*l,guess.zone*(l/guess.l)**(guess.power||2)),point=!ramp&&length<(guess.point?1.5:1)*POINT,zone=point?0:length,sT=sE-d*zone,q={sD,sE,sT,zone,ramp,point,guess,d,l};
    if(point)hE=Math.min(hE,POINT_CELL);
    if(ramp||point)return {...q,hEnd:hE,s:spaced(sD,sE,[[sE,hE],[sD,hD],...extra,...(ramp?[[sT,2*hE]]:[])],hc,growth,m,cells)};
    const hT=capCell(zone,m),cap=reversed(capStations(zone,m).map(v=>sE-d*v));
    return {...q,hEnd:Math.min(hE,hT),s:[...spaced(sD,sT,[[sT,hT],[sD,hD],...extra],hc,growth,m,cells&&cells-cap.length+1),...cap.slice(1)]};
  }
  /* Places the nodes of a cavity on the wall (stations q.cav in the order of the contour, from node i0 on) and returns its speed law, the
   * displacements along the wall normal and the closure zone. 'thick' scales the rough shape of a first start. A shape taken from another
   * length is made thicker or thinner with it, so that its end fits the new zone (see closure: thickness^2 ~ zone*distance from the end).
   * 'end' lists the nodes of the zone, each with its foot and normal on the wall. */
  function placeOnWall(wall,q,i0,x,y,thick){
    const {cav,sD,sE,sT,zone,ramp,point,guess,d,l}=q,F=guess&&!ramp&&!point?Math.sqrt(zone/guess.zone*l/guess.l):1,shape=t=>guess?F*smooth(round(t),guess.t,guess.h):thick*l*4*t**1.2*(1-t)**1.5,law=[],move=[],z={length:zone,nodes:[],dx:[],dy:[],cut:[],end:[]};
    cav.forEach((s,i)=>{
      const k=i0+i,[bx,by]=wall.pos(s),xi=point?0:Math.max(0,d*(s-sT))/zone;x[k]=bx;y[k]=by;
      if(ramp)law.push([k,-d,d*xi]);else if(s!==sE)law.push([k,-d*slow(xi),0]);   // the rounded end lies in a corner of the flow: its speed is an unknown and comes out as zero
      if(s===sD||s===sE)return;
      const [nx,ny]=wall.normal(s),w=point?0:slide(d*(sE-s),zone,l-zone),h=shape(d*(s-sD)/l);x[k]+=h*nx;y[k]+=h*ny;
      move.push({nodes:[k],dx:nx,dy:ny});if(xi>0)z.end.push([k,bx,by,nx,ny]);
      if(w){z.nodes.push(k);z.dx.push(-d*w*ny);z.dy.push(d*w*nx);}      // along the wall, whose tangent is (ny,-nx)
      if(s===sT&&!point){const o={nodes:[k],ax:[nx+d*ny],ay:[ny-d*nx]},c=-(bx*nx+by*ny)-d*(bx*ny-by*nx)-zone;z.tie=(X,Y)=>({...o,value:o.ax[0]*X[k]+o.ay[0]*Y[k]+c});}      // thickness minus length
    });
    return {law,move,zone:ramp||point?null:z};
  }
  /* Stations and heights above the wall of the converged cavity; its nodes slid along the wall while the zone changed. */
  function settled(wall,q,z,i0,x,y){
    const zone=z?z.length:q.zone,grow=zone-q.zone,cav=z?Float64Array.from(q.cav,s=>s-q.d*grow*slide(q.d*(q.sE-s),q.zone,q.l-q.zone)):Float64Array.from(q.cav);
    const h=cav.map((s,i)=>{if(i===0||i===cav.length-1)return 0;const [bx,by]=wall.pos(s),[nx,ny]=wall.normal(s);return (x[i0+i]-bx)*nx+(y[i0+i]-by)*ny;}),out={cav,h,zone,sT:q.sE-q.d*zone,grown:zone/q.zone,ramp:q.ramp,point:q.point};
    if(q.point){                                             // the zone left out, from the thickness close to the end
      let a=0,b=0;cav.forEach((s,i)=>{const e=q.d*(q.sE-s)/q.hEnd;if(e>3&&e<40){a+=h[i]*Math.sqrt(e*q.hEnd);b+=e*q.hEnd;}});
      out.zone=Math.max(1e-3*POINT,a>0?1.6*(a/b)**2:0);out.grown=Math.max(1,out.zone/(1.5*POINT));
    }
    return out;
  }
  /* Shape of such a cavity from its start to its end, to start a neighbouring case. After a start with the linear law the length of the
   * zone is estimated from the thickness. */
  function wallGuess({cav,h,zone,ramp,point},sD,sE,qc,A){
    const l=Math.abs(sE-sD),ahead=Math.abs(cav[0]-sD)<Math.abs(cav[0]-sE),order=a=>ahead?Array.from(a):Array.from(a).reverse(),H=Math.max(...h);if(!(H>0))fail('the cavity has no thickness');
    return {t:order(cav).map(s=>round(Math.abs(s-sD)/l)),h:order(h),qc,A,l,point,zone:ramp?H*Math.min(.8,22*H/(l+25*H)):zone};
  }
  /* Wall stations from s0 (upper detachment) round the nose to s1, with a pocket, a partial cavity on the lower side, from sd to se < sd on the way. */
  function pocketWall(wall,s0,s1,h0,h1,hN,{sd,se,ramp=false,guess=null,hD=.0003,hE=.004},hw,growth,m,cells=[]){
    if(!(sd<wall.sTip-.05*wall.nose&&se<sd-.004&&se>wall.smin+.004))fail('the search left the range of the model');
    const l=sd-se;hE=Math.min(hE,.015*l);hD=Math.min(hD,.021*fromTip(wall,sd));
    const front=spaced(s0,sd,[[s0,h0],[0,hN],[sd,hD]],hw,growth,m,cells[0]),q=wallCavity(sd,se,{ramp,guess},hD,hE,Math.min(.015,.08*l),growth,m,cells[1]),cav=q.s,rear=spaced(se,s1,[[se,q.hEnd],[s1,h1]],hw,growth,m,cells[2]);
    return {...q,s:[...front,...cav.slice(1),...rear.slice(1)],front,cav,rear,sd,se,cells:[front,cav,rear].map(v=>v.length-1)};
  }
  /* Adds the pocket q, whose first node has the index i0, to the parts of a problem. */
  function addPocket(wall,q,i0,x,y,qc,move){
    const e=placeOnWall(wall,q,i0,x,y,.01);q.i0=i0;q.i1=i0+q.cav.length-1;move.push(...e.move);
    return {second:{law:e.law,qc:q.guess?q.guess.qc:qc,A:q.ramp?q.guess?q.guess.A:.35:0,ramp:q.ramp},zones:e.zone?[e.zone]:[],wetted:i=>i<q.i0||i>q.i1||i===q.i1&&!q.ramp};
  }
  const settlePocket=p=>{const q=p.pocket;if(q)Object.assign(q,settled(p.wall,q,q.ramp||q.point?null:p.zones[p.zones.length-1],q.i0,p.x,p.y),{qc:p.second.qc,A:p.second.A});return p;};
  const pocketGuess=p=>wallGuess(p.pocket,p.pocket.sd,p.pocket.se,p.second.qc,p.second.A);

  // ------------------------------------------------------------------ supercavity
  /* Close to the nose the cavity follows the wall, y ~ sqrt(x), or its form for a nose turned by the mean line.
   * This part is taken out before a shape is interpolated to a new start; otherwise the start has a kink at
   * the detachment point. */
  function nosePart(wall,x){
    if(!(x<.3))return 0;
    const b=1.4845*wall.thickness*Math.sin(wall.noseAngle);
    return 1.4845*wall.thickness*Math.cos(wall.noseAngle)*(.5*(b+Math.sqrt(Math.max(0,b*b+4*x))))*(1-x/.3)**2;
  }
  /* Cavity that detaches at sDu (upper) and sDl (lower) and ends at x = 'length', behind the section. In the closure zone, from
   * xT = length - zone on, both surfaces share their stations. sDl = wall.smin is the trailing edge; without a guess the
   * stored shapes start the solution. */
  const supercavity=(wall,alpha,sDu,sDl,length,o={})=>rebuilt(v=>superMesh(wall,alpha,sDu,sDl,length,v),o.guess?o:{...o,guess:storedShape(wall,alpha,sDl,length)},p=>({...o,guess:superGuess(p),...(p.pocket?{pocket:{...o.pocket,guess:pocketGuess(p)}}:{})}));
  function superMesh(wall,alpha,sDu,sDl,length,{guess,m=1,hD=.0006,hN=noseSize(wall,.003),hw=.03,hc=.06*Math.max(1,length/8),growth=.12,cells=[],pocket=null}){
    if(!(sDu>wall.sTip&&sDu<.95*wall.smax&&sDl>=wall.smin&&sDl<wall.sTip-.05*wall.nose&&length>1.002&&length<400))fail('the search left the range of the model');
    const hu=Math.min(hD,.03*fromTip(wall,sDu)),hl=Math.min(hD,.03*fromTip(wall,sDl)),pu=wall.pos(sDu),pl=wall.pos(sDl),bag=pocket&&pocketWall(wall,sDu,sDl,hu,hl,Math.min(hN,noseSize(wall,.0015)),pocket,hw,growth,m,cells[4]),sw=bag?bag.s:spaced(sDu,sDl,[[sDu,hu],[0,hN],[sDl,hl]],hw,growth,m,cells[0]);
    const Lu=length-pu[0],Ll=length-pl[0],zone=Math.min(.3*Lu,guess.zone),xT=length-zone,hT=capCell(zone,m),cap=capStations(zone,m).map(v=>length-v),above=spaced(xT,pu[0],[[pu[0],hu],[xT,hT]],hc,growth,m,cells[2]);
    /* The lower surface can start inside the zone or close ahead of it, at the trailing edge. Then it has stations of its own that stay in
     * place, so that the zone may pass the trailing edge. A search keeps the kind of mesh it has (cells[3] = 0: no stations ahead of the
     * zone) as long as it can, because a change makes the equations jump. */
    const two=(xT-pl[0])/zone>(cells[3]===undefined?.3:cells[3]>0?.15:.6),below=two?spaced(pl[0],xT,[[pl[0],hl],[xT,hT]],hc,growth,m,cells[3]):[pl[0]],lowCap=two?cap:capStations(Math.max(zone,Ll),m,Ll,cells[3]===0?cells[5]:0).map(v=>length-v);
    const xu=[...cap,...above.slice(1)],xl=[...below.slice(0,-1),...reversed(lowCap)],nu=xu.length,nl=xl.length,nw=sw.length-2,N=nu+nw+nl,n=N-1,iDu=nu-1,iDl=nu+nw,iT=cap.length-1,x=new Float64Array(N),y=new Float64Array(N);
    const {yE,qc}=guess,y0=pu[1]-nosePart(wall,pu[0]);
    xu.forEach((v,i)=>{const t=(v-pu[0])/Lu;x[i]=v;y[i]=smooth(round(t),guess.tu,guess.du)+y0+(yE-y0)*t+nosePart(wall,v);});
    for(let i=0;i<nw;i++)[x[nu+i],y[nu+i]]=wall.pos(sw[i+1]);
    xl.forEach((v,i)=>{const t=(v-pl[0])/Ll;x[iDl+i]=v;y[iDl+i]=smooth(round(t),guess.tl,guess.dl)+pl[1]+(yE-pl[1])*t;});
    x[0]=x[n]=length;y[0]=y[n]=yE;[x[iDu],y[iDu]]=pu;[x[iDl],y[iDl]]=pl;
    const law=[],move=[],wet=[],pairs=[],z={length:zone,nodes:[],dx:[],dy:[],cut:[]},speed=v=>slow((v-xT)/zone);
    for(let i=0;i<=iDu;i++)law.push([i,-speed(x[i]),0]);for(let i=iDl;i<=n;i++){if(!two)z.cut.push([law.length,1,length-x[i]]);law.push([i,speed(x[i]),0]);}
    for(let i=1;i<iDu;i++)move.push({nodes:[i],dx:0,dy:1});for(let i=iDl+1;i<n;i++)move.push({nodes:[i],dx:0,dy:1});move.push({nodes:[0,n],dx:0,dy:1});
    const slides=(from,to,room)=>{for(let i=from;i<to;i++){const w=slide(length-x[i],zone,room);if(w){z.nodes.push(i);z.dx.push(-w);z.dy.push(0);}}};slides(1,iDu,xT-pu[0]);if(two)slides(iDl+1,n,xT-pl[0]);
    if(two){
      z.tie=(X,Y)=>({nodes:[iT,n-iT],ax:[1,0],ay:[.5,-.5],value:X[iT]+.5*(Y[iT]-Y[n-iT])-length});
      for(let i=1;i<=iT;i++){                                // the start needs surfaces that are apart
        const b=n-i,least=.4*zone*speed(x[i]);if(!(y[i]-y[b]>least)){const c=.5*(y[i]+y[b]),h=.5*Math.max(least,.02*zone);y[i]=c+h;y[b]=c-h;}
        pairs.push({a:i,b,ka:i-1,kb:iDu-1+(b-iDl-1),h0:y[i]-y[b]});
      }
    }else z.tie=(X,Y)=>{                                     // the lower surface where the zone starts: between two of its stations, or its first node
      const v=X[iT];let j=iDl;while(j<n-1&&X[j+1]<=v)j++;const inside=v>X[iDl],s=inside?(Y[j+1]-Y[j])/(X[j+1]-X[j]):0,w=inside?(v-X[j])/(X[j+1]-X[j]):0;
      return {nodes:[iT,j,j+1],ax:[1-.5*s,0,0],ay:[.5,-.5*(1-w),-.5*w],value:v+.5*(Y[iT]-(1-w)*Y[j]-w*Y[j+1])-length};
    };
    const extra=bag&&addPocket(wall,bag,iDu+bag.front.length-1,x,y,qc,move);for(let i=iDu+1;i<iDl;i++)if(!extra||extra.wetted(i))wet.push(i);
    const p=new Problem({x,y,alpha,wet,law,move,teWet:false,qc,second:extra?extra.second:null,zones:[z,...(extra?extra.zones:[])],pairs});
    p.initialSpeeds();p.solve();for(let i=1;i<=n;i++)if((i<=iDu||i>iDl)&&!(i<=iDu?x[i]<x[i-1]:x[i]>x[i-1]))fail('the end of the cavity does not settle');
    Object.assign(p.release(),{kind:'super',iDu,iDl,sw,wall,length,zone:z.length,grown:z.length/zone,sDu,sDl,xT:length-z.length,m,pocket:bag,cells:[sw,cap,above,below].map(v=>v.length-1)});if(bag)p.cells[4]=bag.cells;if(!two)p.cells[5]=lowCap.length-1;return settlePocket(p);
  }
  /* Shape of a converged supercavity in normalised form, to start a neighbouring case. */
  function superGuess(p){
    const {x,y,iDu,iDl,n}=p,yE=y[0],tu=[],du=[],tl=[],dl=[],rest=i=>y[i]-nosePart(p.wall,x[i]),y0=rest(iDu);
    for(let i=iDu;i>=0;i--){const t=(x[i]-x[iDu])/(x[0]-x[iDu]);tu.push(round(t));du.push(rest(i)-(y0+(yE-y0)*t));}
    for(let i=iDl;i<=n;i++){const t=(x[i]-x[iDl])/(x[n]-x[iDl]);tl.push(round(t));dl.push(y[i]-(y[iDl]+(yE-y[iDl])*t));}
    return {tu,du,tl,dl,yE,qc:p.qc,zone:p.zone};
  }
  /* Cold start: cavities of NACA 0012 at 4 degrees in the same form, from one side at the length 1.2 and from both sides at 2.2.
   * They only start Newton's method; the solution does not depend on them. */
  const STORED={
    one:{length:1.2,yE:.07635,qc:1.1377,zone:.02978,
      du:[0,.00019,.00087,.00233,.00494,.00896,.01451,.02153,.02978,.03881,.04804,.05654,.06362,.06809,.07086,.07327,.0753,.07695,.07812,.07884,.07916,.07907,.07853,.07747,.076,.0741,.07179,.06906,.06595,.06241,.05853,.05429,.04974,.04487,.0397,.03417,.0281,.02073,.01235,.00456,0],
      dl:[0,-.00007,-.00029,-.00064,-.00112,-.00173,-.00246,-.00329,-.00422,-.00524,-.00633,-.00749,-.0087,-.00994,-.0112,-.01247,-.01373,-.01497,-.01616,-.01729,-.01837,-.01935,-.02023,-.02099,-.02162,-.0221,-.0224,-.02252,-.02242,-.02208,-.02145,-.02037,-.01885,-.01688,-.01445,-.01174,-.00887,-.00601,-.00338,-.00124,0]},
    two:{length:2.2,yE:.14544,qc:1.09647,zone:.02994,
      du:[0,.00035,.00178,.00518,.01133,.02049,.03231,.04567,.05871,.06891,.07488,.08003,.08478,.08911,.09295,.09625,.09903,.10128,.10289,.10397,.1044,.10425,.10349,.1021,.10017,.09758,.09445,.09079,.08659,.08184,.07666,.07099,.06491,.05844,.05163,.04442,.03681,.02858,.01827,.00703,0],
      dl:[0,-.00071,-.00278,-.00602,-.01018,-.01504,-.02039,-.02606,-.03187,-.03774,-.04353,-.0492,-.05463,-.0598,-.06467,-.06909,-.0731,-.07668,-.07973,-.08225,-.08426,-.08566,-.08649,-.08677,-.08637,-.08541,-.08387,-.08174,-.07898,-.07567,-.07184,-.06744,-.06251,-.05711,-.05118,-.04478,-.0378,-.0299,-.01943,-.0075,0]}};
  function storedShape(wall,alpha,sDl,length){
    const v=STORED[sDl<=wall.smin+1e-12?'one':'two'],t=v.du.map((_,i)=>round(.5*(1-Math.cos(Math.PI*i/(v.du.length-1)))));
    return {tu:t,du:v.du,tl:t,dl:v.dl,yE:v.yE*length/v.length*(.3+.7*Math.tan(alpha)/Math.tan(4*RAD)),qc:v.qc,zone:v.zone};
  }

  // ------------------------------------------------------------------ partial cavity
  /* Upper-side cavity from sD to its end sE on the wall; the trailing edge is wetted. Without a guess, a cavity with the linear law starts it. */
  function partialCavity(wall,alpha,sD,sE,o={}){
    if(!o.guess&&!o.ramp)o={...o,guess:partialGuess(partialMesh(wall,alpha,sD,sE,{...o,ramp:true,m:1,cells:[]}))};
    return rebuilt(v=>partialMesh(wall,alpha,sD,sE,v),o,p=>({...o,guess:partialGuess(p),...(p.pocket?{pocket:{...o.pocket,guess:pocketGuess(p)}}:{})}));
  }
  function partialMesh(wall,alpha,sD,sE,{ramp=false,guess=null,m=1,sigma0=1,hD=.0003,hN=noseSize(wall,.0015),hw=.03,hc=.015,hE=.004,hT=.004,growth=.12,cells=[],pocket=null}){
    if(!(sD>-.5&&sD<sE-.004&&sE<wall.smax))fail('the search left the range of the model');
    hD=Math.min(hD,.021*reach(wall,sD));
    const q=wallCavity(sD,sE,{ramp,guess,extra:[[0,hN]]},hD,hE,hc,growth,m,cells[1]),cav=q.cav=reversed(q.s),aft=spaced(wall.smax,sE,[[wall.smax,hT],[sE,q.hEnd]],hw,growth,m,cells[0]),bag=pocket&&pocketWall(wall,sD,wall.smin,hD,hT,hN,pocket,hw,growth,m,cells[4]),fore=bag?Float64Array.from(bag.s):spaced(sD,wall.smin,[[sD,hD],[0,hN],[wall.smin,hT]],hw,growth,m,cells[2]);
    const iE=aft.length-1,iD=iE+cav.length-1,N=iD+fore.length,n=N-1,x=new Float64Array(N),y=new Float64Array(N),wet=[],qc=guess?guess.qc:Math.sqrt(1+sigma0);
    aft.forEach((s,i)=>{[x[i],y[i]]=wall.pos(s);});fore.forEach((s,i)=>{[x[iD+i],y[iD+i]]=wall.pos(s);});x[n]=x[0];y[n]=y[0];
    const {law,move,zone}=placeOnWall(wall,q,iE,x,y,.1),extra=bag&&addPocket(wall,bag,iD+bag.front.length-1,x,y,qc,move);
    for(let i=0;i<iE+(ramp?0:1);i++)wet.push(i);for(let i=iD+1;i<=n;i++)if(!extra||extra.wetted(i))wet.push(i);
    const p=new Problem({x,y,alpha,wet,law,move,teWet:true,qc,ramp,A:ramp?guess?guess.A:.35:0,second:extra?extra.second:null,zones:[...(zone?[zone]:[]),...(extra?extra.zones:[])]});
    p.initialSpeeds();p.solve();
    Object.assign(p.release(),{kind:'partial',iE,iD,fore,aft,wall,sD,sE,m,pocket:bag,length:x[iE],cells:[aft,cav,fore].map(v=>v.length-1)},settled(wall,q,zone,iE,x,y));if(bag)p.cells[4]=bag.cells;return settlePocket(p);
  }
  const partialGuess=p=>wallGuess(p,p.sD,p.sE,p.qc,p.A);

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
  /* Thickness between the two surfaces of a supercavity behind the section, at every station ahead of the end. */
  function thicknessBehind(p){
    const ux=reversed(p.x.slice(0,p.iDu+1)),uy=reversed(p.y.slice(0,p.iDu+1)),lx=p.x.slice(p.iDl),ly=p.y.slice(p.iDl);
    return [...new Set([...ux,...lx])].filter(v=>v>=Math.max(1,lx[0])&&v<p.length).sort((a,b)=>a-b).map(v=>interp(v,ux,uy)-interp(v,lx,ly));
  }
  /* Force coefficients from the pressure on the section's own surface. Under the cavity that is the cavity pressure as far as
   * the cavity speed is constant; under the closure zone it is the pressure of the cavity surface at the same station.
   * The closure zone of a short supercavity starts ahead of the trailing edge. */
  function surfaceLoads(p){
    const {x,y,g,n,qc,alpha,wall}=p,over=i=>qc*qc-g[i]*g[i],X0=Float64Array.from(x),Y0=Float64Array.from(y),onWall=(cav,i0)=>cav.forEach((s,i)=>{[X0[i0+i],Y0[i0+i]]=wall.pos(s);});
    if(p.pocket)onWall(p.pocket.cav,p.pocket.i0);
    if(p.kind==='partial'){onWall(p.cav,p.iE);return forces(X0,Y0,over,0,n,alpha);}
    const out=forces(X0,Y0,over,p.iDu,p.iDl,alpha);
    for(const [i,upper]of[[p.iDu,true],[p.iDl,false]]){
      const a=Math.max(p.xT,x[i]);if(!(a<1))continue;
      const X=upper?reversed(linspace(a,1,65)):linspace(a,1,65),f=forces(X,X.map(v=>upper?wall.yUpper(v):wall.yLower(v)),k=>qc*qc-(qc*slow((X[k]-p.xT)/p.zone))**2,0,64,alpha);
      out.CL+=f.CL;out.CD+=f.CD;
    }
    return out;
  }
  /* Loads, extents and field checks of a converged solution. */
  function report(p){
    const {x,y,g,n,qc,alpha,wall}=p,sigma=qc*qc-1,over=i=>1-g[i]*g[i]+sigma,out={kind:p.kind,sigma,nodes:n,meshFactor:p.m,residual:p.history[p.history.length-1]};
    let Gamma=0;for(let i=0;i<n;i++)Gamma-=.5*(g[i]+g[i+1])*Math.sqrt((x[i+1]-x[i])**2+(y[i+1]-y[i])**2);
    const closed=forces(x,y,over,0,n,alpha);                 // whole closed contour: drag must vanish, lift must equal 2*Gamma
    Object.assign(out,{Gamma,forceBalanceDrag:closed.CD,forceBalanceLift:closed.CL-2*Gamma,zone:p.zone},surfaceLoads(p));
    const wet=[],wetted=(from,to)=>{for(let i=from;i<to;i++)if(!p.pocket||i<p.pocket.i0||i>p.pocket.i1)wet.push(i);};let gap=Infinity,gapX=null,thin=0;const see=(v,at)=>{if(v<gap){gap=v;gapX=at;}};
    const under=(cav,h)=>{let a=0;const e=i=>h[i]+.5*wall.curvature(cav[i])*h[i]**2;for(let i=0;i<cav.length-1;i++)a+=.5*(e(i)+e(i+1))*Math.abs(cav[i]-cav[i+1]);return a;};      // area between a cavity surface and the wall
    if(p.kind==='super'){
      const {iDu,iDl}=p,t=thicknessBehind(p);thin=Math.min(...t);
      Object.assign(out,{xDetachUpper:x[iDu],xDetachLower:x[iDl],length:p.length,yEnd:y[0],maxThickness:Math.max(...t),minThicknessBehindSection:thin,xConstantPressureEnd:p.xT});
      for(let i=1;i<iDu;i++)if(x[i]<1)see(y[i]-wall.yUpper(x[i]),x[i]);
      for(let i=iDl+1;i<n;i++)if(x[i]<1)see(wall.yLower(x[i])-y[i],x[i]);
      // Between two stations the surfaces must not cut the trailing edge (1,0) either.
      const at=(i,e)=>{for(;i!==e;i+=Math.sign(e-i)){const j=i+Math.sign(e-i);if((x[i]-1)*(x[j]-1)<0)return y[i]+(y[j]-y[i])*(1-x[i])/(x[j]-x[i]);}return null;},u=at(iDu,0),l=at(iDl,n);if(u!==null)see(u,1);if(l!==null)see(-l,1);
      let area=0;for(let i=0;i<n;i++)area+=.5*(x[i]*y[i+1]-x[i+1]*y[i]);
      out.cavityArea=area-wall.area;wetted(iDu+1,iDl);
    }else{
      const {iE,iD}=p,k=p.cav.length-1;
      Object.assign(out,{xDetachUpper:x[iD],xDetachLower:null,detachmentAcrossNose:p.sD<wall.sTip,length:x[iE],yEnd:y[iE],xConstantPressureEnd:wall.pos(p.sT)[0],endSpeed:p.point?null:g[iE],maxThickness:Math.max(...p.h),cavityArea:under(p.cav,p.h)});
      for(let i=1;i<k;i++)see(p.h[i],x[iE+i]);
      wetted(0,iE);wetted(iD+1,n+1);
    }
    if(p.pocket){const q=p.pocket;for(let i=1;i<q.cav.length-1;i++)see(q.h[i],x[q.i0+i]);out.pocket={xDetach:x[q.i0],xEnd:x[q.i1],sigma:q.qc*q.qc-1,zone:q.zone,endSpeed:q.point?null:g[q.i1],maxThickness:Math.max(...q.h)};if(p.kind==='partial')out.cavityArea+=under(q.cav,q.h);}
    const margin={upper:null,lower:null};
    for(const i of wet){const side=g[i]<0?'upper':'lower',v=over(i);if(!margin[side]||v<margin[side].value)margin[side]={value:v,x:x[i]};}
    out.margin=margin;out.minimumMargin=Math.min(margin.upper?.value??Infinity,margin.lower?.value??Infinity);out.minimumGap=gap;out.minimumGapX=gapX;
    // normal velocity at panel midpoints, just outside the contour
    const P=[],nx=[],ny=[],ds=[];
    for(let i=0;i<n;i++){const ex=x[i+1]-x[i],ey=y[i+1]-y[i],L=Math.sqrt(ex*ex+ey*ey);ds.push(L);nx.push(ey/L);ny.push(-ex/L);P.push([.5*(x[i]+x[i+1])+1e-7*ey,.5*(y[i]+y[i+1])-1e-7*ex]);}
    let sum=0,len=0,max=0;velocity(P,x,y,g,alpha).forEach(([u,v],i)=>{const w=u*nx[i]+v*ny[i];sum+=w*w*ds[i];len+=ds[i];max=Math.max(max,Math.abs(w));});
    out.normalVelocityRms=Math.sqrt(sum/len);out.normalVelocityMax=max;
    const tol=64*Number.EPSILON*Math.max(1,sigma,...wet.map(i=>g[i]*g[i]));
    out.checks={pressure:out.minimumMargin>=-tol,gap:gap>=-tol,closed:thin>=-tol,field:out.normalVelocityRms<=NORMAL_VELOCITY_LIMIT};
    out.accepted=out.checks.pressure&&out.checks.gap&&out.checks.closed&&out.checks.field;
    return out;
  }
  const SECOND_SEARCH=900;                                   // Newton steps spent on a further solution once one is found
  const NORMAL_VELOCITY_LIMIT=3e-3;                          // rms of un/U between the nodes; a numerical-resolution gate

  // ------------------------------------------------------------------ outer solves
  /* Small dense Broyden search; run(x,near) -> {p,f}, where near is the solution at the current point (none at
   * the first call); limit(x) = largest step per variable. */
  function broyden(run,x0,dx,tol,limit,maxit=25){
    let x=x0.slice(),{p,f}=run(x);const k=x.length,J=new Float64Array(k*k);
    for(let j=0;j<k;j++)for(let d=dx[j],e=null,t=0;!e;d*=.25,t++){      // first differences; closer ones where the neighbour has no solution
      const z=x.slice();z[j]+=d;try{e=run(z,p).f;}catch(v){if(v.code!=='NO_SOLUTION'||t===2)throw v;continue;}
      for(let i=0;i<k;i++)J[i*k+j]=(e[i]-f[i])/d;
    }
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
  /* Cold start on the coarse mesh: the stored shape at the wanted length, or at an easy one and then continuation in length. */
  function startSupercavity(wall,alpha,sDu,sDl,length,m){
    const from=l=>attempt(()=>supercavity(wall,alpha,sDu,sDl,l,{m:Math.min(m,1)})),easy=sDl<=wall.smin+1e-12?1.2:2;
    let l=length,r=from(l),f=1.35;if(r.error&&l!==easy)r=from(l=easy);if(r.error)fail(r.error);
    let p=r.value;
    while(Math.abs(l-length)>1e-12){
      const next=length>l?Math.min(length,1+(l-1)*f):Math.max(length,1+(l-1)/f);
      try{p=supercavity(wall,alpha,sDu,sDl,next,{m:Math.min(m,1),guess:superGuess(p)});l=next;}
      catch(e){if(!isAttempt(e))throw e;f=1+.5*(f-1);if(f<1.01)throw e;}
    }
    return superGuess(p);
  }
  /* Smoothly detached supercavity for a given length, or for a given cavitation number.
   * sDl = null keeps the lower detachment at the trailing edge (one-sided cavity). */
  function solveSupercavity(wall,alpha,sDu,sDl,length,{sigma=null,guess=null,m=1,tol=2e-5,maxit=25,...rest}={}){
    const two=sDl!==null,lower=two?sDl:wall.smin,start=guess||startSupercavity(wall,alpha,sDu,lower,length,m);let last=start,cells;
    function run(z,near){
      if(z[0]<wall.sTip+.05*wall.nose)atNose();              // the upper surface is stored as y(x), which cannot turn around the nose
      const from=guess=>{
        const p=capped(90,()=>supercavity(wall,alpha,z[0],two?z[1]:lower,sigma===null?length:z[z.length-1],{...rest,guess,m,cells})),f=[detachment(p)];
        if(two)f.push(detachment(p,'lower'));if(sigma!==null)f.push(p.qc**2-1-sigma);last=superGuess(p);cells=sameMesh(cells,p);return {p,f};
      };
      try{return from(last);}catch(e){if(e.code!=='NO_SOLUTION'||!near)throw e;return from(superGuess(near));}      // the last shape first, then the nearest
    }
    const z=[sDu],dz=[.03*fromTip(wall,sDu)],part=[a=>.25*fromTip(wall,a)];
    if(two){z.push(sDl);dz.push(.03*fromTip(wall,sDl));part.push(part[0]);}
    if(sigma!==null){z.push(length);dz.push(.02*length);part.push(a=>.2*Math.abs(a));}
    return broyden(run,z,dz,tol,v=>v.map((a,i)=>part[i](a)),maxit);
  }
  /* Numbers of cells for the next solution of a search: those of the first one, as long as the kind of mesh stays the same. */
  const sameMesh=(cells,p)=>cells&&(p.kind==='partial'||cells[3]>0===p.cells[3]>0)?cells:p.cells;
  /* Partial cavity with a given end and smooth detachment. */
  function solvePartial(wall,alpha,sE,sD,{guess=null,tol=2e-5,...rest}={}){
    let last=guess,cells;
    return broyden(z=>{const p=partialCavity(wall,alpha,z[0],sE,{...rest,guess:last,cells}),f=[detachment(p)];last=partialGuess(p);cells=cells||p.cells;return {p,f};},[sD],[.03*reach(wall,sD)],tol,v=>[.25*reach(wall,v[0])]);
  }

  // ------------------------------------------------------------------ direct problem: sigma given
  const attempt=f=>{try{return {value:f()};}catch(e){if(!isAttempt(e))throw e;return {error:e.message,code:e.code};}};
  /* Follow the partial cavity from short to long; sigma falls to a minimum and then rises again. */
  function partialBranch(wall,alpha,sigma,sPeak,tell,see=()=>{}){
    let guess=null,before=null,sD=wall.sTip+1.1*sPeak,a=null,b=null,error=null;
    const x0=wall.pos(sD)[0],from=x0<.02?0:x0,first=from+.05,stations=[first,first+.03,first+.05];for(let l=first+.09;l<.93;l+=.04)stations.push(l);
    const run=(l,m)=>{
      tell({stage:'Partial cavity',length:l});const o={sigma0:Math.max(sigma,.9),hE:Math.min(.004,.015*l),hc:Math.min(.015,.08*l)},sE=wall.sUpper(l);
      if(!guess){const p=within(300,()=>solvePartial(wall,alpha,sE,sD,{...o,ramp:true}));sD=p.sD;guess=partialGuess(p);}
      const p=within(300,()=>solvePartial(wall,alpha,sE,sD,{...o,guess,m})),r=before?Math.log((p.sE-p.sD)/before.l):0;guess=partialGuess(p);
      // The zone grows like a power of the length: about 2, and 4 to 5 for the shortest cavities. The last two solutions give it for the next one.
      if(Math.abs(r)>1e-3)guess.power=Math.min(9,Math.max(2,Math.log(p.zone/before.zone)/r));
      before=guess;sD=p.sD;see(p);return [l,p.qc**2-1,p];
    };
    for(const l of stations){
      let v;try{v=run(l,1);}
      catch(e){if(!isAttempt(e))throw e;if(a)return {minimum:a[1],minimumLength:a[0],open:true};if(l>first+.3)throw e;error=e;continue;}      // the end of the thinnest cavities is not resolved; the next longer one is tried
      if(a&&v[1]>a[1])return {minimum:a[1],minimumLength:a[0]};                    // target below the branch minimum
      if(v[1]<=sigma){
        b=v;
        for(let step=.01,k=0;!a&&k<20&&step>4e-4&&b[0]-from-step>.006;k++){         // just below inception: shorter cavities
          const u=attempt(()=>run(b[0]-step,1)).value;if(!u||u[1]<=0)step*=.5;else if(u[1]>sigma)a=u;else b=u;
        }
        if(!a)return {short:b[0]};
        break;
      }
      a=v;
    }
    if(!a&&!b){if(error)throw error;return {none:'the lowest pressure on that side lies close to the trailing edge'};}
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
   * given, se is the fourth unknown. 'near' is a neighbouring solution. When it has no pocket yet, one with the linear law comes first. */
  function solvePocket(wall,alpha,near,o){
    if(near.pocket)return pocketSearch(wall,alpha,near,o);
    const p=pocketSearch(wall,alpha,near,{...o,ramp:true}),z=[p.kind==='partial'?p.sD:p.sDu,p.pocket.sd,p.kind==='partial'?p.sE:p.length,p.pocket.se];
    return pocketSearch(wall,alpha,p,{...o,z:z.slice(0,o.z.length)});
  }
  function pocketSearch(wall,alpha,near,{sigma=null,se=null,z,m=1,tol=2e-5,maxit=25,ramp=false}){
    const partial=near.kind==='partial',size=s=>partial?reach(wall,s):fromTip(wall,s),shape=partial?partialGuess:superGuess;let guess=shape(near),bag=near.pocket?pocketGuess(near):null,cells;
    const end=v=>se??v[3],at=(v,g,b)=>{
      const pocket={sd:v[1],se:end(v),guess:b,ramp};
      if(!partial)return supercavity(wall,alpha,v[0],wall.smin,v[2],{guess:g,m,cells,pocket});
      const l=wall.pos(v[2])[0];return partialCavity(wall,alpha,v[0],v[2],{guess:g,m,cells,pocket,hE:Math.min(.004,.015*l),hc:Math.min(.015,.08*l)});
    };
    const run=(v,last)=>{
      if(!partial&&v[0]<wall.sTip+.05*wall.nose)atNose();
      const from=(g,b)=>{
        const p=capped(120,()=>at(v,g,b)),f=[detachment(p),detachment(p,'pocket'),p.second.qc**2-p.qc**2];if(sigma!==null)f.push(p.qc**2-1-sigma);
        guess=shape(p);bag=pocketGuess(p);cells=sameMesh(cells,p);return {p,f};
      };
      try{return from(guess,bag);}catch(e){if(e.code!=='NO_SOLUTION'||!last)throw e;return from(shape(last),pocketGuess(last));}
    };
    const l0=z[1]-end(z),dz=[.03*size(z[0]),.02*l0,partial?.02*(z[2]-z[0]):.02*z[2],-.02*l0],most=v=>{const l=v[1]-end(v);return [.25*size(v[0]),.3*l,partial?.1*(v[2]-v[0]):Math.max(.05*v[2],.15*(v[2]-1)),.2*l];};
    return broyden(run,z,dz.slice(0,z.length),tol,most,maxit);
  }
  /* 'base' has liquid slightly below vapour pressure on its lower side. A short pocket is started there and made
   * longer: sigma falls, until it reaches the target. Returns {none: reason} when it does not. */
  function pocketBranch(wall,alpha,sigma,base,tell){
    const low=report(base).margin.lower,partial=base.kind==='partial',main=partial?[base.sD,base.sE]:[base.sDu,base.length];
    const point=(x,p)=>({x,p,s:p.qc**2-1,z:[partial?p.sD:p.sDu,p.pocket.sd,partial?p.sE:p.length]});
    const at=(near,x,z)=>{tell({stage:'Second cavity on the other side',length:x});return point(x,within(near===base?450:240,()=>solvePocket(wall,alpha,near,{se:wall.sLower(x),z})));};
    const between=(p,q,h)=>p.map((v,i)=>i===2&&!partial?1+(v-1)*((q[i]-1)/(v-1))**h:v+h*(q[i]-v));      // the length of a supercavity by its ratio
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
      const r=attempt(()=>at(a.p,x,old?between(a.z,old.z,-h):a.z));
      if(r.error){step=.5*(x-a.x);if(step<.008)return {none:'this branch could be followed to sigma = '+a.s.toFixed(4)+' only, above the target'};continue;}
      if(r.value.s<=sigma)b=r.value;else if(r.value.s>=a.s)return {none:'this branch ends at sigma = '+a.s.toFixed(4)+', above the target'};else{old=a;a=r.value;step=Math.min(.12,1.5*step);}
    }
    const all=q=>[...q.z,q.p.pocket.se],solved=(p,z,o={})=>within(450,()=>solvePocket(wall,alpha,p,{sigma,z,...o}));let p=null;
    for(let k=0;!p;k++){
      const t=(a.s-sigma)/(a.s-b.s),near=t<.5?a:b,r=attempt(()=>solved(near.p,between(all(a),all(b),t)));p=r.value;if(p)break;
      if(k===4)fail(r.error,r.code);
      const c=at(near.p,.5*(a.x+b.x),between(a.z,b.z,.5));if(c.s>sigma)a=c;else b=c;      // too far apart: halve the distance
    }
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
    const polish=(p,m)=>attempt(()=>within(300,()=>next(wall,alpha,p,{sigma,m,tol:2e-7,maxit:8}))).value||p;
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
        try{const q=within(600,()=>next(wall,alpha,p,{sigma:s2,...first}));old={s,p};p=q;s=s2;nose=null;if(last){p=polish(p,1);see(p);return p;}}
        catch(e){if(!isAttempt(e))throw e;if(e.code==='AT_NOSE')nose=e;step=.5*Math.min(step,Math.abs(d));if(!(step>=.008))throw nose||e;}
      }
    }
    /* A direct start, or continuation from NACA 0012 at 4 degrees. Behind a thin nose at high incidence short
     * cavities detach at the tip of the nose, so the start is longer. On a thick section at small incidence the
     * one-sided cavity of length 1.2 already has far too little pressure on the lower side, and at a negative incidence
     * its cavitation number can be negative: the start is shorter. 'far' moves the first detachment point away from the nose. */
    function begin(two){
      const easy=(w,a,s,l,far=1)=>attempt(()=>within(750,()=>two?solveSupercavity(w,a,w.sTip+1.68*s,w.sLower(.135),l):solveSupercavity(w,a,w.sTip+1.24*far*s,null,l)));
      const usable=r=>r.value&&r.value.qc>1.01&&(two||lowest(r.value).value>-.3),first=two?2:1.2;
      let r=easy(wall,alpha,sPeak,first);if(usable(r))return r.value;
      const shorter=[[1.1],[1.05]];
      for(const [l,far]of two?r.code==='AT_NOSE'?[[3],[4.5]]:[]:r.value?shorter:[[1.5],[2,4],[3,4],...shorter]){r=easy(wall,alpha,sPeak,l,far);if(usable(r))return r.value;}
      const round12=naca4(.12);let p=null,error;
      for(const length of two?[first]:[first,2,3]){
        p=easy(round12,4*RAD,.02282,first).value;if(!p)fail('no converged starting cavity');
        for(let l=first;l<length;){l=Math.min(length,1.35*l);p=within(360,()=>next(round12,4*RAD,p,{length:l}));}
        error=null;
        for(let f=0,step=.25;f<1&&!error;){
          const t=Math.min(1,f+step),w=t===1?wall:naca4(.12+(wall.thickness-.12)*t,wall.camber*t,wall.position),a=4*RAD+(alpha-4*RAD)*t;tell({stage:'Continuation to this section and incidence'});
          try{p=within(360,()=>next(w,a,p,{}));f=t;step*=1.5;}catch(e){if(!isAttempt(e))throw e;step*=.5;if(step<.02)error=e;}
        }
        if(!error)break;
      }
      if(error)throw error;
      if(!two)for(const length of[1.1,1.05,1.03]){if(p.qc>1.01)break;p=within(360,()=>next(wall,alpha,p,{length}));}
      return p;
    }
    /* First guess for both sides: the lower cavity leaves the wall at x, follows it to the trailing edge
     * and continues along the lower surface of the one-sided cavity. The smooth detachment point lies ahead
     * of the pressure minimum of the one-sided flow, where the detachment coefficient varies steeply. */
    function detachLower(p,part){
      const x=Math.min(.9,part*lowest(p).x),sDl=wall.sLower(x),g=superGuess(p),[xD,yD]=wall.pos(sDl),L=p.length,lx=p.x.slice(p.iDl),ly=p.y.slice(p.iDl),xs=[...linspace(xD,1,200),...lx.filter(v=>v>1)];
      g.tl=xs.map(v=>round((v-xD)/(L-xD)));g.dl=xs.map(v=>(v<=1?wall.yLower(v):interp(v,lx,ly))-(yD+(g.yE-yD)*(v-xD)/(L-xD)));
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
          const p=attempt(()=>follow(within(600,()=>detachLower(q,part)),true)).value;if(!p)continue;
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
    const {x,y,g,n,wall}=p,sg=mirror?-1:1,thin=[p.kind==='partial'&&p.point?p.iE:-1,p.pocket?.point?p.pocket.i1:-1],pt=i=>[x[i],sg*y[i]],outline=[];
    const cp=i=>thin.includes(i)?1:1-g[i]*g[i];              // where the zone of a thin cavity is left out, its stagnation point is the end itself
    for(const side of[1,-1])for(let k=0;k<=160;k++){const q=side>0?k:160-k,[a,b]=wall.at(Math.cos(Math.PI*q/320),side);if(side>0||k)outline.push([a,sg*b]);}
    let nose=0,up,lo,upper=[],lower=[];const foot=(cav,i)=>wall.pos(cav[i])[0];
    if(p.kind==='super'){
      const {iDu,iDl}=p,E=[r.length,sg*r.yEnd];for(let i=iDu;i>=0&&x[i]<r.length;i--)upper.push(pt(i));for(let i=iDl;i<=n&&x[i]<r.length;i++)lower.push(pt(i));upper.push(E);lower.push(E);
      nose=iDu+1+p.sw.slice(1,-1).findIndex(s=>s<=wall.sTip);
      up=[];for(let i=nose;i>=iDu;i--)up.push([x[i],cp(i)]);lo=[];for(let i=nose;i<=iDl;i++)lo.push([p.pocket&&i>p.pocket.i0&&i<p.pocket.i1?foot(p.pocket.cav,i-p.pocket.i0):x[i],cp(i)]);
      const under=from=>p.xT<1?Array.from(linspace(Math.max(p.xT,from),1,17),v=>[v,1-(p.qc*slow((v-p.xT)/p.zone))**2]):[[1,-r.sigma]];up.push(...under(x[iDu]));if(x[iDl]<1)lo.push(...under(x[iDl]));
    }else{
      const {iE,iD}=p;for(let i=iD;i>=iE;i--)upper.push(pt(i));for(const s of reversed(p.cav)){const [a,b]=wall.pos(s);lower.push([a,sg*b]);}
      nose=iD+p.fore.findIndex(s=>s<=wall.sTip);up=[];for(let i=nose;i>=iD;i--)up.push([x[i],cp(i)]);for(let i=iD-1;i>iE;i--)up.push([foot(p.cav,i-iE),cp(i)]);for(let i=iE;i>=0;i--)up.push([x[i],cp(i)]);lo=[];for(let i=nose;i<=n;i++)lo.push([p.pocket&&i>p.pocket.i0&&i<p.pocket.i1?foot(p.pocket.cav,i-p.pocket.i0):x[i],cp(i)]);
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
      if(!c.gap)why.push('the cavity surface cuts the section (gap/c = '+best.minimumGap.toExponential(2)+' at x/c = '+best.minimumGapX.toFixed(3)+')');
      if(!c.closed)why.push('the two cavity surfaces cross');
      if(!c.field)why.push('the flow field is not resolved on this mesh'+(st.resolution===1?'; a finer mesh may resolve it':''));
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
        else if(a.value.none){found={found:false};notes.push('Partial cavity'+where+': not examined, because '+a.value.none+'.');}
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
      if(solutions.some(v=>v.regime==='partial'||v.regime==='pair'))warnings.push('The length of a partial cavity depends on the closure model. Against published tables with a re-entrant jet, lift differed by up to 4 % and drag by up to 10 %. In two water-tunnel experiments the cavity was much shorter than calculated at 6° and more.');
      if(!camber&&alpha===0&&solutions.some(v=>v.regime!=='both'&&v.regime!=='pair'))warnings.push('At zero incidence a cavity that differs between the two sides has an equally valid mirror image. The calculation does not decide between them.');
      if(below&&solutions[0].side===from)warnings.push('In fully wetted flow the '+other+' side also falls below vapour pressure. A cavity that starts there alone was not searched, because this solution already passes every check.');
      if(solutions.length>1)warnings.push('Two steady solutions exist at this condition. The calculation does not decide which one occurs; the first is drawn, the second is listed.');
      const close=v=>v.regime!=='partial'&&v.regime!=='pair'&&v.length<1.1;
      if(solutions.some(close))warnings.push((close(solutions[0])?'The supercavity ends':'The second solution is a supercavity that ends')+' less than 0.1 chord behind the section. Its loads depend on the closure model: between two closures the drag differed by up to 20 %.');
      return result('cavity-solved','STEADY_SOLUTION_PASSED_CHECKS','A steady solution was found at the target cavitation number and passes every check.',{acceptedForDisplay:true,cavityPresent:true});
    }catch(e){
      if(e.code!=='CANCELLED'&&e.code!=='TIME_BUDGET')throw e;
      return result(e.code==='CANCELLED'?'cancelled':'budget-exhausted',e.code,e.message,{solutions:[]});
    }finally{guard=()=>{};}
  }
  return {VERSION,SCOPE,REGIME,UNSTEADY,configuration,solve,
    parts:{naca4,spaced,influence,velocity,solveLinear,leastSquares,solveWetted,supercavity,superGuess,partialCavity,partialGuess,detachment,report,solveSupercavity,solvePartial,Problem,solvePocket,pocketBranch}};
});
