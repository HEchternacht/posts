// Atoms.tsx — 2D nuclei for fusion/physics explainers, a small deterministic simulation (same seed = same motion).
//   dodge : nuclei drift and swerve away from each other (like charges repel) — they almost never touch
//   hit   : the same crowd, but one pair comes in fast, beats the repulsion and FUSES: flash, helium + a fast neutron
//   fusion: one pair only: a slow try bounces back, a fast one fuses
import React, { useMemo } from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { Theme } from "../types";

type P = { x: number; y: number; vx: number; vy: number; kind: "D" | "T" | "He" | "n"; alive: boolean; trail: [number, number][] };
type Snap = { ps: { x: number; y: number; kind: P["kind"]; trail: [number, number][] }[]; flash: { x: number; y: number; age: number } | null };

function rng(seed: number) {
  let s = (seed * 9301 + 49297) % 233280 || 1;
  return () => ((s = (s * 9301 + 49297) % 233280) / 233280);
}

function simulate(mode: string, count: number, seed: number, aspect: number, fps: number, frames: number, speed: number): Snap[] {
  const r = rng(seed + 7);
  const H = aspect, R = 0.06;                  // box: x 0..1, y 0..H; nucleus radius
  const ps: P[] = [];
  const crowd = mode === "fusion" ? 0 : Math.max(0, count - (mode === "hit" ? 2 : 0));
  for (let i = 0; i < crowd; i++) {
    const a = r() * Math.PI * 2, v = (0.12 + r() * 0.1) * speed;
    ps.push({ x: 0.12 + r() * 0.76, y: H * (0.12 + r() * 0.76), vx: Math.cos(a) * v, vy: Math.sin(a) * v, kind: r() < 0.5 ? "D" : "T", alive: true, trail: [] });
  }
  const pairStart = ps.length;
  if (mode !== "dodge") {
    const y = H * 0.5;
    ps.push({ x: 0.08, y, vx: 0, vy: 0, kind: "D", alive: true, trail: [] }, { x: 0.92, y, vx: 0, vy: 0, kind: "T", alive: true, trail: [] });
  }
  const goF = mode === "fusion" ? Math.round(2.6 * fps) : Math.round(0.8 * fps);
  let flash: Snap["flash"] = null;
  const out: Snap[] = [];
  const dt = 1 / fps;
  for (let f = 0; f < frames; f++) {
    // the pair: fusion = slow try first (repelled), then fast; hit = fast after a beat
    if (mode !== "dodge") {
      const [a, b] = [ps[pairStart], ps[pairStart + 1]];
      if (f === 0 && mode === "fusion") { a.vx = 0.28 * speed; b.vx = -0.28 * speed; }
      if (f === goF && a.alive) {
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, v = 0.75 * speed;
        a.vx = (dx / d) * v; a.vy = (dy / d) * v; b.vx = -(dx / d) * v; b.vy = -(dy / d) * v;
      }
    }
    // forces: like charges repel (strong up close). The fast pair after "go" beats the barrier.
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j];
      if (!a.alive || !b.alive || a.kind === "n" || b.kind === "n") continue;
      const pair = i >= pairStart && j >= pairStart;
      if (pair && f >= goF) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.max(Math.hypot(dx, dy), R * 1.2);
      if (d > 0.42) continue;
      const k = (pair ? 0.010 : 0.0045) * speed * speed / (d * d);
      a.vx -= (dx / d) * k * dt; a.vy -= (dy / d) * k * dt; b.vx += (dx / d) * k * dt; b.vy += (dy / d) * k * dt;
    }
    for (const p of ps) {
      if (!p.alive) continue;
      // keep the crowd's pace steady (no runaway speeds)
      if (p.kind === "D" || p.kind === "T") {
        const v = Math.hypot(p.vx, p.vy), cap = 0.9 * speed;
        if (v > cap) { p.vx *= cap / v; p.vy *= cap / v; }
      }
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind !== "n") {
        if (p.x < R || p.x > 1 - R) { p.vx *= -1; p.x = Math.min(1 - R, Math.max(R, p.x)); }
        if (p.y < R || p.y > H - R) { p.vy *= -1; p.y = Math.min(H - R, Math.max(R, p.y)); }
      }
      p.trail = [...p.trail.slice(-9), [p.x, p.y]];
    }
    // fusion event
    if (mode !== "dodge" && ps[pairStart].alive) {
      const [a, b] = [ps[pairStart], ps[pairStart + 1]];
      if (Math.hypot(b.x - a.x, b.y - a.y) < R * 1.7) {
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        a.alive = b.alive = false;
        ps.push({ x: cx, y: cy, vx: 0.03 * speed, vy: -0.05 * speed, kind: "He", alive: true, trail: [] });
        ps.push({ x: cx, y: cy, vx: 0.2 * speed, vy: 0.85 * speed, kind: "n", alive: true, trail: [] });
        flash = { x: cx, y: cy, age: 0 };
      }
    }
    if (flash) flash = { ...flash, age: flash.age + 1 };
    out.push({ ps: ps.filter((p) => p.alive).map((p) => ({ x: p.x, y: p.y, kind: p.kind, trail: p.trail })), flash });
  }
  return out;
}

const COMP: Record<string, [number, number]> = { D: [1, 1], T: [1, 2], He: [2, 2], n: [0, 1] };   // protons, neutrons

export const Atoms: React.FC<{ width: number; height: number; props: any; theme: Theme }> = ({ width, height, props, theme }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const titleH = props.title ? height * 0.1 : 0;
  const h = height - titleH;
  const aspect = h / width;
  const mode = String(props.mode ?? "dodge");
  const sim = useMemo(() => simulate(mode, Number(props.count ?? 7), Number(props.seed ?? 1), aspect, fps, Math.min(durationInFrames, fps * 60), Number(props.speed ?? 1)),
    [mode, props.count, props.seed, aspect, fps, durationInFrames, props.speed]);
  const s = sim[Math.min(Math.max(frame, 0), sim.length - 1)];
  const u = width;                                   // 1 box unit = width px
  const R = 0.06 * u;
  const PROTON = "#ff6b6b", NEUTRON = "#a9bcd0";
  const nucleus = (x: number, y: number, kind: string, key: string) => {
    const [np, nn] = COMP[kind];
    const balls = [...Array(np).fill(PROTON), ...Array(nn).fill(NEUTRON)];
    const rr = kind === "n" ? R * 0.42 : R * (balls.length > 3 ? 0.5 : 0.56);
    const offs = balls.length === 1 ? [[0, 0]] : balls.map((_, i) => [Math.cos((i / balls.length) * Math.PI * 2) * rr * 0.75, Math.sin((i / balls.length) * Math.PI * 2) * rr * 0.75]);
    return (
      <g key={key}>
        {balls.map((c, i) => <circle key={i} cx={x * u + offs[i][0]} cy={y * u + offs[i][1]} r={rr} fill={c} stroke="rgba(0,0,0,0.35)" strokeWidth={rr * 0.12} />)}
        {props.labels ? <text x={x * u} y={y * u - R * 1.25} textAnchor="middle" fontSize={R * 0.8} fontWeight={800} fill={theme.chalk} fontFamily="Montserrat, sans-serif">{kind}</text> : null}
      </g>
    );
  };
  const fl = s.flash;
  const fa = fl ? fl.age / fps : 0;
  return (
    <div style={{ width, height }}>
      {props.title ? <div style={{ height: titleH, fontSize: titleH * 0.7, color: theme.chalk, fontWeight: 800, fontFamily: "Montserrat, sans-serif" }}>{props.title}</div> : null}
      <svg width={width} height={h} style={{ overflow: "hidden" }}>
        {s.ps.map((p, i) => (
          <polyline key={`t${i}`} points={p.trail.map(([x, y]) => `${x * u},${y * u}`).join(" ")} fill="none"
            stroke={p.kind === "n" ? NEUTRON : theme.chalk} strokeOpacity={0.25} strokeWidth={p.kind === "n" ? R * 0.25 : R * 0.35} strokeLinecap="round" />
        ))}
        {fl && fa < 1.2 ? (
          <>
            <circle cx={fl.x * u} cy={fl.y * u} r={interpolate(fa, [0, 0.8], [R, u * 0.6], { extrapolateRight: "clamp" })} fill="none"
              stroke={theme.accent} strokeWidth={R * 0.5} opacity={interpolate(fa, [0, 1.2], [1, 0], { extrapolateRight: "clamp" })} />
            <circle cx={fl.x * u} cy={fl.y * u} r={interpolate(fa, [0, 0.15, 0.6], [R, R * 4, R * 2], { extrapolateRight: "clamp" })} fill="#fff6c8"
              opacity={interpolate(fa, [0, 0.6], [1, 0], { extrapolateRight: "clamp" })} />
          </>
        ) : null}
        {s.ps.map((p, i) => nucleus(p.x, p.y, p.kind, `n${i}`))}
        {fl && props.labels && fa > 0.1 && fa < 2.5 ? (
          <text x={fl.x * u} y={fl.y * u + R * 3} textAnchor="middle" fontSize={R * 1.1} fontWeight={800} fill={theme.accent} fontFamily="Montserrat, sans-serif"
            opacity={interpolate(fa, [0.1, 0.4, 2, 2.5], [0, 1, 1, 0])}>+ energia!</text>
        ) : null}
      </svg>
    </div>
  );
};
