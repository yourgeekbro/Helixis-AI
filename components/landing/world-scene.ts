import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { FXAAShader } from "three/addons/shaders/FXAAShader.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export type EvidenceEvent = "awaiting" | "conflict";
export type WorldController = {
  select: (index: number) => void;
  motion: (enabled: boolean) => void;
  replayEvidence: () => void;
  advanceEvidence: () => void;
  dispose: () => void;
};
type Options = { choose: (index: number) => void; failed: () => void; eventChanged: (state: EvidenceEvent) => void };
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const WHITE = 0xd7e8ff, BLUE = 0x7eaefa, AMBER = 0xffb878;
const views = [
  { p: V(6.3, 2.45, 11.5), t: V(0, 0, 0) },
  { p: V(9.5, 2.3, 9.5), t: V(.1, .1, 0) },
  { p: V(2.8, 1.35, 8.3), t: V(0, .10, 0) },
  { p: V(8.3, 2.7, 9.0), t: V(.35, .25, 0) },
  { p: V(3.1, 2.7, 13.6), t: V(0, -.1, 0) },
];

export function createClinicalWorld(host: HTMLDivElement, { choose, failed, eventChanged }: Options): WorldController {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.27;
  const dom = renderer.domElement;
  dom.className = "clinical-world-canvas"; dom.setAttribute("aria-hidden", "true");
  host.appendChild(dom);
  host.dataset.webgl = "ready"; host.dataset.geometry = "three-dimensional";
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05070d);
  const camera = new THREE.PerspectiveCamera(37, 1, .1, 120);
  const owned = new Set<{ dispose: () => void }>();
  const own = <T extends { dispose: () => void }>(obj: T) => { owned.add(obj); return obj; };
  const color = (hex: number, intensity = 1) => new THREE.Color(hex).multiplyScalar(intensity);
  const basic = (hex: number, intensity = 1, opacity = 1) => own(new THREE.MeshBasicMaterial({ color: color(hex, intensity), transparent: opacity < 1, opacity, depthWrite: opacity === 1 }));
  function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, at = V(0, 0, 0)) {
    const obj = new THREE.Mesh(own(geometry), material); obj.position.copy(at); parent.add(obj); return obj;
  }
  function texture(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d"); if (!ctx) throw Error("Procedural texture unavailable");
    paint(ctx); const result = own(new THREE.CanvasTexture(canvas)); result.colorSpace = THREE.SRGBColorSpace; return result;
  }
  // Original procedural studio reflection light, not a fetched HDRI or external asset.
  const envTexture = texture(512, 256, ctx => {
    const base = ctx.createLinearGradient(0, 0, 512, 256);
    base.addColorStop(0, "#111b2b"); base.addColorStop(.5, "#050912"); base.addColorStop(1, "#213452");
    ctx.fillStyle = base; ctx.fillRect(0, 0, 512, 256);
    for (const [x, y, w, h] of [[65, 22, 85, 20], [355, 40, 120, 17], [231, 150, 25, 90]]) {
      const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, "#273c60"); g.addColorStop(.5, "#e5efff"); g.addColorStop(1, "#273c60");
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    }
  });
  envTexture.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = own(pmrem.fromEquirectangular(envTexture)); pmrem.dispose(); scene.environment = envTarget.texture;
  scene.add(new THREE.HemisphereLight(0xc7dfff, 0x101827, 1.65));
  const key = new THREE.DirectionalLight(0xd6e6ff, 3.45); key.position.set(-4, 7, 7); scene.add(key);
  const rim = new THREE.DirectionalLight(0x5b91ff, 3.1); rim.position.set(7, 2, -5); scene.add(rim);
  const glow = texture(128, 128, ctx => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(.2, "rgba(255,255,255,.67)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  });
  const atmosphere = new THREE.Sprite(own(new THREE.SpriteMaterial({ map: glow, color: 0x1c438b, transparent: true, opacity: .23, depthWrite: false, blending: THREE.AdditiveBlending })));
  atmosphere.scale.set(16, 16, 1); atmosphere.position.set(0, 0, -5); scene.add(atmosphere);
  const gl = renderer.getContext();
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const software = Boolean(debug && /swiftshader|llvmpipe|software/i.test(String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))));
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const bloom = new UnrealBloomPass(new THREE.Vector2(640, 400), .58, .42, .86);
  const output = new OutputPass();
  const fxaa = new ShaderPass(FXAAShader);
  composer.addPass(renderPass); composer.addPass(bloom); composer.addPass(output); composer.addPass(fxaa);
  own(composer); own(bloom); own(output); own(fxaa);

  let seed = 12713;
  function random() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  function outline(w: number, h: number, r: number) {
    const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
  }
  function bend(x: number, y: number, z: number) { return V(x + .10 * Math.sin(y * .9), y, z + .34 * Math.sin(y * .58) * Math.cos(x * .72) + .13 * Math.sin(x * 1.7)); }
  const sculpture = new THREE.Group(); sculpture.rotation.set(-.14, .24, -.16); scene.add(sculpture);
  const plateGeometry = own(new THREE.ExtrudeGeometry(outline(3.6, 5.8, .64), {
    depth: .105, bevelEnabled: true, bevelSegments: 4, steps: 1, bevelSize: .045, bevelThickness: .027, curveSegments: 26,
  }));
  plateGeometry.translate(0, 0, -.0525);
  const attr = plateGeometry.attributes.position;
  for (let i = 0; i < attr.count; i++) { const p = bend(attr.getX(i), attr.getY(i), attr.getZ(i)); attr.setXYZ(i, p.x, p.y, p.z); }
  plateGeometry.computeVertexNormals();
  const contour = outline(3.62, 5.82, .65).getPoints(34).map(p => bend(p.x, p.y, .092));
  const contourGeo = own(new THREE.BufferGeometry().setFromPoints(contour));
  const plates: { group: THREE.Group; at: THREE.Vector3; rotation: number; material: THREE.MeshPhysicalMaterial; edge: THREE.LineBasicMaterial; baseColor: THREE.Color; edgeColor: THREE.Color; baseOpacity: number; }[] = [];
  const pickables: THREE.Object3D[] = [];
  const count = 15;
  for (let i = 0; i < count; i++) {
    const g = new THREE.Group(); const t = i / (count - 1), scale = .66 + .34 * Math.pow(Math.sin(Math.PI * t), .72);
    g.scale.set(scale, scale, 1); g.position.set(.40 * Math.sin(t * Math.PI * 2), .28 * Math.cos(t * Math.PI * 2), (i - (count - 1) / 2) * .285);
    g.rotation.z = (i - (count - 1) / 2) * .066;
    const material = own(new THREE.MeshPhysicalMaterial({
      color: i % 5 === 0 ? 0x5a7da6 : 0x263e60, metalness: .43, roughness: .13, clearcoat: 1, clearcoatRoughness: .08,
      transparent: true, opacity: i % 5 === 0 || i === count - 1 ? .135 : .045 + (i % 4) * .003, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.45,
    }));
    const plate = new THREE.Mesh(plateGeometry, material); g.add(plate); plate.userData.chapter = i >= 9 ? 3 : 1; pickables.push(plate);
    const edge = own(new THREE.LineBasicMaterial({ color: color(i % 3 === 0 ? 0xc7e0ff : 0x7198c9, i % 3 === 0 ? 1.65 : 1.12), transparent: true, opacity: i % 3 === 0 ? .58 : .35 }));
    g.add(new THREE.LineLoop(contourGeo, edge));
    // Original, abstract etching of data rows — no patient details or invented output.
    if (i % 2 === 0) {
      const marks: number[] = [], colors: number[] = [];
      const c = new THREE.Color(i % 4 === 0 ? 0xcbe5ff : 0x6396df);
      function segment(x1: number, y1: number, x2: number, y2: number) {
        marks.push(...bend(x1, y1, .105).toArray(), ...bend(x2, y2, .105).toArray()); colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
      for (let j = 0; j < 9; j++) {
        const y = 1.85 - j * .36, x = -1.22 + random() * .16, len = .6 + random() * 1.75;
        segment(x, y, x + len, y);
        for (let k = 0; k < 3; k++) segment(-1.22 + k * .11, y + .095, -1.175 + k * .11, y + .095);
      }
      const geo = own(new THREE.BufferGeometry()); geo.setAttribute("position", new THREE.Float32BufferAttribute(marks, 3)); geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
      g.add(new THREE.LineSegments(geo, own(new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .34, depthWrite: false }))));
    }
    sculpture.add(g);
    plates.push({ group: g, at: g.position.clone(), rotation: g.rotation.z, material, edge, baseColor: material.color.clone(), edgeColor: edge.color.clone(), baseOpacity: material.opacity });
  }
  // The core is a smoothly curved optical lens, not a polygonal atom or toy console.
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= 64; i++) { const t = i / 64; profile.push(new THREE.Vector2(.13 + 1.03 * Math.pow(Math.sin(Math.PI * t), .84), -2.4 + t * 4.8)); }
  const lensMat = own(new THREE.ShaderMaterial({
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
    uniforms: { time: { value: 0 }, conflict: { value: 0 } },
    vertexShader: "varying vec3 vNormal;varying vec3 vView;varying vec3 vP;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vNormal=normalize(normalMatrix*normal);vView=normalize(-mv.xyz);vP=position;gl_Position=projectionMatrix*mv;}",
    fragmentShader: "uniform float time;uniform float conflict;varying vec3 vNormal;varying vec3 vView;varying vec3 vP;void main(){float f=pow(1.-abs(dot(normalize(vNormal),normalize(vView))),3.2);float sweep=pow(max(0.,sin(vP.y*3.-time*.55)),18.);float seam=conflict*exp(-abs(vP.x-.18)*12.)*.28;vec3 c=mix(vec3(.06,.20,.43),vec3(.65,.82,1.4),f)+sweep*vec3(.12,.29,.64)+seam*vec3(1.2,.48,.1);gl_FragColor=vec4(c,.055+f*.36+sweep*.035+seam*.07);}",
  }));
  const lens = mesh(new THREE.LatheGeometry(profile, 80), lensMat, sculpture); lens.userData.chapter = 2; pickables.push(lens);
  const glassCore = new THREE.Mesh(lens.geometry, own(new THREE.MeshPhysicalMaterial({color:0x8db4d8,metalness:.32,roughness:.11,clearcoat:1,clearcoatRoughness:.08,transparent:true,opacity:.115,side:THREE.DoubleSide,depthWrite:false,envMapIntensity:1.5})));glassCore.scale.setScalar(1.012);sculpture.add(glassCore);
  for (let i = 0; i < 8; i++) {
    const y = -2.05 + i * .55, r = 1.07 * Math.sqrt(Math.max(.08, 1 - (y / 2.5) ** 2)), pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 96; k++) { const a = k / 96 * Math.PI * 2; pts.push(V(r * Math.cos(a), y, r * Math.sin(a))); }
    sculpture.add(new THREE.Line(own(new THREE.BufferGeometry().setFromPoints(pts)), own(new THREE.LineBasicMaterial({ color: color(i % 4 === 0 ? WHITE : 0x537dab, i % 4 === 0 ? 1.5 : 1), transparent: true, opacity: i % 4 === 0 ? .29 : .13 }))));
  }

  // Fine coherent fiber-optic trajectories converge through the aperture.
  const paths: THREE.CatmullRomCurve3[] = [];
  const samples: THREE.Vector3[][] = [];
  const fiberGroup = new THREE.Group(); scene.add(fiberGroup);
  for (let i = 0; i < 48; i++) {
    const r = (i - 23.5) / 23.5, ph = random() * Math.PI * 2, y0 = -1.8 + r * 2.6, z0 = 2.0 + .83 * Math.sin(ph);
    const curve = new THREE.CatmullRomCurve3([
      V(-10.5, y0, z0), V(-6.0, y0 * .9 + .4, z0 * .65 + 1.0), V(-2.8, -.8 + r * 1.25, 1.75 + r * .8),
      V(-.95, .3 + r * .75, 1.25 + r * .55), V(.15, .85 + r * .56, -.2 + r * .56), V(1.85, 1.05 + r * .9, -1.1 + r * .76),
      V(5.05, 1.6 + r * 2.0, -2.3 + r * 1.3), V(10.5, 1.8 + r * 3, -3.2 + r * 1.8),
    ]);
    paths.push(curve); samples.push(curve.getSpacedPoints(160));
    const tint = i % 8 === 0 ? 0xe5f0ff : i % 4 === 0 ? 0x8eb8ff : 0x3462a2;
    const opacity = i % 8 === 0 ? .61 : i % 4 === 0 ? .29 : .13;
    fiberGroup.add(new THREE.Line(own(new THREE.BufferGeometry().setFromPoints(curve.getPoints(144))), own(new THREE.LineBasicMaterial({ color: color(tint, i % 8 === 0 ? 1.8 : 1), transparent: true, opacity, depthWrite: false }))));
    if (i % 17 === 0) mesh(new THREE.TubeGeometry(curve, 144, .014, 6, false), basic(tint, 2.0, .70), fiberGroup);
  }
  const particleCount = 180, pos = new Float32Array(particleCount * 3), cols = new Float32Array(particleCount * 3), sizes = new Float32Array(particleCount);
  const phases: { path: number; offset: number; speed: number }[] = [];
  for (let i = 0; i < particleCount; i++) {
    phases.push({ path: Math.floor(random() * paths.length), offset: random(), speed: .09 + random() * .12 });
    const c = new THREE.Color(i % 5 === 0 ? 0xe1edff : 0x7caced); cols.set([c.r, c.g, c.b], i * 3); sizes[i] = 1.9 + random() * 4.4;
  }
  const particlesGeo = own(new THREE.BufferGeometry()); particlesGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); particlesGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3)); particlesGeo.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
  const particleMat = own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: "attribute float size;attribute vec3 color;varying vec3 vColor;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vColor=color;gl_Position=projectionMatrix*mv;gl_PointSize=size*12./max(3.,-mv.z);}",
    fragmentShader: "varying vec3 vColor;void main(){float d=length(gl_PointCoord-.5)*2.;float a=pow(max(0.,1.-d),2.3);gl_FragColor=vec4(vColor*2.,a);}",
  }));
  const particles = new THREE.Points(particlesGeo, particleMat); scene.add(particles);
  const cloudPos = new Float32Array(440 * 3), cloudColor = new Float32Array(440 * 3);
  for (let i = 0; i < 440; i++) {
    const theta = random() * Math.PI * 2, rad = 2.5 + random() * 9, y = (random() - .5) * 13;
    cloudPos.set([Math.cos(theta) * rad, y, Math.sin(theta) * rad], i * 3);
    const c = new THREE.Color(i % 6 === 0 ? 0xaec7f5 : 0x3e5b8b); cloudColor.set([c.r, c.g, c.b], i * 3);
  }
  const cloudGeo = own(new THREE.BufferGeometry()); cloudGeo.setAttribute("position", new THREE.BufferAttribute(cloudPos, 3)); cloudGeo.setAttribute("color", new THREE.BufferAttribute(cloudColor, 3));
  scene.add(new THREE.Points(cloudGeo, own(new THREE.PointsMaterial({ vertexColors: true, size: .026, transparent: true, opacity: .54, depthWrite: false }))));

  // Replayable concrete evidence arrival. The amber path is only established after its packet reaches the aperture.
  const eventCurve = new THREE.CatmullRomCurve3([V(-9, -2.7, 2.3), V(-5, -1.5, 2.2), V(-2.1, -.9, 1.4), V(-.1, .45, .5)]);
  const conflictCurve = new THREE.CatmullRomCurve3([V(-.1, .45, .5), V(.9, -.45, .8), V(2.0, -.87, -.1), V(5.2, -1.4, -1.1), V(9, -2.4, -1.7)]);
  const activeTrace = mesh(new THREE.TubeGeometry(paths[16], 144, .018, 8, false), basic(WHITE, 2.1, .85), scene);
  const conflictTrace = mesh(new THREE.TubeGeometry(conflictCurve, 144, .020, 8, false), basic(AMBER, 2.2, .86), scene); conflictTrace.userData.chapter = 3; pickables.push(conflictTrace);
  const conflictHalo = mesh(new THREE.TubeGeometry(conflictCurve, 144, .075, 8, false), basic(AMBER, 1, .055), scene);
  const eventPacket = mesh(new THREE.SphereGeometry(.075, 16, 12), basic(0xd4e8ff, 3.4), scene);
  const halo = new THREE.Sprite(own(new THREE.SpriteMaterial({ map: glow, color: BLUE, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false })));
  halo.scale.set(.74, .74, 1); eventPacket.add(halo);
  const arrivalPulse = new THREE.Sprite(own(new THREE.SpriteMaterial({ map: glow, color: AMBER, transparent: true, opacity: .52, blending: THREE.AdditiveBlending, depthWrite: false })));
  arrivalPulse.position.copy(eventCurve.getPoint(1)); arrivalPulse.scale.set(.95, .95, 1); scene.add(arrivalPulse);

  let selected = 0, moving = true, disposed = false, visible = true, dirty = true, desktop = true, useBloom = true;
  let elapsed = 0, eventStart = 0, evidenceEvent: EvidenceEvent = "awaiting", yaw = 0, pitch = 0, hoverX = 0, hoverY = 0;
  let last = performance.now(), lastRendered = 0, frame = 0, lastData = 0;
  const cameraTarget = views[0].t.clone(), desiredPosition = views[0].p.clone(), desiredTarget = views[0].t.clone();
  const spherical = new THREE.Spherical(), raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const temp = V(0, 0, 0), dest = V(0, 0, 0), tint = new THREE.Color();
  const drag = { active: false, x: 0, y: 0, startX: 0, startY: 0, id: -1 };
  camera.position.copy(views[0].p); camera.lookAt(cameraTarget);
  function updateDesired() {
    const view = views[selected]; desiredTarget.copy(view.t);
    const offset = temp.copy(view.p).sub(view.t);
    spherical.setFromVector3(offset); spherical.theta += yaw + hoverX * .06;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + pitch + hoverY * .026, .40, Math.PI / 2 + .14);
    if (!desktop) spherical.radius *= Math.max(1.22, 1.36 * 390 / host.clientWidth);
    desiredPosition.setFromSpherical(spherical).add(view.t); dirty = true;
  }
  function resize() {
    const w = Math.max(2, host.clientWidth), h = Math.max(2, host.clientHeight);
    desktop = w >= 800; useBloom = true;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, desktop && !software ? 1.35 : 1));
    renderer.setSize(w, h, false); const ratio = software ? .92 : Math.min(window.devicePixelRatio || 1, 1.25); composer.setPixelRatio(ratio); composer.setSize(w, h);
    fxaa.uniforms.resolution.value.set(1 / (w * ratio), 1 / (h * ratio));
    camera.aspect = w / h; camera.fov = desktop ? 37 : 55; camera.clearViewOffset();
    camera.setViewOffset(w, h, desktop ? -w * .18 : 0, desktop ? h * .018 : -h * .105, w, h);
    camera.updateProjectionMatrix(); updateDesired(); camera.position.copy(desiredPosition); cameraTarget.copy(desiredTarget); camera.lookAt(cameraTarget); dirty = true;
  }
  function applyEvent() {
    const arrived = evidenceEvent === "conflict";
    conflictTrace.visible = arrived; conflictHalo.visible = arrived; arrivalPulse.visible = arrived; eventPacket.visible = !arrived;
    if (!arrived) { for (const plate of plates) { plate.edge.color.copy(plate.edgeColor); plate.material.color.copy(plate.baseColor); } lensMat.uniforms.conflict.value = 0; }
    host.dataset.evidenceState = evidenceEvent; dirty = true; eventChanged(evidenceEvent);
  }
  function replayEvidence() { evidenceEvent = "awaiting"; eventStart = elapsed; eventPacket.position.copy(eventCurve.getPoint(0)); applyEvent(); }
  function advanceEvidence() { evidenceEvent = "conflict"; eventPacket.position.copy(eventCurve.getPoint(1)); applyEvent(); }
  function select(index: number) {
    selected = THREE.MathUtils.clamp(index, 0, 4); yaw = 0; pitch = 0; hoverX = 0; hoverY = 0;
    host.dataset.station = String(selected); updateDesired();
  }
  function motion(enabled: boolean) { moving = enabled; dirty = true; }
  function down(event: PointerEvent) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    drag.active = true; drag.x = event.clientX; drag.y = event.clientY; drag.startX = event.clientX; drag.startY = event.clientY; drag.id = event.pointerId;
    dom.setPointerCapture?.(event.pointerId);
  }
  function move(event: PointerEvent) {
    if (drag.active && event.pointerId === drag.id) {
      yaw = THREE.MathUtils.clamp(yaw - (event.clientX - drag.x) * .0035, -.75, .75);
      pitch = THREE.MathUtils.clamp(pitch - (event.clientY - drag.y) * .0025, -.30, .30);
      drag.x = event.clientX; drag.y = event.clientY; updateDesired();
    } else if (moving && event.pointerType === "mouse") {
      const rect = dom.getBoundingClientRect(); hoverX = (event.clientX - rect.left) / rect.width - .5; hoverY = (event.clientY - rect.top) / rect.height - .5; updateDesired();
    }
  }
  function up(event: PointerEvent) {
    if (!drag.active || drag.id !== event.pointerId) return;
    drag.active = false; dom.releasePointerCapture?.(event.pointerId);
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) {
      const rect = dom.getBoundingClientRect(); pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height * 2 - 1)); raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(pickables, false).find(x => x.object.visible);
      if (hit) { const next = selected === 0 ? 1 : selected === 1 ? 2 : selected === 2 ? 3 : selected === 3 ? 4 : 0; host.dataset.lastPickedStation = String(next); choose(next); }
    }
  }
  function cancel() { drag.active = false; }
  function lost(event: Event) { event.preventDefault(); visible = false; host.dataset.webgl = "lost"; failed(); }
  dom.addEventListener("pointerdown", down); dom.addEventListener("pointermove", move); dom.addEventListener("pointerup", up); dom.addEventListener("pointercancel", cancel); dom.addEventListener("webglcontextlost", lost);
  const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(host);
  const observer = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? true; dirty = true; }); observer.observe(host);
  function update(now: number) {
    if (disposed) return;
    frame = requestAnimationFrame(update);
    if (!visible || document.hidden) { last = now; return; }
    if (moving && !dirty && now - lastRendered < (software ? 95 : desktop ? 30 : 42)) return;
    const dt = Math.min(.17, Math.max(0, (now - last) / 1000)); last = now;
    if (moving) elapsed += dt;
    const blend = moving ? 1 - Math.exp(-dt * 3.0) : 1, arrived = evidenceEvent === "conflict";
    const cameraNeedsMove = camera.position.distanceTo(desiredPosition) > .001 || cameraTarget.distanceTo(desiredTarget) > .001;
    if (!dirty && !moving && !cameraNeedsMove) return;
    camera.position.lerp(desiredPosition, blend); cameraTarget.lerp(desiredTarget, blend); camera.lookAt(cameraTarget);
    const fan = selected === 1 ? 2.03 : selected === 2 ? .56 : selected === 3 ? 1.42 : selected === 4 ? .84 : 1;
    for (let i = 0; i < plates.length; i++) {
      const plate = plates[i], off = (i - 7) / 7;
      dest.copy(plate.at); dest.z *= fan;
      const cluster=Math.floor(i/5)-1;
      if (selected === 1) { dest.x += cluster * 1.25; dest.z += cluster * .32; dest.y += off * .48; }
      if (selected === 3) { const side=i<7?-1:1; dest.x += side*(arrived?.92:.38); dest.z += side*.24; }
      if (selected === 4) { dest.x += cluster * 1.30; dest.z += cluster*.16; dest.y += cluster*.35; }
      plate.group.position.lerp(dest, blend);
      plate.group.rotation.z = THREE.MathUtils.lerp(plate.group.rotation.z, plate.rotation + (selected === 1 ? off*.24 : selected===4 ? -plate.rotation*.72 : 0), blend);
      plate.group.rotation.y=THREE.MathUtils.lerp(plate.group.rotation.y, selected===1?cluster*.19:selected===3?(i<7?-.16:.16)*(arrived?1.4:.55):selected===4?cluster*.17:0,blend);
      const emphasis = selected === 3 && arrived && i >= 9 && i <= 11;
      plate.edge.color.lerp(emphasis ? tint.set(AMBER).multiplyScalar(1.3) : plate.edgeColor, blend);
      plate.material.color.lerp(emphasis ? tint.set(0x72513c) : plate.baseColor, blend);
      const pendingLayer=selected===3&&!arrived&&i>=9&&i<=11;
      plate.material.opacity=THREE.MathUtils.lerp(plate.material.opacity, pendingLayer?.025:emphasis?Math.max(.12,plate.baseOpacity):plate.baseOpacity,blend);
    }
    sculpture.rotation.y = THREE.MathUtils.lerp(sculpture.rotation.y, .24 + (moving ? Math.sin(elapsed * .23) * .10 : 0) + (selected === 1 ? -.19 : selected === 4 ? .26 : 0), blend);
    sculpture.rotation.x = THREE.MathUtils.lerp(sculpture.rotation.x, -.14 + (selected === 2 ? .10 : selected === 4 ? .16 : 0), blend);
    lensMat.uniforms.time.value = elapsed; lensMat.uniforms.conflict.value = THREE.MathUtils.lerp(lensMat.uniforms.conflict.value as number, arrived && selected >= 3 ? 1 : 0, blend);
    if (!arrived) {
      const progress = Math.min(1, (elapsed - eventStart) / 4.8); eventPacket.position.copy(eventCurve.getPointAt(progress));
      if (progress >= 1) advanceEvidence();
    }
    const first = V(0, 0, 0);
    for (let i = 0; i < particleCount; i++) {
      const d = phases[i], sampled = samples[d.path], index = ((d.offset + elapsed * d.speed) % 1) * (sampled.length - 1), a = Math.floor(index), b = Math.min(sampled.length - 1, a + 1);
      temp.copy(sampled[a]).lerp(sampled[b], index - a); pos.set(temp.toArray(), i * 3); if (i === 0) first.copy(temp);
    }
    particlesGeo.attributes.position.needsUpdate = true;
    if (useBloom) composer.render(); else renderer.render(scene, camera);
    lastRendered = now; dirty = false;
    if (now - lastData > 140 || !moving || cameraNeedsMove) {
      // Local diagnostic state proves actual XYZ camera motion and a specific packet arriving; nothing is transmitted.
      host.dataset.cameraPosition = camera.position.toArray().map(v => v.toFixed(3)).join(",");
      host.dataset.cameraTarget = cameraTarget.toArray().map(v => v.toFixed(3)).join(",");
      host.dataset.particlePosition = first.toArray().map(v => v.toFixed(3)).join(",");
      host.dataset.eventPacketPosition = eventPacket.position.toArray().map(v => v.toFixed(3)).join(",");
      host.dataset.elapsed = elapsed.toFixed(3);
      const projected = V(0, 0, 0).project(camera);
      host.dataset.projectedAperture = JSON.stringify([(projected.x + 1) * host.clientWidth / 2, (1 - projected.y) * host.clientHeight / 2]);
      host.dataset.activeTrace = String(activeTrace.visible);
      host.dataset.conflictTrace = String(conflictTrace.visible);
      lastData = now;
    }
  }
  resize(); select(0); replayEvidence(); frame = requestAnimationFrame(update);
  return {
    select, motion, replayEvidence, advanceEvidence,
    dispose() {
      disposed = true; cancelAnimationFrame(frame); observer.disconnect(); resizeObserver.disconnect();
      dom.removeEventListener("pointerdown", down); dom.removeEventListener("pointermove", move); dom.removeEventListener("pointerup", up); dom.removeEventListener("pointercancel", cancel); dom.removeEventListener("webglcontextlost", lost);
      for (const item of owned) item.dispose(); renderer.dispose(); dom.remove(); delete host.dataset.webgl;
    },
  };
}
