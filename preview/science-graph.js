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

function exportResult(result) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));
  const link=node('a');
  link.href=url;
  link.download='scientific-graph-report.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function renderScienceReport(output, result, note) {
  output.replaceChildren(node('h3',result.objective||'Scientific graph'),node('p',result.status.replaceAll('_',' ')));
  if(note)output.append(node('p',note));
  if(result.outputOmitted)output.append(node('p',result.outputOmitted));
  for(const record of result.nodes) {
    const detail=node('details');
    detail.append(node('summary',`${record.id} · ${record.status.replaceAll('_',' ')}`));
    if(record.error)detail.append(node('p',record.error.message));
    if(record.reason)detail.append(node('p',record.reason));
    if(record.provenance?.evidenceIds.length)detail.append(node('p','Evidence '+record.provenance.evidenceIds.join(', ')));
    if(record.provenance?.cached)detail.append(node('p','Reused the same normalized computation from this run.'));
    for(const text of record.provenance?.assumptions||[])detail.append(node('p',text));
    if(record.verification)detail.append(node('pre',JSON.stringify(record.verification,null,2)));
    if(record.result)detail.append(node('pre',JSON.stringify(record.result,null,2)));
    output.append(detail);
  }
  output.append(node('p',result.verificationScope));
  button(output,'Download scientific report',()=>exportResult(result));
}

export function openScienceGraph({host,output,api,task,status,subject,options,openAssistant,openStudy}) {
  const label=node('label','Scientific graph JSON');
  const editor=node('textarea');editor.id='scientific-graph-plan';editor.spellcheck=false;editor.rows=10;
  const seed=options?.studyId ? [{
    id:'observed',tool:'evidence.sensor',args:{studyId:options.studyId},evidenceIds:[options.studyId],
  }] : [];
  editor.value=JSON.stringify({schema:'rdbg.science-graph.v1',objective:'',nodes:seed},null,2);
  label.append(editor);
  host.append(node('p','Build a sequence of scientific tasks using the Python tools below. A reference such as {"$ref":"observed.pairs"} feeds a prior result into a node.'),label);
  const controls=node('div');controls.className='row';host.append(controls);
  let active;
  const execute=button(controls,'Run scientific graph',()=>task(async()=>{
    const plan=JSON.parse(editor.value), requestId=crypto.randomUUID();
    active=requestId;stop.disabled=false;execute.disabled=true;
    try {
      const {result,study,saveReason}=await api('science/run',{plan,requestId,subjectId:subject()});
      status(study?'Scientific graph recorded':'Scientific graph finished');
      if(editor.isConnected)renderScienceReport(output,result,saveReason);
    } finally {
      active=undefined;stop.disabled=true;execute.disabled=false;
    }
  }));
  const stop=button(controls,'Cancel graph',async()=>{
    try {
      const response=await api('science/cancel',{requestId:active});
      status(response.cancellationRequested?'Cancelling at the next solver boundary…':'The graph is no longer running');
    } catch(error) {status(error.message);}
  });
  stop.disabled=true;
  button(controls,'Saved scientific graphs',()=>task(async()=>{
    const {world:current}=await api('world');
    if(!editor.isConnected)return;
    output.replaceChildren();
    const runs=current.investigations.filter(item=>item.operation==='scientificGraph').reverse();
    if(!runs.length)output.append(node('p','No scientific graph reports are saved in this world.'));
    for(const study of runs)button(output,study.result.objective,()=>renderScienceReport(output,study.result));
    status('Scientific graph history loaded');
  }));
  button(controls,'Plan with assistant',()=>openAssistant(editor.value));
  button(controls,'Record sensor evidence',()=>openStudy('sensor'));

  const picker=node('select');picker.id='science-graph-capability';
  picker.setAttribute('aria-label','Scientific capability');
  const catalog=node('details');catalog.open=true;catalog.append(node('summary','Scientific tool contracts'),picker);
  const toolbox=node('div'), contract=node('pre');
  catalog.append(toolbox,contract);host.append(catalog);
  Promise.all([api('science/catalog'),api('world')]).then(([{tools},{world:current}])=>{
    if(!editor.isConnected)return;
    for(const tool of tools){const option=node('option',tool.id);option.value=tool.id;picker.append(option);}
    const selected=()=>tools.find(tool=>tool.id===picker.value);
    const update=()=>{
      const tool=selected();
      contract.textContent=[tool.purpose,...tool.assumptions,tool.precondition,tool.numericalCheck,
        JSON.stringify({inputs:tool.input,outputs:tool.output},null,2)].filter(Boolean).join('\n\n');
      toolbox.replaceChildren();
      const source=node('select');
      source.setAttribute('aria-label','World source');
      if(tool.evidenceInput||tool.id==='world.readEntity'){
        const sources=tool.id==='evidence.sensor'?current.investigations.filter(item=>item.operation==='sensor' && item.result.rows?.length<=500 && item.result.rows.length>=6)
          .map(item=>[item.id,`${item.result.columns[1]} · ${item.result.rows.length} samples · ${item.id.slice(0,8)}`]):
          current.entities.filter(item=>tool.id==='world.readEntity'||(item.geometry.type==='pointCloud'&&item.provenance?.sourceDigest))
            .map(item=>[item.id,item.name]);
        for(const [id,name] of sources){const option=node('option',name);option.value=id;source.append(option);}
        if(sources.length)toolbox.append(source);
      }
      button(toolbox,'Add graph node',()=>{
        try {
          const plan=JSON.parse(editor.value);
          const ids=new Set(plan.nodes.map(item=>item.id));
          let index=1;
          while(ids.has('step'+index))index++;
          const args=Object.fromEntries(tool.input.required.map(key=>[key,null]));
          const step={id:'step'+index,tool:tool.id,args};
          if(tool.evidenceInput){args[tool.evidenceInput]=source.value;step.evidenceIds=source.value?[source.value]:[];}
          if(tool.id==='world.readEntity')args.entityId=source.value;
          plan.nodes.push(step);
          editor.value=JSON.stringify(plan,null,2);
        } catch(error) {status(error.message);}
      });
    };
    picker.onchange=update;
    update();
  }).catch(error=>{if(editor.isConnected)status(error.message);});
}
