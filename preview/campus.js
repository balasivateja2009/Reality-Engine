import * as T from 'three';
import {Sky} from './Sky.js';

export function buildCampus(scene) {
  let seed = 7291;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const material = (color, roughness = .8, metalness = 0) => new T.MeshStandardMaterial({color, roughness, metalness});
  const solid = new T.BoxGeometry(1, 1, 1), blockers = [];
  function grain(base, wood = false) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = base; ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5200; i++) {
      ctx.fillStyle = random() < .5 ? '#00000017' : '#ffffff20';
      ctx.fillRect(random() * 256, random() * 256, wood ? 18 + random()*160 : 1 + random()*3, wood ? .65 : 1 + random()*3);
    }
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 8;
    return map;
  }
  const concrete = new T.MeshStandardMaterial({map:grain('#b4b0a0'),roughness:.88});
  const oak = new T.MeshStandardMaterial({map:grain('#9a653f',true),roughness:.63});
  const plaster = material(0xd7d7c7), metal = material(0x303d3a,.36,.54), rubber = material(0x252d29);
  const glass = new T.MeshPhysicalMaterial({color:0x9bc8c1,metalness:.13,roughness:.12,transparent:true,opacity:.22,depthWrite:false});
  const lamp = new T.MeshStandardMaterial({color:0xfff3cf,emissive:0xffdb9f,emissiveIntensity:.8});
  function box(m,x,y,z,w,h,d,collide = false) {
    const mesh = new T.Mesh(solid,m);
    mesh.position.set(x,y,z); mesh.scale.set(w,h,d); mesh.castShadow = !m.transparent; mesh.receiveShadow = true;
    scene.add(mesh);
    if (collide) blockers.push(new T.Box3().setFromCenterAndSize(mesh.position,mesh.scale));
    return mesh;
  }
  const sunDirection = new T.Vector3(-.55,.62,.62).normalize();
  const sky = new Sky(); sky.scale.setScalar(720);
  sky.material.uniforms.turbidity.value = 3.3;
  sky.material.uniforms.rayleigh.value = 1.55;
  sky.material.uniforms.sunPosition.value.copy(sunDirection);
  scene.add(sky);
  // A small diffuse sky and ground map gives metallic fixtures a readable reflection.
  const reflection=document.createElement('canvas');
  reflection.width=256;reflection.height=128;
  const reflectionContext=reflection.getContext('2d');
  const ambient=reflectionContext.createLinearGradient(0,0,0,128);
  ambient.addColorStop(0,'#84a4c8');ambient.addColorStop(.47,'#dbe8ea');
  ambient.addColorStop(.54,'#a8aa9e');ambient.addColorStop(1,'#746d60');
  reflectionContext.fillStyle=ambient;reflectionContext.fillRect(0,0,256,128);
  const environment=new T.CanvasTexture(reflection);
  environment.colorSpace=T.SRGBColorSpace;environment.mapping=T.EquirectangularReflectionMapping;
  scene.environment=environment;scene.environmentIntensity=.72;
  scene.fog = new T.FogExp2(0x9fbbb9,.006);
  scene.add(new T.HemisphereLight(0xc9e0f5,0xa29b79,2.25));
  const sun = new T.DirectionalLight(0xffedce,3.2);
  sun.position.copy(sunDirection).multiplyScalar(42); sun.castShadow = true;
  sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-25,right:25,top:25,bottom:-25,near:1,far:100});
  sun.shadow.normalBias = .035; sun.shadow.bias = -.00025;
  scene.add(sun);
  function elevation(x,z) {
    const d = Math.hypot(x*.95,z*.85);
    const hills = Math.sin(x*.11)*Math.cos(z*.085)*4 + Math.sin(z*.12-x*.07)*3;
    return Math.min(1,Math.max(0,(d-18)/28))*(hills-1.2);
  }
  const ground = new T.PlaneGeometry(380,380,128,128); ground.rotateX(-Math.PI/2);
  const vertices = ground.attributes.position, colors = [], c = new T.Color();
  for (let i=0;i<vertices.count;i++) {
    const x=vertices.getX(i), z=vertices.getZ(i);
    vertices.setY(i,elevation(x,z)-.045);
    c.setHSL(.21+random()*.055,.24+random()*.14,.19+random()*.13); colors.push(c.r,c.g,c.b);
  }
  ground.setAttribute('color',new T.Float32BufferAttribute(colors,3)); ground.computeVertexNormals();
  const soil=grain('#b5b19b');soil.wrapS=soil.wrapT=T.RepeatWrapping;soil.repeat.set(108,108);
  const lawn = new T.Mesh(ground,new T.MeshStandardMaterial({map:soil,vertexColors:true,roughness:1}));
  lawn.receiveShadow=true; scene.add(lawn);
  for(let i=0;i<15;i++) {
    const x=-230+i*32, z=-119-random()*65;
    const ridge=new T.IcosahedronGeometry(1,2), p=ridge.attributes.position;
    for(let j=0;j<p.count;j++) {
      const v=Math.sin(p.getX(j)*17+p.getY(j)*5+p.getZ(j)*8)*.11+1;
      p.setXYZ(j,p.getX(j)*v,p.getY(j)*v,p.getZ(j)*v);
    }
    ridge.computeVertexNormals();
    const peak=new T.Mesh(ridge,material(i%2?0x687d76:0x81958e));
    peak.scale.set(30+random()*27,16+random()*28,23+random()*16);
    peak.position.set(x,-3,z); scene.add(peak);
  }
  const trees=[];
  for(let i=0;i<290;i++) {
    const x=random()*216-108,z=random()*185-127;
    if(Math.hypot(x,z)<22 || (x>8 && x<22 && z>8 && z<33)) continue;
    trees.push([x,z,2+random()*6]);
  }
  const pine = new T.ConeGeometry(1,1,9), bark = new T.CylinderGeometry(.075,.12,1,7);
  const crowns = new T.InstancedMesh(pine,material(0x42624c),trees.length*4);
  const trunks = new T.InstancedMesh(bark,oak,trees.length);
  const dummy=new T.Object3D();
  trees.forEach(([x,z,h],i)=>{
    const y=elevation(x,z);
    dummy.position.set(x,y+h*.27,z);dummy.scale.set(h*.22,h*.55,h*.22);dummy.updateMatrix();trunks.setMatrixAt(i,dummy.matrix);
    for(let t=0;t<4;t++){
      const w=h*(.23-t*.044);
      dummy.position.set(x,y+h*(.34+t*.16),z); dummy.scale.set(w,h*.5,w); dummy.rotation.y=i*.73+t;
      dummy.updateMatrix(); crowns.setMatrixAt(i*4+t,dummy.matrix);
      crowns.setColorAt(i*4+t,c.setHSL(.28+random()*.1,.20+random()*.14,.38+random()*.21));
    }
  });
  crowns.castShadow=true; scene.add(crowns,trunks);
  for (let i=0;i<120;i++){
    const x=(random()-.5)*57,z=4+random()*37;
    if(Math.abs(x)<3 || (z<12&&Math.abs(x)<12))continue;
    const stone=new T.Mesh(new T.DodecahedronGeometry(.2+random()*.3,0),material(i%2?0x777c70:0xa1a393));
    stone.position.set(x,elevation(x,z),z);stone.scale.set(1.8,.43,1);stone.rotation.y=random()*7;scene.add(stone);
  }
  box(concrete,0,-.13,-2.5,20,.26,15.6);
  box(concrete,0,-.076,12,4.6,.15,15);
  for(let z=5;z<20;z+=.8)box(metal,0,.004,z,4.56,.007,.017);
  box(concrete,0,3.77,-2.7,21,.34,15.5);
  box(metal,0,4.01,-2.7,21.1,.18,15.5);
  box(oak,0,3.53,-2.7,20.5,.16,15.1);
  box(concrete,0,1.76,-9.6,19.6,3.52,.44,true);
  for(const x of [-9.8,9.8]){
    box(concrete,x,.33,-2.5,.35,.66,14);
    box(glass,x,2,-2.5,.07,2.65,13.8,true);
    for(let z=-9.45;z<4.7;z+=1.38) box(metal,x,1.77,z,.21,3.54,.065);
  }
  for(const sign of [-1,1]){
    box(glass,sign*5.92,1.71,4.50,7.8,3.42,.06,true);
    for(let x=2.02;x<10;x+=1.30)box(metal,sign*x,1.76,4.5,.068,3.53,.17);
    for(let x=7.6;x<9.75;x+=.21)box(oak,sign*x,1.76,4.69,.115,3.52,.36);
    box(concrete,sign*10.02,1.78,4.5,.42,3.56,.47,true);
    box(oak,sign*5.94,.25,5.72,3.6,.5,.70,true);
  }
  for(let z=-8.5;z<=4;z+=1.15)box(oak,0,3.40,z,19.7,.13,.15);
  for(const x of [-6,-2,2,6])box(lamp,x,3.30,-2.2,.052,.036,10.8);
  for(const x of [-5,5]){
    for(const z of [-5.7,-1.0]){
      box(oak,x,.91,z,3.3,.09,1.30,true);box(metal,x,.41,z,3.15,.13,1.20);
      for(const dx of [-1.48,1.48])for(const dz of [-.51,.51])box(metal,x+dx,.45,z+dz,.095,.90,.095);
      box(rubber,x,.96,z,2.15,.03,.84);
      box(metal,x+.88,1.19,z-.30,.53,.45,.22);
      box(lamp,x+.88,1.25,z-.18,.32,.13,.026);
    }
  }
  // The shared world supplies the rail or worktop at the central station.
  const centralSupports=[];
  for(const x of [-1.17,1.17])for(const z of [-.14,.14])
    centralSupports.push(box(metal,x,.404,z,.068,.808,.068));
  centralSupports.push(box(metal,0,.36,0,2.40,.062,.066));
  for(const x of [-9.76,9.76])for(let z=-8.5;z<4;z+=1.38){
    box(metal,x,2.53,z,.09,.042,1.35);
  }
  for(let x=-9.5;x<9.5;x+=.95)box(metal,x,.006,-3,.009,.009,14.6);
  for(let z=-9.5;z<=4.5;z+=1.0)box(metal,0,.006,z,19,.009,.009);
  function sign(text, caption, x,y,z, width) {
    const cv=document.createElement('canvas');cv.width=1024;cv.height=256;
    const g=cv.getContext('2d');
    g.fillStyle='#233631';g.fillRect(0,0,1024,256);
    g.fillStyle='#e2f0df';g.font='600 78px Segoe UI';g.fillText(text,45,112);
    g.fillStyle='#bce1c6';g.font='32px Segoe UI';g.fillText(caption,47,182);
    const tex=new T.CanvasTexture(cv);tex.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Mesh(new T.PlaneGeometry(width,width/4),new T.MeshBasicMaterial({map:tex}));
    mesh.position.set(x,y,z);scene.add(mesh);
  }
  sign('FIELD STATION','R E A L I T Y   E N G I N E',0,3.65,5.10,3.25);
  sign('MECHANICS','M O T I O N   L A B',0,2.62,-9.34,3.5);
  sign('OPTICS','R A Y   B E N C H',-6,2.62,-9.34,3.4);
  sign('ELECTRICAL','C I R C U I T   B E N C H',6,2.62,-9.34,3.4);
  return {sky,blockers,elevation,centralSupports,stations:[
    {name:'Optical bench',template:'optical_lab',point:new T.Vector3(-5,0,-5.7)},
    {name:'Mechanics station',template:'modern_lab',point:new T.Vector3(0,0,-5.7)},
    {name:'Electrical bench',template:'electrical_lab',point:new T.Vector3(5,0,-5.7)}
  ]};
}
