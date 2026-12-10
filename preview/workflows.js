import {plot} from './lab-tools.js';

const tracks = {
  creation: ['Reality Creation', 'Describe a system, review its planned components and relationships, then inspect or edit the result.',
    [['Plan with the assistant','@assistant'],['Inspect or edit apparatus','@inspect'],['Run mechanics','sim.mechanics']]],
  reconstruction: ['Reality Reconstruction', 'Extract calibrated geometry or measurements from evidence. Validate metric geometry before using it in a model.',
    [['Reconstruct and register stereo','stereo'],['Track video or import a scene','@world'],['Analyze audio','audio'],['Record sensor evidence','sensor'],['Validate geometry','reconstruct.validateGeometry']], 'equipment'],
  debugger: ['Reality Debugger', 'Compare evidence against a prediction, test competing explanations and check a revised model on held-out data.',
    [['Record sensor evidence','sensor'],['Compare measured and simulated motion','diagnose.compareWorld'],['Compare paired predictions','diagnose.discrepancy']], 'modelInvestigation'],
  reverse: ['Reverse Engineering', 'Fit a candidate model to measurements, inspect identifiability and use the checked result to guide a world edit.',
    [['Record sensor evidence','sensor'],['Fit a candidate equation','math.fit'],['Inspect or edit apparatus','@inspect']], 'modelInvestigation'],
  equipment: ['Real Equipment to Virtual Lab', 'Fuse already registered static metric scans into an editable bounds proxy. For characterized spring evidence, create a functional mount, spring and load.',
    [['Reconstruct and register stereo','stereo'],['Fit and build a spring apparatus','fitSpring'],['Simulate this world','sim.mechanics']], 'equipment'],
  equation: ['Mathematical Equation Engine', 'Differentiate and evaluate equations, integrate state models, or attach a force equation to selected apparatus.',
    [['Analyze an expression','math.symbolic'],['Integrate a state model','math.ode'],['Assign a force equation','configureForce'],['Test the world model','sim.mechanics']]],
  laboratories: ['Virtual Scientific Laboratories', 'Run a world experiment or prepare a domain study. World mechanics, arranged optical elements and saved coupled experiments reuse spatial apparatus.',
    [['Open world experiment controls','@experiment'],['Run a saved coupled experiment','world.runExperiment'],['Electrical DC','sim.circuitDC'],['Optical bench','sim.opticalBench'],
     ['Thermal body','sim.thermalLumped'],['Ideal gas','sim.idealGas'],['Waves','sim.wave1D'],['Electromagnetism','sim.electromagnetism'],
     ['Fluid statics','sim.fluidStatics'],['Read an instrument','instruments.sample']]],
  laws: ['Custom Physical Laws and Environments', 'Assign a local force equation or vary world gravity. Use separate branches to compare predicted motion.',
    [['Assign a force equation','configureForce'],['Set world gravity','@experiment'],['Create a gravity branch','createBranch'],['Compare world branches','world.compareBranches']]],
  autonomous: ['Autonomous Scientific Investigation', 'Save the evidence, candidate and acceptance tolerance together. Run a bounded fit and validation protocol or have the assistant advance its next validated stage.',
    [['Record sensor evidence','sensor'],['Open research assistant','@assistant']], 'modelInvestigation'],
};

function node(tag, text) {
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  return element;
}
function button(parent, label, callback) {
  const element=node('button',label);
  element.type='button';
  element.onclick=callback;
  parent.append(element);
  return element;
}
function field(parent, label, id, type, value) {
  const wrapper=node('label',label);
  const input=node(type==='select'?'select':'input');
  input.id=id;
  if(type!=='select')input.type=type;
  if(type==='number')input.step='any';
  if(value!==undefined)input.value=value;
  wrapper.append(input);
  parent.append(wrapper);
  return input;
}
function option(select, value, label) {
  const entry=node('option',label);
  entry.value=value;
  select.append(entry);
}

function exportProject(project) {
  const link=node('a');
  const url=URL.createObjectURL(new Blob([JSON.stringify(project,null,2)],{type:'application/json'}));
  link.href=url;
  link.download=project.id+'.research.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function openWorkflows({host,output,api,task,status,preview,options,openStudy,openPanel,openEntity}) {
  const track=field(host,'Workflow','workflow-track','select');
  for(const [key,[label]] of Object.entries(tracks))option(track,key,label);
  track.value=options?.track || 'creation';
  const navigation=node('section'), dossier=node('section');
  host.append(navigation,dossier);

  function renderProject(project) {
    output.replaceChildren(node('h3',project.name),node('p',project.status),
      node('p','Workflow ID '+project.id));
    button(output,'Export workflow summary',()=>exportProject(project));
    const inputs=project.inputs;
    if(inputs.expression)output.append(node('p',inputs.expression),
      node('p','Evidence '+inputs.studyId+' · '+inputs.columns.join(', ')));
    const linked=inputs.subjectId ? [inputs.subjectId] : inputs.clouds?.map(item=>item.entityId) || [];
    for(const id of linked)button(output,'Inspect '+id,()=>task(()=>openEntity(id)));
    for(const {name,result} of project.steps) {
      const section=node('details');
      section.open=true;
      section.append(node('summary',name));
      if(result.fit) {
        section.append(node('p','Fitted parameters '+JSON.stringify(result.fit.parameters)),
          node('p','Nominal discrepancy candidates '+result.competitiveHypotheses.join(', ')));
        const unit=inputs.columns[1];
        plot({...result,columns:['Time (s)',`Observed (${unit})`,`Nominal (${unit})`,`Fitted (${unit})`]},section);
      }
      if(result.decision) {
        section.append(node('p',result.decision),
          node('p',`Holdout RMSE ${result.holdoutRMSE.toPrecision(5)} · tolerance ${result.tolerance} · ${result.unit}`),
          node('p',result.recommendedMeasurement.reason),
          node('p',`Suggested measurement time ${result.recommendedMeasurement.suggestedCoordinate.toPrecision(5)} s`));
      }
      if(result.pairwise) {
        section.append(node('p',`${result.voxelCount} occupied voxels`));
        for(const pair of result.pairwise)section.append(node('p',
          `${linked[pair.indices[0]]} ↔ ${linked[pair.indices[1]]} · ${(pair.mutualOverlapFraction*100).toFixed(1)}% overlap within tolerance`));
      }
      if(result.sizeM)section.append(node('p','Measured bounds '+result.sizeM.map(size=>size.toPrecision(4)).join(' × ')+' m'));
      for(const limit of result.limitations||[])section.append(node('p',limit));
      output.append(section);
    }
    if(project.nextStep) {
      const advance=async remaining=>{
        let current=project;
        for(let count=0;count<remaining && current.nextStep;count++) {
          const response=await api('workflows/advance',{workflowId:current.id,expectedStep:current.nextStep});
          current=response.project;
          if(track.isConnected)renderProject(current);
        }
        status(current.nextStep?'Workflow stage saved':'Workflow stages complete');
      };
      button(output,'Run next stage',()=>task(()=>advance(1)));
      if(!project.steps.length)button(output,'Run both stages',()=>task(()=>advance(2)));
      button(output,'Ask assistant to plan next stage',()=>openPanel('assistant',{
        prompt:`Plan the ${project.nextStep} stage of saved research workflow ${project.id}. Advance only this stage.`,
      }));
    } else if(project.protocol==='equipment') {
      button(output,'Review equipment placement',()=>task(async()=>{
        preview((await api('workflows/assembly',{workflowId:project.id})).plan,()=>{
          button(output,'Inspect placed proxy',()=>task(()=>openEntity('equipment_'+project.id.slice(0,8))));
        });
        status('Review measured equipment placement');
      }));
    }
  }

  async function browse(protocol, create) {
    const section=node('section');
    dossier.replaceChildren(section);
    if(!create) {
      const {projects}=await api('workflows');
      if(!section.isConnected)return;
      if(!projects.length)section.append(node('p','No saved workflows in this world.'));
      for(const project of projects)button(section,project.name,()=>{
        if(tracks[track.value][3]!==project.protocol) {
          track.value=project.protocol==='equipment'?'equipment':'autonomous';
          showTrack();
        }
        renderProject(project);
      });
      status('Saved workflows loaded');
      return;
    }
    const {world}=await api('world');
    if(!section.isConnected)return;
    const name=field(section,'Workflow name','workflow-name','text');
    let form;
    if(protocol==='modelInvestigation') {
      const sensor=field(section,'Recorded sensor evidence','workflow-study','select');
      for(const study of [...world.investigations].reverse()) {
        if(study.operation!=='sensor' || study.result.rows?.length<8)continue;
        option(sensor,study.id,`${study.result.rows.length} samples · ${study.result.columns[1]} · ${study.subjectId||'world'} · ${study.id.slice(0,8)}`);
      }
      if(options?.studyId && [...sensor.options].some(item=>item.value===options.studyId))sensor.value=options.studyId;
      if(!sensor.options.length) {
        section.append(node('p','Record a sensor study with at least eight observations first.'));
        status('Sensor observations required');
        return;
      }
      const expression=field(section,'Candidate expression in x (time in seconds)','workflow-expression','text');
      const nominal=field(section,'Nominal parameters as a JSON object','workflow-nominal','text');
      const tolerance=field(section,'Holdout RMSE tolerance in the recorded measurement unit','workflow-tolerance','number');
      form=()=>({studyId:sensor.value,expression:expression.value,nominal:JSON.parse(nominal.value),tolerance:tolerance.valueAsNumber});
    } else {
      const sources=field(section,'Registered world-frame clouds (select two to four)','workflow-clouds','select');
      sources.multiple=true;
      for(const entity of world.entities) {
        if(entity.geometry.type==='pointCloud' && entity.geometry.vertexFrame==='entity' && entity.provenance?.sourceDigest)
          option(sources,entity.id,entity.name);
      }
      if(sources.options.length<2) {
        section.append(node('p','Register at least two distinct metric scans of the same stationary equipment first.'));
        status('Registered metric evidence required');
        return;
      }
      const voxel=field(section,'Voxel size (m)','workflow-voxel','number',.01);
      const overlap=field(section,'Overlap distance for your measurement spacing (m)','workflow-overlap','number',.03);
      form=()=>({entityIds:[...sources.selectedOptions].map(item=>item.value),voxelM:voxel.valueAsNumber,
        overlapDistanceM:overlap.valueAsNumber});
    }
    button(section,'Save workflow',()=>task(async()=>{
      const {project}=await api('workflows/create',{protocol,name:name.value,...form()});
      if(section.isConnected) {
        section.remove();
        renderProject(project);
      }
      status('Workflow saved');
    }));
    status('Workflow inputs loaded');
  }

  function showTrack() {
    const [,description,actions,protocol]=tracks[track.value];
    navigation.replaceChildren(node('p',description));
    dossier.replaceChildren();
    output.replaceChildren();
    const row=node('div');row.className='row';navigation.append(row);
    for(const [label,target] of actions)button(row,label,()=>target.startsWith('@')?openPanel(target.slice(1)):openStudy(target));
    button(row,'Scientific task graph',()=>openPanel('science'));
    if(protocol)button(row,protocol==='equipment'?'New equipment workflow':'New investigation',()=>task(()=>browse(protocol,true)));
    button(row,'Saved workflows',()=>task(()=>browse(protocol,false)));
  }
  track.onchange=showTrack;
  showTrack();
  if(options?.studyId)task(()=>browse('modelInvestigation',true));
}
