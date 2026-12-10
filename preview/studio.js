import {createScene} from './studio-scene.js';
import {button,element,fact,field,precise,showEvidenceFrame,showMath,plot} from './studio-results.js';

const $=id=>document.getElementById(id);
let world, selected, activeEvidence, working=false, activeExperiment, planner, noticeTimer;
let taskId, taskVisible=false, taskRevision;
const reported=new Map();
const view=$('context'), body=$('context-body');
try{planner=JSON.parse(localStorage.getItem('reality.provider-settings'));}catch{/* Browser storage is optional. */}
const notify=(text)=>{
  clearTimeout(noticeTimer);$('notice').textContent=text;$('notice').hidden=!text;
  if(text)noticeTimer=setTimeout(()=>$('notice').hidden=true,9000);
};
function context(title){
  taskVisible=false;
  $('context-title').textContent=title;body.replaceChildren();view.hidden=false;return body;
}
function row(parent=body){const item=element('div');item.className='row';parent.append(item);return item;}
function choose(parent,label,items){
  const wrapper=element('label',label),select=element('select');
  wrapper.append(select);parent.append(wrapper);
  for(const [value,caption] of items){
    const option=element('option',caption);option.value=value;select.append(option);
  }
  return select;
}
async function api(path,payload,raw=false){
  const response=await fetch('/api/'+path,payload===undefined?undefined:{method:'POST',
    headers:raw?{'X-File-Name':encodeURIComponent(payload.name)}:{'Content-Type':'application/json'},
    body:raw?payload:JSON.stringify(payload)});
  const answer=await response.json();
  if(!response.ok)throw Error(answer.error||response.statusText);
  return answer;
}
function work(action, message='Working…'){
  if(working)return;
  working=true;$('submit').disabled=true;
  notify(message);
  Promise.resolve().then(action).catch(error=>notify(error.message)).finally(()=>{
    working=false;$('submit').disabled=false;
  });
}
const labelFor={box:'Size',radius:'Radius',height:'Height',outerRadius:'Outer radius',innerRadius:'Inner radius',
  majorRadius:'Ring radius',minorRadius:'Cross-section radius',widthM:'Width',moduleM:'Tooth module',teeth:'Teeth'};

function namedNumbers(text){
  const pairs=text.split(',').map(item=>item.trim()).filter(Boolean), values={};
  for(const pair of pairs){
    const entries=pair.split('=').map(part=>part.trim());
    const [key,raw]=entries,value=Number(raw);
    if(entries.length!==2||!raw||!/^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(key)||!Number.isFinite(value)||Object.hasOwn(values,key))
      throw Error('Enter distinct named numbers such as gain=1, offset=0.');
    Object.defineProperty(values,key,{value,enumerable:true});
  }
  return values;
}

function shapeExtent(geometry){
  const {type,size,radius,height,minorRadius,widthM}=geometry;
  return ({box:size?.[1]/2,sphere:radius,cylinder:height/2,cone:height/2,tube:height/2,torus:minorRadius,
    spurGear:widthM/2})[type];
}

$('add-component').onclick=()=>work(async()=>{
  const surface=context('Add component'),{shapes,materials}=await api('construction/catalog');
  const name=field(surface,'Name','');
  const shape=choose(surface,'Shape',Object.entries(shapes).map(([id,spec])=>[id,spec.label]));
  const material=choose(surface,'Material',materials.map(item=>[item,item]));
  material.value=materials.includes('steel')?'steel':materials[0];
  const motion=choose(surface,'Motion',[['fixed','Fixed'],['mobile','Free to move']]);
  const base=selected&&world.entities.find(item=>item.id===selected);
  const dimensions=element('div');surface.append(dimensions);
  let readGeometry;
  const update=()=>{
    dimensions.replaceChildren();
    const defaults=shapes[shape.value].defaults;
    const entries=Object.entries(defaults).map(([key,value])=>{
      const inputs=key==='size'?value.map((dimension,i)=>field(dimensions,['Width (m)','Height (m)','Depth (m)'][i],dimension,'number')):
        field(dimensions,labelFor[key]+(key==='teeth'?'':' (m)'),value,'number');
      return [key,()=>key==='size'?inputs.map(input=>input.valueAsNumber):inputs.valueAsNumber];
    });
    readGeometry=()=>({type:shape.value,...Object.fromEntries(entries.map(([key,read])=>[key,read()]))});
  };
  shape.onchange=update;update();
  button(surface,'Place component',()=>work(async()=>{
    if(!name.value.trim())throw Error('Enter a component name.');
    const geometry=readGeometry(),id='part_'+crypto.randomUUID().slice(0,12);
    const x=base?base.pose.position[0]+shapeExtent(geometry)+.3:0;
    const z=base?base.pose.position[2]:0;
    await change({upsert:{entities:[{id,name:name.value.trim(),geometry,
      pose:{position:[x,shapeExtent(geometry),z]},material:{preset:material.value},isStatic:motion.value==='fixed'}]}});
    scene.frame();scene.choose(id);
  }));
  notify('');
});

$('add-ground').onclick=()=>{
  const surface=context('Add physical ground');
  const height=field(surface,'Ground elevation (m)',0,'number');
  const slope=field(surface,'Slope (degrees)',0,'number');
  const friction=field(surface,'Friction (0–1)',.65,'number');
  const restitution=field(surface,'Restitution (0–1)',.35,'number');
  button(surface,'Place ground',()=>work(async()=>{
    const angle=slope.valueAsNumber*Math.PI/180;
    if(!Number.isFinite(height.valueAsNumber)||!(Math.abs(angle)<Math.PI/2)||
       ![friction,restitution].every(input=>input.valueAsNumber>=0&&input.valueAsNumber<=1))
      throw Error('Use a finite elevation, slope between −90° and 90°, and coefficients from zero to one.');
    const id='ground_'+crypto.randomUUID().slice(0,12);
    await change({upsert:{entities:[{id,name:'Physical ground',kind:'surface',isStatic:true,
      geometry:{type:'plane',normal:[-Math.sin(angle),Math.cos(angle),0],offset:0},
      pose:{position:[0,height.valueAsNumber,0]},material:{preset:'concrete',friction:friction.valueAsNumber,
      restitution:restitution.valueAsNumber}}]}});
    scene.choose(id);
  }));
};

$('new-plot').onclick=()=>{
  const surface=context('New plot'),name=field(surface,'Name','');
  const style=choose(surface,'Plot',[['function','Function of x'],['surface','Surface over x and y'],['parametric','Parametric curve']]);
  const editor=element('div');surface.append(editor);
  let read;
  const update=()=>{
    editor.replaceChildren();
    const mode=style.value,variable=mode==='parametric'?'t':'x';
    const entries=mode==='parametric'?['x(t)','y(t)','z(t)'].map(label=>field(editor,label,'')):
      [field(editor,mode==='function'?'f(x)':'f(x, y)','')];
    const range=key=>[field(editor,key+' minimum',-2,'number'),field(editor,key+' maximum',2,'number')];
    const axis=range(variable),second=mode==='surface'?range('y'):null;
    const params=field(editor,'Parameters, e.g. gain=1','');
    read=()=>({model:mode,...(mode==='parametric'?{coordinates:entries.map(item=>item.value)}:{expression:entries[0].value}),
      domain:axis.map(item=>item.valueAsNumber),...(second?{secondDomain:second.map(item=>item.valueAsNumber)}:{}),
      parameters:namedNumbers(params.value)});
  };
  style.onchange=update;update();
  button(surface,'Create plot',()=>work(async()=>{
    if(!name.value.trim())throw Error('Enter a plot name.');
    const id='plot_'+crypto.randomUUID().slice(0,12);
    await change({upsert:{visualizations:[{id,name:name.value.trim(),...read()}]}});
    showResult(await command('math.visualize',{id}));notify('Plot ready');
  }));
};
const scene=createScene($('space'),{onSelect(id){selected=id;if(id)showObject(id);else view.hidden=true;},
  onChange(edit){work(async()=>{await change(edit);await refreshAfterManipulation();});},onMessage:notify,onReadout(playback){
    $('transport').hidden=!playback;
    if(playback){
      $('scrub').max=playback.frames.length-1;
      $('scrub').value=playback.index;
      $('time').textContent=playback.frames[playback.index].t.toFixed(2)+' s';
      $('play-toggle').textContent=playback.paused?'▶':'❚❚';
      $('play-toggle').setAttribute('aria-label',playback.paused?'Play':'Pause');
    }
  }});
function install(next,{frame=false}={}){
  const same=world?.id===next.id;
  if(!same){selected=null;activeExperiment=null;activeEvidence=null;view.hidden=true;reported.clear();taskId=null;
    taskRevision=null;taskVisible=false;$('active-task').hidden=true;}
  world=next;scene.present(world);if(frame||!same)scene.frame();
  $('figure').hidden=true;
  $('world-name').textContent=world.template==='empty_grid'&&world.name==='Infinite Grid Workspace'?'Untitled world':world.name;
  $('transport').hidden=true;
  const assets=world.evidence.filter(item=>item.kind==='media');
  $('empty-message').hidden=world.entities.some(item=>item.geometry.type!=='plane')||world.visualizations.length>0||assets.length>0;
  $('attachments').replaceChildren();
  for(const item of assets){
    const chip=button($('attachments'),item.name,()=>showEvidence(item));
    chip.dataset.mediaId=item.id;chip.setAttribute('aria-pressed',String(activeEvidence?.id===item.id));
  }
  $('attachments').hidden=assets.length===0;
  const hasMotion=world.entities.some(item=>!item.isStatic&&item.dynamics.mass.value!==null);
  $('playbar').hidden=!(world.experiments.length||world.visualizations.length||world.circuits.length||
    world.entities.some(item=>item.trajectory?.schema==='rdbg.planar-playback.v1')||
    world.opticalElements.some(item=>item.type==='source')||hasMotion);
  $('recent-work').hidden=false;
}
const refresh=async options=>install((await api('world')).world,options);
const request=(action,params)=>({schema:'rdbg.ai-command.v1',requestId:crypto.randomUUID(),summary:action,commands:[{id:'run',action,params}]});
async function command(action,params){
  const answer=await api('execute',request(action,params));
  if(answer.results[0].status!=='succeeded')throw Error(answer.results[0].error||'This operation is unavailable');
  return answer.results[0].result;
}
async function change(edit){
  const {plan}=await api('plan',{edit});
  const response=await api('execute',plan);
  if(response.results[0].status!=='succeeded')throw Error(response.results[0].error);
  await refresh();notify('World updated');
}
async function refreshAfterManipulation(){
  if(selected&&world.entities.some(item=>item.id===selected))showObject(selected);
  const optical=world.opticalElements.find(item=>(item.entityId||item.id)===selected);
  if(optical&&activeExperiment?.model==='opticalBench')await runExperiment(activeExperiment);
}
function findDevice(id){
  for(const circuit of world.circuits){const part=circuit.components.find(p=>p.entityId===id);if(part)return {circuit,part};}
}
async function readCircuit(circuit){
  const named=world.experiments.find(item=>item.circuitId===circuit.id&&item.model==='circuitDC');
  const result=named?await command('world.runExperiment',{experimentId:named.id}):await command('sim.circuitDC',{components:circuit.components});
  reported.set(circuit.id,result);scene.result(result);return result;
}
function showObject(id){
  const entity=world.entities.find(item=>item.id===id);
  if(!entity)return;
  const surface=context(entity.name), tools=row(surface), device=findDevice(id);
  if(device?.part.type==='SW')button(tools,device.part.closed?'Turn off':'Turn on',()=>work(async()=>{
    const {circuit,part}=device;
    await change({upsert:{circuits:[{id:circuit.id,components:circuit.components.map(p=>p.id===part.id?{...p,closed:!p.closed}:p)}]}});
    await readCircuit(world.circuits.find(item=>item.id===circuit.id));showObject(id);
    notify(part.closed?'Switch opened':'Switch closed');
  }));
  if(device){
    button(tools,'Wires',()=>wires(entity,device));
    button(tools,'Measure circuit',()=>work(async()=>{
    const result=await readCircuit(device.circuit);showResult(result,'Circuit readings');notify('Measurement ready');
    }));
    if(device.part.type==='R'&&entity.dynamics.mass.value>0&&entity.material.specificHeat.value>0)
      button(tools,'Simulate heating',()=>heatingSetup(entity,device));
  }
  if(!entity.locked){
    button(tools,'Move',()=>scene.editPose(entity.kind==='optical'?'rail':'move'));
    if(entity.kind!=='optical')button(tools,'Rotate',()=>scene.editPose('rotate'));
    if(entity.geometry.type!=='pointCloud')button(tools,'Resize',()=>resizeObject(entity));
  }
  if(entity.geometry.type==='pointCloud'&&entity.provenance?.sourceDigest&&!entity.trajectory)
    button(tools,'Fit sphere',()=>sphereFit(entity));
  if(entity.trajectory?.schema==='rdbg.planar-playback.v1')
    button(tools,'Play recorded motion',()=>playRecordedPath(entity));
  button(tools,'Properties',()=>properties(entity));
  const constraints=world.constraints.filter(link=>link.bodyA===id||link.bodyB===id);
  if(constraints.length||(!device&&world.entities.filter(item=>item.geometry.type!=='plane').length>1))
    button(tools,'Connections',()=>connections(entity,constraints));
  const reading=device&&reported.get(device.circuit.id)?.devices?.find(item=>item.id===device.part.id);
  if(reading?.type==='LAMP')fact(surface,'Lamp power',precise(reading.powerW)+' W');
  if(reading?.type==='SW')fact(surface,'Switch',reading.closed?'On':'Off');
  for(const probe of world.instruments.filter(item=>item.targetEntityId===id)){
    button(surface,'Read '+({force_sensor:'force',thermometer:'temperature',accelerometer:'acceleration',gyroscope:'angular speed',
      pressure_gauge:'pressure'}[probe.type]||probe.type),()=>work(async()=>showResult(await command('instruments.sample',{instrumentId:probe.id}),'Measurement')));
  }
}
function heatingSetup(entity,{circuit,part}){
  const surface=context('Heating · '+entity.name);
  surface.append(element('p','The circuit determines current. Use a calibrated resistance law and a lumped thermal model.'));
  const existing=world.experiments.find(item=>item.model==='circuitHeating'&&item.circuitId===circuit.id&&item.params.resistorId===part.id);
  const ambient=world.environment.temperatureK.value,settings=existing?.params||{};
  const inputs=[
    ['referenceTempK','Reference temperature (K)',ambient],['initialTempK','Initial temperature (K)',ambient],
    ['temperatureCoefficient','Resistance coefficient (1/K)',''],['heatLossWPerK','Heat loss (W/K)',''],
    ['maxTemperatureK','Maximum calibrated temperature (K)',''],['durationSeconds','Duration (s)',60]
  ].map(([key,label,value])=>[key,field(surface,label,settings[key]??value,'number')]);
  button(surface,'Save and run',()=>work(async()=>{
    const values=Object.fromEntries(inputs.map(([key,input])=>[key,input.valueAsNumber]));
    if(!Object.values(values).every(Number.isFinite))throw Error('Enter all thermal model properties.');
    const id=existing?.id||'heat_'+crypto.randomUUID().slice(0,12);
    await change({upsert:{experiments:[{id,name:'Heating · '+entity.name,model:'circuitHeating',
      circuitId:circuit.id,params:{resistorId:part.id,...values}}]}});
    await runExperiment(world.experiments.find(item=>item.id===id));
  }));
}
function wires(entity,{circuit,part}){
  const surface=context('Wires on '+entity.name);
  const pins=[['n1','First terminal'],['n2','Second terminal']];
  const terminal=choose(surface,'Terminal on this part',pins);
  const targets=circuit.components.filter(item=>item.id!==part.id).flatMap(item=>pins.map(([pin,name])=>[
    item[pin],(world.entities.find(e=>e.id===item.entityId)?.name||item.id)+' · '+name]));
  const target=choose(surface,'Connect to',targets);
  async function connect(to){
    const pin=terminal.value;
    if(to===part[pin==='n1'?'n2':'n1'])throw Error('Keep the two terminals on this part separate.');
    await change({upsert:{circuits:[{id:circuit.id,components:circuit.components.map(item=>item.id===part.id?{...item,[pin]:to}:item)}]}});
    showObject(entity.id);
    await readCircuit(world.circuits.find(item=>item.id===circuit.id));
  }
  if(targets.length)button(surface,'Connect',()=>work(()=>connect(target.value)));
  button(surface,'Disconnect',()=>work(()=>connect('isolated_'+crypto.randomUUID().slice(0,12))));
  button(surface,'Back',()=>showObject(entity.id));
}
function properties(entity){
  const surface=context(entity.name), locked=entity.locked;
  fact(surface,'Material',entity.material.preset&&entity.material.preset!=='none'?entity.material.preset:'Unknown');
  fact(surface,'Mass',entity.dynamics.mass.value===null?'Unknown':precise(entity.dynamics.mass.value)+' kg');
  fact(surface,'Property source',entity.dynamics.mass.epistemic);
  const geometry=entity.geometry,formatLength=values=>values.map(precise).join(' × ')+' m';
  if(entity.pose.frameId==='world'){
    fact(surface,'World position',entity.pose.position.map(precise).join(', ')+' m');
    if(geometry.type==='pointCloud'&&Array.isArray(geometry.boundingBox?.size))
      fact(surface,'Sample extents',formatLength(geometry.boundingBox.size));
    else if(Array.isArray(geometry.size))fact(surface,'Dimensions',formatLength(geometry.size));
    if(Number.isFinite(geometry.radius))fact(surface,'Radius',precise(geometry.radius)+' m');
  }
  const sourceIds=new Set([entity.provenance?.evidenceId,...(entity.provenance?.sourceImages||[]).map(item=>item.id)]);
  const sources=world.evidence.filter(item=>sourceIds.has(item.id));
  if(sources.length){
    const group=element('details');group.append(element('summary','Source evidence'));
    for(const item of sources)button(group,item.name,()=>showEvidence(item));
    surface.append(group);
  }
  if(entity.provenance?.measurement)surface.append(element('p',entity.provenance.measurement));
  if(!locked&&!entity.isStatic){
    const mass=field(surface,'Mass (kg)',entity.dynamics.mass.value,'number');
    button(surface,'Update mass',()=>work(async()=>{
      if(!(mass.valueAsNumber>0))throw Error('Enter a positive mass.');
      await change({upsert:{entities:[{id:entity.id,dynamics:{mass:mass.valueAsNumber}}]}});showObject(entity.id);
    }));
  }
  if(!locked&&entity.geometry.type!=='pointCloud'){
    const authored=entity.dynamics.restitutionOverride;
    const restitution=field(surface,'Restitution override (0–1)',authored??'','number');
    restitution.min=0;restitution.max=1;
    const solid=field(surface,'Participates in collisions','','checkbox');
    solid.checked=entity.collisionEnabled!==false;
    button(surface,'Update contact properties',()=>work(async()=>{
      const value=restitution.value===''?null:restitution.valueAsNumber;
      if(value!==null&&!(value>=0&&value<=1))throw Error('Enter restitution between zero and one.');
      await change({upsert:{entities:[{id:entity.id,collisionEnabled:solid.checked,dynamics:{restitutionOverride:value}}]}});
      properties(world.entities.find(item=>item.id===entity.id));
    }));
  }
  if(!locked&&!entity.isStatic){
    const flow=element('details');flow.append(element('summary','Drag'));
    const coefficient=field(flow,'Drag coefficient',entity.dynamics.dragCoefficient??0,'number');
    const area=field(flow,'Reference area (m²)',entity.dynamics.referenceAreaM2??0,'number');
    const linear=field(flow,'Linear drag (kg/s)',entity.dynamics.linearDrag.value??0,'number');
    button(flow,'Update drag',()=>work(async()=>{
      if(![coefficient,area,linear].every(input=>Number.isFinite(input.valueAsNumber)&&input.valueAsNumber>=0))
        throw Error('Use nonnegative drag coefficients and area.');
      await change({upsert:{entities:[{id:entity.id,dynamics:{dragCoefficient:coefficient.valueAsNumber,
        referenceAreaM2:area.valueAsNumber,linearDrag:linear.valueAsNumber}}]}});
      properties(world.entities.find(item=>item.id===entity.id));
    }));
    surface.append(flow);
  }
  if(!locked){
    button(surface,'Remove',()=>work(async()=>{
      await change({remove:{entities:[entity.id]}});selected=null;view.hidden=true;
    }));
  }
  button(surface,'Back',()=>showObject(entity.id));
}
function resizeObject(entity){
  const surface=context('Resize '+entity.name), scalars=field(surface,'Scale (%)',100,'number');
  button(surface,'Apply size',()=>work(async()=>{
    const factor=scalars.valueAsNumber/100;
    if(!(factor>=.01&&factor<=100))throw Error('Use a size from 1% to 10,000%.');
    const geometry={...entity.geometry}, keys=Object.keys(labelFor).filter(key=>key!=='box');
    if(geometry.size)geometry.size=geometry.size.map(value=>value*factor);
    for(const key of keys)if(Number.isFinite(geometry[key]))geometry[key]*=factor;
    const optic=world.opticalElements.find(item=>(item.entityId||item.id)===entity.id);
    if(optic)throw Error('Ask to change the optical design so geometry and lens parameters stay consistent.');
    await change({upsert:{entities:[{id:entity.id,geometry}]}});showObject(entity.id);
  }));
}
function connections(entity,links){
  const surface=context('Connections');
  for(const link of links){
    const target=world.entities.find(item=>item.id===(link.bodyA===entity.id?link.bodyB:link.bodyA));
    const line=row(surface);line.append(element('span',target?.name||link.id));
    button(line,'Disconnect',()=>work(async()=>{await change({remove:{constraints:[link.id]}});showObject(entity.id);}));
  }
  if(entity.parentId)button(surface,'Detach from assembly',()=>work(async()=>{
    await change({upsert:{entities:[{id:entity.id,parentId:null}]}});showObject(entity.id);
  }));
  const choices=world.entities.filter(item=>item.id!==entity.id&&item.geometry.type!=='plane'&&item.pose.frameId==='world');
  if(!choices.length)return;
  const label=element('label','Connect to'),list=element('select');label.append(list);surface.append(label);
  for(const item of choices){const option=element('option',item.name);option.value=item.id;list.append(option);}
  button(surface,'Keep current spacing',()=>work(async()=>{
    const target=choices.find(item=>item.id===list.value),length=Math.hypot(...entity.pose.position.map((value,i)=>value-target.pose.position[i]));
    await change({upsert:{constraints:[{id:'link_'+crypto.randomUUID().slice(0,12),type:'distance',bodyA:entity.id,bodyB:target.id,length}]}});
    showObject(entity.id);
  }));
  button(surface,'Attach to assembly',()=>work(async()=>{
    await change({upsert:{entities:[{id:entity.id,parentId:list.value}]}});showObject(entity.id);
  }));
}
function showResult(value,title='Results'){
  if(value.research)value=value.research;
  scene.result(value);
  if(value.model&&value.id){
    const spec=world.visualizations.find(item=>item.id===value.id);
    if(spec)showMath(context(spec.name),$('figure'),value,spec,(view,patch)=>work(async()=>{
      await change({upsert:{visualizations:[{id:view.id,...patch}]}});
      showResult(await command('math.visualize',{id:view.id}));notify('View updated');
    }));
    return;
  }
  if(value.evidence){const item=world.evidence.find(e=>e.id===value.evidence.id);if(item)showEvidence(item);return;}
  if(value.temporalStates){
    if(value.method==='Bullet rigid-body contact'){
      const panel=context('Solid contact results');
      fact(panel,'Integration step',precise(value.stepSeconds)+' s');
      const limitations=element('details');limitations.append(element('summary','Model scope'));
      for(const item of value.limitations)limitations.append(element('p',item));
      panel.append(limitations);
    }
    notify('Simulation ready');return;
  }
  const surface=context(title);
  if(value.nodeVoltages)for(const [key,number] of Object.entries(value.nodeVoltages))fact(surface,key,precise(number)+' V');
  if(value.devices)for(const item of value.devices)if(item.type==='LAMP')fact(surface,world.entities.find(e=>e.id===item.entityId)?.name||item.id,precise(item.powerW)+' W');
  if(value.screenHits)for(const [i,hit] of value.screenHits.slice(0,8).entries())fact(surface,'Ray '+(i+1),precise(hit.hitY)+' m on screen');
  if(value.value!==undefined)fact(surface,'Reading',precise(value.value)+' '+(value.unit||''));
  for(const [key,label,unit] of [['pressurePa','Pressure','Pa'],['absolutePressurePa','Absolute pressure','Pa'],
    ['buoyantForceN','Buoyant force','N'],['volumeM3','Volume','m³'],['moles','Amount','mol'],['temperatureK','Temperature','K']])
    if(Number.isFinite(value[key]))fact(surface,label,precise(value[key])+' '+unit);
  if(value.samples?.length)plot(surface,value.samples,'Time (s)',[{label:value.unit,column:1,color:'#a4e6c0'}]);
  if(value.heaterComponentId){
    fact(surface,'Final temperature',precise(value.finalTemperatureK)+' K');
    fact(surface,'Final current',precise(value.finalCurrentA)+' A');
    if(value.calibrationLimitReached)surface.append(element('p','Reached the calibration limit. The trace stops at that temperature.'));
    const channels=choose(surface,'Show',value.columns.slice(1).map((name,index)=>[index+1,name]));
    const graph=element('div');surface.append(graph);
    const render=()=>{
      graph.replaceChildren();
      const column=Number(channels.value);
      plot(graph,value.rows,value.columns[0],[{label:value.columns[column],column,color:'#a4e6c0'}]);
    };
    channels.onchange=render;render();
  }else if(value.rows?.length&&value.columns)plot(surface,value.rows,value.columns[0],[{label:value.columns[1],column:1,color:'#a4e6c0'}]);
  if(value.leadingHypothesis)fact(surface,'Leading explanation',value.leadingHypothesis.replaceAll('_',' '));
  if(value.decision)fact(surface,'Validation',value.decision);
  if(Number.isFinite(value.holdoutRMSE))fact(surface,'Held-out prediction error',precise(value.holdoutRMSE)+' '+(value.unit||''));
  for(const [parameter,estimate] of Object.entries(value.fit?.parameters||{}))
    fact(surface,parameter,precise(estimate));
  if(value.sizeM)fact(surface,'Recovered bounds',value.sizeM.map(precise).join(' × ')+' m');
  if(Number.isFinite(value.radiusM))fact(surface,'Fitted sphere radius',precise(value.radiusM)+' m');
  if(Number.isFinite(value.heldOutResidualP90M))fact(surface,'Held-out residual (90th percentile)',precise(value.heldOutResidualP90M)+' m');
  if(value.verdict)fact(surface,'Comparison',value.verdict.replaceAll('_',' '));
  if(value.recommendedMeasurement)surface.append(element('p',value.recommendedMeasurement.reason||''));
  if(value.scope)surface.append(element('p',value.scope));
  if(value.limitations)for(const hint of value.limitations.slice(0,3))surface.append(element('p',hint));
  if(value.schema==='rdbg.science-run.v1'){
    fact(surface,'Investigation',value.status);
    for(const item of value.nodes){
      fact(surface,item.id,item.status.replaceAll('_',' '));
      const result=item.result||{};
      if(result.comparisons)showComparisons(surface,result);
      if(result.candidateFits){
        fact(surface,'Model selection',result.decision);
        for(const candidate of result.candidateFits){
          fact(surface,candidate.id,candidate.error||precise(candidate.holdoutRMSE)+' '+result.unit+' held-out RMSE');
          if(candidate.meetsHoldoutTolerance)for(const [key,value] of Object.entries(candidate.parameters))
            fact(surface,key,precise(value));
        }
        surface.append(element('p',result.scope));
      }
      if(result.candidate?.terms){
        fact(surface,'Dynamics discovery',result.decision);
        fact(surface,'State scale',precise(result.stateScale)+' '+result.unit);
        fact(surface,'Held-out RMSE',precise(result.candidate.holdoutRMSE)+' '+result.unit);
        for(const [term,weight] of Object.entries(result.candidate.terms))fact(surface,term,precise(weight)+' s⁻¹');
        if(result.alternatives.length)fact(surface,'Other plausible candidates',String(result.alternatives.length));
        surface.append(element('p',result.scope));
      }
      for(const [key,label,unit] of [
        ['holdoutRMSE','Held-out prediction error',''],['gaugePressurePa','Gauge pressure',' Pa'],
        ['buoyantForceN','Buoyant force',' N'],['absolutePressurePa','Pressure',' Pa'],
        ['chamferDistance','Mean geometric discrepancy',' m'],['combinedStandardUncertainty','Standard uncertainty',''],
      ]){
        const reading=result[key]??result.chamfer?.[key]??result.surfaceErrorUncertainty?.[key];
        if(Number.isFinite(reading))fact(surface,label,precise(reading)+unit);
      }
      if(result.recommendedMeasurement?.reason)surface.append(element('p',result.recommendedMeasurement.reason));
      if(item.error?.message)surface.append(element('p',item.error.message));
    }
    surface.append(element('p',value.verificationScope));
  }
  if(!surface.childElementCount)surface.append(element('p','The result is available in this world’s scientific history.'));
}
async function runExperiment(experiment){
  activeExperiment=experiment;
  const result=await command('world.runExperiment',{experimentId:experiment.id});
  if(experiment.circuitId&&result.nodeVoltages)reported.set(experiment.circuitId,result);
  showResult(result,experiment.name||'Experiment results');notify('Results ready');
}
function runSystem(){
  const options=world.experiments.map(item=>[item.name||item.id,()=>runExperiment(item)]);
  for(const entity of world.entities.filter(item=>item.trajectory?.schema==='rdbg.planar-playback.v1'))
    options.push([entity.name,()=>playRecordedPath(entity)]);
  for(const item of world.visualizations)options.push([item.name,async()=>showResult(await command('math.visualize',{id:item.id}))]);
  for(const circuit of world.circuits.filter(item=>!world.experiments.some(run=>run.circuitId===item.id))){
    options.push([circuit.name||circuit.id,async()=>showResult(await readCircuit(circuit),'Circuit readings')]);
  }
  if(world.opticalElements.some(item=>item.type==='source')&&!world.experiments.some(item=>item.model==='opticalBench')){
    options.push(['Trace light',async()=>showResult(await command('sim.opticalBench',{}),'Optical readings')]);
  }
  if(options.length>1){
    const surface=context('What would you like to run?');
    for(const [label,run] of options)button(surface,label,()=>work(run));
  }else if(options.length)work(options[0][1]);
  else{
    const surface=context('Run motion');
    button(surface,'Solid contact',()=>work(async()=>showResult(await command('sim.solidContact',{durationSeconds:4,stepSeconds:.004}))));
    button(surface,'Analytic mechanics',()=>work(async()=>showResult(await command('sim.mechanics',{durationSeconds:4,stepSeconds:.01}))));
  }
}
function playRecordedPath(entity){
  scene.result({recordedPath:{entityId:entity.id,times:entity.trajectory.timesSeconds}});
  notify('Recorded image-plane motion');
}

function trackRecording(record){
  const surface=context('Track movement');
  const scale=field(surface,'Measured metres per pixel','','number');
  const stabilize=field(surface,'Stabilize small camera translations','','checkbox');
  surface.append(element('p','Leave scale blank for pixel measurements. Metric placement requires a measured frontoparallel scale and a stationary or translation-stabilized camera.'));
  button(surface,'Analyze video',()=>work(async()=>{
    const scaleValue=scale.valueAsNumber;
    if(scale.value!==''&&!(scaleValue>0))throw Error('Enter a positive image-plane scale.');
    const response=await fetch('/api/evidence/original?id='+encodeURIComponent(record.id));
    if(!response.ok)throw Error('The original video is unavailable.');
    const file=new File([await response.blob()],record.name,{type:record.mediaType});
    const options=scale.value===''?'':'&meters_per_pixel='+encodeURIComponent(scaleValue);
    const result=await api('reconstruct/video?load_world=0&record_study=1&check_camera=1'+options+
      (stabilize.checked?'&stabilize=1':''),file,true);
    await refresh();
    const report=context('Motion in the recording');
    fact(report,'Tracks',result.trajectories.length);fact(report,'Frames',result.frame_count);
    const camera=result.cameraAlignment;
    if(camera?.reliable)fact(report,'Estimated camera translation range',precise(camera.extentPx)+' px');
    for(const limit of result.limitations||[])report.append(element('p',limit));
    const tracks=result.trajectories.filter(track=>track.points.length>=3);
    if(result.calibrated&&!result.fpsAssumed&&camera?.reliable&&(camera.stabilized||camera.extentPx<=3)&&
        result.broadMotionFrames<=Math.max(2,result.frame_count*.1)&&tracks.length){
      const selection=choose(report,'Track to place',tracks.map(track=>[track.track_id,'Track '+track.track_id+' · '+track.points.length+' samples']));
      button(report,'Place recorded path',()=>work(async()=>{
        const {entityId}=await api('evidence/place-track',{studyId:result.studyId,trackId:Number(selection.value)});
        await refresh({frame:true});scene.choose(entityId);
        playRecordedPath(world.entities.find(item=>item.id===entityId));
      }));
    }
    notify('Motion recorded');
  }));
}
function measuredPart(record,part){
  const surface=context('Reconstruct '+part.name);
  surface.append(element('p','Use independently measured dimensions. This creates an editable box linked to the source image.'));
  const size=['Width','Height','Depth'].map(label=>field(surface,label,'','number'));
  const unit=choose(surface,'Measurement unit',[['mm','Millimetres'],['cm','Centimetres'],['m','Metres']]);
  const notes=field(surface,'Measurement source','');
  const position=['X (m)','Y (m)','Z (m)'].map((label,i)=>field(surface,label,i===1?.5:0,'number'));
  button(surface,'Create measured part',()=>work(async()=>{
    const dimensions=size.map(input=>input.valueAsNumber),placement=position.map(input=>input.valueAsNumber);
    if(!dimensions.every(value=>value>0)||!placement.every(Number.isFinite)||notes.value.trim().length<4)
      throw Error('Enter three positive dimensions, a position, and the measurement source.');
    const id='measured_'+crypto.randomUUID().slice(0,12);
    const envelope=request('reconstruct.measuredProxy',{id,evidenceId:record.id,componentId:part.id,
      size:dimensions,position:placement,unit:unit.value,measurement:notes.value.trim()});
    const {plan}=await api('plan',{envelope});
    if(await apply(plan)){scene.frame();scene.choose(id);notify('Measured part created');}
  }));
}

function fitRecording(record){
  const surface=context('Fit a model');
  surface.append(element('p','Use x for time in seconds. Model output and error use '+record.measurementUnit+'.'));
  const expression=field(surface,'Model equation','');
  const nominal=field(surface,'Starting parameter values, e.g. gain=1, offset=0','');
  const tolerance=field(surface,'Acceptable held-out error ('+record.measurementUnit+')','','number');
  button(surface,'Fit and validate',()=>work(async()=>{
    if(!expression.value.trim()||!(tolerance.valueAsNumber>0))throw Error('Enter a model equation and a positive error tolerance.');
    const objective='Fit and validate '+record.name;
    const {task}=await api('agent/start',{objective,program:{schema:'rdbg.program.v1',steps:[
      {id:'case',operation:'start_investigation',args:{name:objective.slice(0,100),studyId:record.studyId,
        expression:expression.value,nominal:namedNumbers(nominal.value),tolerance:tolerance.valueAsNumber}},
      {id:'fit',operation:'advance_research',args:{workflowId:{$ref:'case.workflowId'},expectedStep:'fit'}},
      {id:'validate',operation:'advance_research',args:{workflowId:{$ref:'fit.workflowId'},expectedStep:'validate'}}
    ]}});
    showTask(task);notify('');
  }));
}

function showComparisons(surface,result){
  for(const candidate of result.comparisons){
    fact(surface,candidate.id,candidate.verdict.replaceAll('_',' '));
    if(candidate.pValue!==null)fact(surface,'p-value',candidate.pValue===0?'Below numerical precision':precise(candidate.pValue));
    fact(surface,'Largest residual',precise(candidate.worstResidual)+' '+result.unit+' at '+precise(candidate.worstTimeSeconds)+' s');
  }
  if(result.strongestSeparationSeconds!==null)
    fact(surface,'Strongest candidate separation',precise(result.strongestSeparationSeconds)+' s');
  surface.append(element('p',result.scope));
}

function compareRecording(record){
  const surface=context('Compare predictions');
  surface.append(element('p','Use x for time in seconds. Enter fixed candidate equations and standard uncertainties in '+record.measurementUnit+'. A blank uncertainty gives a residual without a statistical verdict.'));
  const uncertainty=field(surface,'Measurement standard uncertainty','','number');
  const candidates=['A','B'].map(id=>({
    id, expression:field(surface,'Candidate '+id+' equation',''),
    coefficients:field(surface,'Candidate '+id+' coefficients',''),
    standard:field(surface,'Candidate '+id+' standard uncertainty','','number')
  }));
  const tolerance=field(surface,'Holdout tolerance when fitting ('+record.measurementUnit+')','','number');
  const compare=(fit)=>work(async()=>{
    const standard=input=>input.value===''?null:input.valueAsNumber;
    const models=candidates.filter(item=>item.expression.value.trim()).map(item=>({id:'Candidate '+item.id,
      expression:item.expression.value,parameters:namedNumbers(item.coefficients.value),standard:standard(item.standard)}));
    if(!models.length)throw Error('Enter at least one candidate equation.');
    if(fit&& (models.length<2||!models.every(item=>Object.keys(item.parameters).length)||!(tolerance.valueAsNumber>0)))
      throw Error('Enter two candidate equations with starting coefficients and a positive holdout tolerance.');
    const data={pairs:{$ref:'observations.pairs'},unit:{$ref:'observations.unit'}};
    const tool=fit?'model.select':'compare.recordedModels';
    const args=fit?{...data,tolerance:tolerance.valueAsNumber,
      models:models.map(({id,expression,parameters})=>({id,expression,initial:parameters}))}:
      {...data,measurementStandard:standard(uncertainty),models};
    const objective='Compare predictions against '+record.name;
    const {task}=await api('agent/start',{objective,program:{schema:'rdbg.program.v1',steps:[{id:'comparison',
      operation:'run_science_graph',args:{schema:'rdbg.science-graph.v1',objective,nodes:[
        {id:'observations',tool:'evidence.sensor',evidenceIds:[record.studyId],args:{studyId:record.studyId}},
        {id:'predictions',tool,args}]}}]}});
    showTask(task);notify('');
  });
  button(surface,'Compare with observations',()=>compare(false));
  button(surface,'Fit and compare candidates',()=>compare(true));
}

function discoverRecording(record){
  const surface=context('Discover scalar dynamics');
  surface.append(element('p','Use a uniformly sampled recording of one state. The system estimates a sparse rate equation and tests it on the final quarter of the recording.'));
  const noise=field(surface,'Optional measurement noise ('+record.measurementUnit+')','','number');
  button(surface,'Discover and review',()=>work(async()=>{
    if(noise.value!==''&&!(noise.valueAsNumber>=0))throw Error('Use a nonnegative noise scale.');
    const objective='Discover scalar dynamics in '+record.name;
    const {task}=await api('agent/start',{objective,program:{schema:'rdbg.program.v1',steps:[{id:'discover',
      operation:'run_science_graph',args:{schema:'rdbg.science-graph.v1',objective,nodes:[
        {id:'observations',tool:'evidence.sensor',evidenceIds:[record.studyId],args:{studyId:record.studyId}},
        {id:'dynamics',tool:'model.discoverDynamics',args:{pairs:{$ref:'observations.pairs'},unit:{$ref:'observations.unit'},
          ...(noise.value===''?{}:{noiseScale:noise.valueAsNumber})}}]}}]}});
    showTask(task);
  }));
}

function sphereFit(entity){
  const surface=context('Fit sphere');
  const label=field(surface,'Name','Fitted sphere');
  const tolerance=field(surface,'Held-out tolerance (m)','','number');
  surface.append(element('p','Use this for a point cloud that samples a curved spherical surface. A failed shape check preserves the cloud.'));
  button(surface,'Fit and review',()=>work(async()=>{
    const objective='Fit a sphere to '+entity.name;
    const {task}=await api('agent/start',{objective,program:{schema:'rdbg.program.v1',steps:[{
      id:'sphere',operation:'fit_sphere',args:{id:'sphere_'+crypto.randomUUID().slice(0,12),cloudId:entity.id,
        name:label.value.trim(),toleranceM:tolerance.valueAsNumber}}]}});
    showTask(task);notify('');
  }));
}

function calibratedViews(){
  const surface=context('Reconstruct calibrated views');
  surface.append(element('p','Attach overlapping photos of a stationary scene and choose their calibration file. Use measured camera poses, or two intrinsic calibrations with a measured camera separation for metric reconstruction. Image names must match the file.'));
  const input=field(surface,'Camera calibration file','','file');
  input.accept='.json,application/json';
  button(surface,'Reconstruct views',()=>work(async()=>{
    const file=input.files[0];
    if(!file||file.size>32000)throw Error('Choose a calibration JSON file up to 32 kB.');
    const calibration=JSON.parse(await file.text());
    const relative=calibration.schema==='rdbg.relative-calibration.v1';
    if((!relative&&calibration.schema!=='rdbg.multiview-calibration.v1')||!Array.isArray(calibration.views))
      throw Error('Use a Reality Engine multi-view calibration file.');
    const views=calibration.views.map(({name,...metrics})=>{
      const candidates=world.evidence.filter(item=>item.name===name&&item.mediaType?.startsWith('image/'));
      if(candidates.length!==1)throw Error('Attach exactly one image named '+name);
      return {...metrics,evidenceId:candidates[0].id};
    });
    const {entityId,result}=await api('evidence/multiview',{views,poseMode:relative?'relative':'provided',
      ...(relative?{baselineM:calibration.baselineM}:{})});
    if(!entityId){
      fact(surface,'Relative pose inliers',String(result.relativePoseInliers));
      surface.append(element('p',result.scope));notify('Relative pose estimated');return;
    }
    await refresh({frame:true});scene.choose(entityId);
    fact(body,'Matched points',String(result.valid));
    fact(body,'Median reprojection error',precise(result.medianReprojectionPx)+' px');
    body.append(element('p',result.scope));notify('Reconstruction placed');
  },'Matching calibrated views…'));
}

function stereoPair(left,others){
  const surface=context('Reconstruct a stereo pair');
  const right=choose(surface,'Right image',others.map(image=>[image.id,image.name]));
  const baseline=field(surface,'Camera separation (m)','','number');
  const fx=field(surface,'Focal length X (px)','','number'),fy=field(surface,'Focal length Y (px)','','number');
  const cx=field(surface,'Principal point X (px)','','number'),cy=field(surface,'Principal point Y (px)','','number');
  const range=field(surface,'Maximum disparity (original px)',32,'number');
  const origin=['Camera X (m)','Camera Y (m)','Camera Z (m)'].map((label,i)=>field(surface,label,i===1?1.3:0,'number'));
  surface.append(element('p','Placement faces the camera toward world −Z. The result is sparse geometry; hidden surfaces, material and mass stay unknown.'));
  const rectified=field(surface,'I have a rectified, calibrated left/right pair','','checkbox');
  button(surface,'Reconstruct and place',()=>work(async()=>{
    if(!rectified.checked)throw Error('Confirm that your stereo images are rectified and calibrated.');
    const calibration={schema:'rdbg.rectified-stereo.v1',rectified:true,baselineMeters:baseline.valueAsNumber,
      fx:fx.valueAsNumber,fy:fy.valueAsNumber,cx:cx.valueAsNumber,cy:cy.valueAsNumber};
    if(![baseline,fx,fy,cx,cy,range,...origin].every(input=>Number.isFinite(input.valueAsNumber)))
      throw Error('Enter the camera calibration and position.');
    const {entityId,result}=await api('evidence/stereo',{leftId:left.id,rightId:right.value,calibration,
      searchPixels:range.valueAsNumber,origin:origin.map(input=>input.valueAsNumber)});
    await refresh({frame:true});scene.choose(entityId);
    fact(body,'Matched points',String(result.valid));notify('Stereo points placed');
  },'Matching calibrated image points…'));
}

function showEvidence(record,index=record.annotations?.frame||0){
  const surface=context(record.name);
  if(record.mediaType==='audio/wav'){
    const result=world.investigations.find(item=>item.id===record.studyId)?.result;
    if(!result){surface.append(element('p','The original audio is saved. Its analysis has aged out of the study history.'));return;}
    fact(surface,'Duration',precise(result.durationSeconds)+' s');
    if(Number.isFinite(result.dominantFrequencyHz))fact(surface,'Dominant frequency',precise(result.dominantFrequencyHz)+' Hz');
    plot(surface,result.rows,'Frequency (Hz)',[{label:'Amplitude relative to digital full scale',column:1,color:'#a4e6c0'}]);
    for(const item of result.limitations)surface.append(element('p',item));
    return;
  }
  if(record.mediaType==='text/csv'){
    fact(surface,'Measurements',String(record.sampleCount));
    fact(surface,'Unit',record.measurementUnit);
    surface.append(element('p','Saved as source evidence. The assistant can use this recording to fit and test a model.'));
    if(world.investigations.some(study=>study.id===record.studyId)){
      button(surface,'Fit a model',()=>fitRecording(record));
      button(surface,'Compare predictions',()=>compareRecording(record));
      button(surface,'Discover dynamics',()=>discoverRecording(record));
    }
    button(surface,'Describe what to investigate',()=>{
      $('objective-text').value='Use '+record.name+' to investigate ';
      $('objective-text').focus();
    });
    return;
  }
  if(record.frames.length>1){
    const choices=row(surface);
    record.frames.forEach((frame,i)=>button(choices,frame.timeSeconds===null?'Frame '+(i+1):precise(frame.timeSeconds)+' s',()=>showEvidence(record,i)));
  }
  const image=showEvidenceFrame(surface,record,index);
  const alternatives=world.evidence.filter(item=>item.id!==record.id&&item.mediaType?.startsWith('image/'));
  if(record.mediaType.startsWith('image/')&&alternatives.length){
    button(surface,'Reconstruct a stereo pair',()=>stereoPair(record,alternatives));
    button(surface,'Reconstruct calibrated views',calibratedViews);
  }
  button(surface,'Use this frame in my next request',()=>{
    activeEvidence={id:record.id,frame:index};
    for(const chip of $('attachments').children)chip.setAttribute('aria-pressed',String(chip.dataset.mediaId===record.id));
    $('objective-text').focus();notify('This evidence will be included in your next request');
  });
  if(record.annotations?.frame===index){
    for(const part of record.annotations.components){
      fact(surface,part.name,'Possible component');
      button(surface,'Measure '+part.name,()=>measuredPart(record,part));
    }
    for(const link of record.annotations.relationships)surface.append(element('p',link.description));
    surface.append(element('p',record.annotations.scope));
  }else surface.append(element('p','Saved as source evidence. This file alone gives no physical scale.'));
  button(surface,'Mark a part',()=>{
    notify('Draw a rectangle over the part.');
    image.onpointerdown=event=>{
      const area=image.getBoundingClientRect(), local=e=>[Math.max(0,Math.min(1,(e.clientX-area.x)/area.width)),
        Math.max(0,Math.min(1,(e.clientY-area.y)/area.height))], start=local(event);
      image.setPointerCapture(event.pointerId);
      const marker=element('div');marker.className='annotation';image.append(marker);
      const bounds=e=>{const [x,y]=local(e);return [Math.min(x,start[0]),Math.min(y,start[1]),Math.abs(x-start[0]),Math.abs(y-start[1])];};
      image.onpointermove=e=>{const [x,y,w,h]=bounds(e);Object.assign(marker.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'});};
      image.onpointerup=e=>{
        const bbox=bounds(e); image.onpointerdown=image.onpointermove=image.onpointerup=null;
        if(bbox[2]<.01||bbox[3]<.01){marker.remove();notify('Draw a larger region.');return;}
        const name=field(surface,'Name this part','');
        name.focus();
        button(surface,'Save annotation',()=>work(async()=>{
          if(!name.value.trim())throw Error('Enter a name for the part.');
          const previous=record.annotations?.frame===index?record.annotations:null;
          const envelope=request('reconstruct.annotate',{evidenceId:record.id,frame:index,
            components:[...(previous?.components||[]).map(({id,name,bbox,shape})=>({id,name,bbox,...(shape?{shape}:{})})),
              {id:crypto.randomUUID(),name:name.value.trim(),bbox}],relationships:previous?.relationships||[]});
          const {plan}=await api('plan',{envelope});await apply(plan);
        }));
      };
    };
  });
  if(record.mediaType.startsWith('video/'))button(surface,'Track movement',()=>trackRecording(record));
}
const previewKey=()=>world?'reality.pending.'+world.id:'';
function showReview(plan){
  sessionStorage.setItem('reality.review.seen',plan.requestId);
  const surface=context('Proposed next step');
  if(plan.objective)surface.append(element('small',plan.objective));
  surface.append(element('p',plan.summary));
  for(const note of [...plan.assumptions||[],...plan.missingEvidence||[]])surface.append(element('p',note));
  const controls=row(surface);
  if(plan.commands.length){
    try{sessionStorage.setItem(previewKey(),JSON.stringify(plan));}catch{/* The workspace keeps the published review. */}
    button(controls,'Apply',()=>work(()=>apply(plan),'Applying changes…'));
  }
  button(controls,'Dismiss',()=>work(async()=>{
    await api('review/dismiss',{requestId:plan.requestId});
    sessionStorage.removeItem(previewKey());view.hidden=true;notify('');
  }));
}
async function apply(plan){
  const reply=await api('execute',plan);
  sessionStorage.removeItem(previewKey());
  await refresh({frame:reply.results.some(item=>item.action==='world.construct'||item.action==='reconstruct.measuredProxy'||item.result?.changes?.added)});
  const model=plan.commands.findLast(item=>item.action==='world.runExperiment');
  if(model)activeExperiment=world.experiments.find(item=>item.id===model.params.experimentId)||null;
  const error=reply.results.find(item=>item.status!=='succeeded');
  const result=reply.results.map(item=>item.result?.result||item.result).findLast(item=>item?.rays||item?.rows||item?.nodeVoltages||
    item?.temporalStates||item?.model||item?.evidence||item?.schema==='rdbg.science-run.v1');
  if(result)showResult(result);
  else view.hidden=true;
  notify(error?.error||'Applied to your world');
  return !error;
}
function connection(message){
  const surface=context('Assistant settings');
  surface.append(element('p',message||'Connect a model to plan, run and review work in this world.'));
  const seed=planner||{}, picker=choose(surface,'Provider',
    [['ollama','Local Ollama'],['local-chat','Local Chat Completions'],['openai','OpenAI']]);
  picker.value=seed.provider||'ollama';
  const model=field(surface,'Model',seed.connection?.model||'');
  const endpoint=field(surface,'Local address','');
  const key=field(surface,'API key',seed.connection?.apiKey||'','password');
  key.autocomplete='off';
  const format=choose(surface,'Local output',[['auto','Automatic'],['tools','Native tools'],['structured','Constrained JSON']]);
  const vision=field(surface,'Local model supports images','','checkbox');
  vision.checked=seed.connection?.vision===true;
  const sync=()=>{
    const local=picker.value!=='openai', compatible=picker.value==='local-chat';
    endpoint.parentElement.hidden=!local;key.parentElement.hidden=picker.value==='ollama';
    format.parentElement.hidden=!local;vision.parentElement.hidden=!compatible;
    format.querySelector('[value=auto]').hidden=compatible;
    format.value=picker.value===seed.provider&&seed.connection?.outputMode?seed.connection.outputMode:compatible?'tools':'auto';
    endpoint.value=picker.value===seed.provider&&seed.connection?.endpoint?seed.connection.endpoint:
      compatible?'http://127.0.0.1:1234':'http://127.0.0.1:11434';
  };
  picker.onchange=()=>{
    sync();model.value=picker.value===seed.provider?seed.connection?.model||'':'';
    key.value=picker.value===seed.provider?seed.connection?.apiKey||'':'';
  };
  sync();
  function settings(){
    const provider=picker.value,connection={model:model.value.trim()};
    if(provider!=='openai')connection.endpoint=endpoint.value.trim();
    if(provider!=='openai')connection.outputMode=format.value;
    if(provider!=='ollama')connection.apiKey=key.value.trim();
    if(provider==='local-chat')Object.assign(connection,{outputMode:format.value,vision:vision.checked});
    return {provider,connection};
  }
  button(surface,'Save settings',()=>{
    planner=settings();
    const {apiKey,...safe}=planner.connection;
    try{localStorage.setItem('reality.provider-settings',JSON.stringify({provider:planner.provider,connection:safe}));}
    catch{/* Settings still work in this tab if browser storage is unavailable. */}
    view.hidden=true;notify('Assistant settings saved');
  });
  const result=element('output');surface.append(result);
  button(surface,'Test connection',()=>work(async()=>{
    const report=await api('providers/probe',settings());
    result.textContent='Provider reachable. '+report.models.length+' models listed.';
    const list=element('datalist');list.id='available-models';
    for(const id of report.models){const item=element('option');item.value=id;list.append(item);}
    surface.querySelector('datalist')?.remove();surface.append(list);
    model.setAttribute('list',list.id);
    if(!model.value&&report.models.length===1)model.value=report.models[0];
    notify('');
  },'Testing connection…'));
  const mode=choose(surface,'Inference test',[['plain','Plain reply'],['structured','Constrained JSON'],['tools','Tool operation']]);
  mode.value='tools';
  const approval=field(surface,'Allow this hosted inference test',false,'checkbox');
  const syncApproval=()=>approval.parentElement.hidden=picker.value!=='openai';
  picker.addEventListener('change',syncApproval);syncApproval();
  button(surface,'Test model inference',()=>work(async()=>{
    if(picker.value==='openai'&&!approval.checked)throw Error('Approve the hosted test before sending an inference request.');
    try{
      const report=await api('providers/inference-test',{...settings(),mode:mode.value,authorizeHostedRequest:approval.checked});
      const transport=report.mode==='tools'&&!report.capabilities.tools?' via constrained JSON':'';
      const elapsed=report.metrics.wallSeconds;
      result.textContent=(report.passed?'Expected result received':'Unexpected model result')+transport+
        (Number.isFinite(elapsed)?' · '+elapsed.toFixed(2)+' s':'');
    }catch(error){result.textContent=error.message;}
    finally{approval.checked=false;}
    notify('');
  },'Testing model inference…'));
}
$('objective').onsubmit=e=>{
  e.preventDefault();
  const objective=$('objective-text').value.trim();if(!objective||!world)return;
  if(!planner){connection();return;}
  if(planner.provider==='openai'){
    const surface=context('Send this objective to OpenAI?');
    surface.append(element('p',activeEvidence?
      'This sends the objective, world context, and selected evidence frame to your hosted provider and may use your credits.':
      'This sends the objective and world context to your hosted provider and may use your credits.'));
    button(surface,'Send and plan',()=>requestPlan(objective,true));return;
  }
  requestPlan(objective,false);
};
function requestPlan(prompt,authorizeHostedRequest){
  work(async()=>{
    const {task}=await api('agent/start',{objective:prompt,...planner,planningMode:'staged',authorizeHostedRequest,
      evidenceFrames:activeEvidence?[activeEvidence]:[]});
    activeEvidence=null;
    for(const chip of $('attachments').children)chip.setAttribute('aria-pressed','false');
    showTask(task);notify('');
  },'Preparing the next step…');
}
function showTask(task){
  taskId=task.id;taskRevision=task.updatedAt;
  const headings={queued:'Preparing your world',running:'Working on your objective',ready:'Ready to review',
    paused:'Work paused',needs_input:'One thing to check',failed:'The draft needs attention',
    cancelled:'Draft paused',applied:'Applied to your world'};
  const surface=context(headings[task.status]||'World task');
  taskVisible=true;
  $('active-task').hidden=true;
  surface.append(element('small',task.objective),element('p',task.summary));
  if(task.successfulOperations)fact(surface,'Completed steps',String(task.successfulOperations));
  if(task.metrics.repairs)fact(surface,'Adjusted steps',String(task.metrics.repairs));
  if(task.resultPreview?.verdict){
    fact(surface,'Draft comparison',task.resultPreview.verdict.replaceAll('_',' '));
    if(Number.isFinite(task.resultPreview.chi2))fact(surface,'Chi-square',precise(task.resultPreview.chi2));
  }
  const computed=task.resultPreview?.absolutePressurePa??task.resultPreview?.pressurePa;
  if(Number.isFinite(computed))fact(surface,task.status==='ready'?'Computed pressure':'Pressure in the draft',precise(computed)+' Pa');
  if(Number.isFinite(task.resultPreview?.appliedInputs?.surfacePressurePa))
    fact(surface,'Surface pressure used',precise(task.resultPreview.appliedInputs.surfacePressurePa)+' Pa');
  const controls=row(surface);
  if(['queued','running'].includes(task.status))button(controls,'Cancel',()=>work(async()=>{
    await api('agent/cancel',{id:task.id});notify('Stopping after the current operation');
  }));
  if(task.status==='ready'){
    notify('');
    const steps=element('details');
    steps.append(element('summary','Review completed steps'));
    const list=element('ol');
    for(const event of task.events.filter(item=>item.kind==='accepted'))list.append(element('li',event.message));
    steps.append(list);surface.append(steps);
    button(controls,'Apply to world',()=>work(async()=>{
      const {display}=await api('agent/apply',{id:task.id});
      await refresh({frame:true});
      if(display)showResult(display);
      else view.hidden=true;
      $('active-task').hidden=true;
      notify('Applied to your world');
    }));
    button(controls,'Keep draft',()=>{view.hidden=true;taskVisible=false;});
  }
  if(['paused','needs_input','failed','cancelled'].includes(task.status)){
    const guidance=task.status==='needs_input'?field(surface,'Answer or add evidence',''):null;
    const consent=planner?.provider==='openai'?field(surface,'Allow another hosted request',false,'checkbox'):null;
    button(surface,'Continue',()=>work(async()=>{
      if(!planner)throw Error('Open Assistant settings and select your provider.');
      if(consent&&!consent.checked)throw Error('Approve this hosted request first.');
      const reply=await api('agent/resume',{id:task.id,...planner,guidance:guidance?.value||'',
        authorizeHostedRequest:!!consent?.checked,...(activeEvidence?{evidenceFrames:[activeEvidence]}:{})});
      activeEvidence=null;
      for(const chip of $('attachments').children)chip.setAttribute('aria-pressed','false');
      showTask(reply.task);notify('');
    }));
  }
}
$('attach').onclick=()=>$('files').click();
$('files').onchange=()=>work(async()=>{
  const inputs=[...$('files').files];$('files').value='';
  for(const file of inputs)await api('evidence/attach',file,true);
  await refresh();const item=world.evidence.findLast(item=>item.kind==='media');if(item)showEvidence(item);
  notify('Evidence attached');
},'Reading evidence…');
$('create-world').onclick=()=>{const surface=context('Start a new world');
  surface.append(element('p','Your current world stays available through Undo. Save it by name to reopen it later.'));
  button(surface,'Create empty world',()=>work(async()=>{
    install((await api('world/template',{template:'empty_grid'})).world,{frame:true});notify('New world ready');
  }));};
$('save-world').onclick=()=>{
  const surface=context('Save world'),name=field(surface,'Name',$('world-name').textContent);
  button(surface,'Save',()=>work(async()=>{await api('worlds/save',{filename:name.value});notify('World saved');view.hidden=true;}));
};
$('open-world').onclick=()=>work(async()=>{
  const surface=context('Open world'),{worlds,recovery=[]}=await api('worlds');
  if(!worlds.length&&!recovery.length)surface.append(element('p','Saved worlds will appear here.'));
  for(const item of worlds)button(surface,item.filename.replace('.rdbg.json','').replaceAll('_',' '),()=>work(async()=>{
    install((await api('worlds/load',{filename:item.filename})).world,{frame:true});notify('World opened');
  }));
  if(recovery.length){
    const group=element('details');group.append(element('summary','Recover recent work'));
    for(const item of recovery){
      const action=button(group,item.name,()=>work(async()=>{
        install((await api('worlds/load',{recoveryId:item.id})).world,{frame:true});notify('World recovered');
      }));
      action.dataset.recoveryId=item.id;
    }
    surface.append(group);
  }
});
$('assistant-settings').onclick=()=>connection();
function examples(){
  work(async()=>{
    const surface=context('Examples'),reply=await api('examples');
    surface.append(element('p','Open an editable example. Undo returns you to your previous world.'));
    for(const sample of reply.examples)button(surface,sample.name,()=>work(async()=>{
      const result=await api('world/template',{template:sample.id});
      install(result.world,{frame:true});view.hidden=true;notify('Example loaded');
    }));
    notify('');
  });
}
$('examples').onclick=examples;
for(const id of ['undo','redo'])$(id).onclick=()=>work(async()=>{
  const answer=await api('world/'+id,{});
  install(answer.world);view.hidden=true;notify((answer.undone||answer.redone)?'World updated':'Nothing to '+id);
});
$('conditions').onclick=()=>{
  const surface=context('World conditions'),gravity=field(surface,'Downward gravity (m/s²)',-world.environment.gravity[1],'number');
  surface.append(element('small','Applies to gravity-enabled motion and fluid models that use world gravity.'));
  const gas=world.experiments.filter(item=>item.model==='idealGas');
  const thermal=world.experiments.some(item=>['thermalLumped','circuitHeating'].includes(item.model)||item.model==='idealGas'&&item.params?.ambientTemperature);
  const barometric=world.experiments.some(item=>item.model==='fluidStatics'&&item.params?.surfacePressurePa===undefined)
    ||gas.some(item=>item.params?.ambientPressure)||world.instruments.some(item=>item.type==='pressure_gauge');
  const temperature=thermal?field(surface,'Ambient temperature (K)',world.environment.temperatureK.value,'number'):null;
  if(temperature)surface.append(element('small','Used by linked thermal and gas models. An object’s own temperature is separate.'));
  const pressure=barometric?field(surface,'Ambient pressure (Pa)',world.environment.pressurePa.value,'number'):null;
  if(pressure)surface.append(element('small','Used by linked gas, fluid and pressure measurements, subject to region overrides.'));
  button(surface,'Apply',()=>work(async()=>{
    if(!Number.isFinite(gravity.valueAsNumber)||(temperature&&!(temperature.valueAsNumber>0))||
       (pressure&&!(pressure.valueAsNumber>=0)))throw Error('Enter valid world conditions.');
    const [x,,z]=world.environment.gravity;
    const environment={gravity:[x,-gravity.valueAsNumber,z]};
    if(temperature)environment.temperatureK=temperature.valueAsNumber;
    if(pressure)environment.pressurePa=pressure.valueAsNumber;
    await change({environment});
    view.hidden=true;
    if(activeExperiment&&world.experiments.some(item=>item.id===activeExperiment.id))
      await runExperiment(activeExperiment);
  }));
};
$('recent-work').onclick=()=>work(async()=>{
  const surface=context('Recent work');
  const saved=await api('agent/tasks');
  for(const task of saved.tasks.filter(item=>item.status!=='applied'))
    button(surface,task.objective,()=>showTask(task));
  for(const item of [...world.activity].reverse()){
    const output=element('section');output.append(element('p',item.objective||item.summary));
    const accepted=item.stages.filter(step=>step.status==='succeeded').length;
    fact(output,'Applied steps',accepted+' of '+item.stages.length);
    if(item.stages.some(step=>step.error))output.append(element('small',item.stages.find(step=>step.error).error));
    button(output,'Continue',()=>{
      $('objective-text').value=item.objective;$('objective-text').focus();view.hidden=true;
    });surface.append(output);
  }
  if(!surface.childElementCount)surface.append(element('p','Objectives and saved drafts will appear here.'));
  notify('');
});
for(const item of $('world-menu').querySelectorAll('button'))item.addEventListener('click',()=>$('world-menu').open=false);
$('run-system').onclick=runSystem;$('frame-world').onclick=()=>scene.frame();
$('play-toggle').onclick=()=>scene.toggle();$('step').onclick=()=>scene.step();
$('scrub').oninput=()=>scene.seek(Number($('scrub').value));
$('close-context').onclick=()=>{view.hidden=true;if(taskVisible&&taskId)$('active-task').hidden=false;taskVisible=false;};
$('navigation-help').onclick=()=>{
  const surface=context('Move around');
  surface.append(element('p','Drag to turn. Right-drag to pan. Scroll to zoom. Use W, A, S and D to explore, or select an object to work with it.'));
};
refresh({frame:true}).then(()=>{
  const pending=sessionStorage.getItem(previewKey());
  if(pending)try{showReview(JSON.parse(pending));}catch{sessionStorage.removeItem(previewKey());}
  if(new URLSearchParams(location.search).has('examples'))examples();
}).catch(error=>notify(error.message));
setInterval(async()=>{
  if(!world||working||document.hidden)return;
  try{
    const [{plan},{task}]=await Promise.all([api('review/pending'),api(taskId?'agent/task?id='+taskId:'agent/current')]);
    if(plan&&sessionStorage.getItem('reality.review.seen')!==plan.requestId)showReview(plan);
    else if(task?.updatedAt!==taskRevision&&task&&(taskVisible||(!taskId&&['queued','running','ready'].includes(task.status)))){
      if(task.worldId===world.id)showTask(task);
    }else if(task&&task.worldId===world.id&&['queued','running','ready','paused','needs_input','failed','cancelled'].includes(task.status)&&!taskVisible){
      $('active-task').hidden=false;
      $('active-task').textContent=task.status==='ready'?'Review draft':'Open draft';
      $('active-task').onclick=()=>showTask(task);
    }
  }catch{/* The current view stays usable while the service reconnects. */}
},2200);
