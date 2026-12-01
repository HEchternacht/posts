// ScreenFx.tsx — 2D special effects drawn over slides, boards, media and title scenes (set scenes get real 3D ones).
//   fx: sparks | flash | smoke | dust | glow | confetti | explosion, at center|left|right|top|bottom|[x, y] (0..1)
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";

export type TFx = { frame: number; kind: string; at: string | number[]; color?: string | null };
const POS: Record<string, [number, number]> = { center: [0.5, 0.45], left: [0.25, 0.45], right: [0.75, 0.45], top: [0.5, 0.2], bottom: [0.5, 0.75] };
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const LIFE: Record<string, number> = { sparks: 1, flash: 0.5, smoke: 2.2, dust: 1.6, glow: 2, confetti: 3.2, explosion: 2.5 };

function rng(seed: number) {
  let s = (seed * 9301 + 49297) % 233280 || 1;
  return () => ((s = (s * 9301 + 49297) % 233280) / 233280);
}

const One: React.FC<{ fx: TFx; t: number; W: number; H: number }> = ({ fx, t, W, H }) => {
  const [px, py] = Array.isArray(fx.at) ? [Number(fx.at[0]), Number(fx.at[1])] : POS[fx.at] ?? POS.center;
  const x = px * W, y = py * H, u = Math.min(W, H);
  const r = rng(fx.frame * 13 + fx.kind.length);
  const k = fx.kind;
  if (k === "flash" || k === "explosion") {
    const ring = k === "explosion";
    return (
      <>
        <AbsoluteFill style={{ background: ring ? "#fff3d6" : "white", opacity: interpolate(t, [0, 0.05, ring ? 0.6 : 0.35], [0, ring ? 1 : 0.85, 0], clamp) }} />
        {ring ? <div style={{ position: "absolute", left: x, top: y, width: 0, height: 0 }}>
          <div style={{ position: "absolute", transform: "translate(-50%,-50%)", width: interpolate(t, [0, 1.5], [0, u * 2.2], clamp), height: interpolate(t, [0, 1.5], [0, u * 2.2], clamp),
            borderRadius: "50%", border: `${u * 0.03}px solid ${fx.color ?? "#ffcf8a"}`, opacity: interpolate(t, [0, 1.5], [1, 0], clamp), boxShadow: `0 0 ${u * 0.08}px #ffb347` }} />
          <div style={{ position: "absolute", transform: "translate(-50%,-50%)", width: u * 0.5, height: u * 0.5, borderRadius: "50%",
            background: "radial-gradient(circle, #fffbe6 0%, #ffb347 40%, rgba(255,90,20,0) 70%)", opacity: interpolate(t, [0, 0.2, 2.2], [0, 1, 0], clamp),
            scale: String(interpolate(t, [0, 0.4, 2.2], [0.2, 1.6, 2.4], clamp)) }} />
        </div> : null}
      </>
    );
  }
  if (k === "glow") {
    const s = interpolate(t, [0, 0.3, 0.8, 1.3, 2], [0.2, 1.1, 0.9, 1.2, 1.6], clamp);
    return <div style={{ position: "absolute", left: x - u * 0.3, top: y - u * 0.3, width: u * 0.6, height: u * 0.6, borderRadius: "50%", scale: String(s),
      background: `radial-gradient(circle, ${fx.color ?? "#bde0fe"}cc 0%, ${fx.color ?? "#8ecae6"}55 35%, transparent 70%)`, opacity: interpolate(t, [0, 0.2, 1.6, 2], [0, 1, 0.8, 0], clamp), mixBlendMode: "screen" }} />;
  }
  // particles
  const n = k === "confetti" ? 70 : k === "sparks" ? 34 : 14;
  const parts = Array.from({ length: n }, (_, i) => {
    const a = r() * Math.PI * 2, v = r(), s = r(), c = r();
    let dx = 0, dy = 0, size = 0, op = 1, color = fx.color ?? "#ffd166", rot = 0, round = true, blur = 0;
    if (k === "sparks") {
      const sp = (0.25 + v * 0.45) * u;
      dx = Math.cos(a) * sp * t; dy = Math.sin(a) * sp * t * 0.8 + 0.9 * u * t * t;
      size = u * (0.012 + s * 0.012) * (1 - t); color = c < 0.3 ? "#ffffff" : color; blur = size * 0.6;
    } else if (k === "confetti") {
      const sp = (0.15 + v * 0.35) * u;
      dx = Math.cos(a) * sp * Math.min(t, 0.4) * 2.5 + Math.sin(t * 5 + i) * u * 0.02; dy = -Math.abs(Math.sin(a)) * sp * Math.min(t, 0.35) * 2.5 + 0.25 * u * Math.max(0, t - 0.3) * (1 + s);
      size = u * 0.022; color = ["#e63946", "#ffb703", "#06d6a0", "#118ab2", "#ef476f", "#ffffff"][i % 6]; rot = t * 400 * (s - 0.5); round = false;
      op = interpolate(t, [2.6, 3.2], [1, 0], clamp);
    } else {   // smoke (rises) / dust (spreads low)
      const sp = (0.08 + v * 0.18) * u;
      dx = Math.cos(a) * sp * t; dy = k === "smoke" ? -u * 0.18 * t - Math.abs(Math.sin(a)) * sp * t * 0.5 : Math.sin(a) * sp * t * 0.25;
      size = u * (0.06 + s * 0.06) * (0.6 + t); color = fx.color ?? (k === "smoke" ? "#9a9aa2" : "#c2a77f"); blur = size * 0.25;
      op = interpolate(t, [0, 0.15, LIFE[k]], [0, 0.75, 0], clamp);
    }
    return <div key={i} style={{ position: "absolute", left: x + dx - size / 2, top: y + dy - size / 2, width: size, height: round ? size : size * 0.6,
      borderRadius: round ? "50%" : 2, background: color, opacity: op, transform: `rotate(${rot}deg)`, filter: blur ? `blur(${blur}px)` : undefined,
      boxShadow: k === "sparks" ? `0 0 ${size * 2}px ${color}` : undefined }} />;
  });
  return <>{parts}</>;
};

export const ScreenFx: React.FC<{ fx: TFx[] }> = ({ fx }) => {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const live = fx.filter((e) => frame >= e.frame && frame < e.frame + (LIFE[e.kind] ?? 2) * fps);
  if (!live.length) return null;
  return <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden" }}>{live.map((e, i) => <One key={i} fx={e} t={(frame - e.frame) / fps} W={W} H={H} />)}</AbsoluteFill>;
};
