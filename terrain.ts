import * as THREE from "three";
import { HALF, SITES, heightAt, iceAmount, canyonDist } from "./world";
import { rng, hash2, fbm, vnoise, smooth } from "./noise";

/* ---------- tileable detail textures ---------- */
function periodicNoise(x: number, y: number, p: number, seed: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const h = (a: number, b: number) => hash2(((a % p) + p) % p + seed * 131, ((b % p) + p) % p);
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = h(xi, yi);
  const b = h(xi + 1, yi);
  const c = h(xi, yi + 1);
  const d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function makeDetailTexture() {
  const N = 512;
  const hgt = new Float32Array(N * N);
  const tone = new Float32Array(N * N);
  const r = rng(5);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let h = 0;
      let a = 0.5;
      for (let o = 0, p = 8; o < 6; o++, p *= 2) {
        h += a * periodicNoise((x / N) * p, (y / N) * p, p, o);
        a *= 0.55;
      }
      hgt[y * N + x] = h;
      tone[y * N + x] = h;
    }
  // pebbles
  for (let i = 0; i < 2600; i++) {
    const cx = r() * N;
    const cy = r() * N;
    const rad = 1.5 + Math.pow(r(), 4) * 9;
    const t = r() * 0.5 - 0.25;
    for (let dy = -Math.ceil(rad); dy <= rad; dy++)
      for (let dx = -Math.ceil(rad); dx <= rad; dx++) {
        const d = Math.hypot(dx, dy * 1.25) / rad;
        if (d >= 1) continue;
        const X = (Math.floor(cx + dx) + N) % N;
        const Y = (Math.floor(cy + dy) + N) % N;
        hgt[Y * N + X] += Math.sqrt(1 - d * d) * rad * 0.022;
        tone[Y * N + X] += t * (1 - d * d);
      }
  }
  const data = new Uint8Array(N * N * 4);
  const at = (x: number, y: number) => hgt[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const nx = (at(x - 1, y) - at(x + 1, y)) * 6;
      const ny = (at(x, y - 1) - at(x, y + 1)) * 6;
      data[i] = Math.max(0, Math.min(255, 128 + nx * 127));
      data[i + 1] = Math.max(0, Math.min(255, 128 + ny * 127));
      data[i + 2] = Math.max(0, Math.min(255, tone[y * N + x] * 235));
      data[i + 3] = 255;
    }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function terrainMaterial() {
  const detail = makeDetailTexture();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uDetail = { value: detail };
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.0)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uDetail;\nvarying vec3 vW;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec4 d1 = texture2D(uDetail, vW.xz / 5.0);
        vec4 d2 = texture2D(uDetail, vW.xz / 41.0 + 0.37);
        vec4 d3 = texture2D(uDetail, vW.xz / 317.0 + 0.71);
        diffuseColor.rgb *= (0.55 + d1.b * 0.9) * (0.7 + d2.b * 0.6) * (0.72 + d3.b * 0.56);
        // sedimentary strata on cliffs
        vec3 wn = normalize(cross(dFdx(vW), dFdy(vW)));
        float steep = smoothstep(0.12, 0.4, 1.0 - abs(wn.y));
        float band = sin(vW.y * 1.3 + d2.b * 5.0) * sin(vW.y * 0.37 + 1.0);
        diffuseColor.rgb *= 1.0 + steep * band * 0.38;
        `,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        {
          vec2 n1 = texture2D(uDetail, vW.xz / 5.0).rg * 2.0 - 1.0;
          vec2 n2 = texture2D(uDetail, vW.xz / 41.0 + 0.37).rg * 2.0 - 1.0;
          vec2 nn = n1 * 0.75 + n2 * 0.55;
          normal = normalize(normal + (viewMatrix * vec4(nn.x, 0.0, nn.y, 0.0)).xyz);
        }`,
      );
  };
  return mat;
}

/* ---------- chunked LOD terrain ---------- */
const CHUNK = 250;
const N_CHUNKS = (HALF * 2) / CHUNK;
const cSand = new THREE.Color(0xa8603d);
const cDark = new THREE.Color(0x6b3b2a);
const cLight = new THREE.Color(0xc29066);
const cRock = new THREE.Color(0x735043);
const cBasalt = new THREE.Color(0x3d2a26);
const cIce = new THREE.Color(0xdfe9f2);

function buildChunk(cx: number, cz: number, seg: number) {
  const x0 = -HALF + cx * CHUNK;
  const z0 = -HALF + cz * CHUNK;
  const step = CHUNK / seg;
  const n = seg + 1;
  const pad = n + 2;
  const H = new Float32Array(pad * pad);
  for (let j = 0; j < pad; j++)
    for (let i = 0; i < pad; i++) H[j * pad + i] = heightAt(x0 + (i - 1) * step, z0 + (j - 1) * step);

  const total = n * n + n * 4;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const p = (j + 1) * pad + i + 1;
      const x = x0 + i * step;
      const z = z0 + j * step;
      const y = H[p];
      pos.set([x, y, z], k * 3);
      v.set(H[p - 1] - H[p + 1], 2 * step, H[p - pad] - H[p + pad]).normalize();
      nor.set([v.x, v.y, v.z], k * 3);
      c.copy(cSand);
      c.lerp(cDark, smooth(0.46, 0.66, fbm(x / 190 + 3, z / 190 + 9, 4)));
      c.lerp(cLight, smooth(0.5, 0.68, fbm(x / 75 + 53, z / 75 + 11, 3)) * 0.8);
      c.lerp(cBasalt, smooth(0.55, 0.68, fbm(x / 430 + 71, z / 430, 3)) * 0.7);
      c.lerp(cRock, smooth(0.05, 0.22, 1 - v.y));
      c.multiplyScalar(0.92 + vnoise(x / 6, z / 6) * 0.16);
      if (canyonDist(x, z) < 45) c.lerp(cDark, 0.35);
      const ice = iceAmount(x, z);
      if (ice > 0) c.lerp(cIce, ice);
      col.set([c.r, c.g, c.b], k * 3);
    }

  const idx: number[] = [];
  for (let j = 0; j < seg; j++)
    for (let i = 0; i < seg; i++) {
      const a = j * n + i;
      const b = a + 1;
      const d = a + n;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  // skirts hide LOD cracks
  const edges = [
    (i: number) => i,
    (i: number) => (n - 1) * n + i,
    (i: number) => i * n,
    (i: number) => i * n + n - 1,
  ];
  let s = n * n;
  edges.forEach((edge, e) => {
    const start = s;
    for (let i = 0; i < n; i++, s++) {
      const k = edge(i);
      pos.set([pos[k * 3], pos[k * 3 + 1] - 5, pos[k * 3 + 2]], s * 3);
      nor.copyWithin(s * 3, k * 3, k * 3 + 3);
      col.copyWithin(s * 3, k * 3, k * 3 + 3);
    }
    for (let i = 0; i < seg; i++) {
      const a = edge(i);
      const b = edge(i + 1);
      const c2 = start + i;
      const d = start + i + 1;
      if (e === 0 || e === 3) idx.push(a, b, c2, b, d, c2);
      else idx.push(a, c2, b, b, c2, d);
    }
  });

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export class Terrain {
  group = new THREE.Group();
  private chunks: { mesh: THREE.Mesh; lod: number; cx: number; cz: number }[] = [];
  private queue: { i: number; lod: number; d: number }[] = [];
  private nearSeg = 128;

  constructor() {
    const mat = terrainMaterial();
    for (let cz = 0; cz < N_CHUNKS; cz++)
      for (let cx = 0; cx < N_CHUNKS; cx++) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
        mesh.receiveShadow = true;
        mesh.visible = false;
        this.group.add(mesh);
        this.chunks.push({ mesh, lod: 0, cx, cz });
      }
  }

  setQuality(high: boolean) {
    this.nearSeg = high ? 128 : 80;
  }

  private want(c: { cx: number; cz: number }, x: number, z: number) {
    const x0 = -HALF + c.cx * CHUNK;
    const z0 = -HALF + c.cz * CHUNK;
    const d = Math.hypot(Math.max(x0 - x, 0, x - x0 - CHUNK), Math.max(z0 - z, 0, z - z0 - CHUNK));
    return { d, lod: d < 140 ? this.nearSeg : d < 420 ? 56 : d < 1000 ? 28 : 16 };
  }

  private apply(i: number, lod: number) {
    const c = this.chunks[i];
    c.mesh.geometry.dispose();
    c.mesh.geometry = buildChunk(c.cx, c.cz, lod);
    c.mesh.visible = true;
    c.lod = lod;
  }

  /** Initial async build with progress */
  async prebuild(x: number, z: number, onProgress: (p: number) => void) {
    for (let i = 0; i < this.chunks.length; i++) {
      this.apply(i, this.want(this.chunks[i], x, z).lod);
      if (i % 8 === 0) {
        onProgress(i / this.chunks.length);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  update(x: number, z: number) {
    this.queue.length = 0;
    this.chunks.forEach((c, i) => {
      const w = this.want(c, x, z);
      if (w.lod !== c.lod) this.queue.push({ i, lod: w.lod, d: w.d });
    });
    if (!this.queue.length) return;
    this.queue.sort((a, b) => a.d - b.d);
    const q = this.queue[0];
    this.apply(q.i, q.lod);
  }
}

/* ---------- rocks ---------- */
export interface Collider { x: number; z: number; r: number }

function rockGeometry(seed: number, detail: number) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n =
      0.55 +
      vnoise(v.x * 1.7 + seed * 9, v.y * 1.7 + v.z * 2.3) * 0.75 +
      vnoise(v.z * 4 + seed, v.x * 4 - v.y * 3) * 0.22;
    v.multiplyScalar(n);
    v.y *= 0.68;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

const clearSpots = [
  { ...SITES.base, r: 75 },
  ...SITES.samples.map((s) => ({ ...s, r: 9 })),
  { ...SITES.pip, r: 12 },
  { ...SITES.okafor, r: 10 },
  ...SITES.pods.map((s) => ({ ...s, r: 12 })),
];
const blocked = (x: number, z: number) => clearSpots.some((s) => Math.hypot(s.x - x, s.z - z) < s.r);

class Scatter {
  meshes: THREE.InstancedMesh[] = [];
  private last = "";
  constructor(
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    private cell: number,
    private radius: number,
    private per: number,
    private min: number,
    private max: number,
    private seed: number,
    shadows: boolean,
  ) {
    const cap = Math.ceil((((radius * 2 + 1) ** 2) * per) / geos.length) + 40;
    for (const g of geos) {
      const m = new THREE.InstancedMesh(g, mat, cap);
      m.frustumCulled = false;
      m.castShadow = shadows;
      m.receiveShadow = true;
      this.meshes.push(m);
    }
  }
  update(x: number, z: number) {
    const ci = Math.floor(x / this.cell);
    const cj = Math.floor(z / this.cell);
    const k = `${ci},${cj}`;
    if (k === this.last) return;
    this.last = k;
    const counts = this.meshes.map(() => 0);
    const o = new THREE.Object3D();
    const R = this.radius;
    for (let i = ci - R; i <= ci + R; i++)
      for (let j = cj - R; j <= cj + R; j++) {
        if ((i - ci) ** 2 + (j - cj) ** 2 > R * R) continue;
        const r = rng((i * 73856093) ^ (j * 19349663) ^ this.seed);
        const cluster = 0.35 + r() * 1.3;
        for (let n = 0; n < this.per * cluster; n++) {
          const px = (i + r()) * this.cell;
          const pz = (j + r()) * this.cell;
          const s = this.min + Math.pow(r(), 3.5) * (this.max - this.min);
          const v = Math.floor(r() * this.meshes.length);
          const rot = r() * 6.28;
          if (blocked(px, pz) || iceAmount(px, pz) > 0.3) continue;
          o.position.set(px, heightAt(px, pz) + s * 0.08, pz);
          o.rotation.set((r() - 0.5) * 0.5, rot, (r() - 0.5) * 0.5);
          o.scale.set(s * (0.8 + r() * 0.5), s, s * (0.8 + r() * 0.5));
          o.updateMatrix();
          const m = this.meshes[v];
          if (counts[v] < m.instanceMatrix.count) m.setMatrixAt(counts[v]++, o.matrix);
        }
      }
    this.meshes.forEach((m, v) => {
      m.count = counts[v];
      m.instanceMatrix.needsUpdate = true;
    });
  }
}

export class Rocks {
  group = new THREE.Group();
  colliders: Collider[] = [];
  private scatters: Scatter[];

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a4630, roughness: 0.92, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x5c352a, roughness: 0.9, flatShading: true });
    const small = [rockGeometry(1, 1), rockGeometry(2, 1), rockGeometry(3, 1)];
    this.scatters = [
      new Scatter(small, mat, 30, 7, 6, 0.12, 0.75, 11, true),
      new Scatter([rockGeometry(7, 0), rockGeometry(8, 0)], dark, 8, 7, 16, 0.025, 0.14, 99, false),
    ];
    for (const s of this.scatters) this.group.add(...s.meshes);

    // large boulders across the whole map
    const big = [rockGeometry(11, 3), rockGeometry(12, 3), rockGeometry(13, 3)];
    const r = rng(77);
    const o = new THREE.Object3D();
    // grouped in sectors so frustum culling works
    const sectors = new Map<string, THREE.Matrix4[]>();
    let n = 0;
    while (n < 1900) {
      const cx = (r() - 0.5) * 3900;
      const cz = (r() - 0.5) * 3900;
      const cluster = 1 + Math.floor(r() * 4);
      for (let k = 0; k < cluster; k++, n++) {
        const x = cx + (r() - 0.5) * 22;
        const z = cz + (r() - 0.5) * 22;
        const s = 0.9 + Math.pow(r(), 3) * 4.2;
        if (blocked(x, z) || Math.hypot(x, z) < 110) continue;
        o.position.set(x, heightAt(x, z) + s * 0.1, z);
        o.rotation.set((r() - 0.5) * 0.4, r() * 6.28, (r() - 0.5) * 0.4);
        o.scale.setScalar(s);
        o.updateMatrix();
        const key = `${Math.floor(x / 800)},${Math.floor(z / 800)},${Math.floor(r() * 3)}`;
        if (!sectors.has(key)) sectors.set(key, []);
        sectors.get(key)!.push(o.matrix.clone());
        this.colliders.push({ x, z, r: s * 0.82 });
      }
    }
    sectors.forEach((list, key) => {
      const m = new THREE.InstancedMesh(big[+key.split(",")[2]], mat, list.length);
      list.forEach((mx, i) => m.setMatrixAt(i, mx));
      m.castShadow = true;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      this.group.add(m);
    });
  }

  update(x: number, z: number) {
    for (const s of this.scatters) s.update(x, z);
  }
}
