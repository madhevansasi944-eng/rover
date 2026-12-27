import * as THREE from "three";
import { rng } from "./noise";

const std = (color: number, rough = 0.6, metal = 0.2, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

export function mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent?: THREE.Object3D) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  parent?.add(o);
  return o;
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (a: number, b: number, h: number, s = 16) => new THREE.CylinderGeometry(a, b, h, s);
const sph = (r: number, w = 24, h = 16) => new THREE.SphereGeometry(r, w, h);

export function strut(m: THREE.Material, r: number, parent: THREE.Object3D) {
  return mesh(cyl(r, r, 1, 8), m, 0, 0, 0, parent);
}
const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
export function setStrut(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  tmp.subVectors(b, a);
  const len = tmp.length();
  o.position.copy(a).addScaledVector(tmp, 0.5);
  o.scale.y = len;
  o.quaternion.setFromUnitVectors(UP, tmp.normalize());
}

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const solarTex = () =>
  canvasTex(512, 256, (c) => {
    c.fillStyle = "#a9adb5";
    c.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 6; j++) {
        const g = c.createLinearGradient(i * 42.6, j * 42.6, i * 42.6 + 40, j * 42.6 + 40);
        g.addColorStop(0, "#101c48");
        g.addColorStop(1, "#1d3478");
        c.fillStyle = g;
        c.fillRect(i * 42.6 + 2, j * 42.6 + 2, 39, 39);
        c.strokeStyle = "#6272a8";
        c.lineWidth = 0.7;
        c.strokeRect(i * 42.6 + 14, j * 42.6 + 2, 14, 39);
      }
  });

function label(text: string, w: number, h: number, color = "#222", bg = "transparent") {
  const t = canvasTex(512, Math.round((512 * h) / w), (c) => {
    c.fillStyle = bg;
    if (bg !== "transparent") c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    c.fillStyle = color;
    c.font = `bold ${c.canvas.height * 0.7}px sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, c.canvas.width / 2, c.canvas.height / 2, c.canvas.width);
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), std(0xffffff, 0.6, 0.1, { map: t, transparent: true }));
}

/* ---------------- ROVER ---------------- */
export interface RoverModel {
  root: THREE.Group;
  body: THREE.Group;
  wheels: { pivot: THREE.Group; spin: THREE.Group; x: number; z: number }[];
  struts: THREE.Mesh[];
  mast: THREE.Group;
  head: THREE.Group;
  panels: THREE.MeshStandardMaterial;
  lamps: THREE.SpotLight[];
  eye: THREE.MeshStandardMaterial;
  beacon: THREE.MeshStandardMaterial;
  seat: THREE.Group;
  dish: THREE.Group;
}

export const WHEEL_R = 0.48;

export function makeRover(derelict = false): RoverModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const white = std(derelict ? 0x9a7058 : 0xe6e2da, derelict ? 0.9 : 0.45, 0.25);
  const dark = std(0x25262a, 0.55, 0.6);
  const alu = std(derelict ? 0x80604c : 0xa4a8b0, 0.48, 0.8);
  const gold = std(derelict ? 0x8a6434 : 0xd6a03c, 0.32, 0.95);
  const rubber = std(0x45474c, 0.68, 0.6);

  mesh(box(1.7, 0.55, 2.5), white, 0, 1.15, 0, body);
  mesh(box(1.75, 0.16, 2.3), gold, 0, 0.84, 0, body);
  mesh(box(1.5, 0.1, 2.56), dark, 0, 1.02, 0, body);
  for (const s of [-1, 1]) {
    mesh(box(0.06, 0.34, 1.6), gold, s * 0.87, 1.16, 0, body);
    const t = label(derelict ? "OPPY·PIP" : "ARES · SPARK", 1.3, 0.2, "#1c1c22");
    t.position.set(s * 0.906, 1.2, 0);
    t.rotation.y = (s * Math.PI) / 2;
    body.add(t);
  }

  // solar deck
  const panels = std(0xffffff, 0.28, 0.55, { map: solarTex() });
  const deck = (w: number, d: number, x: number, z: number, ry = 0, tilt = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 1.47, z);
    g.rotation.z = tilt;
    mesh(box(w, 0.05, d), alu, 0, 0, 0, g);
    const p = mesh(new THREE.PlaneGeometry(w - 0.06, d - 0.06), panels, 0, 0.03, 0, g);
    p.rotation.set(-Math.PI / 2, 0, ry);
    body.add(g);
  };
  deck(1.7, 1.5, 0, -0.45);
  deck(0.85, 1.3, -1.3, -0.45, 0, derelict ? -0.5 : 0.07);
  deck(0.85, 1.3, 1.3, -0.45, 0, derelict ? 0.15 : -0.07);

  // mast with camera head
  const mast = new THREE.Group();
  mast.position.set(0.48, 1.42, 0.95);
  body.add(mast);
  mesh(cyl(0.055, 0.075, 1.15, 12), alu, 0, 0.55, 0, mast);
  mesh(cyl(0.1, 0.1, 0.12), dark, 0, 0.05, 0, mast);
  const head = new THREE.Group();
  head.position.set(0, 1.2, 0);
  mast.add(head);
  mesh(box(0.62, 0.27, 0.3), white, 0, 0, 0, head);
  const eye = std(0x0a1622, 0.05, 0.9, { emissive: 0x2aa8ff, emissiveIntensity: derelict ? 0.0 : 0.7 });
  for (const x of [-0.17, 0.17]) {
    const l = mesh(cyl(0.085, 0.095, 0.09, 20), dark, x, 0, 0.17, head);
    l.rotation.x = Math.PI / 2;
    const e = mesh(sph(0.058, 16, 10), eye, x, 0, 0.19, head);
    e.scale.z = 0.5;
  }
  mesh(box(0.1, 0.08, 0.1), gold, 0, 0.18, 0, head);
  if (derelict) head.rotation.set(0.55, -0.5, 0.2);

  // high gain antenna
  const dish = new THREE.Group();
  dish.position.set(-0.55, 1.75, -0.95);
  const d = mesh(new THREE.SphereGeometry(0.42, 28, 10, 0, Math.PI * 2, 0, 0.85), std(0xd8d8d8, 0.3, 0.7, { side: THREE.DoubleSide }), 0, 0.38, 0, dish);
  d.rotation.x = Math.PI;
  mesh(cyl(0.012, 0.012, 0.35, 6), dark, 0, 0.12, 0, dish);
  dish.rotation.x = -0.5;
  body.add(dish);
  mesh(cyl(0.03, 0.04, 0.4), alu, -0.55, 1.55, -0.95, body);
  mesh(cyl(0.012, 0.012, 1.3, 6), dark, -0.7, 2.05, 0.75, body);
  const beacon = std(0x330000, 0.3, 0.2, { emissive: 0xff3b20, emissiveIntensity: 2 });
  mesh(sph(0.04, 8, 8), beacon, -0.7, 2.72, 0.75, body);

  // RTG with fins at the back
  const rtg = new THREE.Group();
  rtg.position.set(0, 1.2, -1.5);
  rtg.rotation.x = -0.45;
  body.add(rtg);
  mesh(cyl(0.2, 0.2, 0.62, 16), dark, 0, 0, 0, rtg);
  for (let i = 0; i < 8; i++) {
    const f = mesh(box(0.02, 0.55, 0.62), alu, 0, 0, 0, rtg);
    f.rotation.y = (i / 8) * Math.PI;
  }

  // robotic arm
  const pts = [
    new THREE.Vector3(-0.5, 1.0, 1.3),
    new THREE.Vector3(-0.72, 1.28, 1.82),
    new THREE.Vector3(-0.3, 0.82, 2.0),
  ];
  for (let i = 0; i < 2; i++) setStrut(strut(alu, 0.055, body), pts[i], pts[i + 1]);
  for (const p of pts) mesh(sph(0.09, 12, 8), dark, p.x, p.y, p.z, body);
  mesh(cyl(0.13, 0.13, 0.14), gold, pts[2].x, pts[2].y - 0.1, pts[2].z, body);

  // headlights
  const lampMat = std(0xffffff, 0.2, 0.1, { emissive: 0xfff2d8, emissiveIntensity: 0 });
  const lamps: THREE.SpotLight[] = [];
  for (const x of [-0.55, 0.55]) {
    mesh(box(0.2, 0.12, 0.08), dark, x, 1.12, 1.28, body);
    const l = mesh(box(0.15, 0.07, 0.02), lampMat, x, 1.12, 1.33, body);
    l.userData.lamp = true;
    if (!derelict) {
      const s = new THREE.SpotLight(0xfff0d8, 0, 70, 0.55, 0.6, 1.2);
      s.position.set(x, 1.15, 1.35);
      s.target.position.set(x * 2, 0, 14);
      body.add(s, s.target);
      lamps.push(s);
    }
  }
  body.userData.lampMat = lampMat;

  const seat = new THREE.Group();
  seat.position.set(0, 1.52, 0.55);
  body.add(seat);

  // wheels
  const wheels: RoverModel["wheels"] = [];
  const tyre = cyl(WHEEL_R, WHEEL_R, 0.44, 32);
  tyre.rotateZ(Math.PI / 2);
  const hub = cyl(0.18, 0.18, 0.48, 16);
  hub.rotateZ(Math.PI / 2);
  const rim = new THREE.TorusGeometry(WHEEL_R - 0.03, 0.025, 6, 32);
  rim.rotateY(Math.PI / 2);
  for (const x of [-1.22, 1.22])
    for (const z of [-1.3, 0.05, 1.4]) {
      const pivot = new THREE.Group();
      const spin = new THREE.Group();
      pivot.add(spin);
      mesh(tyre, rubber, 0, 0, 0, spin);
      mesh(hub, gold, 0, 0, 0, spin);
      for (const s of [-0.22, 0.22]) mesh(rim, alu, s, 0, 0, spin);
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        const g = mesh(box(0.46, 0.035, 0.07), alu, 0, Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, spin);
        g.rotation.x = a;
      }
      for (let i = 0; i < 6; i++) {
        const sp = mesh(box(0.47, 0.035, 0.3), dark, 0, 0, 0, spin);
        sp.rotation.x = (i / 6) * Math.PI * 2;
        sp.translateZ(0.28);
      }
      pivot.position.set(x, WHEEL_R, z);
      root.add(pivot);
      wheels.push({ pivot, spin, x, z });
    }
  const struts: THREE.Mesh[] = [];
  for (let i = 0; i < 10; i++) struts.push(strut(i % 5 === 0 ? dark : alu, 0.065, root));

  return { root, body, wheels, struts, mast, head, panels, lamps, eye, beacon, seat, dish };
}

const V = () => new THREE.Vector3();
const A = V(), B = V(), P = V(), J = V();
/** rocker-bogie linkage follows wheel positions */
export function updateSuspension(r: RoverModel) {
  let k = 0;
  for (let side = 0; side < 2; side++) {
    const w = r.wheels.slice(side * 3, side * 3 + 3);
    const sx = side === 0 ? -1 : 1;
    const inner = sx * 0.95;
    const hubAt = (i: number, out: THREE.Vector3) => out.set(inner, w[i].pivot.position.y, w[i].z);
    hubAt(0, A);
    hubAt(1, B);
    J.addVectors(A, B).multiplyScalar(0.5);
    J.y += 0.42;
    P.set(inner, (J.y + w[2].pivot.position.y) / 2 + 0.55, 0.1);
    setStrut(r.struts[k++], J, A);
    setStrut(r.struts[k++], J, B);
    setStrut(r.struts[k++], P, J);
    hubAt(2, B);
    setStrut(r.struts[k++], P, B);
    A.set(sx * 0.82, P.y, 0.1);
    setStrut(r.struts[k++], A, P);
  }
}

/* ---------------- ASTRONAUT ---------------- */
export interface Astronaut {
  root: THREE.Group;
  arms: THREE.Group[];
  legs: THREE.Group[];
}

export function makeAstronaut(accent: number): Astronaut {
  const root = new THREE.Group();
  const suit = std(0xe9e6e0, 0.75, 0.05);
  const acc = std(accent, 0.5, 0.2);
  const dark = std(0x33363c, 0.6, 0.4);
  const visor = std(0xffb640, 0.06, 1, { envMapIntensity: 1.8 });
  const torso = mesh(new THREE.CapsuleGeometry(0.27, 0.36, 6, 16), suit, 0, 1.22, 0, root);
  torso.scale.z = 0.8;
  mesh(box(0.28, 0.2, 0.1), dark, 0, 1.28, 0.22, root);
  mesh(box(0.06, 0.04, 0.02), std(0x003300, 0.5, 0, { emissive: 0x33ff66, emissiveIntensity: 3 }), 0.07, 1.33, 0.28, root);
  mesh(box(0.46, 0.66, 0.24), suit, 0, 1.3, -0.3, root);
  mesh(box(0.48, 0.08, 0.26), acc, 0, 1.5, -0.3, root);
  mesh(cyl(0.29, 0.29, 0.09), acc, 0, 0.93, 0, root).scale.z = 0.8;
  mesh(sph(0.25), suit, 0, 1.73, 0, root);
  const v = mesh(sph(0.2), visor, 0, 1.73, 0.085, root);
  v.scale.set(1, 0.85, 0.95);
  mesh(new THREE.TorusGeometry(0.2, 0.035, 8, 24), dark, 0, 1.53, 0, root).rotation.x = Math.PI / 2;
  const limb = (x: number, y: number, len: number, r: number, foot: boolean) => {
    const g = new THREE.Group();
    g.position.set(x, y, 0);
    mesh(new THREE.CapsuleGeometry(r, len, 4, 10), suit, 0, -len / 2 - r * 0.5, 0, g);
    mesh(cyl(r * 1.08, r * 1.08, 0.07), acc, 0, -len * 0.55, 0, g);
    if (foot) mesh(box(0.2, 0.15, 0.32), dark, 0, -len - r * 1.6, 0.05, g);
    else mesh(sph(r * 1.05, 10, 8), dark, 0, -len - r * 1.1, 0, g);
    root.add(g);
    return g;
  };
  const arms = [limb(-0.37, 1.45, 0.5, 0.095, false), limb(0.37, 1.45, 0.5, 0.095, false)];
  const legs = [limb(-0.15, 0.88, 0.62, 0.12, true), limb(0.15, 0.88, 0.62, 0.12, true)];
  arms[0].rotation.z = -0.12;
  arms[1].rotation.z = 0.12;
  return { root, arms, legs };
}

/* ---------------- STARSHIP ---------------- */
export function makeStarship() {
  const root = new THREE.Group();
  const steelTex = canvasTex(512, 1024, (c) => {
    const r = rng(12);
    c.fillStyle = "#c9ccd1";
    c.fillRect(0, 0, 512, 1024);
    for (let y = 0; y < 1024; y += 38) {
      c.fillStyle = `rgba(${r() > 0.5 ? "255,255,255" : "60,60,75"},${0.04 + r() * 0.12})`;
      c.fillRect(0, y, 512, 38);
      c.fillStyle = "rgba(50,50,55,.55)";
      c.fillRect(0, y, 512, 2);
    }
    const g = c.createLinearGradient(0, 780, 0, 1024);
    g.addColorStop(0, "rgba(150,70,30,0)");
    g.addColorStop(1, "rgba(150,70,30,.6)");
    c.fillStyle = g;
    c.fillRect(0, 780, 512, 244);
  });
  const tiles = canvasTex(256, 1024, (c) => {
    c.fillStyle = "#141519";
    c.fillRect(0, 0, 256, 1024);
    const r = rng(4);
    for (let y = 0; y < 1024; y += 12)
      for (let x = (y / 12) % 2 ? -7 : 0; x < 256; x += 14) {
        const v = 18 + r() * 22;
        c.fillStyle = `rgb(${v},${v},${v + 4})`;
        c.fillRect(x + 1, y + 1, 12, 10);
      }
  });
  const steel = std(0xffffff, 0.4, 0.88, { map: steelTex });
  const heat = std(0xffffff, 0.75, 0.25, { map: tiles });
  const dark = std(0x222228, 0.5, 0.7);

  const R = 4.5;
  const pts: THREE.Vector2[] = [new THREE.Vector2(R * 0.96, 0), new THREE.Vector2(R, 1)];
  for (let i = 0; i <= 10; i++) pts.push(new THREE.Vector2(R, 1 + i * 3.2));
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    pts.push(new THREE.Vector2(Math.max(0.01, R * Math.pow(1 - t * t, 0.62)), 33 + t * 16));
  }
  const hull = new THREE.Group();
  hull.position.y = 5;
  root.add(hull);
  mesh(new THREE.LatheGeometry(pts, 40, Math.PI / 2, Math.PI), heat, 0, 0, 0, hull);
  mesh(new THREE.LatheGeometry(pts, 40, -Math.PI / 2, Math.PI), steel, 0, 0, 0, hull);

  const flap = (shape: [number, number][], y: number, side: number) => {
    const s = new THREE.Shape(shape.map(([a, b]) => new THREE.Vector2(a, b)));
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.45, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.1, bevelSegments: 2 });
    g.translate(0, 0, -0.22);
    const m = mesh(g, heat, side * (y > 20 ? 3.3 : R - 0.15), y, 0, hull);
    if (side < 0) m.rotation.y = Math.PI;
  };
  for (const s of [-1, 1]) {
    flap([[0, 0], [4.2, -0.8], [4.2, 5], [0, 10]], 2, s);
    flap([[0, 0], [3.2, 0], [2.6, 3.2], [-1.4, 7]], 34, s);
  }
  // engines
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const inner = i % 2 === 0;
    const rr = inner ? 1.5 : 3.0;
    mesh(new THREE.CylinderGeometry(0.55, inner ? 0.9 : 1.15, 1.8, 20, 1, true), std(0x3a3436, 0.4, 0.9, { side: THREE.DoubleSide }), Math.cos(a) * rr, -0.6, Math.sin(a) * rr, hull);
  }
  mesh(cyl(4.3, 4.3, 0.3, 40), dark, 0, 0.1, 0, hull);
  // landing legs
  const legs = new THREE.Group();
  root.add(legs);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.52;
    const c = Math.cos(a), s = Math.sin(a);
    setStrut(strut(steel, 0.32, legs), new THREE.Vector3(c * 4.4, 9, s * 4.4), new THREE.Vector3(c * 7.4, 0.3, s * 7.4));
    setStrut(strut(dark, 0.18, legs), new THREE.Vector3(c * 4.4, 5.4, s * 4.4), new THREE.Vector3(c * 6.6, 2.6, s * 6.6));
    mesh(cyl(0.9, 1.1, 0.35), dark, c * 7.4, 0.15, s * 7.4, legs);
  }
  // windows
  const win = std(0x102030, 0.1, 0.8, { emissive: 0xffd48a, emissiveIntensity: 0.9 });
  for (let i = -3; i <= 3; i++) {
    const a = i * 0.17;
    const w = mesh(sph(0.34, 12, 10), win, Math.sin(a) * 4.32, 35.5, Math.cos(a) * 4.32, hull);
    w.scale.z = 0.45;
    w.lookAt(0, 35.5, 0);
  }
  const txt = label("ARES HOPE", 9, 1.3, "#14161c");
  txt.position.set(0, 20, 4.56);
  hull.add(txt);
  // cargo hatch + ramp
  mesh(box(2.4, 3.2, 0.2), dark, 0, 9, 4.45, hull);
  const ramp = mesh(box(2.4, 0.18, 16.9), std(0x8d9098, 0.5, 0.8), 0, 6.2, 10.25, legs);
  ramp.rotation.x = Math.atan2(12.4, 11.5);
  return { root, hull, legs };
}

/* ---------------- BASE ---------------- */
export function makeHabitat() {
  const root = new THREE.Group();
  const white = std(0xddd6cc, 0.7, 0.1);
  const dark = std(0x34363c, 0.6, 0.5);
  const glow = std(0x223322, 0.3, 0.2, { emissive: 0xffc678, emissiveIntensity: 1.4 });
  const glass = std(0xbfe8ff, 0.05, 0.4, { transparent: true, opacity: 0.28, depthWrite: false });
  const dome = (x: number, z: number, r: number, m: THREE.Material) => {
    mesh(new THREE.SphereGeometry(r, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), m, x, 0, z, root);
    mesh(cyl(r + 0.2, r + 0.5, 0.8, 40), dark, x, 0.2, z, root);
  };
  dome(0, 0, 6, white);
  dome(-13, 3, 4.4, white);
  dome(-4, -13, 5, glass);
  const green = std(0x3f9a3a, 0.8, 0, { emissive: 0x1d5a16, emissiveIntensity: 0.6 });
  const r = rng(8);
  for (let i = 0; i < 70; i++) {
    const a = r() * 6.28, d = Math.sqrt(r()) * 4;
    mesh(new THREE.IcosahedronGeometry(0.25 + r() * 0.45, 0), green, -4 + Math.cos(a) * d, 0.8 + r() * 0.3, -13 + Math.sin(a) * d, root);
  }
  const tube = (ax: number, az: number, bx: number, bz: number) =>
    setStrut(strut(white, 1.3, root), new THREE.Vector3(ax, 1.3, az), new THREE.Vector3(bx, 1.3, bz));
  tube(-5, 1.2, -10, 2.3);
  tube(-1.5, -5, -3.2, -9);
  for (let i = 0; i < 7; i++) {
    const a = -0.9 + i * 0.3;
    const w = mesh(box(0.8, 0.5, 0.15), glow, Math.sin(a) * 5.72, 1.8, Math.cos(a) * 5.72, root);
    w.lookAt(0, 1.8, 0);
  }
  mesh(box(2, 2.6, 1.6), dark, 6.2, 1.3, 0, root);
  mesh(box(0.1, 1.9, 1), glow, 7.22, 1.1, 0, root);
  // comms tower
  const top = new THREE.Vector3(-20, 14, -9);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * 6.28;
    setStrut(strut(dark, 0.1, root), new THREE.Vector3(-20 + Math.cos(a) * 2, 0, -9 + Math.sin(a) * 2), top);
  }
  const d = mesh(new THREE.SphereGeometry(2.4, 32, 12, 0, 6.28, 0, 0.8), std(0xe4e4e4, 0.35, 0.6, { side: THREE.DoubleSide }), -20, 16, -8, root);
  d.rotation.x = -2.1;
  const blink = std(0x300, 0.4, 0, { emissive: 0xff2211, emissiveIntensity: 4 });
  mesh(sph(0.2), blink, -20, 17.2, -9, root);
  // solar farm
  const sm = std(0xffffff, 0.25, 0.6, { map: solarTex() });
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      const x = -30 - j * 6.5, z = 4 + i * 4.2;
      mesh(cyl(0.12, 0.12, 1.4), dark, x, 0.7, z, root);
      const p = mesh(box(5.5, 0.1, 2.8), sm, x, 1.6, z, root);
      p.rotation.x = -0.45;
    }
  // crates and tanks
  for (let i = 0; i < 14; i++) {
    const m = [white, dark, std(0xc4602c, 0.6, 0.3)][i % 3];
    const s = 0.8 + r() * 0.8;
    const c = mesh(box(s * 1.3, s, s), m, 7 + r() * 9, s / 2, 6 + r() * 8, root);
    c.rotation.y = r() * 3;
  }
  for (let i = 0; i < 3; i++) {
    mesh(new THREE.CapsuleGeometry(1.2, 3, 8, 20), white, 10, 2.7, -8 - i * 3, root);
  }
  // flag
  mesh(cyl(0.06, 0.06, 6, 8), dark, 9, 3, 1, root);
  const flag = label("MARS", 2.6, 1.5, "#ffffff", "#b33a1e");
  flag.position.set(10.35, 5.2, 1);
  (flag.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  root.add(flag);
  return root;
}

export function makePod() {
  const root = new THREE.Group();
  const white = std(0xd8d2c8, 0.55, 0.3);
  const orange = std(0xd8661f, 0.5, 0.3);
  mesh(cyl(1.3, 1.6, 1.8, 8), white, 0, 1.2, 0, root);
  mesh(cyl(1.35, 1.35, 0.3, 8), orange, 0, 1.6, 0, root);
  mesh(cyl(0.5, 1.3, 0.8, 8), orange, 0, 2.5, 0, root);
  mesh(cyl(0.05, 0.05, 3, 6), std(0x333333, 0.5, 0.6), 0, 4.3, 0, root);
  const lamp = std(0x022, 0.3, 0, { emissive: 0x32e6c0, emissiveIntensity: 4 });
  mesh(sph(0.22), lamp, 0, 5.9, 0, root);
  for (const s of [-1, 1]) {
    const p = mesh(box(2.4, 0.06, 1.4), std(0xffffff, 0.3, 0.6, { map: solarTex() }), s * 2.6, 1.9, 0, root);
    p.rotation.z = -s * 0.25;
  }
  return root;
}
