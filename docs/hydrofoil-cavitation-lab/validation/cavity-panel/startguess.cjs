// node startguess.cjs <naca> <alpha> <sigma> [1 or 2, the solution]: browser solution on the standard mesh, with its shape as a starting shape for the Python solver (from_start.py)
const fs=require('fs'),path=require('path'),S=require([__dirname,path.join(__dirname,'../..')].map(d=>path.join(d,'cavity-panel.js')).find(f=>fs.existsSync(f))),P=S.parts.Problem.prototype,[naca,a,s,which=1]=process.argv.slice(2),solve=P.solve,seen=[];
P.solve=function(...z){const r=solve.apply(this,z);seen.push(this);if(seen.length>400)seen.shift();return r;};
const r=S.solve({sigma:+s,naca,alpha:+a,settings:{resolution:1,maxSeconds:600}}),q=r.solutions[which-1],kind=q.regime==='partial'?'partial':'super';
const p=seen.filter(v=>v.kind===kind&&Math.abs(v.qc**2-1-s)<1e-5&&(kind==='super'?Math.abs(v.x[v.iDu]-q.xDetachUpper):Math.abs(v.x[v.iD]-q.xDetachUpper))<1e-9).pop(),g=kind==='super'?S.parts.superGuess(p):S.parts.partialGuess(p);
console.log(JSON.stringify({naca,alpha:+a,sigma:+s,solutions:[{regime:q.regime,length:q.length,CL:q.CL,CD:q.CD,xu:q.xDetachUpper,xl:q.xDetachLower}],sD:p.sD??null,sDu:p.sDu??null,sDl:p.sDl??null,contour:p.length,guess:g},(k,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
