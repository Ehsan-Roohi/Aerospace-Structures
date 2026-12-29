/* Text, tables and curves for a cavity-panel result. Pure functions, no DOM: the page draws what they return. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.CavityPanelView=Object.freeze(api);
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const BLUE='#075eb7',ORANGE='#b25d0b',INK='#202b37';
  const fixed=(v,d)=>Number.isFinite(v)?(Math.abs(v)<.5*10**-d?0:v).toFixed(d):'unavailable',small=v=>Number.isFinite(v)?v.toExponential(1):'unavailable',signed=(v,d)=>(v>=0?'+':'')+fixed(v,d);
  const owns=r=>r?.solver==='cavity-panel',at=v=>v===null||v===undefined?'none':v>=1-1e-9?'trailing edge':v<5e-5?'below 0.0001':fixed(v,4);
  const brief=s=>s.label+': cavity end x/c '+fixed(s.length,3)+(s.pocket?' and '+fixed(s.pocket.xEnd,3):'')+', CL '+fixed(s.CL,4)+', CD '+fixed(s.CD,4);
  function message(r,alpha){
    const angle='α = '+Number(alpha.toPrecision(6))+'°';
    if(r.status==='fully-wetted')return 'No cavity is predicted for these conditions ('+angle+'). '+(r.wetted?'On this section and angle a cavity starts below σ = '+fixed(r.wetted.inceptionSigma,3)+'; here σ = '+Number(r.target.sigma.toPrecision(4))+'. ':'')+'The fully wetted calculation stays above cavity pressure on both checked meshes.';
    if(r.status==='budget-exhausted')return 'The calculation at '+angle+' reached its time budget. No cavity is shown. Your inputs are unchanged.';
    if(!r.acceptedForDisplay)return 'No cavity is shown at '+angle+'. '+r.reason;
    const s=r.solutions[0];
    return 'Cavity solved at '+angle+'. '+s.label+(s.pocket?', cavity ends at x/c = '+fixed(s.length,3)+' and, on the '+s.pocket.side+' side, '+fixed(s.pocket.xEnd,3):', cavity end at x/c = '+fixed(s.length,3))+'.'+(r.solutions.length>1?' A second steady solution exists; it is listed in the table.':'')+' Experimental accuracy is not established.';
  }
  function guidance(r){
    if(r.status==='fully-wetted')return 'This is a computed no-cavity classification from potential flow, not an experimental inception test.';
    if(!r.acceptedForDisplay)return 'An unresolved case is not a no-cavity prediction. The table lists what was tried; Save JSON keeps the trials.';
    return '';
  }
  /* A partial cavity has one free surface; the other curve is the section underneath it. */
  const below=(r,s)=>s.side?s.side==='lower':r.geometry.alpha<0;       // results of version 0.1 carry no side
  const surfaces=(r,s)=>s.regime==='partial'||s.regime==='pair'?[below(r,s)?'lower':'upper']:['upper','lower'];
  /* Curves in millimetres; fills are drawn under the lines. */
  function geometry(r,chord){
    const mm=a=>a.map(p=>[p[0]*chord,p[1]*chord]),s=r.acceptedForDisplay&&r.solutions[0],section=mm(s?s.section:r.section||[]);
    const series=[{name:'NACA '+r.geometry.naca,color:INK,points:section}],fills=[{color:'#c9d0d7',points:section}];
    if(s){
      const up=mm(s.cavity.upper),lo=mm(s.cavity.lower),[first,second]=surfaces(r,s).map(k=>k==='upper'?up:lo);
      series.push({name:'Computed cavity surface',color:BLUE,points:first},{color:BLUE,points:second||[]});
      fills.unshift({color:'#dbe9f8',points:[...up,...lo.slice().reverse()]});
      if(s.pocket){const a=mm(s.pocket.surface);series.push({color:BLUE,points:a});fills.unshift({color:'#dbe9f8',points:[...a,...mm(s.pocket.wall).reverse()]});}
    }
    return {title:s?s.label:r.acceptedForDisplay?'No cavity predicted · fully wetted section':'No accepted cavity · section only',series:series.filter(v=>v.points.length),fills};
  }
  function pressure(r){
    const s=r.acceptedForDisplay&&r.solutions[0],p=s?s.pressure:r.pressure;if(!p)return null;
    const peak=s&&(s.pocket||s.regime==='partial'||s.regime==='pair');           // the rounded end of a cavity on the wall lies in the plot
    return {title:s?'Computed pressure coefficient'+(peak?' · the peak at the cavity end is modelled':''):'Pressure coefficient of the fully wetted section',series:[{name:'Upper surface',color:BLUE,points:p.upper},{name:'Lower surface',color:ORANGE,points:p.lower},{name:'Cavity pressure −σ',color:'#333',dash:true,points:[[0,-r.target.sigma],[1,-r.target.sigma]]}]};
  }
  /* chord in metres, fluid with rho and U. */
  function rows(r,chord,fluid){
    const out=[],q=.5*fluid.rho*fluid.U**2*chord,loads=v=>[['Lift coefficient CL',fixed(v.CL,4)],['Pressure drag coefficient CD',fixed(v.CD,4)],['Lift per unit span (N/m)',fixed(v.CL*q,0)],['Pressure drag per unit span (N/m)',fixed(v.CD*q,0)]];
    out.push(['Method','Cavity panel method '+r.version]);
    if(r.wetted)out.push(['Inception σ of this section and angle',fixed(r.wetted.inceptionSigma,4)]);
    if(r.status==='fully-wetted')return [...out,['Cavity present','No cavity predicted'],...loads(r.wetted).filter((v,i)=>i===0||i===2)];
    if(!r.acceptedForDisplay)return [...out,['Cavity present','Unresolved · not a no-cavity prediction'],...r.notes.map((v,i)=>['Tried '+(i+1),v])];
    const s=r.solutions[0],m=s.margin,low=!m.lower||m.upper&&m.upper.value<=m.lower.value?['upper',m.upper]:['lower',m.lower],change=s.meshChange;
    /* A partial cavity on a thin section can start on the other side of the nose tip. */
    const across=s.detachmentAcrossNose?(below(r,s)?['',', on the upper side of the nose']:[', on the lower side of the nose','']):['',''];
    const from=(side,x)=>x===null&&s.pocket?.side===side?s.pocket.xDetach:x;
    out.push(['Regime',s.label],['Cavity end x/c (length from the leading edge)',fixed(s.length,3)],['Upper detachment x/c',at(from('upper',s.xDetachUpper))+across[0]],['Lower detachment x/c',at(from('lower',s.xDetachLower))+across[1]]);
    if(s.pocket)out.push(['Second cavity, '+s.pocket.side+' side','x/c '+fixed(s.pocket.xDetach,4)+' to '+fixed(s.pocket.xEnd,3)+', largest thickness t/c '+fixed(s.pocket.maxThickness,4)]);
    out.push([s.regime==='partial'||s.regime==='pair'?'Largest cavity thickness t/c':'Largest cavity thickness behind the section t/c',fixed(s.maxThickness,4)],['Cavity area per unit span (mm²)',fixed(s.cavityArea*chord*chord*1e6,0)],...loads(s));
    if(s.zone>0)out.push(['Rounded cavity end, length of the closure zone/c',[s.zone,s.pocket?.zone].filter(v=>v>0).map(v=>v<5e-5?'below 0.0001':fixed(v,4)).join(' and ')]);
    r.solutions.slice(1).forEach(v=>out.push(['Second steady solution',brief(v)]));
    out.push(['Lowest Cp + σ on the wetted wall',small(low[1].value)+' ('+low[0]+' side, x/c '+fixed(low[1].x,3)+')'],['Smallest gap between cavity and section, gap/c',small(s.minimumGap)],['Normal velocity between nodes, rms un/U',small(s.normalVelocityRms)]);
    out.push(['Panels',String(s.nodes)],['Change from the standard mesh',change?'x/c '+signed(change.length,4)+', CL '+signed(change.CL,4)+', CD '+signed(change.CD,4):'not checked']);
    r.notes.forEach(v=>out.push(['Search note',v]));
    return out;
  }
  function caption(r){
    if(r.status==='fully-wetted')return 'Fully wetted on both checked meshes: no cavity is required by this potential-flow calculation.';
    if(!r.acceptedForDisplay)return 'No accepted cavity. The pressure curve is that of the fully wetted section and lies partly below cavity pressure.';
    return 'Steady inviscid 2-D solution. Cavity length, shape and detachment are results. The cavity end is modelled: it is rounded and has a stagnation point, so Cp rises to 1 there. Measured pressures at a cavity end are lower. Viscosity, cloud shedding and the re-entrant jet are not included.';
  }
  function csv(r,chord){
    const lines=[],put=(a,kind)=>a.forEach(p=>lines.push([p[0]*chord,p[1]*chord,kind].join(',')));
    if(!r.acceptedForDisplay)return lines;
    if(!r.solutions.length){put(r.section,'fully-wetted-section-m');return lines;}
    put(r.solutions[0].section,'section-m');
    r.solutions.forEach((s,i)=>{for(const k of surfaces(r,s))put(s.cavity[k],(i?'second-solution-':'')+'cavity-'+k+'-m');if(s.pocket)put(s.pocket.surface,(i?'second-solution-':'')+'cavity-second-'+s.pocket.side+'-m');});
    return lines;
  }
  /* Diagnostics without the long curves, which stay in Save JSON. */
  const diagnostics=r=>JSON.stringify(r,(k,v)=>Array.isArray(v)&&v.length>40?'['+v.length+' points, see Save JSON]':v,2);
  return {owns,message,guidance,geometry,pressure,rows,caption,csv,diagnostics};
});
