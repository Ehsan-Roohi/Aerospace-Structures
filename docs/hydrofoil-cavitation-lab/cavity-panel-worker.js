'use strict';
/* Direct problem for symmetric NACA 00xx hydrofoils: wetted flow, partial cavity or supercavity. */
importScripts('fluid-state.js?v=0.1.0','cavity-panel.js?v=0.1.0');
self.onmessage=function(event){
 try{
  const {geometry,method,flow,foil,settings}=event.data;
  if(geometry!=='hydrofoil'||method!=='bem')throw Error('This solver represents hydrofoil sections only.');
  const fluid=CavitationFluid.target(flow);
  const result=CavityPanel.solve({sigma:fluid.sigma,naca:foil.naca,alpha:foil.alpha,settings:{resolution:settings.resolution,maxSeconds:settings.maxSeconds}},{onProgress:row=>self.postMessage({type:'progress',row})});
  self.postMessage({type:'result',result,fluid});
 }catch(error){self.postMessage({type:'error',message:error instanceof Error?error.message:String(error)});}
};
