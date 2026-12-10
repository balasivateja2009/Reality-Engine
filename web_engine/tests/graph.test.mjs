import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime,plain,sha,rng} from './harness.mjs';
const {RDEngine:E,RDWorkflow:W} = await runtime();
const packet = {requestId:'r',projectId:'p',evidence:[]};
const calc = (id,expression,values = {}) => ({id,tool:'math.evaluate',args:{expression,values},evidenceIds:[]});
const ref = ($from,...path) => ({$from,path});
const reply = calls => ({requestId:'r',answer:'',assumptions:[],missingEvidence:[],calls});
const validate = (calls,p = packet) => E.validate(JSON.stringify(reply(calls)),p);
test('ordered and shuffled generated graphs agree with independent arithmetic',async () => {
  const random = rng(9034);
  for (let i=0;i<72;i++) {
    const a=random()*40-20,b=random()*20,c=random()-0.5;
    const calls=[calc('parent',a),calc('other',b),calc('combine',['mul','u','v'],{u:ref('parent','value'),v:ref('other','value')}),calc('final',['add','u',c],{u:ref('combine','value')})];
    for (let j=3;j>0;j--) {const k=Math.floor(random()*(j+1));[calls[k],calls[j]]=[calls[j],calls[k]];}
    const out=await E.execute(validate(calls),packet,[]);
    assert.deepEqual(plain(out.map(r=>r.node.id)),calls.map(r=>r.id));
    assert.equal(out.find(r=>r.node.id==='final').result.value,a*b+c);
  }
});
test('read original once, consume result, retain row mapping, declaration and evidence lineage',async () => {
  const csv='z,probability_density\n0,0\n1,2\n',id='table';
  const p={...packet,evidence:[{id,sha256:sha(csv)}]};
  const choices=[{id,name:'a.csv',blob:new Blob([csv])}];
  const calls=[{id:'density',tool:'data.densityMoments',args:{pairs:ref('read','pairs')},evidenceIds:[]},
    {id:'read',tool:'asset.series',args:{assetId:id,xColumn:0,yColumn:1},evidenceIds:[id]}];
  const out=await E.execute(validate(calls,p),p,choices);
  assert.deepEqual(plain(out[0].evidenceIds),[id]);
  assert.deepEqual(plain(out[0].node.declaredEvidenceIds),[]);
  assert.deepEqual(plain(out[0].args.pairs),ref('read','pairs'));
  assert.equal(out[1].result.provenance.sha256,sha(csv));
  assert.deepEqual(plain(out[1].result.provenance.dataRowIndexes),[1,2]);
  assert.ok(Math.abs(out[0].result.mean-2/3)<1e-14);
  p.evidence[0].sha256=sha('different original');
  const bad=await E.execute(validate(calls,p),p,choices);
  assert.deepEqual(plain(bad.map(r=>r.node.state)),['blocked','failed']);
});
test('failed or missing output blocks dependents and preserves independent results',async () => {
  const calls=[calc('bad',['log',-1]),calc('child','x',{x:ref('bad','value')}),calc('ok',7),calc('absent','x',{x:ref('ok','missing')})];
  const out=await E.execute(validate(calls),packet,[]);
  assert.deepEqual(plain(out.map(r=>r.node.state)),['failed','blocked','succeeded','failed']);
  assert.equal(out[2].result.value,7);
  assert.equal(E.verification(out).failed,3);
});
test('reject malformed graphs before execution, preserving request and evidence boundaries',async () => {
  const self=calc('a','x',{x:ref('a','value')});
  const invalid=[[self],[calc('a',0),calc('a',1)],[calc('a','x',{x:ref('absent','value')})],
    [calc('a',1),calc('b','x',{x:ref('a','__proto__')})],[{...calc('a',1),evidenceIds:['foreign']}],
    [calc('a',1),{id:'b',tool:'research.crossref',args:{query:ref('a','value')},evidenceIds:[]}],
    [calc('a',1),calc('b','x',{x:{$from:'a',path:['value'],extra:2}})],Array(7).fill(calc('a',1))];
  for(const plan of invalid) {
    assert.throws(()=>validate(plan,{...packet,researchAllowed:true}));
    await assert.rejects(E.execute(reply(plan),packet,[]));
  }
  assert.throws(()=>E.validate('[]',packet));
  assert.throws(()=>E.validate(JSON.stringify({...reply([]),requestId:'stale'}),packet));
});
test('cancellation is recorded for every unstarted operation',async () => {
  const out=await E.execute(reply([calc('p',1),calc('q','x',{x:ref('p','value')})]),packet,[],()=>true);
  assert.deepEqual(plain(out.map(r=>r.node.state)),['stopped','stopped']);
});
test('flat v2 requests preserve response shape, legacy reports pass through follow-up',async () => {
  const {id,...flat}=calc('a',3);
  const out=await E.execute(validate([flat]),packet,[]);
  assert.equal(out[0].result.value,3);
  const next=W.next({...packet,instructions:''},[{reply:reply([flat]),results:[{tool:flat.tool,result:{value:3},status:'calculated'}]}],false);
  assert.equal(next.previousRounds[0].results[0].result.value,3);
});
test('workflow advertises protocol and persists graph before asking for interpretation',async () => {
  const provider={id:'manual',label:'test',vision:false};
  const {packet:base}=await W.prepare({id:'p'},'Combine two computed values',[],provider);
  assert.equal(base.callProtocol.schema,'rdbg.call-graph.v1');
  let sent=0;const snapshots=[];
  const report=await W.automatic({base,images:[],choices:[],provider,signal:new AbortController().signal,
    save:async r=>snapshots.push(plain(r)),progress:()=>{},ask:async p=>{
      const calls=sent++===0?[calc('b',['add','a',4],{a:ref('a','value')}),calc('a',2)]:[];
      if(!calls.length)assert.equal(p.previousRounds[0].results[0].result.value,6);
      return JSON.stringify({...reply(calls),requestId:p.requestId,answer:calls.length?'Compute':'Six'});
    }});
  assert.equal(report.state,'answered');assert.equal(report.verified,false);
  assert.ok(snapshots.some(r=>r.state==='running'&&r.rounds?.[0]?.results?.length));
});
test('composed integration detects missing observations in original lineage',async()=>{
  const id='raw', text='x,y\n0,1\n.5,\n1,3';
  const p={...packet,evidence:[{id}]};
  const calls=[{id:'series',tool:'asset.series',args:{assetId:id,xColumn:0,yColumn:1},evidenceIds:[id]},
    {id:'moments',tool:'data.densityMoments',args:{pairs:ref('series','pairs')},evidenceIds:[]}];
  const [read,moments]=await E.execute(reply(calls),p,[{id,name:'v.csv',blob:new Blob([text])}]);
  assert.equal(read.result.provenance.excludedRows,1);assert.equal(moments.node.state,'failed');assert.match(moments.error,/excluded/);
});
