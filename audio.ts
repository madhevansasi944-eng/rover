// Fully synthesised audio: motors, wheels, wind, radio, rover song.
// Rover rhyme audio and synced lyric timestamps (seconds into the track).
const RHYME_SRC = "/assets/aistudio/vidssave.com__ORIGINAL__Mars_rover_last_words__trend__128KBPS_cc58ef6a.mp3";
export const RHYME = [
  "My battery is getting low,",
  "it'll soon be my time to go.",
  "The screen is cracked and I can't see,",
  "but I just hope you are listening",
  "to my little rhyme that I made for you,",
  "somebody out there, that cannot hear my tune.",
];
const RHYME_CUES = [11.5, 14.6, 17.5, 20.2, 23.5, 29.2];
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class Audio3 {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private music!: GainNode;
  private motorG!: GainNode;
  private motorO: OscillatorNode[] = [];
  private motorF!: BiquadFilterNode;
  private crunchG!: GainNode;
  private windG!: GainNode;
  private windF!: BiquadFilterNode;
  private rocketG!: GainNode;
  private drillG!: GainNode;
  private noise!: AudioBuffer;
  muted = false;
  musicOn = true;
  private padTimer = 0;
  private chord = 0;
  private song: HTMLAudioElement | null = null;
  private songTimer: number | null = null;
  private songCb: ((i: number) => void) | null = null;
  private lastLine = -2;
  private singing = false;

  init() {
    if (this.ctx) {
      this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
    this.music = ctx.createGain();
    this.music.gain.value = 0.5;
    this.music.connect(this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.04 * w) / 1.04;
      d[i] = last * 2.5 + w * 0.25 + (Math.random() > 0.999 ? w : 0);
    }
    const loop = (type: BiquadFilterType, f: number, q = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const fl = ctx.createBiquadFilter();
      fl.type = type;
      fl.frequency.value = f;
      fl.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      s.connect(fl).connect(g).connect(this.master);
      s.start(0, Math.random() * 2);
      return { g, fl };
    };
    this.crunchG = loop("bandpass", 1300, 0.8).g;
    const w = loop("lowpass", 380, 2);
    this.windG = w.g;
    this.windF = w.fl;
    this.rocketG = loop("lowpass", 240, 0.7).g;
    this.drillG = loop("bandpass", 620, 6).g;

    this.motorG = ctx.createGain();
    this.motorG.gain.value = 0;
    this.motorF = ctx.createBiquadFilter();
    this.motorF.type = "lowpass";
    this.motorF.frequency.value = 700;
    this.motorF.connect(this.motorG).connect(this.master);
    (["sawtooth", "square", "sine"] as OscillatorType[]).forEach((type, i) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = [50, 75, 600][i];
      const g = ctx.createGain();
      g.gain.value = [0.5, 0.25, 0.14][i];
      o.connect(g).connect(this.motorF);
      o.start();
      this.motorO.push(o);
    });
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
    if (this.song) this.song.muted = m;
    if (m) window.speechSynthesis?.cancel();
  }

  update(dt: number, speed: number, throttle: number, grounded: boolean, storm: number, rocket: number, drill: boolean) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const s = Math.abs(speed);
    const load = Math.min(1, s / 14);
    const set = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.08);
    set(this.motorG.gain, s > 0.2 || throttle ? 0.05 + load * 0.07 : 0.006);
    set(this.motorO[0].frequency, 45 + s * 9);
    set(this.motorO[1].frequency, 68 + s * 13.4);
    set(this.motorO[2].frequency, 380 + s * 75 + Math.abs(throttle) * 60);
    set(this.motorF.frequency, 350 + s * 110);
    set(this.crunchG.gain, grounded ? load * (0.22 + Math.random() * 0.18) : 0);
    set(this.windG.gain, 0.05 + storm * 0.45 + Math.sin(t * 0.23) * 0.02);
    set(this.windF.frequency, 300 + Math.sin(t * 0.31) * 140 + storm * 600);
    set(this.rocketG.gain, rocket * 1.6);
    set(this.drillG.gain, drill ? 0.8 : 0);
    this.padTimer -= dt;
    if (this.padTimer <= 0 && this.musicOn) {
      this.padTimer = 9;
      const chords = [[45, 52, 57, 60], [41, 48, 57, 64], [43, 50, 59, 62], [40, 52, 55, 59]];
      chords[this.chord++ % 4].forEach((n, i) => this.tone(hz(n), 11, 0.035, "triangle", i * 0.4, 3, this.music));
    }
  }

  tone(f: number, dur: number, vol: number, type: OscillatorType = "sine", delay = 0, attack = 0.01, out?: AudioNode, vibrato = 0) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = f;
    if (vibrato) {
      const l = c.createOscillator();
      const lg = c.createGain();
      l.frequency.value = 5.5;
      lg.gain.value = f * vibrato;
      l.connect(lg).connect(o.frequency);
      l.start(t);
      l.stop(t + dur);
    }
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(attack, dur / 2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out ?? this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  beep(kind: "ok" | "alert" | "scan" | "radio" | "click" | "bump" | "chirp") {
    if (kind === "ok") [72, 76, 79, 84].forEach((n, i) => this.tone(hz(n), 0.22, 0.09, "square", i * 0.09));
    if (kind === "alert") [0, 0.28].forEach((d) => this.tone(520, 0.18, 0.1, "square", d));
    if (kind === "scan") for (let i = 0; i < 12; i++) this.tone(500 + i * 140, 0.12, 0.05, "sine", i * 0.05);
    if (kind === "radio") { this.tone(1900, 0.07, 0.06, "square"); this.tone(1450, 0.09, 0.05, "square", 0.09); }
    if (kind === "click") this.tone(900, 0.05, 0.08, "triangle");
    if (kind === "bump") { this.tone(70, 0.3, 0.45, "triangle"); this.tone(43, 0.4, 0.4); }
    if (kind === "chirp") for (let i = 0; i < 5; i++) this.tone(hz(76 + Math.floor(Math.random() * 14)), 0.09, 0.05, "square", i * 0.08);
  }

  say(text: string, pitch = 1, rate = 1) {
    const s = window.speechSynthesis;
    if (!s || this.muted) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.pitch = pitch;
    u.rate = rate;
    u.volume = 0.85;
    s.speak(u);
  }

  isSinging() {
    return this.singing;
  }

  stopSong() {
    if (this.songTimer !== null) {
      clearInterval(this.songTimer);
      this.songTimer = null;
    }
    if (this.song) {
      this.song.onended = null;
      this.song.onerror = null;
      this.song.ontimeupdate = null;
      this.song.pause();
      this.song.currentTime = 0;
    }
    this.singing = false;
    this.songCb = null;
    this.lastLine = -2;
    if (this.ctx) this.music.gain.setTargetAtTime(0.5, this.ctx.currentTime, 0.2);
    window.speechSynthesis?.cancel();
  }

  /** Plays the rover's recorded rhyme track and drives synced lyric cues. */
  sing(onLine: (i: number) => void) {
    this.stopSong();
    this.init();
    if (!this.song) {
      this.song = new Audio(RHYME_SRC);
      this.song.preload = "auto";
    }
    const audio = this.song;
    audio.muted = this.muted;
    audio.volume = 0.9;
    audio.currentTime = 0;
    this.singing = true;
    this.songCb = onLine;
    this.lastLine = -1;
    onLine(-1);
    if (this.ctx) this.music.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);

    const finish = () => {
      const cb = this.songCb;
      this.stopSong();
      cb?.(-1);
    };

    const sync = () => {
      if (!this.singing || !this.songCb) return;
      const t = audio.currentTime;
      let idx = -1;
      for (let i = RHYME_CUES.length - 1; i >= 0; i--) {
        if (t >= RHYME_CUES[i]) {
          idx = i;
          break;
        }
      }
      if (idx !== this.lastLine) {
        this.lastLine = idx;
        this.songCb(idx);
      }
    };

    audio.ontimeupdate = sync;
    audio.onended = finish;
    audio.onerror = finish;
    this.songTimer = window.setInterval(sync, 100);
    audio.play().catch(finish);
  }
}
