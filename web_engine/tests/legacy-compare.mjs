import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {baselineAssets,runtime,plain,sha} from './harness.mjs';
import {buildAssets,bundle} from '../tools/build.mjs';
import {Script} from 'node:vm';
const path=process.argv[2];
if(!path)throw Error('Pass the 10.6 bundle path as the first argument');
const before=await baselineAssets(path),after=await buildAssets();
const b=await runtime(before),a=await runtime(after);
assert.deepEqual(Object.keys(before).sort(),Object.keys(after).sort());
for(const [route,source] of Object.entries(after))if(route.endsWith('.js'))new Script(source);
const normalize=x=>JSON.stringify(x);
for(const model of ['RDRequestModel','RDFrontalFaceModel'])assert.equal(sha(normalize(a[model])),sha(normalize(b[model])));
const complete=[], rejected=[];
for(const entry of b.RDEngine.catalog()){
 const next=a.RDEngine.catalog().find(t=>t.id===entry.id);
 assert.deepEqual(plain(next.exampleArguments),plain(entry.exampleArguments),entry.id);
 if(entry.id.startsWith('asset.') || entry.id.startsWith('research.'))continue;
 const probe=E=>{try{return {value:plain(E.run(entry.id,plain(entry.exampleArguments)))};}catch(e){return {error:e.message};}};
 const old=probe(b.RDEngine),updated=probe(a.RDEngine);
 assert.deepEqual(updated,old,entry.id);
 (old.error?rejected:complete).push(entry.id);
}
assert.equal(await readFile(new URL('../dist/reality-debugger-review.mjs',import.meta.url),'utf8'),await bundle());
console.log(JSON.stringify({baselineSha256:sha(await readFile(path)),baselineRoutes:Object.keys(before).length,retainedToolIds:b.RDEngine.catalog().length,reviewToolIds:a.RDEngine.catalog().length,successfulNumericalExamples:complete.length,identicalLegacyRejections:rejected,identicalModelPayloads:2,deterministicBuild:true},null,2));
