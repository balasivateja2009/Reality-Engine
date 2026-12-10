import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime,plain,rng} from './harness.mjs';
const {RDEngine:E,RDReason:R,RDAuto:A}=await runtime();
const close=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<=tol*Math.max(1,Math.abs(b)),a+' vs '+b);
const solve=pairs=>E.run('data.densityMoments',{pairs});
test('170 generated shifted/scaled triangular densities and grid refinements',()=>{
 const random=rng(13057);
 for(let i=0;i<170;i++){
  const a=random()*60-30,w=0.1+20*random(),h=.01+15*random(),f=random();
  const rise=i%2===0, sample=t=>[a+w*t,h*(rise?t:1-t)];
  const y=solve([sample(0),sample(f),sample(1)]);
  close(y.mean,a+w*(rise?2/3:1/3));close(y.variance,w*w/18);close(y.integral,w*h/2);
  close(y.mean,solve([sample(0),sample(1)]).mean);
 }
});
test('uniform densities, invalid grids, and numerical range failures',()=>{
 close(solve([[5,2],[10,2]]).variance,25/12);
 for(const p of [[[1,1],[1,1]],[[1,0],[2,0]],[[0,1],[1,-1]],[[1,1],[0,1]],[[0,1],[1,Infinity]]])assert.throws(()=>solve(p));
});
test('90 independently integrated irregular piecewise-linear functions',()=>{
 const random=rng(810346);
 // Three-point Gauss-Legendre integrates the cubic second-moment integrand exactly.
 for(let i=0;i<90;i++){
  let x=random();const pairs=Array.from({length:7},()=>[x+=random()+.001,random()*30]);
  const sums=[0,0,0];
  for(let j=1;j<pairs.length;j++){
   const [a,ya]=pairs[j-1],[b,yb]=pairs[j];const h=(b-a)/2;
   for(const [z,w] of [[-Math.sqrt(.6),5/9],[0,8/9],[Math.sqrt(.6),5/9]]){
    const t=(a+b)/2+h*z,y=ya+(yb-ya)*(z+1)/2;
    for(let k=0;k<3;k++)sums[k]+=w*h*y*t**k;
   }
  }
  const result=solve(pairs),mean=sums[1]/sums[0];
  close(result.integral,sums[0]);close(result.mean,mean);close(result.variance,sums[2]/sums[0]-mean**2);
 }
});
const values='0,1,9\n1,2,8\n2,3,7\n3,4,6\n4,5,5';
function series(header,q){
 const t=A.table(header+'\n'+values,',');R.enrichTable(t,q);return t.series;
}
test('column roles disambiguate mass density, cumulative probability and named density',()=>{
 assert.ok(series('x,mass_density,cumulative_probability','mean').every(s=>!s.probability));
 assert.ok(series('x,probability_density,pressure','mean')[0].probability);
 const declared=series('x,foo,bar','The second column is a probability density. Give the mean.');
 assert.deepEqual(plain(declared.map(s=>!!s.probability)),[true,false]);
 assert.ok(series('x,foo,bar','This series is a probability density').every(s=>!s.probability));
 const invalid=A.table('x,pdf\n0,0\n1,2\n2,-1\n3,1\n4,2',',');
 R.enrichTable(invalid,'mean');assert.match(invalid.series[0].interpretationError,/nonnegative/i);
});
test('stereo records require explicit rectification, both focal lengths and metric scale',()=>{
 const good='rectified stereo, fx=420, fy=430, cx=-4, cy=9, baseline=15 cm';
 const expected={rectified:true,fx:420,fy:430,cx:-4,cy:9,baselineMeters:.15};
 assert.deepEqual(plain(R.calibration(good)),expected);
 assert.deepEqual(plain(R.calibration(JSON.stringify({schema:'rdbg.rectified-stereo.v1',...expected}))),expected);
 assert.equal(R.calibration('rectified fx=fy=420 cx=0 cy=0 baseline=2e-1 m').fy,420);
 for(const txt of [good.replace('fy=430, ',''),good.replace('rectified','possibly rectified'),good.replace('15 cm','15'),good.replace('rectified','rectified=false'),good+' fx=900',good.replace('15 cm','0 cm')])assert.equal(R.calibration(txt),null);
});
