import * as THREE from "three";
import { smooth, rng, fbm } from "./noise";

const vert = `
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0);
  gl_Position = p.xyww;
}`;

const frag = `
uniform vec3 uZenith, uHorizon, uSun, uHalo;
uniform float uNight, uStorm, uTime;
varying vec3 vDir;
float h(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h(vec3(i,1.)),h(vec3(i+vec2(1,0),1.)),f.x), mix(h(vec3(i+vec2(0,1),1.)),h(vec3(i+1.,1.)),f.x), f.y); }
void main(){
  vec3 d = normalize(vDir);
  float up = clamp(d.y,0.,1.);
  vec3 col = mix(uHorizon, uZenith, pow(up,0.55));
  float s = max(dot(d,uSun),0.);
  float dayish = smoothstep(-0.25,0.1,uSun.y);
  col += uHalo * (pow(s,10.)*0.45 + pow(s,120.)*0.8) * dayish * (1.-uStorm*0.7);
  col += vec3(1.0,0.95,0.86) * smoothstep(0.99985,0.99993,dot(d,uSun)) * 14. * (1.-uStorm);
  // thin high clouds
  if(d.y>0.02){
    vec2 q = d.xz/(d.y+0.12)*2.2 + uTime*0.004;
    float c = n(q)*0.6 + n(q*2.7)*0.3 + n(q*7.)*0.1;
    col = mix(col, uHorizon*1.25, smoothstep(0.55,0.85,c)*0.35*smoothstep(0.02,0.25,d.y));
  }
  // stars
  if(uNight>0.01){
    vec3 g = floor(d*260.);
    float st = step(0.9965,h(g));
    float tw = 0.7+0.3*sin(uTime*2.+h(g+1.)*30.);
    col += st*tw*uNight*(1.-uStorm)*smoothstep(0.0,0.2,d.y)*h(g+2.)*1.6;
    float band = exp(-pow(dot(d, normalize(vec3(0.6,0.4,-0.7)))*4.,2.));
    col += vec3(0.05,0.05,0.075)*band*uNight*(n(d.xz*14.)+0.3)*(1.-uStorm);
  }
  col = mix(col, uHorizon, smoothstep(0.06,-0.02,d.y));
  gl_FragColor = vec4(col,1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const C = (h: number) => new THREE.Color(h);
const dayZen = C(0x8a6a5c), dayHor = C(0xd9a074), setZen = C(0x3c3148), setHor = C(0xa8735f);
const nightZen = C(0x020308), nightHor = C(0x140d12), stormCol = C(0x9a5a34);

export class Sky {
  mesh: THREE.Mesh;
  sunDir = new THREE.Vector3(0.5, 0.7, 0.3).normalize();
  fogColor = new THREE.Color();
  elev = 1;
  u = {
    uZenith: { value: dayZen.clone() },
    uHorizon: { value: dayHor.clone() },
    uSun: { value: this.sunDir },
    uHalo: { value: C(0xffd9b0) },
    uNight: { value: 0 },
    uStorm: { value: 0 },
    uTime: { value: 0 },
  };
  moons = new THREE.Group();
  backdrop: THREE.Mesh;

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(100, 48, 32),
      new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: vert, fragmentShader: frag, side: THREE.BackSide, depthWrite: false }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;

    const r = rng(3);
    for (const [size, x, y, z] of [[55, -2600, 1900, -2900], [24, 1800, 2600, -2400]]) {
      const g = new THREE.IcosahedronGeometry(size, 3);
      const p = g.attributes.position as THREE.BufferAttribute;
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        v.multiplyScalar(0.8 + fbm(v.x / 25 + r(), v.y / 25 + v.z / 30, 3) * 0.45);
        p.setXYZ(i, v.x * 1.25, v.y, v.z);
      }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x9a8a80, fog: false }));
      m.position.set(x, y, z);
      this.moons.add(m);
    }

    // distant ring of mountains + Olympus Mons
    const seg = 360;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const olympus = Math.exp(-Math.pow((a - 4.1) / 0.38, 2)) * 850;
      const hgt = 180 + fbm((i % seg) / 14, 3.3, 4) * 420 + Math.min(olympus, 700);
      const R = 3900;
      pos.push(Math.cos(a) * R, -200, Math.sin(a) * R, Math.cos(a) * R, hgt, Math.sin(a) * R);
      if (i < seg) {
        const k = i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    bg.setIndex(idx);
    this.backdrop = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: false, depthWrite: false }));
    this.backdrop.renderOrder = -9;
    this.backdrop.frustumCulled = false;
  }

  /** t: 0..1 (0.5 = noon) */
  update(t: number, storm: number, time: number, cam: THREE.Vector3) {
    const a = (t - 0.25) * Math.PI * 2;
    this.sunDir.set(Math.cos(a) * 0.85, Math.sin(a) * 0.9, Math.cos(a) * 0.3 + 0.32).normalize();
    this.elev = this.sunDir.y;
    const day = smooth(0.02, 0.4, this.elev);
    const night = 1 - smooth(-0.3, 0.05, this.elev);
    this.u.uZenith.value.copy(setZen).lerp(dayZen, day).lerp(nightZen, night).lerp(stormCol, storm * 0.85);
    this.u.uHorizon.value.copy(setHor).lerp(dayHor, day).lerp(nightHor, night).lerp(stormCol, storm * 0.9 * (1 - night * 0.8));
    // Martian sunsets are blue
    this.u.uHalo.value.set(0x6fa8ff).lerp(C(0xffd9b0), day);
    this.u.uNight.value = night;
    this.u.uStorm.value = storm;
    this.u.uTime.value = time;
    this.fogColor.copy(this.u.uHorizon.value);
    this.mesh.position.copy(cam);
    this.backdrop.position.set(cam.x * 0.9, 0, cam.z * 0.9);
    (this.backdrop.material as THREE.MeshBasicMaterial).color.copy(this.fogColor).multiplyScalar(0.8);
    this.moons.position.set(cam.x, 0, cam.z);
  }
}
