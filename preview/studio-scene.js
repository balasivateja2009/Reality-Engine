import * as T from 'three';
import {OrbitControls} from './OrbitControls.js';

function formatQuaternion(values) {
  return new T.Quaternion(values[1],values[2],values[3],values[0]);
}
function geometry(body) {
  const g=body.geometry;
  if(g.type==='plane'){
    const normal=new T.Vector3(...(g.normal||[0,1,0])).normalize();
    const orientation=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),normal);
    return new T.PlaneGeometry(128,128).applyQuaternion(orientation).translate(...normal.multiplyScalar(g.offset||0).toArray());
  }
  if(g.type==='cone')return new T.ConeGeometry(g.radius,g.height,32);
  if(g.type==='box')return new T.BoxGeometry(...g.size);
  if(g.type==='sphere')return new T.SphereGeometry(g.radius,32,20);
  if(g.type==='cylinder'){
    const shape=new T.CylinderGeometry(g.radius,g.radius,g.height,32);
    if(body.kind==='optical')shape.rotateZ(Math.PI/2);
    return shape;
  }
  if(g.type==='torus')return new T.TorusGeometry(g.majorRadius,g.minorRadius,14,48).rotateX(-Math.PI/2);
  if(g.type==='spurGear'){
    const shape=new T.Shape(), pitch=g.moduleM*g.teeth/2;
    for(let i=0;i<g.teeth;i++)for(const [j,f] of [.03,.28,.65,.94].entries()){
      const radius=pitch+(j===1||j===2?1:-1.25)*g.moduleM, angle=(i+f)*Math.PI*2/g.teeth;
      shape[i===0&&j===0?'moveTo':'lineTo'](Math.cos(angle)*radius,Math.sin(angle)*radius);
    }
    shape.closePath();
    return new T.ExtrudeGeometry(shape,{depth:g.widthM,bevelEnabled:false}).translate(0,0,-g.widthM/2).rotateX(-Math.PI/2);
  }
  if(g.type==='tube'){
    const ring=new T.Shape(), hole=new T.Path();
    ring.absarc(0,0,g.outerRadius,0,Math.PI*2,false);hole.absarc(0,0,g.innerRadius,0,Math.PI*2,true);
    ring.holes.push(hole);
    return new T.ExtrudeGeometry(ring,{depth:g.height,bevelEnabled:false,curveSegments:24}).translate(0,0,-g.height/2).rotateX(-Math.PI/2);
  }
  if(g.type==='pointCloud')return new T.BufferGeometry().setFromPoints((g.vertices||[]).map(p=>new T.Vector3(...p)));
  return null;
}
function clear(group){
  for(const mesh of [...group.children]){group.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();}
}

export function createScene(host,{onSelect,onChange,onReadout,onMessage}) {
  const scene=new T.Scene();scene.background=new T.Color('#283741');scene.fog=new T.FogExp2('#283741',.028);
  const camera=new T.PerspectiveCamera(53,1,.035,650);
  camera.position.set(5,4.2,8);
  const renderer=new T.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.55));
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;
  host.append(renderer.domElement);
  const orbit=new OrbitControls(camera,renderer.domElement);orbit.target.set(0,.7,0);
  orbit.enableDamping=true;orbit.dampingFactor=.13;orbit.minDistance=.15;orbit.maxDistance=160;orbit.maxPolarAngle=Math.PI*.493;
  const ambient=new T.HemisphereLight('#e3f2fb','#424352',2.65);scene.add(ambient);
  const key=new T.DirectionalLight('#ffe6cd',2.4);key.position.set(-6,11,7);key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);Object.assign(key.shadow.camera,{left:-12,right:12,top:12,bottom:-12,near:.5,far:45});
  key.shadow.normalBias=.025;scene.add(key);
  const grid=new T.GridHelper(36,36,'#6c9a99','#708895');grid.material.opacity=.32;grid.material.transparent=true;scene.add(grid);
  const up=new T.Vector3(0,1,0);
  const physical=new T.Group(), links=new T.Group(), overlays=new T.Group(), plots=new T.Group();
  scene.add(physical,links,overlays,plots);
  let world, selected, eventStart, edit, playback, last=performance.now();
  const entities=new Map(), lampMaterials=new Map(), ray=new T.Raycaster();
  ray.params.Points.threshold=.08;
  const box=new T.BoxHelper(new T.Object3D(),0xb3f7c9);box.visible=false;scene.add(box);
  const resize=()=>{camera.aspect=host.clientWidth/host.clientHeight;camera.updateProjectionMatrix();renderer.setSize(host.clientWidth,host.clientHeight);};
  addEventListener('resize',resize);resize();
  const line=(parent,positions,color)=>{
    const object=new T.Line(new T.BufferGeometry().setFromPoints(positions),new T.LineBasicMaterial({color}));
    parent.add(object);return object;
  };
  const mounted=key=>entities.get(key);
  function present(next){
    orbit.enabled=true;edit=null;playback=null;
    world=next;
    clear(physical);clear(links);clear(overlays);clear(plots);entities.clear();lampMaterials.clear();
    const electrical=new Map(world.circuits.flatMap(c=>c.components.filter(x=>x.entityId).map(part=>[part.entityId,part])));
    for(const entity of world.entities){
      if(entity.pose.frameId!=='world'&&entity.geometry.type!=='pointCloud')continue;
      const shape=geometry(entity);if(!shape)continue;
      const mat=entity.material, part=electrical.get(entity.id);
      const mesh=entity.geometry.type==='pointCloud'
        ?new T.Points(shape,new T.PointsMaterial({color:'#86e0c9',size:.035}))
        :new T.Mesh(shape,new T.MeshStandardMaterial({color:mat.color,metalness:mat.metallic,roughness:mat.roughness,
                    transparent:mat.opacity<1,opacity:mat.opacity,emissive:part?.type==='LAMP'?'#ffc66a':'#000000',
                    emissiveIntensity:0}));
      if(entity.geometry.type!=='pointCloud'||entity.geometry.vertexFrame==='entity'){
        mesh.position.fromArray(entity.pose.position);mesh.quaternion.copy(formatQuaternion(entity.pose.orientation));mesh.scale.fromArray(entity.pose.scale);
      }
      mesh.castShadow=!mesh.isPoints&&entity.geometry.type!=='plane';mesh.receiveShadow=true;
      mesh.userData.id=entity.id;entities.set(entity.id,mesh);physical.add(mesh);
      if(part?.type==='LAMP')lampMaterials.set(entity.id,mesh.material);
    }
    for(const relation of world.constraints){
      if(mounted(relation.bodyA)&&mounted(relation.bodyB)){
        const segment=line(links,[new T.Vector3(),new T.Vector3()],'#a4d4cb');segment.userData.endpoints=[relation.bodyA,relation.bodyB];segment.frustumCulled=false;
      }
    }
    for(const circuit of world.circuits){
      const joints=new Map();
      for(const component of circuit.components.filter(part=>mounted(part.entityId))){
        for(const [j,node] of [component.n1,component.n2].entries()){
          const point={key:component.entityId,sign:j===0?-1:1};
          if(!joints.has(node))joints.set(node,[]);
          joints.get(node).push(point);
        }
      }
      for(const [node,pins] of joints)for(const pin of pins.slice(1)){
        const wire=line(links,[new T.Vector3(),new T.Vector3(),new T.Vector3()],node==='0'?'#4c6475':'#d99862');
        wire.frustumCulled=false;wire.userData.pins=[pins[0],pin];
      }
    }
    if(!entities.has(selected))selected=null;
    grid.position.set(0,0,0);grid.quaternion.identity();
    const ground=next.entities.find(body=>body.geometry.type==='plane'&&mounted(body.id));
    if(ground){
      const mesh=mounted(ground.id);
      const normal=new T.Vector3(...(ground.geometry.normal||[0,1,0])).normalize().applyQuaternion(mesh.quaternion);
      grid.quaternion.setFromUnitVectors(up,normal);
      grid.position.copy(mesh.position).addScaledVector(normal,(ground.geometry.offset||0)+.002);
    }
  }
  function choose(id){
    selected=id;
    box.visible=entities.has(id)&&world?.entities.find(body=>body.id===id)?.geometry.type!=='plane';
    if(box.visible)box.setFromObject(mounted(id));
    onSelect(id);
  }
  function cast(event){
    const area=renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((event.clientX-area.left)/area.width*2-1,1-(event.clientY-area.top)/area.height*2),camera);
    return ray;
  }
  function restoreEdit(){
    if(!edit)return;
    for(const {mesh,position,orientation} of edit.members){mesh.position.copy(position);mesh.quaternion.copy(orientation);}
    edit=null;orbit.enabled=true;
  }
  function interrupt(){
    if(!playback)return;
    if(playback.marker)clear(overlays);
    playback=null;onReadout(null);
    for(const body of world.entities){
      const mesh=mounted(body.id);if(!mesh||body.geometry.type==='pointCloud'&&body.geometry.vertexFrame!=='entity')continue;
      mesh.position.fromArray(body.pose.position);mesh.quaternion.copy(formatQuaternion(body.pose.orientation));
    }
  }
  function editPose(mode){
    restoreEdit();
    const root=mounted(selected);if(!root)return;
    interrupt();
    const members=new Set([selected]);
    for(let depth=0;depth<world.entities.length;depth++){
      const n=members.size;
      for(const body of world.entities)if(members.has(body.parentId))members.add(body.id);
      if(n===members.size)break;
    }
    if(world.entities.some(body=>members.has(body.id)&&(body.locked||!mounted(body.id)||
       body.geometry.type==='pointCloud'&&body.geometry.vertexFrame!=='entity'))){
      onMessage('This assembly contains a locked or unplaced object.');return;
    }
    edit={mode,root,id:selected,origin:root.position.clone(),members:[...members].map(id=>{
      const mesh=mounted(id);return {mesh,position:mesh.position.clone(),orientation:mesh.quaternion.clone()};
    })};
    orbit.enabled=false;
    onMessage(mode==='rail'?'Drag to slide the optical part along its rail.':
      mode==='move'?'Drag in the world to move. Press Esc to cancel.':'Drag sideways to rotate. Press Esc to cancel.');
  }
  const canvas=renderer.domElement;
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    eventStart={x:event.clientX,y:event.clientY};
    if(edit){
      edit.start=cast(event).ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-edit.origin.y),new T.Vector3());
      canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener('pointermove',event=>{
    if(!edit||!eventStart)return;
    const delta=new T.Vector3(), rotation=new T.Quaternion();
    if(edit.mode==='move'||edit.mode==='rail'){
      if(!edit.start)return;
      const point=cast(event).ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-edit.origin.y),new T.Vector3());
      if(!point||point.distanceTo(edit.origin)>40)return;
      delta.copy(point).sub(edit.start);
      if(edit.mode==='rail')delta.z=0;
    }else rotation.setFromAxisAngle(new T.Vector3(0,1,0),(event.clientX-eventStart.x)*.008);
    for(const {mesh,position,orientation} of edit.members){
      mesh.position.copy(position).sub(edit.origin).applyQuaternion(rotation).add(edit.origin).add(delta);
      mesh.quaternion.copy(orientation).premultiply(rotation);
    }
  });
  canvas.addEventListener('pointerup',event=>{
    if(!eventStart||event.button!==0)return;
    const distance=Math.hypot(event.clientX-eventStart.x,event.clientY-eventStart.y);eventStart=null;
    if(edit){
      const {id,root}=edit, {w,x,y,z}=root.quaternion;
      const pose={id,position:root.position.toArray(),orientation:[w,x,y,z]};
      restoreEdit();if(distance>3)onChange({setAssemblyPoses:[pose]});return;
    }
    if(distance<5)choose(cast(event).intersectObjects([...entities.values()])[0]?.object.userData.id||null);
  });
  canvas.addEventListener('pointercancel',()=>{eventStart=null;restoreEdit();});
  addEventListener('keydown',event=>{
    if(event.code==='Escape'){restoreEdit();eventStart=null;}
    if(event.target.matches('button,input,textarea,select')||edit)return;
    const forward=new T.Vector3();camera.getWorldDirection(forward);forward.setY(0).normalize();
    const direction={KeyW:forward,KeyS:forward.clone().negate(),KeyA:new T.Vector3().crossVectors(camera.up,forward),
      KeyD:new T.Vector3().crossVectors(forward,camera.up)}[event.code];
    if(direction){event.preventDefault();direction.multiplyScalar(event.shiftKey?.65:.24);camera.position.add(direction);orbit.target.add(direction);}
  });
  function frame(includePlots=true){
    const bounds=new T.Box3();
    for(const object of [...physical.children.filter(item=>world?.entities.find(body=>body.id===item.userData.id)?.geometry.type!=='plane'),
      ...(includePlots?plots.children:[])])bounds.expandByObject(object);
    if(bounds.isEmpty()){orbit.target.set(0,.7,0);camera.position.set(5,4.2,8);}
    else {
      bounds.getCenter(orbit.target);
      const radius=Math.max(.7,bounds.getSize(new T.Vector3()).length());
      camera.position.copy(orbit.target).addScaledVector(new T.Vector3(.6,.51,1),radius*.98);
    }
    orbit.update();
  }
  function result(value){
    if(value.recordedPath){
      const {entityId,times}=value.recordedPath;
      const target=mounted(entityId);
      const positions=target?.geometry.attributes.position;
      if(!positions||positions.count!==times.length||!times.length)return;
      clear(overlays);
      const marker=new T.Points(new T.BufferGeometry().setFromPoints([new T.Vector3()]),
        new T.PointsMaterial({color:'#f9bc63',size:11,sizeAttenuation:false}));
      marker.frustumCulled=false;overlays.add(marker);
      playback={marker,target,frames:times.map(t=>({t,entities:[]})),index:0,elapsed:times[0],paused:false};
      onReadout(playback);
    }else if(playback?.marker){
      clear(overlays);playback=null;onReadout(null);
    }
    if(value.devices){
      for(const material of lampMaterials.values())material.emissiveIntensity=0;
      for(const device of value.devices)if(lampMaterials.has(device.entityId))
        lampMaterials.get(device.entityId).emissiveIntensity=Math.min(4,Math.log1p(Math.max(0,device.powerW))*1.85);
    }
    if(value.rays){
      clear(overlays);
      for(const path of value.rays)line(overlays,path.pointsXY.map(([x,y])=>new T.Vector3(x,1.05+y,0)),'#ff786d');
    }
    if(value.points&&value.model){
      clear(plots);
      const lowest=Math.min(...value.points.map(point=>point[2])),
        offset=lowest<.07?.07-lowest:0;
      const positions=value.points.map(([x,y,z])=>new T.Vector3(x,z+offset,y));
      if(value.model==='surface'){
        const geo=new T.BufferGeometry().setFromPoints(positions), indices=[], colors=[];
        const alt=positions.map(p=>p.y), low=Math.min(...alt), high=Math.max(...alt);
        for(const p of positions){const color=new T.Color().setHSL(.62-.49*(p.y-low)/(high-low||1),.68,.53);colors.push(color.r,color.g,color.b);}
        for(let row=0;row<value.height-1;row++)for(let col=0;col<value.width-1;col++){
          const a=row*value.width+col,b=a+value.width;indices.push(a,b,a+1,b,b+1,a+1);
        }
        geo.setIndex(indices);geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));geo.computeVertexNormals();
        plots.add(new T.Mesh(geo,new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide})));
      }else line(plots,positions,'#90f2c9');
      frame(); 
    }
    if(value.temporalStates?.length){
      playback={frames:value.temporalStates,index:0,elapsed:value.temporalStates[0].t,paused:false};
      onReadout(playback);
    }
  }
  const seek=index=>{
    if(!playback)return;
    playback.index=Number(index);playback.elapsed=playback.frames[index].t;playback.paused=true;
    onReadout(playback);
  };
  function draw(now){
    const dt=Math.min(.1,(now-last)/1000);last=now;
    if(playback){
      if(!playback.paused){
        playback.elapsed+=dt;
        while(playback.index<playback.frames.length-1&&playback.frames[playback.index+1].t<=playback.elapsed)playback.index++;
        if(playback.index===playback.frames.length-1)playback.paused=true;
      }
      for(const state of playback.frames[playback.index].entities){
        const mesh=mounted(state.id);if(!mesh)continue;
        mesh.position.fromArray(state.position);if(state.orientation)mesh.quaternion.copy(formatQuaternion(state.orientation));
      }
      if(playback.marker){
        playback.marker.position.fromBufferAttribute(playback.target.geometry.attributes.position,playback.index);
        playback.target.localToWorld(playback.marker.position);
      }
      onReadout(playback);
    }
    for(const connection of links.children){
      const attribute=connection.geometry.attributes.position;
      if(connection.userData.endpoints)connection.userData.endpoints.forEach((id,i)=>attribute.setXYZ(i,...mounted(id).position));
      else{
        const [a,b]=connection.userData.pins.map(({key,sign})=>mounted(key).position.clone().add(new T.Vector3(sign*.14,-.05,0)));
        attribute.setXYZ(0,...a);attribute.setXYZ(1,(a.x+b.x)/2,Math.min(a.y,b.y)-.1,(a.z+b.z)/2);attribute.setXYZ(2,...b);
      }
      attribute.needsUpdate=true;
    }
    if(selected&&mounted(selected)){box.setFromObject(mounted(selected));box.visible=true;}
    else box.visible=false;
    orbit.update();renderer.render(scene,camera);requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  return {present,choose,frame,editPose,result,seek,step(){if(playback)seek(Math.min(playback.index+1,playback.frames.length-1));},
    toggle(){if(playback){if(playback.index===playback.frames.length-1){seek(0);playback.paused=false;}else playback.paused=!playback.paused;onReadout(playback);}}};
}
