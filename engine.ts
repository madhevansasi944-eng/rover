import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { SITES, HALF, heightAt, iceAmount, canyonDist } from "./world";
import { Terrain, Rocks, Collider } from "./terrain";
import { Sky } from "./sky";
import { makeRover, makeAstronaut, makeStarship, makeHabitat, makePod, updateSuspension, mesh, Astronaut, WHEEL_R } from "./models";
import { Particles, Tracks, DustDevils } from "./effects";
import { Audio3 } from "./audio";
import { clamp, lerp, smooth, rng } from "./noise";

export type Phase = "loading" | "menu" | "playing" | "paused" | "dead" | "launch" | "ending";
export interface Marker { name: string; x: number; z: number; kind: "goal" | "base" | "pod" | "find" }
export interface HudState {
  phase: Phase; progress: number;
  battery: number; capacity: number; integrity: number; dust: number; temp: number; speed: number;
  sol: number; clock: string; storm: number; charge: number; heading: number; odo: number; alt: number;
  stage: number; title: string; desc: string; dist: number | null;
  markers: (Marker & { bearing: number; dist: number })[];
  prompt: string; hold: number; radio: { from: string; text: string; id: number } | null;
  lyric: number; region: string; lights: boolean; cam: string; hibernating: boolean; countdown: number;
  way: { x: number; y: number; dist: number; on: boolean } | null;
  muted: boolean; high: boolean; deathReason: string; finds: number; totalFinds: number; crew: string;
}

const CAMS = ["CHASE", "MASTCAM", "DRONE", "CINEMA"];
const DAY = 600;
const G = 3.72;
const START = { x: 0, z: 8, h: Math.PI };
const HAB = { x: -32, z: -24 };
const PAD = { x: SITES.starship.x, z: SITES.starship.z + 18 };

const LORE = [
  "Iron-nickel meteorite. It crossed the solar system to land right here.",
  "Hematite 'blueberries' – they only form where water once flowed.",
  "Jarosite vein. Acidic water lived in this rock, long ago.",
  "Glassy impact melt, still shining after a billion years.",
  "Ancient mud cracks. There was a shoreline here!",
  "Olivine crystals, green as a memory of Earth.",
  "A perfectly layered sandstone – a diary of ten thousand windy seasons.",
  "Gypsum streak. Another whisper of water.",
];

const gradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uHurt: { value: 0 }, uStorm: { value: 0 }, uMast: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime,uHurt,uStorm,uMast; varying vec2 vUv;
    void main(){
      vec2 d = vUv-0.5; float r2 = dot(d,d);
      vec2 off = d*r2*(0.006+uHurt*0.04+uMast*0.012);
      vec3 c = vec3(texture2D(tDiffuse,vUv-off).r, texture2D(tDiffuse,vUv).g, texture2D(tDiffuse,vUv+off).b);
      c = mix(c, c*c*(3.0-2.0*c), 0.28);
      float l = dot(c,vec3(.299,.587,.114));
      c = mix(vec3(l), c, 1.08 - uHurt*0.5);
      c *= 1.0 - r2*(0.55+uStorm*0.5+uMast*0.5);
      c = mix(c, vec3(0.5,0.05,0.0), uHurt*r2*0.9);
      float g = fract(sin(dot(vUv*vec2(1233.,917.)+fract(uTime),vec2(12.9898,78.233)))*43758.5453);
      c += (g-0.5)*(0.025+uStorm*0.05+uMast*0.02);
      gl_FragColor = vec4(c,1.0);
    }`,
};

interface Target { x: number; z: number; r: number; time: number; label: string; done: () => void; drill?: boolean }

export class Game {
  audio = new Audio3();
  touch = { x: 0, y: 0 };
  private keys = new Set<string>();
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(58, 1, 0.3, 9000);
  private composer!: EffectComposer;
  private bloom!: UnrealBloomPass;
  private grade!: ShaderPass;
  private terrain = new Terrain();
  private rocks = new Rocks();
  private sky = new Sky();
  private sun = new THREE.DirectionalLight(0xffe4c8, 3);
  private hemi = new THREE.HemisphereLight(0xd8a57c, 0x5a2a18, 0.9);
  private rover = makeRover();
  private ship = makeStarship();
  private pip = makeRover(true);
  private dust = new Particles(2200);
  private fire = new Particles(900, true);
  private stormP!: THREE.Points;
  private tracks = new Tracks();
  private devils = new DustDevils();
  private colliders = new Map<string, Collider[]>();
  private crew: { a: Astronaut; name: string; home: THREE.Vector3; goal: THREE.Vector3; wait: number; t: number }[] = [];
  private okafor = makeAstronaut(0x2f8f4e);
  private samples: THREE.Group[] = [];
  private finds: { x: number; z: number; obj: THREE.Object3D; got: boolean }[] = [];
  private beacons: THREE.Mesh[] = [];
  private pulse!: THREE.Mesh;
  private pulseT = -1;
  private flame!: THREE.Group;
  private mapCanvas = document.createElement("canvas");

  private phase: Phase = "loading";
  private progress = 0;
  private pos = new THREE.Vector3(START.x, 0, START.z);
  private heading = START.h;
  private speed = 0;
  private vy = 0;
  private grounded = true;
  private pitch = 0;
  private roll = 0;
  private battery = 100;
  private capacity = 100;
  private integrity = 100;
  private dirt = 0;
  private time = 0.33;
  private sol = 1;
  private elapsed = 0;
  private odo = 0;
  private charge = 0;
  private storm = 0;
  private stormClock = 160;
  private stormDur = 0;
  private lights = false;
  private autoLit = false;
  private camMode = 0;
  private orbit = { yaw: 0, pitch: 0.28, dist: 10, drag: false, idle: 9 };
  private hibernating = false;
  private stage = 0;
  private sampled = [false, false, false];
  private ice = 0;
  private holdT = 0;
  private holdLock = false;
  private radioQ: { from: string; text: string }[] = [];
  private radio: HudState["radio"] = null;
  private radioT = 0;
  private radioId = 0;
  private lyric = -1;
  private region = "";
  private regionT = 0;
  private lastRegion = "";
  private countdown = 0;
  private launchT = 0;
  private departed = false;
  private warned = false;
  private deathReason = "";
  private prompt = "";
  private drilling = false;
  private hudT = 0;
  private raf = 0;
  private last = performance.now();
  private disposed = false;
  private high = true;
  private camPos = new THREE.Vector3();
  private off: (() => void)[] = [];

  constructor(private el: HTMLElement, private onHud: (s: HudState) => void) {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" }));
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    el.appendChild(r.domElement);
    r.domElement.style.touchAction = "none";
    this.scene.fog = new THREE.FogExp2(0xd9a074, 0.00075);
    this.setupPost();
    this.buildScene();
    this.bind();
    this.resize();
    this.load();
  }

  private async load() {
    await this.terrain.prebuild(this.pos.x, this.pos.z, (p) => {
      this.progress = p;
      this.emit();
    });
    if (this.disposed) return;
    this.buildMap();
    this.phase = "menu";
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    this.emit();
    this.loop();
  }

  /* ------------------------------------------------ setup */
  private setupPost() {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.32, 0.5, 1.3);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(gradeShader);
    this.composer.addPass(this.grade);
  }

  private addCollider(x: number, z: number, r: number) {
    const k = `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
    if (!this.colliders.has(k)) this.colliders.set(k, []);
    this.colliders.get(k)!.push({ x, z, r });
  }

  private place(o: THREE.Object3D, x: number, z: number, dy = 0) {
    o.position.set(x, heightAt(x, z) + dy, z);
    this.scene.add(o);
    return o;
  }

  private buildScene() {
    const s = this.scene;
    s.add(this.sky.mesh, this.sky.moons, this.sky.backdrop, this.terrain.group, this.rocks.group);
    s.add(this.hemi, this.sun, this.sun.target);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -55;
    sc.right = sc.top = 55;
    sc.near = 1;
    sc.far = 320;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;

    // environment for metal reflections
    const env = new THREE.Scene();
    const eg = new THREE.SphereGeometry(10, 32, 16);
    const cols: number[] = [];
    const p = eg.attributes.position;
    const top = new THREE.Color(0x9a7a70), hor = new THREE.Color(0xffd0a0), gnd = new THREE.Color(0x70301a), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 10;
      if (y > 0) c.copy(hor).lerp(top, Math.sqrt(y));
      else c.copy(hor).lerp(gnd, Math.min(1, -y * 4));
      cols.push(c.r, c.g, c.b);
    }
    eg.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    env.add(new THREE.Mesh(eg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const spot = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 3, 2.6) }));
    spot.position.set(5, 6, 3);
    env.add(spot);
    const pm = new THREE.PMREMGenerator(this.renderer);
    s.environment = pm.fromScene(env, 0.02).texture;
    pm.dispose();

    s.add(this.rover.root, this.dust.points, this.fire.points, this.tracks.mesh);
    for (const l of this.rocks.colliders) this.addCollider(l.x, l.z, l.r);

    // base
    this.place(this.ship.root, SITES.starship.x, SITES.starship.z);
    this.addCollider(SITES.starship.x, SITES.starship.z, 4.8);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.52;
      this.addCollider(SITES.starship.x + Math.cos(a) * 7.4, SITES.starship.z + Math.sin(a) * 7.4, 1);
    }
    this.place(makeHabitat(), HAB.x, HAB.z);
    for (const [x, z, rr] of [[0, 0, 6.5], [-13, 3, 4.9], [-4, -13, 5.5], [10, -11, 1.8], [10, -8, 1.6], [10, -14, 1.6], [-20, -9, 2.2], [6.5, 0, 1.6]])
      this.addCollider(HAB.x + x, HAB.z + z, rr);
    const habLight = new THREE.PointLight(0xffb870, 60, 40, 1.6);
    this.place(habLight, HAB.x + 9, HAB.z + 2, 4);

    // flame for launch
    this.flame = new THREE.Group();
    const fm = (color: THREE.Color, r0: number, len: number) => {
      const m = new THREE.Mesh(
        new THREE.ConeGeometry(r0, len, 24, 1, true),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      );
      m.rotation.x = Math.PI;
      m.position.y = -len / 2;
      this.flame.add(m);
    };
    fm(new THREE.Color(5, 2, 0.6), 3.6, 24);
    fm(new THREE.Color(5, 5, 8), 2, 11);
    const fl = new THREE.PointLight(0xff9a4a, 3000, 250, 1.6);
    fl.position.y = -6;
    this.flame.add(fl);
    this.flame.visible = false;
    this.ship.hull.add(this.flame);

    // supply pods
    for (const pd of SITES.pods) {
      this.place(makePod(), pd.x, pd.z);
      this.addCollider(pd.x, pd.z, 1.8);
    }

    // crew
    const names = ["Cmdr. Reyes", "Dr. Chen", "Eng. Novak"];
    [0xd8552a, 0x2a6fd8, 0xd8b02a].forEach((col, i) => {
      const a = makeAstronaut(col);
      const home = new THREE.Vector3([-12, -20, 17][i], 0, [-8, -6, -24][i]);
      this.place(a.root, home.x, home.z);
      this.crew.push({ a, name: names[i], home, goal: home.clone(), wait: i * 2, t: 0 });
    });
    this.place(this.okafor.root, SITES.okafor.x, SITES.okafor.z);
    this.sit(this.okafor);

    // PIP, the lost rover
    this.place(this.pip.root, SITES.pip.x, SITES.pip.z, -0.28);
    this.pip.root.rotation.set(0.07, 2.2, 0.13);
    updateSuspension(this.pip);
    this.addCollider(SITES.pip.x, SITES.pip.z, 1.8);
    const mound = mesh(new THREE.SphereGeometry(1.6, 20, 10), new THREE.MeshStandardMaterial({ color: 0xa04e28, roughness: 1 }), 0, 0, 0);
    mound.scale.set(1.3, 0.32, 0.8);
    this.place(mound, SITES.pip.x + 1.3, SITES.pip.z + 0.4);

    // science rocks
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x4a2a22, roughness: 0.8, flatShading: true });
    SITES.samples.forEach((p2, i) => {
      const g = new THREE.Group();
      const rock = mesh(new THREE.DodecahedronGeometry(1.3, 0), rockMat, 0, 0.6, 0, g);
      rock.scale.set(1.2, 0.8, 1);
      const cm = new THREE.MeshStandardMaterial({ color: 0x55ddee, emissive: [0x1fb8d8, 0x2ad87a, 0xb45ae8][i], emissiveIntensity: 1.6, roughness: 0.15, metalness: 0.4 });
      const r = rng(i + 4);
      for (let k = 0; k < 9; k++) {
        const cr = mesh(new THREE.ConeGeometry(0.12 + r() * 0.12, 0.5 + r() * 0.7, 6), cm, (r() - 0.5) * 2, 0.9 + r() * 0.5, (r() - 0.5) * 1.6, g);
        cr.rotation.set((r() - 0.5) * 0.9, 0, (r() - 0.5) * 0.9);
      }
      this.place(g, p2.x, p2.z);
      this.addCollider(p2.x, p2.z, 1.5);
      this.samples.push(g);
    });

    // hidden discoveries
    const spots = [[-80, 220], [640, 80], [-520, -380], [-1000, 320], [380, -950], [1100, 660], [-300, 1150], [-1450, -700]];
    const fmat = new THREE.MeshStandardMaterial({ color: 0x8a8f9a, roughness: 0.25, metalness: 0.95, emissive: 0x223844, flatShading: true });
    for (const [x, z] of spots) {
      const o = mesh(new THREE.IcosahedronGeometry(0.7, 0), fmat);
      o.scale.y = 0.75;
      this.place(o, x, z, 0.4);
      this.finds.push({ x, z, obj: o, got: false });
    }

    // goal beacons
    const bm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `varying float vY; void main(){ vY=uv.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying float vY; void main(){ gl_FragColor=vec4(0.3,1.0,0.85, pow(1.0-vY,2.0)*0.18); }`,
    });
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 90, 16, 1, true), bm);
      s.add(b);
      this.beacons.push(b);
    }
    this.pulse = new THREE.Mesh(
      new THREE.RingGeometry(0.94, 1, 96),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2, 1.8), transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false }),
    );
    this.pulse.rotation.x = -Math.PI / 2;
    this.pulse.visible = false;
    s.add(this.pulse);

    // storm particles
    const n = 3000;
    const sp = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) sp[i] = Math.random() * 60 - 30;
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    const dc = document.createElement("canvas");
    dc.width = dc.height = 32;
    const dx = dc.getContext("2d")!;
    dx.fillStyle = "#fff";
    dx.arc(16, 16, 14, 0, 7);
    dx.fill();
    this.stormP = new THREE.Points(sg, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(dc), alphaTest: 0.05, color: 0xd29a6a, size: 0.09, transparent: true, opacity: 0, depthWrite: false }));
    this.stormP.frustumCulled = false;
    s.add(this.stormP);
  }

  private sit(a: Astronaut) {
    a.legs.forEach((l) => (l.rotation.x = -1.4));
    a.arms.forEach((l) => (l.rotation.x = -0.4));
    if (a.root.parent !== this.rover.seat) a.root.position.y -= 0.55;
  }

  private bind() {
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void, o?: AddEventListenerOptions) => {
      window.addEventListener(t, f, o);
      this.off.push(() => window.removeEventListener(t, f));
    };
    on("keydown", (e) => {
      if (e.code.startsWith("Arrow") || e.code === "Space") e.preventDefault();
      if (!e.repeat) this.key(e.code, true);
    });
    on("keyup", (e) => this.key(e.code, false));
    on("blur", () => this.keys.clear());
    on("resize", () => this.resize());
    const cv = this.renderer.domElement;
    let px = 0, py = 0, id = -1;
    cv.addEventListener("pointerdown", (e) => {
      id = e.pointerId; px = e.clientX; py = e.clientY;
      this.orbit.drag = true;
      cv.setPointerCapture(id);
    });
    cv.addEventListener("pointermove", (e) => {
      if (!this.orbit.drag || e.pointerId !== id) return;
      this.orbit.yaw -= (e.clientX - px) * 0.005;
      this.orbit.pitch = clamp(this.orbit.pitch + (e.clientY - py) * 0.004, -0.15, 1.35);
      px = e.clientX; py = e.clientY;
      this.orbit.idle = 0;
    });
    const up = () => (this.orbit.drag = false);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.orbit.dist = clamp(this.orbit.dist * (1 + Math.sign(e.deltaY) * 0.1), 4.5, 45);
    }, { passive: false });
  }

  private resize() {
    const w = this.el.clientWidth || window.innerWidth;
    const h = this.el.clientHeight || window.innerHeight;
    const pr = Math.min(devicePixelRatio, this.high ? 1.5 : 1);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dust.scale.value = this.fire.scale.value = (h * pr) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.off.forEach((f) => f());
    this.audio.stopSong();
    this.audio.ctx?.close();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /* ------------------------------------------------ public actions */
  key(code: string, down: boolean) {
    if (!down) {
      this.keys.delete(code);
      return;
    }
    this.keys.add(code);
    if (this.phase === "paused" && (code === "Escape" || code === "KeyP")) return this.resume();
    if (this.phase !== "playing") return;
    if (code === "Escape" || code === "KeyP") this.pause();
    if (code === "KeyC") {
      this.camMode = (this.camMode + 1) % CAMS.length;
      this.orbit.yaw = 0;
      this.audio.beep("click");
    }
    if (code === "KeyL") {
      this.lights = !this.lights;
      this.audio.beep("click");
    }
    if (code === "KeyH") this.toggleHibernate();
    if (code === "KeyF") this.scan();
    if (code === "KeyR") this.unstuck();
  }

  start() {
    this.audio.init();
    this.audio.beep("chirp");
    this.phase = "playing";
    this.camMode = 0;
    this.orbit.yaw = 0;
    this.orbit.pitch = 0.22;
    this.say("Cmdr. Reyes", "Spark, this is Ares Base. You're our legs out there. The Starship can't lift off until the mission is complete.");
    this.say("Cmdr. Reyes", "First job: scan three crystal outcrops. Follow the green light. Hold E when you're close.");
  }

  pause() {
    this.phase = "paused";
    this.audio.ctx?.suspend();
    window.speechSynthesis?.pause();
    this.emit();
  }
  resume() {
    this.phase = "playing";
    this.audio.ctx?.resume();
    window.speechSynthesis?.resume();
    this.last = performance.now();
  }
  toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    this.emit();
  }
  toggleQuality() {
    this.high = !this.high;
    this.bloom.enabled = this.high;
    this.terrain.setQuality(this.high);
    this.sun.shadow.mapSize.setScalar(this.high ? 2048 : 1024);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.resize();
    this.emit();
  }

  playRhyme() {
    this.audio.init();
    this.lyric = -1;
    this.audio.sing((i) => {
      this.lyric = i;
      this.emit();
    });
  }

  respawn() {
    const spots = [{ x: START.x, z: START.z }, ...SITES.pods.map((p) => ({ x: p.x + 5, z: p.z }))];
    spots.sort((a, b) => Math.hypot(a.x - this.pos.x, a.z - this.pos.z) - Math.hypot(b.x - this.pos.x, b.z - this.pos.z));
    this.pos.set(spots[0].x, heightAt(spots[0].x, spots[0].z), spots[0].z);
    this.battery = this.capacity * 0.7;
    this.integrity = 75;
    this.dirt = 0;
    this.speed = this.vy = 0;
    this.warned = false;
    this.storm = this.stormDur = 0;
    this.stormClock = 200;
    this.audio.stopSong();
    this.lyric = -1;
    this.tracks.lift();
    this.phase = "playing";
    this.say("Dr. Chen", "Spark? SPARK! You're back. We heard you… we heard every note.");
  }

  continueExploring() {
    this.audio.stopSong();
    this.lyric = -1;
    this.phase = "playing";
    this.camMode = 0;
    this.say("Cmdr. Reyes (orbit)", "We can still hear you, Spark. Keep exploring. We'll come back for you — that's a promise.");
  }

  private toggleHibernate() {
    if (!this.hibernating && Math.abs(this.speed) > 1) {
      this.say("Spark", "I need to stop before I can sleep.");
      return;
    }
    this.hibernating = !this.hibernating;
    this.audio.beep("click");
  }

  private unstuck() {
    this.speed = 0;
    this.pos.x -= Math.sin(this.heading) * 4;
    this.pos.z -= Math.cos(this.heading) * 4;
    this.pos.y = heightAt(this.pos.x, this.pos.z) + 1;
    this.battery = Math.max(1, this.battery - 3);
    this.tracks.lift();
  }

  private scan() {
    if (this.pulseT >= 0 || this.battery < 2) return;
    this.battery -= 1.5;
    this.pulseT = 0;
    this.audio.beep("scan");
    const un = this.finds.filter((f) => !f.got);
    if (un.length) {
      const near = un.reduce((a, b) => (Math.hypot(a.x - this.pos.x, a.z - this.pos.z) < Math.hypot(b.x - this.pos.x, b.z - this.pos.z) ? a : b));
      const d = Math.hypot(near.x - this.pos.x, near.z - this.pos.z);
      const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
      const b = (Math.atan2(near.x - this.pos.x, -(near.z - this.pos.z)) + Math.PI * 2) % (Math.PI * 2);
      this.say("Spark", `Scan complete. Unknown object ${Math.round(d)} metres ${dirs[Math.round(b / (Math.PI / 4)) % 8]}.`);
    }
  }

  private say(from: string, text: string) {
    this.radioQ.push({ from, text });
  }

  /* ------------------------------------------------ missions */
  private objective(): { title: string; desc: string; targets: { x: number; z: number; name: string }[] } {
    const t = (name: string, p: { x: number; z: number }) => ({ name, x: p.x, z: p.z });
    switch (this.stage) {
      case 0: return { title: "Crystal Hunt", desc: `Scan the crystal outcrops (${this.sampled.filter(Boolean).length}/3)`, targets: SITES.samples.map((p, i) => ({ p, i })).filter((o) => !this.sampled[o.i]).map((o) => t("Sample " + (o.i + 1), o.p)) };
      case 1: return { title: "The Old Friend", desc: "An old rover's signal is fading in the west. Find it.", targets: [t("Weak signal", SITES.pip)] };
      case 2: return { title: "Missing in the Canyon", desc: "Rescue Dr. Okafor in Valles Spark. Enter from either end.", targets: [t("Okafor", SITES.okafor)] };
      case 3: return { title: "Bring Her Home", desc: "Carry Dr. Okafor back to Ares Base.", targets: [t("Ares Base", SITES.base)] };
      case 4: return { title: "Ice for the Ride Home", desc: `Drill ice in Frost Crater for fuel (${this.ice}/3)`, targets: [t("Frost Crater", SITES.ice)] };
      case 5: return { title: "Fuel the Starship", desc: "Deliver the ice to the foot of the Starship ramp.", targets: [t("Starship ramp", PAD)] };
      case 6: return { title: "Launch Day", desc: "Start the launch sequence at the ramp.", targets: [t("Launch console", PAD)] };
      default: return { title: "Free Roam", desc: `Discover the secrets of Mars (${this.finds.filter((f) => f.got).length}/${this.finds.length})`, targets: this.finds.filter((f) => !f.got).slice(0, 3).map((f) => t("Unknown", f)) };
    }
  }

  private interaction(): Target | null {
    const near = (x: number, z: number, r: number) => Math.hypot(this.pos.x - x, this.pos.z - z) < r;
    if (this.stage === 0)
      for (let i = 0; i < 3; i++) {
        const p = SITES.samples[i];
        if (!this.sampled[i] && near(p.x, p.z, 7))
          return { ...p, r: 7, time: 3, label: "Scan crystal outcrop", done: () => {
            this.sampled[i] = true;
            const n = this.sampled.filter(Boolean).length;
            this.battery = Math.min(this.capacity, this.battery + 15);
            this.say("Dr. Chen", ["Beautiful! These crystals formed in warm water.", "Organic carbon! Spark, this is history.", "Three for three. That's proof Mars was alive once."][n - 1]);
            if (n === 3) {
              this.stage = 1;
              this.say("Cmdr. Reyes", "Hold on… we're picking up a very old signal from the west. Someone is still out there.");
            }
          } };
      }
    if (this.stage === 1 && near(SITES.pip.x, SITES.pip.z, 8))
      return { ...SITES.pip, r: 8, time: 3, label: "Listen to the old rover", done: () => {
        this.stage = 2;
        this.capacity = 160;
        this.battery = 160;
        this.playRhyme();
        this.radioQ.length = 0;
        this.say("Pip (old rover)", "…is someone there? I kept one cell charged. For whoever came. Take it.");
        this.say("Cmdr. Reyes", "…Spark, we heard it too. Bring its memory with you. And hurry — Dr. Okafor's suit beacon just went off in the canyon.");
      } };
    if (this.stage === 2 && near(SITES.okafor.x, SITES.okafor.z, 6))
      return { ...SITES.okafor, r: 6, time: 2.5, label: "Help Dr. Okafor aboard", done: () => {
        this.stage = 3;
        this.scene.remove(this.okafor.root);
        this.rover.seat.add(this.okafor.root);
        this.okafor.root.position.set(0, -0.6, 0);
        this.say("Dr. Okafor", "You came. My oxygen is at nine percent… drive, little one. Drive!");
      } };
    if (this.stage === 3 && near(0, 0, 30))
      return { x: 0, z: 0, r: 30, time: 1.5, label: "Drop off Dr. Okafor", done: () => {
        this.stage = 4;
        this.rover.seat.remove(this.okafor.root);
        this.okafor.legs.forEach((l) => (l.rotation.x = 0));
        this.okafor.arms.forEach((l) => (l.rotation.x = 0));
        const home = new THREE.Vector3(this.pos.x + 3, 0, this.pos.z);
        this.place(this.okafor.root, home.x, home.z);
        this.crew.push({ a: this.okafor, name: "Dr. Okafor", home, goal: home.clone(), wait: 3, t: 0 });
        this.say("Dr. Okafor", "I owe you my life. All of us do.");
        this.say("Eng. Novak", "Last step: the Starship needs water ice for fuel. Frost Crater, far north-west. Drill three cores.");
      } };
    if (this.stage === 4 && this.ice < 3 && iceAmount(this.pos.x, this.pos.z) > 0.2)
      return { x: this.pos.x, z: this.pos.z, r: 3, time: 4, label: "Drill ice core", drill: true, done: () => {
        this.ice++;
        this.say("Eng. Novak", `Ice core ${this.ice} of 3 secured. Clean as a glacier.`);
        if (this.ice === 3) {
          this.stage = 5;
          this.say("Cmdr. Reyes", "That's enough to get us home. Bring it to the ramp, Spark.");
        }
      } };
    if ((this.stage === 5 || this.stage === 6) && near(PAD.x, PAD.z, 11)) {
      if (this.stage === 5)
        return { ...PAD, r: 11, time: 2, label: "Unload ice into Starship", done: () => {
          this.stage = 6;
          this.say("Eng. Novak", "Tanks filling… Methane and oxygen green. She's ready.");
          this.say("Cmdr. Reyes", "Spark… there's no room for you in the mass budget. I'm so sorry. Hold E when you're ready to send us home.");
        } };
      return { ...PAD, r: 11, time: 3, label: "Begin launch sequence", done: () => this.beginLaunch() };
    }
    for (const f of this.finds)
      if (!f.got && near(f.x, f.z, 6))
        return { x: f.x, z: f.z, r: 6, time: 2, label: "Catalogue discovery", done: () => {
          f.got = true;
          f.obj.visible = false;
          this.battery = Math.min(this.capacity, this.battery + 12);
          this.say("Spark", LORE[this.finds.indexOf(f)]);
        } };
    for (const c of this.crew)
      if (c.a.root.visible && near(c.a.root.position.x, c.a.root.position.z, 5))
        return { x: c.a.root.position.x, z: c.a.root.position.z, r: 5, time: 0.4, label: `Talk to ${c.name}`, done: () => {
          const lines = ["Watch your battery out there. Park and press H to sleep through the night.", "Dust on your panels? Drive into a dust devil. Nature's car wash.", "Supply pods will recharge and patch you up.", "I've got a good feeling about you, rover."];
          this.say(c.name, lines[Math.floor(Math.random() * lines.length)]);
        } };
    return null;
  }

  private beginLaunch() {
    this.phase = "launch";
    this.launchT = 0;
    this.speed = 0;
    this.radioQ.length = 0;
    this.radio = null;
    this.hibernating = false;
    this.crew.forEach((c) => (c.a.root.visible = false));
    this.say("Cmdr. Reyes", "All crew aboard. Goodbye, Spark. Thank you for everything.");
  }

  private die(reason: string) {
    this.deathReason = reason;
    this.phase = "dead";
    this.speed = 0;
    this.radioQ.length = 0;
    this.radio = null;
    this.playRhyme();
    this.emit();
  }

  /* ------------------------------------------------ simulation */
  private drive(dt: number) {
    const k = (c: string) => this.keys.has(c);
    let thr = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0) + this.touch.y;
    let steer = (k("KeyA") || k("ArrowLeft") ? 1 : 0) - (k("KeyD") || k("ArrowRight") ? 1 : 0) - this.touch.x;
    thr = clamp(thr, -1, 1);
    steer = clamp(steer, -1, 1);
    const boost = (k("ShiftLeft") || k("ShiftRight")) && thr > 0 && this.battery > 5;
    const brake = k("Space");
    if (this.hibernating) {
      if (thr || steer) this.hibernating = false;
      else thr = 0;
    }
    const health = this.integrity < 30 ? 0.65 : 1;
    const max = (boost ? 21 : 12.5) * health;
    let fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const slope = (heightAt(this.pos.x + fx * 1.6, this.pos.z + fz * 1.6) - heightAt(this.pos.x - fx * 1.6, this.pos.z - fz * 1.6)) / 3.2;
    if (this.grounded) {
      if (thr > 0 && this.speed < max) this.speed += (this.speed < 0 ? 12 : boost ? 8 : 5.5) * thr * dt;
      if (thr < 0 && this.speed > -6) this.speed += (this.speed > 0 ? 12 : 4) * thr * dt;
      if (!thr) this.speed *= Math.exp(-dt * 1.1);
      if (this.speed > max) this.speed *= Math.exp(-dt * 0.8);
      if (brake) this.speed *= Math.exp(-dt * 5);
      this.speed -= slope * G * (thr || brake ? 0.9 : Math.abs(this.speed) > 0.4 ? 1.2 : 0) * dt;
      if (slope * Math.sign(this.speed) > 0.85) this.speed *= Math.exp(-dt * 4);
      const turn = steer * (1.5 / (1 + Math.abs(this.speed) * 0.07));
      this.heading += turn * dt * (this.speed < -0.3 ? -1 : 1);
    }
    fx = Math.sin(this.heading);
    fz = Math.cos(this.heading);
    this.pos.x += fx * this.speed * dt;
    this.pos.z += fz * this.speed * dt;
    this.odo += Math.abs(this.speed) * dt;
    const lim = HALF - 130;
    if (Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim) {
      this.pos.x = clamp(this.pos.x, -lim, lim);
      this.pos.z = clamp(this.pos.z, -lim, lim);
      this.speed *= 0.5;
    }

    // collisions
    const ci = Math.floor(this.pos.x / 20), cj = Math.floor(this.pos.z / 20);
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++)
        for (const c of this.colliders.get(`${i},${j}`) ?? []) {
          const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
          const d = Math.hypot(dx, dz), min = c.r + 1.45;
          if (d >= min || d < 0.001) continue;
          const nx = dx / d, nz = dz / d;
          const impact = -(fx * nx + fz * nz) * this.speed;
          this.pos.x = c.x + nx * min;
          this.pos.z = c.z + nz * min;
          if (impact > 2.5) {
            this.audio.beep("bump");
            if (impact > 5) this.integrity -= (impact - 4) * 2.2;
            this.speed *= -0.25;
          } else this.speed *= 1 - Math.max(0, impact / 4) * 0.2;
        }

    // vertical + orientation
    const cs = Math.cos(this.heading), sn = Math.sin(this.heading);
    const hs = this.rover.wheels.map((w) => heightAt(this.pos.x + w.x * cs + w.z * sn, this.pos.z - w.x * sn + w.z * cs));
    const ground = hs.reduce((a, b) => a + b, 0) / 6;
    const free = this.pos.y + (this.vy - G * dt) * dt;
    if (free <= ground + 0.12) {
      if (!this.grounded && this.vy < -4) {
        this.audio.beep("bump");
        if (this.vy < -6.5) this.integrity -= (-this.vy - 6) * 4;
        for (let i = 0; i < 40; i++) this.puff(this.pos, 5, 3);
      }
      this.vy = clamp((ground - this.pos.y) / Math.max(dt, 0.001), -12, 7);
      this.pos.y = ground;
      this.grounded = true;
    } else {
      this.vy -= G * dt;
      this.pos.y = free;
      this.grounded = false;
    }
    const tp = Math.atan2((hs[0] + hs[3] - hs[2] - hs[5]) / 2, 2.7);
    const tr = Math.atan2((hs[3] + hs[4] + hs[5] - hs[0] - hs[1] - hs[2]) / 3, 2.44);
    const a = 1 - Math.exp(-dt * (this.grounded ? 10 : 0.7));
    this.pitch = lerp(this.pitch, this.grounded ? tp : 0, a);
    this.roll = lerp(this.roll, this.grounded ? tr : 0, a);
    const rv = this.rover;
    rv.root.position.copy(this.pos);
    rv.root.rotation.set(this.pitch, this.heading, this.roll, "YXZ");
    rv.wheels.forEach((w, i) => {
      const plane = this.pos.y + w.x * Math.tan(this.roll) - w.z * Math.tan(this.pitch);
      const target = WHEEL_R + (this.grounded ? clamp(hs[i] - plane, -0.45, 0.5) : -0.18);
      w.pivot.position.y = lerp(w.pivot.position.y, target, 1 - Math.exp(-dt * 18));
      w.pivot.rotation.y = lerp(w.pivot.rotation.y, w.z > 0.5 ? steer * 0.42 : w.z < -0.5 ? -steer * 0.42 : 0, 0.15);
      w.spin.rotation.x += ((this.speed - (Math.abs(this.speed) < 2 ? steer * Math.sign(w.x) * 1.5 : 0)) * dt) / WHEEL_R;
    });
    updateSuspension(rv);

    // dust + tracks
    const right = new THREE.Vector3(-cs, 0, sn);
    if (this.grounded && Math.abs(this.speed) > 0.3) {
      for (let side = 0; side < 2; side++) {
        const x = side ? 1.22 : -1.22;
        const z = this.speed >= 0 ? -1.3 : 1.4;
        const p = new THREE.Vector3(this.pos.x + x * cs + z * sn, hs[side * 3], this.pos.z - x * sn + z * cs);
        this.tracks.add(side, p, right);
        if (Math.random() < Math.abs(this.speed) * dt * 2.6) this.puff(p, this.speed * 0.3, 1);
      }
    } else if (!this.grounded) this.tracks.lift();
    return { thr, boost };
  }

  private puff(p: THREE.Vector3, spread: number, up: number) {
    const s = Math.abs(spread) * 0.5 + 0.5;
    this.dust.emit(
      { x: p.x + (Math.random() - 0.5) * 0.6, y: p.y + 0.2, z: p.z + (Math.random() - 0.5) * 0.6 },
      { x: (Math.random() - 0.5) * s - Math.sin(this.heading) * spread * 0.4, y: Math.random() * 1.2 * up, z: (Math.random() - 0.5) * s - Math.cos(this.heading) * spread * 0.4 },
      new THREE.Color(0xc07a4e), 0.7, 0.42, 1.8 + Math.random(), 1.9, 0.35,
    );
  }

  private survive(dt: number, thr: number, boost: boolean, scale: number) {
    const day = smooth(0, 0.6, this.sky.elev);
    const night = this.sky.elev < 0.02;
    const nearBase = Math.hypot(this.pos.x, this.pos.z) < 55;
    const nearPod = SITES.pods.some((p) => Math.hypot(this.pos.x - p.x, this.pos.z - p.z) < 10);
    this.dirt = clamp(this.dirt + dt * scale * (0.0009 + this.storm * 0.012 + Math.abs(this.speed) * 0.00006), 0, 1);
    for (const d of this.devils.list)
      if (Math.hypot(d.x - this.pos.x, d.z - this.pos.z) < 8 && this.dirt > 0.02) {
        this.dirt = Math.max(0, this.dirt - dt * 0.8);
        if (this.dirt < 0.03) this.say("Spark", "Panels blown clean. Thank you, little whirlwind.");
      }
    const solar = 0.42 * day * (1 - this.dirt * 0.8) * (1 - this.storm * 0.85);
    const station = nearBase || nearPod ? 7 : 0;
    let drain = 0.035 + Math.abs(thr) * 0.2 + (boost ? 0.55 : 0) + (this.lights ? 0.05 : 0) + (night ? 0.07 : 0);
    if (this.hibernating) drain = 0.004;
    this.charge = solar + station - drain;
    this.battery = clamp(this.battery + (solar * (this.hibernating ? 0.5 : 1) - drain) * dt * (this.hibernating ? scale * 0.3 : 1) + station * dt, 0, this.capacity);
    if (station) {
      this.integrity = Math.min(100, this.integrity + 9 * dt);
      this.dirt = Math.max(0, this.dirt - dt * 0.3);
    }
    if (this.storm > 0.6 && !nearBase) this.integrity -= dt * 0.12;
    const pct = this.battery / this.capacity;
    if (pct < 0.18 && !this.warned && !station) {
      this.warned = true;
      this.audio.beep("alert");
      this.say("Spark", "My battery is getting low… it'll soon be my time to go. Find a supply pod, or stop and press H in sunlight.");
    }
    if (pct > 0.35) this.warned = false;
    if (night && !this.autoLit) {
      this.lights = true;
      this.autoLit = true;
    }
    if (!night) {
      if (this.autoLit) this.lights = false;
      this.autoLit = false;
    }
    if (this.battery <= 0) this.die("Battery depleted");
    else if (this.integrity <= 0) this.die("Chassis destroyed");
  }

  private updateCrew(dt: number) {
    for (const c of this.crew) {
      const o = c.a.root;
      const dRover = Math.hypot(o.position.x - this.pos.x, o.position.z - this.pos.z);
      c.t += dt;
      let walking = false;
      if (dRover < 9) {
        o.rotation.y = Math.atan2(this.pos.x - o.position.x, this.pos.z - o.position.z);
      } else if (c.wait > 0) c.wait -= dt;
      else {
        const dx = c.goal.x - o.position.x, dz = c.goal.z - o.position.z, d = Math.hypot(dx, dz);
        if (d < 0.3) {
          c.wait = 2 + Math.random() * 5;
          c.goal.set(c.home.x + (Math.random() - 0.5) * 12, 0, c.home.z + (Math.random() - 0.5) * 12);
        } else {
          walking = true;
          o.position.x += (dx / d) * dt * 1.1;
          o.position.z += (dz / d) * dt * 1.1;
          o.rotation.y = Math.atan2(dx, dz);
        }
      }
      const sw = walking ? Math.sin(c.t * 4.5) * 0.55 : 0;
      c.a.legs[0].rotation.x = sw;
      c.a.legs[1].rotation.x = -sw;
      c.a.arms[0].rotation.x = -sw * 0.7;
      c.a.arms[1].rotation.x = sw * 0.7;
      c.a.arms[1].rotation.z = dRover < 9 ? 2.5 + Math.sin(c.t * 6) * 0.35 : 0.12;
      o.position.y = heightAt(o.position.x, o.position.z) + (walking ? Math.abs(Math.cos(c.t * 4.5)) * 0.08 : 0);
    }
  }

  private updateLaunch(dt: number) {
    this.launchT += dt;
    const t = this.launchT - 9;
    this.countdown = t < 0 ? Math.ceil(-t) : 0;
    const base = heightAt(SITES.starship.x, SITES.starship.z);
    const alt = t > 2 ? Math.pow(t - 2, 2) * 2.3 : 0;
    this.ship.hull.position.y = 5 + alt;
    const firing = t > -1;
    this.flame.visible = firing;
    if (firing) {
      this.flame.scale.set(1, 0.85 + Math.random() * 0.3, 1);
      const col = new THREE.Color(0xd8b8a0);
      const hot = new THREE.Color(3, 1.4, 0.4);
      const nozzle = { x: SITES.starship.x, y: base + 3 + alt, z: SITES.starship.z };
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * 6.28;
        const v = 8 + Math.random() * 22;
        if (alt < 90) this.dust.emit({ x: nozzle.x + Math.cos(a) * 4, y: base + 1, z: nozzle.z + Math.sin(a) * 4 }, { x: Math.cos(a) * v, y: Math.random() * 4, z: Math.sin(a) * v }, col, 5, 0.55, 4.5, 6, -0.3);
        this.fire.emit(nozzle, { x: (Math.random() - 0.5) * 9, y: -30 - Math.random() * 30, z: (Math.random() - 0.5) * 9 }, hot, 3, 0.6, 0.7, 6);
        if (alt > 20) this.dust.emit({ ...nozzle, y: nozzle.y - 16 }, { x: (Math.random() - 0.5) * 6, y: -6, z: (Math.random() - 0.5) * 6 }, col, 6, 0.45, 7, 4);
      }
    }
    if (this.launchT > 27 && this.phase === "launch") {
      this.phase = "ending";
      this.departed = true;
      this.stage = 7;
      this.ship.hull.visible = false;
      this.ship.legs.children[this.ship.legs.children.length - 1].visible = false; // ramp leaves with the ship
      this.flame.visible = false;
      this.countdown = 0;
      this.playRhyme();
    }
    return firing ? clamp(1 - alt / 1500, 0.15, 1) : 0;
  }

  private updateCamera(dt: number) {
    const cam = this.camera;
    const target = new THREE.Vector3(this.pos.x, this.pos.y + 1.8, this.pos.z);
    let fov = 58;
    let snap = 1 - Math.exp(-dt * 9);
    const want = new THREE.Vector3();
    const look = target.clone();
    this.orbit.idle += dt;
    this.rover.mast.visible = true;
    if (this.phase === "menu") {
      const a = this.elapsed * 0.05 + 0.4;
      want.set(Math.sin(a) * 17 + this.pos.x, this.pos.y + 4 + Math.sin(a * 0.7), Math.cos(a) * 17 + this.pos.z);
      look.set(this.pos.x + 4, this.pos.y + 4.5, this.pos.z - 8);
      snap = 1;
    } else if (this.phase === "launch") {
      const y = this.ship.hull.position.y + this.ship.root.position.y;
      want.set(SITES.starship.x - 38, this.ship.root.position.y + 5, SITES.starship.z + 85);
      const shake = this.launchT > 8 ? clamp(1 - (y - 20) / 500, 0, 1) * 0.6 : 0;
      want.x += (Math.random() - 0.5) * shake;
      want.y += (Math.random() - 0.5) * shake;
      look.set(SITES.starship.x, y + 17, SITES.starship.z);
      fov = 55;
    } else {
      if (!this.orbit.drag && this.orbit.idle > 2.5 && Math.abs(this.speed) > 1.5 && this.camMode !== 3) this.orbit.yaw *= Math.exp(-dt * 2);
      const yaw = this.heading + this.orbit.yaw + (this.camMode === 3 ? this.elapsed * 0.15 : 0);
      if (this.camMode === 1) {
        this.rover.head.getWorldPosition(want);
        const p = 0.28 - this.orbit.pitch;
        const d = new THREE.Vector3(Math.sin(yaw) * Math.cos(p), Math.sin(p) + Math.sin(-this.pitch) * Math.cos(this.orbit.yaw), Math.cos(yaw) * Math.cos(p));
        want.addScaledVector(d, 0.45);
        look.copy(want).add(d);
        this.rover.mast.visible = false;
        fov = 70;
        snap = 1;
      } else {
        const dist = this.camMode === 2 ? this.orbit.dist * 3.5 : this.camMode === 3 ? this.orbit.dist * 0.8 : this.orbit.dist;
        const pit = this.camMode === 2 ? 0.95 : this.camMode === 3 ? 0.08 : this.orbit.pitch;
        want.set(target.x - Math.sin(yaw) * Math.cos(pit) * dist, target.y + Math.sin(pit) * dist, target.z - Math.cos(yaw) * Math.cos(pit) * dist);
        fov = 58 + clamp((Math.abs(this.speed) - 12) * 1.2, 0, 10);
      }
    }
    want.y = Math.max(want.y, heightAt(want.x, want.z) + 0.7);
    if (this.camPos.distanceTo(want) > 60) snap = 1;
    this.camPos.lerp(want, snap);
    cam.position.copy(this.camPos);
    cam.position.y = Math.max(cam.position.y, heightAt(cam.position.x, cam.position.z) + 0.6);
    cam.lookAt(look);
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov = lerp(cam.fov, fov, 1 - Math.exp(-dt * 4));
      cam.updateProjectionMatrix();
    }
  }

  private regionName() {
    const { x, z } = this.pos;
    if (Math.hypot(x, z) < 130) return "Ares Base";
    if (canyonDist(x, z) < 90) return "Valles Spark";
    if (Math.hypot(x - SITES.ice.x, z - SITES.ice.z) < 240) return "Frost Crater";
    if (Math.hypot(x - SITES.pip.x, z - SITES.pip.z) < 130) return "Old Friend's Rest";
    if (Math.hypot(x + 900, z - 100) < 450) return "Sea of Glass Dunes";
    if (Math.max(Math.abs(x), Math.abs(z)) > 1600) return "The Rim Mountains";
    if (z < -500 && x > -700 && x < 100) return "Sentinel Mesas";
    return x > 0 ? (z > 0 ? "Elysium Flats" : "Cimmeria Craterlands") : z > 0 ? "Arcadia Plain" : "Tharsis Highlands";
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.phase !== "paused") this.step(dt);
    this.composer.render();
  };

  private step(dt: number) {
    this.elapsed += dt;
    const playing = this.phase === "playing";
    const scale = this.hibernating && playing ? 25 : 1;
    if (playing) {
      this.time += (dt * scale) / DAY;
      if (this.time >= 1) {
        this.time -= 1;
        this.sol++;
      }
      // storms
      if (this.stormDur > 0) {
        this.stormDur -= dt * scale;
        this.storm = Math.min(1, this.storm + dt / 9);
      } else {
        this.storm = Math.max(0, this.storm - dt / 9);
        this.stormClock -= dt * scale;
        if (this.stormClock <= 0) {
          this.stormDur = 45 + Math.random() * 30;
          this.stormClock = 220 + Math.random() * 180;
          this.audio.beep("alert");
          this.say("Cmdr. Reyes", "Dust storm rolling in! Solar power will drop. Get to shelter or conserve energy.");
        }
      }
    }

    let thr = 0, boost = false;
    let rocket = 0;
    if (playing) {
      ({ thr, boost } = this.drive(dt));
      this.survive(dt, thr, boost, scale);
    } else {
      this.speed *= 0.9;
      this.rover.root.position.copy(this.pos);
      this.rover.root.rotation.set(this.pitch, this.heading, this.roll, "YXZ");
      if (this.phase === "menu") updateSuspension(this.rover);
    }
    if (this.phase === "launch") rocket = this.updateLaunch(dt);

    // interaction
    this.prompt = "";
    this.drilling = false;
    const it = playing && !this.hibernating ? this.interaction() : null;
    const holding = this.keys.has("KeyE");
    if (!holding) this.holdLock = false;
    if (it) {
      this.prompt = it.label;
      if (holding && !this.holdLock && Math.abs(this.speed) < 4) {
        this.speed *= 0.9;
        this.holdT += dt / it.time;
        this.drilling = !!it.drill;
        if (Math.floor(this.holdT * 14) !== Math.floor((this.holdT - dt / it.time) * 14)) this.audio.tone(500 + this.holdT * 900, 0.08, 0.05, "square");
        if (this.drilling) this.puff(this.pos, 4, 4);
        if (this.holdT >= 1) {
          this.holdT = 0;
          this.holdLock = true;
          this.audio.beep("ok");
          it.done();
        }
      } else this.holdT = Math.max(0, this.holdT - dt * 2);
    } else this.holdT = 0;

    // radio queue
    this.radioT -= dt;
    if (this.radioT <= 0) {
      const n = this.radioQ.shift();
      if (n) {
        this.radio = { ...n, id: ++this.radioId };
        this.radioT = 2.5 + n.text.length * 0.062;
        this.audio.beep(n.from === "Spark" ? "chirp" : "radio");
        if (!this.audio.isSinging() && n.from !== "Spark") this.audio.say(n.text, n.from.includes("Reyes") || n.from.includes("Novak") ? 0.85 : 1.2, 1.05);
      } else this.radio = null;
    }

    const p = this.pos;
    this.sky.update(this.time, this.storm, this.elapsed, this.camera.position);
    const elev = this.sky.elev;
    const sunUp = smooth(-0.03, 0.3, elev);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(this.sky.fogColor);
    fog.density = 0.00062 + this.storm * 0.013;
    const night = 1 - smooth(-0.2, 0.1, elev);
    const sd = this.sky.sunDir;
    const useMoon = elev < -0.03;
    const lightDir = useMoon ? new THREE.Vector3(-0.3, 0.8, 0.4) : new THREE.Vector3(sd.x, Math.max(sd.y, 0.09), sd.z);
    const focus = this.phase === "launch" ? this.ship.root.position : p;
    this.sun.position.copy(focus).addScaledVector(lightDir.normalize(), 160);
    this.sun.target.position.copy(focus);
    this.sun.color.set(0xffa868).lerp(new THREE.Color(0xffe9d2), smooth(0.05, 0.45, elev));
    if (useMoon) this.sun.color.set(0x8090c8);
    this.sun.intensity = useMoon ? 0.35 : 3.3 * sunUp * (1 - this.storm * 0.7);
    this.hemi.intensity = lerp(1.0, 0.28, night);
    this.hemi.color.copy(this.sky.fogColor).lerp(new THREE.Color(0x56628c), night);
    this.scene.environmentIntensity = lerp(0.55, 0.08, night);
    this.dust.light.value.setScalar(lerp(1, 0.18, night));

    const lampOn = this.lights;
    this.rover.lamps.forEach((l) => (l.intensity = lampOn ? 55 : 0));
    (this.rover.body.userData.lampMat as THREE.MeshStandardMaterial).emissiveIntensity = lampOn ? 2.5 : 0;
    this.rover.beacon.emissiveIntensity = Math.sin(this.elapsed * 5) > 0.6 ? 6 : 0.2;
    this.rover.panels.color.set(0xffffff).lerp(new THREE.Color(0xc07040), this.dirt);
    if (playing) {
      this.rover.head.rotation.y = Math.sin(this.elapsed * 0.4) * 0.4 * (Math.abs(this.speed) < 0.5 ? 1 : 0.1) + (this.camMode === 1 ? this.orbit.yaw : 0);
      this.rover.head.rotation.x = this.hibernating ? 0.6 : 0;
      this.rover.eye.emissiveIntensity = this.hibernating ? 0.05 : 0.8;
    }

    if (this.phase !== "launch") this.updateCrew(dt);
    this.updateCamera(dt);
    this.terrain.update(p.x, p.z);
    this.rocks.update(p.x, p.z);
    this.devils.update(dt, this.dust, p.x, p.z, this.elapsed);
    this.dust.update(dt);
    this.fire.update(dt);

    // storm grains stream around camera
    const sm = this.stormP.material as THREE.PointsMaterial;
    sm.opacity = 0.12 + this.storm * 0.65;
    const arr = this.stormP.geometry.attributes.position.array as Float32Array;
    const wind = 1.5 + this.storm * 28;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i] += wind * dt * (0.6 + (i % 7) * 0.1);
      arr[i + 1] += Math.sin(this.elapsed + i) * dt * 0.4;
      if (arr[i] > 30) arr[i] -= 60;
    }
    this.stormP.geometry.attributes.position.needsUpdate = true;
    this.stormP.position.copy(this.camera.position);

    // goal beacons
    const obj = this.objective();
    this.beacons.forEach((b, i) => {
      const t = obj.targets[i];
      b.visible = !!t && this.phase === "playing" && Math.hypot(t.x - p.x, t.z - p.z) > 12;
      if (t) b.position.set(t.x, heightAt(t.x, t.z) + 45, t.z);
    });
    this.finds.forEach((f, i) => (f.obj.rotation.y = this.elapsed * 0.3 + i));

    if (this.pulseT >= 0) {
      this.pulseT += dt;
      this.pulse.visible = true;
      this.pulse.position.set(p.x, p.y + 0.6, p.z);
      this.pulse.scale.setScalar(1 + this.pulseT * 60);
      (this.pulse.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - this.pulseT / 1.8);
      if (this.pulseT > 1.8) {
        this.pulseT = -1;
        this.pulse.visible = false;
      }
    }

    const rn = this.regionName();
    this.regionT -= dt;
    if (playing && rn !== this.lastRegion) {
      this.lastRegion = rn;
      this.region = rn;
      this.regionT = 4;
    }

    this.grade.uniforms.uTime.value = this.elapsed;
    this.grade.uniforms.uStorm.value = this.storm;
    this.grade.uniforms.uHurt.value = playing ? clamp((45 - this.integrity) / 45, 0, 1) : this.phase === "dead" ? 0.8 : 0;
    this.grade.uniforms.uMast.value = this.camMode === 1 && playing ? 1 : 0;

    this.audio.update(dt, playing ? this.speed : 0, thr, this.grounded, this.storm, rocket, this.drilling);

    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.08;
      this.emit();
    }
  }

  private emit() {
    const obj = this.objective();
    const p = this.pos;
    const mk = (m: Marker) => ({ ...m, bearing: Math.atan2(m.x - p.x, -(m.z - p.z)), dist: Math.hypot(m.x - p.x, m.z - p.z) });
    const markers = [
      ...obj.targets.map((t) => mk({ ...t, kind: "goal" })),
      mk({ name: "Base", ...SITES.base, kind: "base" }),
      ...SITES.pods.map((s) => mk({ name: "Pod", ...s, kind: "pod" })),
    ];
    const goals = markers.filter((m) => m.kind === "goal").sort((a, b) => a.dist - b.dist);
    let way: HudState["way"] = null;
    const g = goals[0];
    if (g && this.phase === "playing" && g.dist > 8) {
      const v = new THREE.Vector3(g.x, heightAt(g.x, g.z) + 5, g.z).project(this.camera);
      const behind = v.z > 1;
      const x = behind ? -v.x : v.x;
      const y = behind ? -0.9 : v.y;
      way = { x: clamp((x + 1) / 2, 0.06, 0.94), y: clamp((1 - y) / 2, 0.2, 0.72), dist: g.dist, on: !behind && Math.abs(x) < 0.95 };
    }
    const h = (this.time * 24 + 24) % 24;
    this.onHud({
      phase: this.phase, progress: this.progress,
      battery: this.battery, capacity: this.capacity, integrity: Math.max(0, this.integrity), dust: this.dirt,
      temp: Math.round(-78 + 66 * smooth(-0.3, 0.8, this.sky.elev) - this.storm * 12),
      speed: Math.abs(this.speed) * 3.6, sol: this.sol,
      clock: `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`,
      storm: this.storm, charge: this.charge,
      heading: (Math.PI - this.heading - this.orbit.yaw + Math.PI * 20) % (Math.PI * 2),
      odo: this.odo, alt: p.y,
      stage: this.stage, title: obj.title, desc: obj.desc, dist: g ? g.dist : null,
      markers, prompt: this.prompt, hold: this.holdT, radio: this.radio, lyric: this.lyric,
      region: this.regionT > 0 ? this.region : "", lights: this.lights, cam: CAMS[this.camMode],
      hibernating: this.hibernating, countdown: this.countdown, way,
      muted: this.audio.muted, high: this.high, deathReason: this.deathReason,
      finds: this.finds.filter((f) => f.got).length, totalFinds: this.finds.length,
      crew: this.departed ? "In orbit" : `${this.crew.length} on surface`,
    });
  }

  /* ------------------------------------------------ map */
  private buildMap() {
    const N = 320;
    this.mapCanvas.width = this.mapCanvas.height = N;
    const c = this.mapCanvas.getContext("2d")!;
    const img = c.createImageData(N, N);
    const step = (HALF * 2) / N;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = -HALF + i * step, z = -HALF + j * step;
        const h = heightAt(x, z);
        const shade = clamp(1 + (h - heightAt(x + step, z + step)) * 0.045, 0.45, 1.6);
        const t = clamp((h + 40) / 160, 0, 1);
        const ice = iceAmount(x, z);
        const k = (j * N + i) * 4;
        img.data[k] = lerp((110 + 110 * t) * shade, 225, ice);
        img.data[k + 1] = lerp((52 + 80 * t) * shade, 238, ice);
        img.data[k + 2] = lerp((32 + 55 * t) * shade, 250, ice);
        img.data[k + 3] = 255;
      }
    c.putImageData(img, 0, 0);
  }

  drawMap(ctx: CanvasRenderingContext2D, size: number, span: number) {
    const full = span >= HALF * 2;
    const cx = full ? 0 : this.pos.x, cz = full ? 0 : this.pos.z;
    const k = size / span;
    const tx = (x: number) => size / 2 + (x - cx) * k;
    const tz = (z: number) => size / 2 + (z - cz) * k;
    ctx.fillStyle = "#2a130c";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(this.mapCanvas, tx(-HALF), tz(-HALF), HALF * 2 * k, HALF * 2 * k);
    const dot = (x: number, z: number, col: string, r: number, label?: string) => {
      let X = tx(x), Z = tz(z);
      if (!full) {
        X = clamp(X, 7, size - 7);
        Z = clamp(Z, 7, size - 7);
      }
      ctx.beginPath();
      ctx.arc(X, Z, r, 0, 7);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#000a";
      ctx.stroke();
      if (label && full) {
        ctx.font = "600 12px system-ui";
        ctx.textAlign = "center";
        ctx.strokeText(label, X, Z - 9);
        ctx.fillStyle = "#fff";
        ctx.fillText(label, X, Z - 9);
      }
    };
    SITES.pods.forEach((p) => dot(p.x, p.z, "#35c9ff", 4, "Supply pod"));
    this.finds.filter((f) => f.got).forEach((f) => dot(f.x, f.z, "#aaa", 3));
    dot(0, 0, "#fff", 6, "Ares Base");
    if (full) {
      dot(600, 870, "#0000", 1, "Valles Spark");
      dot(SITES.ice.x, SITES.ice.z, "#0000", 1, "Frost Crater");
      dot(-900, 330, "#0000", 1, "Glass Dunes");
    }
    this.objective().targets.forEach((t) => dot(t.x, t.z, "#3dffc0", 5.5, t.name));
    ctx.save();
    ctx.translate(tx(this.pos.x), tz(this.pos.z));
    ctx.rotate(Math.PI - this.heading);
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fillStyle = "#ffd23d";
    ctx.fill();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
}
