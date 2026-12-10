import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import worker from '../dist/reality-debugger-review.mjs';
import {ReviewDatabase} from '../tools/review-server.mjs';
import {buildAssets,manifest} from '../tools/build.mjs';
const origin='https://test.invalid';
function fixture(t) {
 const db=new ReviewDatabase();t.after(()=>db.close());
 const env={DB:db,RDBG_WORKSPACE_CODE:randomBytes(32).toString('hex')};
 let cookie='';
 const call=(path,method='GET',body,headers={})=>worker.fetch(new Request(origin+path,{
  method,headers:{Origin:origin,Cookie:cookie,...headers},body:body===undefined?undefined:typeof body==='string'||body instanceof Uint8Array?body:JSON.stringify(body)}),env);
 const pair=async()=>{const r=await call('/api/pair','POST',{code:env.RDBG_WORKSPACE_CODE});assert.equal(r.status,200);cookie=r.headers.get('set-cookie').split(';')[0];};
 const project=async()=>{const r=await call('/api/projects','POST',{name:'Review'});assert.equal(r.status,201);return '/api/projects/'+(await r.json()).id;};
 return {call,pair,project};
}
test('all public routes serve the corresponding assets without a database',async()=>{
 for(const [route,value] of Object.entries(await buildAssets())){
  const r=await worker.fetch(new Request(origin+route),{});assert.equal(r.status,200);assert.equal(await r.text(),value);
 }
});
test('pairing, per-origin writes, readiness and logout',async t=>{
 const {call,pair}=fixture(t);
 assert.equal((await call('/api/projects')).status,401);
 assert.equal((await call('/api/pair','POST',{code:'incorrect'})).status,403);
 await pair();assert.equal((await (await call('/api/readiness')).json()).version,manifest.version);
 assert.equal((await call('/api/projects','POST',{name:'sample'},{Origin:'https://different.invalid'})).status,403);
 assert.equal((await call('/api/logout','POST',{})).status,200);
});
test('old-format report and small original round trip; archive and project deletion',async t=>{
 const {call,pair,project}=fixture(t);await pair();const base=await project();
 const original='x,y\n0,2\n1,3\n',r=await call(base+'/assets','POST',original,{'Content-Type':'text/csv','X-File-Name':'a.csv'});
 assert.equal(r.status,201);const a=await r.json();
 assert.equal(await (await call(base+'/assets/'+a.id)).text(),original);
 const report={schema:'rdbg.standalone-report.v1',projectId:base.split('/').at(-1),id:'1'.repeat(32),objective:'historical report',state:'answered',rounds:[],verified:false};
 assert.equal((await call(base+'/reports','POST',report)).status,200);
 assert.deepEqual(await (await call(base+'/reports/'+report.id)).json(),report);
 await call(base+'/assets/'+a.id,'DELETE');assert.equal((await (await call(base)).json()).assets.length,0);
 await call(base,'DELETE');assert.equal((await call(base)).status,404);
});
test('resumable upload retries, incomplete finish and byte-identical download',async t=>{
 const {call,pair,project}=fixture(t);await pair();const base=await project();
 const original=randomBytes(4*1024*1024+33),hash=b=>createHash('sha256').update(b).digest('hex');
 const meta={name:'observations.bin',mime:'application/octet-stream',size:original.length,sha256:hash(original)};
 const start=async()=>{const r=await call(base+'/assets?upload=begin','POST',meta);assert.ok(r.ok);return r.json();};
 const {id,chunkSize}=await start();const url=base+'/assets/'+id;
 assert.equal((await call(url+'?upload=finish','POST',{})).status,409);
 const parts=[];
 for(let pos=0,i=0;pos<original.length;pos+=chunkSize,i++){
  const bytes=original.subarray(pos,pos+chunkSize);parts.push(bytes);
  assert.ok((await call(url+'?upload=part&part='+i,'PUT',bytes,{'X-Chunk-SHA256':hash(bytes)})).ok);
  if(i===0){const retry=await start();assert.equal(retry.id,id);assert.deepEqual(retry.uploaded,[0]);}
 }
 assert.ok((await call(url+'?upload=finish','POST',{})).ok);
 assert.ok((await call(url+'?upload=finish','POST',{})).ok);
 for(const [i,expected] of parts.entries()){
  const r=await call(url+'?part='+i);assert.equal(r.headers.get('X-Chunk-SHA256'),hash(expected));assert.deepEqual(Buffer.from(await r.arrayBuffer()),expected);
 }
});
