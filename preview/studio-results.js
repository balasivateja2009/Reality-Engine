export function element(tag,text){
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  return item;
}
export function button(parent,label,action){
  const item=element('button',label);item.type='button';item.onclick=action;parent.append(item);return item;
}
export function field(parent,label,value,type='text'){
  const wrapper=element('label',label),input=element('input');
  input.type=type;input.value=value??'';
  if(type==='number')input.step='any';
  wrapper.append(input);parent.append(wrapper);return input;
}
export function fact(parent,label,value) {
  const row=element('div');row.className='fact';row.append(element('span',label),element('span',value));parent.append(row);
}
export const precise=value=>Number.isFinite(value)?Number(value.toPrecision(5)).toString():'Unknown';

export function plot(parent,rows,xlabel,series){
  if(!rows?.length||!Array.isArray(rows[0]))return;
  const drawing=element('canvas');drawing.className='plot';drawing.width=720;drawing.height=380;
  drawing.setAttribute('role','img');drawing.setAttribute('aria-label',series.map(item=>item.label).join(' and ')+' against '+xlabel);
  const ctx=drawing.getContext('2d'), x=rows.map(row=>row[0]), y=rows.flatMap(row=>series.map(item=>row[item.column]));
  const minX=Math.min(...x),maxX=Math.max(...x), minY=Math.min(...y),maxY=Math.max(...y);
  const point=(x,y)=>[70+625*(x-minX)/(maxX-minX||1),306-278*(y-minY)/(maxY-minY||1)];
  ctx.fillStyle='#121b25';ctx.fillRect(0,0,720,380);
  ctx.strokeStyle='#385062';ctx.lineWidth=1;
  for(let n=0;n<=4;n++){const height=28+69.5*n;ctx.beginPath();ctx.moveTo(70,height);ctx.lineTo(695,height);ctx.stroke();}
  ctx.fillStyle='#b9c6d3';ctx.font='20px sans-serif';
  ctx.fillText(precise(maxY),8,37);ctx.fillText(precise(minY),8,308);
  ctx.fillText(precise(minX),70,332);ctx.fillText(precise(maxX),621,332);ctx.fillText(xlabel,240,358);
  for(const item of series){
    ctx.strokeStyle=item.color;ctx.lineWidth=3;ctx.beginPath();
    rows.forEach((row,i)=>ctx[i?'lineTo':'moveTo'](...point(row[0],row[item.column])));ctx.stroke();
  }
  parent.append(drawing);
}

export function showMath(parent,figure,result,spec,edit){
  figure.replaceChildren();
  figure.hidden=!result.rows;
  if(!figure.hidden)figure.append(element('h2',result.name));
  const chart=(parent,rows,axis,series)=>{
    const section=element('section'),caption=element('p',series[0].label);
    caption.className='caption';section.append(caption);plot(section,rows,axis,series);parent.append(section);
  };
  if(result.model==='infiniteWell'){
    const pair=element('div');pair.className='plots-pair';figure.append(pair);
    chart(pair,result.rows,result.columns[0],[{label:result.columns[1],column:1,color:'#a4e0f2'}]);
    chart(pair,result.rows,result.columns[0],[{label:result.columns[2],column:2,color:'#a9e9b6'}]);
    const diagram=element('canvas');diagram.className='plot';diagram.width=580;diagram.height=190;
    diagram.setAttribute('role','img');diagram.setAttribute('aria-label','Energy levels in electron volts');
    const ctx=diagram.getContext('2d'), maximum=result.levelsEV.at(-1);
    ctx.fillStyle='#121b25';ctx.fillRect(0,0,580,190);ctx.font='16px sans-serif';
    result.levelsEV.forEach((value,i)=>{
      const y=158-value/maximum*133;
      const focus=i+1===result.state;ctx.strokeStyle=focus?'#a9e9b6':'#658297';ctx.lineWidth=focus?4:2;
      ctx.beginPath();ctx.moveTo(24,y);ctx.lineTo(395,y);ctx.stroke();
      if(focus||result.levelsEV.length<=5){ctx.fillStyle='#d9e1e9';ctx.fillText('n='+String(i+1)+' · '+precise(value)+' eV',405,y+4);}
    });
    const caption=element('p','Energy levels');caption.className='caption';
    figure.append(caption,diagram);
    fact(parent,'Selected energy',precise(result.levelsEV[result.state-1])+' eV');
  }else if(result.rows){
    chart(figure,result.rows,result.columns[0],[{label:result.columns[1],column:1,color:'#a9e9b6'}]);
    fact(parent,'Vertical axis',result.columns[1]);
  }else{
    fact(parent,'Axes',result.columns.join(' · '));
    if(result.model==='surface'){
      const values=result.points.map(point=>point[2]);
      fact(parent,'Height range',precise(Math.min(...values))+' to '+precise(Math.max(...values)));
      parent.append(element('p','Blue marks lower values and yellow marks higher values.'));
    }
  }
  if(result.scope)parent.append(element('p',result.scope));
  if(result.model==='phasePortrait'&&result.verification?.passed)fact(parent,'Numerical cross-check','Passed');
  const params=result.model==='infiniteWell'?
    [['widthNm','Well width (nm)'],['massElectron','Mass (electron masses)'],['state','Energy state']]:
    Object.keys(spec.parameters||{}).map(key=>[key,key]);
  if(!params.length)return;
  const controls=params.map(([key,label])=>[key,field(parent,label,spec[key]??spec.parameters[key],'number')]);
  button(parent,'Update view',()=>{
    const values=Object.fromEntries(controls.map(([key,input])=>[key,input.valueAsNumber]));
    edit(spec,{...(result.model==='infiniteWell'?values:{parameters:values})});
  });
}

export function showEvidenceFrame(parent,record,index){
  const frame=record.frames[index], surface=element('div');surface.className='media-frame';
  const image=element('img');image.src='data:image/jpeg;base64,'+frame.previewJpeg;image.alt='Evidence frame from '+record.name;image.draggable=false;
  image.width=frame.width;image.height=frame.height;surface.append(image);
  if(record.annotations?.frame===index){
    for(const component of record.annotations.components){
      const mark=element('div');mark.className='annotation';
      const [x,y,w,h]=component.bbox;
      Object.assign(mark.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%',pointerEvents:'none'});
      mark.append(element('span',component.name));surface.append(mark);
    }
  }
  parent.append(surface);
  return surface;
}
