// City builder: drawn people, houses and cars come to life on a little town map.
// Everything drawn is a paper cut-out standing on the ground, like a pop-up book.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Kind } from './capture';

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
const CAM_TILT = THREE.MathUtils.degToRad(40); // camera angle above the ground
const CAR_SPEED = 1.5; // tiles per second
const WALK_SPEED = 0.55;

type Tile = { c: number; r: number };
const key = (c: number, r: number) => `${c},${r}`;

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const grassTexture = () => {
  const t = canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = '#7cc45a';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3000; i++) {
      ctx.fillStyle = ['#6fb64f', '#8ad066', '#76bd55', '#94d872'][i % 4];
      ctx.fillRect(Math.random() * 256, Math.random() * 256, rand(1, 3), rand(2, 4));
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(80, 80);
  return t;
};

const blobTexture = () => canvasTexture(64, 64, (ctx) => {
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,30,0,0.45)');
  g.addColorStop(1, 'rgba(0,30,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
});

/** Random road: a loop around the town with bumps, plus one or two cross streets. */
function makeRoads(C: number, R: number): Set<string> {
  const road = new Set<string>();
  const add = (c: number, r: number) => road.add(key(c, r));
  const del = (c: number, r: number) => road.delete(key(c, r));
  const c0 = 1 + Math.floor(Math.random() * 2), c1 = C - 2 - Math.floor(Math.random() * 2);
  const r0 = 1 + Math.floor(Math.random() * 2), r1 = R - 2 - Math.floor(Math.random() * 2);
  for (let c = c0; c <= c1; c++) { add(c, r0); add(c, r1); }
  for (let r = r0; r <= r1; r++) { add(c0, r); add(c1, r); }

  // Cross streets.
  const crossCols: number[] = [];
  const crossRows: number[] = [];
  if (c1 - c0 >= 5) {
    const c = Math.round(rand(c0 + 2, c1 - 2));
    crossCols.push(c);
    for (let r = r0; r <= r1; r++) add(c, r);
  }
  if (r1 - r0 >= 6 && Math.random() < 0.8) {
    const r = Math.round(rand(r0 + 2, r1 - 2));
    crossRows.push(r);
    for (let c = c0; c <= c1; c++) add(c, r);
  }

  // Bumps: push part of a side outwards by one tile, for a less boxy road.
  const bump = (horizontal: boolean, line: number, outward: number, from: number, to: number) => {
    for (let k = from; k <= to; k++) {
      if (horizontal) add(k, line + outward); else add(line + outward, k);
    }
    for (let k = from + 1; k <= to - 1; k++) {
      if (horizontal) del(k, line); else del(line, k);
    }
  };
  const tryBump = (horizontal: boolean, line: number, outward: number, lo: number, hi: number, avoid: number[]) => {
    const target = line + outward;
    const limit = horizontal ? R : C;
    if (target < 0 || target >= limit || hi - lo < 4 || Math.random() < 0.35) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      const from = Math.round(rand(lo + 1, hi - 3));
      const to = Math.min(hi - 1, from + 2 + Math.floor(Math.random() * 3));
      if (avoid.some((a) => a >= from && a <= to)) continue;
      bump(horizontal, line, outward, from, to);
      return;
    }
  };
  tryBump(true, r0, -1, c0, c1, crossCols);
  tryBump(true, r1, +1, c0, c1, crossCols);
  tryBump(false, c0, -1, r0, r1, crossRows);
  tryBump(false, c1, +1, r0, r1, crossRows);
  return road;
}

// ---------- Entities ----------

export abstract class Entity {
  group = new THREE.Group();
  body = new THREE.Group(); // leans towards the camera, holds the cut-out
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  pos = new THREE.Vector3();
  facing = 1;
  shownFacing = 1;
  private lastPlace = performance.now();
  dragged = false;
  /** Its id in the saved drawings, once saved. */
  saved: Promise<number | null> | null = null;
  width: number;
  height: number;
  abstract kind: Kind;
  protected city: City;

  constructor(city: City, canvas: HTMLCanvasElement, width: number, maxHeight: number) {
    this.city = city;
    const aspect = canvas.width / canvas.height;
    this.width = width;
    this.height = width / aspect;
    if (this.height > maxHeight) {
      this.height = maxHeight;
      this.width = maxHeight * aspect;
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const geo = new THREE.PlaneGeometry(this.width, this.height);
    // Stand a little above the ground so the bottom edge never fights with the road surface.
    geo.translate(0, this.height / 2 + 0.035, 0);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, alphaTest: 0.4 }));
    this.body.add(this.mesh);
    this.body.rotation.x = -(Math.PI / 2 - CAM_TILT) * 0.6;
    this.group.add(this.body);
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(this.width * 1.1, this.width * 0.45),
      new THREE.MeshBasicMaterial({ map: city.shadowTex, transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.015;
    this.group.add(this.shadow);
  }

  /** Called every frame. */
  abstract update(dt: number, t: number): void;

  /** Put the group where pos is, and flip the drawing to face the way it moves. */
  protected place(lift = 0) {
    this.group.position.set(this.pos.x, lift, this.pos.z);
    // Turn around smoothly (the cut-out squeezes through edge-on) instead of flipping at once.
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastPlace) / 1000);
    this.lastPlace = now;
    this.shownFacing += (this.facing - this.shownFacing) * Math.min(1, dt * 8);
    const f = this.shownFacing;
    this.mesh.scale.x = Math.abs(f) < 0.06 ? 0.06 * Math.sign(this.facing) : f;
  }

  dispose() {
    this.mesh.geometry.dispose();
    const m = this.mesh.material as THREE.MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.Material).dispose();
  }
}

class House extends Entity {
  kind = 'house' as const;
  tile: Tile;
  occupants = new Set<Person>();
  private squash = 0;

  constructor(city: City, canvas: HTMLCanvasElement, tile: Tile) {
    super(city, canvas, 1.6, 1.9);
    this.tile = tile;
    this.pos.copy(city.tileCenter(tile));
    this.shadow.scale.set(1.1, 1.6, 1);
  }

  /** Where people walk to before going in. */
  door() {
    return this.pos.clone().add(new THREE.Vector3(0, 0, 0.45));
  }

  bounce() {
    this.squash = 1;
  }

  update(dt: number) {
    this.squash = Math.max(0, this.squash - dt * 3);
    const s = Math.sin(this.squash * Math.PI) * 0.12;
    this.body.scale.set(1 + s * 0.5, 1 - s, 1);
    this.place();
  }
}

class Car extends Entity {
  kind = 'car' as const;
  from: Tile;
  to: Tile;
  progress = 0;
  stopped = 0; // seconds left standing still
  passenger: Person | null = null;
  waitingFor: Person | null = null;
  untilStop = rand(6, 12);
  private waited = 0;
  private lane = new THREE.Vector3();
  private rideLeft = 0;
  private bump = rand(0, 6);

  constructor(city: City, canvas: HTMLCanvasElement, tile: Tile) {
    super(city, canvas, 1.3, 1.0);
    this.from = tile;
    this.to = city.nextRoadTile(tile, null);
    this.pos.copy(city.tileCenter(tile));
  }

  /** Stand on a road tile again after being dragged around. */
  resetOn(tile: Tile) {
    this.from = tile;
    this.to = this.city.nextRoadTile(tile, null);
    this.progress = 0;
  }

  update(dt: number, t: number) {
    if (this.dragged) {
      this.place(0.25);
      return;
    }
    const a = this.city.tileCenter(this.from), b = this.city.tileCenter(this.to);
    const dir = b.clone().sub(a);
    const len = dir.length() || 1;
    dir.divideScalar(len);

    if (this.stopped > 0) {
      // Waiting at a stop: let the passenger out, or wait for someone walking over.
      this.stopped -= dt;
      if (this.passenger && this.rideLeft <= 0) this.city.dropOff(this);
      // Hold on a little for someone walking over, but not forever.
      if (this.waitingFor && this.stopped < 0.5) {
        this.waited += dt;
        if (this.waited < 8) this.stopped = 0.5;
        else this.waitingFor = null;
      }
      if (this.stopped <= 0) this.waited = 0;
    } else {
      // Don't drive into the car in front.
      let blocked = false;
      for (const o of this.city.cars) {
        if (o === this || o.dragged) continue;
        const rel = o.pos.clone().sub(this.pos);
        if (rel.length() < 0.75 && rel.dot(dir) > 0.1 && o.heading().dot(dir) > -0.2) blocked = true;
      }
      if (!blocked) {
        this.progress += (CAR_SPEED * dt) / len;
        this.rideLeft -= dt;
      }
      if (this.progress >= 1) {
        this.progress = 0;
        const prev = this.from;
        this.from = this.to;
        this.to = this.city.nextRoadTile(this.to, prev);
        if ((this.untilStop -= len / CAR_SPEED) <= 0 || (this.passenger && this.rideLeft <= 0)) {
          this.stopped = rand(3, 5);
          this.untilStop = rand(8, 16);
          if (!this.passenger && Math.random() < 0.6) this.city.callPassenger(this);
        }
      }
    }

    // Position from the CURRENT tiles: if we just moved on to the next tile, a/b/dir above
    // are from the previous one, and using them showed the car back there for one frame.
    a.copy(this.city.tileCenter(this.from));
    b.copy(this.city.tileCenter(this.to));
    dir.copy(b).sub(a);
    if (dir.lengthSq() > 0) dir.normalize();
    // Drive on the right-hand side of the road.
    // The lane offset eases round corners instead of jumping sideways.
    const right = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(0.18);
    if (this.lane.lengthSq() === 0) this.lane.copy(right);
    else this.lane.lerp(right, Math.min(1, dt * 6));
    this.pos.copy(a).lerp(b, this.progress).add(this.lane);
    if (Math.abs(dir.x) > 0.5) this.facing = dir.x > 0 ? 1 : -1;
    const moving = this.stopped <= 0;
    this.bump += dt * (moving ? 14 : 3);
    this.place(moving ? Math.abs(Math.sin(this.bump)) * 0.03 : 0);

    if (this.passenger) {
      // The driver pokes out above the car.
      const p = this.passenger;
      p.group.position.set(this.group.position.x - this.facing * this.width * 0.1, this.group.position.y + this.height * 0.45, this.pos.z - 0.06);
      p.mesh.scale.x = this.mesh.scale.x;
      p.body.scale.setScalar(0.6);
      p.shadow.visible = false;
    }
    void t;
  }

  heading() {
    const a = this.city.tileCenter(this.from), b = this.city.tileCenter(this.to);
    return b.sub(a).normalize();
  }

  startRide() {
    this.rideLeft = rand(10, 20);
    this.stopped = Math.min(this.stopped, 0.6);
    this.untilStop = 999;
  }
}

type PersonState =
  | { s: 'wander'; target: THREE.Vector3; timer: number }
  | { s: 'toHouse'; house: House }
  | { s: 'inHouse'; house: House; timer: number }
  | { s: 'toCar'; car: Car }
  | { s: 'inCar'; car: Car }
  | { s: 'come'; target: THREE.Vector3; timer: number };

class Person extends Entity {
  kind = 'person' as const;
  state: PersonState;
  private step = rand(0, 6);
  private appear = 1; // 0 = hidden (inside), 1 = visible
  private speed = WALK_SPEED * rand(0.85, 1.2);

  constructor(city: City, canvas: HTMLCanvasElement, at: THREE.Vector3) {
    super(city, canvas, 0.7, 1.25);
    this.pos.copy(at);
    this.state = { s: 'wander', target: city.randomSpot(), timer: rand(3, 8) };
  }

  /** Walk towards a point. Returns true when there. */
  private walk(target: THREE.Vector3, dt: number, speed = this.speed) {
    const d = target.clone().sub(this.pos);
    d.y = 0;
    const dist = d.length();
    if (dist < 0.08) return true;
    if (Math.abs(d.x) > 0.02) this.facing = d.x > 0 ? 1 : -1;
    this.pos.addScaledVector(d.divideScalar(dist), Math.min(dist, speed * dt));
    this.step += dt * 11;
    return false;
  }

  /** Called when the child taps the ground nearby. */
  comeTo(p: THREE.Vector3) {
    if (this.state.s === 'inHouse' || this.state.s === 'inCar' || this.dragged) return;
    this.state = { s: 'come', target: p.clone().add(new THREE.Vector3(rand(-0.4, 0.4), 0, rand(-0.3, 0.3))), timer: 4 };
  }

  update(dt: number) {
    const st = this.state;
    let walking = false;
    if (this.dragged) {
      this.appear = 1;
    } else if (st.s === 'wander') {
      walking = !this.walk(st.target, dt);
      if (!walking || (st.timer -= dt) <= 0) this.decide();
    } else if (st.s === 'come') {
      walking = !this.walk(st.target, dt, this.speed * 1.8);
      if ((st.timer -= dt) <= 0) this.decide();
    } else if (st.s === 'toHouse') {
      walking = !this.walk(st.house.door(), dt);
      if (!walking) {
        st.house.occupants.add(this);
        st.house.bounce();
        this.state = { s: 'inHouse', house: st.house, timer: rand(4, 9) };
      }
    } else if (st.s === 'inHouse') {
      this.appear = Math.max(0, this.appear - dt * 4);
      if ((st.timer -= dt) <= 0) this.leaveHouse();
    } else if (st.s === 'toCar') {
      const car = st.car;
      if (car.stopped <= 0 || car.passenger || car.dragged || car.waitingFor !== this) {
        if (car.waitingFor === this) car.waitingFor = null;
        this.decide();
      } else {
        walking = !this.walk(car.pos, dt, this.speed * 1.5);
        if (car.pos.distanceTo(this.pos) < 0.3) this.city.board(this, car);
      }
    }

    if (this.state.s === 'inCar') return; // the car positions us
    if (this.state.s !== 'inHouse') this.appear = Math.min(1, this.appear + dt * 4);
    this.group.visible = this.appear > 0.01;
    this.body.scale.setScalar(this.appear);
    this.shadow.visible = true;
    this.body.rotation.z = walking ? Math.sin(this.step) * 0.08 : 0;
    this.place(walking ? Math.abs(Math.sin(this.step)) * 0.05 : 0);
  }

  leaveHouse() {
    const st = this.state;
    if (st.s !== 'inHouse') return;
    st.house.occupants.delete(this);
    st.house.bounce();
    this.pos.copy(st.house.door());
    this.decide();
  }

  /** Pick something to do next. */
  decide() {
    const r = Math.random();
    const houses = this.city.houses;
    const car = this.city.waitingCarNear(this.pos);
    if (car && r < 0.6) {
      car.waitingFor = this;
      this.state = { s: 'toCar', car };
    } else if (houses.length && r < 0.35) {
      this.state = { s: 'toHouse', house: pick(houses) };
    } else {
      this.state = { s: 'wander', target: this.city.randomSpot(this.pos), timer: rand(4, 9) };
    }
  }
}

// ---------- City ----------

export class City {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.1, 300);
  renderer!: THREE.WebGLRenderer;
  shadowTex = blobTexture();
  C = 8;
  R = 12;
  road = new Set<string>();
  people: Person[] = [];
  houses: House[] = [];
  cars: Car[] = [];
  /** Called when an item is added or removed. */
  onCountChange: () => void = () => {};
  /** Called when a drawing is put on the map (not when it is restored). */
  onPlaced: (e: Entity, canvas: HTMLCanvasElement) => void = () => {};
  /** Called when a house is moved to another tile. */
  onMoved: (e: Entity) => void = () => {};
  /** Called when something is thrown in the bin. */
  onRemoved: (e: Entity) => void = () => {};
  /** Called when the pond is tapped (it leads to the ocean). */
  onWater: () => void = () => {};
  /** Called with a message for the child ("Tap where to put it!"). */
  onHint: (text: string) => void = () => {};

  private map = new THREE.Group();
  private trees: { mesh: THREE.Object3D; tile: Tile }[] = [];
  private clouds: THREE.Group[] = [];
  /** How fast the far ground falls away: stronger when the camera is low. */
  private curve = 0.011;
  private windmill: THREE.Object3D | null = null;
  private pond = new THREE.Vector3();
  private pondSign: THREE.Sprite | null = null;
  private pending: { canvas: HTMLCanvasElement; kind: Kind } | null = null;
  private drag: { e: Entity; id: number } | null = null;
  private raycaster = new THREE.Raycaster();
  private ripples: { mesh: THREE.Mesh; life: number }[] = [];
  private time = 0;
  private last = performance.now();
  private trash = document.getElementById('trash');

  async init(parent: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    parent.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#a8dcf7');
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#5d7a3a', 1.8));
    const sun = new THREE.DirectionalLight('#fff6dd', 1.8);
    sun.position.set(-4, 10, 6);
    this.scene.add(sun);
    this.scene.add(this.map);

    this.scene.fog = new THREE.Fog('#a8dcf7', 30, 90);

    this.layout();
    this.buildMap();
    this.buildScenery();
    window.addEventListener('resize', () => this.layout());

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e));

    this.renderer.setAnimationLoop((now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - this.last) / 1000));
      this.last = now;
      this.update(dt);
    });
  }

  get count() {
    return this.people.length + this.houses.length + this.cars.length;
  }

  // ----- Map -----

  /** Pick a map size for the screen shape, and frame it with the camera. */
  private layout() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.road.size) {
      const a = w / h;
      [this.C, this.R] = a < 0.8 ? [7, 14] : a > 1.25 ? [13, 8] : [9, 10];
    }
    // Shift the picture down (like a tilt-shift lens), so the mountains show at the top.
    this.camera.setViewOffset(w, h, 0, -h * (w < h ? 0.24 : 0.16), w, h);
    // Bring the camera as close as it can be while the whole map still fits:
    // the near edge sits at the bottom of the screen, the far edge leaves room for the mountains.
    const dir = new THREE.Vector3(0, Math.sin(CAM_TILT), Math.cos(CAM_TILT));
    const look = new THREE.Vector3();
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => new THREE.Vector3(x * this.C / 2, 0, z * this.R / 2));
    const aim = (d: number, lz: number) => {
      look.set(0, 0, lz);
      this.camera.position.copy(look).addScaledVector(dir, d);
      this.camera.lookAt(look);
      this.camera.updateMatrixWorld();
    };
    const top = w < h ? 0.42 : 0.5;
    let d = 4;
    for (let i = 0; i < 300; i++, d += 0.2) {
      let lo = -this.R, hi = this.R;
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        aim(d, mid);
        if (corners[2].clone().project(this.camera).y < -0.88) lo = mid; else hi = mid;
      }
      aim(d, (lo + hi) / 2);
      const fits = corners.every((c) => {
        const p = c.clone().project(this.camera);
        return Math.abs(p.x) < 0.96 && p.y < top;
      });
      if (fits) break;
    }
    // Haze starts a little past the far edge of the map, so the mountains fade into the sky.
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.near = d + this.R / 2 + 20;
      fog.far = d + this.R / 2 + 110;
    }
  }

  tileCenter(t: Tile) {
    return new THREE.Vector3(t.c - this.C / 2 + 0.5, 0, t.r - this.R / 2 + 0.5);
  }

  tileAt(p: THREE.Vector3): Tile {
    return {
      c: THREE.MathUtils.clamp(Math.floor(p.x + this.C / 2), 0, this.C - 1),
      r: THREE.MathUtils.clamp(Math.floor(p.z + this.R / 2), 0, this.R - 1),
    };
  }

  isRoad(t: Tile) {
    return this.road.has(key(t.c, t.r));
  }

  private roadNeighbors(t: Tile): Tile[] {
    return [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dc, dr]) => ({ c: t.c + dc, r: t.r + dr }))
      .filter((n) => this.isRoad(n));
  }

  /** Next tile for a car: keep going, picking randomly at junctions, U-turn at dead ends. */
  nextRoadTile(t: Tile, prev: Tile | null): Tile {
    const n = this.roadNeighbors(t);
    const fwd = prev ? n.filter((x) => x.c !== prev.c || x.r !== prev.r) : n;
    return fwd.length ? pick(fwd) : prev ?? t;
  }

  private nearestTile(p: THREE.Vector3, ok: (t: Tile) => boolean): Tile | null {
    let best: Tile | null = null, bestD = Infinity;
    for (let r = 0; r < this.R; r++) for (let c = 0; c < this.C; c++) {
      const t = { c, r };
      if (!ok(t)) continue;
      const d = this.tileCenter(t).distanceToSquared(p);
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  private houseAt(t: Tile) {
    return this.houses.find((h) => h.tile.c === t.c && h.tile.r === t.r);
  }

  /** A random point on the grass (not on the road), near `near` if given. */
  randomSpot(near?: THREE.Vector3): THREE.Vector3 {
    for (let i = 0; i < 30; i++) {
      const p = near && Math.random() < 0.7
        ? near.clone().add(new THREE.Vector3(rand(-2.5, 2.5), 0, rand(-2.5, 2.5)))
        : new THREE.Vector3(rand(-this.C / 2 + 0.3, this.C / 2 - 0.3), 0, rand(-this.R / 2 + 0.3, this.R / 2 - 0.3));
      p.x = THREE.MathUtils.clamp(p.x, -this.C / 2 + 0.3, this.C / 2 - 0.3);
      p.z = THREE.MathUtils.clamp(p.z, -this.R / 2 + 0.3, this.R / 2 - 0.3);
      const t = this.tileAt(p);
      if (!this.isRoad(t) && !this.houseAt(t)) return p;
    }
    return new THREE.Vector3();
  }

  private buildMap() {
    if (!this.road.size) this.road = makeRoads(this.C, this.R);
    const asphalt = new THREE.MeshLambertMaterial({ color: '#5b5f66' });
    const curb = new THREE.MeshLambertMaterial({ color: '#c9c3b5' });
    const dash = new THREE.MeshBasicMaterial({ color: '#f6f1d0' });
    const tileGeo = new THREE.PlaneGeometry(1, 1);
    tileGeo.rotateX(-Math.PI / 2);
    const curbGeo = new THREE.PlaneGeometry(1.08, 1.08);
    curbGeo.rotateX(-Math.PI / 2);
    for (const k of this.road) {
      const [c, r] = k.split(',').map(Number);
      const p = this.tileCenter({ c, r });
      const cb = new THREE.Mesh(curbGeo, curb);
      cb.position.set(p.x, 0.005, p.z);
      const m = new THREE.Mesh(tileGeo, asphalt);
      m.position.set(p.x, 0.01, p.z);
      this.map.add(cb, m);
      // Dashes towards each neighbour (right and down only, so each link is drawn once).
      for (const [dc, dr] of [[1, 0], [0, 1]]) {
        if (!this.isRoad({ c: c + dc, r: r + dr })) continue;
        for (const f of [0.25, 0.75]) {
          const d = new THREE.Mesh(new THREE.PlaneGeometry(dc ? 0.22 : 0.05, dc ? 0.05 : 0.22), dash);
          d.rotation.x = -Math.PI / 2;
          d.position.set(p.x + dc * f, 0.02, p.z + dr * f);
          this.map.add(d);
        }
      }
    }

    // Trees on some grass tiles.
    const trunk = new THREE.MeshLambertMaterial({ color: '#8a5a32' });
    const leaves = ['#3f9a3a', '#4fb04a', '#368a34'].map((c) => new THREE.MeshLambertMaterial({ color: c, flatShading: true }));
    const nTrees = Math.round(this.C * this.R * 0.07);
    for (let i = 0; i < nTrees; i++) {
      const t = { c: Math.floor(Math.random() * this.C), r: Math.floor(Math.random() * this.R) };
      if (this.isRoad(t) || this.trees.some((x) => x.tile.c === t.c && x.tile.r === t.r)) continue;
      const tree = new THREE.Group();
      const s = rand(0.8, 1.15);
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.45, 6), trunk);
      tr.position.y = 0.22;
      const top = new THREE.Mesh(new THREE.IcosahedronGeometry(0.34, 0), pick(leaves));
      top.position.y = 0.62;
      tree.add(tr, top);
      tree.scale.setScalar(s);
      const p = this.tileCenter(t);
      tree.position.set(p.x + rand(-0.2, 0.2), 0, p.z + rand(-0.2, 0.2));
      this.map.add(tree);
      this.trees.push({ mesh: tree, tile: t });
    }
  }

  // ----- Scenery around the town -----

  /** Height of the ground: flat around the town, falling away far behind it. */
  groundY(z: number) {
    const s = Math.max(0, -this.R / 2 - 7 - z);
    return -this.curve * s * s;
  }

  /** Mountains, hills, a forest, a pond, clouds and little things on the grass. */
  private buildScenery() {
    const C = this.C, R = this.R;
    const back = -R / 2; // far edge of the map
    const flat = (color: THREE.ColorRepresentation) => new THREE.MeshLambertMaterial({ color, flatShading: true });
    const vcol = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    // Scenery size follows the camera height, so it looks the same on tall and wide screens.
    const sc = THREE.MathUtils.clamp(this.camera.position.y / 23, 0.4, 1.3);
    this.curve = 0.011 / sc;

    // The ground. Far behind the town it curves away like a little planet, so the
    // camera (which looks down at the town) can still see the horizon and the sky.
    const groundGeo = new THREE.PlaneGeometry(320, 320, 2, 480);
    groundGeo.rotateX(-Math.PI / 2);
    const gp = groundGeo.attributes.position;
    for (let i = 0; i < gp.count; i++) gp.setY(i, this.groundY(gp.getZ(i)));
    groundGeo.computeVertexNormals();
    const ground = new THREE.Mesh(groundGeo, new THREE.MeshLambertMaterial({ map: grassTexture() }));
    ground.name = 'ground';
    this.scene.add(ground);

    /** Give every triangle one color, picked from its height. */
    const paintFaces = (g: THREE.BufferGeometry, colorAt: (y: number, i: number) => THREE.Color) => {
      const pos = g.attributes.position;
      const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i += 3) {
        const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
        const c = colorAt(y, i / 3);
        for (let k = 0; k < 3; k++) c.toArray(col, (i + k) * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return g;
    };
    /** Move vertices a bit, the same way for vertices that share a spot (so no cracks). */
    const jitter = (g: THREE.BufferGeometry, amt: number, keepBase = true) => {
      const pos = g.attributes.position;
      const seen = new Map<string, [number, number, number]>();
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const k = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
        let d = seen.get(k);
        if (!d) {
          const top = Math.abs(x) < 1e-4 && Math.abs(z) < 1e-4;
          const base = keepBase && y <= g.boundingBox!.min.y + 1e-4;
          d = top ? [rand(-amt, amt) * 0.6, rand(-amt, amt), rand(-amt, amt) * 0.6]
            : [rand(-amt, amt), base ? 0 : rand(-amt, amt), rand(-amt, amt)];
          seen.set(k, d);
        }
        pos.setXYZ(i, x + d[0], y + d[1], z + d[2]);
      }
    };

    // Mountains: two rows of low-poly peaks with snow on the tall ones.
    const rock = [new THREE.Color('#8a8f9c'), new THREE.Color('#7b8190'), new THREE.Color('#969aa5')];
    const grassy = new THREE.Color('#6f9a58');
    const snow = new THREE.Color('#f4f7fb');
    const peaks: THREE.BufferGeometry[] = [];
    const span = C / 2 + 55;
    for (const row of [0, 1]) {
      const z0 = back - (row ? 58 : 42) * sc;
      const n = row ? 7 : 6;
      for (let i = 0; i < n; i++) {
        const h = (row ? rand(28, 36) : rand(16, 23)) * sc;
        const rad = h * rand(0.75, 1.0);
        let g: THREE.BufferGeometry = new THREE.ConeGeometry(rad, h, 8, 4);
        g.translate(0, h / 2, 0);
        g.computeBoundingBox();
        jitter(g, rad * 0.09);
        g = g.toNonIndexed();
        const snowLine = h * rand(0.62, 0.72);
        paintFaces(g, (y, f) => y > snowLine && h > 19 * sc ? snow : y < h * 0.18 && !row ? grassy : rock[f % 3]);
        g.rotateY(rand(0, Math.PI));
        const z = z0 + rand(-4, 4) * sc;
        g.translate(-span + (2 * span * (i + rand(0.15, 0.85))) / n, this.groundY(z) - 0.5, z);
        peaks.push(g);
      }
    }
    const mountains = new THREE.Mesh(mergeGeometries(peaks), vcol);
    mountains.name = 'mountains';
    this.scene.add(mountains);

    // Rolling green hills in front of the mountains.
    const hillCol = [new THREE.Color('#6cb04e'), new THREE.Color('#62a446'), new THREE.Color('#78bb58')];
    const hills: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 14; i++) {
      let g: THREE.BufferGeometry = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
      g = g.toNonIndexed();
      paintFaces(g, (_y, f) => hillCol[f % 3]);
      const rx = rand(5, 9) * Math.max(sc, 0.7);
      g.scale(rx, rand(2, 3.5) * sc, rand(3, 5));
      const z = back - 7 - rand(4, 10) * sc;
      g.translate(-span * 0.5 + (span * (i + rand(0.2, 0.8))) / 14, this.groundY(z) - 0.2, z);
      hills.push(g);
    }
    this.scene.add(new THREE.Mesh(mergeGeometries(hills), vcol));

    // A forest all around the town (outside the map, so it never gets in the way).
    const trunkG = new THREE.CylinderGeometry(0.07, 0.1, 0.5, 5).translate(0, 0.25, 0).toNonIndexed();
    const forest: THREE.BufferGeometry[] = [];
    const pineCols = ['#2f7d3b', '#3a8c42', '#2a6e36'].map((c) => new THREE.Color(c));
    const roundCols = ['#4fae47', '#5cbc4f', '#43a040'].map((c) => new THREE.Color(c));
    const brown = new THREE.Color('#7a5130');
    const addTree = (x: number, z: number, s: number) => {
      const pine = Math.random() < 0.55;
      const leafCol = pick(pine ? pineCols : roundCols);
      const t = paintFaces(trunkG.clone(), () => brown);
      let top: THREE.BufferGeometry;
      if (pine) {
        const a = new THREE.ConeGeometry(0.42, 0.8, 7).translate(0, 0.75, 0);
        const b = new THREE.ConeGeometry(0.32, 0.65, 7).translate(0, 1.15, 0);
        top = mergeGeometries([a.toNonIndexed(), b.toNonIndexed()]);
      } else {
        top = new THREE.IcosahedronGeometry(0.42, 0).translate(0, 0.8, 0);
      }
      paintFaces(top, () => leafCol);
      const g = mergeGeometries([t, top]);
      g.scale(s, s * rand(0.9, 1.2), s);
      g.rotateY(rand(0, 6.28));
      g.translate(x, this.groundY(z), z);
      forest.push(g);
    };
    // Pond, out past the far edge of the map, on one side.
    const pondX = rand(0.15, 0.4) * C * (Math.random() < 0.5 ? -1 : 1);
    const pond = new THREE.Vector3(pondX, 0, back - 4);
    this.pond.copy(pond);
    const inPond = (x: number, z: number) => ((x - pond.x) / 4.1) ** 2 + ((z - pond.z) / 2.7) ** 2 < 1;
    const millPos = new THREE.Vector3(pond.x + (pond.x < 0 ? 4.6 : -4.6), 0, pond.z - 0.5);
    const sideX = C / 2 + 0.7, frontZ = R / 2 + 0.7;
    for (let i = 0; i < 520; i++) {
      const x = rand(-C / 2 - 14, C / 2 + 14);
      const z = rand(back - 9, R / 2 + 6);
      const outside = Math.abs(x) > sideX || z < back - 0.7 || z > frontZ;
      if (!outside || inPond(x, z) || Math.hypot(x - millPos.x, z - millPos.z) < 1.6) continue;
      // Thicker near the back, lighter at the sides.
      if (z > back && Math.random() < 0.45) continue;
      addTree(x, z, rand(0.9, 1.5) * (z < back - 5 ? 1.3 : 1));
    }
    this.scene.add(new THREE.Mesh(mergeGeometries(forest), vcol));

    const water = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40),
      new THREE.MeshLambertMaterial({ color: '#4fa9e0', emissive: '#1d5f8f', emissiveIntensity: 0.25 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.scale.set(3.2, 1.9, 1);
    water.position.set(pond.x, 0.02, pond.z);
    const shore = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshLambertMaterial({ color: '#d9c99a' }));
    shore.rotation.x = -Math.PI / 2;
    shore.scale.set(3.6, 2.25, 1);
    shore.position.set(pond.x, 0.012, pond.z);
    this.scene.add(shore, water);
    for (let i = 0; i < 3; i++) {
      const pad = new THREE.Mesh(new THREE.CircleGeometry(0.22, 10, 0.4, 5.6), new THREE.MeshLambertMaterial({ color: '#3f9a3a' }));
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(pond.x + rand(-2, 2), 0.03, pond.z + rand(-0.9, 0.9));
      this.scene.add(pad);
    }

    // A fish jumping over the pond: tap the water to go to the ocean.
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({
      map: canvasTexture(128, 128, (ctx) => {
        ctx.font = '96px serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🐠', 64, 70);
      }),
    }));
    sign.scale.setScalar(1.1);
    sign.position.set(pond.x, 1, pond.z);
    this.scene.add(sign);
    this.pondSign = sign;

    const mill = new THREE.Group();
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 2.4, 8), flat('#f1e6d2'));
    tower.position.y = 1.2;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.8, 8), flat('#c0503c'));
    cap.position.y = 2.8;
    const blades = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.5, 0.04), flat('#fffaf0'));
      b.position.y = 0.75;
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI) / 2;
      arm.add(b);
      blades.add(arm);
    }
    blades.position.set(0, 2.45, 0.72);
    mill.add(tower, cap, blades);
    mill.position.copy(millPos);
    this.scene.add(mill);
    this.windmill = blades;

    // Clouds drifting over the mountains.
    const cloudMat = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.35, flatShading: true });
    for (let i = 0; i < 7; i++) {
      const cl = new THREE.Group();
      const puffs = 3 + Math.floor(Math.random() * 3);
      for (let k = 0; k < puffs; k++) {
        const p = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.9, 1.6), 1), cloudMat);
        p.position.set((k - puffs / 2) * 1.2 + rand(-0.3, 0.3), rand(-0.2, 0.5), rand(-0.4, 0.4));
        p.scale.y = 0.7;
        cl.add(p);
      }
      cl.scale.setScalar(rand(1.5, 2.6) * sc);
      const cz = back - rand(40, 60) * sc;
      cl.position.set(rand(-span, span), this.groundY(cz) + rand(30, 42) * sc, cz);
      cl.userData.speed = rand(0.25, 0.6);
      cl.userData.span = span + 8;
      this.clouds.push(cl);
      this.scene.add(cl);
    }

    // Inside the town: flowers, bushes and street lamps on the grass.
    // They live in `trees`, so placing a house on their tile clears them.
    const petal = ['#ff6b8b', '#ffd23f', '#ffffff', '#b78cff', '#ff9f43'].map((c) => new THREE.MeshLambertMaterial({ color: c }));
    const stem = new THREE.MeshLambertMaterial({ color: '#3d8b37' });
    const bushMat = [flat('#4a9e3f'), flat('#57ad48')];
    const flowerGeo = new THREE.IcosahedronGeometry(0.05, 0);
    const stemGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.12, 3).translate(0, 0.06, 0);
    const pole = new THREE.MeshLambertMaterial({ color: '#3b4048' });
    const bulb = new THREE.MeshBasicMaterial({ color: '#fff3b0' });
    const used = new Set(this.trees.map((x) => key(x.tile.c, x.tile.r)));
    const add = (t: Tile, obj: THREE.Object3D) => {
      this.map.add(obj);
      this.trees.push({ mesh: obj, tile: t });
    };
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const t = { c, r };
      if (this.isRoad(t) || used.has(key(c, r))) continue;
      const p = this.tileCenter(t);
      const roadSide = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dc, dr]) => this.isRoad({ c: c + dc, r: r + dr }));
      // Street lamp facing the road, on some tiles next to it.
      if (roadSide && Math.random() < 0.22) {
        const lamp = new THREE.Group();
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.75, 6), pole);
        post.position.y = 0.375;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), bulb);
        head.position.y = 0.78;
        lamp.add(post, head);
        lamp.position.set(p.x + roadSide[0] * 0.44, 0, p.z + roadSide[1] * 0.44);
        add(t, lamp);
        continue;
      }
      const roll = Math.random();
      if (roll < 0.3) {
        // A little patch of flowers.
        const patch = new THREE.Group();
        const n = 4 + Math.floor(Math.random() * 5);
        const cx = rand(-0.25, 0.25), cz = rand(-0.25, 0.25);
        const mat = pick(petal);
        for (let k = 0; k < n; k++) {
          const s = new THREE.Mesh(stemGeo, stem);
          const f = new THREE.Mesh(flowerGeo, Math.random() < 0.8 ? mat : pick(petal));
          const x = cx + rand(-0.15, 0.15), z = cz + rand(-0.15, 0.15);
          s.position.set(x, 0, z);
          f.position.set(x, 0.13, z);
          patch.add(s, f);
        }
        patch.position.copy(p);
        add(t, patch);
      } else if (roll < 0.42) {
        const bush = new THREE.Group();
        for (let k = 0; k < 3; k++) {
          const b = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(0.12, 0.18), 0), pick(bushMat));
          b.position.set(rand(-0.15, 0.15), 0.1, rand(-0.1, 0.1));
          bush.add(b);
        }
        bush.position.set(p.x + rand(-0.25, 0.25), 0, p.z + rand(-0.25, 0.25));
        add(t, bush);
      }
    }
  }

  // ----- Adding and placing -----

  /** Start placing a drawing: the next tap on the map puts it there. */
  startPlacing(canvas: HTMLCanvasElement, kind: Kind) {
    this.pending = { canvas, kind };
    const what = kind === 'house' ? 'house' : kind === 'car' ? 'car (it goes on the road)' : 'person';
    this.onHint(`Tap the map to put your ${what}!`);
  }

  /** Use a saved map (size and road) instead of a new random one. Call before init. */
  useMap(C: number, R: number, road: string[]) {
    this.C = C;
    this.R = R;
    this.road = new Set(road);
  }

  /** Put back a saved drawing, without the fuss of a new one. */
  restore(canvas: HTMLCanvasElement, kind: Kind, x: number, z: number) {
    return this.placeAt(new THREE.Vector3(x, 0, z), canvas, kind, true);
  }

  private placeAt(p: THREE.Vector3, canvas: HTMLCanvasElement, kind: Kind, restoring = false): Entity | null {
    let e: Entity | null = null;
    if (kind === 'house') {
      const t = this.nearestTile(p, (t) => !this.isRoad(t) && !this.houseAt(t));
      if (!t) {
        if (!restoring) this.onHint('No room left for a house!');
        return null;
      }
      this.clearTree(t);
      const h = new House(this, canvas, t);
      this.houses.push(h);
      e = h;
    } else if (kind === 'car') {
      const t = this.nearestTile(p, (t) => this.isRoad(t));
      if (!t) return null;
      const c = new Car(this, canvas, t);
      this.cars.push(c);
      e = c;
    } else {
      const person = new Person(this, canvas, p);
      this.people.push(person);
      e = person;
    }
    this.scene.add(e.group);
    e.update(0, this.time);
    if (!restoring) {
      this.ripple(e.pos);
      this.onHint('');
      this.onPlaced(e, canvas);
    }
    this.onCountChange();
    return e;
  }

  private clearTree(t: Tile) {
    for (let i = this.trees.length - 1; i >= 0; i--) {
      if (this.trees[i].tile.c === t.c && this.trees[i].tile.r === t.r) {
        this.map.remove(this.trees[i].mesh);
        this.trees.splice(i, 1);
      }
    }
  }

  // ----- People and cars working together -----

  /** A stopped, empty car close enough to walk to. */
  waitingCarNear(p: THREE.Vector3): Car | null {
    let best: Car | null = null, bestD = 3.5;
    for (const c of this.cars) {
      if (c.stopped <= 0.8 || c.passenger || c.waitingFor || c.dragged) continue;
      const d = c.pos.distanceTo(p);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  /** A car just stopped: someone strolling nearby may come and hop in. */
  callPassenger(car: Car) {
    let best: Person | null = null, bestD = 5;
    for (const p of this.people) {
      if (p.state.s !== 'wander' || p.dragged) continue;
      const d = p.pos.distanceTo(car.pos);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (best) {
      car.waitingFor = best;
      best.state = { s: 'toCar', car };
    }
  }

  board(p: Person, car: Car) {
    car.passenger = p;
    car.waitingFor = null;
    p.state = { s: 'inCar', car };
    car.startRide();
  }

  dropOff(car: Car) {
    const p = car.passenger;
    if (!p) return;
    car.passenger = null;
    car.untilStop = rand(8, 16);
    p.body.scale.setScalar(1);
    p.mesh.scale.x = car.facing;
    p.facing = p.shownFacing = car.facing;
    p.pos.copy(car.pos).add(new THREE.Vector3(0, 0, 0.45));
    p.shadow.visible = true;
    p.decide();
  }

  // ----- Input -----

  private ndc(e: PointerEvent) {
    return new THREE.Vector2((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  }

  private groundPoint(e: PointerEvent) {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? p : null;
  }

  private entityAt(e: PointerEvent): Entity | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const all: Entity[] = [...this.people.filter((p) => p.state.s !== 'inHouse' && p.state.s !== 'inCar'), ...this.cars, ...this.houses];
    const hit = this.raycaster.intersectObjects(all.map((x) => x.mesh), false)[0];
    return hit ? all.find((x) => x.mesh === hit.object) ?? null : null;
  }

  private overTrash(e: PointerEvent) {
    if (!this.trash) return false;
    const r = this.trash.getBoundingClientRect();
    const pad = 24;
    return e.clientX > r.left - pad && e.clientX < r.right + pad && e.clientY > r.top - pad && e.clientY < r.bottom + pad;
  }

  private inPond(p: THREE.Vector3) {
    return ((p.x - this.pond.x) / 3.6) ** 2 + ((p.z - this.pond.z) / 2.2) ** 2 < 1;
  }

  private onDown(e: PointerEvent) {
    if (this.drag) return;
    const p = this.groundPoint(e);
    if (this.pending) {
      if (p) {
        const { canvas, kind } = this.pending;
        this.pending = null;
        this.placeAt(p, canvas, kind);
      }
      return;
    }
    const ent = this.entityAt(e);
    if (ent) {
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.drag = { e: ent, id: e.pointerId };
      ent.dragged = true;
      if (ent instanceof Car && ent.passenger) this.dropOff(ent);
      if (ent instanceof House) for (const o of [...ent.occupants]) o.leaveHouse();
      this.trash?.removeAttribute('hidden');
      return;
    }
    if (p && this.inPond(p)) {
      this.ripple(p);
      setTimeout(() => this.onWater(), 250);
      return;
    }
    if (p) {
      this.ripple(p);
      for (const person of this.people) if (person.pos.distanceTo(p) < 3) person.comeTo(p);
    }
  }

  private onMove(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    const p = this.groundPoint(e);
    if (p) {
      p.x = THREE.MathUtils.clamp(p.x, -this.C / 2, this.C / 2);
      p.z = THREE.MathUtils.clamp(p.z, -this.R / 2, this.R / 2);
      d.e.pos.copy(p);
    }
    this.trash?.classList.toggle('hot', this.overTrash(e));
  }

  private onUp(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    const ent = d.e;
    ent.dragged = false;
    const binned = e.type === 'pointerup' && this.overTrash(e);
    this.trash?.classList.remove('hot');
    this.trash?.setAttribute('hidden', '');
    if (binned) {
      this.remove(ent);
      return;
    }
    // Snap back to somewhere sensible.
    if (ent instanceof House) {
      const t = this.nearestTile(ent.pos, (t) => !this.isRoad(t) && (!this.houseAt(t) || this.houseAt(t) === ent));
      if (t) { ent.tile = t; ent.pos.copy(this.tileCenter(t)); this.clearTree(t); this.onMoved(ent); }
    } else if (ent instanceof Car) {
      const t = this.nearestTile(ent.pos, (t) => this.isRoad(t));
      if (t) ent.resetOn(t);
    } else if (ent instanceof Person) {
      ent.decide();
    }
  }

  private remove(ent: Entity) {
    if (ent instanceof Car && ent.passenger) this.dropOff(ent);
    if (ent instanceof House) for (const o of [...ent.occupants]) o.leaveHouse();
    for (const p of this.people) {
      if ((p.state.s === 'toHouse' && p.state.house === ent) || (p.state.s === 'toCar' && p.state.car === ent)) p.decide();
    }
    for (const c of this.cars) if (c.waitingFor === ent) c.waitingFor = null;
    this.people = this.people.filter((x) => x !== ent);
    this.houses = this.houses.filter((x) => x !== ent);
    this.cars = this.cars.filter((x) => x !== ent);
    this.scene.remove(ent.group);
    ent.dispose();
    this.onRemoved(ent);
    this.onCountChange();
  }

  private ripple(at: THREE.Vector3) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.15, 0.22, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(at.x, 0.03, at.z);
    this.scene.add(ring);
    this.ripples.push({ mesh: ring, life: 0 });
  }

  // ----- Loop -----

  private update(dt: number) {
    this.time += dt;
    for (const h of this.houses) h.update(dt);
    for (const c of this.cars) c.update(dt, this.time);
    for (const p of this.people) p.update(dt);
    for (const cl of this.clouds) {
      cl.position.x += cl.userData.speed * dt;
      if (cl.position.x > cl.userData.span) cl.position.x = -cl.userData.span;
    }
    if (this.windmill) this.windmill.rotation.z -= dt * 0.8;
    if (this.pondSign) {
      // Hop out of the water now and then.
      const k = (this.time % 2.4) / 2.4;
      this.pondSign.position.y = 0.6 + Math.sin(Math.min(1, k * 1.6) * Math.PI) * 0.9;
      this.pondSign.material.rotation = Math.cos(Math.min(1, k * 1.6) * Math.PI) * 0.6;
    }

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.life += dt;
      r.mesh.scale.setScalar(1 + r.life * 6);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - r.life / 0.6;
      if (r.life >= 0.6) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.ripples.splice(i, 1);
      }
    }
    this.renderer.render(this.scene, this.camera);
  }
}
