import { useEffect, useMemo, useRef, useState } from "react";
import type { Game, HudState } from "../game/engine";
import { RHYME } from "../game/audio";
import { rng } from "../game/noise";

export function Btn({ children, onClick, primary, className = "" }: { children: React.ReactNode; onClick: () => void; primary?: boolean; className?: string }) {
  return (
    <button
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
      className={`pointer-events-auto cursor-pointer rounded-sm border px-5 py-2.5 text-sm font-semibold uppercase tracking-[0.2em] transition ${
        primary ? "border-orange-400 bg-orange-500 text-black hover:bg-orange-300" : "border-white/25 bg-black/40 text-white hover:border-orange-300 hover:text-orange-200"
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Cracks({ integrity }: { integrity: number }) {
  const paths = useMemo(() => {
    const r = rng(42);
    return [[84, 14], [9, 80], [93, 76], [22, 8]].map(([cx, cy]) => {
      const out: string[] = [];
      const rays: [number, number][][] = [];
      for (let i = 0; i < 11; i++) {
        let a = (i / 11) * 6.28 + r() * 0.4;
        let x = cx, y = cy;
        const pts: [number, number][] = [[x, y]];
        for (let k = 0; k < 4; k++) {
          a += (r() - 0.5) * 0.7;
          const l = 2 + r() * 6;
          x += Math.cos(a) * l * 0.65;
          y += Math.sin(a) * l;
          pts.push([x, y]);
        }
        rays.push(pts);
        out.push("M" + pts.map((p) => p.join(",")).join(" L"));
      }
      for (const k of [1, 2]) out.push("M" + rays.map((p) => p[k].join(",")).join(" L") + "Z");
      return out.join(" ");
    });
  }, []);
  if (integrity >= 60) return null;
  const n = integrity < 15 ? 4 : integrity < 28 ? 3 : integrity < 44 ? 2 : 1;
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
      {paths.slice(0, n).map((d, i) => (
        <g key={i} fill="none">
          <path d={d} stroke="black" strokeOpacity="0.45" strokeWidth="2.5" vectorEffect="non-scaling-stroke" transform="translate(0.15 0.2)" />
          <path d={d} stroke="white" strokeOpacity="0.55" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </svg>
  );
}

export function MapView({ game, hud, size, span, round }: { game: Game; hud: HudState; size: number; span: number; round?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (c) game.drawMap(c, size, span);
  }, [game, hud, size, span]);
  return <canvas ref={ref} width={size} height={size} className={`h-full w-full ${round ? "rounded-full" : "rounded-md"}`} />;
}

export function Lyrics({ line }: { line: number }) {
  if (line < 0) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[24%] z-30 flex flex-col items-center px-4 text-center">
      <div className="mb-3 text-xs uppercase tracking-[0.5em] text-cyan-300/80">♪ rover transmission ♪</div>
      <p key={line} className="fade-up max-w-3xl font-serif text-2xl italic text-white drop-shadow-[0_2px_12px_rgba(0,0,0,1)] md:text-4xl">
        {RHYME[line]}
      </p>
    </div>
  );
}

export function TouchControls({ game }: { game: Game }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / (r.width / 2);
    let y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    setKnob({ x, y });
    game.touch.x = x;
    game.touch.y = -y;
  };
  const end = () => {
    setKnob({ x: 0, y: 0 });
    game.touch.x = game.touch.y = 0;
  };
  return (
    <>
      <div
        className="pointer-events-auto absolute bottom-5 left-5 h-32 w-32 touch-none rounded-full border border-white/30 bg-black/30"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e)}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <div className="absolute left-1/2 top-1/2 h-12 w-12 rounded-full bg-orange-400/80" style={{ transform: `translate(calc(-50% + ${knob.x * 45}px), calc(-50% + ${knob.y * 45}px))` }} />
      </div>
      <div className="absolute bottom-5 right-4 grid grid-cols-3 gap-2">
        {[["F", "KeyF"], ["CAM", "KeyC"], ["💡", "KeyL"], ["💤", "KeyH"], ["⚡", "ShiftLeft"], ["E", "KeyE"]].map(([l, code]) => (
          <button
            key={code}
            className="pointer-events-auto h-14 w-14 touch-none select-none rounded-full border border-white/30 bg-black/45 text-sm font-bold text-white active:bg-orange-500"
            onPointerDown={() => game.key(code, true)}
            onPointerUp={() => game.key(code, false)}
            onPointerLeave={() => game.key(code, false)}
            onPointerCancel={() => game.key(code, false)}
          >
            {l}
          </button>
        ))}
      </div>
    </>
  );
}
