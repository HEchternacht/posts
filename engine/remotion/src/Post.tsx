// Post.tsx — renders a compiled timeline: scenes (title / board / slide / presenter), camera, teacher plates,
// voice clips, music and subtitles. Pure rendering: every decision was made by the compiler.
import React, { createContext, useContext } from "react";
import {
  AbsoluteFill, Audio, Easing, Img, Sequence, Series, interpolate, spring, useCurrentFrame, useVideoConfig,
} from "remotion";
import { F, applyLook, sansFont, themeOf } from "./theme";
import { FILES, fileUrl } from "./files";
import { Rich } from "./Rich";
import { widgets, setLocale } from "./widgets";
import { MediaFill } from "./Media";
import type { CamKey, Rect, TItem, TScene, Theme, Timeline } from "./types";
import { ScreenFx } from "./ScreenFx";

/** video size; the contact sheet overrides it (useVideoConfig there would report the sheet's size) */
export const Dims = createContext<{ width: number; height: number } | null>(null);
const useDims = () => ({ ...useVideoConfig(), ...(useContext(Dims) ?? {}) });

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };
const pad = (r: Rect, k: number): Rect => ({ x: r.x - r.w * k, y: r.y - r.h * k, w: r.w * (1 + 2 * k), h: r.h * (1 + 2 * k) });
const sub = (outer: Rect, [x, y, w, h]: number[]): Rect => ({ x: outer.x + x * outer.w, y: outer.y + y * outer.h, w: w * outer.w, h: h * outer.h });

const ChalkFilter = () => (
  <svg width={0} height={0} style={{ position: "absolute" }}>
    <filter id="chalk">
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves={1} result="n" />
      <feDisplacementMap in="SourceGraphic" in2="n" scale={2.2} />
    </filter>
  </svg>
);

// --------------------------------------------------------------------------- items on a surface
const ItemView: React.FC<{ item: TItem; surface: Rect; theme: Theme; frame: number }> = ({ item, surface, theme, frame }) => {
  const { width: W, height: H } = useDims();
  const W_ = widgets[item.widget];
  if (!W_ || frame < item.from) return null;
  const fade = item.to == null ? 1 : interpolate(frame, [item.to, item.to + 8], [1, 0], clamp);
  if (fade <= 0) return null;
  let si = 0;
  item.states.forEach((s, i) => { if (s.frame <= frame) si = i; });
  const st = item.states[si];
  const r = sub(surface, item.rect);
  return (
    <Sequence from={item.from} layout="none">
      <div style={{ position: "absolute", left: r.x * W, top: r.y * H, opacity: fade, filter: F.filter }}>
        <W_ width={r.w * W} height={r.h * H} props={st.props} prev={si > 0 ? item.states[si - 1].props : null}
          since={frame - st.frame} theme={theme} />
      </div>
    </Sequence>
  );
};

/** arrow item: chalk arrow between two other items (props.between = [fromId, toId]) */
const ArrowView: React.FC<{ item: TItem; all: TItem[]; surface: Rect; theme: Theme; frame: number }> = ({ item, all, surface, theme, frame }) => {
  const { width: W, height: H } = useDims();
  if (frame < item.from || (item.to != null && frame > item.to + 8)) return null;
  const props = item.states.at(-1)!.props;
  const [a, b] = (props.between ?? []).map((id: string) => all.find((i) => i.id === id));
  if (!a || !b) return null;
  const ra = sub(surface, a.rect), rb = sub(surface, b.rect);
  const ca = [(ra.x + ra.w / 2) * W, (ra.y + ra.h / 2) * H], cb = [(rb.x + rb.w / 2) * W, (rb.y + rb.h / 2) * H];
  // leave each box from its edge toward the other
  const edge = (r: Rect, c: number[], to: number[]) => {
    const dx = to[0] - c[0], dy = to[1] - c[1];
    const k = Math.min(Math.abs((r.w * W * 0.5) / (dx || 1e-9)), Math.abs((r.h * H * 0.5) / (dy || 1e-9)));
    return [c[0] + dx * k * 1.04, c[1] + dy * k * 1.04];
  };
  const p0 = edge(ra, ca, cb), p1 = edge(rb, cb, ca);
  const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const t = interpolate(frame - item.from, [0, 16], [0, 1], { ...clamp, easing: Easing.out(Easing.quad) });
  const fade = item.to == null ? 1 : interpolate(frame, [item.to, item.to + 8], [1, 0], clamp);
  const ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  const tip = [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
  const head = (s: number) => `${tip[0] - 22 * Math.cos(ang + s)},${tip[1] - 22 * Math.sin(ang + s)}`;
  const color = props.color ?? theme.accent;
  return (
    <svg width={W} height={H} style={{ position: "absolute", left: 0, top: 0, opacity: fade, overflow: "visible" }} filter={F.filter}>
      <line x1={p0[0]} y1={p0[1]} x2={tip[0]} y2={tip[1]} stroke={color} strokeWidth={6} strokeLinecap="round" />
      <polyline points={`${head(0.45)} ${tip[0]},${tip[1]} ${head(-0.45)}`} stroke={color} strokeWidth={6} fill="none" strokeLinecap="round" />
      {props.label && t > 0.9 ? (
        <foreignObject x={(p0[0] + p1[0]) / 2 - 200} y={(p0[1] + p1[1]) / 2 - 60} width={400} height={50}>
          <div style={{ textAlign: "center", fontFamily: F.board, fontWeight: F.weight, fontSize: Math.min(40, len * 0.12), color }}><Rich text={props.label} /></div>
        </foreignObject>
      ) : null}
    </svg>
  );
};

const Items: React.FC<{ items: TItem[]; surface: Rect; theme: Theme }> = ({ items, surface, theme }) => {
  const frame = useCurrentFrame();
  return (
    <>
      {items.map((it) => it.widget === "arrow"
        ? <ArrowView key={it.id} item={it} all={items} surface={surface} theme={theme} frame={frame} />
        : <ItemView key={it.id} item={it} surface={surface} theme={theme} frame={frame} />)}
    </>
  );
};

const Board: React.FC<{ rect: Rect; theme: Theme }> = ({ rect, theme }) => {
  const { width: W, height: H } = useDims();
  const border = rect.w * W * 0.025;
  return (
    <>
      <div style={{ position: "absolute", left: rect.x * W - border, top: rect.y * H - border, width: rect.w * W + 2 * border,
        height: rect.h * H + 2 * border, background: theme.boardFrame, borderRadius: border * 0.3, boxShadow: "0 10px 40px rgba(0,0,0,0.25)" }} />
      <div style={{ position: "absolute", left: rect.x * W, top: rect.y * H, width: rect.w * W, height: rect.h * H,
        background: `radial-gradient(ellipse at 40% 35%, ${theme.board}, color-mix(in srgb, ${theme.board} 75%, black))` }} />
    </>
  );
};

const Heading: React.FC<{ text: string; theme: Theme; top: number; color?: string; size?: number }> = ({ text, theme, top, color, size }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useDims();
  if (!text) return null;
  const s = spring({ frame: frame - 4, fps, config: { damping: 200 } });
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top: top * H, textAlign: "center", fontFamily: F.board, fontWeight: F.weight,
      fontSize: size ?? Math.min(W, H) * 0.075, color: color ?? theme.boardFrame, opacity: s, transform: `translateY(${(1 - s) * -30}px)`, lineHeight: 1.05 }}>
      <Rich text={text} />
    </div>
  );
};

const Plate: React.FC<{ plate: TScene["plate"] }> = ({ plate }) => {
  const frame = useCurrentFrame();
  if (!plate) return null;
  const f = Math.min(Math.max(frame, 0), plate.frames - 1) + 1;
  return <Img src={fileUrl(`${plate.dir}/${String(f).padStart(4, "0")}.png`)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />;
};

// --------------------------------------------------------------------------- camera
function camRects(scene: TScene): Rect[] {
  const out: Rect[] = [];
  scene.camera.forEach((k, i) => {
    const prev = out[i - 1] ?? FULL;
    let r: Rect = FULL;
    const surface = scene.board ?? scene.card?.rect ?? FULL;
    if (k.target === "wide") r = FULL;
    else if (k.target === "board" && scene.board) r = pad(scene.board, 0.04);
    else if (k.target === "card" && scene.card) r = pad(scene.card.rect, 0.04);
    else if (k.target === "teacher" && scene.geo) {
      const f = scene.geo.face;
      r = { x: f.x - f.w * 1.6, y: f.y - f.h * 0.5, w: f.w * 4.2, h: f.h * 4 };
    } else if (k.target === "push") r = pad(prev, -0.06);
    else {
      const it = scene.items.find((x) => x.id === k.target);
      if (it) r = pad(sub(surface, it.rect), 0.06);
    }
    out.push(r);
  });
  return out;
}

const Camera: React.FC<{ scene: TScene; children: React.ReactNode }> = ({ scene, children }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H } = useDims();
  const rects = camRects(scene);
  let i = 0;
  scene.camera.forEach((k: CamKey, j) => { if (k.frame <= frame) i = j; });
  const k = scene.camera[i];
  const from = rects[i - 1] ?? FULL, to = rects[i];
  const t = k.dur ? interpolate(frame, [k.frame, k.frame + k.dur], [0, 1], { ...clamp, easing: k.target === "push" ? Easing.linear : Easing.inOut(Easing.cubic) }) : 1;
  const zoom = (r: Rect) => Math.max(1, Math.min(4, 0.94 / Math.max(r.w, (r.h * H) / W / (H / W))));
  const z0 = zoom(from), z1 = zoom(to);
  const s = Math.exp(Math.log(z0) + (Math.log(z1) - Math.log(z0)) * t);
  const cx = ((from.x + from.w / 2) + ((to.x + to.w / 2) - (from.x + from.w / 2)) * t) * W;
  const cy = ((from.y + from.h / 2) + ((to.y + to.h / 2) - (from.y + from.h / 2)) * t) * H;
  const tx = Math.min(0, Math.max(W - W * s, W / 2 - cx * s));
  const ty = Math.min(0, Math.max(H - H * s, H / 2 - cy * s));
  return (
    <AbsoluteFill style={{ transformOrigin: "0 0", transform: `translate(${tx}px, ${ty}px) scale(${s})` }}>
      {children}
    </AbsoluteFill>
  );
};

// --------------------------------------------------------------------------- scenes
const BoardScene: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => {
  const rect = scene.board!;
  const portrait = useDims().height > useDims().width;
  return (
    <AbsoluteFill style={{ background: theme.wall }}>
      <Camera scene={scene}>
        <Board rect={rect} theme={theme} />
        <Items items={scene.items} surface={rect} theme={theme} />
        <Plate plate={scene.plate} />
        <Heading text={scene.heading} theme={theme} top={Math.max(0.01, rect.y - (portrait ? 0.075 : 0.1))} />
      </Camera>
    </AbsoluteFill>
  );
};

const SlideScene: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => {
  const rect = scene.board!;
  return (
    <AbsoluteFill style={{ background: theme.wall }}>
      <Camera scene={scene}>
        <Board rect={rect} theme={theme} />
        <Items items={scene.items} surface={rect} theme={theme} />
        <Heading text={scene.heading} theme={theme} top={Math.max(0.01, rect.y - 0.08)} />
      </Camera>
    </AbsoluteFill>
  );
};

const Card: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useDims();
  const c = scene.card!;
  if (frame < c.from) return null;
  const s = spring({ frame: frame - c.from, fps, config: { damping: 14, mass: 0.6 } });
  const r = c.rect;
  const w = r.w * W, h = r.h * H;
  const content = sub(r, [0.04, 0.24, 0.92, 0.72]);
  const n = Math.max(c.bullets.length, 1);
  const fs = Math.min((content.h * H) / (n * 1.45), w * 0.075);
  return (
    <div style={{ position: "absolute", inset: 0, transform: `scale(${s})`, transformOrigin: `${(r.x + r.w * 0.1) * 100}% ${(r.y + r.h) * 100}%` }}>
      <div style={{ position: "absolute", left: r.x * W, top: r.y * H, width: w, height: h, boxSizing: "border-box",
        background: theme.board, border: `${Math.max(6, w * 0.012)}px solid ${theme.boardFrame}`, borderRadius: w * 0.03,
        boxShadow: "0 20px 60px rgba(0,0,0,0.35)" }} />
      <div style={{ position: "absolute", left: (r.x + r.w * 0.04) * W, top: (r.y + r.h * 0.05) * H, width: w * 0.92, height: h * 0.17,
        fontFamily: F.board, fontWeight: F.weight, fontSize: Math.min(h * 0.15, w * 0.08), color: theme.accent, filter: F.filter, whiteSpace: "nowrap" }}>
        <Rich text={c.title} />
      </div>
      <div style={{ position: "absolute", left: content.x * W, top: content.y * H, width: content.w * W, fontFamily: F.board, fontWeight: F.weight, color: theme.chalk, filter: F.filter }}>
        {c.bullets.map((b, i) => {
          const p = interpolate(frame, [b.from, b.from + 10], [0, 1], clamp);
          return frame < b.from ? null : (
            <div key={i} style={{ fontSize: fs, opacity: p, transform: `translateX(${(1 - p) * 24}px)`, marginBottom: fs * 0.2, lineHeight: 1.15 }}>
              <span style={{ color: theme.accent2 }}>• </span><Rich text={b.text} />
            </div>
          );
        })}
      </div>
      <Items items={scene.items} surface={r} theme={theme} />
    </div>
  );
};

const PresenterScene: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => (
  <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 70%, color-mix(in srgb, ${theme.backdrop} 70%, white), ${theme.backdrop})` }}>
    <Camera scene={scene}>
      <Card scene={scene} theme={theme} />
      <Plate plate={scene.plate} />
    </Camera>
  </AbsoluteFill>
);

const TitleScene: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useDims();
  const m = Math.min(W, H);
  const line = interpolate(frame, [10, 34], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const sub2 = spring({ frame: frame - 18, fps, config: { damping: 200 } });
  return (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 40%, color-mix(in srgb, ${theme.board} 85%, white), ${theme.board} 60%, color-mix(in srgb, ${theme.board} 70%, black))`,
      filter: F.filter }}>
      <div style={{ position: "absolute", left: W * 0.08, right: W * 0.08, top: H * 0.36, textAlign: "center", fontFamily: F.board, fontWeight: F.weight,
        fontSize: m * 0.11, lineHeight: 1.05, color: theme.chalk, opacity: spring({ frame, fps, config: { damping: 200 } }) }}>
        <Rich text={scene.heading} />
      </div>
      <div style={{ position: "absolute", left: W * (0.5 - 0.3 * line), width: W * 0.6 * line, top: H * 0.36 + m * 0.26, height: m * 0.008,
        background: theme.accent, borderRadius: 4 }} />
      {scene.subtitle ? (
        <div style={{ position: "absolute", left: 0, right: 0, top: H * 0.36 + m * 0.3, textAlign: "center", fontFamily: F.board, fontWeight: F.weight,
          fontSize: m * 0.055, color: theme.accent, opacity: sub2, transform: `translateY(${(1 - sub2) * 20}px)` }}>
          <Rich text={scene.subtitle} />
        </div>
      ) : null}
      <Items items={scene.items} surface={FULL} theme={theme} />
    </AbsoluteFill>
  );
};

/** "Fonte:" in the video's language */
const SOURCE: Record<string, string> = { pt: "Fonte", en: "Source", es: "Fuente", fr: "Source", de: "Quelle" };
let LANG = "pt";
/** a small "Fonte: ..." tag (where a real image/clip comes from) */
export const Credit: React.FC<{ text?: string | null; bottom?: number }> = ({ text, bottom }) => {
  const { width: W, height: H } = useDims();
  if (!text) return null;
  const m = Math.min(W, H);
  return (
    <div style={{ position: "absolute", right: W * 0.03, ...(bottom != null ? { bottom } : { top: H * (H > W ? 0.035 : 0.05) }), maxWidth: W * 0.6,
      padding: `${m * 0.006}px ${m * 0.016}px`, borderRadius: m * 0.012, background: "rgba(0,0,0,0.55)", color: "rgba(255,255,255,0.85)",
      fontFamily: sansFont, fontWeight: 600, fontSize: m * 0.026, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
      {SOURCE[LANG] ?? SOURCE.pt}: {text}
    </div>
  );
};

/** real media scene: a photo / poster / article page / movie clip fills the frame; voice-over + overlay items on top */
const MediaScene: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => {
  const { width: W, height: H } = useDims();
  const m = scene.media!;
  return (
    <AbsoluteFill style={{ background: "#0b0b0b" }}>
      <MediaFill m={m} width={W} height={H} total={scene.frames} />
      {/* soft dark gradient at the bottom so subtitles read on any picture */}
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: H * 0.4, background: "linear-gradient(transparent, rgba(0,0,0,0.55))" }} />
      <Overlay scene={scene} theme={theme} />
      {scene.actor ? <CornerActor scene={scene} /> : null}
      <Credit text={m.credit} />
    </AbsoluteFill>
  );
};

/** spot: the presenter plate (transparent PNGs) shrunk into a lower corner, over the picture */
const CornerActor: React.FC<{ scene: TScene }> = ({ scene }) => {
  const { width: W } = useDims();
  const t = scene.geo?.teacher;
  if (!scene.plate || !t) return null;
  const k = 0.62, target = scene.actor === "left" ? 0.2 : 0.8;
  const dx = target * W - (0.5 * W + ((t.x + t.w / 2) * W - 0.5 * W) * k);
  return (
    <AbsoluteFill style={{ transform: `translateX(${dx}px) scale(${k})`, transformOrigin: "50% 100%", filter: "drop-shadow(0 10px 24px rgba(0,0,0,0.55))" }}>
      <Plate plate={scene.plate} />
    </AbsoluteFill>
  );
};

/** overlay card + items + heading tag, shared by set and media scenes */
const Overlay: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useDims();
  const rect = scene.board!;
  const tag = scene.heading ? spring({ frame: frame - 6, fps, config: { damping: 200 } }) * interpolate(frame, [fps * 3.2, fps * 3.7], [1, 0], clamp) : 0;
  const m = Math.min(W, H);
  return (
    <>
      {/* no board/card behind text: it floats over the scene; a heavy shadow keeps it readable on any background */}
      <AbsoluteFill style={{ filter: "drop-shadow(0 3px 3px rgba(0,0,0,0.9)) drop-shadow(0 0 12px rgba(0,0,0,0.6))" }}>
        <Items items={scene.items} surface={rect} theme={theme} />
      </AbsoluteFill>
      {tag > 0.01 ? (
        <div style={{ position: "absolute", left: W * 0.05, top: H * (H > W ? 0.035 : 0.05), padding: `${m * 0.012}px ${m * 0.03}px`, borderRadius: m * 0.03,
          background: theme.accent, color: "#111", fontFamily: sansFont, fontWeight: 800, fontSize: m * 0.045, opacity: tag,
          transform: `translateX(${(1 - tag) * -40}px)` }}>
          <Rich text={scene.heading} />
        </div>
      ) : null}
    </>
  );
};

/** 3D story scene: the Blender plate fills the frame; overlay items sit on a translucent card at the top */
const SetScene: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => (
  <AbsoluteFill style={{ background: "#111" }}>
    <Plate plate={scene.plate} />
    <Overlay scene={scene} theme={theme} />
  </AbsoluteFill>
);

const SceneView: React.FC<{ scene: TScene; theme: Theme }> = ({ scene, theme }) => {
  const frame = useCurrentFrame();
  const body = scene.kind === "board" ? <BoardScene scene={scene} theme={theme} />
    : scene.kind === "slide" ? <SlideScene scene={scene} theme={theme} />
    : scene.kind === "presenter" ? <PresenterScene scene={scene} theme={theme} />
    : scene.kind === "set" ? <SetScene scene={scene} theme={theme} />
    : scene.kind === "media" ? <MediaScene scene={scene} theme={theme} />
    : <TitleScene scene={scene} theme={theme} />;
  // quick dip-in so cuts feel intentional
  return <AbsoluteFill style={{ opacity: interpolate(frame, [0, 5], [0.4, 1], clamp) }}>{body}{scene.fx?.length ? <ScreenFx fx={scene.fx} /> : null}</AbsoluteFill>;
};

// --------------------------------------------------------------------------- music
/** background music: loops, fades in/out, and dips by `duck` dB while a voice line plays (smooth 8-frame ramps) */
/** 0..1: how much a voice line is playing at frame f (smooth 8-frame ramps) — music and sound effects dip by it */
const talkLevel = (tl: Timeline) => {
  const talk = tl.audio.filter((a) => a.dur).map((a) => [a.from, a.from + (a.dur ?? 0)] as const);
  const R = tl.mix?.duckRamp ?? 8;
  return (f: number) => {
    let d = 0;
    for (const [s, e] of talk) if (f >= s - R && f <= e + R) d = Math.max(d, f < s ? (f - (s - R)) / R : f > e ? 1 - (f - e) / R : 1);
    return d;
  };
};

/** a sound effect: its own volume, a few dB lower while someone talks */
const Sfx: React.FC<{ tl: Timeline; a: Timeline["sfx"][number] }> = ({ tl, a }) => {
  const talking = talkLevel(tl);
  const low = Math.pow(10, -(tl.sfxDuck ?? 6) / 20);
  return <Audio src={fileUrl(a.src)} volume={(f) => (a.volume ?? 0.5) * (1 - talking(a.from + f) * (1 - low))} />;
};

const Music: React.FC<{ tl: Timeline }> = ({ tl }) => {
  const m = tl.music!;
  const low = Math.pow(10, -(m.duck ?? 8) / 20);
  const talking = talkLevel(tl);
  const volume = (f: number) => {
    const d = talking(f);   // 0 = full, 1 = ducked
    const hardEnd = tl.scenes.at(-1)?.cut;          // the video ends on a hard cut: the music stops dead too
    const fin = Math.max(1, (tl.mix?.fadeIn ?? 1) * tl.fps), fout = Math.max(1, (tl.mix?.fadeOut ?? 1.5) * tl.fps);
    const fade = Math.min(1, f / fin, hardEnd ? 1 : (tl.frames - f) / fout);
    return m.volume * (1 - d * (1 - low)) * Math.max(0, fade);
  };
  return <Audio src={fileUrl(m.src)} volume={volume} loop startFrom={m.from ?? 0} />;
};

// --------------------------------------------------------------------------- subtitles
const Subtitles: React.FC<{ tl: Timeline; theme: Theme }> = ({ tl, theme }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useDims();
  const style = tl.subtitles.style;
  if (style === "none") return null;
  const cue = tl.subtitles.cues.find((c) => frame >= c.from && frame < c.to);
  if (!cue) return null;
  const portrait = H > W;
  const fs = portrait ? W * 0.062 : H * 0.058;
  const dark = cue.tone === "dark";   // the background under the subtitle is bright (measured on the 3D frames): dark text
  const hi = cue.color ?? theme.accent;   // design.yaml cast.<id>.color: the speaker's colour (karaoke word; the whole line when plain)
  const pop = spring({ frame: frame - cue.from, fps, durationInFrames: 8, config: { damping: 200 } });
  const box: React.CSSProperties = style === "plain"
    ? { background: "rgba(0,0,0,0.6)", padding: `${fs * 0.15}px ${fs * 0.4}px`, borderRadius: fs * 0.2 }
    : {};
  return (
    <div style={{ position: "absolute", left: W * 0.06, right: W * 0.06, top: H * (portrait ? 0.79 : 0.84), display: "flex", justifyContent: "center" }}>
      <div style={{ ...box, textAlign: "center", fontFamily: sansFont, fontWeight: 800, fontSize: fs, lineHeight: 1.2,
        textWrap: "balance" as any,   // two even lines, never one dangling word
        transform: `scale(${0.92 + 0.08 * pop})`, opacity: 0.7 + 0.3 * pop /* never faint: a frame at a cue start stays readable */ }}>
        {cue.words.map((w, i) => {
          const on = style === "karaoke" && frame >= w.from && frame < (cue.words[i + 1]?.from ?? cue.to);
          return (
            <span key={i} style={{ color: on ? hi : style === "plain" && cue.color ? cue.color : dark ? "#111" : "white", WebkitTextStroke: style === "karaoke" ? `${fs * 0.12}px ${dark ? "white" : "black"}` : undefined,
              paintOrder: "stroke fill", textShadow: dark ? "0 2px 10px rgba(255,255,255,0.6)" : "0 4px 12px rgba(0,0,0,0.5)", display: "inline-block",
              transform: on ? "scale(1.06)" : "none", margin: `0 ${fs * 0.24}px` }}>
              <Rich text={w.text} />
            </span>
          );
        })}
      </div>
    </div>
  );
};

// --------------------------------------------------------------------------- the post
export const PostBody: React.FC<{ tl: Timeline; sound?: boolean }> = ({ tl, sound = true }) => {
  const theme = themeOf(tl);
  applyLook(theme);
  FILES.base = tl.assetBase ?? "";
  setLocale(tl.language);
  LANG = String(tl.language ?? "pt").slice(0, 2);
  return (
    <AbsoluteFill style={{ background: theme.wall }}>
      <ChalkFilter />
      <Series>
        {tl.scenes.map((s) => (
          <Series.Sequence key={s.id} durationInFrames={s.frames}>
            <SceneView scene={s} theme={theme} />
          </Series.Sequence>
        ))}
      </Series>
      <Subtitles tl={tl} theme={theme} />
      {sound ? (
        <>
          {tl.audio.map((a, i) => <Sequence key={`v${i}`} from={a.from} layout="none"><Audio src={fileUrl(a.src)} /></Sequence>)}
          {tl.sfx.map((a, i) => <Sequence key={`s${i}`} from={a.from} layout="none"><Sfx tl={tl} a={a} /></Sequence>)}
          {tl.music ? <Music tl={tl} /> : null}
        </>
      ) : null}
    </AbsoluteFill>
  );
};

export const Post: React.FC<{ timeline: Timeline }> = ({ timeline }) => (timeline?.scenes?.length ? <PostBody tl={timeline} /> : null);
