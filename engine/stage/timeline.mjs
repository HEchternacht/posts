// timeline.mjs — script + voice timings -> frame-exact timeline (Remotion props) + Blender plans.
// All timing is derived here: beats last as long as their line, actions fire on beat start (or on the `when` word),
// the teacher points when things appear, subtitles follow the words.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sfxDuck, sfxVolume } from "../media/effects.mjs";
import { config } from "../core/config.mjs";
import { characterFiles, loadAsset, resolveSet } from "../catalog/library.mjs";
import { PLACES, AUTO_PLACES } from "./vocab.mjs";
import { spreadWords } from "../voice/index.mjs";

// scene timings (s) — posts.config.yaml "timing:" (enter/exit: presenter walk; gap: after each line; lead/tail: scene start/end)
const C = config().timing;
export const T = { enter: C.enter, exit: C.exit, gap: C.gap, lead: C.lead, tail: C.tail, minBeat: C.min_beat, pointMin: C.point_min, pointMax: C.point_max, camera: C.camera };

const LAYOUT = {
  // set/media scenes: real pictures (image/video items) use this bigger area of the frame instead of the text card
  pictures: { portrait: { x: 0.07, y: 0.2, w: 0.86, h: 0.42 }, landscape: { x: 0.2, y: 0.1, w: 0.6, h: 0.66 }, square: { x: 0.08, y: 0.16, w: 0.84, h: 0.55 } },
  // slide board + presenter card, fractions of the frame
  slide: { portrait: { x: 0.05, y: 0.1, w: 0.9, h: 0.65 }, landscape: { x: 0.06, y: 0.15, w: 0.88, h: 0.7 }, square: { x: 0.06, y: 0.14, w: 0.88, h: 0.66 } },
  card: { portrait: { x: 0.06, y: 0.05, w: 0.88, h: 0.33 }, landscape: { x: 0.5, y: 0.1, w: 0.45, h: 0.66 }, square: { x: 0.05, y: 0.05, w: 0.9, h: 0.4 } },
  // set (3D story) scene: where overlay items (show:) go — the MIDDLE of the frame (looked at, then it fades), above the subtitles
  overlay: { portrait: { x: 0.08, y: 0.28, w: 0.84, h: 0.26 }, landscape: { x: 0.22, y: 0.2, w: 0.56, h: 0.48 }, square: { x: 0.1, y: 0.27, w: 0.8, h: 0.36 } },
  // board scene before Blender reports the real rect
  board: { portrait: { x: 0.07, y: 0.15, w: 0.86, h: 0.38 }, landscape: { x: 0.1, y: 0.12, w: 0.55, h: 0.54 }, square: { x: 0.07, y: 0.12, w: 0.86, h: 0.5 } },
};
/** a frame rect [x, y, w, h] in the coordinates of area A ({x, y, w, h} of the frame) */
const toArea = (r, A) => [(r[0] - A.x) / A.w, (r[1] - A.y) / A.h, r[2] / A.w, r[3] / A.h];
const CARD_CONTENT = [0.04, 0.24, 0.92, 0.72];   // inside a card, below its title
const CARD_AIM = [-0.04, 0.97];                  // where he points on the card (bottom-left corner: arm stays clear)

const overlap = (a, b) => {
  const ix = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  return (ix * iy) / Math.min(a[2] * a[3], b[2] * b[3]);
};

/** split a caption into word tokens; $math$ stays one token */
export const tokens = (s) => s.match(/\$[^$]*\$\S*|\S+/g) ?? [];

/** {blend, collection, stamp} of a library character (stamp = file time: a rebuilt character re-renders its scenes) */
const charFiles = (id) => {
  const f = characterFiles(id);
  if (!fs.existsSync(f.blend)) throw new Error(`character "${id}" is not built yet — run: node posts.mjs asset build ${id}`);
  return { ...f, stamp: Math.round(fs.statSync(f.blend).mtimeMs) };
};

export function compile(script, speech) {
  const fps = script.fps;
  const F = (s) => Math.round(s * fps);
  const warnings = [];
  const assets = new Map();          // abs path -> served path
  const asset = (abs) => {
    if (!assets.has(abs)) assets.set(abs, `assets/${crypto.createHash("sha1").update(abs).digest("hex").slice(0, 6)}-${path.basename(abs)}`);
    return assets.get(abs);
  };
  const tl = {
    title: script.title, fps, width: script.width, height: script.height, format: script.format, language: script.language,
    theme: script.theme, frames: 0, scenes: [], audio: [], sfx: [], sfxDuck: sfxDuck(),
    mix: { duckRamp: config().audio.duck_ramp, fadeIn: config().audio.music_fade_in, fadeOut: config().audio.music_fade_out },
    subtitles: { style: script.subtitles, cues: [] },
    music: script.music ? { src: asset(script.music.file), volume: script.music.volume, duck: script.music.duck, from: Math.round(script.music.from * fps) } : null,
  };
  const plans = {};
  const maxChars = script.format === "landscape" ? 40 : 26;
  let g = 0, speechS = 0;

  script.scenes.forEach((sc) => {
    const where = `scene "${sc.id}"`;
    const teacher = sc.kind === "board" || sc.kind === "presenter" || !!sc.actor;   // spot: media + presenter plate
    const isSet = sc.kind === "set";
    const people = teacher || isSet;
    const enterF = (teacher && sc.enter !== "none") || (isSet && sc.cast.some((c) => c.enter !== "none")) ? F(T.enter) : 0;
    const ready = enterF ? enterF + 2 : 0;
    const surface = sc.kind === "presenter" ? "card" : "board";
    const out = {
      id: sc.id, kind: sc.kind, actor: sc.actor ?? null, from: g, frames: 0, heading: sc.heading, subtitle: sc.subtitle, cut: sc.end === "cut",
      board: sc.kind === "slide" ? LAYOUT.slide[script.format] : sc.kind === "board" ? LAYOUT.board[script.format] : isSet || sc.kind === "media" ? LAYOUT.overlay[script.format] : null,
      card: sc.kind === "presenter" ? { rect: LAYOUT.card[script.format], title: sc.heading, from: null, bullets: [] } : null,
      plate: null, geo: null, items: [], camera: [{ frame: 0, target: "wide", dur: 0 }], beats: [], fx: [],
    };
    const items = new Map();
    const touched = new Map();         // item id -> end of the last line that showed/changed it (3D overlays fade after it)
    const points = [], talk = [], gestures = [], mouth = [], walks = [], shots = [], moves = [], fx = [], clockEvents = [], holds = [];
    let explicitCardPoint = false;
    let t = enterF ? Math.max(F(T.lead), enterF - F(0.6)) : F(sc.kind === "title" ? 0.6 : T.lead);

    sc.beats.forEach((b, bi) => {
      const bw = `${where} beat ${bi + 1}`;
      const sp = b.say ? speech.get(`${sc.index}:${bi}`) : null;
      const speechF = sp ? F(sp.duration) : 0;
      speechS += sp ? sp.duration : 0;
      const start = t;
      let act = start;
      if (b.when && sp) {
        const w = sp.words.find((x) => x.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").startsWith(b.when.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")))
          ?? sp.words[Math.round(sp.words.length * (b.say.toLowerCase().indexOf(b.when.toLowerCase()) / b.say.length))];
        act = start + F(w?.start ?? 0);
      }
      if (people) act = Math.max(act, ready);
      let end = start + (sp ? speechF + F(script.gap ?? T.gap) : 0) + F(Number(b.wait ?? 0));
      if (!sp && b.wait == null) {
        const v = b.show.find((i) => i.widget === "video" && i.props.volume > 0);   // a clip with sound: let it play out
        end = start + (v ? F(v.props.len) : F(T.minBeat));
      }

      // ---- items
      const visible = (f) => [...items.values()].filter((i) => i.widget !== "arrow" && i.from <= f && (i.to == null || i.to > f));
      for (const h of b.hide) {
        for (const item of h === "all" ? items.values() : [items.get(h)]) if (item.to == null) item.to = act;
      }
      for (const it of b.show) {
        let rect, framePlace = null;
        if (Array.isArray(it.place)) rect = it.place.map(Number);
        else if (it.place) rect = PLACES[it.place];
        else if (it.widget === "arrow") rect = [0, 0, 1, 1];
        else {
          const busy = visible(act).map((i) => i.slot);
          // 3D scene overlay: a lone item gets the whole card area (not its top half inside an empty dark box)
          const name = (isSet || sc.kind === "media") && !busy.length ? "full" : AUTO_PLACES.find((p) => busy.every((r) => overlap(PLACES[p], r) < 0.12)) ?? "full";
          rect = PLACES[name];
          if (name === "full" && busy.length) warnings.push(`${bw}: board full — "${it.id}" overlaps; hide something or give place:`);
        }
        // set / media scenes: place [x, y, w, h] is a fraction of the FRAME (VIDEO SPEC, manuals) — mapped into the overlay's coordinates
        if ((isSet || sc.kind === "media") && Array.isArray(it.place)) framePlace = rect;
        const slot = framePlace ? toArea(framePlace, LAYOUT.overlay[script.format]) : rect;
        if (framePlace) rect = slot;
        else if ((isSet || sc.kind === "media") && (it.widget === "image" || it.widget === "video")) {   // map from the picture area into the card's coordinates
          const P = LAYOUT.pictures[script.format], O = LAYOUT.overlay[script.format];
          rect = [(P.x + rect[0] * P.w - O.x) / O.w, (P.y + rect[1] * P.h - O.y) / O.h, (rect[2] * P.w) / O.w, (rect[3] * P.h) / O.h];
        }
        if (surface === "card") {   // card items live in the card content area
          const [cx, cy, cw, ch] = CARD_CONTENT;
          rect = [cx + rect[0] * cw, cy + rect[1] * ch, rect[2] * cw, rect[3] * ch];
          out.card.from ??= act;
        }
        const props = { ...it.props };
        if (props.src) props.src = asset(props.src);
        if (props.insetSrc) props.insetSrc = asset(props.insetSrc);
        for (const k of Object.keys(props)) if (k.endsWith("_src") && props[k]) props[k] = asset(props[k]);
        if ((isSet || sc.kind === "media") && it.widget === "text" && !props.align) props.align = "center";   // its own card: centred reads best
        const item = { id: it.id, widget: it.widget, rect, slot, from: act, to: null, states: [{ frame: act, props }] };
        items.set(it.id, item);
        touched.set(it.id, end);
        out.items.push(item);
      }
      for (const c of b.change) {
        const item = items.get(String(c.id));
        touched.set(String(c.id), end);
        const prev = item.states.at(-1).props;
        item.states.push({ frame: act, props: { ...prev, ...c.props } });
      }
      for (const text of b.bullet ?? []) {
        out.card.bullets.push({ text, from: act });
        out.card.from ??= act;
      }
      if (b.camera && !isSet) out.camera.push({ frame: act, target: b.camera, dur: F(b.camera === "push" ? 3 : T.camera) });
      for (const gname of b.do ?? []) gestures.push({ frame: act + 1, type: gname, who: b.who });
      for (const w of b.walk ?? []) walks.push({ frame: act + 1, who: w.who, to: w.to });
      if (b.clock && isSet) clockEvents.push({ frame: act + 1, time: b.clock });   // clock props jump to this time
      for (const m of b.move ?? []) moves.push({ frame: act + 1, id: m.id, to: m.to, dur: m.in != null ? F(m.in) : Math.max(F(0.5), end - act) });
      for (const h of b.hold ?? []) holds.push({ frame: act + 1, id: h.id, who: h.who });
      for (const pid of b.drop ?? []) holds.push({ frame: act + 1, id: pid, who: null });
      for (const e of b.fx ?? []) {     // 3D in set scenes (Blender), a 2D overlay elsewhere; + its sound
        if (isSet) fx.push({ frame: act + 1, kind: e.kind, at: e.at, color: e.color });
        else out.fx.push({ frame: act, kind: e.kind, at: e.at, color: e.color });
        if (e.sound) tl.sfx.push({ src: asset(e.sound), from: g + act, volume: sfxVolume() });
      }
      if (b.shot) shots.push({ frame: act, ...b.shot });
      if (b.sfx) tl.sfx.push({ src: asset(b.sfx.src), from: g + act, volume: b.sfx.volume });

      // ---- pointing. Set scenes: an actor points at a prop / mark / cast (Blender, resolved with the plan below)
      if (b.aim && isSet) {
        end = Math.max(end, act + F(1.2));
        gestures.push({ frame: act + 1, type: "point", who: b.aim.who, at: b.aim.at, hold: Math.min(F(T.pointMax), Math.max(F(T.pointMin), end - act - F(0.6))) });
      }
      let target = null, tap = false;
      if (b.tap) { target = b.tap; tap = true; }
      else if (b.point && b.point !== "false") target = b.point;
      else if (b.point !== false && sc.kind === "board") {
        const auto = b.show.find((i) => i.point !== false && i.widget !== "arrow");
        if (auto) target = auto.id;
      }
      if (target === "card" || (sc.kind === "presenter" && target)) explicitCardPoint = true;
      if (target) {
        end = Math.max(end, act + F(1.2));
        const hold = Math.min(F(T.pointMax), Math.max(F(T.pointMin), end - act - F(0.6)));
        const tgt = sc.kind === "board"
          ? items.get(target).slot
          : [out.card.rect.x + out.card.rect.w * CARD_AIM[0], out.card.rect.y + out.card.rect.h * CARD_AIM[1]];
        if (sc.kind === "presenter") out.card.from ??= act;
        const last = points.at(-1);
        if (last && act + 1 - (last.frame + last.hold) < 8) warnings.push(`${bw}: pointing again too soon after the previous point — he may be late`);
        points.push({ frame: act + 1, hold, target: tgt, tap });
      }

      // ---- speech: mouth, audio, subtitles
      if (sp) {
        const onSet = isSet ? sc.cast.some((c) => c.id === b.who) : (!sc.who || b.who === sc.who);   // voice-overs have no body to animate; in a spot scene only the presenter moves his mouth
        if (onSet) talk.push(isSet ? { who: b.who, s: start + 1, e: start + speechF + 1 } : [start + 1, start + speechF + 1]);
        if (onSet) mouth.push({ start: start + 1, values: sp.mouth, who: b.who });
        if (sp.file) tl.audio.push({ src: `audio/${sp.file}`, from: g + start, dur: speechF });
        const cap = b.caption ?? b.say;
        // design.yaml cast.<id>.color: that speaker's subtitle colour (a line with no who: cast.narrator.color)
        const cueColor = script.design?.cast?.[b.who ?? "narrator"]?.color ?? null;
        const words = tokens(cap);
        const timed = !b.caption && sp.words.length === words.length ? sp.words : spreadWords(words, sp.duration);
        let page = [];
        const flush = (endF) => {
          if (!page.length) return;
          tl.subtitles.cues.push({
            from: g + start + F(page[0].start), to: endF, who: b.who ?? null, color: cueColor,
            words: page.map((w) => ({ text: w.text, from: g + start + F(w.start), to: g + start + F(w.end) })),
          });
          page = [];
        };
        // a page never ends on a little word that belongs to the next phrase ("deixou o lixo na | calçada")
        const GLUE = /^(a|o|as|os|e|é|de|da|do|das|dos|na|no|nas|nos|em|um|uma|que|com|por|pra|pro|para|se|me|te|lhe|ao|à|mas|ou|eu|nem|the|of|to|and|in)$/i;
        timed.forEach((w, i) => {
          const chars = page.reduce((a, x) => a + x.text.length + 1, 0) + w.text.length;
          const orphan = i === timed.length - 1 && chars <= maxChars + 10;   // never leave one word alone
          if (page.length && chars > maxChars && !orphan) {
            const carry = page.length > 2 && GLUE.test(page.at(-1).text) ? page.pop() : null;
            flush(g + start + F((carry ?? w).start));
            if (carry) page.push(carry);
          }
          page.push({ ...w, text: words[i] });
          if (/[.!?]$/.test(words[i]) && i < timed.length - 1) flush(g + start + F(timed[i + 1].start));
        });
        flush(g + start + speechF + F(0.25));
      }
      out.beats.push({ from: start, to: end, act, say: b.caption ?? b.say ?? "", who: b.who ?? null });
      t = end;
    });

    // presenter: point at the card once when it appears, unless the script points itself
    if (sc.kind === "presenter") {
      out.card.from ??= ready;
      if (!explicitCardPoint) {
        const r = out.card.rect;
        points.push({ frame: out.card.from + 1, hold: F(1.8), target: [r.x + r.w * CARD_AIM[0], r.y + r.h * CARD_AIM[1]], tap: false });
        t = Math.max(t, out.card.from + F(2.2));
      }
    }
    let frames = sc.end === "cut" ? Math.max(t, 1) : t + F(T.tail);
    let exitStart = null;
    if (teacher && sc.exit !== "none" && sc.end !== "cut") {
      exitStart = t + F(0.2);
      frames = exitStart + F(T.exit);
    }
    if (sc.kind === "title") frames = Math.max(frames, F(2.5));
    if (sc.kind === "media") {
      const m = sc.media;
      out.media = { src: asset(m.src), kind: m.kind, from: F(m.from), len: F(m.len), volume: m.volume, loop: m.loop, fit: m.fit, zoom: m.zoom, credit: m.credit };
    }
    out.frames = frames;
    // 3D place / media: an overlay is looked at while it is talked about, then fades — no hide: needed
    if (isSet || sc.kind === "media") for (const i of out.items) {
      if (i.to != null || i.widget === "arrow") continue;
      const to = Math.max(touched.get(i.id) ?? i.from, i.from + F(2.5));
      if (to < frames - F(0.3)) i.to = to;
    }
    if (isSet) {
      // no camera written: automatic coverage — wide to open, then the speaker (medium; close-up when they keep talking)
      if (!shots.length) {
        let prev = null, run = 0;
        out.beats.forEach((bt, i) => {
          if (i === 0) { shots.push({ frame: 0, shot: "wide", who: null }); prev = bt.who; return; }
          if (!bt.who || !sc.cast.some((c) => c.id === bt.who)) return;   // voice-over: keep the current shot
          run = bt.who === prev ? run + 1 : 0;
          if (bt.who !== prev || run === 2) shots.push({ frame: bt.act, shot: run >= 2 ? "close" : sc.cast.length > 1 ? "over" : "medium", who: bt.who });
          prev = bt.who;
        });
      }
      if (!shots.length || shots[0].frame > 0) shots.unshift({ frame: 0, shot: "wide", who: null });
      const markPos = (m, selfIdx) => {
        if (Array.isArray(m)) return m.slice(0, 2).map(Number);
        if (sc.set.marks[m]) return sc.set.marks[m].slice(0, 2).map(Number);
        const it = sc.set.items.find((x) => x.id === m) ?? sc.props[m];   // a set item or a scene prop
        if (it) return [Number(it.at[0]), Number(it.at[1]) - 0.9];           // stand in front of it
        const ci = sc.cast.findIndex((c) => c.id === m);
        if (ci >= 0) { const p = markPos(sc.cast[ci].mark); return [p[0] + (ci > (selfIdx ?? 0) ? -0.8 : 0.8), p[1]]; }
        return [0, 1.5];
      };
      // a prop's position at a frame (after the moves before it)
      const propAt = (pid, f) => {
        let p = sc.props[pid].at.slice(0, 2);
        for (const m of moves.filter((x) => x.id === pid && x.frame <= f)) p = m.to.slice(0, 2);
        return p;
      };
      // where a set-scene point: aims — [x, y, z] in the world, or { cast: id } (Blender aims at that actor's head)
      const aimAt = (m, f) => {
        if (Array.isArray(m)) return [Number(m[0]), Number(m[1]), Number(m[2] ?? 1)];
        if (sc.props[m]) return [...propAt(m, f).map(Number), 0.9];
        const it = sc.set.items.find((x) => x.id === m);
        if (it) return [Number(it.at[0]), Number(it.at[1]), 1];
        if (sc.set.marks[m]) return [...sc.set.marks[m].slice(0, 2).map(Number), 1];
        return { cast: m };
      };
      const cy = sc.cast.length ? sc.cast.reduce((a, c, i) => a + markPos(c.mark, i)[1], 0) / sc.cast.length : 1.5;
      const tr = sc.traffic;
      plans[sc.id] = {
        props: Object.values(sc.props).map((p) => ({ id: p.id, recipe: loadAsset("prop", p.asset).y, at: p.at, rot: p.rot, recolor: p.color ? recolorMain(loadAsset("prop", p.asset).y, p.color) : null })),
        moves, holds,
        clock: sc.clock || clockEvents.length ? { time: sc.clock ?? "10:10", events: clockEvents } : null,
        fx: fx.map((e) => ({ ...e, at: Array.isArray(e.at) ? e.at : sc.props[e.at] ? propAt(e.at, e.frame) : markPos(e.at) })),
        traffic: tr ? {
          recipe: loadAsset("prop", tr.asset).y, colors: tr.colors,
          lanes: (tr.lanes ?? [cy - 1.6, cy + 1.8, cy + 4.0]).map((y, i) => ({ y, dir: i % 2 ? -1 : 1, speed: tr.speed * (1 + 0.15 * ((i * 37) % 3 - 1)), gap: tr.gap * (1 + 0.2 * (i % 2)) })),
        } : null,
        kind: "set", custom: sc.custom, motion_files: sc.motionFiles, fps, width: script.width, height: script.height, frames, seed: sc.seed,
        set: withScreens(resolveSet(sc.set.id), sc.screen), lighting: sc.set.lighting, render: script.render, enterFrames: enterF,
        cast: sc.cast.map((c, i) => ({ id: c.id, ...charFiles(c.character), at: markPos(c.mark, i), enter: c.enter })),
        talk, mouth, shots,
        gestures: gestures.map((e) => (e.type === "point" ? { ...e, at: aimAt(e.at, e.frame) } : e)),
        walks: walks.map((w) => ({ ...w, to: markPos(w.to, sc.cast.findIndex((c) => c.id === w.who)) })),
      };
      out.set = { lighting: sc.set.lighting };
    }
    if (teacher) {
      plans[sc.id] = {
        kind: sc.actor ? "presenter" : sc.kind, custom: sc.custom, motion_files: sc.motionFiles, fps, width: script.width, height: script.height, frames, render: script.render,
        theme: { wall: script.theme.wall, boardFrame: script.theme.boardFrame, floor: script.theme.floor },
        stage: sc.stage, seed: sc.seed, enter: sc.enter, enterFrames: enterF, exit: sc.exit, exitStart: exitStart && exitStart + 1,
        character: sc.character ? charFiles(sc.character) : undefined,
        points, talk, gestures, mouth,
      };
      for (const k of Object.keys(plans[sc.id].theme)) if (plans[sc.id].theme[k] == null) delete plans[sc.id].theme[k];
    }
    tl.scenes.push(out);
    g += frames;
  });
  tl.frames = g;
  tl.speech = Math.round(speechS * 10) / 10;   // seconds of spoken lines (the rest: pauses, walk-ins, waits, scene ends)
  return { timeline: tl, plans, assets: [...assets.entries()], warnings };
}

/** props: { car1: { asset: car, color: "#2e86de" } } paints the prop's MAIN colour (the one most of its parts use).
 *  v1 only swapped "#c0392b", so most props ignored color:. */
export function recolorMain(recipe, color) {
  const n = {};
  for (const part of recipe.parts ?? []) if (part.color && !part.glow) n[String(part.color).toLowerCase()] = (n[String(part.color).toLowerCase()] ?? 0) + 1;
  const main = Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0];
  return main ? { [main]: String(color) } : null;
}

/** scene "screen:" -> the set items that have a screen part (wall_screen...) show that content (kit.screen_mat). */
function withScreens(set, screen) {
  if (!screen) return set;
  const hasScreen = (r) => (r?.parts ?? []).some((p) => p.screen != null);
  return { ...set, items: set.items.map((it) => {
    const v = screen[String(it.id ?? it.asset)] ?? screen["*"];
    return v != null && hasScreen(it.recipe) ? { ...it, screen: v } : it;
  }) };
}
