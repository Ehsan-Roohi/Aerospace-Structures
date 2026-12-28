importScripts('axisymmetric.js?v=0.1.0','axisymmetric-body-cavity.js?v=0.1.0');
/* Fully wetted flow, developed cavity, or all cavities of one body against the cavitation number. */
self.onmessage=function(e){
  const o=e.data,say=message=>self.postMessage({type:'progress',message}),wet=o=>AxisymmetricBEM.solve({...o,cavityMode:'fully-wetted'});
  try{
    if(o.type==='sweep'){say('Calculating the cavities of this body for a range of cavitation numbers…');self.postMessage({type:'sweep',result:AxisymmetricBodyCavity.sweep({ratio:o.ratio})});return;}
    if(o.cavityMode==='developed'){
      say('Solving the free surface of the cavity, then again on a mesh twice as fine…');const r=AxisymmetricBodyCavity.solve(o);
      if(r.status==='solved')self.postMessage({type:'result',result:r});
      else if(r.status==='no-cavity'){say('No cavity at this σ. Solving the fully wetted flow…');self.postMessage({type:'result',result:wet(o),note:r.message});}
      else self.postMessage({type:'unresolved',result:r});
      return;
    }
    say('Integrating 3-D source rings and solving no penetration…');self.postMessage({type:'result',result:wet(o)});
  }catch(error){self.postMessage({type:'error',message:error.message});}
};
