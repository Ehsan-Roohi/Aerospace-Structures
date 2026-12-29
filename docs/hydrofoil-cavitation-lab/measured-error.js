/* How far the results of each page are from measurements: one place for all pages. No solver, no fitted number.
   The ranges come from the evidence page each note links to; validation/test-measured-error.cjs calculates them again from the stored data.
   Each function returns {text, href}, or null when the page shows no result. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.MeasuredError=Object.freeze(api);
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const FOIL='validation/cavity-panel-experiments.html',DRAG='validation/drag-measurements.html',NONE=DRAG+'#not-compared';
  const note=(text,href)=>({text,href}),SIZE=' The size of the cavity was not compared with measurements.';
  /* Range of sigma of the tests behind a note. */
  const beyond=(sigma,from,to)=>sigma<from||sigma>to?' No test at the present σ: the tests cover '+from+' to '+to+'.':'';
  /* A result of cavity-panel.js. */
  function hydrofoil(r){
    if(!r?.acceptedForDisplay)return null;
    if(!r.solutions.length)return note('Without a cavity the calculated lift is too high. On NACA 4412 at 0° to 12° the measured lift was 67 to 75 % of it (one water tunnel, Reynolds number 8 × 10⁵). Friction drag is not calculated.',FOIL);
    const s=r.solutions[0];
    if(s.regime==='partial'||s.regime==='pair')return note('A partial cavity is about right up to 4° and much too long from 6° on. For the same length the calculated σ is on average 8 % too low at 2°, 12 % too high at 4°, 27 % at 6° and 37 to 82 % at 8° and 10° (two sections). Lift and drag were not compared.',FOIL);
    if(s.pocket)return note('A supercavity with a partial cavity on the other side was not compared with measurements.',FOIL);
    if(s.length<1.1)return note('Not compared with measurements. The cavity ends less than 0.1 chord behind the section. Experiments report oscillating cavities of this length, and the calculated loads depend on the model of the cavity end.',FOIL);
    if(s.regime==='both')return note('On NACA 4412 at −8° to 0° and σ up to 0.32 the calculated lift coefficient is 0.02 to 0.06 too low and the drag 13 to 36 % too high.',FOIL);
    if(s.length>=1.23&&r.target.sigma<=.8)return note('On NACA 4412 at 10° and 12° and σ up to 0.8 the calculated lift is between 1 % too low and 9 % too high, and the drag 9 to 17 % too high.',FOIL);
    return note('On NACA 4412 at 10° and 12°, with a cavity that ends 0.1 to 0.3 chord behind the section, the calculated lift is 12 to 23 % too high and the drag 16 to 62 % too high.',FOIL);
  }
  /* Disk solved with boundary elements. */
  const disk=()=>note('The calculated drag of the disk is 2 to 3 % above the mean of the tests. The increase of the cavity radius is 1 to 3 % too large, and the distance to the widest place is between 9 % too short and 13 % too long (four tests, σ 0.13 to 0.17).',DRAG);
  /* Published formulas: r.drag.model names the drag formula. */
  function analytical(r){
    const text={'semenenko-36':'The drag from this formula is between 8 % too low and 9 % too high for cones with a full angle of 30° to 180° and σ up to 0.2.','reichardt-29-30':'The drag from this formula is 1 to 7 % too high for cones with a full angle of 127° and 180° and σ up to 0.2.','reichardt-29':'The drag from this formula is 1 % above the mean of the tests with a disk.'}[r?.drag?.model];
    return text?note(text+SIZE,DRAG):null;
  }
  const reference=()=>note('This envelope is a published semiempirical formula. It was not compared with measurements here.',NONE);
  /* Sphere and spheroid: ratio = length / diameter, cavity = a developed cavity was solved. */
  function axisymmetric(ratio,cavity,sigma){
    if(!cavity)return note('Flow without a cavity was not compared with measurements. In a real flow the liquid separates from the rear of the body, which is not in this calculation.',NONE);
    if(Math.abs(ratio-1)<1e-6)return note('The calculated drag is 15 to 21 % higher than measured (two test series).'+beyond(sigma,.03,.38)+' The cavity starts at 58° to 63° from the front here and at 69° to 88° in experiments.'+SIZE,DRAG);
    if(Math.abs(ratio-2)<.01)return note('The calculated drag is 24 to 26 % higher than measured at σ 0.14 to 0.31, and 34 % higher at σ 0.03 (line through one test series).'+SIZE,DRAG);
    return note('We know no measurement for this body. The calculated drag is 15 to 21 % too high for a sphere and 24 to 34 % too high for a spheroid two diameters long.',DRAG);
  }
  const bubble=()=>note('This calculation was not compared with measurements.',NONE);
  const escape=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  /* Fills the element of the page. The link is absolute in a browser, so that it also works in a saved file. */
  function show(element,v){
    element.hidden=!v;
    element.innerHTML=v?'<strong>Against measurements.</strong> '+escape(v.text)+' <a href="'+escape(typeof document==='undefined'?v.href:new URL(v.href,document.baseURI).href)+'">Comparison</a>':'';
  }
  return {VERSION:'0.1.0',hydrofoil,disk,analytical,reference,axisymmetric,bubble,show};
});
