function node(tag, text) {
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  return item;
}
function field(parent, label, id, value='', type='text') {
  const wrapper=node('label',label), input=node(type==='select'?'select':'input');
  input.id=id;
  if(type!=='select'){input.type=type;input.value=value;}
  if(type==='number')input.step='any';
  wrapper.append(input);parent.append(wrapper);
  return input;
}
function choices(select, list, value) {
  for(const [key,label] of list){const item=node('option',label);item.value=key;select.append(item);}
  if(value!==undefined)select.value=value;
}
function button(parent,label,fn) {
  const item=node('button',label);item.type='button';item.onclick=fn;parent.append(item);return item;
}
function group(parent,label,open=false) {
  const item=node('details');item.open=open;item.append(node('summary',label));parent.append(item);return item;
}
function vector(input, length=3) {
  const coordinates=input.value.split(',').map(value=>value.trim()?Number(value):NaN);
  if(coordinates.length!==length||!coordinates.every(Number.isFinite))throw Error('Enter '+length+' finite comma-separated values.');
  return coordinates;
}
function scalar(input) {
  if(!Number.isFinite(input.valueAsNumber))throw Error('Enter a finite numeric value for '+input.labels[0].textContent+'.');
  return input.valueAsNumber;
}
const idFor=kind=>kind+'_'+crypto.randomUUID().slice(0,12);
const bodyEntities=world=>world.entities.filter(entity=>entity.geometry.type!=='plane'&&entity.pose.frameId==='world');

export function openAssembly({world,host,entityId,open,focus,gizmo,review,task,api}) {
  const bodies=bodyEntities(world), byId=new Map(bodies.map(entity=>[entity.id,entity]));
  const search=field(host,'Find an entity','assembly-search','','search');
  const selection=field(host,'World hierarchy','assembly-entity','','select');
  selection.onchange=()=>open({id:selection.value});
  function list() {
    selection.replaceChildren();
    const term=search.value.trim().toLowerCase(), entries=[['','Choose an entity']];
    const visit=(parent,depth)=>{
      for(const item of bodies.filter(entity=>(byId.has(entity.parentId)?entity.parentId:null)===parent)){
        if(!term||`${item.name} ${item.id} ${item.geometry.type}`.toLowerCase().includes(term))
          entries.push([item.id,'  '.repeat(depth)+item.name]);
        visit(item.id,depth+1);
      }
    };
    if(bodies.length)visit(null,0);
    choices(selection,entries,entries.some(([key])=>key===entityId)?entityId:'');
  }
  search.oninput=list;list();
  const entity=byId.get(entityId);
  button(host,'Add parametric component',()=>open({build:true,id:entityId}));
  if(!entity)return;
  button(host,'Focus entity',()=>focus(entity.id));
  const descendants=new Set([entity.id]);
  for(let count=0;count<bodies.length;count++){
    const before=descendants.size;
    for(const item of bodies)if(descendants.has(item.parentId))descendants.add(item.id);
    if(before===descendants.size)break;
  }
  const pose=group(host,'Assembly pose',true);
  const position=field(pose,'Position x,y,z (m)','assembly-position',entity.pose.position.join(', '));
  const orientation=field(pose,'Quaternion w,x,y,z','assembly-orientation',entity.pose.orientation.join(', '));
  const step=field(pose,'Translation snap (m, 0 for free)','assembly-snap',.05,'number');
  const turned=field(pose,'Rotation snap (degrees, 0 for free)','assembly-angle-snap',15,'number');
  const move=button(pose,'Move with gizmo',()=>task(()=>gizmo(entity.id,'translate',scalar(step))));
  const rotate=button(pose,'Rotate with gizmo',()=>task(()=>gizmo(entity.id,'rotate',scalar(turned))));
  const numeric=button(pose,'Review assembly pose',()=>task(()=>review({setAssemblyPoses:[
    {id:entity.id,position:vector(position),orientation:vector(orientation,4)},
  ]})));
  if([...descendants].some(key=>byId.get(key).locked)) {
    move.disabled=rotate.disabled=numeric.disabled=true;
    pose.append(node('p','Unlock all assembly members before changing this pose.'));
  }
  const relation=group(host,'Membership and relationships');
  const outside=bodies.filter(item=>!descendants.has(item.id));
  const parent=field(relation,'Parent','assembly-parent','','select');
  choices(parent,[['','Root'],...outside.map(item=>[item.id,item.name])],entity.parentId||'');
  button(relation,'Review attachment',()=>task(()=>review({upsert:{entities:[{id:entity.id,parentId:parent.value||null}]}}))).disabled=entity.locked;
  const partner=field(relation,'Connect to','assembly-partner','','select');
  choices(partner,bodies.filter(item=>item.id!==entity.id).map(item=>[item.id,item.name]));
  const kind=field(relation,'Relationship type','assembly-relationship','','select');
  choices(kind,[['distance','Fixed center distance'],['spring','Linear spring'],['gearMesh','Spur mesh'],['shaft','Coaxial shaft']]);
  const stiffness=field(relation,'Spring stiffness (N/m)','assembly-stiffness',45,'number');
  const damping=field(relation,'Spring damping (N·s/m)','assembly-damping',.4,'number');
  const rest=field(relation,'Length (m), blank for current spacing','assembly-rest','','number');
  function relationshipFields(){
    stiffness.parentElement.hidden=damping.parentElement.hidden=kind.value!=='spring';
    rest.parentElement.hidden=!['spring','distance'].includes(kind.value);
  }
  kind.onchange=relationshipFields;relationshipFields();
  button(relation,'Review relationship',()=>task(()=>{
    const other=byId.get(partner.value);
    if(!other)throw Error('Choose another physical entity.');
    const length=rest.value===''?Math.hypot(...entity.pose.position.map((value,i)=>value-other.pose.position[i])):scalar(rest);
    const link={id:idFor('relation'),type:kind.value,bodyA:entity.id,bodyB:other.id};
    if(kind.value==='distance')link.length=length;
    if(kind.value==='spring')Object.assign(link,{restLength:length,stiffness:scalar(stiffness),damping:scalar(damping)});
    return review({upsert:{constraints:[link]}});
  })).disabled=bodies.length<2;
  for(const link of world.constraints.filter(item=>item.bodyA===entity.id||item.bodyB===entity.id)){
    const other=byId.get(link.bodyA===entity.id?link.bodyB:link.bodyA);
    button(relation,'Review removal of '+link.type+' to '+(other?.name||link.id),()=>task(()=>review({remove:{constraints:[link.id]}})));
  }
  if(entity.geometry.type==='pointCloud'&&entity.geometry.vertexFrame==='entity'){
    const crop=group(host,'Crop registered samples');
    const pad=(values,offset)=>values.map(value=>value+offset).join(', ');
    const low=field(crop,'Local minimum x,y,z (m)','crop-min',pad(entity.geometry.boundingBox.min,-.001));
    const high=field(crop,'Local maximum x,y,z (m)','crop-max',pad(entity.geometry.boundingBox.max,.001));
    button(crop,'Review crop',()=>task(()=>review({cropPointClouds:[{id:entity.id,boundsMin:vector(low),boundsMax:vector(high)}]}))).disabled=entity.locked;
  } else {
    const geometry=group(host,'Geometry and physical properties');
    const shape=entity.geometry;
    const dimensions=(({volumeM3,surfaceAreaM2,...editable})=>editable)(shape);
    const editor=node('textarea',JSON.stringify(dimensions,null,2));editor.setAttribute('aria-label','Shape parameters');geometry.append(editor);
    const mass=field(geometry,'Mass (kg), blank to keep current','assembly-mass','','number');
    geometry.append(node('p',`Current mass ${entity.dynamics.mass.value??'unknown'} kg · ${entity.dynamics.mass.epistemic}`));
    button(geometry,'Review geometry',()=>task(()=>review({upsert:{entities:[{id:entity.id,geometry:JSON.parse(editor.value),
      ...(mass.value===''?{}:{dynamics:{mass:scalar(mass)}})}]}}))).disabled=entity.locked;
    button(geometry,'Duplicate component',()=>open({build:true,id:entity.parentId,prototype:entity}));
  }
  const edit=group(host,'Lock or remove');
  button(edit,entity.locked?'Review unlock':'Review lock',()=>task(()=>review({upsert:{entities:[{id:entity.id,locked:!entity.locked}]}})));
  button(edit,'Review entity removal',()=>task(()=>review({remove:{entities:[entity.id]}}))).disabled=entity.locked;
  const equipment=group(host,'Apparatus instruments');
  addInstrument({host:equipment,world,entity,api,task,review});
}

export function buildPart({host,api,task,review,point,parent,prototype}) {
  const name=field(host,'Component name','component-name',prototype?prototype.name+' copy':'');
  const placement=field(host,'Base position x,y,z (m)','component-base',point.join(', '));
  const kind=field(host,'Parametric shape','component-shape','','select');
  const material=field(host,'Material','component-material','','select');
  const parameters=node('div');host.append(parameters);
  const mass=field(host,'Explicit mass (kg), optional except for movable gears','component-mass','','number');
  const fixed=field(host,'Static component','component-static','','checkbox');fixed.checked=prototype?.isStatic??true;
  const commit=button(host,'Review component',()=>task(()=>{
    const geometry={type:kind.value};
    for(const [key,input] of inputs)geometry[key]=key==='size'?vector(input):scalar(input);
    const extents={box:geometry.size?.[1]/2,sphere:geometry.radius,cylinder:geometry.height/2,
      tube:geometry.height/2,torus:geometry.minorRadius,spurGear:geometry.widthM/2};
    const xyz=vector(placement);xyz[1]+=extents[kind.value];
    return review({upsert:{entities:[{id:idFor('component'),name:name.value||kind.selectedOptions[0].textContent,
      geometry,isStatic:fixed.checked,parentId:parent||null,pose:{position:xyz},
      material:{preset:material.value},...(mass.value===''?{}:{dynamics:{mass:scalar(mass)}})}]}},'Component ready for review');
  }));
  const inputs=new Map();
  commit.disabled=true;
  api('construction/catalog').then(({shapes,materials})=>{
    if(!kind.isConnected)return;
    choices(kind,Object.entries(shapes).map(([key,spec])=>[key,spec.label]),shapes[prototype?.geometry.type]?prototype.geometry.type:'box');
    choices(material,materials.map(key=>[key,key]),materials.includes(prototype?.material.preset)?prototype.material.preset:'steel');
    function showShape(){
      parameters.replaceChildren();inputs.clear();
      const previous=prototype?.geometry.type===kind.value?prototype.geometry:{};
      const labels={size:'Size x,y,z (m)',radius:'Radius (m)',height:'Height (m)',outerRadius:'Outer radius (m)',
        innerRadius:'Inner radius (m)',majorRadius:'Major radius (m)',minorRadius:'Minor radius (m)',
        teeth:'Teeth',moduleM:'Module (m)',widthM:'Width (m)'};
      for(const [key,defaultValue] of Object.entries(shapes[kind.value].defaults)){
        const value=previous[key]??defaultValue;
        inputs.set(key,field(parameters,labels[key],'shape-'+key,Array.isArray(value)?value.join(', '):value,
          key==='size'?'text':'number'));
      }
    }
    kind.onchange=showShape;showShape();
    if(prototype?.dynamics.mass.epistemic==='measured')mass.value=prototype.dynamics.mass.value;
    commit.disabled=false;
  }).catch(error=>{if(kind.isConnected)parameters.textContent=error.message;});
}

function addInstrument({host,world,entity,task,api,review}) {
  const kind=field(host,'Instrument','assembly-instrument','','select');
  choices(kind,[['thermometer','Thermometer'],['pressure_gauge','Pressure gauge'],
    ['ruler','Ruler'],['force_sensor','Force sensor'],['accelerometer','Accelerometer'],['gyroscope','Gyroscope']]);
  const partner=field(host,'Second point for ruler','probe-second','','select');
  choices(partner,[['','Sphere diameter'],...bodyEntities(world).filter(item=>item.id!==entity.id).map(item=>[item.id,item.name])]);
  const resolution=field(host,'Reading resolution (in instrument units)','probe-resolution',.0001,'number');
  const uncertainty=field(host,'Standard uncertainty (in instrument units)','probe-uncertainty',0,'number');
  kind.onchange=()=>partner.parentElement.hidden=kind.value!=='ruler';kind.onchange();
  button(host,'Review instrument',()=>task(()=>review({upsert:{instruments:[{id:idFor('probe'),type:kind.value,
    targetEntityId:entity.id,position:entity.pose.position,resolution:scalar(resolution),uncertainty:scalar(uncertainty),
    ...(kind.value==='ruler'&&partner.value?{secondEntityId:partner.value}:{})}]}})));
  const result=node('output');host.append(result);
  for(const instrument of world.instruments.filter(item=>item.targetEntityId===entity.id)){
    button(host,'Read '+instrument.type.replaceAll('_',' '),()=>task(async()=>{
      const reply=await api('studies/run',{operation:'instruments.sample',inputs:{instrumentId:instrument.id},subjectId:entity.id});
      const data=reply.result;
      result.textContent=data.samples?`${data.samples.length} samples · ${data.unit}`:
        `${data.value??data.meanHitYM??'Unknown'} ${data.unit} · standard uncertainty ${data.uncertainty??'unknown'}`;
    }));
    button(host,'Review instrument removal',()=>task(()=>review({remove:{instruments:[instrument.id]}})));
  }
}

export function openEnvironment({host,world,task,review,openStudy}) {
  const ambient=group(host,'World conditions',true), current=world.environment;
  const values={};
  for(const [key,label] of Object.entries({gravity:'Gravity vector (m/s²)',windVelocityMS:'Wind vector (m/s)',
    electricField:'Electric field vector (V/m)',magneticField:'Magnetic field vector (T)',temperatureK:'Temperature (K)',
    pressurePa:'Pressure (Pa)',airDensityKgM3:'Air density (kg/m³)',ambientFriction:'Ambient friction coefficient'})){
    const isVector=['gravity','windVelocityMS','electricField','magneticField'].includes(key);
    values[key]=[field(ambient,label,'environment-'+key,isVector?(current[key]||[0,0,0]).join(', '):current[key].value,
      isVector?'text':'number'),isVector];
  }
  ambient.append(node('p','Mechanics uses gravity, wind, air density and enabled fields. Temperature supplies linked thermal models. Pressure is available to instruments and supported fluid models.'));
  button(ambient,'Review world conditions',()=>task(()=>review({environment:Object.fromEntries(
    Object.entries(values).map(([key,[input,isVector]])=>[key,isVector?vector(input):scalar(input)]),
  )})));
  const laws=group(host,'Model controls');
  const flags={};
  for(const [key,label] of Object.entries({nBodyGravity:'Mutual Newtonian gravity',enableBodyCollisions:'Body collisions',
    enableRotationalDynamics:'Rotational dynamics'})){
    flags[key]=field(laws,label,'law-'+key,'','checkbox');flags[key].checked=world.physicalLaws[key];
  }
  const gravity=field(laws,'Gravitational constant (m³/kg/s²)','law-G',world.physicalLaws.gravitationalConstant,'number');
  button(laws,'Review model controls',()=>task(()=>review({physicalLaws:{
    ...Object.fromEntries(Object.entries(flags).map(([key,flag])=>[key,flag.checked])),gravitationalConstant:scalar(gravity),
  }})));
  button(laws,'Assign equation to selected body',()=>openStudy('configureForce'));
  const regions=group(host,'Spatial regions');
  const region=field(regions,'Region','environment-region','','select');
  choices(region,[['','Add a region'],...world.regions.map(item=>[item.id,item.name])]);
  const name=field(regions,'Name','region-name','Fluid tank');
  const min=field(regions,'Minimum x,y,z (m)','region-min','1,0,-2');
  const max=field(regions,'Maximum x,y,z (m)','region-max','3,1.5,0');
  const density=field(regions,'Fluid density (kg/m³), optional','region-density',1000,'number');
  const viscosity=field(regions,'Dynamic viscosity (Pa·s), optional','region-viscosity',.001,'number');
  const pressure=field(regions,'Pressure (Pa), optional','region-pressure','','number');
  const localG=field(regions,'Gravity override x,y,z (m/s²), optional','region-gravity');
  region.onchange=()=>{
    const item=world.regions.find(entry=>entry.id===region.value);
    name.value=item?.name||'Fluid tank';min.value=(item?.boundsMin||[1,0,-2]).join(', ');max.value=(item?.boundsMax||[3,1.5,0]).join(', ');
    density.value=item?item.fluidDensityKgM3??'':1000;viscosity.value=item?item.fluidViscosityPaS??'':.001;
    pressure.value=item?.pressurePa??'';localG.value=item?.gravity?.join(', ')||'';
  };
  button(regions,'Review region',()=>task(()=>review({upsert:{regions:[{id:region.value||idFor('region'),name:name.value,
    boundsMin:vector(min),boundsMax:vector(max),fluidDensityKgM3:density.value===''?null:scalar(density),
    fluidViscosityPaS:viscosity.value===''?null:scalar(viscosity),pressurePa:pressure.value===''?null:scalar(pressure),
    gravity:localG.value===''?null:vector(localG)}]}})));
  button(regions,'Review region removal',()=>task(()=>{
    if(!region.value)throw Error('Choose an existing spatial region.');
    return review({remove:{regions:[region.value]}});
  }));
  button(host,'Create a comparative branch',()=>openStudy('createBranch'));
  button(host,'Compare branch trajectories',()=>openStudy('world.compareBranches'));
}
