const n = (key, label, value) => ({key,label,value,type:'number'});
const j = (key, label, value) => ({key,label,value:value===undefined?'':JSON.stringify(value),type:'json'});
const t = (key, label, value='') => ({key,label,value,type:'text'});
const f = (key, label, accept, type) => ({key,label,accept,type});
const netlist = [{id:'V1',type:'V',n1:'in',n2:'0',value:6},{id:'R1',type:'R',n1:'in',n2:'out',value:1000},
  {id:'R2',type:'R',n1:'out',n2:'0',value:2200},{id:'C1',type:'C',n1:'out',n2:'0',value:1e-6}];
const tools = {
  'Research and diagnosis': [
    ['diagnose.discrepancy','Reality Debugger','Compare paired observations and predictions. Competing hypotheses can fit the same evidence.',
      [j('observed','Observed [coordinate, value] pairs'),j('expected','Predicted pairs in matching units')]],
    ['diagnose.compareWorld','Investigate motion','Compare observed position against the shared world’s primary simulated body. Use seconds and meters.',
      [j('observed','Observed [time, position] pairs'),t('axis','Coordinate axis: x, y or z','y'),n('durationSeconds','Duration (s)',3),n('stepSeconds','Step (s)',.01)]],
    ['math.fit','Reverse-engineer a parameter','Fit your candidate expression, with x as the independent variable. The fit reports held-out error and local identifiability.',
      [t('expression','Model expression','gain*x + offset'),j('pairs','Measured [x, y] pairs'),j('initial','Initial parameter guesses',{gain:1,offset:0})]],
    ['investigateModel','Run a model investigation','Rank discrepancies against the nominal model, fit the candidate to the observations and check held-out error.',
      [t('expression','Model expression','gain*x + offset'),j('pairs','Measured [x, y] pairs'),j('nominal','Nominal parameter values',{gain:1,offset:0})]],
    ['fitSpring','Convert real spring apparatus','Fit measured tensile force versus extension. A reviewed conversion creates an editable mount, load and spring with links to the measured fit.',
      [j('rows','Measured [extension m, force N] pairs'),n('massKg','Measured load mass (kg)',null),n('restLengthM','Unloaded spring length (m)',null),j('anchorM','Mount position (world meters)',[2,1.5,1])]],
    ['world.compareBranches','Compare saved branches','Match trajectories under different physical conditions.',
      [n('durationSeconds','Duration (s)',3),n('stepSeconds','Step (s)',.01)]],
    ['createBranch','Create a gravity branch','Take a comparative snapshot with a different vertical gravity.',
      [t('name','Branch name'),n('gY','Vertical gravity (m/s²)',-1.62)]],
  ],
  'Evidence and reconstruction': [
    ['stereo','Reconstruct rectified stereo','Use images already rectified at their current resolution. Calibrate in pixels and meters. Use a rigid transform to place the resulting points.',
      [f('left','Left image','image/png,image/jpeg,image/webp','image'),f('right','Right image','image/png,image/jpeg,image/webp','image'),
        n('fx','Focal length fx (pixels)',null),n('fy','Focal length fy (pixels)',null),
        n('cx','Principal point cx (pixels)',null),n('cy','Principal point cy (pixels)',null),
        n('baselineMeters','Camera baseline (m)',null),n('maxDisparity','Maximum disparity (pixels)',32),n('stride','Sample stride (pixels)',8)]],
    ['audio','Analyze audio evidence','Measure the spectrum and dominant frequencies of a 16-bit PCM WAV recording. Requires separate calibration for physical amplitude.',
      [f('wav','PCM WAV recording','.wav,audio/wav','audio')]],
    ['sensor','Inspect sensor evidence','Analyze samples in their declared units. Use strictly increasing timestamps in seconds.',
      [j('rows','Sensor [time, reading] pairs'),t('unit','Sensor unit','m/s²')]],
    ['reconstruct.validateGeometry','Validate metric geometry','Compare calibrated point sets in a common coordinate frame and unit.',
      [j('reconstructedPoints','Reconstructed points [[x,y,z], …]'),j('referencePoints','Reference points [[x,y,z], …]'),
        t('unit','Common calibrated unit','m'),n('instrumentStdUncertainty','Instrument standard uncertainty (same unit)',0)]],
  ],
  'Equation engine': [
    ['math.symbolic','Analyze an equation','Evaluate a supported expression and differentiate it symbolically.',
      [t('expression','Expression','x**3 - 2*x'),t('variable','Variable','x'),j('at','Optional evaluation coordinates',{x:2})]],
    ['math.ode','Integrate an ODE system','Write derivatives in terms of t and y0, y1, … using the same state order as the initial conditions.',
      [j('rhs','Derivative expressions',['y1','-4*y0']),j('initial','Initial states',[1,0]),j('tSpan','Time interval (s)',[0,4]),n('samples','Output samples',101)]],
    ['configureForce','Assign a hypothetical force','Select an apparatus first. Expressions use t, x, y, z, vx, vy, vz, m and r. Saving changes the entity’s force law.',
      [t('fx','World X force (N)','-2*x'),t('fy','World Y force (N)','0'),t('fz','World Z force (N)','0')]],
  ],
  'Scientific laboratories': [
    ['sim.mechanics','Mechanics in this world','Run deterministic mechanics against the current shared entities, constraints and environment.',
      [n('durationSeconds','Duration (s)',3),n('stepSeconds','Time step (s)',.01)]],
    ['sim.circuitDC','Electrical DC','Solve node voltages and current balance. Use a JSON list of components with type, id, n1, n2 and value. Node 0 is ground.',
      [j('components','Circuit netlist',netlist)]],
    ['sim.circuitAC','Electrical AC sweep','Compute node response at the specified frequencies with the shared circuit solver.',
      [j('components','Circuit netlist',netlist),j('frequenciesHz','Frequencies (Hz)',[10,50,100,300,1000])]],
    ['sim.circuitTransient','Electrical transient','Solve sampled capacitor and inductor response to a source.',
      [j('components','Circuit netlist',netlist),n('durationSeconds','Duration (s)',.01),n('stepSeconds','Time step (s)',.0001)]],
    ['sim.opticalBench','Optical bench','Trace rays through the current world’s source, lenses and screens, or supply your own optical element list.',
      [j('elements','Optional optical elements; leave blank to use the world'),j('rayFanAnglesDeg','Ray fan angles (degrees)',[-4,0,4])]],
    ['sim.optics','Optical interface','Compute refraction, reflection and total internal reflection at a planar interface.',
      [n('n1','Incident refractive index',1.5),n('n2','Second refractive index',1),n('incidentAngleDeg','Incident angle (degrees)',45)]],
    ['sim.thermalLumped','Thermal lumped body','Integrate convection and radiation for a body with spatially uniform internal temperature.',
      [n('massKg','Mass (kg)',1),n('specificHeat','Specific heat (J/kg·K)',900),n('initialTempK','Initial temperature (K)',320),
        n('ambientTempK','Ambient temperature (K)',295),n('areaM2','Area (m²)',.1),n('convectionH','Convection coefficient (W/m²·K)',10),n('durationSeconds','Duration (s)',50)]],
    ['sim.heat1D','Heat conduction','Solve a one-dimensional bar with specified endpoint temperatures and initial spatial samples.',
      [n('lengthMeters','Bar length (m)',1),n('diffusivity','Thermal diffusivity (m²/s)',.0001),n('durationSeconds','Duration (s)',45),
        j('initialTempK','Initial spatial temperatures (K)',[295,295,295,295,295,295,295]),
        n('leftTempK','Left boundary (K)',330),n('rightTempK','Right boundary (K)',295),n('steps','Steps',100)]],
    ['sim.idealGas','Ideal gas state','Leave one state variable blank. The ideal gas model solves the missing variable.',
      [n('pressurePa','Pressure (Pa)',null),n('volumeM3','Volume (m³)',.025),n('moles','Amount (mol)',1),n('temperatureK','Temperature (K)',298)]],
    ['sim.wave1D','One-dimensional waves','Simulate an ideal fixed-end string. The solver rejects steps that violate the CFL stability condition.',
      [n('lengthMeters','String length (m)',1),n('waveSpeed','Wave speed (m/s)',2),n('durationSeconds','Duration (s)',1),
        j('initialDisplacement','Initial spatial displacement (m)',[0,.01,.03,.05,.03,.01,0]),n('steps','Steps',120)]],
    ['sim.electromagnetism','Charged particle in fields','Integrate Lorentz motion in uniform externally imposed electric and magnetic fields.',
      [n('chargeC','Charge (C)',.01),n('massKg','Mass (kg)',.02),j('pos0','Initial position (m)',[0,1,0]),
        j('vel0','Initial velocity (m/s)',[1,0,0]),j('E','Electric field (V/m)',[0,0,0]),
        j('B','Magnetic field (T)',[0,1,0]),n('durationSeconds','Duration (s)',4)]],
    ['sim.fluidStatics','Fluid pressure and buoyancy','Compute hydrostatic pressure and buoyancy. This model does not calculate flow.',
      [n('fluidDensityKgM3','Fluid density (kg/m³)',1000),n('depthM','Depth (m)',2),n('submergedVolumeM3','Submerged volume (m³)',.01),
        n('objectMassKg','Object mass (kg)',8),n('surfacePressurePa','Surface pressure (Pa)',101325)]],
    ['world.runExperiment','Run a saved coupled experiment','Execute a named experiment already configured in this world, including the supported motor and mechanical drive coupling.',
      [{key:'experimentId',label:'World experiment',type:'experiments'}]],
    ['electrothermal','Coupled electrothermal resistor','Joule heating changes temperature, which changes resistance and current. Uses world ambient temperature and, if linked, the selected apparatus mass and specific heat.',
      [n('voltageV','Supply voltage (V)',12),n('resistanceOhm','Reference resistance (Ω)',8),n('temperatureCoefficient','Resistance coefficient (1/K)',.004),
        n('referenceTempK','Reference temperature (K)',293.15),n('initialTempK','Initial temperature (K)',293.15),n('heatLossWPerK','Heat loss (W/K)',.3),
        n('massKg','Mass without a selected body (kg)',.1),n('specificHeat','Specific heat without a selected body (J/kg·K)',450),n('durationSeconds','Duration (s)',60)]],
    ['instruments.sample','Read a world instrument','Read a configured instrument from the shared world. Motion instruments may require a mechanics run first.',
      [{key:'instrumentId',label:'World instrument',type:'instruments'}]],
  ],
};

function node(tag,text) {
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  return element;
}
function download(value,filename,type='application/json') {
  const url=URL.createObjectURL(new Blob([typeof value==='string'?value:JSON.stringify(value,null,2)],{type}));
  const a=node('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),500);
}
function encode(bytes) {
  let text='';
  for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(text);
}
async function gray(file) {
  if(!file||file.size>8*1024*1024)throw Error('Choose a local image no larger than 8 MB.');
  const image=await createImageBitmap(file);
  try {
    const {width,height}=image;
    if(width>800||height>600||width<12||height<8)throw Error('Use 12–800 × 8–600 pixel images with matching calibration. Images are not resized.');
    const canvas=node('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
    const rgba=ctx.getImageData(0,0,width,height).data, bytes=new Uint8Array(width*height);
    for(let i=0;i<bytes.length;i++)bytes[i]=Math.round(.2126*rgba[4*i]+.7152*rgba[4*i+1]+.0722*rgba[4*i+2]);
    return {width,height,bytes:encode(bytes)};
  } finally {image.close();}
}
export function plot(result, container) {
  const rows=result.rows || result.trajectory || (result.frames?.at(-1)?.temperatureK??result.frames?.at(-1)?.displacement)?.map((v,i)=>[result.xMeters[i],v]);
  if(!Array.isArray(rows)||rows.length<2||!Array.isArray(rows[0])||rows[0].length<2) return;
  const points=rows.filter(row=>Number.isFinite(row[0])&&Number.isFinite(row[1]));
  if(points.length<2)return;
  const canvas=node('canvas');canvas.width=580;canvas.height=204;canvas.className='study-plot';
  const comparison=result.fit || result.columns?.[1]==='measured_N';
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label',comparison?'Observed and modeled measurements by coordinate':'Scientific samples by coordinate');
  const columns=comparison?[1,2,...(result.fit?[3]:[])]:[1];
  const x=points.map(p=>p[0]), y=points.flatMap(p=>columns.map(column=>p[column]).filter(Number.isFinite));
  const xmin=Math.min(...x), xmax=Math.max(...x), ymin=Math.min(...y), ymax=Math.max(...y);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#10211f';ctx.fillRect(0,0,580,204);
  ctx.strokeStyle='#688478';ctx.beginPath();ctx.moveTo(66,13);ctx.lineTo(66,154);ctx.lineTo(566,154);ctx.stroke();
  const colors=['#9ce8be','#ffd17c','#9abdfb'];
  for(const [index,column] of columns.entries()){
    ctx.strokeStyle=colors[index];ctx.lineWidth=2;ctx.beginPath();
    points.forEach((row,i)=>{const fn=i?'lineTo':'moveTo';ctx[fn](66+500*(row[0]-xmin)/(xmax-xmin||1),154-138*(row[column]-ymin)/(ymax-ymin||1));});
    ctx.stroke();
  }
  ctx.fillStyle='#c5dacd';ctx.font='14px sans-serif';
  ctx.fillText(Number(ymax.toPrecision(3)),4,20);ctx.fillText(Number(ymin.toPrecision(3)),4,154);
  ctx.fillText(Number(xmin.toPrecision(3)),66,176);ctx.fillText(Number(xmax.toPrecision(3)),510,176);
  ctx.fillText((result.columns||['Position','Profile'])[0],66,196);
  container.append(canvas);
  if(comparison){
    const legend=node('p');
    for(const [index,column] of columns.entries()){
      const item=node('span','● '+result.columns[column]+'  ');item.style.color=colors[index];legend.append(item);
    }
    container.append(legend);
  }
}

export function openStudies({host,output,api,task,status,world,subject,preview,openWorld,playback,plotPath,jumpTo,initialOperation,openWorkflow,openGraph}) {
  const choices=node('select');choices.id='study-operation';choices.setAttribute('aria-label','Scientific operation');
  const entries=new Map();
  const title=op=>entries.get(op)?.[1] || (op==='videoTracking'?'Video motion tracking':op);
  for(const [group,items] of Object.entries(tools)){
    const optgroup=node('optgroup');optgroup.label=group;
    for(const item of items){
      const option=node('option',item[1]);option.value=item[0];optgroup.append(option);entries.set(item[0],item);
    }
    choices.append(optgroup);
  }
  const bar=node('div');bar.className='row';
  const inputs=node('section'), description=node('p'), form=node('details');
  form.open=true;form.append(node('summary','Study inputs'),inputs);
  function action(label,callback,parent){
    const b=node('button',label);b.type='button';b.onclick=callback;parent.append(b);return b;
  }
  function render(run) {
    const datum=run.study, result=run.result||datum.result;
    output.replaceChildren(node('h3',title(datum.operation)));
    if(datum.subjectId)output.append(node('p','Linked entity '+datum.subjectId));
    if(datum.operation==='sensor' && result.rows?.length>=8 && openWorkflow)
      action('Investigate these observations',()=>openWorkflow(datum.id),output);
    if(datum.operation==='sensor' && result.rows?.length>=6 && result.rows.length<=500 && openGraph)
      action('Use observations in a scientific graph',()=>openGraph(datum.id),output);
    const summary=node('dl');summary.className='study-values';
    for(const [key,value] of Object.entries(result)){
      if(typeof value==='number'||typeof value==='string'||typeof value==='boolean'){
        summary.append(node('dt',key.replace(/([a-z])([A-Z])/g,'$1 $2')),node('dd',typeof value==='number'?Number(value.toPrecision(7)):value));
      }
    }
    output.append(summary);plot(result,output);
    for(const limit of result.limitations||[])output.append(node('p',limit));
    for(const item of result.hypotheses?.slice(0,3)||[])output.append(node('p',item.label+' · '+item.interpretation));
    if(result.fit)output.append(node('p','Fitted '+JSON.stringify(result.fit.parameters)+' · held-out RMSE '+Number(result.fit.holdoutRMSE.toPrecision(5))));
    if(result.recommendedMeasurement?.reason)output.append(node('p',result.recommendedMeasurement.reason));
    const controls=node('div');controls.className='row';output.append(controls);
    action('Export run JSON',()=>download(run,'study-'+datum.id.slice(0,8)+'.json'),controls);
    if(result.columns&&result.rows)action('Export CSV',()=>{
      const csv=[result.columns,...result.rows].map(row=>row.map(value=>'"'+String(value??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
      download(csv,'study-'+datum.id.slice(0,8)+'.csv','text/csv');
    },controls);
    if(Array.isArray(result.temporalStates))action('Play in world',()=>playback(result),controls);
    if((datum.operation==='sim.electromagnetism'&&result.rows?.length>1)||
       (datum.operation==='sim.opticalBench'&&result.rays?.length)){
      action('Show path in world',()=>plotPath(datum.operation,result),controls);
    }
    if(datum.subjectId)action('Focus linked apparatus',()=>jumpTo(datum.subjectId),controls);
    if(['fitSpring','stereo'].includes(datum.operation)){
      let transform;
      if(datum.operation==='stereo'){
        const label=node('label','Camera-to-world registration JSON');
        transform=node('textarea');transform.placeholder='{"origin":[…],"rotation":[[…],[…],[…]]}';
        label.append(transform);output.append(label);
      }
      action('Review editable assembly',()=>task(async()=>{
        const data=await api('studies/assembly',{studyId:datum.id,...(transform?{transform:JSON.parse(transform.value)}:{})});
        status('Assembly ready for review');preview(data.plan);
      }),output);
    }
    const details=node('details');details.append(node('summary','Scientific output'),node('pre',JSON.stringify(result,null,2).slice(0,25000)));
    output.append(details);
  }
  action('Video tracking',openWorld,bar);
  action('World study history',()=>task(async()=>{
    const data=await api('world');output.replaceChildren(node('h3','Recent studies in this world'));
    const saved=data.world.investigations||[];
    if(!saved.length)output.append(node('p','Run an analysis to record it with this world.'));
    for(const study of [...saved].reverse()){
      const line=node('div');line.className='row';
      action(title(study.operation),()=>render({study}),line);output.append(line);
    }
    status('World study history loaded');
  }),bar);
  action('Run study',()=>task(async()=>{
    const id=choices.value, entry=entries.get(id);
    const params={};
    for(const def of entry[3]){
      const input=inputs.querySelector('[name="'+def.key+'"]');
      if(def.type==='image')params[def.key]=await gray(input.files[0]);
      else if(def.type==='audio'){
        const file=input.files[0];
        if(!file||file.size>4*1024*1024)throw Error('Choose a 16-bit PCM WAV file under 4 MB.');
        params[def.key]=encode(new Uint8Array(await file.arrayBuffer()));
      } else if(input.value.trim()){
        params[def.key]=def.type==='number'?input.valueAsNumber:def.type==='json'?JSON.parse(input.value):input.value;
      }
    }
    if(id==='stereo'){
      const {left,right,fx,fy,cx,cy,baselineMeters}=params;
      if(left.width!==right.width||left.height!==right.height)throw Error('Stereo images must have matching dimensions.');
      Object.assign(params,{left:left.bytes,right:right.bytes,width:left.width,height:left.height,
        calibration:{schema:'rdbg.rectified-stereo.v1',rectified:true,fx,fy,cx,cy,baselineMeters}});
    }
    if(id==='reconstruct.validateGeometry')params.calibrated=true;
    const run=await api('studies/run',{operation:id,inputs:params,subjectId:subject()||null});
    form.open=false;status('Study recorded in shared world');render(run);
  }),bar);
  function showFields() {
    const entry=entries.get(choices.value);description.textContent=entry[2];form.open=true;inputs.replaceChildren();output.replaceChildren();
    for(const def of entry[3]){
      const label=node('label',def.label);
      let input;
      if(['instruments','experiments'].includes(def.type)){
        input=node('select');
        const list=world()?.[def.type]||[];
        for(const item of list){const option=node('option',item.name||item.id);option.value=item.id;input.append(option);}
        if(!list.length){const option=node('option','None in this world');option.value='';input.append(option);}
      }else{
        input=node(def.type==='json'?'textarea':'input');
        if(def.type==='number'){input.type='number';input.step='any';}
        if(def.accept){input.type='file';input.accept=def.accept;}
        if(def.type==='json')input.rows=2;
        if(def.value!=null)input.value=def.value;
      }
      input.name=def.key;label.append(input);inputs.append(label);
    }
  }
  choices.onchange=showFields;
  if(entries.has(initialOperation))choices.value=initialOperation;
  host.append(choices,description,form,bar);
  showFields();
}
