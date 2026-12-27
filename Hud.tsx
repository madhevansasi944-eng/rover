import type { Game, HudState } from "../game/engine";
import { MapView } from "./Overlays";

function Bar({ label, value, color, text, warn }: { label: string; value: number; color: string; text: string; warn?: boolean }) {
  return (
    <div className="mb-1.5">
      <div className="flex justify-between text-[10px] uppercase tracking-[0.2em] text-white/70">
        <span className={warn ? "animate-pulse text-red-400" : ""}>{label}</span>
        <span className="font-mono text-white">{text}</span>
      </div>
      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-white/15">
        <div className={`h-full rounded-full ${warn ? "animate-pulse bg-red-500" : color}`} style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      </div>
    </div>
  );
}

function Compass({ hud }: { hud: HudState }) {
  const deg = (hud.heading * 180) / Math.PI;
  const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
  const ticks = Array.from({ length: 24 }, (_, i) => i * 15);
  const names: Record<number, string> = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };
  const pos = (d: number) => `${50 + (d / 70) * 50}%`;
  return (
    <div className="relative mx-auto h-11 w-full overflow-hidden rounded-sm bg-gradient-to-r from-transparent via-black/45 to-transparent">
      {ticks.map((t) => {
        const d = wrap(t - deg);
        if (Math.abs(d) > 70) return null;
        return (
          <div key={t} className="absolute top-1 -translate-x-1/2 text-center text-[11px] font-semibold text-white/80" style={{ left: pos(d) }}>
            <div className="mx-auto h-1.5 w-px bg-white/50" />
            {names[t] ?? ""}
          </div>
        );
      })}
      {hud.markers.map((m, i) => {
        const d = wrap((m.bearing * 180) / Math.PI - deg);
        if (Math.abs(d) > 70 || (m.kind !== "goal" && m.dist > 900)) return null;
        const col = m.kind === "goal" ? "text-emerald-300" : m.kind === "base" ? "text-white" : "text-sky-300";
        return (
          <div key={i} className={`absolute bottom-0 -translate-x-1/2 text-xs ${col}`} style={{ left: pos(d) }}>
            {m.kind === "goal" ? "◆" : m.kind === "base" ? "⌂" : "▪"}
          </div>
        );
      })}
      <div className="absolute left-1/2 top-0 h-2.5 w-0.5 -translate-x-1/2 bg-orange-400" />
    </div>
  );
}

export function Hud({ game, hud, touch, onMap }: { game: Game; hud: HudState; touch: boolean; onMap: () => void }) {
  const batt = hud.battery / hud.capacity;
  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* status */}
      <div className="absolute left-3 top-3 w-44 rounded-md border border-white/10 bg-black/45 p-3 backdrop-blur-sm md:w-60">
        <div className="mb-2 flex justify-between font-mono text-xs text-orange-300">
          <span>SOL {hud.sol}</span>
          <span>{hud.clock}</span>
          <span>{hud.temp}°C</span>
        </div>
        <Bar label="Battery" value={batt} text={`${Math.round((hud.battery / 100) * 100)}/${hud.capacity}`} color="bg-emerald-400" warn={batt < 0.18} />
        <Bar label="Integrity" value={hud.integrity / 100} text={`${Math.round(hud.integrity)}%`} color="bg-sky-400" warn={hud.integrity < 30} />
        <Bar label="Dust on panels" value={hud.dust} text={`${Math.round(hud.dust * 100)}%`} color="bg-amber-600" />
        <div className="mt-2 flex justify-between text-[10px] uppercase tracking-widest text-white/60">
          <span className={hud.charge > 0 ? "text-emerald-300" : "text-amber-300"}>{hud.charge > 1 ? "⚡ Docked" : hud.charge > 0 ? "▲ Charging" : "▼ Draining"}</span>
          <span>{hud.lights ? "Lights on" : ""}</span>
        </div>
      </div>

      <div className="absolute left-1/2 top-2 hidden w-[36vw] max-w-md -translate-x-1/2 md:block">
        <Compass hud={hud} />
        {hud.storm > 0.15 && <div className="mt-1 animate-pulse text-center text-xs font-bold uppercase tracking-[0.3em] text-amber-300">⚠ Dust storm</div>}
      </div>

      {/* objective */}
      <div className="absolute right-3 top-3 w-44 rounded-md border-r-2 border-emerald-400 bg-black/45 p-3 text-right backdrop-blur-sm md:w-64">
        <div className="text-[10px] uppercase tracking-[0.3em] text-emerald-300">Mission</div>
        <div className="text-sm font-bold text-white md:text-base">{hud.title}</div>
        <div className="mt-0.5 text-xs text-white/70">{hud.desc}</div>
        {hud.dist !== null && <div className="mt-1 font-mono text-xs text-emerald-200">{hud.dist > 1000 ? `${(hud.dist / 1000).toFixed(2)} km` : `${Math.round(hud.dist)} m`}</div>}
        <div className="pointer-events-auto mt-2 flex justify-end gap-1.5 text-xs">
          {[
            ["Map", onMap],
            [hud.muted ? "🔇" : "🔊", () => game.toggleMute()],
            [hud.high ? "HQ" : "LQ", () => game.toggleQuality()],
            ["❚❚", () => game.pause()],
          ].map(([l, f], i) => (
            <button key={i} onMouseDown={(e) => e.preventDefault()} onClick={f as () => void} className="cursor-pointer rounded-sm border border-white/25 px-2 py-0.5 text-white hover:border-orange-300">
              {l as string}
            </button>
          ))}
        </div>
      </div>

      {/* waypoint */}
      {hud.way && (
        <div className="absolute -translate-x-1/2 -translate-y-full text-center text-emerald-300 drop-shadow-[0_1px_3px_black]" style={{ left: `${hud.way.x * 100}%`, top: `${hud.way.y * 100}%` }}>
          <div className="font-mono text-[11px]">{Math.round(hud.way.dist)}m</div>
          <div className="text-lg leading-none">{hud.way.on ? "◇" : "◆"}</div>
        </div>
      )}

      {hud.region && (
        <div key={hud.region} className="region absolute inset-x-0 top-[16%] text-center">
          <div className="text-2xl font-light uppercase tracking-[0.45em] text-white drop-shadow-[0_2px_8px_black] md:text-4xl">{hud.region}</div>
          <div className="mx-auto mt-2 h-px w-48 bg-gradient-to-r from-transparent via-orange-300 to-transparent" />
        </div>
      )}

      {/* interaction */}
      {hud.prompt && (
        <div className="absolute left-1/2 top-[60%] -translate-x-1/2 whitespace-nowrap rounded-full border border-white/20 bg-black/60 px-4 py-2 text-sm text-white">
          <span className="mr-2 rounded bg-orange-500 px-2 py-0.5 font-bold text-black">E</span>
          Hold to {hud.prompt.charAt(0).toLowerCase() + hud.prompt.slice(1)}
          <div className="mt-1.5 h-1 rounded bg-white/15">
            <div className="h-full rounded bg-emerald-400" style={{ width: `${hud.hold * 100}%` }} />
          </div>
        </div>
      )}

      {/* radio */}
      {hud.radio && (
        <div key={hud.radio.id} className={`fade-up absolute left-1/2 w-[min(92vw,540px)] lg:w-[min(46vw,560px)] -translate-x-1/2 rounded-md border-l-2 border-orange-400 bg-black/65 px-4 py-2.5 backdrop-blur-sm ${touch ? "top-36" : "bottom-4 md:bottom-6"}`}>
          <div className="text-[10px] font-bold uppercase tracking-[0.3em] text-orange-300">📡 {hud.radio.from}</div>
          <div className="text-sm text-white">{hud.radio.text}</div>
        </div>
      )}

      {/* speed */}
      {!touch && (
        <div className="absolute bottom-4 left-4 text-white drop-shadow-[0_1px_4px_black]">
          <div className="font-mono text-4xl font-light">
            {Math.round(hud.speed)}
            <span className="ml-1 text-xs text-white/60">km/h</span>
          </div>
          <div className="font-mono text-[11px] text-white/60">
            ODO {(hud.odo / 1000).toFixed(2)} km · ALT {Math.round(hud.alt)} m
          </div>
          <div className="text-[10px] uppercase tracking-widest text-white/50">
            {hud.cam} · Finds {hud.finds}/{hud.totalFinds} · Crew {hud.crew}
          </div>
        </div>
      )}

      {/* minimap */}
      <button onClick={onMap} className={`pointer-events-auto absolute right-3 h-28 w-28 cursor-pointer rounded-full border-2 border-white/30 shadow-2xl md:h-44 md:w-44 ${touch ? "top-40" : "bottom-3"}`} aria-label="Open map">
        <MapView game={game} hud={hud} size={176} span={520} round />
      </button>

      {hud.hibernating && (
        <div className="absolute inset-x-0 top-[38%] animate-pulse text-center text-lg uppercase tracking-[0.4em] text-cyan-200 drop-shadow-[0_1px_6px_black]">
          Hibernating… time passing
          <div className="mt-1 text-xs tracking-widest text-white/60">press H to wake</div>
        </div>
      )}
    </div>
  );
}
