// The 3D aquarium: Three.js scene with paper-cutout fish swimming in a tank.
import * as THREE from 'three';
import { buildReefs, buildSeaFloor, FarSchools } from './ocean';

const TAP_DURATION = 3; // seconds a fish keeps heading to a tap
const SEGMENTS = 20; // mesh columns along the fish body
const WATER = new THREE.Color('#1670a0');
// ShaderMaterials write colours as-is, so they need the colour in sRGB.
const WATER_SRGB = WATER.clone().convertLinearToSRGB();
const CAM_Z = 10;
const FOV = 45;
const CAM_PITCH = 0.19; // camera looks slightly down, so the surface seen from below looks flatter
const BACK_Z = -1.5; // back of the swimmable volume
const FRONT_Z = 3.5; // closest a fish may come to the camera
const MID_Z = (BACK_Z + FRONT_Z) / 2;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Light fades with depth in real water: patch three.js fog so its colour gets brighter
 * near the surface and darker near the bottom (by world height).
 */
function installDepthFog() {
  const C = THREE.ShaderChunk;
  if (C.fog_fragment.includes('vFogY')) return;
  C.fog_pars_vertex = '#ifdef USE_FOG\n  varying float vFogDepth;\n  varying float vFogY;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n  vFogDepth = - mvPosition.z;\n  vFogY = (inverse(viewMatrix) * mvPosition).y;\n#endif';
  C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth;\n  varying float vFogY;');
  C.fog_fragment = C.fog_fragment.replace(
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    'vec3 fogC = fogColor * mix(0.6, 1.25, smoothstep(-4.0, 3.5, vFogY));\n  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogC, fogFactor );',
  );
}
const tanHalf = Math.tan(THREE.MathUtils.degToRad(FOV / 2));

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft vertical light beam. */
const rayTexture = () => canvasTexture(64, 256, (ctx) => {
  const v = ctx.createLinearGradient(0, 0, 0, 256);
  v.addColorStop(0, 'rgba(255,255,255,0.35)');
  v.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, 64, 256);
  ctx.globalCompositeOperation = 'destination-in';
  const hg = ctx.createLinearGradient(0, 0, 64, 0);
  hg.addColorStop(0, 'rgba(0,0,0,0)');
  hg.addColorStop(0.5, 'rgba(0,0,0,1)');
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, 64, 256);
});

const blobTexture = () => canvasTexture(64, 64, (ctx) => {
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,20,30,0.55)');
  g.addColorStop(1, 'rgba(0,20,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
});

const bubbleTexture = () => canvasTexture(64, 64, (ctx) => {
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 4;
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.beginPath();
  ctx.arc(32, 32, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.arc(22, 22, 6, 0, Math.PI * 2);
  ctx.fill();
});

const sandTexture = () => {
  const t = canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = '#d8c189';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2500; i++) {
      ctx.fillStyle = ['#c7ad72', '#e8d7a6', '#b99d62', '#f1e4bd'][i % 4];
      ctx.fillRect(Math.random() * 256, Math.random() * 256, rand(1, 3), rand(1, 3));
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(24, 16);
  return t;
};

/** Animated caustic light pattern, added on top of the sand. */
const causticMaterial = () => new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { uTime: { value: 0 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying float vDepth;
    void main() {
      vUv = uv;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vDepth = -mv.z;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    varying vec2 vUv;
    varying float vDepth;
    float layer(vec2 p, float t) {
      for (int i = 0; i < 3; i++) {
        p += vec2(sin(p.y * 1.3 + t), cos(p.x * 1.1 - t * 0.9)) * 0.6;
      }
      return pow(abs(sin(p.x) * sin(p.y)), 0.2);
    }
    void main() {
      vec2 p = vUv * 14.0;
      float c = 1.0 - layer(p, uTime * 0.8) * layer(p * 1.3 + 3.0, uTime * 0.6);
      c = smoothstep(0.35, 1.0, c);
      float fade = clamp(1.0 - (vDepth - 6.0) / 12.0, 0.0, 1.0);
      gl_FragColor = vec4(vec3(0.75, 0.95, 1.0) * c * 0.35 * fade, 1.0);
    }`,
});

/** Seaweed that sways; geometry is a tapered strip, motion in the vertex shader. */
function seaweedMaterial(color: THREE.Color, phase: number) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uPhase: { value: phase },
      uColor: { value: color },
      uFog: { value: WATER_SRGB },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPhase;
      varying float vY;
      varying float vDepth;
      void main() {
        vec3 p = position;
        float h = uv.y;
        p.x *= 1.0 - h * 0.75;
        p.x += sin(uTime * 1.4 + uPhase + h * 3.0) * 0.35 * h * h;
        p.z += cos(uTime * 1.1 + uPhase + h * 2.0) * 0.2 * h * h;
        vY = h;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uFog;
      varying float vY;
      varying float vDepth;
      void main() {
        vec3 c = uColor * (0.6 + 0.6 * vY);
        float fog = 1.0 - exp(-pow(max(vDepth - 6.0, 0.0) * 0.09, 2.0));
        gl_FragColor = vec4(mix(c, uFog, fog), 1.0);
      }`,
  });
}

const TANK_FRONT = 4; // the water line is drawn at this depth (like the front of a cross-section)
const FAR_Z = -85; // far end of the ocean
const FOOD_SINK = 0.35; // units per second
const FOOD_LIFE = 12; // seconds a pellet stays before dissolving

/** Sky seen above the water line. */
const skyTexture = () => canvasTexture(512, 256, (ctx) => {
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#7cc8f2');
  g.addColorStop(1, '#dff3ff');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (let c = 0; c < 5; c++) {
    const x = rand(20, 490), y = rand(40, 200);
    for (let k = 0; k < 5; k++) {
      ctx.beginPath();
      ctx.arc(x + k * 14 - 28, y + Math.sin(k) * 5, rand(10, 18), 0, Math.PI * 2);
      ctx.fill();
    }
  }
});

/** Underside of the water surface: bright, shimmering, slightly see-through. */
/**
 * Underside of the water surface. Looking up steeply you see bright light coming through
 * a rippling surface; towards the horizon the surface reflects the deep water instead
 * (total internal reflection), so it darkens into the fog.
 */
const surfaceMaterial = () => new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  transparent: true,
  depthWrite: false,
  uniforms: { uTime: { value: 0 }, uFog: { value: WATER_SRGB }, uFront: { value: TANK_FRONT } },
  vertexShader: /* glsl */ `
    uniform float uTime;
    uniform float uFront;
    varying vec2 vP;
    varying float vDepth;
    void main() {
      vec3 p = position;
      vP = (modelMatrix * vec4(p, 1.0)).xz;
      // Same wave as the water line at the front edge, so both stay joined; extra ripples further back.
      float k = clamp((uFront - vP.y) / 3.0, 0.0, 1.0);
      float lineWave = sin(vP.x * 2.2 + uTime * 2.0) * 0.05 + sin(vP.x * 5.1 - uTime * 2.7) * 0.02;
      p.z += lineWave * (1.0 - 0.5 * k) + k * (sin(vP.x * 1.7 + uTime * 1.6) * 0.05 + sin(vP.y * 2.3 + uTime * 1.2) * 0.04);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vDepth = -mv.z;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform vec3 uFog;
    varying vec2 vP;
    varying float vDepth;
    // Cheap caustic-like web: bright thin lines where warped sine waves meet.
    float web(vec2 p, float t) {
      for (int i = 0; i < 3; i++) {
        p += vec2(sin(p.y * 1.4 + t), cos(p.x * 1.2 - t * 0.8)) * 0.5;
      }
      return pow(1.0 - abs(sin(p.x) * sin(p.y)), 6.0);
    }
    void main() {
      vec2 p = vP * 1.6;
      float t = uTime * 0.6;
      float w = web(p, t) * 0.6 + web(p * 1.9 + 4.0, t * 1.3) * 0.4;
      float near = 1.0 - smoothstep(4.0, 22.0, vDepth);
      vec3 deepRefl = uFog * 0.85;
      vec3 lit = vec3(0.42, 0.78, 0.88) + vec3(0.55, 0.45, 0.35) * w * 0.9;
      vec3 c = mix(deepRefl, lit, near);
      float fog = 1.0 - exp(-pow(vDepth * 0.04, 2.0));
      gl_FragColor = vec4(mix(c, uFog, fog), mix(0.92, 1.0, fog));
    }`,
});

interface Food {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  age: number;
  eaten: boolean;
}

export class Fish {
  group = new THREE.Group();
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  dragged = false;
  dragTarget = new THREE.Vector3();
  removing = 0;
  /** Its id in the saved drawings, once saved. */
  saved: Promise<number | null> | null = null;
  private base: Float32Array;
  len: number;
  pos: THREE.Vector3;
  vel = new THREE.Vector3();
  private target = new THREE.Vector3();
  private cruise = rand(0.9, 1.4);
  private wanderTimer = 0;
  private chaseTimer = 0;
  private yaw = 0;
  private side = 0;
  private phase = rand(0, Math.PI * 2);
  private gulp = 0;
  private aq: Aquarium;

  constructor(texture: THREE.Texture, aspect: number, aq: Aquarium, shadowTex: THREE.Texture) {
    this.aq = aq;
    this.len = aq.fishSize * rand(0.85, 1.1);
    const h = this.len / aspect;
    const geo = new THREE.PlaneGeometry(this.len, h, SEGMENTS, 1);
    this.base = new Float32Array(geo.attributes.position.array);
    const mat = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, alphaTest: 0.4, transparent: true });
    this.mesh = new THREE.Mesh(geo, mat);
    this.group.add(this.mesh);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(this.len * 1.1, this.len * 0.45),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    aq.scene.add(this.shadow);

    this.pos = aq.randomPoint();
    this.vel.set(this.cruise * (Math.random() < 0.5 ? -1 : 1), 0, 0);
    this.yaw = this.side = this.vel.x > 0 ? 0 : Math.PI;
    this.pickWander();
  }

  private pickWander() {
    this.target.copy(this.aq.randomPoint());
    // Prefer moving across the tank rather than towards/away from the camera.
    this.target.z = THREE.MathUtils.clamp(this.target.z, this.pos.z - 1.5, this.pos.z + 1.5);
    this.wanderTimer = rand(4, 9);
  }

  goTo(p: THREE.Vector3) {
    this.target.copy(p);
    this.chaseTimer = TAP_DURATION;
  }

  /** Where the mouth is, in world space. */
  private head() {
    return new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(this.len * 0.42).add(this.pos);
  }

  update(dt: number) {
    // Pulled out of the water: fly up, spin and shrink away.
    if (this.removing > 0) {
      this.removing += dt;
      const t = this.removing;
      this.pos.y += dt * (2 + t * 8);
      this.group.position.copy(this.pos);
      this.group.rotation.z += dt * 10;
      this.group.scale.setScalar(Math.max(0.01, 1 - t * 1.5));
      this.shadow.visible = false;
      if (t > 0.65) this.aq.removeFish(this);
      return;
    }
    if (this.dragged) {
      // Follow the finger, flapping hard.
      const before = this.pos.clone();
      this.pos.lerp(this.dragTarget, Math.min(1, dt * 14));
      if (dt > 0) this.vel.copy(this.pos).sub(before).divideScalar(dt).clampLength(0, 4);
      this.chaseTimer = 0;
      this.wanderTimer = 0;
    } else {
      this.think(dt);
    }
    this.animate(dt);
  }

  private think(dt: number) {
    const chasing = this.chaseTimer > 0;
    if (chasing) this.chaseTimer -= dt;

    // Food beats wandering: go for the closest pellet.
    let food: Food | null = null;
    if (!chasing) {
      let best = Infinity;
      for (const f of this.aq.food) {
        const d = f.pos.distanceToSquared(this.pos);
        if (!f.eaten && d < best) { best = d; food = f; }
      }
    }
    const hungry = !!food;
    if (food) this.target.copy(food.pos);
    else if (!chasing && (this.wanderTimer -= dt) <= 0) this.pickWander();

    const to = this.target.clone().sub(this.pos);
    const dist = to.length();
    if (!chasing && !hungry && dist < 0.4) this.pickWander();

    const rushing = chasing || hungry;
    const speed = rushing ? Math.min(hungry ? 2.4 : 3, 0.9 + dist * 1.2) : this.cruise;
    const arrive = rushing ? Math.min(1, dist / 0.3) : 1;
    // Fish mostly swim sideways: damp the depth component so we see their side.
    to.normalize().multiply(new THREE.Vector3(1, hungry ? 1 : 0.8, hungry ? 0.8 : 0.45)).multiplyScalar(speed * arrive);
    const k = Math.min(1, dt * (rushing ? 3.5 : 1.2));
    this.vel.lerp(to, k);
    // Keep a little personal space so fish don't stack on top of each other.
    for (const o of this.aq.allFish) {
      if (o === this) continue;
      const away = this.pos.clone().sub(o.pos);
      const d = away.length(), min = (this.len + o.len) * 0.45;
      if (d > 0.001 && d < min) this.vel.addScaledVector(away.normalize(), ((min - d) / min) * 6 * dt);
    }
    this.pos.addScaledVector(this.vel, dt);
    this.aq.clampToTank(this.pos, this.len * 0.5);

    // Eat when the mouth (or the body) reaches the pellet.
    if (food && (food.pos.distanceTo(this.head()) < this.len * 0.3 || food.pos.distanceTo(this.pos) < this.len * 0.3)) {
      this.aq.eat(food);
      this.gulp = 1;
    }

  }

  private animate(dt: number) {
    // Keep mostly a side view: pick the side from vx, and only angle up to ~45° towards the
    // camera, so a paper fish never stays edge-on. Changing side makes a full 3D turn.
    const horiz = Math.hypot(this.vel.x, this.vel.z);
    if (this.vel.x > 0.1) this.side = 0;
    else if (this.vel.x < -0.1) this.side = Math.PI;
    if (horiz > 0.05) {
      const off = THREE.MathUtils.clamp(Math.atan2(-this.vel.z, Math.abs(this.vel.x) + 0.3), -0.8, 0.8);
      const want = this.side === 0 ? off : Math.PI - off;
      let d = want - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 3);
    }
    const sp = this.dragged ? 3 : this.vel.length();
    this.group.position.copy(this.pos);
    this.group.position.y += Math.sin(this.phase * 0.2) * 0.04;
    this.group.rotation.set(0, this.yaw, Math.atan2(this.vel.y, horiz + 0.2) * 0.6, 'YXZ');
    // Little "gulp" bounce after eating.
    this.gulp = Math.max(0, this.gulp - dt * 3);
    this.group.scale.setScalar(1 + Math.sin(this.gulp * Math.PI) * 0.15);

    // Body wave: the tail (texture left, -x) swings sideways (local z) like a real fish.
    this.phase += dt * (5 + sp * 4);
    const amp = this.len * (0.05 + Math.min(sp, 3) / 3 * 0.08);
    const pos = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const u = this.base[i] / this.len + 0.5; // 0 = tail, 1 = head
      const tail = Math.pow(Math.max(0, 1 - u), 1.6);
      arr[i + 2] = Math.sin(this.phase - u * 4) * amp * (0.15 + tail);
    }
    pos.needsUpdate = true;

    // Blob shadow on the sand: smaller and fainter the higher the fish swims.
    const height = this.pos.y - this.aq.floorY;
    this.shadow.position.set(this.pos.x, this.aq.floorY + 0.02, this.pos.z);
    const s = 1 / (1 + height * 0.25);
    this.shadow.scale.set(s, s, s);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = Math.min(1, 1.4 * s);
  }
}

export class Aquarium {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
  renderer!: THREE.WebGLRenderer;
  floorY = -3;
  surfaceY = 3;
  fishSize = 1.3;
  food: Food[] = [];
  private halfW = 2;
  private halfH = 4;
  private fish: Fish[] = [];
  private time = 0;
  private last = performance.now();
  private shaderMats: THREE.ShaderMaterial[] = [];
  private rays: THREE.Mesh[] = [];
  private drag: { fish: Fish; id: number; x0: number; y0: number; moved: boolean; z: number } | null = null;
  /** Called when a fish is removed. */
  onCountChange: () => void = () => {};
  /** Called when a fish leaves for good (dragged out of the water). */
  onRemoved: (f: Fish) => void = () => {};
  private waterLine!: THREE.Mesh;
  private schools!: FarSchools;
  private snow!: THREE.Points;
  private band!: THREE.Mesh;
  private bandBase!: Float32Array;
  private waterLineBase!: Float32Array;
  private bubbles!: THREE.Points;
  private bubbleSpeed: number[] = [];
  private ripples: { mesh: THREE.Mesh; life: number; grow: number }[] = [];
  private shadowTex = blobTexture();
  private decor = new THREE.Group();
  private raycaster = new THREE.Raycaster();
  private camBase = new THREE.Vector3(0, 0.6, CAM_Z);
  private pointer = new THREE.Vector2();
  private foodGeo = new THREE.SphereGeometry(0.05, 8, 6);
  private foodMats = ['#c8742c', '#a8551e', '#e09a3c'].map((c) => new THREE.MeshLambertMaterial({ color: c, emissive: new THREE.Color(c).multiplyScalar(0.25) }));

  async init(parent: HTMLElement) {
    installDepthFog();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    parent.appendChild(this.renderer.domElement);

    this.scene.background = WATER.clone();
    this.scene.fog = new THREE.FogExp2(WATER, 0.04);
    this.scene.add(new THREE.HemisphereLight('#bfe9ff', '#5a4a2a', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(2, 10, 4);
    this.scene.add(sun);
    this.scene.add(this.decor);

    this.buildBubbles();
    this.onResize();
    window.addEventListener('resize', () => this.onResize());

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onDragMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e));
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') this.pointer.set(e.clientX / window.innerWidth - 0.5, e.clientY / window.innerHeight - 0.5);
    });

    this.renderer.setAnimationLoop((now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.update(Math.max(0, dt));
    });
  }

  /** Size the tank to the screen so it fills a phone in portrait or a desktop in landscape. */
  private onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.halfH = CAM_Z * tanHalf;
    this.halfW = this.halfH * this.camera.aspect;
    this.floorY = -this.halfH * 0.82;
    // Water line about 6% from the top of the screen, measured at the front glass.
    const elev = Math.atan(0.88 * tanHalf) - CAM_PITCH;
    this.surfaceY = this.camBase.y + (CAM_Z - TANK_FRONT) * Math.tan(elev);
    this.fishSize = Math.min(this.halfW * 0.64, this.halfH * 0.38);
    this.buildDecor();
  }

  private buildDecor() {
    this.decor.clear();
    this.shaderMats = [];
    this.rays = [];
    const wideW = 160;

    // Open sea floor: flat sand where the fish swim, dunes fading into the distance.
    this.decor.add(buildSeaFloor(this.floorY, sandTexture()));
    const caustics = new THREE.Mesh(new THREE.PlaneGeometry(40, 16), causticMaterial());
    caustics.rotation.x = -Math.PI / 2;
    caustics.position.set(0, this.floorY + 0.01, -1);
    this.shaderMats.push(caustics.material as THREE.ShaderMaterial);
    this.decor.add(caustics);

    // 3D coral reefs.
    this.decor.add(buildReefs(this.floorY, (z) => this.boundsAt(z).hw));

    // Sky above the water, very far away.
    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 200),
      new THREE.MeshBasicMaterial({ map: skyTexture(), fog: false }),
    );
    sky.position.set(0, this.surfaceY + 100 + 1, FAR_Z - 5);
    this.decor.add(sky);

    // Underside of the water surface, all the way to the horizon.
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(wideW, TANK_FRONT - FAR_Z, 960, 30), surfaceMaterial());
    surface.rotation.x = -Math.PI / 2;
    surface.position.set(0, this.surfaceY, (TANK_FRONT + FAR_Z) / 2);
    surface.renderOrder = 2;
    this.shaderMats.push(surface.material as THREE.ShaderMaterial);
    this.decor.add(surface);

    // The water line: a wavy bright band, animated in update().
    const lineGeo = new THREE.PlaneGeometry(60, 0.045, 720, 1);
    this.waterLineBase = new Float32Array(lineGeo.attributes.position.array);
    this.waterLine = new THREE.Mesh(lineGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false, transparent: true, opacity: 0.85 }));
    this.waterLine.position.set(0, this.surfaceY, TANK_FRONT);
    this.waterLine.renderOrder = 3;
    this.decor.add(this.waterLine);
    // Just under the meniscus the surface mirrors the water: a soft darker band fading down.
    const band = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 0.35, 720, 1),
      new THREE.MeshBasicMaterial({
        fog: false, transparent: true, depthWrite: false,
        map: canvasTexture(4, 64, (ctx) => {
          const g = ctx.createLinearGradient(0, 0, 0, 64);
          g.addColorStop(0, 'rgba(10,70,100,0.55)');
          g.addColorStop(1, 'rgba(10,70,100,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 4, 64);
        }),
      }),
    );
    band.position.set(0, this.surfaceY - 0.19, TANK_FRONT - 0.01);
    this.decor.add(band);
    this.band = band;
    this.bandBase = new Float32Array(band.geometry.attributes.position.array);

    // Marine snow: tiny particles drifting in the water, which sells the depth.
    const nSnow = 260;
    const sp = new Float32Array(nSnow * 3);
    for (let i = 0; i < nSnow; i++) {
      sp[i * 3] = rand(-6, 6);
      sp[i * 3 + 1] = rand(this.floorY, this.surfaceY);
      sp[i * 3 + 2] = rand(BACK_Z - 6, FRONT_Z + 1);
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({
      color: '#e8fbff', size: 0.03, transparent: true, opacity: 0.55, depthWrite: false, sizeAttenuation: true,
    }));
    this.decor.add(this.snow);

    // Rocks near the fish.
    const rockMat = new THREE.MeshStandardMaterial({ color: '#8a7f73', flatShading: true, roughness: 1 });
    const nRocks = Math.round(4 + this.halfW);
    for (let i = 0; i < nRocks; i++) {
      const r = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.25, 0.7), 0), rockMat);
      r.scale.y = rand(0.5, 0.9);
      r.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      r.position.set(rand(-this.halfW * 1.1, this.halfW * 1.1), this.floorY + 0.1, rand(BACK_Z, FRONT_Z + 0.5));
      this.decor.add(r);
    }

    // Seaweed.
    const greens = ['#2e9b57', '#3fb86a', '#23794a', '#5cc27a'];
    const nWeeds = Math.round(6 + this.halfW * 2);
    for (let i = 0; i < nWeeds; i++) {
      const height = rand(1.5, 3.8);
      const geo = new THREE.PlaneGeometry(rand(0.25, 0.4), height, 1, 12);
      geo.translate(0, height / 2, 0);
      const mat = seaweedMaterial(new THREE.Color(greens[i % greens.length]), rand(0, 6));
      this.shaderMats.push(mat);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(rand(-this.halfW * 1.2, this.halfW * 1.2), this.floorY, rand(BACK_Z - 1.5, FRONT_Z + 0.5));
      m.rotation.y = rand(0, Math.PI);
      this.decor.add(m);
    }

    // Light rays coming down from the surface.
    const rt = rayTexture();
    const rayLen = this.surfaceY - this.floorY;
    for (let i = 0; i < 6; i++) {
      const ray = new THREE.Mesh(
        new THREE.PlaneGeometry(rand(1.2, 2.2), rayLen),
        new THREE.MeshBasicMaterial({ map: rt, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }),
      );
      ray.geometry.translate(0, -rayLen / 2, 0);
      ray.position.set(-this.halfW * 1.3 + (i + 0.5) * (this.halfW * 2.6 / 6) + rand(-0.5, 0.5), this.surfaceY - 0.05, rand(BACK_Z - 3, MID_Z));
      ray.userData.phase = rand(0, 6);
      this.rays.push(ray);
      this.decor.add(ray);
    }

    // Schools of small fish in the distance.
    this.schools = new FarSchools((z) => {
      const { hw, top } = this.boundsAt(z);
      return { hw, floor: this.floorY + 1.5, top: Math.min(top, this.surfaceY) };
    });
    this.decor.add(this.schools.mesh);
  }

  private buildBubbles() {
    const n = 70;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rand(-4, 4);
      pos[i * 3 + 1] = rand(-5, 2);
      pos[i * 3 + 2] = rand(BACK_Z, FRONT_Z);
      this.bubbleSpeed.push(rand(0.3, 0.9));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.bubbles = new THREE.Points(geo, new THREE.PointsMaterial({
      map: bubbleTexture(), size: 0.12, transparent: true, depthWrite: false, sizeAttenuation: true,
    }));
    this.scene.add(this.bubbles);
  }

  /** A random point inside the swimmable volume. */
  randomPoint() {
    const z = rand(BACK_Z + 0.5, FRONT_Z - 0.5);
    const p = new THREE.Vector3(0, 0, z);
    const { hw, top } = this.boundsAt(z);
    p.x = rand(-hw * 0.8, hw * 0.8);
    p.y = rand(this.floorY + 0.8, top - 0.6);
    return p;
  }

  /** Visible half-width and the highest swimmable y at depth z. */
  private boundsAt(z: number) {
    const d = CAM_Z - z;
    return { hw: d * tanHalf * this.camera.aspect, top: Math.min(d * tanHalf, this.surfaceY) };
  }

  clampToTank(p: THREE.Vector3, margin: number) {
    p.z = THREE.MathUtils.clamp(p.z, BACK_Z, FRONT_Z);
    const { hw, top } = this.boundsAt(p.z);
    p.x = THREE.MathUtils.clamp(p.x, -hw + margin, hw - margin);
    p.y = THREE.MathUtils.clamp(p.y, this.floorY + margin * 0.6, top - margin * 0.4);
  }

  addFish(canvas: HTMLCanvasElement) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const f = new Fish(tex, canvas.width / canvas.height, this, this.shadowTex);
    this.fish.push(f);
    this.scene.add(f.group);
    return f;
  }

  get allFish() {
    return this.fish;
  }

  get count() {
    return this.fish.length;
  }

  /** Screen y (px) of the water line on the front glass. */
  private waterLineScreenY() {
    const p = new THREE.Vector3(0, this.surfaceY, TANK_FRONT).project(this.camera);
    return (1 - p.y) / 2 * window.innerHeight;
  }

  private toNdc(clientX: number, clientY: number) {
    return new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
  }

  /** Pressing on a fish grabs it; pressing anywhere else is a tap. */
  private onDown(e: PointerEvent) {
    if (this.drag) return;
    this.raycaster.setFromCamera(this.toNdc(e.clientX, e.clientY), this.camera);
    const live = this.fish.filter((f) => f.removing === 0);
    const hit = this.raycaster.intersectObjects(live.map((f) => f.mesh), false)[0];
    const fish = hit && live.find((f) => f.mesh === hit.object);
    if (!fish) {
      this.tap(e.clientX, e.clientY);
      return;
    }
    this.renderer.domElement.setPointerCapture(e.pointerId);
    fish.dragged = true;
    fish.dragTarget.copy(fish.pos);
    this.drag = { fish, id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, z: fish.pos.z };
  }

  private onDragMove(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 10) d.moved = true;
    this.raycaster.setFromCamera(this.toNdc(e.clientX, e.clientY), this.camera);
    const p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -d.z), p)) return;
    const { hw } = this.boundsAt(d.z);
    p.x = THREE.MathUtils.clamp(p.x, -hw, hw);
    p.y = THREE.MathUtils.clamp(p.y, this.floorY + 0.3, this.surfaceY + 3);
    d.fish.dragTarget.copy(p);
  }

  private onUp(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    d.fish.dragged = false;
    if (!d.moved) {
      // A simple press on a fish behaves like a tap there.
      this.tap(e.clientX, e.clientY);
    } else if (e.type === 'pointerup' && e.clientY < this.waterLineScreenY()) {
      // Dropped above the water line: the fish leaves.
      d.fish.removing = 0.001;
      this.ripple(new THREE.Vector3(d.fish.pos.x, this.surfaceY - 0.02, d.fish.pos.z), true);
    }
  }

  removeFish(f: Fish) {
    const i = this.fish.indexOf(f);
    if (i < 0) return;
    this.fish.splice(i, 1);
    this.scene.remove(f.group, f.shadow);
    f.mesh.geometry.dispose();
    const mat = f.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
    f.shadow.geometry.dispose();
    (f.shadow.material as THREE.Material).dispose();
    this.onRemoved(f);
    this.onCountChange();
  }

  private tap(clientX: number, clientY: number) {
    const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    // Aim at a vertical plane in the middle of the tank (z = -1).
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -MID_Z), hit)) return;

    // Tapping on (or above) the water line drops food.
    if (clientY < this.waterLineScreenY() + 36) {
      this.dropFood(hit.x);
      return;
    }

    for (const f of this.fish) {
      const t = hit.clone().add(new THREE.Vector3(rand(-0.4, 0.4), rand(-0.3, 0.3), rand(-0.6, 0.6)));
      this.clampToTank(t, 0.3);
      f.goTo(t);
    }
    this.ripple(hit, false);
  }

  private dropFood(x: number) {
    const { hw } = this.boundsAt(MID_Z);
    x = THREE.MathUtils.clamp(x, -hw + 0.3, hw - 0.3);
    const n = 5;
    for (let i = 0; i < n; i++) {
      const pos = new THREE.Vector3(x + rand(-0.35, 0.35), this.surfaceY - 0.05, MID_Z + rand(-1.2, 1.2));
      const mesh = new THREE.Mesh(this.foodGeo, this.foodMats[i % this.foodMats.length]);
      mesh.position.copy(pos);
      mesh.scale.setScalar(rand(0.8, 1.3));
      this.scene.add(mesh);
      this.food.push({ mesh, pos, age: rand(-0.4, 0), eaten: false });
    }
    this.ripple(new THREE.Vector3(x, this.surfaceY - 0.02, MID_Z), true);
  }

  eat(f: Food) {
    f.eaten = true;
  }

  private ripple(at: THREE.Vector3, onSurface: boolean) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.15, 0.2, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }),
    );
    ring.position.copy(at);
    if (onSurface) ring.rotation.x = -Math.PI / 2;
    else ring.lookAt(this.camera.position);
    ring.renderOrder = 4;
    this.scene.add(ring);
    this.ripples.push({ mesh: ring, life: 0, grow: onSurface ? 12 : 8 });
  }

  private update(dt: number) {
    this.time += dt;

    // Food sinks with a little wobble, rests on the sand, then dissolves.
    for (let i = this.food.length - 1; i >= 0; i--) {
      const f = this.food[i];
      f.age += dt;
      if (f.age > 0 && f.pos.y > this.floorY + 0.06) {
        f.pos.y -= FOOD_SINK * dt;
        f.pos.x += Math.sin(this.time * 2.5 + i) * 0.12 * dt;
      }
      f.mesh.position.copy(f.pos);
      const fade = f.eaten ? 0 : Math.min(1, (FOOD_LIFE - f.age) / 2);
      if (f.eaten || fade <= 0) {
        this.scene.remove(f.mesh);
        this.food.splice(i, 1);
      } else if (fade < 1) {
        f.mesh.scale.setScalar(fade);
      }
    }

    for (const f of this.fish) f.update(dt);
    this.schools.update(this.time, dt);
    for (const m of this.shaderMats) m.uniforms.uTime.value = this.time;

    // Water line waves (same formula as the surface shader's front edge).
    const wave = (x: number) => Math.sin(x * 2.2 + this.time * 2) * 0.05 + Math.sin(x * 5.1 - this.time * 2.7) * 0.02;
    for (const [mesh, base] of [[this.waterLine, this.waterLineBase], [this.band, this.bandBase]] as const) {
      const lp = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const la = lp.array as Float32Array;
      for (let i = 0; i < la.length; i += 3) la[i + 1] = base[i + 1] + wave(base[i]);
      lp.needsUpdate = true;
    }

    for (const r of this.rays) {
      r.rotation.z = 0.22 + Math.sin(this.time * 0.25 + r.userData.phase) * 0.07;
      (r.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(this.time * 0.6 + r.userData.phase) * 0.35;
    }

    const snp = this.snow.geometry.attributes.position as THREE.BufferAttribute;
    const sa = snp.array as Float32Array;
    for (let i = 0; i < sa.length; i += 3) {
      sa[i] += Math.sin(this.time * 0.3 + i) * 0.04 * dt;
      sa[i + 1] -= 0.05 * dt;
      if (sa[i + 1] < this.floorY) sa[i + 1] = this.surfaceY;
    }
    snp.needsUpdate = true;

    const bp = this.bubbles.geometry.attributes.position as THREE.BufferAttribute;
    const arr = bp.array as Float32Array;
    for (let i = 0; i < this.bubbleSpeed.length; i++) {
      arr[i * 3 + 1] += this.bubbleSpeed[i] * dt;
      arr[i * 3] += Math.sin(this.time * 2 + i) * 0.003;
      if (arr[i * 3 + 1] > this.surfaceY - 0.08) {
        const { hw } = this.boundsAt(arr[i * 3 + 2]);
        arr[i * 3] = rand(-hw, hw);
        arr[i * 3 + 1] = this.floorY;
      }
    }
    bp.needsUpdate = true;

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.life += dt;
      r.mesh.scale.setScalar(1 + r.life * r.grow);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - r.life / 0.7;
      if (r.life >= 0.7) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.ripples.splice(i, 1);
      }
    }

    // Gentle camera drift (and mouse parallax on desktop) to show the depth.
    this.camera.position.set(
      this.camBase.x + Math.sin(this.time * 0.15) * 0.6 + this.pointer.x * 1.5,
      this.camBase.y + Math.sin(this.time * 0.11) * 0.2 - this.pointer.y * 0.6,
      this.camBase.z,
    );
    this.camera.lookAt(0, this.camBase.y - (CAM_Z + 1) * Math.tan(CAM_PITCH), -1);

    this.renderer.render(this.scene, this.camera);
  }
}
