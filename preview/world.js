import * as T from 'three';
import {TransformControls} from './TransformControls.js';
import {buildCampus} from './campus.js';
import {openStudies} from './lab-tools.js';
import {openWorkflows} from './workflows.js';
import {openScienceGraph,renderScienceReport} from './science-graph.js';
import {buildPart,openAssembly,openEnvironment} from './construction.js';

const $ = id => document.getElementById(id);
const status = message => { $('status').textContent=message; };
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(59,innerWidth/innerHeight,.05,780);
camera.position.set(9,2.2,16);
camera.lookAt(0,1.75,-3);
camera.rotation.reorder('YXZ');
let renderer;
try { renderer = new T.WebGLRenderer({antialias:true}); }
catch (error) { status('WebGL 2 is unavailable in this browser.'); throw error; }
renderer.setPixelRatio(Math.min(devicePixelRatio,1.65));
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=T.PCFSoftShadowMap;
renderer.toneMapping=T.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.04;
$('view').append(renderer.domElement);
const campus=buildCampus(scene), canvas=renderer.domElement;
const campusStructures=scene.children.filter(item=>item.isMesh&&item!==campus.sky);
const openGround=new T.Mesh(new T.PlaneGeometry(900,900),new T.MeshStandardMaterial({color:0xc5cdc8,roughness:.91}));
openGround.rotation.x=-Math.PI/2;openGround.position.y=-.012;openGround.receiveShadow=true;
const groundGrid=new T.GridHelper(60,60,0x526c68,0x879b95);
scene.add(openGround,groundGrid);
const inOpenWorld=()=>world?.template==='empty_grid';
const gizmo=new TransformControls(camera,canvas);
const poseHandle=new T.Object3D();
scene.add(gizmo.getHelper(),poseHandle);
gizmo.setSize(.78);
let posePreview;
const physical=new T.Group(), overlays=new T.Group(), connections=new T.Group();
scene.add(physical,overlays,connections);
const entities=new Map(), keys=new Set(), ray=new T.Raycaster();
const cursor=new T.Vector2(), clock=new T.Clock();
const nextOrientation=new T.Quaternion();
let world, selected, playback, evidence, entered=false, fly=false, busy=false, panel='', drag, jump=0;
let panelOptions;
let buildPoint;
let executionFeedback='';
const providerSettings={provider:'ollama',endpoint:'http://127.0.0.1:11434',models:{}};
const selection=new T.BoxHelper(new T.Object3D(),0xb9fccb);
selection.visible=false; scene.add(selection);

async function api(path, payload, raw=false) {
  const response=await fetch('/api/'+path,payload===undefined?undefined:{
    method:'POST',headers:raw?{'X-File-Name':encodeURIComponent(payload.name)}:{'Content-Type':'application/json'},
    body:raw?payload:JSON.stringify(payload)
  });
  const data=await response.json();
  if(!response.ok)throw Object.assign(Error(data.error||response.statusText),{category:data.category});
  return data;
}
async function command(action, params={}) {
  const answer=await api('execute',{schema:'rdbg.ai-command.v1',requestId:crypto.randomUUID(),
    summary:action,commands:[{id:'run',action,params}]});
  const result=answer.results[0];
  if(result.status!=='succeeded')throw Error(result.error||result.status);
  return result.result;
}
function run(task) {
  if(busy)return;
  busy=true;status('Working with scientific backend…');
  Promise.resolve().then(task).catch(error=>{ status(error.message); report(error.message); }).finally(()=>{busy=false;});
}
function dispose(group) {
  for(const obj of [...group.children]) {
    obj.traverse(item=>{item.geometry?.dispose();item.material?.dispose();});
    group.remove(obj);
  }
}
function spurGear(g) {
  const shape=new T.Shape(), pitch=g.moduleM*g.teeth/2;
  const radii=[pitch-1.25*g.moduleM,pitch+g.moduleM,pitch+g.moduleM,pitch-1.25*g.moduleM];
  for(let i=0;i<g.teeth;i++)for(const [j,fraction] of [.04,.28,.60,.86].entries()){
    const theta=(i+fraction)*Math.PI*2/g.teeth;
    shape[i===0&&j===0?'moveTo':'lineTo'](radii[j]*Math.cos(theta),radii[j]*Math.sin(theta));
  }
  shape.closePath();
  const bore=new T.Path();bore.absarc(0,0,pitch*.22,0,Math.PI*2,true);shape.holes.push(bore);
  const geometry=new T.ExtrudeGeometry(shape,{depth:g.widthM,bevelEnabled:false,curveSegments:12});
  geometry.translate(0,0,-g.widthM/2);geometry.rotateX(-Math.PI/2);
  return geometry;
}
function present(next) {
  const previous=world?.id;
  stopGizmo();
  world=next;playback=null;drag=null;
  for(const item of campusStructures)item.visible=!inOpenWorld();
  openGround.visible=groundGrid.visible=inOpenWorld();
  for(const support of campus.centralSupports)support.visible=['optical_lab','electrical_lab'].includes(world.template);
  dispose(physical);dispose(overlays);dispose(connections);entities.clear();
  for(const entity of world.entities) {
    if(entity.pose.frameId!=='world')continue;
    const g=entity.geometry;
    if(g.type==='pointCloud' && g.vertices?.length) {
      const points=new T.BufferGeometry().setFromPoints(g.vertices.map(p=>new T.Vector3(...p)));
      const cloud=new T.Points(points,new T.PointsMaterial({color:0x72f5c3,size:.035}));
      if(g.vertexFrame==='entity'){
        cloud.position.fromArray(entity.pose.position);cloud.scale.fromArray(entity.pose.scale);
        orient(cloud,entity.pose.orientation);
      }
      cloud.userData.entity=entity;
      physical.add(cloud);entities.set(entity.id,cloud);
      continue;
    }
    let geometry;
    if(g.type==='sphere') geometry=new T.SphereGeometry(g.radius,32,20);
    if(g.type==='box') geometry=new T.BoxGeometry(...g.size);
    if(g.type==='spurGear') geometry=spurGear(g);
    if(g.type==='tube'){
      const annulus=new T.Shape(), hole=new T.Path();
      annulus.absarc(0,0,g.outerRadius,0,2*Math.PI,false);
      hole.absarc(0,0,g.innerRadius,0,2*Math.PI,true);
      annulus.holes.push(hole);
      geometry=new T.ExtrudeGeometry(annulus,{depth:g.height,bevelEnabled:false,curveSegments:24});
      geometry.translate(0,0,-g.height/2);geometry.rotateX(-Math.PI/2);
    }
    if(g.type==='torus') {
      geometry=new T.TorusGeometry(g.majorRadius,g.minorRadius,16,40);
      geometry.rotateX(-Math.PI/2);
    }
    if(g.type==='cylinder') {
      geometry=new T.CylinderGeometry(g.radius,g.radius,g.height,32);
      if(entity.kind==='optical')geometry.rotateZ(Math.PI/2);
    }
    if(!geometry)continue;
    const {color,metallic,roughness,opacity}=entity.material;
    const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color,metalness:metallic,roughness,opacity,transparent:opacity<1}));
    mesh.userData.entity=entity;
    mesh.position.fromArray(entity.pose.position);mesh.scale.fromArray(entity.pose.scale);
    orient(mesh,entity.pose.orientation);
    mesh.castShadow=true;mesh.receiveShadow=true; physical.add(mesh);entities.set(entity.id,mesh);
  }
  for(const link of world.constraints) {
    if(!entities.has(link.bodyA)||!entities.has(link.bodyB))continue;
    const line=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3()]),
      new T.LineBasicMaterial({color:0xe8dbb8}));
    line.userData.link=link;line.frustumCulled=false;connections.add(line);
  }
  if(world.template==='modern_lab'&&entities.has('pivot_1')){
    const {x,y,z}=entities.get('pivot_1').position;
    const steel=new T.MeshStandardMaterial({color:0x3f4947,metalness:.55,roughness:.35});
    for(const [dx,dy,dz,w,h,d] of [[0,y/2,-.43,.064,y,.064],[0,y,-.22,.064,.067,.44],[0,.034,-.43,.42,.068,.37]]){
      const support=new T.Mesh(new T.BoxGeometry(w,h,d),steel.clone());
      support.position.set(x+dx,dy,z+dz);support.castShadow=true;support.receiveShadow=true;physical.add(support);
    }
    steel.dispose();
  }
  if(previous!==world.id){selected=null;executionFeedback='';}
  else if(!entities.has(selected))selected=null;
  $('location').textContent=world.template==='modern_lab'?'ALPINE RESEARCH CAMPUS':world.name;
  $('panel-kicker').textContent=inOpenWorld()?'OPEN WORLD':'RESEARCH CAMPUS';
  if(panel)renderPanel(panel,panelOptions);
}
function orient(mesh, q) { if(q)mesh.quaternion.set(q[1],q[2],q[3],q[0]); }
function restorePose(mesh) {
  const {position,orientation}=mesh.userData.entity.pose;
  mesh.position.fromArray(position);orient(mesh,orientation);
}
function stopGizmo(){
  if(posePreview)for(const mesh of posePreview.members)restorePose(mesh);
  posePreview=null;gizmo.detach();
}
async function reviewEdit(edit,message='World edit ready for review'){
  const {plan}=await api('plan',{edit});
  status(message);showPlan(plan);
}
function startGizmo(id,mode,snap) {
  if(snap<0)throw Error('Snap distance or angle must be nonnegative.');
  const mesh=entities.get(id);
  if(!mesh)throw Error('Choose a drawable component.');
  stopGizmo();
  if(playback){playback=null;for(const item of entities.values())restorePose(item);}
  const keys=new Set([id]);
  for(let count=0;count<world.entities.length;count++){
    const before=keys.size;
    for(const item of world.entities)if(keys.has(item.parentId))keys.add(item.id);
    if(keys.size===before)break;
  }
  const members=[...keys].map(key=>entities.get(key));
  if(members.some(item=>!item||item.userData.entity.locked||
    (item.isPoints&&item.userData.entity.geometry.vertexFrame!=='entity')))throw Error('The assembly contains an immovable member.');
  poseHandle.position.copy(mesh.position);
  poseHandle.quaternion.copy(mesh.quaternion);
  posePreview={id,members,origin:poseHandle.position.clone(),orientation:poseHandle.quaternion.clone()};
  gizmo.setMode(mode);
  gizmo.setTranslationSnap(mode==='translate'&&snap?snap:null);
  gizmo.setRotationSnap(mode==='rotate'&&snap?T.MathUtils.degToRad(snap):null);
  gizmo.attach(poseHandle);
  status('Drag a gizmo axis to preview the assembly pose');
}
gizmo.addEventListener('objectChange',()=>{
  if(!posePreview)return;
  const rotation=poseHandle.quaternion.clone().multiply(posePreview.orientation.clone().invert());
  for(const mesh of posePreview.members){
    restorePose(mesh);
    mesh.position.sub(posePreview.origin).applyQuaternion(rotation).add(poseHandle.position);
    mesh.quaternion.premultiply(rotation);
  }
});
gizmo.addEventListener('mouseUp',()=>{
  if(!posePreview)return;
  const {x,y,z,w}=poseHandle.quaternion;
  const edit={setAssemblyPoses:[{id:posePreview.id,position:poseHandle.position.toArray(),orientation:[w,x,y,z]}]};
  queueMicrotask(()=>{stopGizmo();run(()=>reviewEdit(edit));});
});
async function refresh() { present((await api('world')).world); }
function play(result) {
  const frames=result.temporalStates;
  if(!frames?.length)return;
  dispose(overlays);
  const id=selected||world.entities.find(e=>e.kind==='pendulum')?.id||world.entities.find(e=>!e.isStatic)?.id;
  const points=frames.flatMap(f=>f.entities.filter(e=>e.id===id).map(e=>new T.Vector3(...e.position)));
  if(points.length>1)overlays.add(new T.Line(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color:0x54f4e6})));
  playback={frames,time:0,index:0,paused:false,model:result};
  status('Solver playback · cyan: simulated trajectory');
}
function applyPlayback(dt) {
  if(!playback)return;
  const {frames}=playback;
  if(!playback.paused)playback.time=Math.min(frames.at(-1).t,playback.time+dt);
  while(playback.index<frames.length-1 && frames[playback.index+1].t<=playback.time)playback.index++;
  const a=frames[playback.index], b=frames[Math.min(playback.index+1,frames.length-1)];
  const alpha=b.t>a.t?(playback.time-a.t)/(b.t-a.t):0;
  a.entities.forEach((e,i)=>{
    const mesh=entities.get(e.id);if(!mesh)return;
    mesh.position.fromArray(e.position).lerp(new T.Vector3(...b.entities[i].position),alpha);
    orient(mesh,e.orientation);
    const next=b.entities[i].orientation;
    if(next)mesh.quaternion.slerp(nextOrientation.set(next[1],next[2],next[3],next[0]),alpha);
  });
  if(panel==='inspect')updateReading();
}
function node(tag,text='') {const el=document.createElement(tag);el.textContent=text;return el;}
function action(label,callback,parent=$('actions')) {
  const button=node('button',label);button.type='button';button.onclick=callback;parent.append(button);return button;
}
function field(label,id,value='',type='text') {
  const wrap=node('label',label), el=node('input');el.id=id;el.value=value;el.type=type;
  wrap.append(el);$('actions').append(wrap);return el;
}
function row() {const el=node('div');el.className='row';$('actions').append(el);return el;}
function report(text) { $('result').textContent=text; }
function describeDiagnostics(diagnostics={}) {
  const labels={reflectedInertiaKgM2:['Reflected inertia','kg·m²'],finalCurrentA:['Final current','A'],
    finalInputSpeedRadS:['Final input speed','rad/s'],jointCount:['Joints',''],model:['Model','']};
  return Object.entries(diagnostics).filter(([,value])=>typeof value==='number'||typeof value==='string').map(([key,value])=>{
    const [label,unit]=labels[key]||[key,''];
    return `${label}  ${typeof value==='number'?Number(value.toPrecision(5)):value} ${unit}`.trimEnd();
  }).join('\n');
}
function focusPlayback() {
  if(!playback)return;
  const bounds=new T.Box3();
  for(const entry of playback.frames[0].entities){
    const mesh=entities.get(entry.id);
    if(mesh)bounds.expandByObject(mesh);
  }
  if(bounds.isEmpty())return;
  const center=bounds.getCenter(new T.Vector3()), size=bounds.getSize(new T.Vector3());
  camera.position.copy(center).add(new T.Vector3(.35,Math.max(.55,size.y*.6),Math.max(1.15,size.x*1.75)));
  camera.lookAt(center);
}
function showPlan(plan, onApplied) {
  $('result').replaceChildren(node('p',plan.summary));
  for(const note of [...plan.assumptions||[],...plan.missingEvidence||[]])$('result').append(node('p',note));
  if(!plan.commands.length)return;
  const details=node('details');
  details.append(node('summary','Review exact commands'),node('pre',JSON.stringify(plan.commands,null,2)));
  $('result').append(details);
  action('Apply reviewed plan',()=>run(async()=>{
    const response=await api('execute',plan);
    await refresh();
    const failure=response.results.find(result=>result.status!=='succeeded');
    const solved=response.results.find(result=>result.result?.temporalStates);
    executionFeedback=response.results.map(item=>JSON.stringify({
      action:item.action,status:item.status,error:item.error,diagnostics:item.result?.diagnostics,
      changes:item.result?.changes,createdEntityIds:item.result?.createdEntityIds,limitations:item.result?.limitations,
      nodeVoltages:item.result?.nodeVoltages,screenHits:item.result?.screenHits
    })).join('\n').slice(0,4000);
    if(solved)play(solved.result);
    status(failure?'Plan reported an error':'Plan applied to shared world');
    report(failure?.error||response.summary);
    const graph=response.results.find(item=>item.result?.result?.schema==='rdbg.science-run.v1');
    if(graph)renderScienceReport($('result'),graph.result.result);
    for(const {result} of response.results){
      if(!result)continue;
      const created=result.createdEntityIds?.filter(id=>entities.has(id));
      if(created?.length)action('Focus constructed apparatus',()=>{focusEntity(created[0]);renderPanel('assembly');},$('result'));
      if(result.rays?.length){
        dispose(overlays);
        for(const ray of result.rays)overlays.add(new T.Line(new T.BufferGeometry().setFromPoints(
          ray.pointsXY.map(([x,y])=>new T.Vector3(x,1.05+y,0))),new T.LineBasicMaterial({color:0xff6651})));
      }
      const readings=result.nodeVoltages||result.screenHits||result.samples||('value' in result?result:null);
      if(readings){
        const detail=node('details');detail.open=true;
        detail.append(node('summary',result.nodeVoltages?'Node voltages (V)':result.screenHits?'Screen readings (m)':'Instrument readings'),
          node('pre',JSON.stringify(Array.isArray(readings)?readings.slice(0,30):readings,null,2)));
        $('result').append(detail);
      }
    }
    if(!failure && onApplied)onApplied();
  }),$('result'));
}
function numbers(array) {return array.map(n=>Number(n.toFixed(3))).join(', ');}
function focusEntity(id) {
  const item=entities.get(id);if(!item)return;
  selected=id;
  const group=new Set([id]), bounds=new T.Box3().setFromObject(item);
  for(let count=0;count<world.entities.length;count++){
    const before=group.size;
    for(const entry of world.entities)if(group.has(entry.parentId)&&!group.has(entry.id)&&entities.has(entry.id)){
      group.add(entry.id);bounds.expandByObject(entities.get(entry.id));
    }
    if(before===group.size)break;
  }
  const center=bounds.getCenter(new T.Vector3()), radius=bounds.getSize(new T.Vector3()).length();
  camera.position.copy(center).addScaledVector(new T.Vector3(.55,.38,1),Math.max(1,Math.min(24,radius*1.4)));
  camera.lookAt(center);
}
function updateReading() {
  const mesh=entities.get(selected);if(!mesh)return;
  const e=mesh.userData.entity, sample=playback?.frames[playback.index]?.entities.find(item=>item.id===selected);
  const parts=[e.name,`Position  (${numbers(mesh.position.toArray())}) m`,`Mass  ${e.dynamics.mass.value??'Unknown'}${e.dynamics.mass.value==null?'':' kg'}`];
  if(sample){
    parts.push(`t = ${playback.frames[playback.index].t.toFixed(2)} s`);
    if(sample.velocity)parts.push(`Velocity  (${numbers(sample.velocity)}) m/s`);
    if(sample.angularVelocity)parts.push(`Angular velocity  (${numbers(sample.angularVelocity)}) rad/s`);
    if(sample.force)parts.push(`Net force  (${numbers(sample.force)}) N`);
  }
  $('details').textContent=parts.join('\n');$('details').style.whiteSpace='pre-line';
}
async function openLab(template) {
  present((await api('world/template',{template})).world);
  if(template==='modern_lab'){camera.position.set(0,1.68,4.1);camera.lookAt(.5,1.43,0);}
  else{camera.position.set(1.7,1.65,3.3);camera.lookAt(0,1.04,0);}
  renderPanel('experiment');
  status('Loaded '+world.name);
}
function renderPanel(tab, options) {
  stopGizmo();
  panel=tab;
  panelOptions=options?{...options,auto:false}:undefined;
  if(document.pointerLockElement)document.exitPointerLock();
  $('tools').hidden=false;$('reticle').hidden=true;$('target').hidden=true;
  $('panel-title').textContent={experiment:'Experiment',inspect:'Inspect apparatus',assistant:'Research assistant',world:'World tools',build:'Construct component',studies:'Scientific studies',workflows:'Research workflows',science:'Scientific task graph',assembly:'World assembly',environment:'World conditions'}[tab];
  $('details').replaceChildren();$('actions').replaceChildren();report('');
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
  if(tab==='assembly'){
    if(options&&Object.hasOwn(options,'id'))selected=options.id||null;
    openAssembly({world,host:$('actions'),entityId:selected,api,task:run,review:reviewEdit,gizmo:startGizmo,focus:focusEntity,
      open(next){
        if(next.build){
          const origin=entities.get(next.id)?.position;
          buildPoint=origin?origin.clone().add(new T.Vector3(.45,0,0)):new T.Vector3(0,0,1);
          renderPanel('build',{parent:next.id,prototype:next.prototype});
        }else renderPanel('assembly',next);
      }});
  }else if(tab==='environment'){
    openEnvironment({host:$('actions'),world,task:run,review:reviewEdit,openStudy:op=>renderPanel('studies',op)});
  }else if(tab==='science') {
    openScienceGraph({host:$('actions'),output:$('result'),api,task:run,status,subject:()=>selected,options,
      openStudy:op=>renderPanel('studies',op),openAssistant:plan=>renderPanel('assistant',{
        science:true,prompt:'Plan a validated scientific graph. Use my draft as context and ask for missing inputs.\n'+plan,
      })});
  } else if(tab==='workflows') {
    openWorkflows({host:$('actions'),output:$('result'),api,task:run,status,preview:showPlan,options,
      openStudy:op=>renderPanel('studies',op),openPanel:renderPanel,
      openEntity(id){
        const mesh=entities.get(id);
        if(!mesh)throw Error('The linked entity is no longer in this world.');
        selected=id;
        camera.position.copy(mesh.position).add(new T.Vector3(1,1,2));
        camera.lookAt(mesh.position);renderPanel('inspect');
      }});
  } else if(tab==='studies') {
    openStudies({host:$('actions'),output:$('result'),api,task:run,status,world:()=>world,subject:()=>selected,
      initialOperation:options,openWorkflow:studyId=>renderPanel('workflows',{track:'autonomous',studyId}),
      openGraph:studyId=>renderPanel('science',{studyId}),
      preview:showPlan,openWorld:()=>renderPanel('world'),playback:play,plotPath(type,data){
        const wavePaths=type==='sim.opticalBench'?data.rays.map(ray=>ray.pointsXY.map(([x,y])=>[x,1.05+y,0])):
          [data.rows.map(row=>row.slice(1,4))];
        const color=type==='sim.opticalBench'?0xff6651:0x54f4e6;
        dispose(overlays);
        for(const path of wavePaths)if(path.length>1)overlays.add(new T.Line(
          new T.BufferGeometry().setFromPoints(path.map(point=>new T.Vector3(...point))),
          new T.LineBasicMaterial({color})));
        status('Study trajectory displayed in shared world coordinates');
      },jumpTo(id){
        const mesh=entities.get(id);
        if(!mesh){status('Linked apparatus has no visible mesh in this world');return;}
        selected=id;
        camera.position.copy(mesh.position).add(new T.Vector3(1,1,2));
        camera.lookAt(mesh.position);renderPanel('inspect');
      }});
  } else if(tab==='experiment') {
    const controls=row();
    action('World conditions',()=>renderPanel('environment'),controls);
    action('Run mechanics',()=>run(async()=>play(await command('sim.mechanics',{durationSeconds:5,stepSeconds:.01}))),controls);
    action('Play / pause',()=>{if(playback){if(playback.time>=playback.frames.at(-1).t){playback.time=0;playback.index=0;playback.paused=false;}else playback.paused=!playback.paused;}},controls);
    const gravity=field('Vertical gravity (m/s²)','gravity',world?.environment.gravity[1]??-9.80665,'number');gravity.step='any';
    action('Apply gravity',()=>run(async()=>{
      if(!Number.isFinite(gravity.valueAsNumber))throw Error('Enter a finite gravity value.');
      await command('world.setEnvironment',{gravity:[world.environment.gravity[0],gravity.valueAsNumber,world.environment.gravity[2]]});
      await refresh();status('Gravity updated in shared world');
    }),row());
    const labs=row();
    for(const [label,template] of [['Mechanics','modern_lab'],['Optical bench','optical_lab'],['Electrical bench','electrical_lab']]){
      action(label,()=>run(()=>openLab(template)),labs);
    }
    if(world?.opticalElements.length)action('Trace optical rays',()=>run(async()=>{
      const solved=await api('optics/trace',{});dispose(overlays);
      for(const r of solved.rays)overlays.add(new T.Line(new T.BufferGeometry().setFromPoints(
        r.pointsXY.map(([x,y])=>new T.Vector3(x,1.05+y,0))),new T.LineBasicMaterial({color:0xff6651})));
      report(`${solved.rays.length} solver rays · red: geometric optics`);status('Optical bench solved');
    }),row());
    for(const instrument of world?.instruments||[])action('Read '+instrument.type,()=>run(async()=>{
      const reading=await api('instruments/sample',{instrument});
      report(reading.value==null?`${reading.samples?.length??0} samples · ${reading.unit}`:`${reading.value} ${reading.unit} · ${reading.epistemic}`);
      status('Instrument sampled');
    }),row());
    for(const experiment of world?.experiments||[])action('Run '+(experiment.name||experiment.id),()=>run(async()=>{
      const result=await command('world.runExperiment',{experimentId:experiment.id});
      if(result.temporalStates){
        play(result);
        report([describeDiagnostics(result.diagnostics),...(result.limitations||[])].filter(Boolean).join('\n'));
        const cameraAction=node('div');cameraAction.className='row';$('result').append(cameraAction);
        action('Focus apparatus',focusPlayback,cameraAction);
      }
      else { report(JSON.stringify(result.nodeVoltages||result.summary||Object.fromEntries(
        Object.entries(result).filter(([,value])=>typeof value==='number'||typeof value==='string')),null,2));
        status('Experiment solved'); }
    }),row());
  } else if(tab==='inspect') {
    action('Open world assembly',()=>renderPanel('assembly'),row());
    if(!entities.has(selected))$('details').textContent='Click an apparatus in the world to inspect its physical state.';
    else {
      const e=entities.get(selected).userData.entity;updateReading();
      if(movable(e))$('actions').append(node('p','Right-click and drag the object to reposition it horizontally. In mouse-look mode, press G to grab or release.'));
      if(e.geometry.type==='box' && e.provenance?.workflowId && e.provenance.derivedFrom){
        const position=field('Proxy position x,y,z (m)','proxy-position',e.pose.position.join(','));
        const size=field('Proxy dimensions x,y,z (m)','proxy-size',e.geometry.size.join(','));
        action('Review proxy edit',()=>run(async()=>{
          const values=input=>input.value.split(',').map(value=>value.trim()?Number(value):NaN);
          const center=values(position), dimensions=values(size);
          if(center.length!==3||!center.every(Number.isFinite)||dimensions.length!==3||
            !dimensions.every(value=>Number.isFinite(value)&&value>0))throw Error('Enter three finite coordinates and three positive dimensions.');
          const {plan}=await api('plan',{edit:{upsert:{entities:[{id:e.id,pose:{position:center},
            geometry:{type:'box',size:dimensions},epistemic:'assumed',
            provenance:{...e.provenance,geometryEdited:true}}]}}});
          showPlan(plan);status('Proxy edit ready for review');
        }),row());
      }
      if(e.parentId)action('Detach from parent',()=>run(async()=>{
        const {plan}=await api('plan',{edit:{upsert:{entities:[{id:e.id,parentId:null}]}}});
        showPlan(plan);status('Hierarchy change ready for review');
      }),row());
      if(world.entities.some(item=>item.parentId===selected)) {
        const delta=field('Translate assembly by x,y,z meters','assembly-delta','0,0,0');
        action('Review translation',()=>run(async()=>{
          const {plan}=await api('plan',{edit:{translateAssemblies:[{id:e.id,deltaM:delta.value.split(',').map(Number)}]}});
          showPlan(plan);status('Translation ready for review');
        }),row());
      }
      if(playback?.frames[0].entities.some(item=>item.id===selected)){
        const input=field('Observed [time s, height m] JSON','observation-y');
        input.placeholder='[[0, 1.2], …]';
        action('Diagnose against playback',()=>run(async()=>{
          const observed=JSON.parse(input.value);
          if(!Array.isArray(observed)||observed.length<6||observed.length>5000||
            observed.some(pair=>!Array.isArray(pair)||pair.length!==2||!pair.every(Number.isFinite)))
            throw Error('Provide 6 to 5,000 finite time and height pairs.');
          const samples=playback.frames.map(frame=>[frame.t,frame.entities.find(item=>item.id===selected).position]);
          const diagnosis=await command('diagnose.discrepancy',{observed,expected:samples.map(([t,p])=>[t,p[1]])});
          const points=[];
          const ordered=[...observed].sort((a,b)=>a[0]-b[0]);let j=0;
          for(const [t,y] of ordered){
            if(t<samples[0][0]||t>samples.at(-1)[0])continue;
            while(j<samples.length-2&&samples[j+1][0]<t)j++;
            const [ta,a]=samples[j], [tb,b]=samples[j+1];
            const p=new T.Vector3(...a).lerp(new T.Vector3(...b),(t-ta)/(tb-ta||1));
            points.push(p.setY(y));
          }
          const old=overlays.getObjectByName('observation-projection');
          if(old){overlays.remove(old);old.geometry.dispose();old.material.dispose();}
          const marks=new T.Points(new T.BufferGeometry().setFromPoints(points),new T.PointsMaterial({color:0xffc879,size:.045}));
          marks.name='observation-projection';overlays.add(marks);
          status('Observation comparison complete');
          report(`${diagnosis.leadingHypothesis} · RMSE ${diagnosis.baselineRMSE.toPrecision(3)} m\n${diagnosis.ambiguous?'Competing hypotheses: '+diagnosis.competitiveHypotheses.join(', '):'Leading hypothesis only; no unique physical cause established.'}\nAmber samples are projected onto simulated X/Z; only height was supplied.\n${diagnosis.recommendedMeasurement.reason}`);
        }),row());
      }
    }
  } else if(tab==='assistant') {
    const prompt=field('Instruction','prompt',options?.prompt||'');
    prompt.placeholder='Describe the apparatus and its behavior';
    const configuration=node('details');
    configuration.open=!options?.compact;
    configuration.append(node('summary','AI connection'));
    $('actions').append(configuration);
    const provider=node('select');
    const providerLabel=node('label','Model provider');providerLabel.append(provider);configuration.append(providerLabel);
    for(const [value,label] of [['ollama','Ollama · local'],['openai','OpenAI · hosted']]){
      const option=node('option',label);option.value=value;provider.append(option);
    }
    provider.value=providerSettings.provider;
    const endpoint=field('Local Ollama address','provider-endpoint',providerSettings.endpoint);
    const key=field('OpenAI key (optional if configured on server)','provider-key','','password');
    key.autocomplete='off';
    const model=field('Model ID','provider-model',providerSettings.models[provider.value]||'');
    configuration.append(endpoint.parentElement,key.parentElement,model.parentElement);
    const list=node('datalist');list.id='provider-models';model.setAttribute('list',list.id);configuration.append(list);
    const allow=node('input');allow.type='checkbox';allow.id='provider-authorize';
    const consent=node('label','Allow this hosted request to send scene context and use API credits ');
    consent.append(allow);configuration.append(consent);
    const syncProvider=()=>{
      providerSettings.provider=provider.value;
      endpoint.parentElement.hidden=provider.value!=='ollama';
      key.parentElement.hidden=consent.hidden=provider.value!=='openai';
      model.value=providerSettings.models[provider.value]||'';
      list.replaceChildren();
      allow.checked=false;
    };
    provider.onchange=syncProvider;syncProvider();
    const settings=()=>{
      providerSettings.endpoint=endpoint.value.trim();
      providerSettings.models[provider.value]=model.value.trim();
      return {model:model.value.trim(),...(provider.value==='ollama'?{endpoint:endpoint.value.trim()}:{apiKey:key.value.trim()})};
    };
    action('Test connection',()=>run(async()=>{
      const answer=await api('providers/probe',{provider:provider.value,connection:settings()});
      list.replaceChildren(...answer.models.map(value=>{const option=node('option');option.value=value;return option;}));
      if(!answer.modelAvailable&&answer.models.length)model.value=answer.models[0];
      settings();
      status('Provider reachable');
      report(answer.models.length?`${answer.models.length} model IDs available. Selected ${model.value}.`:'No installed local models were reported.');
    }),configuration);
    const requestPlan=(feedback)=>run(async()=>{
      if(panelOptions)panelOptions.prompt=prompt.value;
      const authorizeHostedRequest=allow.checked;
      if(provider.value==='openai'&&!authorizeHostedRequest){configuration.open=true;throw Error('Authorize this hosted request before sending the scene.');}
      allow.checked=false;
      try{
        const {plan}=await api('plan',{prompt:prompt.value,provider:provider.value,connection:settings(),
          authorizeHostedRequest,feedback,incremental:options?.compact===true,
          scienceCatalog:options?.science===true,selectedIds:selected?[selected]:[]});
        status('Plan ready for review');showPlan(plan);
      }catch(error){
        const runnerFailed=error.category?.startsWith('runner');
        if(!runnerFailed)executionFeedback=error.message.slice(0,4000);
        configuration.open=true;
        if(!runnerFailed&&!planning.querySelector('[data-revise]'))revisionButton();
        throw error;
      }
    });
    const planning=row();
    const revisionButton=()=>{action('Revise from last result',()=>requestPlan(executionFeedback),planning).dataset.revise='';};
    action('Plan with model',()=>requestPlan(),planning);
    if(options?.compact)action('Continue objective from current world',()=>requestPlan(executionFeedback||undefined),planning);
    if(executionFeedback)revisionButton();
    const submit=()=>run(async()=>{
      if(!prompt.value.trim())throw Error('Enter a world or experiment instruction.');
      const result=await api('prompt',{prompt:prompt.value,selectedIds:selected?[selected]:[]});
      await refresh();
      const failed=result.results.find(c=>c.status==='failed');
      const simulation=result.results.find(c=>c.status==='succeeded'&&c.result.temporalStates);
      if(simulation)play(simulation.result);
      report(failed?.error||result.summary);if(!simulation)status(failed?'Command failed':'World updated');
    });
    const disclosure=node('details');disclosure.append(node('summary','Import a structured assembly'));
    const editor=node('textarea');editor.setAttribute('aria-label','Structured assembly JSON');
    editor.placeholder='{"upsert":{"entities":[…]}}';
    disclosure.append(editor);
    action('Validate assembly',()=>run(async()=>{
      const {plan}=await api('plan',{edit:JSON.parse(editor.value)});
      status('Assembly ready for review');showPlan(plan);
    }),disclosure);
    action('Run limited offline command',submit,disclosure);
    $('actions').append(disclosure);
    if(options?.auto)requestPlan(executionFeedback||undefined);
  } else if(tab==='build') {
    buildPart({host:$('actions'),api,task:run,review:reviewEdit,point:buildPoint.toArray(),
      parent:options?options.parent:selected,prototype:options?.prototype});
  } else {
    const tools=row();
    action('World assembly',()=>renderPanel('assembly'),tools);
    action('World conditions',()=>renderPanel('environment'),tools);
    const name=field('Saved world name or filename','filename');
    const files=row();
    action('Save',()=>run(async()=>{
      const saved=await api('worlds/save',{filename:name.value.trim()||undefined});
      name.value=saved.filename;report(saved.filename);status('Saved world');
    }),files);
    action('Open',()=>run(async()=>{
      const filename=name.value.trim();
      if(!filename)throw Error('Enter a saved world filename.');
      present((await api('worlds/load',{filename:filename.endsWith('.rdbg.json')?filename:filename+'.rdbg.json'})).world);
      status('Opened '+world.name);
    }),files);
    for(const operation of ['undo','redo'])action(operation==='undo'?'Undo':'Redo',()=>run(async()=>{
      present((await api('world/'+operation,{})).world);status('World synchronized');
    }),files);
    const input=field('Track objects in a video','video','','file');input.accept='video/*';
    const calibration=field('Calibration (m per pixel, optional)','calibration','','number');calibration.step='any';
    action('Analyze video',()=>run(async()=>{
      if(!input.files.length)throw Error('Choose a video first.');
      const scale=calibration.valueAsNumber;
      if(calibration.value && !(scale>0))throw Error('Calibration must be positive.');
      evidence=await api('reconstruct/video?load_world=0&record_study=1'+
        (selected?'&subject_id='+encodeURIComponent(selected):'')+(scale>0?'&meters_per_pixel='+scale:''),input.files[0],true);
      report(`${evidence.trajectories.length} tracks across ${evidence.frame_count} frames · ${evidence.units.position} coordinates. ${evidence.limitations.join(' ')}`);
      status('Video tracking saved to world study history');
    }),row());
    action('Download tracking data',()=>{
      if(!evidence){report('Analyze a video first.');return;}
      const link=node('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(evidence,null,2)],{type:'application/json'}));
      link.download='tracking.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    },row());
    const cloud=field('Calibrated reconstruction JSON','reconstruction-file','','file');cloud.accept='.json,application/json';
    const transform=field('Registration JSON with origin and rotation','reconstruction-transform');
    transform.placeholder='{"origin":[…],"rotation":[[…],[…],[…]]}';
    action('Review point-cloud registration',()=>run(async()=>{
      if(!cloud.files.length||cloud.files[0].size>2*1024*1024)throw Error('Choose a reconstruction JSON file under 2 MB.');
      const source=JSON.parse(await cloud.files[0].text());
      const reconstructed=source.world||source;
      const frame=reconstructed.coordinateFrame;
      if(!frame?.calibrated||frame.unit!=='m')throw Error('This workflow needs calibrated 3D positions in meters.');
      const entity=reconstructed.entities?.find(e=>e.geometry.type==='pointCloud'&&e.geometry.vertexFrame!=='entity');
      if(!entity)throw Error('The file must contain a point cloud in its original calibrated frame.');
      const {origin,rotation}=JSON.parse(transform.value);
      const entry={id:'evidence_'+crypto.randomUUID().slice(0,12),name:entity.name,
        frame:{...frame,origin,rotation,parentFrameId:'world'},points:entity.geometry.vertices,
        ...(selected?{parentId:selected}:{})};
      const {plan}=await api('plan',{edit:{registerPointClouds:[entry]}});
      status('Registration ready for review');showPlan(plan);
    }),row());
  }
}
function closePanel() {
  stopGizmo();
  panel='';keys.clear();$('tools').hidden=true;
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed','false'));
  $('reticle').hidden=!entered;
}
function setCursor(event) {
  if(document.pointerLockElement===canvas)cursor.set(0,0);
  else cursor.set(event.clientX/innerWidth*2-1,1-event.clientY/innerHeight*2);
  camera.updateMatrixWorld();ray.setFromCamera(cursor,camera);
}
function pick(event) {
  setCursor(event);
  const hit=ray.intersectObjects([...entities.values()])[0];
  if(!hit||hit.distance>=35)return null;
  const intercept=new T.Vector3();
  if(!inOpenWorld()&&campus.blockers.some(box=>ray.ray.intersectBox(box,intercept)&&intercept.distanceTo(ray.ray.origin)<hit.distance))return null;
  return hit.object;
}
function nearbyStation() {
  return inOpenWorld()?null:campus.stations.find(({point})=>Math.hypot(point.x-camera.position.x,point.z-camera.position.z)<2.45&&camera.position.y<3.4);
}
function movable(e) {
  return !e.isStatic&&!e.locked&&!world.constraints.some(c=>c.bodyA===e.id||c.bodyB===e.id);
}
function grab(mesh,mode) {
  if(!mesh||!movable(mesh.userData.entity)||busy)return;
  const origin=mesh.position.clone();
  const plane=new T.Plane(new T.Vector3(0,1,0),-origin.y);
  const anchor=ray.ray.intersectPlane(plane,new T.Vector3());
  if(!anchor)return;
  playback=null;
  drag={mesh,mode,origin,plane,offset:origin.clone().sub(anchor)};
  selected=mesh.userData.entity.id;
  status('Moving '+mesh.userData.entity.name);
}
function updateDrag() {
  const point=ray.ray.intersectPlane(drag.plane,new T.Vector3());
  if(point&&point.distanceTo(camera.position)<30)drag.mesh.position.copy(point.add(drag.offset));
}
function drop() {
  if(!drag)return;
  const {mesh,origin}=drag;
  drag=null;
  const position=mesh.position.toArray();
  if(mesh.position.distanceToSquared(origin)<1e-10){status('Exploring campus');return;}
  run(async()=>{
    try {await command('world.updateEntity',{entityId:mesh.userData.entity.id,patch:{pose:{position}}}); await refresh();status('Object moved in shared world');}
    catch(error){mesh.position.copy(origin);throw error;}
  });
}
const lockMouse=()=>{try { canvas.requestPointerLock()?.catch(()=>{}); } catch {}};
$('enter').onclick=()=>{
  entered=true;document.body.classList.add('entered');closePanel();
  camera.position.set(0,1.68,12.6);camera.lookAt(0,1.55,0);
  status('Exploring campus');lockMouse();
};
$('enter-empty').onclick=()=>run(async()=>{
  present((await api('world/template',{template:'empty_grid'})).world);
  entered=true;document.body.classList.add('entered');closePanel();
  camera.position.set(4,2.1,7);camera.lookAt(0,1,0);$('objective-text').focus();
  status('Empty world ready');
});
$('objective').onsubmit=event=>{
  event.preventDefault();
  if(!world||busy)return;
  if(!entered){entered=true;document.body.classList.add('entered');}
  renderPanel('assistant',{prompt:$('objective-text').value,compact:true,auto:true});
};
$('world-button').onclick=()=>renderPanel('world');$('close').onclick=closePanel;
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
  $('manual-tools').open=false;renderPanel(b.dataset.tab);
});
canvas.addEventListener('contextmenu',e=>{if(entered)e.preventDefault();});
let looking=null;
canvas.addEventListener('pointerdown',e=>{
  if(!entered)return;
  if(posePreview)return;
  if(panel){closePanel();return;}
  if(e.button===2){grab(pick(e),'pointer');if(drag)canvas.setPointerCapture(e.pointerId);}
  if(e.button===0){
    if(document.pointerLockElement===canvas) {
      selected=pick(e)?.userData.entity.id;
      if(selected)renderPanel('inspect');
    } else {looking={x:e.clientX,y:e.clientY,moved:false};canvas.setPointerCapture(e.pointerId);}
  }
});
canvas.addEventListener('pointermove',e=>{
  if(document.pointerLockElement===canvas||looking){
    camera.rotation.y-=e.movementX*.0022;
    camera.rotation.x=T.MathUtils.clamp(camera.rotation.x-e.movementY*.0022,-1.53,1.53);
    if(looking&&Math.hypot(looking.x-e.clientX,looking.y-e.clientY)>4)looking.moved=true;
  }
  if(drag){setCursor(e);updateDrag();}
});
canvas.addEventListener('pointerup',e=>{
  if(drag?.mode==='pointer')drop();
  if(looking&&e.button===0&&!looking.moved){
    selected=pick(e)?.userData.entity.id;
    if(selected)renderPanel('inspect');else lockMouse();
  }
  looking=null;
});
canvas.addEventListener('pointercancel',()=>{looking=null;if(drag?.mode==='pointer'){drag.mesh.position.copy(drag.origin);drag=null;}});
addEventListener('keydown',e=>{
  if(e.code==='Escape'&&panel){closePanel();return;}
  if(!entered||panel||e.target.matches?.('input,select,textarea'))return;
  if(['Space','KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','KeyF','KeyG'].includes(e.code))e.preventDefault();
  keys.add(e.code);
  if(e.repeat)return;
  if(e.code==='KeyF'){fly=!fly;jump=0;status(fly?'Free flight · Q / E altitude':'Walking · Shift to sprint');}
  if(e.code==='KeyR'){
    const station=nearbyStation();
    if(station)run(()=>openLab(station.template));
  }
  if(e.code==='KeyB'){
    setCursor({clientX:innerWidth/2,clientY:innerHeight/2});
    const point=ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),0),new T.Vector3());
    if(point&&point.distanceTo(camera.position)<=20&&(inOpenWorld()||(Math.abs(point.x)<9.5&&point.z>-9.4&&point.z<4.4))){
      buildPoint=point;renderPanel('build');
    }else status('Aim at the lab floor within 20 m to place a component');
  }
  if(e.code==='KeyG'){
    if(drag?.mode==='keyboard')drop();
    else grab(pick({clientX:innerWidth/2,clientY:innerHeight/2}),'keyboard');
  }
  if(e.code==='Space'&&!fly&&jump===0)jump=.0001;
});
addEventListener('keyup',e=>keys.delete(e.code));
addEventListener('blur',()=>{keys.clear();looking=null;});
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
const motion=new T.Vector3(), forward=new T.Vector3(), right=new T.Vector3();
function animate() {
  const dt=Math.min(.05,clock.getDelta());
  if(entered&&!panel){
    camera.getWorldDirection(forward);
    if(!fly)forward.setY(0).normalize();
    right.crossVectors(forward,camera.up).normalize();
    motion.set(0,0,0);
    motion.addScaledVector(forward,Number(keys.has('KeyW'))-Number(keys.has('KeyS')));
    motion.addScaledVector(right,Number(keys.has('KeyD'))-Number(keys.has('KeyA')));
    if(fly)motion.y+=Number(keys.has('KeyE'))-Number(keys.has('KeyQ'));
    motion.normalize().multiplyScalar((fly?10:keys.has('ShiftLeft')?6.2:3.25)*dt);
    for(const axis of ['x','z']){
      camera.position[axis]+=motion[axis];
      const {x,y,z}=camera.position;
      if(!inOpenWorld()&&campus.blockers.some(b=>x>b.min.x-.24&&x<b.max.x+.24&&z>b.min.z-.24&&z<b.max.z+.24&&y>b.min.y&&y-1.35<b.max.y))camera.position[axis]-=motion[axis];
    }
    const ground=inOpenWorld()?0:campus.elevation(camera.position.x,camera.position.z);
    if(fly)camera.position.y=T.MathUtils.clamp(camera.position.y+motion.y,ground+1,125);
    else {
      if(jump){jump+=dt;if(jump>=.65)jump=0;}
      camera.position.y=T.MathUtils.lerp(camera.position.y,ground+1.68+(jump?Math.sin(jump/.65*Math.PI)*.65:0),Math.min(1,dt*17));
    }
    if(drag?.mode==='keyboard'){setCursor({clientX:innerWidth/2,clientY:innerHeight/2});updateDrag();}
  }
  applyPlayback(dt);
  const station=entered&&!panel?nearbyStation():null;
  $('target').hidden=!station;
  if(station)$('target').textContent='R · Open '+station.name;
  for(const line of connections.children){
    const link=line.userData.link, attr=line.geometry.attributes.position;
    const a=entities.get(link.bodyA).position,b=entities.get(link.bodyB).position;
    attr.setXYZ(0,a.x,a.y,a.z);attr.setXYZ(1,b.x,b.y,b.z);attr.needsUpdate=true;
  }
  selection.visible=entities.has(selected);
  if(selection.visible)selection.setFromObject(entities.get(selected));
  renderer.render(scene,camera);
  requestAnimationFrame(animate);
}
animate();
refresh().then(()=>{$('enter').disabled=$('enter-empty').disabled=false; status('Scientific backend connected');}).catch(error=>status(error.message));
