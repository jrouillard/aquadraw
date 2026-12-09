// Open-ocean scenery: rolling sea floor, 3D coral reefs and distant schools of fish.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
const smooth = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b);

/**
 * Sea floor height above floorY. Flat where the drawn fish swim (so their shadows sit on
 * the sand), rolling dunes further back and to the sides. Never negative.
 */
export function floorHeight(x: number, z: number): number {
  const k = Math.max(smooth(-z, 5, 16), smooth(Math.abs(x), 5, 12) * 0.6);
  const n = Math.sin(x * 0.35 + 1) * Math.cos(z * 0.27) * 1.2 + Math.sin(x * 0.9 + z * 0.6) * 0.35 + Math.sin(z * 0.15) * 0.8;
  return (n + 2.4) * 0.55 * k;
}

export function buildSeaFloor(floorY: number, sand: THREE.Texture): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(160, 100, 100, 70);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, -40); // spans z from +10 to -90
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, floorY + floorHeight(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  sand.repeat.set(48, 30);
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: sand }));
}

// ---------- Reefs ----------

const CORAL_COLORS = ['#ff6fa3', '#ff9a3c', '#9b5de5', '#ffd23f', '#3fd1c7', '#e94f37', '#f4a6c8'];
const ROCK_COLORS = ['#9a9286', '#a39483', '#8c9896', '#a09884'];

/** Deterministic little bump so shared polyhedron vertices move together. */
function jitter(geo: THREE.BufferGeometry, amount: number) {
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 12.9 + y * 78.2 + z * 37.7) * 43758.5;
    const f = 1 + (n - Math.floor(n) - 0.5) * amount;
    p.setXYZ(i, x * f, y * f, z * f);
  }
  geo.computeVertexNormals();
  return geo;
}

/** A branching coral: a few bent cylinders merged into one geometry. */
function branchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 5 + Math.floor(Math.random() * 4);
  for (let i = 0; i < n; i++) {
    const len = rand(0.5, 1.1);
    const c = new THREE.CylinderGeometry(0.04, 0.08, len, 6);
    c.translate(0, len / 2, 0);
    c.rotateZ(rand(-0.7, 0.7));
    c.rotateY(rand(0, Math.PI * 2));
    parts.push(c);
    // a twig on each branch
    const t = new THREE.CylinderGeometry(0.025, 0.045, len * 0.5, 5);
    t.translate(0, len * 0.25, 0);
    t.rotateZ(rand(-1.1, 1.1));
    t.translate(rand(-0.15, 0.15), len * 0.55, rand(-0.15, 0.15));
    t.rotateY(rand(0, Math.PI * 2));
    parts.push(t);
  }
  return mergeGeometries(parts)!;
}

/** edgeAt(z): visible half-width of the screen at depth z. */
export function buildReefs(floorY: number, edgeAt: (z: number) => number): THREE.Group {
  const group = new THREE.Group();
  const rockMats = ROCK_COLORS.map((c) => new THREE.MeshLambertMaterial({ color: c, flatShading: true }));
  const coralMats = CORAL_COLORS.map((c) => new THREE.MeshLambertMaterial({ color: c, flatShading: true }));
  const fanMats = CORAL_COLORS.map((c) => new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
  const branches = [branchGeometry(), branchGeometry(), branchGeometry()];
  const brain = jitter(new THREE.IcosahedronGeometry(0.5, 2), 0.18);
  const fan = new THREE.CircleGeometry(0.9, 18, 0, Math.PI);
  const tube = new THREE.CylinderGeometry(0.13, 0.17, 0.9, 10, 1, true);
  tube.translate(0, 0.45, 0);

  const placeCluster = (x: number, z: number, scale: number) => {
    const cluster = new THREE.Group();
    const r = rand(1.0, 2.0);
    const rock = new THREE.Mesh(jitter(new THREE.DodecahedronGeometry(r, 1), 0.35), pick(rockMats));
    rock.scale.y = rand(0.3, 0.5);
    rock.rotation.y = rand(0, Math.PI);
    cluster.add(rock);
    const top = r * rock.scale.y * 0.8;
    const items = 6 + Math.floor(Math.random() * 5);
    for (let i = 0; i < items; i++) {
      const a = rand(0, Math.PI * 2), d = rand(0, r * 0.6);
      const px = Math.cos(a) * d, pz = Math.sin(a) * d;
      const py = top * Math.sqrt(Math.max(0, 1 - (d / r) ** 2)) - 0.1;
      const kind = Math.random();
      let m: THREE.Mesh;
      if (kind < 0.35) {
        m = new THREE.Mesh(pick(branches), pick(coralMats));
        m.scale.setScalar(rand(0.8, 1.5));
      } else if (kind < 0.6) {
        m = new THREE.Mesh(brain, pick(coralMats));
        m.scale.set(1, 0.65, 1).multiplyScalar(rand(0.7, 1.4));
      } else if (kind < 0.8) {
        m = new THREE.Mesh(fan, pick(fanMats));
        m.scale.setScalar(rand(0.8, 1.6));
      } else {
        // a cluster of tube sponges
        m = new THREE.Mesh(tube, pick(coralMats));
        for (let k = 0; k < 2; k++) {
          const t = new THREE.Mesh(tube, m.material as THREE.Material);
          t.position.set(rand(-0.3, 0.3), 0, rand(-0.3, 0.3));
          t.scale.y = rand(0.6, 1.3);
          t.rotation.z = rand(-0.25, 0.25);
          m.add(t);
        }
      }
      m.position.set(px, py, pz);
      m.rotation.y = rand(0, Math.PI * 2);
      cluster.add(m);
    }
    cluster.scale.setScalar(scale);
    cluster.position.set(x, floorY + floorHeight(x, z) - 0.15 * scale, z);
    group.add(cluster);
  };

  // A band of reefs in the distance, wider the further away.
  for (let i = 0; i < 22; i++) {
    const z = rand(-12, -38);
    const spread = 6 + -z * 0.55;
    placeCluster(rand(-spread, spread), z, rand(0.6, 1.1));
  }
  // A few closer reefs peeking in from the edges of the screen.
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = rand(-8, -4);
    placeCluster(side * (edgeAt(z) + rand(0.3, 1.2)), z, rand(0.5, 0.7));
  }
  return group;
}

// ---------- Far schools of fish ----------

function smallFishGeometry() {
  const body = new THREE.SphereGeometry(0.5, 10, 6);
  body.scale(1, 0.42, 0.22);
  const shape = new THREE.Shape();
  shape.moveTo(-0.4, 0);
  shape.lineTo(-0.85, 0.28);
  shape.lineTo(-0.78, 0);
  shape.lineTo(-0.85, -0.28);
  shape.lineTo(-0.4, 0);
  const tail = new THREE.ShapeGeometry(shape);
  return mergeGeometries([body.toNonIndexed(), tail.toNonIndexed()])!;
}

interface School {
  center: THREE.Vector3;
  dir: number;
  speed: number;
  members: { off: THREE.Vector3; phase: number }[];
  bob: number;
}

export class FarSchools {
  mesh: THREE.InstancedMesh;
  private schools: School[] = [];
  private tmp = new THREE.Object3D();
  private count: number;
  private bounds: (z: number) => { hw: number; floor: number; top: number };

  constructor(bounds: (z: number) => { hw: number; floor: number; top: number }) {
    this.bounds = bounds;
    const palettes = [['#9fc6dd', '#b8d8ea'], ['#ffd23f', '#ffe27a'], ['#ff9a3c', '#ffb36b'], ['#c3a6ff', '#d8c6ff']];
    const nSchools = 5;
    const perSchool = 11;
    this.count = nSchools * perSchool;
    this.mesh = new THREE.InstancedMesh(
      smallFishGeometry(),
      new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }),
      this.count,
    );
    this.mesh.frustumCulled = false;
    let idx = 0;
    for (let s = 0; s < nSchools; s++) {
      const z = rand(-10, -28);
      const b = this.bounds(z);
      const school: School = {
        center: new THREE.Vector3(rand(-b.hw, b.hw), rand(b.floor + 2, b.top - 1.5), z),
        dir: Math.random() < 0.5 ? -1 : 1,
        speed: rand(0.6, 1.2),
        members: [],
        bob: rand(0, 6),
      };
      const pal = palettes[s % palettes.length];
      for (let m = 0; m < perSchool; m++) {
        school.members.push({ off: new THREE.Vector3(rand(-1.4, 1.4), rand(-0.6, 0.6), rand(-1, 1)), phase: rand(0, 6) });
        this.mesh.setColorAt(idx++, new THREE.Color(pick(pal)));
      }
      this.schools.push(school);
    }
  }

  update(t: number, dt: number) {
    let idx = 0;
    for (const s of this.schools) {
      s.center.x += s.dir * s.speed * dt;
      const b = this.bounds(s.center.z);
      // Swim off one side, come back from the other at a new height and depth.
      if (Math.abs(s.center.x) > b.hw + 3) {
        s.dir = -s.dir;
        s.center.z = rand(-10, -28);
        const nb = this.bounds(s.center.z);
        s.center.x = s.dir * -(nb.hw + 2.5);
        s.center.y = rand(nb.floor + 2, nb.top - 1.5);
      }
      const y = s.center.y + Math.sin(t * 0.4 + s.bob) * 0.5;
      for (const m of s.members) {
        const o = this.tmp;
        o.position.set(
          s.center.x + m.off.x + Math.sin(t * 0.9 + m.phase) * 0.2,
          y + m.off.y + Math.sin(t * 1.3 + m.phase) * 0.12,
          s.center.z + m.off.z,
        );
        // Facing the swim direction, with a quick side-to-side wag.
        o.rotation.set(0, (s.dir > 0 ? 0 : Math.PI) + Math.sin(t * 9 + m.phase) * 0.18, 0);
        o.scale.setScalar(0.55);
        o.updateMatrix();
        this.mesh.setMatrixAt(idx++, o.matrix);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
