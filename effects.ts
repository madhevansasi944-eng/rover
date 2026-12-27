import * as THREE from "three";
import { heightAt } from "./world";

/* ---------- soft particle pool ---------- */
export class Particles {
  points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private data: Float32Array; // size, alpha
  private vel: Float32Array;
  private life: Float32Array;
  private max: Float32Array;
  private grow: Float32Array;
  private grav: Float32Array;
  private a0: Float32Array;
  private head = 0;
  scale = { value: 600 };
  light = { value: new THREE.Color(1, 1, 1) };

  constructor(private n: number, additive = false) {
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.data = new Float32Array(n * 2);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.a0 = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("data", new THREE.BufferAttribute(this.data, 2).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: { uScale: this.scale, uLight: this.light },
      vertexShader: `
        attribute vec2 data; attribute vec3 color; varying vec4 vC; uniform float uScale;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0);
          gl_Position = projectionMatrix*mv;
          gl_PointSize = min(data.x*uScale/max(0.1,-mv.z), 420.0);
          vC = vec4(color, data.y * smoothstep(0.5, 4.0, -mv.z)); }`,
      fragmentShader: `
        varying vec4 vC; uniform vec3 uLight;
        void main(){ float d = length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard;
          float a = (1.0-d*d); a*=a;
          gl_FragColor = vec4(vC.rgb*uLight, vC.a*a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
  }

  emit(p: THREE.Vector3Like, v: THREE.Vector3Like, color: THREE.Color, size: number, alpha: number, life: number, grow = 1, grav = 0) {
    const i = this.head;
    this.head = (i + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.data[i * 2] = size;
    this.a0[i] = alpha;
    this.life[i] = this.max[i] = life;
    this.grow[i] = grow;
    this.grav[i] = grav;
  }

  update(dt: number) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) {
        this.data[i * 2 + 1] = 0;
        continue;
      }
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
      this.data[i * 2] += this.grow[i] * dt;
      const t = Math.max(0, this.life[i] / this.max[i]);
      this.data[i * 2 + 1] = this.a0[i] * t * Math.min(1, (1 - t) * 8);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.color.needsUpdate = a.data.needsUpdate = true;
  }
}

/* ---------- wheel tracks ---------- */
export class Tracks {
  mesh: THREE.Mesh;
  private max = 3000;
  private pos = new Float32Array(this.max * 4 * 3);
  private head = 0;
  private last: (THREE.Vector3[] | null)[] = [null, null];

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(this.max * 4 * 2);
    const idx: number[] = [];
    for (let i = 0; i < this.max; i++) {
      const k = i * 4;
      uv.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8);
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    const cv = document.createElement("canvas");
    cv.width = cv.height = 64;
    const c = cv.getContext("2d")!;
    c.fillStyle = "rgba(60,22,10,.35)";
    c.fillRect(6, 0, 52, 64);
    c.fillStyle = "rgba(40,12,5,.75)";
    for (let y = 4; y < 64; y += 16) c.fillRect(6, y, 52, 6);
    const t = new THREE.CanvasTexture(cv);
    const m = new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
  }

  /** side 0/1, point = wheel ground contact, right = rover right vector */
  add(side: number, p: THREE.Vector3, right: THREE.Vector3) {
    const a = p.clone().addScaledVector(right, -0.23);
    const b = p.clone().addScaledVector(right, 0.23);
    a.y = heightAt(a.x, a.z) + 0.04;
    b.y = heightAt(b.x, b.z) + 0.04;
    const prev = this.last[side];
    if (prev) {
      const d = prev[0].distanceTo(a);
      if (d < 0.6) return;
      if (d < 3) {
        const k = this.head * 12;
        this.pos.set([prev[0].x, prev[0].y, prev[0].z, prev[1].x, prev[1].y, prev[1].z, a.x, a.y, a.z, b.x, b.y, b.z], k);
        this.head = (this.head + 1) % this.max;
        this.mesh.geometry.attributes.position.needsUpdate = true;
      }
    }
    this.last[side] = [a, b];
  }
  lift() {
    this.last = [null, null];
  }
}

/* ---------- dust devils ---------- */
export class DustDevils {
  list: { x: number; z: number; vx: number; vz: number; h: number }[] = [];
  private acc = 0;
  private c = new THREE.Color(0xc98a5c);
  private p = new THREE.Vector3();
  private v = new THREE.Vector3();

  constructor() {
    for (let i = 0; i < 6; i++) this.list.push(this.spawn(0, 0, 150 + i * 120));
  }
  private spawn(x: number, z: number, dist: number) {
    const a = Math.random() * 6.28;
    return { x: x + Math.cos(a) * dist, z: z + Math.sin(a) * dist, vx: (Math.random() - 0.5) * 9, vz: (Math.random() - 0.5) * 9, h: 25 + Math.random() * 40 };
  }
  update(dt: number, parts: Particles, x: number, z: number, time: number) {
    this.acc += dt;
    const emit = this.acc > 0.035;
    if (emit) this.acc = 0;
    this.list.forEach((d, i) => {
      d.x += d.vx * dt;
      d.z += d.vz * dt;
      const dist = Math.hypot(d.x - x, d.z - z);
      if (dist > 800 || Math.hypot(d.x, d.z) < 90) this.list[i] = this.spawn(x, z, 250 + Math.random() * 300);
      if (!emit || dist > 600) return;
      const y = heightAt(d.x, d.z);
      for (let k = 0; k < 3; k++) {
        const t = Math.random();
        const r = 0.8 + t * t * d.h * 0.2;
        const a = Math.random() * 6.28 + time * 4;
        this.p.set(d.x + Math.cos(a) * r, y + t * d.h, d.z + Math.sin(a) * r);
        this.v.set(-Math.sin(a) * r * 2.5 + d.vx, 3 + Math.random() * 3, Math.cos(a) * r * 2.5 + d.vz);
        parts.emit(this.p, this.v, this.c, 1.5 + t * 7, 0.28, 1.4, 2);
      }
    });
  }
}
