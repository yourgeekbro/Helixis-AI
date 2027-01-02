import * as THREE from "three";

export type EvidenceEvent = "awaiting" | "conflict";
export type WorldController = { select: (index: number) => void; motion: (enabled: boolean) => void; replayEvidence: () => void; advanceEvidence: () => void; dispose: () => void };
type Options = { choose: (index: number) => void; failed: () => void; eventChanged: (state: EvidenceEvent) => void };
const BLUE = 0x75b6ff, ICE = 0xc4e1ff, AMBER = 0xd9a465, GREY = 0x8699b5;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const views = [
  { p: V(11.6, 10.1, 18.4), t: V(0, -.15, -2.6) },
  { p: V(5.9, 4.5, 13.2), t: V(0, 1.15, 7) },
  { p: V(6.2, 4.1, 7), t: V(0, 1.15, .5) },
  { p: V(6.4, 4.1, .8), t: V(.4, 1.15, -5.8) },
  { p: V(5.9, 4.3, -5.2), t: V(-.4, 1.2, -12) },
];
const positions = [V(0, 0, 7), V(0, 0, .5), V(.4, 0, -5.8), V(-.4, 0, -12)];

export function createClinicalWorld(host: HTMLDivElement, { choose, failed, eventChanged }: Options): WorldController {
  const renderer = new THREE.WebGLRenderer({ alpha: false, antialias: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x080d18);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.34;
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.className = "clinical-world-canvas";
  host.appendChild(renderer.domElement);
  host.dataset.webgl = "ready";
  host.dataset.geometry = "three-dimensional";
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x080d18);
  scene.fog = new THREE.FogExp2(0x080d18, .025);
  const camera = new THREE.PerspectiveCamera(45, 1, .1, 120);
  const ambient = new THREE.HemisphereLight(0xc6dcff, 0x141e31, 2.7);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xc0dbff, 4.2); key.position.set(5, 12, 7); scene.add(key);
  const rim = new THREE.DirectionalLight(0x3679ff, 3.2); rim.position.set(-11, 7, -9); scene.add(rim);

  const owned = new Set<{ dispose: () => void }>();
  const own = <T extends { dispose: () => void }>(obj: T) => { owned.add(obj); return obj; };
  const material = (color: number, emissive = 0x0c1d36) => own(new THREE.MeshStandardMaterial({ color, metalness: .35, roughness: .44, emissive, emissiveIntensity: .24 }));
  const basic = (color: number, opacity = 1) => own(new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }));
  const lineMat = (color: number, opacity = 1) => own(new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
  const panel = material(0x1b3554), metal = material(0x1c2e49), side = material(0x314a69);
  const group = (at: THREE.Vector3) => { const g = new THREE.Group(); g.position.copy(at); scene.add(g); return g; };
  function mesh(geometry: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, at = V(0,0,0)) {
    const obj = new THREE.Mesh(own(geometry), mat); obj.position.copy(at); parent.add(obj); return obj;
  }
  function edge(obj: THREE.Mesh, color = BLUE, opacity = .65) { const l = new THREE.LineSegments(own(new THREE.EdgesGeometry(obj.geometry)), lineMat(color, opacity)); obj.add(l); }
  function line(parent: THREE.Object3D, points: THREE.Vector3[], color = BLUE, opacity = .8, dashed = false) {
    const geom = own(new THREE.BufferGeometry().setFromPoints(points));
    const mat = dashed ? own(new THREE.LineDashedMaterial({ color, dashSize: .15, gapSize: .12, transparent: true, opacity })) : lineMat(color, opacity);
    const l = new THREE.Line(geom, mat); if (dashed) l.computeLineDistances(); parent.add(l); return l;
  }
  function ring(parent: THREE.Object3D, radius: number, tube: number, color: number, at: THREE.Vector3, flat = true, opacity = .95) {
    const obj = mesh(new THREE.TorusGeometry(radius,tube,8,64), basic(color,opacity),parent,at);
    if(flat) obj.rotation.x = Math.PI / 2;
    return obj;
  }
  function texture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
    const canvas = document.createElement("canvas"); canvas.width=width; canvas.height=height;
    const ctx=canvas.getContext("2d"); if(!ctx) throw new Error("Canvas text unavailable");
    draw(ctx);
    const tex=own(new THREE.CanvasTexture(canvas)); tex.colorSpace=THREE.SRGBColorSpace; tex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy()); return tex;
  }
  function label(parent: THREE.Object3D, text: string, sub: string, at: THREE.Vector3, width=3.8, accent="#a9cfff") {
    const tex = texture(640, 156, ctx => {
      ctx.fillStyle="#0a1424ee"; ctx.beginPath(); ctx.roundRect(5,5,630,146,20); ctx.fill();
      ctx.strokeStyle="#5379a7"; ctx.lineWidth=3; ctx.stroke();
      ctx.fillStyle=accent; ctx.font="bold 22px Arial"; ctx.fillText(sub.toUpperCase(),28,49,584);
      ctx.fillStyle="#f1f6ff"; ctx.font="bold 35px Arial"; ctx.fillText(text,28,110,584);
    });
    const mat=own(new THREE.SpriteMaterial({map:tex, transparent:true,depthWrite:false}));
    const sprite=new THREE.Sprite(mat); sprite.position.copy(at); sprite.scale.set(width,width*156/640,1); parent.add(sprite); return sprite;
  }
  function plateFace(title: string, state: string, accent: string, variant: "doc" | "review" = "doc") {
    return texture(384, 450, ctx => {
      ctx.fillStyle="#14263e";ctx.fillRect(0,0,384,450);
      ctx.strokeStyle="#557cab";ctx.lineWidth=3;ctx.strokeRect(8,8,368,434);
      ctx.fillStyle=accent;ctx.fillRect(24,24,34,5);
      ctx.font="bold 25px Arial";ctx.fillText(variant==="doc"?"SYNTHETIC SOURCE":"REVIEW CONTEXT",24,72,330);
      ctx.fillStyle="#f3f7ff";ctx.font="bold 30px Arial";ctx.fillText(title,24,122,336);
      for(let i=0;i<4;i++){ctx.fillStyle=i===1?accent+"88":"#6e90b866";ctx.fillRect(24,159+i*37, i%2===0?310:230,6);}
      ctx.strokeStyle="#7698be";ctx.lineWidth=2;ctx.strokeRect(24,316,336,91);
      ctx.fillStyle=accent;ctx.font="bold 27px Arial";ctx.fillText(state,40,368,303);
    });
  }
  function documentBlock(parent: THREE.Object3D, at: THREE.Vector3, title: string, state: string, accent: string, tilt = 0, variant: "doc" | "review"="doc") {
    const g=new THREE.Group(); g.position.copy(at);g.rotation.y=tilt; parent.add(g);
    const slab=mesh(new THREE.BoxGeometry(1.42,1.65,.26),metal,g);edge(slab,variant==="review"?ICE:BLUE,.74);
    const face=mesh(new THREE.PlaneGeometry(1.30,1.53),own(new THREE.MeshBasicMaterial({map:plateFace(title,state,accent,variant)})),g,V(0,0,.137));face.renderOrder=1;
    return g;
  }
  const hits: THREE.Object3D[]=[];
  const stageLabels: THREE.Sprite[]=[];
  const stageHighlights: THREE.Mesh[]=[];

  function platform(at: THREE.Vector3,index: number, title: string, sub: string) {
    const g=group(at);
    const platformBody=mesh(new THREE.CylinderGeometry(2.64,2.9,.32,8),metal,g,V(0,-.22,0));edge(platformBody,0x436e9e,.68);
    const base=mesh(new THREE.CylinderGeometry(2.78,2.78,.05,8),basic(0x162943),g,V(0,-.04,0));edge(base,0x648bb7,.6);
    ring(g,2.45,.018,BLUE,V(0,.01,0),true,.45);
    ring(g,2.21,.012,BLUE,V(0,.018,0),true,.32);
    stageHighlights.push(ring(g,2.57,.035,0x9ccaff,V(0,.026,0),true,.75));
    for(let i=0;i<8;i++){const a=i*Math.PI/4; const marker=mesh(new THREE.BoxGeometry(.21,.035,.05), basic(0x89b6ea,.8),g,V(Math.cos(a)*2.48,.01,Math.sin(a)*2.48));marker.rotation.y=-a;}
    stageLabels.push(label(g,title,sub,V(0,3.22,-.25),4.35));
    // Raycast the actual visible station geometry, rather than a volume that can occlude another station.
    g.userData.station=index;hits.push(g);
    return g;
  }

  const floor=mesh(new THREE.PlaneGeometry(94,94),own(new THREE.MeshBasicMaterial({color:0x090f1c})),scene,V(0,-.47,-4));floor.rotation.x=-Math.PI/2;
  const grid = new THREE.GridHelper(84, 84, 0x2c4770, 0x1a2d47);grid.position.set(0,-.455,-4);
  (grid.material as THREE.Material).transparent=true;(grid.material as THREE.Material).opacity=.35;scene.add(grid);own(grid.geometry);own(grid.material as THREE.Material);
  for(let i=0;i<5;i++){ring(scene,4+i*2.8,.008,0x28446d,V(0,-.44,-3),true,.24);}
  // Faint distant data field, seeded so previews are reproducible.
  let rng=731;const rand=()=>{rng=(rng*16807)%2147483647;return rng/2147483647;};
  const stars=new Float32Array(240*3);
  for(let i=0;i<240;i++){stars[i*3]=(rand()-.5)*65;stars[i*3+1]=rand()*10+.5;stars[i*3+2]=(rand()-.5)*65;}
  const starsGeo=own(new THREE.BufferGeometry());starsGeo.setAttribute("position",new THREE.BufferAttribute(stars,3));
  const starsMat=own(new THREE.PointsMaterial({color:0x668ac0,size:.045,transparent:true,opacity:.38,depthWrite:false}));scene.add(new THREE.Points(starsGeo,starsMat));

  const g1=platform(positions[0],1,"Records","01 / SOURCE INTAKE");
  documentBlock(g1,V(-1.6,1.12,.30),"Medication list","ACTIVE","#9bceff",.12);
  documentBlock(g1,V(0,1.22,-.17),"Discharge note","STOPPED","#ffd2a2",0);
  const unavailable=documentBlock(g1,V(1.6,.95,.36),"Other source","UNAVAILABLE","#b5c2d8",-.14);
  unavailable.scale.set(.92,.92,.92);
  // Physical paths radiate from each record; dotted line represents unavailable source.
  line(g1,[V(-1.6,.22,-.25),V(-1.6,.22,-1.32),V(0,.22,-1.85)],BLUE,.9);
  line(g1,[V(0,.22,-.18),V(0,.22,-1.85)],AMBER,.9);
  line(g1,[V(1.6,.22,-.25),V(1.6,.22,-1.32),V(0,.22,-1.85)],GREY,.8,true);

  const g2=platform(positions[1],2,"Reconciliation","02 / LINK + COMPARE");
  const core = new THREE.Group(); core.position.set(0,1.45,0);g2.add(core);
  mesh(new THREE.IcosahedronGeometry(.87,1),basic(0x4291ff,.20),core);
  const coreWire=mesh(new THREE.IcosahedronGeometry(.91,1),own(new THREE.MeshBasicMaterial({color:0x9acfff,wireframe:true,transparent:true,opacity:.85})),core);
  const coreCenter=mesh(new THREE.IcosahedronGeometry(.32,1),basic(0xa9d5ff),core);
  const rings=[
    ring(core,1.12,.027,BLUE,V(0,0,0),false,.92),
    ring(core,1.38,.017,ICE,V(0,0,0),false,.66),
    ring(core,1.58,.014,BLUE,V(0,0,0),false,.55)
  ];
  rings[0].rotation.set(.7,.28,0);rings[1].rotation.set(1.6,.8,0);rings[2].rotation.set(.45,1.3,0);
  for(let i=0;i<6;i++){const a=i*Math.PI/3; const pillar=mesh(new THREE.BoxGeometry(.16,1.15,.16),side,g2,V(Math.cos(a)*1.85,.55,Math.sin(a)*1.85));edge(pillar,0x4d84b5,.75);mesh(new THREE.BoxGeometry(.21,.09,.21),basic(BLUE,.98),g2,V(Math.cos(a)*1.85,1.12,Math.sin(a)*1.85));}

  const g3=platform(positions[2],3,"Evidence & provenance","03 / CONFLICT + COVERAGE");
  const sourceA=V(-1.50,1.60,.85), sourceB=V(1.5,1.6,-.85), central=V(0,1.94,-.15), gap=V(.35,.58,1.4);
  const nodeA=mesh(new THREE.OctahedronGeometry(.42),basic(0x73b5ff,.87),g3,sourceA);edge(nodeA,ICE);
  const nodeB=mesh(new THREE.OctahedronGeometry(.42),basic(0xd09a61,.87),g3,sourceB);edge(nodeB,0xffdeb5);
  const contradiction=mesh(new THREE.IcosahedronGeometry(.60,0),own(new THREE.MeshStandardMaterial({color:0x6c431d,emissive:0xd2924f,emissiveIntensity:.65,metalness:.35,roughness:.4})),g3,central);edge(contradiction,0xffcf98);
  const missingRing=ring(g3,.42,.045,GREY,gap,false,.65);missingRing.rotation.y=.4;
  line(g3,[sourceA,central],BLUE,.95);const newSourceLink=line(g3,[sourceB,central],AMBER,.95);line(g3,[central,gap],GREY,.70,true);
  const pendingCore=mesh(new THREE.IcosahedronGeometry(.60,0),own(new THREE.MeshBasicMaterial({color:BLUE,wireframe:true,transparent:true,opacity:.53})),g3,central);
  const activeLabel=label(g3,"ACTIVE","SOURCE A · 28 DEC",V(-1.55,2.45,.9),1.95,"#9bceff");
  const stoppedLabel=label(g3,"STOPPED","SOURCE B · 21 DEC",V(1.55,2.43,-.95),1.95,"#ffd2a2");
  const incomingLabel=label(g3,"IN TRANSIT","SOURCE B · 21 DEC",V(1.55,2.43,-.95),1.95,"#ffd2a2");
  const conflictLabel=label(g3,"CONFLICT","UNRESOLVED",V(0,2.66,-.2),2.15,"#ffd2a2");
  const pendingLabel=label(g3,"PENDING","FURTHER EVIDENCE",V(0,2.66,-.2),2.15,"#a7ceff");
  const unknownLabel=label(g3,"UNKNOWN","COVERAGE",V(.35,.31,1.5),1.7,"#c5d2e4");

  const g4=platform(positions[3],4,"Clinician review","04 / SOURCE-LINKED CONTEXT");
  const desk=mesh(new THREE.BoxGeometry(3.5,.18,1.45),panel,g4,V(0,.72,.05));edge(desk,0x79a5d5,.85);
  for(const x of [-1.23,1.23]){const leg=mesh(new THREE.BoxGeometry(.21,.75,.24),metal,g4,V(x,.34,.1));edge(leg,0x4e739e,.65);}
  const centerPanel=documentBlock(g4,V(0,1.72,-.25),"Evidence view","REVIEW OR DEFER","#a9d2ff",0,"review");centerPanel.scale.set(1.22,1.02,.85);
  const leftPanel=documentBlock(g4,V(-1.55,1.45,.10),"Assertions","INSPECT","#a9d2ff",.35,"review");leftPanel.scale.set(.79,.8,.82);
  const rightPanel=documentBlock(g4,V(1.55,1.45,.10),"Coverage","UNKNOWN","#c8d2e0",-.35,"review");rightPanel.scale.set(.79,.8,.82);
  const reviewLabel=label(g4,"Review / document / defer","CLINICIAN IN CONTROL",V(0,.35,1.45),3.5,"#a9cfff");

  type Track = { curve: THREE.CatmullRomCurve3; color: number; speed: number; particles: { mesh: THREE.Mesh; phase: number }[] };
  const tracks: Track[] = [];
  const particleGeometry=own(new THREE.SphereGeometry(.09,12,8));
  const glow=texture(64,64,ctx=>{const g=ctx.createRadialGradient(32,32,0,32,32,32);g.addColorStop(0,"rgba(255,255,255,0.94)");g.addColorStop(.22,"rgba(255,255,255,0.55)");g.addColorStop(1,"rgba(255,255,255,0)");ctx.fillStyle=g;ctx.fillRect(0,0,64,64);});
  const coreGlow=new THREE.Sprite(own(new THREE.SpriteMaterial({map:glow,color:0x659fff,transparent:true,opacity:.42,blending:THREE.AdditiveBlending,depthWrite:false})));coreGlow.scale.set(3.6,3.6,1);core.add(coreGlow);
  function path(points: THREE.Vector3[],color:number,speed=.21,missing=false) {
    const curve=new THREE.CatmullRomCurve3(points);
    if(missing){line(scene,curve.getPoints(60),color,.65,true);return;}
    mesh(new THREE.TubeGeometry(curve,60,.034,8,false),basic(color,.9),scene);
    mesh(new THREE.TubeGeometry(curve,60,.095,8,false),basic(color,.115),scene);
    const particles=[];
    const glowMat=own(new THREE.SpriteMaterial({map:glow,color,transparent:true,opacity:.85,blending:THREE.AdditiveBlending,depthWrite:false}));
    for(let i=0;i<4;i++){const obj=new THREE.Mesh(particleGeometry,basic(color));const halo=new THREE.Sprite(glowMat);halo.scale.set(.57,.57,1);obj.add(halo);scene.add(obj);particles.push({mesh:obj,phase:i/4});}
    tracks.push({curve,color,speed,particles});
    // Arrowheads at the destination face the actual spatial direction of movement.
    const end=curve.getPoint(.96), tangent=curve.getTangent(.96).normalize();
    const arrow=mesh(new THREE.ConeGeometry(.13,.27,10),basic(color,.88),scene,end);
    arrow.quaternion.setFromUnitVectors(V(0,1,0),tangent);
  }
  path([V(-1.6,1.15,6.9),V(-2.25,.55,5.1),V(-2.15,.65,3.4),V(-.65,1.1,1.3),V(0,1.45,.5)],BLUE,.24);
  path([V(0,1.25,6.8),V(.95,.62,5.1),V(1.85,.6,3.1),V(.55,1.12,1.25),V(0,1.45,.5)],AMBER,.22);
  path([V(1.6,1,7),V(2.5,.48,5.1),V(2.5,.39,3.12),V(.72,.7,1)],GREY,0,true);
  path([V(0,1.45,.5),V(-1.65,.58,-1.35),V(-1.9,.55,-3.45),V(-1.1,1.6,-4.95)],BLUE,.25);
  path([V(0,1.45,.5),V(1.6,.58,-1.35),V(2.1,.64,-3.7),V(1.9,1.6,-6.65)],AMBER,.22);
  path([V(.4,1.94,-5.95),V(-1.8,.73,-7.35),V(-1.9,.55,-9.5),V(-.4,1.72,-12.25)],BLUE,.23);
  path([V(.75,.58,-4.4),V(1.9,.56,-8.2),V(1.2,.62,-10.5),V(-.4,1.45,-12)],GREY,.19);

  // A concrete, fabricated evidence arrival. A larger identifiable packet travels to the provenance node.
  const eventCurve=new THREE.CatmullRomCurve3([V(0,1.25,6.8),V(.95,.62,5.1),V(1.85,.6,3.1),V(.55,1.12,1.25),V(0,1.45,.5),V(1.6,.58,-1.35),V(2.1,.64,-3.7),positions[2].clone().add(sourceB)]);
  const eventPacket=mesh(new THREE.SphereGeometry(.15,16,12),basic(0xffd29b),scene);
  const eventHalo=new THREE.Sprite(own(new THREE.SpriteMaterial({map:glow,color:AMBER,transparent:true,opacity:1,blending:THREE.AdditiveBlending,depthWrite:false})));eventHalo.scale.set(.94,.94,1);eventPacket.add(eventHalo);
  let evidenceEvent:EvidenceEvent="awaiting",eventStart=0;
  let selected=0,moving=true,disposed=false,visible=true,dirty=true;
  let yaw=0,pitch=0,hoverX=0,hoverY=0, elapsed=0;
  let desktop=true, last=performance.now(), frame=0, lastData=0;
  const cameraTarget = views[0].t.clone(), desiredPosition = views[0].p.clone(), desiredTarget=views[0].t.clone();
  const raycaster=new THREE.Raycaster(), pointer=new THREE.Vector2(), spherical=new THREE.Spherical();
  const drag={active:false,x:0,y:0,startX:0,startY:0,id:-1};
  camera.position.copy(views[0].p);camera.lookAt(cameraTarget);
  function setDesired() {
    const view=views[selected];desiredTarget.copy(view.t);
    const offset=view.p.clone().sub(view.t);
    spherical.setFromVector3(offset);
    spherical.theta+=yaw+hoverX*.045;spherical.phi=THREE.MathUtils.clamp(spherical.phi+pitch+hoverY*.018,.35,Math.PI/2-.05);
    if(!desktop) spherical.radius*=selected===0?Math.max(1.02,1.42*390/host.clientWidth):1.39;
    desiredPosition.setFromSpherical(spherical).add(view.t);
    dirty=true;
  }
  function resize() {
    const w=Math.max(2,host.clientWidth),h=Math.max(2,host.clientHeight);
    desktop=w>=850;renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,desktop?1.5:1));renderer.setSize(w,h,false);
    camera.aspect=w/h;camera.fov=desktop?43:55;
    // Offset the perspective frustum: cinematic world to the right on wide screens,
    // centrally framed on phones. These are 3D projection changes, not CSS translations.
    camera.clearViewOffset();
    if(desktop)camera.setViewOffset(w,h,-w*.19,h*.055,w,h);
    else camera.setViewOffset(w,h,-w*.055,-h*.015,w,h);
    camera.updateProjectionMatrix();setDesired();
    camera.position.copy(desiredPosition);cameraTarget.copy(desiredTarget);camera.lookAt(cameraTarget);
  }
  function select(index:number){
    selected=THREE.MathUtils.clamp(index,0,4);yaw=0;pitch=0;hoverX=0;hoverY=0;
    stageLabels.forEach((obj,i)=>{obj.visible=selected===0||selected===i+1;const width=selected===0?4.35:2.88;obj.scale.set(width,width*156/640,1);});
    stageHighlights.forEach((obj,i)=>{obj.visible=selected===0||selected===i+1;});
    applyEventVisual();
    reviewLabel.visible=selected===4;
    setDesired();host.dataset.station=String(selected);
  }
  function applyEventVisual(){
    const arrived=evidenceEvent==="conflict",graph=selected===3;
    nodeB.visible=arrived;newSourceLink.visible=arrived;contradiction.visible=arrived;pendingCore.visible=!arrived;
    activeLabel.visible=graph;unknownLabel.visible=graph;stoppedLabel.visible=graph&&arrived;conflictLabel.visible=graph&&arrived;incomingLabel.visible=graph&&!arrived;pendingLabel.visible=graph&&!arrived;
    eventPacket.visible=!arrived;host.dataset.evidenceState=evidenceEvent;dirty=true;
  }
  function replayEvidence(){evidenceEvent="awaiting";eventStart=elapsed;eventPacket.position.copy(eventCurve.getPoint(0));applyEventVisual();eventChanged(evidenceEvent);}
  function advanceEvidence(){evidenceEvent="conflict";eventPacket.position.copy(eventCurve.getPoint(1));applyEventVisual();eventChanged(evidenceEvent);}
  function motion(enabled:boolean){moving=enabled;dirty=true;}
  function pointerDown(event:PointerEvent) {
    if(event.button!==0 && event.pointerType==="mouse")return;
    drag.active=true;drag.x=event.clientX;drag.y=event.clientY;drag.startX=event.clientX;drag.startY=event.clientY;drag.id=event.pointerId;
    renderer.domElement.setPointerCapture?.(event.pointerId);
  }
  function pointerMove(event:PointerEvent) {
    if(drag.active && event.pointerId===drag.id){
      yaw=THREE.MathUtils.clamp(yaw-(event.clientX-drag.x)*.004,-.85,.85);
      pitch=THREE.MathUtils.clamp(pitch-(event.clientY-drag.y)*.003,-.30,.30);
      drag.x=event.clientX;drag.y=event.clientY;setDesired();
    } else if(moving && event.pointerType==="mouse") {
      const rect=renderer.domElement.getBoundingClientRect();hoverX=((event.clientX-rect.left)/rect.width-.5)*2;hoverY=((event.clientY-rect.top)/rect.height-.5)*2;setDesired();
    }
  }
  function pointerUp(event:PointerEvent) {
    if(!drag.active||event.pointerId!==drag.id)return;
    const distance=Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY);
    drag.active=false;
    renderer.domElement.releasePointerCapture?.(event.pointerId);
    if(distance<7){const rect=renderer.domElement.getBoundingClientRect();pointer.set((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height*2-1));raycaster.setFromCamera(pointer,camera);const hit=raycaster.intersectObjects(hits,true).find(h=>h.object.visible&&h.object.parent?.visible!==false);if(hit){let object:THREE.Object3D|null=hit.object;while(object&&object.userData.station===undefined)object=object.parent;if(object){host.dataset.lastPickedStation=String(object.userData.station);choose(object.userData.station as number);}}}
  }
  function pointerCancel(){drag.active=false;}
  function contextLost(event:Event){event.preventDefault();visible=false;host.dataset.webgl="lost";failed();}
  const dom=renderer.domElement;
  dom.addEventListener("pointerdown",pointerDown);dom.addEventListener("pointermove",pointerMove);dom.addEventListener("pointerup",pointerUp);dom.addEventListener("pointercancel",pointerCancel);dom.addEventListener("webglcontextlost",contextLost);
  const resizeObserver=new ResizeObserver(resize);resizeObserver.observe(host);
  const observer=new IntersectionObserver(entries=>{visible=entries[0]?.isIntersecting ?? true;dirty=true;});observer.observe(host);
  function update(now:number){
    if(disposed)return;
    frame=requestAnimationFrame(update);
    const dt=Math.min(.15,Math.max(0,(now-last)/1000));last=now;
    if(!visible||document.hidden)return;
    if(moving)elapsed+=dt;
    const blend=moving?1-Math.exp(-dt*3.45):1;
    const cameraNeedsMove=camera.position.distanceTo(desiredPosition)>.001||cameraTarget.distanceTo(desiredTarget)>.001;
    if(!dirty&&!moving&&!cameraNeedsMove)return;
    camera.position.lerp(desiredPosition,blend);cameraTarget.lerp(desiredTarget,blend);camera.lookAt(cameraTarget);
    rings[0].rotation.z=elapsed*.46;rings[1].rotation.x=1.6+elapsed*.29;rings[2].rotation.y=1.3+elapsed*.34;
    coreWire.rotation.y=elapsed*.38;coreCenter.rotation.set(elapsed*.35,elapsed*.42,0);
    stageHighlights.forEach((obj,i)=>{obj.scale.setScalar(1+(.012*Math.sin(elapsed*2+i)));});
    if(evidenceEvent==="awaiting"){
      const progress=Math.min(1,(elapsed-eventStart)/4.8);eventPacket.position.copy(eventCurve.getPointAt(progress));
      if(progress>=1)advanceEvidence();
    }
    for(const track of tracks)for(const particle of track.particles){particle.mesh.visible=track.color!==AMBER||evidenceEvent==="conflict";particle.mesh.position.copy(track.curve.getPointAt((elapsed*track.speed+particle.phase)%1));}
    renderer.render(scene,camera);dirty=false;
    // Local observability for deterministic browser verification. No analytics or network transmission.
    if(now-lastData>120||!moving||cameraNeedsMove){host.dataset.cameraPosition=camera.position.toArray().map(v=>v.toFixed(3)).join(",");host.dataset.cameraTarget=cameraTarget.toArray().map(v=>v.toFixed(3)).join(",");host.dataset.particlePosition=tracks[0].particles[0].mesh.position.toArray().map(v=>v.toFixed(3)).join(",");host.dataset.elapsed=elapsed.toFixed(3);host.dataset.eventPacketPosition=eventPacket.position.toArray().map(v=>v.toFixed(3)).join(",");host.dataset.projectedStations=JSON.stringify(positions.map(pos=>{const p=pos.clone().add(V(0,1.15,0)).project(camera);return [(p.x+1)*host.clientWidth/2,(1-p.y)*host.clientHeight/2];}));lastData=now;}
  }
  resize();select(0);replayEvidence();frame=requestAnimationFrame(update);
  return {select,motion,replayEvidence,advanceEvidence,dispose(){disposed=true;cancelAnimationFrame(frame);observer.disconnect();resizeObserver.disconnect();dom.removeEventListener("pointerdown",pointerDown);dom.removeEventListener("pointermove",pointerMove);dom.removeEventListener("pointerup",pointerUp);dom.removeEventListener("pointercancel",pointerCancel);dom.removeEventListener("webglcontextlost",contextLost);for(const item of owned)item.dispose();renderer.dispose();dom.remove();delete host.dataset.webgl;}};
}
