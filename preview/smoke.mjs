// Run against a disposable world session on a local Chrome DevTools endpoint.
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';

const base = process.env.REALITY_SMOKE_URL || 'http://127.0.0.1:8765';
const debugPort = process.env.REALITY_SMOKE_CDP_PORT || '9229';
const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
const page = targets.find(target => target.type === 'page');
const socket = new WebSocket(page.webSocketDebuggerUrl);
const calls = new Map(), errors = [];
const recording=[];
let id = 0;
socket.onmessage = event => {
  const json = JSON.parse(event.data);
  if (json.method === 'Runtime.exceptionThrown') errors.push(json.params.exceptionDetails);
  if(json.method==='Page.screencastFrame'){
    const {sessionId,data,metadata}=json.params;
    send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
    if(recording.length<1800)recording.push({time:metadata.timestamp||Date.now()/1000,data});
  }
  if (json.id && calls.has(json.id)) {
    const {resolve, reject} = calls.get(json.id);
    calls.delete(json.id);
    if (json.error) reject(Error(json.error.message));
    else resolve(json.result);
  }
};
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
const send = (method, params = {}) => new Promise((resolve, reject) => {
  calls.set(++id, {resolve, reject});
  socket.send(JSON.stringify({id, method, params}));
});
const evaluate = async expression => {
  const answer = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
  if(answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
  return answer.result.value;
};
async function waitFor(expression,timeout=15000) {
  const deadline = Date.now()+timeout;
  while(Date.now()<deadline){
    if(await evaluate(expression))return;
    if(errors.length)throw Error(JSON.stringify(errors[0]));
    await new Promise(resolve=>setTimeout(resolve,120));
  }
  throw Error('Timed out: '+expression+' · '+await evaluate("document.querySelector('#status,#notice')?.textContent"));
}
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const button = label => evaluate(`[...document.querySelectorAll('#tools button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`);
const world = async () => (await (await fetch(base+'/api/world')).json()).world;
const whenStatus = text => waitFor(`document.querySelector('#status').textContent.includes(${JSON.stringify(text)})`);
async function capture(name) {
  const {data} = await send('Page.captureScreenshot',{format:'png'});
  await writeFile(new URL('../artifacts/'+name+'.png',import.meta.url), Buffer.from(data,'base64'));
}

async function verifyStudies(){
  const choose = op => evaluate(`(()=>{const picker=document.querySelector('#study-operation'); picker.value=${JSON.stringify(op)}; picker.dispatchEvent(new Event('change'));})()`);
  const fill = values => evaluate(`Object.entries(${JSON.stringify(values)}).forEach(([key,value])=>{
    document.querySelector('[name="'+key+'"]').value=typeof value==='string'?value:JSON.stringify(value);
  });`);
  const run = async(label) => {await button('Run study');await whenStatus('Study recorded');assert.match(
    await evaluate("document.querySelector('#result h3').textContent"),new RegExp(label));};
  await click('#enter');await click('[data-tab=studies]');
  for(const [op,label] of [
    ['math.symbolic','Analyze an equation'],['math.ode','Integrate an ODE'],
    ['sim.mechanics','Mechanics'],['sim.circuitDC','Electrical DC'],['sim.optics','Optical interface'],
    ['sim.thermalLumped','Thermal'],['sim.idealGas','Ideal gas'],['sim.wave1D','waves'],
    ['sim.electromagnetism','Charged'],['sim.fluidStatics','Fluid'],['electrothermal','electrothermal'],
  ]){await choose(op);await run(label);}
  await choose('sim.electromagnetism');await run('Charged');
  await button('Show path in world');await whenStatus('Study trajectory displayed');
  await choose('createBranch');await fill({name:'low-gravity check'});await run('gravity branch');
  await choose('world.compareBranches');await run('Compare');
  await choose('sensor');await fill({rows:[[0,2],[.04,4],[.1,6]]});await run('sensor');
  await choose('audio');
  await evaluate(`(()=>{
    const rate=8000, count=4000, buffer=new ArrayBuffer(44+count*2), w=new DataView(buffer);
    const text=(at,s)=>[...s].forEach((c,i)=>w.setUint8(at+i,c.charCodeAt(0)));
    text(0,'RIFF');w.setUint32(4,36+count*2,true);text(8,'WAVE');text(12,'fmt ');w.setUint32(16,16,true);
    w.setUint16(20,1,true);w.setUint16(22,1,true);w.setUint32(24,rate,true);w.setUint32(28,rate*2,true);
    w.setUint16(32,2,true);w.setUint16(34,16,true);text(36,'data');w.setUint32(40,count*2,true);
    for(let i=0;i<count;i++)w.setInt16(44+2*i,10000*Math.sin(2*Math.PI*750*i/rate),true);
    const files=new DataTransfer();files.items.add(new File([buffer],'fixture.wav',{type:'audio/wav'}));
    document.querySelector('[name="wav"]').files=files.files;
  })()`);
  await run('audio');
  await choose('stereo');
  await fill({fx:84,fy:84,cx:34,cy:22,baselineMeters:.12,maxDisparity:10,stride:5});
  await evaluate(`(async()=>{
    const width=68,height=44;let seed=301;
    const texture=Uint8Array.from({length:width*height},()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>24));
    for(const [name,offset] of [['left',0],['right',5]]){
      const cv=document.createElement('canvas');cv.width=width;cv.height=height;
      const ctx=cv.getContext('2d'), img=ctx.createImageData(width,height);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const v=x+offset<width?texture[y*width+x+offset]:0,i=(y*width+x)*4;
        img.data.set([v,v,v,255],i);
      }
      ctx.putImageData(img,0,0);
      const bytes=await new Promise(resolve=>cv.toBlob(resolve,'image/png'));
      const files=new DataTransfer();files.items.add(new File([bytes],name+'.png',{type:'image/png'}));
      document.querySelector('[name="'+name+'"]').files=files.files;
    }
  })()`);
  await run('stereo');
  await evaluate("document.querySelector('#result textarea').value=JSON.stringify({origin:[3,2,0],rotation:[[1,0,0],[0,-1,0],[0,0,-1]]})");
  await button('Review editable assembly');await whenStatus('Assembly ready');
  await button('Apply reviewed plan');await whenStatus('Plan applied');
  assert.ok((await world()).entities.some(e=>e.kind==='reconstructed'));
  await choose('fitSpring');await fill({rows:Array.from({length:9},(_,i)=>[i*.01, .05+31*i*.01]),massKg:.29,restLengthM:.37});
  await run('spring');
  await capture('world-field-studies');
  await button('Review editable assembly');await whenStatus('Assembly ready');
  await button('Apply reviewed plan');await whenStatus('Plan applied');
  const id=(await world()).experiments.find(exp=>exp.name==='Fitted spring model').id;
  await choose('world.runExperiment');await fill({experimentId:id});await run('saved');
  await button('Play in world');await whenStatus('Solver playback');
  await choose('investigateModel');await fill({pairs:Array.from({length:10},(_,i)=>[i,.8+i*1.2])});
  await run('investigation');
  assert.match(await evaluate("document.querySelector('#result').textContent"),/held-out RMSE/);
  await button('World study history');await whenStatus('World study history loaded');
  assert.ok((await world()).investigations.length>5);
  console.log('Chrome verified equations, scientific labs, audio, sensors, stereo registration, spring conversion, playback and investigation history.');
}

async function verifyWorkflows(){
  const pick = (selector, value) => evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});
    input.value=${JSON.stringify(value)}; input.dispatchEvent(new Event('change'));})()`);
  const publish = async (path, body) => {
    const response=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    assert.ok(response.ok,JSON.stringify(result));
    return result;
  };
  await click('[data-tab=workflows]');
  assert.equal(await evaluate("document.querySelector('#workflow-track').options.length"),9);
  for(const [track,label,op] of [
    ['creation','Plan with the assistant',null],
    ['reconstruction','Reconstruct and register stereo','stereo'],
    ['debugger','Compare measured and simulated motion','diagnose.compareWorld'],
    ['reverse','Fit a candidate equation','math.fit'],
    ['equipment','Fit and build a spring apparatus','fitSpring'],
    ['equation','Integrate a state model','math.ode'],
    ['laboratories','Electromagnetism','sim.electromagnetism'],
    ['laws','Assign a force equation','configureForce'],
    ['autonomous','Record sensor evidence','sensor'],
  ]){
    await click('[data-tab=workflows]');
    await pick('#workflow-track',track);
    await button(label);
    if(op)assert.equal(await evaluate("document.querySelector('#study-operation').value"),op);
    else assert.equal(await evaluate("document.querySelector('#panel-title').textContent"),'Research assistant');
  }
  await pick('[name=rows]',JSON.stringify(Array.from({length:15},(_,i)=>[i*.1,.18+2.1*i*.1])));
  await pick('[name=unit]','N');
  await button('Run study');await whenStatus('Study recorded');
  await button('Investigate these observations');await whenStatus('Workflow inputs loaded');
  await pick('#workflow-name','Browser load response');
  await pick('#workflow-expression','gain*x + baseline');
  await pick('#workflow-nominal','{"gain":1,"baseline":0}');
  await pick('#workflow-tolerance','0.001');
  await button('Save workflow');await whenStatus('Workflow saved');
  await button('Run next stage');await whenStatus('Workflow stage saved');
  await click('[data-tab=workflows]');
  await button('Saved workflows');await whenStatus('Saved workflows loaded');
  await button('Browser load response');await button('Run next stage');await whenStatus('Workflow stages complete');
  assert.match(await evaluate("document.querySelector('#result').textContent"),/meets holdout tolerance/);
  assert.equal(await evaluate("document.querySelector('#workflow-track').value"),'autonomous');
  await evaluate("document.querySelector('#result .study-plot').scrollIntoView({block:'center'})");
  await capture('world-research-workflows');

  const points=[];
  for(const x of [0,.4])for(const y of [0,.3])for(const z of [0,.25])points.push([x,y,z]);
  const frame={id:'capture_frame',kind:'camera',unit:'m',calibrated:true,rotation:[[1,0,0],[0,1,0],[0,0,1]],origin:[1,1,1]};
  const {plan}=await publish('plan',{edit:{registerPointClouds:[
    {id:'capture_a',frame,points},
    {id:'capture_b',frame:{...frame,origin:[1.002,1,1]},points},
  ]}});
  assert.equal((await publish('execute',plan)).results[0].status,'succeeded');
  await click('[data-tab=workflows]');
  await pick('#workflow-track','equipment');
  await button('New equipment workflow');await whenStatus('Workflow inputs loaded');
  await pick('#workflow-name','Browser evidence proxy');
  await evaluate("[...document.querySelector('#workflow-clouds').options].forEach(o=>o.selected=o.value.startsWith('capture_'))");
  await button('Save workflow');await whenStatus('Workflow saved');
  await button('Run both stages');await whenStatus('Workflow stages complete');
  assert.match(await evaluate("document.querySelector('#result').textContent"),/100\.0% overlap/);
  await button('Review equipment placement');await whenStatus('Review measured equipment');
  await button('Apply reviewed plan');await whenStatus('Plan applied');
  const proxy=(await world()).entities.find(item=>item.name==='Browser evidence proxy');
  assert.equal(proxy.dynamics.mass.value,null);
  assert.equal(proxy.provenance.derivedFrom.length,2);
  await button('Inspect placed proxy');
  await pick('#proxy-size','0.45,0.31,0.27');
  await button('Review proxy edit');await whenStatus('Proxy edit ready');
  await button('Apply reviewed plan');await whenStatus('Plan applied');
  const edited=(await world()).entities.find(item=>item.id===proxy.id);
  assert.equal(edited.epistemic,'assumed');
  assert.deepEqual(edited.geometry.size,[.45,.31,.27]);
  assert.equal(edited.provenance.derivedFrom.length,2);
  console.log('Chrome verified nine workflow routes, sensor-to-investigation handoff, stage resume, scan fusion and reviewed equipment editing.');
}

async function verifyScienceGraph(){
  const set = (selector, value, dispatch=false) => evaluate(
    `(()=>{const control=document.querySelector(${JSON.stringify(selector)});control.value=${JSON.stringify(value)};
      if(${dispatch})control.dispatchEvent(new Event('change'));})()`);
  await click('[data-tab=workflows]');
  await button('Scientific task graph');
  await waitFor("document.querySelector('#science-graph-capability')?.options.length>=10");
  assert.match(await evaluate("document.querySelector('#actions pre').textContent"),/output|massKg/);
  await button('Record sensor evidence');
  const rows=Array.from({length:24},(_,index)=>[index*.21,.31+index*.21*1.97]);
  await set('[name=rows]',JSON.stringify(rows));
  await set('[name=unit]','N');
  await button('Run study');await whenStatus('Study recorded');
  await button('Use observations in a scientific graph');
  const graph=JSON.parse(await evaluate("document.querySelector('#scientific-graph-plan').value"));
  assert.equal(graph.nodes[0].tool,'evidence.sensor');
  assert.equal(graph.nodes[0].args.studyId,graph.nodes[0].evidenceIds[0]);
  await waitFor("document.querySelector('#science-graph-capability')?.options.length>=10");
  await set('#science-graph-capability','sim.idealGas',true);
  await button('Add graph node');
  assert.match(await evaluate("document.querySelector('#scientific-graph-plan').value"),/sim.idealGas/);
  graph.objective='Estimate the gain of the recorded sensor response';
  graph.nodes.push({id:'fitted',tool:'math.fit',args:{expression:'gain*x+bias',initial:{gain:1,bias:0},
      pairs:{$ref:'observed.pairs'}}},
    {id:'partial',tool:'sim.fluidStatics',args:{depthM:{value:40,unit:'cm'},fluidDensityKgM3:990,
      surfacePressurePa:{$ref:'fitted.parameters.gain'}}});
  await set('#scientific-graph-plan',JSON.stringify(graph,null,2));
  await button('Run scientific graph');await whenStatus('Scientific graph recorded');
  await waitFor("document.querySelector('#result').textContent.includes('fitted · verified')");
  assert.match(await evaluate("document.querySelector('#result').textContent"),/partial · failed/);
  const result=(await world()).investigations.findLast(item=>item.operation==='scientificGraph').result;
  assert.equal(result.status,'partial');
  assert.ok(Math.abs(result.nodes.find(item=>item.id==='fitted').result.parameters.gain-1.97)<1e-6);
  await button('Saved scientific graphs');await whenStatus('Scientific graph history loaded');
  await button(graph.objective);
  await evaluate("(()=>{const details=document.querySelectorAll('#result details')[1];details.open=true;details.scrollIntoView({block:'center'});})()");
  await capture('world-scientific-task-graph');
  console.log('Chrome verified the scientific registry, sensor handoff, result references, independent fit verification, unit failure and saved graph report.');
}

async function verifyAIFirst(){
  await click('#enter-empty');await whenStatus('Empty world ready');
  assert.equal((await world()).entities.length,1);
  assert.equal(await evaluate("!document.querySelector('#manual-tools').open && document.querySelector('#objective-text')===document.activeElement"),true);
  const objective='Create a hollow aluminum calibration sleeve beside a fixed stand.';
  const envelope={schema:'rdbg.ai-command.v1',requestId:'author-sleeve',summary:objective,commands:[
    {id:'build',action:'world.construct',params:{steps:[{tool:'bodies',args:{items:[
      {id:'stand',shape:'box',parent:'',dimensions:[.25,.3,.25],position:[0,.15,0],mass:0,anchored:true,material:'steel'},
      {id:'sleeve',shape:'tube',parent:'stand',dimensions:[.15,.11,.25],position:[.55,1.3,-.2],mass:0,anchored:false,material:'aluminum'},
    ]}}]}}]};
  const send=async(path,body)=>{
    const response=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const answer=await response.json();assert.ok(response.ok,JSON.stringify(answer));return answer;
  };
  const reviewed=await send('plan',{envelope});
  const applied=await send('execute',reviewed.plan);
  assert.equal(applied.results[0].status,'succeeded');
  await click('#world-button');await button('Undo');await whenStatus('World synchronized');await button('Redo');await whenStatus('World synchronized');
  await button('World assembly');
  await evaluate("(()=>{const s=document.querySelector('#assembly-entity'); s.value='stand';s.dispatchEvent(new Event('change'));})()");
  await button('Focus entity');await button('Move with gizmo');await whenStatus('Drag a gizmo axis');
  await capture('world-ai-first-assembly');
  await click('#close');await click('#world-button');await button('World assembly');
  await evaluate(`(()=>{const s=document.querySelector('#assembly-entity');s.value='stand';s.dispatchEvent(new Event('change'));
    document.querySelector('#assembly-position').value='0.4, 0.15, 0.1';})()`);
  await button('Review assembly pose');await whenStatus('World edit ready for review');
  await button('Apply reviewed plan');await whenStatus('Plan applied');
  const sleeve=(await world()).entities.find(item=>item.id==='sleeve');
  for(const [i,expected] of [.95,1.3,-.1].entries())assert.ok(Math.abs(sleeve.pose.position[i]-expected)<1e-10);
  await click('#close');await capture('world-ai-first');
  console.log('Chrome verified the empty-world entry and in-world objective input, public reviewed construction, undo/redo and assembly pose editing.');
}

async function verifyPersonalWorld(){
  const suffix=crypto.randomUUID().slice(0,7);
  const reboundName='Rebound verification '+suffix;
  const programName='Programmable smoke world '+suffix;
  const reconstructionName='Verified reconstruction '+suffix;
  const call=async(path,payload)=>{
    const r=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const result=await r.json();assert.ok(r.ok,JSON.stringify(result));return result;
  };
  const buttonInSheet=label=>evaluate(`[...document.querySelectorAll('#context button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`);
  const titleIs=title=>waitFor(`document.querySelector('#context-title').textContent===${JSON.stringify(title)}`);
  const shows=text=>waitFor(`document.querySelector('#context-body').textContent.includes(${JSON.stringify(text)})`);
  const setField=(label,value)=>evaluate(`(()=>{const field=[...document.querySelectorAll('#context-body label')]
    .find(item=>item.firstChild?.textContent===${JSON.stringify(label)})?.querySelector('input,select');
    if(!field)throw Error('Missing field '+${JSON.stringify(label)});
    if(field.type==='checkbox')field.checked=${JSON.stringify(value)};
    else field.value=${JSON.stringify(value)};
    field.dispatchEvent(new Event('change'));})()`);
  if((await world()).template!=='empty_grid'||(await world()).entities.length){
    await click('#world-menu summary');await click('#create-world');await buttonInSheet('Create empty world');
    await waitFor("!document.querySelector('#empty-message').hidden && document.querySelector('#playbar').hidden");
  }
  const project=await world();
  assert.equal(project.template,'empty_grid');
  await waitFor("!document.querySelector('#empty-message').hidden && document.querySelector('#playbar').hidden");
  assert.equal(await evaluate("!!document.querySelector('#dock,#study-operation,#scientific-graph-plan')"),false);
  await capture('personal-world-empty');
  async function publish(objective,...commands){
    await call('plan',{publish:true,envelope:{schema:'rdbg.ai-command.v1',requestId:crypto.randomUUID(),summary:objective,objective,
      commands:commands.map(([action,params],index)=>({id:'step'+index,action,params,...(index?{dependsOn:['step'+(index-1)]}:{})}))}});
    await titleIs('Proposed next step');await shows(objective);await buttonInSheet('Apply');
    await waitFor("document.querySelector('#notice').textContent.includes('Applied to your world')");
  }
  async function empty(){
    await click('#world-menu summary');await click('#create-world');await buttonInSheet('Create empty world');
    await waitFor("!document.querySelector('#empty-message').hidden && document.querySelector('#playbar').hidden");
  }
  async function mouse(type,x,y,button='none',buttons=0){await send('Input.dispatchMouseEvent',{type,x,y,button,buttons,clickCount:1});}
  if(process.env.REALITY_SMOKE_REALISM==='1'){
    assert.deepEqual((await world()).entities,[]);
    await click('#world-menu summary');await click('#add-component');await titleIs('Add component');
    await waitFor("[...document.querySelectorAll('#context-body button')].some(item=>item.textContent==='Place component')");
    await setField('Name','Rebound sphere');await setField('Shape','sphere');
    await setField('Motion','mobile');await setField('Radius (m)',.18);
    await buttonInSheet('Place component');await titleIs('Rebound sphere');
    await buttonInSheet('Properties');
    await setField('Restitution override (0–1)',.65);await buttonInSheet('Update contact properties');
    await waitFor("document.querySelector('#notice').textContent.includes('World updated')");
    assert.equal((await world()).entities[0].dynamics.restitutionOverride,.65);
    await click('#world-menu summary');await click('#add-ground');await titleIs('Add physical ground');
    await setField('Ground elevation (m)',-.65);await setField('Restitution (0–1)',.9);
    await buttonInSheet('Place ground');await titleIs('Physical ground');
    const ground=(await world()).entities.find(item=>item.geometry.type==='plane');
    assert.equal(ground.pose.position[1],-.65);
    await click('#run-system');await buttonInSheet('Solid contact');
    await waitFor("!document.querySelector('#transport').hidden");
    await click('#play-toggle');
    await evaluate("document.querySelector('#scrub').value=13;document.querySelector('#scrub').dispatchEvent(new Event('input'))");
    await capture('personal-world-solid-contact');
    await click('#world-menu summary');await click('#save-world');await titleIs('Save world');
    await setField('Name',reboundName);
    await buttonInSheet('Save');
    await waitFor("document.querySelector('#notice').textContent.includes('World saved')");
    await empty();
    await click('#world-menu summary');await click('#open-world');await titleIs('Open world');
    await shows(reboundName);
    await buttonInSheet(reboundName);
    await waitFor("document.querySelector('#notice').textContent.includes('World opened')");
    assert.equal((await world()).entities.find(item=>item.id===ground.id).material.restitution.value,.9);
    await click('#run-system');await buttonInSheet('Solid contact');
    await waitFor("!document.querySelector('#transport').hidden");
    await empty();
    await evaluate(`(()=>{const rows=Array.from({length:151},(_,i)=>[i/50,1.8*Math.exp(-1.17*i/50)].join(','));
      const files=new DataTransfer();files.items.add(new File([['time_s,V',...rows].join('\\n')],
        'sensor-decay.csv',{type:'text/csv'}));const input=document.querySelector('#files');
      input.files=files.files;input.dispatchEvent(new Event('change'));})()`);
    await shows('Measurements');await buttonInSheet('Discover dynamics');await titleIs('Discover scalar dynamics');
    await buttonInSheet('Discover and review');await titleIs('Ready to review');
    await buttonInSheet('Apply to world');await shows('Dynamics discovery');
    await capture('personal-world-discovery');
    await empty();
    console.log('Chrome verified empty space, explicit ground, restitution playback, saved replay and sensor equation discovery.');
  }
  const parts = [
    {id:'supply',entityId:'supply',type:'V',n1:'plus',n2:'0',value:8.6},
    {id:'lever',entityId:'lever',type:'SW',n1:'plus',n2:'out',value:.08,closed:false},
    {id:'beacon',entityId:'beacon',type:'LAMP',n1:'out',n2:'0',value:7.3},
  ];
  const entities=parts.map((item,i)=>({id:item.id,name:['Battery','Switch','Lamp'][i],isStatic:true,
    pose:{position:[i-1,.21,0]},geometry:i===2?{type:'sphere',radius:.19}:{type:'box',size:[.35,.38,.38]},
    material:{preset:i===2?'glass':'plastic',color:['#647382','#45767c','#edbc77'][i]}}));
  await publish('Build a battery, switch and signal lamp on a shared circuit.',
    ['world.compose',{upsert:{entities,circuits:[{id:'signal',components:parts}],
      experiments:[{id:'signalDC',name:'Signal lamp',model:'circuitDC',circuitId:'signal'}]}}],
    ['world.runExperiment',{experimentId:'signalDC'}]);
  assert.equal((await world()).circuits[0].components[1].closed,false);
  await click('#close-context');
  await mouse('mouseMoved',530,340);await mouse('mousePressed',530,340,'left',1);
  await mouse('mouseMoved',660,350,'none',1);await mouse('mouseReleased',660,350,'left');
  await click('#frame-world');
  await capture('personal-world-circuit-before-pick');
  const [cx,cy]=await evaluate('[innerWidth/2, innerHeight/2]');
  await mouse('mousePressed',cx,cy,'left',1);await mouse('mouseReleased',cx,cy,'left');
  await titleIs('Switch');
  await buttonInSheet('Turn on');await shows('On');
  assert.equal((await world()).circuits[0].components[1].closed,true);
  await capture('personal-world-circuit');
  await buttonInSheet('Move');
  await mouse('mousePressed',cx,cy,'left',1);await mouse('mouseMoved',cx+35,cy+4,'none',1);await mouse('mouseReleased',cx+35,cy+4,'left');
  await waitFor("document.querySelector('#notice').textContent.includes('World updated')");
  const moved=(await world()).entities.find(item=>item.id==='lever').pose.position;
  assert.notDeepEqual(moved,[0,.21,0]);
  await click('#world-menu summary');await click('#undo');
  await waitFor("document.querySelector('#context').hidden");
  assert.deepEqual((await world()).entities.find(item=>item.id==='lever').pose.position,[0,.21,0]);
  await click('#world-menu summary');await click('#redo');
  await waitFor("document.querySelector('#notice').textContent.includes('World updated')");
  assert.deepEqual((await world()).entities.find(item=>item.id==='lever').pose.position,moved);
  await empty();
  await publish('Show a confined electron in its second energy state.',
    ['world.compose',{upsert:{visualizations:[{id:'confined',name:'Confined electron',model:'infiniteWell',widthNm:1.7,massElectron:1,state:2}]}}],
    ['math.visualize',{id:'confined'}]);await titleIs('Confined electron');
  await capture('personal-world-quantum');
  await evaluate("[...document.querySelectorAll('#context label')].find(l=>l.textContent.startsWith('Well width')).querySelector('input').value='3.4'");
  await buttonInSheet('Update view');await waitFor("document.querySelector('#notice').textContent.includes('View updated')");
  assert.equal((await world()).visualizations[0].widthNm,3.4);
  assert.equal(await evaluate("document.querySelectorAll('#figure canvas').length"),3);
  await empty();
  await publish('Plot a parameterized warped surface in three dimensions.',
    ['world.compose',{upsert:{visualizations:[{id:'saddle',name:'Warped surface',model:'surface',expression:'gain*x*y + sin(x)',
      domain:[-2,2],secondDomain:[-2,2],parameters:{gain:.4}}]}}],['math.visualize',{id:'saddle'}]);
  await titleIs('Warped surface');
  await evaluate("document.querySelector('#context input[type=number]').value='-.5'");
  await buttonInSheet('Update view');await waitFor("document.querySelector('#notice').textContent.includes('View updated')");
  assert.equal((await world()).visualizations[0].parameters.gain,-.5);
  await mouse('mousePressed',510,325,'left',1);await mouse('mouseMoved',617,350,'none',1);await mouse('mouseReleased',617,350,'left');
  await capture('personal-world-surface');
  await empty();
  await publish('Plot the state trajectory of two compartments exchanging a conserved quantity.',
    ['world.compose',{upsert:{visualizations:[{id:'exchange',name:'Compartment exchange',model:'phasePortrait',
      rhs:['transfer * (y1 - y0)','transfer * (y0 - y1)'],initial:[.18,1.7],domain:[0,4],
      axes:['Left (mol/L)','Right (mol/L)'],parameters:{transfer:.48}}]}}],
    ['math.visualize',{id:'exchange'}]);
  await titleIs('Compartment exchange');await shows('One trajectory');
  await evaluate("document.querySelector('#context input[type=number]').value='.23'");
  await buttonInSheet('Update view');await waitFor("document.querySelector('#notice').textContent.includes('View updated')");
  assert.equal((await world()).visualizations[0].parameters.transfer,.23);
  await capture('personal-world-phase');
  await empty();
  await publish('Build two suspended masses with a restoring spring and record the motion.',
    ['world.construct',{steps:[
      {tool:'bodies',args:{items:[
        {id:'mount',parent:'',shape:'box',dimensions:[.3,.14,.3],position:[0,2.7,0],mass:0,anchored:true,material:'steel'},
        {id:'upper',parent:'mount',shape:'sphere',dimensions:[.14,0,0],position:[.35,1.9,0],mass:.5,anchored:false,material:'aluminum'},
        {id:'lower',parent:'mount',shape:'sphere',dimensions:[.16,0,0],position:[.46,1.2,0],mass:.7,anchored:false,material:'steel'},
      ]}},
      {tool:'springs',args:{items:[
        {id:'hanger',a:'mount',b:'upper',stiffness:55,restLength:.6,damping:.1},
        {id:'coupler',a:'upper',b:'lower',stiffness:45,restLength:.5,damping:.2},
      ]}},
      {tool:'mechanics',args:{id:'coupledMotion',duration:2,step:.004}},
    ]}]);
  await click('#run-system');await waitFor("!document.querySelector('#transport').hidden");
  await evaluate("(()=>{const bar=document.querySelector('#scrub');bar.value=12;bar.dispatchEvent(new Event('input'));})()");
  await click('#step');
  assert.equal(await evaluate("Number(document.querySelector('#scrub').value)"),13);
  await capture('personal-world-mechanics');
  await empty();
  const optics=[['source','source',-1,.06],['relay','thin_lens',0,0],['target','screen',1.3,0]].map(
    ([id,type,x,height])=>({id,type,x,height,angle:0,focal:.7,aperture:.3}));
  await publish('Send an offset beam through a movable relay to a screen.',
    ['world.construct',{steps:[{tool:'optics',args:{experimentId:'relayTrace',items:optics}}]}],
    ['world.runExperiment',{experimentId:'relayTrace'}]);
  await shows('on screen');await capture('personal-world-optics');
  await empty();
  await evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=240;canvas.height=160;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#243e50';ctx.fillRect(0,0,240,160);
      ctx.fillStyle='#d1d2bb';ctx.fillRect(55,48,115,62);
      const bytes=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const files=new DataTransfer();
      files.items.add(new File([bytes],'fixture.png',{type:'image/png'}));
      const input=document.querySelector('#files');input.files=files.files;input.dispatchEvent(new Event('change'));})()`);
  await shows('Saved as source evidence');
  const evidence=(await world()).evidence[0];
  await publish('Mark the support visible in the uploaded fixture image.',
    ['reconstruct.annotate',{evidenceId:evidence.id,frame:0,components:[{id:'support',name:'Possible support',bbox:[.23,.3,.48,.38],shape:'box'}]}]);
  await shows('Possible component');await capture('personal-world-evidence');
  await buttonInSheet('Measure Possible support');
  await titleIs('Reconstruct Possible support');
  for(const [label,value] of [['Width',24],['Height',32],['Depth',18],['Measurement unit','cm'],
    ['Measurement source','Digitally recorded caliper values'],['Y (m)',.4]])await setField(label,value);
  await buttonInSheet('Create measured part');
  await waitFor("document.querySelector('#notice').textContent.includes('Measured part created')");
  const proxy=(await world()).entities.find(item=>item.name==='Possible support');
  assert.equal(proxy.provenance.sourceDigest,evidence.sourceDigest);
  assert.deepEqual(proxy.geometry.size,[.24,.32,.18]);
  const draft=(await call('agent/start',{objective:'Use a measured support to estimate hydrostatic pressure and buoyancy.',
    program:{schema:'rdbg.program.v1',steps:[{id:'study',operation:'run_science_graph',args:{
      schema:'rdbg.science-graph.v1',objective:'Recalculate with a denser liquid',nodes:[
        {id:'support',tool:'world.readEntity',args:{entityId:proxy.id}},
        {id:'column',tool:'sim.fluidStatics',args:{depthM:1.1,fluidDensityKgM3:1100,
          submergedVolumeM3:{$ref:'support.geometryVolumeM3'}}}
      ]}}]}})).task;
  await titleIs('Ready to review');
  await shows('Review completed steps');await capture('personal-world-agent-review');
  await buttonInSheet('Apply to world');
  await waitFor("document.querySelector('#notice').textContent.includes('Applied to your world')");
  await shows('Buoyant force');
  assert.equal((await (await fetch(base+'/api/agent/task?id='+draft.id)).json()).task.status,'applied');
  await click('#world-menu summary');await click('#save-world');
  await titleIs('Save world');
  await setField('Name',programName);
  await buttonInSheet('Save');
  await waitFor("document.querySelector('#notice').textContent.includes('World saved')");
  const beforeExample=(await world()).id;
  await click('#world-menu summary');await click('#examples');await titleIs('Examples');
  await waitFor("document.querySelector('#context-body button')");
  await evaluate("document.querySelector('#context-body button').click()");
  await waitFor("document.querySelector('#notice').textContent.includes('Example loaded')");
  assert.equal(await evaluate('location.pathname'),'/world/');
  assert.notEqual((await world()).id,beforeExample);
  await click('#world-menu summary');await click('#undo');
  await waitFor("document.querySelector('#notice').textContent.includes('World updated')");
  assert.equal((await world()).id,beforeExample);
  await click('#world-menu summary');await click('#open-world');await titleIs('Open world');
  await shows(programName);
  await buttonInSheet(programName);
  await waitFor("document.querySelector('#notice').textContent.includes('World opened')");
  assert.equal((await world()).id,beforeExample);
  await empty();
  await click('#world-menu summary');await click('#open-world');await titleIs('Open world');
  await waitFor(`!!document.querySelector('[data-recovery-id="${beforeExample}"]')`);
  await evaluate("document.querySelector('#context details').open=true");
  await click(`[data-recovery-id="${beforeExample}"]`);
  await waitFor("document.querySelector('#notice').textContent.includes('World recovered')");
  assert.equal((await world()).id,beforeExample);
  await click('#world-menu summary');await click('#assistant-settings');await titleIs('Assistant settings');
  await evaluate(`(()=>{const provider=document.querySelector('#context select');provider.value='openai';
    provider.dispatchEvent(new Event('change'));document.querySelector('#context input').value='local-settings-fixture';
    document.querySelector('#context input[type=password]').value='memory-only-fixture';})()`);
  await buttonInSheet('Save settings');
  const settings=await evaluate("JSON.parse(localStorage.getItem('reality.provider-settings'))");
  assert.equal(settings.connection.model,'local-settings-fixture');assert.equal(settings.connection.apiKey,undefined);
  await evaluate("localStorage.removeItem('reality.provider-settings')");
  await empty();
  await evaluate(`(()=>{const rows=Array.from({length:18},(_,i)=>[i/20,.14+1.62*i/20].join(','));
    const files=new DataTransfer();files.items.add(new File([['time_s,V',...rows].join('\\n')],
      'recording.csv',{type:'text/csv'}));
    const input=document.querySelector('#files');input.files=files.files;input.dispatchEvent(new Event('change'));})()`);
  await shows('Measurements');
  await buttonInSheet('Fit a model');await titleIs('Fit a model');
  await setField('Model equation','offset+gain*x');
  await setField('Starting parameter values, e.g. gain=1, offset=0','offset=0, gain=1');
  await setField('Acceptable held-out error (V)',1e-6);
  await buttonInSheet('Fit and validate');
  await titleIs('Ready to review');await buttonInSheet('Apply to world');
  await shows('Held-out prediction error');await shows('meets holdout tolerance');
  await capture('personal-world-investigation');
  await empty();
  await click('#world-menu summary');await click('#add-component');await titleIs('Add component');
  await waitFor("[...document.querySelectorAll('#context-body button')].some(item=>item.textContent==='Place component')");
  await setField('Name','Cylindrical gauge support');await setField('Shape','cylinder');
  await setField('Motion','mobile');await setField('Radius (m)',.12);await setField('Height (m)',.43);
  await buttonInSheet('Place component');await titleIs('Cylindrical gauge support');
  const component=(await world()).entities.find(item=>item.name==='Cylindrical gauge support');
  assert.ok(component.dynamics.mass.value>0);
  await buttonInSheet('Resize');await setField('Scale (%)',125);await buttonInSheet('Apply size');
  await titleIs('Cylindrical gauge support');
  assert.ok(Math.abs((await world()).entities.find(item=>item.id===component.id).geometry.height-.5375)<1e-10);
  if(process.env.REALITY_SMOKE_FINAL==='1'){
    await click('#world-menu summary');await click('#add-component');await titleIs('Add component');
    await waitFor("[...document.querySelectorAll('#context-body button')].some(item=>item.textContent==='Place component')");
    await setField('Name','Gauge bracket');await buttonInSheet('Place component');await titleIs('Gauge bracket');
    const bracket=(await world()).entities.find(item=>item.name==='Gauge bracket');
    await buttonInSheet('Connections');await setField('Connect to',component.id);await buttonInSheet('Attach to assembly');
    await titleIs('Gauge bracket');
    assert.equal((await world()).entities.find(item=>item.id===bracket.id).parentId,component.id);
    await buttonInSheet('Rotate');
    await mouse('mousePressed',cx,cy,'left',1);await mouse('mouseMoved',cx+80,cy,'none',1);await mouse('mouseReleased',cx+80,cy,'left');
    await waitFor("document.querySelector('#notice').textContent.includes('World updated')");
    assert.notDeepEqual((await world()).entities.find(item=>item.id===bracket.id).pose.orientation,bracket.pose.orientation);
  }
  await click('#world-menu summary');await click('#new-plot');await titleIs('New plot');
  await setField('Name','Measured cam fit');await setField('f(x)','gain*x^2 - 1');await setField('Parameters, e.g. gain=1','gain=.27');
  await buttonInSheet('Create plot');await titleIs('Measured cam fit');
  assert.ok((await world()).visualizations.some(item=>item.parameters.gain===.27));
  if(process.env.REALITY_SMOKE_FINAL==='1'){
    for(const [width,height] of [[1024,768],[660,760]]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await waitFor(`innerWidth===${width}`);
      assert.ok(await evaluate(`(()=>{const plot=document.querySelector('#figure').getBoundingClientRect(),
        panel=document.querySelector('#context').getBoundingClientRect();
        return plot.right<=panel.left||plot.bottom<=panel.top;})()`),width);
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:850,deviceScaleFactor:1,mobile:false});
    await waitFor('innerWidth===1440');
  }
  await capture('personal-world-manual-plot');
  await empty();
  await evaluate(`(async()=>{const files=new DataTransfer(),width=82,height=47,shift=6;
    let seed=382;const texture=Array.from({length:width*height},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24;});
    for(const [name,delta] of [['left.png',0],['right.png',shift]]){
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d'),image=ctx.createImageData(width,height);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const channel=x+delta<width?texture[y*width+x+delta]:0, i=4*(y*width+x);
        image.data.set([channel,channel,channel,255],i);
      }
      ctx.putImageData(image,0,0);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      files.items.add(new File([blob],name,{type:'image/png'}));
    }
    const input=document.querySelector('#files');input.files=files.files;input.dispatchEvent(new Event('change'));})()`);
  await waitFor("document.querySelectorAll('#attachments button').length===2");
  await evaluate("[...document.querySelectorAll('#attachments button')].find(button=>button.textContent==='left.png').click()");
  await buttonInSheet('Reconstruct a stereo pair');
  for(const [label,value] of [['Camera separation (m)',.08],['Focal length X (px)',84],['Focal length Y (px)',84],
    ['Principal point X (px)',41],['Principal point Y (px)',23],['Maximum disparity (original px)',12],
    ['I have a rectified, calibrated left/right pair',true]])await setField(label,value);
  await buttonInSheet('Reconstruct and place');await shows('Matched points');
  const cloud=(await world()).entities.find(item=>item.geometry.type==='pointCloud');
  assert.ok(cloud.geometry.vertices.length>40);
  assert.ok(Math.abs(cloud.pose.position[2]+1.12)<.02);
  await capture('personal-world-calibrated-stereo');
  await empty();
  await publish('Place a resistor mount and its linear DC network.',
    ['world.compose',{upsert:{
      entities:[{id:'mount',name:'Resistor mount',geometry:{type:'box',size:[.3,.22,.21]},
        pose:{position:[0,.11,0]},material:{preset:'aluminum'},dynamics:{mass:.13}}],
      circuits:[{id:'bridgeSupply',components:[
        {id:'cell',type:'V',n1:'p',n2:'0',value:13},
        {id:'feed',type:'R',n1:'p',n2:'out',value:4},
        {id:'heater',type:'R',n1:'out',n2:'0',value:9,entityId:'mount'}
      ]}]
    }}]);
  await click('#frame-world');
  await mouse('mousePressed',cx,cy,'left',1);await mouse('mouseReleased',cx,cy,'left');
  await titleIs('Resistor mount');await buttonInSheet('Simulate heating');
  await titleIs('Heating · Resistor mount');
  for(const [label,value] of [['Resistance coefficient (1/K)',.004],['Heat loss (W/K)',.18],
    ['Maximum calibrated temperature (K)',330],['Duration (s)',75]])await setField(label,value);
  await buttonInSheet('Save and run');await shows('Final temperature');
  await setField('Show','3');
  await waitFor(`!!document.querySelector('canvas[aria-label="Current (A) against Time (s)"]')`);
  assert.ok((await world()).experiments.some(item=>item.model==='circuitHeating'));
  await capture('personal-world-circuit-heating');
  if(process.env.REALITY_SMOKE_LIVE_ENDPOINT){
    await empty();
    await click('#world-menu summary');await click('#assistant-settings');await titleIs('Assistant settings');
    await setField('Provider','ollama');
    await setField('Local address',process.env.REALITY_SMOKE_LIVE_ENDPOINT);
    await setField('Model',process.env.REALITY_SMOKE_LIVE_MODEL);
    await setField('Local output','structured');await buttonInSheet('Save settings');
    const objective='Calculate absolute hydrostatic pressure 0.8 metres below the surface of a stationary fluid. Density 1040 kg/m^3, absolute surface pressure 91500 Pa, downward gravity 8.2 m/s^2.';
    await evaluate(`document.querySelector('#objective-text').value=${JSON.stringify(objective)}`);
    await click('#submit');
    await waitFor("document.querySelector('#context-title').textContent==='Ready to review'",50000);
    await shows('Surface pressure used');await buttonInSheet('Apply to world');
    await shows('Absolute pressure');await shows('98322');
    await capture('personal-world-live-cpu');
    await evaluate("localStorage.removeItem('reality.provider-settings')");
  }
  if(process.env.REALITY_SMOKE_INTEGRATION==='1'){
    const attach=async(entries,selector='#files',dispatch=true)=>{
      const encoded=await Promise.all(entries.map(async([name,type])=>[name,type,
        (await readFile(new URL('../artifacts/integration-evidence/evidence/'+name,import.meta.url))).toString('base64')]));
      await evaluate(`(()=>{const files=new DataTransfer();
        for(const [name,type,data] of ${JSON.stringify(encoded)}){
          const bytes=Uint8Array.from(atob(data),character=>character.charCodeAt(0));
          files.items.add(new File([bytes],name,{type}));
        }
        const input=document.querySelector(${JSON.stringify(selector)});
        input.files=files.files;if(${dispatch})input.dispatchEvent(new Event('change'));})()`);
    };
    await empty();
    await attach([['view-0.png','image/png'],['view-1.png','image/png'],['view-2.png','image/png']]);
    await waitFor("document.querySelectorAll('#attachments button').length===3");
    await titleIs('view-2.png');await buttonInSheet('Reconstruct calibrated views');
    await attach([['calibration.json','application/json']],'#context-body input[type=file]',false);
    await buttonInSheet('Reconstruct views');await shows('Median reprojection error');
    assert.ok((await world()).entities.some(item=>item.provenance?.sourceImages?.length===3));
    await capture('personal-world-multiview');
    if(process.env.REALITY_SMOKE_FINAL==='1'){
      const original=(await world()).entities.find(item=>item.provenance?.sourceImages?.length===3);
      await buttonInSheet('Move');
      await mouse('mousePressed',cx,cy,'left',1);await mouse('mouseMoved',cx+60,cy+10,'none',1);
      await mouse('mouseReleased',cx+60,cy+10,'left');
      await waitFor("document.querySelector('#notice').textContent.includes('World updated')");
      const edited=(await world()).entities.find(item=>item.id===original.id);
      assert.notDeepEqual(edited.pose.position,original.pose.position);
      await buttonInSheet('Properties');await shows('Sample extents');await shows('Source evidence');
      await capture('acceptance-reconstruction-inspector');
      await click('#world-menu summary');await click('#save-world');await titleIs('Save world');
      await setField('Name',reconstructionName);await buttonInSheet('Save');
      await waitFor("document.querySelector('#notice').textContent.includes('World saved')");
      await empty();await click('#world-menu summary');await click('#open-world');await titleIs('Open world');
      await shows(reconstructionName);await buttonInSheet(reconstructionName);
      await waitFor("document.querySelector('#notice').textContent.includes('World opened')");
      const restored=(await world()).entities.find(item=>item.id===original.id);
      assert.deepEqual(restored.pose.position,edited.pose.position);
      assert.deepEqual(restored.provenance.sourceImages,original.provenance.sourceImages);
    }
    if(process.env.REALITY_SMOKE_REALISM==='1'){
      const source=JSON.parse(await readFile(new URL('../verification/evidence/calibration.json',import.meta.url),'utf8'));
      const views=source.views.slice(0,2).map(({name,intrinsics,distortion})=>({name,intrinsics,distortion}));
      const baselineM=Math.hypot(...source.views[1].centerM.map((value,i)=>value-source.views[0].centerM[i]));
      const estimated=async scale=>{
        await evaluate("[...document.querySelectorAll('#attachments button')].find(item=>item.textContent==='view-1.png').click()");
        await buttonInSheet('Reconstruct calibrated views');
        const data=JSON.stringify({schema:'rdbg.relative-calibration.v1',views,...(scale?{baselineM}:{})});
        await evaluate(`(()=>{const files=new DataTransfer();
          files.items.add(new File([${JSON.stringify(data)}],'relative.json',{type:'application/json'}));
          document.querySelector('#context-body input[type=file]').files=files.files;})()`);
        await buttonInSheet('Reconstruct views');
      };
      const count=(await world()).entities.length;
      await estimated(false);await shows('Relative pose inliers');assert.equal((await world()).entities.length,count);
      await estimated(true);await shows('Median reprojection error');assert.equal((await world()).entities.length,count+1);
      await capture('personal-world-relative-photos');
    }
    await attach([['sensor.csv','text/csv']]);await titleIs('sensor.csv');
    await buttonInSheet('Compare predictions');
    for(const [label,value] of [['Measurement standard uncertainty',.025],['Candidate A equation','a*exp(-k*x)+b'],
      ['Candidate A coefficients','a=1.87,k=.61,b=.184'],['Candidate A standard uncertainty',0],
      ['Candidate B equation','1.9-.23*x'],['Candidate B standard uncertainty',0]])await setField(label,value);
    await buttonInSheet('Compare with observations');await titleIs('Ready to review');
    await buttonInSheet('Apply to world');await shows('consistent within uncertainty');await shows('inconsistent');
    await capture('personal-world-prediction-comparison');
    await evaluate("[...document.querySelectorAll('#attachments button')].find(item=>item.textContent==='sensor.csv').click()");
    await buttonInSheet('Compare predictions');
    for(const [label,value] of [['Candidate A equation','a*exp(-k*x)+b'],['Candidate A coefficients','a=1.5,k=.5,b=.3'],
      ['Candidate B equation','m*x+b'],['Candidate B coefficients','m=-.4,b=2'],
      ['Holdout tolerance when fitting (V)',.033]])await setField(label,value);
    await buttonInSheet('Fit and compare candidates');await titleIs('Ready to review');
    await buttonInSheet('Apply to world');await shows('one candidate meets tolerance');
    await attach([['fixed-camera.avi','video/x-msvideo']]);await titleIs('fixed-camera.avi');
    await buttonInSheet('Track movement');await setField('Measured metres per pixel',.004);
    await buttonInSheet('Analyze video');await titleIs('Motion in the recording');
    await buttonInSheet('Place recorded path');await waitFor("!document.querySelector('#transport').hidden");
    await buttonInSheet('Play recorded motion');
    await waitFor("Number(document.querySelector('#scrub').max)>4");
    assert.ok((await world()).entities.some(item=>item.trajectory?.schema==='rdbg.planar-playback.v1'));
    await capture('personal-world-recorded-motion');
    await attach([['apparatus-tone.wav','audio/wav']]);await shows('Dominant frequency');await shows('437');
    await capture('personal-world-audio');
  }
  console.log('Chrome verified manual assembly and plots, interactive solvers, calibrated stereo, circuit heating, investigation, and world recovery.');
}

try {
  await mkdir(new URL('../artifacts/',import.meta.url),{recursive:true});
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:850,deviceScaleFactor:1,mobile:false});
  if(process.env.REALITY_SMOKE_PERSONAL==='1'){
    await send('Page.navigate',{url:base+'/world/'});
    await waitFor("!!document.querySelector('#space canvas')");
    if(process.env.REALITY_SMOKE_RECORD==='1')
      await send('Page.startScreencast',{format:'jpeg',quality:66,maxWidth:960,maxHeight:560,everyNthFrame:5});
    await verifyPersonalWorld();
    if(process.env.REALITY_SMOKE_RECORD==='1'){
      await send('Page.stopScreencast');
      await writeFile(new URL('../artifacts/acceptance-recording.json',import.meta.url),JSON.stringify(recording));
    }
    assert.deepEqual(errors,[]);
  }else{
  await send('Page.navigate',{url:base+'/world/compat'});
  await waitFor("document.querySelector('#enter')?.disabled === false");
  if(process.env.REALITY_SMOKE_AI_FIRST==='1'){
    await verifyAIFirst();
    assert.deepEqual(errors,[]);
  }else if(process.env.REALITY_SMOKE_STUDIES==='1'){
    await verifyStudies();
    if(process.env.REALITY_SMOKE_WORKFLOWS==='1')await verifyWorkflows();
    if(process.env.REALITY_SMOKE_SCIENCE==='1')await verifyScienceGraph();
    assert.deepEqual(errors,[]);
  }else if(process.env.REALITY_SMOKE_SCIENCE==='1'){
    await click('#enter');
    await verifyScienceGraph();
    assert.deepEqual(errors,[]);
  }else if(process.env.REALITY_SMOKE_WORKFLOWS==='1'){
    await click('#enter');
    await verifyWorkflows();
    assert.deepEqual(errors,[]);
  }else{
  await capture('world-campus');
  await click('#enter');
  await waitFor("document.body.classList.contains('entered')");
  await evaluate("dispatchEvent(new KeyboardEvent('keydown',{code:'ShiftLeft'}));dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW'}))");
  await waitFor("!document.querySelector('#target').hidden && document.querySelector('#target').textContent.includes('Mechanics')");
  await evaluate("dispatchEvent(new KeyboardEvent('keyup',{code:'KeyW'}));dispatchEvent(new KeyboardEvent('keyup',{code:'ShiftLeft'}))");
  await evaluate("dispatchEvent(new KeyboardEvent('keydown',{code:'KeyR'}));dispatchEvent(new KeyboardEvent('keyup',{code:'KeyR'}))");
  await whenStatus('Loaded Modern Scientific Sandbox');
  await click('#close');
  await evaluate("dispatchEvent(new KeyboardEvent('keydown',{code:'KeyF'}))");
  await whenStatus('Free flight');
  await evaluate("dispatchEvent(new KeyboardEvent('keyup',{code:'KeyF'}))");
  await click('[data-tab=experiment]');
  await button('Run mechanics');
  await whenStatus('Solver playback');
  await evaluate("document.querySelector('#gravity').value='-1.62'");
  await button('Apply gravity');
  await whenStatus('Gravity updated');
  assert.equal((await world()).environment.gravity[1],-1.62);
  await button('Mechanics');
  await whenStatus('Loaded');
  await click('#close');
  await evaluate("if(document.pointerLockElement)document.exitPointerLock()");
  await waitFor('!document.pointerLockElement');
  const position = await evaluate(`(async()=>{
    const {PerspectiveCamera,Vector3}=await import('/world/three.module.js');
    const camera=new PerspectiveCamera(59,innerWidth/innerHeight,.05,780);
    camera.position.set(0,1.68,4.1);camera.lookAt(.5,1.43,0);camera.updateMatrixWorld();
    const entity=(await (await fetch('/api/world')).json()).world.entities.find(e=>e.id==='vac_drop');
    const p=new Vector3(...entity.pose.position).project(camera);
    return {x:(p.x+1)*innerWidth/2,y:(1-p.y)*innerHeight/2,origin:entity.pose.position};
  })()`);
  const mouse = (type,x,y,button='none',buttons=0) => send('Input.dispatchMouseEvent',{type,x,y,button,buttons,clickCount:1});
  await mouse('mousePressed',position.x,position.y,'right',2);
  await mouse('mouseMoved',position.x-65,position.y,'none',2);
  await mouse('mouseReleased',position.x-65,position.y,'right');
  await whenStatus('Object moved');
  assert.notDeepEqual((await world()).entities.find(e=>e.id==='vac_drop').pose.position,position.origin);
  await mouse('mousePressed',720,425,'left',1);
  await mouse('mouseMoved',720,575,'none',1);
  await mouse('mouseReleased',720,575,'left');
  await evaluate("dispatchEvent(new KeyboardEvent('keydown',{code:'KeyB'}));dispatchEvent(new KeyboardEvent('keyup',{code:'KeyB'}))");
  await waitFor("document.querySelector('#panel-title').textContent==='Construct component'");
  await evaluate("document.querySelector('#component-name').value='Smoke floor-mounted component'");
  await waitFor("[...document.querySelectorAll('#tools button')].some(b=>b.textContent==='Review component'&&!b.disabled)");
  await button('Review component');
  await whenStatus('Component ready for review');
  await button('Apply reviewed plan');
  await whenStatus('Plan applied');
  assert.ok((await world()).entities.some(e=>e.name==='Smoke floor-mounted component'));
  await click('[data-tab=experiment]');
  await button('Optical bench');
  await whenStatus('Loaded 3D Optical');
  await button('Trace optical rays');
  await whenStatus('Optical bench solved');
  await waitFor("document.querySelector('#result').textContent.includes('solver rays')");
  await capture('world-optics');
  await button('Electrical bench');
  await whenStatus('Loaded');
  await button('Read voltmeter');
  await whenStatus('Instrument sampled');
  assert.match(await evaluate("document.querySelector('#result').textContent"), /5 V/);
  await click('[data-tab=assistant]');
  await evaluate("document.querySelector('#prompt').value='Create a pendulum with length 1.5 m'");
  await button('Run limited offline command');
  await whenStatus('Solver playback');
  assert.ok((await world()).entities.some(e=>e.kind==='pendulum'));
  await evaluate("document.querySelector('#actions details').open=true");
  await evaluate(`document.querySelector('textarea[aria-label="Structured assembly JSON"]').value=JSON.stringify({
    upsert:{entities:[{id:'smoke_station_ring',geometry:{type:'torus',majorRadius:.32,minorRadius:.045},
      pose:{position:[.8,1.35,0]},material:{preset:'copper'}}]},
    registerPointClouds:[{id:'smoke_registered',parentId:'smoke_station_ring',
      frame:{id:'test-camera',kind:'camera',unit:'m',calibrated:true,origin:[.8,1.35,0],rotation:[[1,0,0],[0,1,0],[0,0,1]]},
      points:[[0,0,0],[.2,.1,0],[.3,-.1,.06]]}]
  })`);
  await button('Validate assembly');
  await whenStatus('Assembly ready for review');
  assert.ok(!(await world()).entities.some(e=>e.id==='smoke_station_ring'));
  await button('Apply reviewed plan');
  await whenStatus('Plan applied');
  assert.ok((await world()).entities.some(e=>e.id==='smoke_station_ring'));
  const observed=(await world()).entities.find(e=>e.id==='smoke_registered');
  assert.equal(observed.pose.frameId,'world');
  assert.equal(observed.dynamics.mass.value,null);
  await capture('world-composition');
  if(process.env.REALITY_SMOKE_OLLAMA==='1'){
    await button('Test connection');
    await whenStatus('Provider reachable');
    assert.ok((await evaluate("document.querySelector('#provider-model').value")).length);
  }
  await evaluate(`document.querySelector('#actions details').open=true;
    document.querySelector('textarea[aria-label="Structured assembly JSON"]').value=JSON.stringify({upsert:{
      entities:[['pinion',18,-1.5],['output',42,-1.2]].map(([id,teeth,x])=>({
        id,geometry:{type:'spurGear',teeth,moduleM:.01,widthM:.06},pose:{position:[x,1.2,0]},
        material:{preset:'steel'},dynamics:{mass:.45}})),
      constraints:[{id:'mesh',type:'gearMesh',bodyA:'pinion',bodyB:'output'}],
      experiments:[{id:'smoke_drive',model:'rotaryDrive',params:{inputEntityId:'pinion',constraintIds:['mesh'],
        inputDampingNmS:.08,motor:{voltageV:6,resistanceOhm:2,inductanceH:.08,constantSI:.15}}}]
    }})`);
  await button('Validate assembly');
  await whenStatus('Assembly ready for review');
  await button('Apply reviewed plan');
  await whenStatus('Plan applied');
  await click('[data-tab=experiment]');
  await button('Run smoke_drive');
  await whenStatus('Solver playback');
  assert.match(await evaluate("document.querySelector('#result').textContent"),/Reflected inertia/);
  await button('Focus apparatus');
  await capture('world-rotary-drive');
  assert.deepEqual(errors,[]);
  console.log('Chrome verified the campus, solver workflows, spatial placement and construction, and reviewed assembly import.');
  }
  }
} finally {
  await fetch(base+'/api/world/template',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"template":"modern_lab"}'});
  socket.close();
}
