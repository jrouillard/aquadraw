// The 3D aquarium: Three.js scene with paper-cutout fish swimming in a tank.
import * as THREE from 'three';

const TAP_DURATION = 3; // seconds a fish keeps heading to a tap
const SEGMENTS = 20; // mesh columns along the fish body
const WATER = new THREE.Color('#0d5f8f');
const CAM_Z = 10;
const FOV = 45;
const BACK_Z = -5; // back of the swimmable volume
const FRONT_Z = 2; // closest a fish may come to the camera

const rand = (a: number, b: number) => a + Math.random() * (b - a);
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
      uFog: { value: WATER },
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

const TANK_BACK = -6.5; // back glass, where the ocean painting hangs
const TANK_FRONT = 2.6; // front glass, where the water line is drawn
const FOOD_SINK = 0.35; // units per second
const FOOD_LIFE = 12; // seconds a pellet stays before dissolving

/** Painted ocean backdrop: deep blue gradient, distant reef silhouettes and far fish. */
const oceanTexture = () => canvasTexture(1024, 512, (ctx) => {
  const W = 1024, H = 512;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2aa6d8');
  g.addColorStop(0.45, '#13729f');
  g.addColorStop(1, '#0a3f63');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Glow from the surface.
  const glow = ctx.createRadialGradient(W * 0.5, -60, 10, W * 0.5, -60, H * 0.9);
  glow.addColorStop(0, 'rgba(200,245,255,0.45)');
  glow.addColorStop(1, 'rgba(200,245,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  // Far fish silhouettes.
  ctx.fillStyle = 'rgba(10,60,95,0.35)';
  for (let i = 0; i < 26; i++) {
    const x = rand(0, W), y = rand(H * 0.15, H * 0.6), s = rand(5, 11), dir = Math.random() < 0.5 ? 1 : -1;
    ctx.beginPath();
    ctx.ellipse(x, y, s * 1.6, s * 0.7, 0, 0, Math.PI * 2);
    ctx.moveTo(x - dir * s * 1.4, y);
    ctx.lineTo(x - dir * s * 2.6, y - s * 0.8);
    ctx.lineTo(x - dir * s * 2.6, y + s * 0.8);
    ctx.fill();
  }
  // Reef layers, far (pale) to near (dark).
  const layers = [
    { base: 0.62, amp: 60, color: 'rgba(16,92,130,0.85)' },
    { base: 0.72, amp: 70, color: 'rgba(12,74,108,0.95)' },
    { base: 0.82, amp: 55, color: '#0b4566' },
  ];
  for (const L of layers) {
    ctx.fillStyle = L.color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    const f1 = rand(0.004, 0.009), f2 = rand(0.015, 0.03), p = rand(0, 6);
    for (let x = 0; x <= W; x += 8) {
      const y = H * L.base - Math.abs(Math.sin(x * f1 + p)) * L.amp - Math.sin(x * f2 + p * 2) * L.amp * 0.25;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.fill();
    // Coral branches and kelp on top of each layer.
    ctx.strokeStyle = L.color;
    ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const x = rand(0, W), y = H * L.base - rand(10, L.amp * 0.8);
      if (Math.random() < 0.5) {
        ctx.lineWidth = rand(3, 6);
        for (let b = 0; b < 4; b++) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.quadraticCurveTo(x + rand(-25, 25), y - rand(20, 40), x + rand(-40, 40), y - rand(35, 70));
          ctx.stroke();
        }
      } else {
        ctx.lineWidth = rand(4, 7);
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 1; k < 8; k++) ctx.lineTo(x + Math.sin(k + x) * 8, y - k * rand(12, 18));
        ctx.stroke();
      }
    }
  }
});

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
const surfaceMaterial = () => new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  transparent: true,
  depthWrite: false,
  uniforms: { uTime: { value: 0 } },
  vertexShader: /* glsl */ `
    uniform float uTime;
    varying vec2 vP;
    void main() {
      vec3 p = position;
      vP = (modelMatrix * vec4(p, 1.0)).xz;
      p.z += sin(vP.x * 1.7 + uTime * 1.6) * 0.05 + sin(vP.y * 2.3 + uTime * 1.2) * 0.04;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    varying vec2 vP;
    void main() {
      vec2 p = vP * 2.0;
      float r = sin(p.x * 1.3 + sin(p.y * 1.7 + uTime) + uTime * 0.7) * sin(p.y * 1.1 + sin(p.x * 1.4 - uTime * 0.8));
      float shine = smoothstep(0.55, 1.0, r);
      vec3 c = mix(vec3(0.35, 0.75, 0.9), vec3(0.85, 0.98, 1.0), shine);
      gl_FragColor = vec4(c, 0.78);
    }`,
});

interface Food {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  age: number;
  eaten: boolean;
}

class Fish {
  group = new THREE.Group();
  private mesh: THREE.Mesh;
  private shadow: THREE.Mesh;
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
    const sp = this.vel.length();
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
  private waterLine!: THREE.Mesh;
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
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    parent.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#bfe6fa');
    this.scene.fog = new THREE.FogExp2(WATER, 0.035);
    this.scene.add(new THREE.HemisphereLight('#bfe9ff', '#5a4a2a', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(2, 10, 4);
    this.scene.add(sun);
    this.scene.add(this.decor);

    this.buildBubbles();
    this.onResize();
    window.addEventListener('resize', () => this.onResize());

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => this.tap(e.clientX, e.clientY));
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
    // Water line about 12% from the top of the screen, measured at the front glass.
    this.surfaceY = this.camBase.y + (CAM_Z - TANK_FRONT) * tanHalf * 0.72;
    this.fishSize = Math.min(this.halfW * 0.95, this.halfH * 0.55);
    this.buildDecor();
  }

  private buildDecor() {
    this.decor.clear();
    this.shaderMats = [];
    this.rays = [];
    const wideW = this.halfW * 4 + 14;
    const depth = TANK_FRONT + 4 - TANK_BACK;
    const midZ = (TANK_FRONT + 4 + TANK_BACK) / 2;

    // Sand floor + caustics, from the ocean painting to just past the front glass.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(wideW, depth), new THREE.MeshLambertMaterial({ map: sandTexture() }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, this.floorY, midZ);
    this.decor.add(floor);
    const caustics = new THREE.Mesh(new THREE.PlaneGeometry(wideW, depth), causticMaterial());
    caustics.rotation.x = -Math.PI / 2;
    caustics.position.set(0, this.floorY + 0.01, midZ);
    this.shaderMats.push(caustics.material as THREE.ShaderMaterial);
    this.decor.add(caustics);

    // Ocean painting on the back glass, from the floor up to the surface.
    const oceanH = this.surfaceY - this.floorY + 0.3;
    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(wideW, oceanH),
      new THREE.MeshBasicMaterial({ map: oceanTexture(), fog: false }),
    );
    ocean.position.set(0, this.floorY + oceanH / 2 - 0.15, TANK_BACK);
    this.decor.add(ocean);

    // Sky above the water.
    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(wideW * 3, this.halfH * 4),
      new THREE.MeshBasicMaterial({ map: skyTexture(), fog: false }),
    );
    sky.position.set(0, this.surfaceY + this.halfH * 2 - 0.1, TANK_BACK - 0.2);
    this.decor.add(sky);

    // Underside of the water surface, inside the tank.
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(wideW, TANK_FRONT - TANK_BACK, 40, 20), surfaceMaterial());
    surface.rotation.x = -Math.PI / 2;
    surface.position.set(0, this.surfaceY, (TANK_FRONT + TANK_BACK) / 2);
    surface.renderOrder = 2;
    this.shaderMats.push(surface.material as THREE.ShaderMaterial);
    this.decor.add(surface);

    // The water line on the front glass: a wavy bright band, animated in update().
    const lineGeo = new THREE.PlaneGeometry(wideW, 0.09, 160, 1);
    this.waterLineBase = new Float32Array(lineGeo.attributes.position.array);
    this.waterLine = new THREE.Mesh(lineGeo, new THREE.MeshBasicMaterial({ color: '#f2fcff', fog: false, transparent: true, opacity: 0.95 }));
    this.waterLine.position.set(0, this.surfaceY, TANK_FRONT);
    this.waterLine.renderOrder = 3;
    this.decor.add(this.waterLine);
    // Thin tinted strip just under the line (light passing through the meniscus).
    const band = new THREE.Mesh(
      new THREE.PlaneGeometry(wideW, 0.25),
      new THREE.MeshBasicMaterial({ color: '#7fd8f5', fog: false, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    band.position.set(0, this.surfaceY - 0.15, TANK_FRONT - 0.01);
    this.decor.add(band);

    // Rocks.
    const rockMat = new THREE.MeshStandardMaterial({ color: '#8a7f73', flatShading: true, roughness: 1 });
    const nRocks = Math.round(4 + this.halfW);
    for (let i = 0; i < nRocks; i++) {
      const r = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.25, 0.7), 0), rockMat);
      r.scale.y = rand(0.5, 0.9);
      r.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      r.position.set(rand(-this.halfW * 1.1, this.halfW * 1.1), this.floorY + 0.1, rand(BACK_Z, 0.5));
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
      m.position.set(rand(-this.halfW * 1.2, this.halfW * 1.2), this.floorY, rand(TANK_BACK + 0.5, 0.8));
      m.rotation.y = rand(0, Math.PI);
      this.decor.add(m);
    }

    // Light rays coming down from the surface.
    const rt = rayTexture();
    const rayLen = this.surfaceY - this.floorY;
    for (let i = 0; i < 5; i++) {
      const ray = new THREE.Mesh(
        new THREE.PlaneGeometry(rand(1.2, 2.2), rayLen),
        new THREE.MeshBasicMaterial({ map: rt, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }),
      );
      ray.geometry.translate(0, -rayLen / 2, 0);
      ray.position.set(-this.halfW + (i + 0.5) * (this.halfW * 2 / 5) + rand(-0.5, 0.5), this.surfaceY - 0.05, rand(TANK_BACK + 0.5, 0));
      ray.userData.phase = rand(0, 6);
      this.rays.push(ray);
      this.decor.add(ray);
    }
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

  private tap(clientX: number, clientY: number) {
    const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    // Aim at a vertical plane in the middle of the tank (z = -1).
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 1), hit)) return;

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
    const { hw } = this.boundsAt(-1);
    x = THREE.MathUtils.clamp(x, -hw + 0.3, hw - 0.3);
    const n = 5;
    for (let i = 0; i < n; i++) {
      const pos = new THREE.Vector3(x + rand(-0.35, 0.35), this.surfaceY - 0.05, rand(-1.6, 0.6));
      const mesh = new THREE.Mesh(this.foodGeo, this.foodMats[i % this.foodMats.length]);
      mesh.position.copy(pos);
      mesh.scale.setScalar(rand(0.8, 1.3));
      this.scene.add(mesh);
      this.food.push({ mesh, pos, age: rand(-0.4, 0), eaten: false });
    }
    this.ripple(new THREE.Vector3(x, this.surfaceY - 0.02, -0.5), true);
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
    for (const m of this.shaderMats) m.uniforms.uTime.value = this.time;

    // Water line waves.
    const lp = this.waterLine.geometry.attributes.position as THREE.BufferAttribute;
    const la = lp.array as Float32Array;
    for (let i = 0; i < la.length; i += 3) {
      const x = this.waterLineBase[i];
      la[i + 1] = this.waterLineBase[i + 1] + Math.sin(x * 2.2 + this.time * 2) * 0.05 + Math.sin(x * 5.1 - this.time * 2.7) * 0.02;
    }
    lp.needsUpdate = true;

    for (const r of this.rays) {
      r.rotation.z = 0.22 + Math.sin(this.time * 0.25 + r.userData.phase) * 0.07;
      (r.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(this.time * 0.6 + r.userData.phase) * 0.35;
    }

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
    this.camera.lookAt(0, this.camBase.y, -1);

    this.renderer.render(this.scene, this.camera);
  }
}
