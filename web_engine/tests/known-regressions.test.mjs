import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime,rng,sha} from './harness.mjs';
const ctx=await runtime();
const E=ctx.RDEngine;
test('oscillator trajectory agrees with independent analytic solution',()=>{
 const w=1.7, r=E.run('math.ode',{initial:[1,0],t0:0,t1:4,steps:320,rhs:['y1',['mul',-w*w,'y0']]});
 for(const [t,x,v] of r.rows){assert.ok(Math.abs(x-Math.cos(w*t))<1e-7);assert.ok(Math.abs(v+w*Math.sin(w*t))<2e-7);}
});
test('cooling model predicts unseen samples using original-table workflow',async()=>{
 const id='series',formula=['add','p0',['mul','p1',['exp',['mul','p2','x']]]];
 const csv=['t,reading',...Array.from({length:36},(_,i)=>[i/6,12+9*Math.exp(-.42*i/6)].join(','))].join('\n');
 const calls=[{tool:'asset.fit',args:{assetId:id,xColumn:0,yColumn:1,initial:[11,8,-.35],expression:formula},evidenceIds:[id]}];
 const [r]=await E.execute({calls},{evidence:[{id,sha256:sha(csv)}]},[{id,name:'data.csv',blob:new Blob([csv])}]);
 assert.ok(r.result?.holdoutRMSE<1e-5,r.error||String(r.result?.holdoutRMSE));assert.ok(Math.abs(r.result.parameters.p2+.42)<1e-5);
});
test('rectified stereo on independent generated textures and metric scales',()=>{
 const random=rng(3455),w=92,h=48;
 for(const disparity of [3,5,8]){
  const left=Uint8Array.from({length:w*h},()=>Math.floor(random()*256));
  const right=left.map((_,i)=>left[Math.floor(i/w)*w+Math.min(w-1,i%w+disparity)]);
  for(const baselineMeters of [.04,.12]){
   const a={width:w,height:h,left,right,fx:110,fy:96,cx:45,cy:21,baselineMeters,maxDisparity:12,stride:6};
   const r=ctx.rd8Stereo(a);assert.ok(r.valid>70);
   assert.ok(r.points.filter(p=>Math.abs(p.pointMeters[2]-110*baselineMeters/disparity)<1e-12).length>=r.valid*.98);
  }
 }
 const blank=new Uint8Array(w*h);assert.throws(()=>ctx.rd8Stereo({width:w,height:h,left:blank,right:blank,fx:100,fy:100,cx:45,cy:21,baselineMeters:.1}),/No reliable/);
});
test('local natural-language result distinguishes an ordinary sample mean from a density expectation',async()=>{
 const id='a',type='text/csv';
 const text='x,mass_density\n0,2\n1,3\n2,4\n3,5\n4,6';
 const measured=await ctx.RDAuto.run([{id,name:'profile.csv',type,projectId:'p',sha256:sha(text),blob:new Blob([text],{type})}],'What is the mean mass density?');
 const ms=measured.presentation.sections.flatMap(s=>s.metrics);
 assert.equal(ms.find(x=>x.label==='Mean of observed samples')?.value,'4');
 assert.ok(!ms.some(x=>x.label==='Expectation value'));
});
