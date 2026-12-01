// script.mjs — load script.yaml, validate it with friendly messages, normalize it.
// The frame (format), language, fps and subtitle style come from the VIDEO SPEC (project.yaml), never from script.yaml.
import { cfg } from "../core/config.mjs";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import {
  SCENE_TYPES, SCENE_KEYS, BEAT_KEYS, GESTURES, SIDES, CAMERA_WORDS, FORMATS, TOP_KEYS, BUILTIN_WIDGETS, widgets, ITEM_KEYS, PLACES, SHOTS, suggest,
} from "./vocab.mjs";
import { resolve as catalogResolve, ids as catalogIds } from "../catalog/catalog.mjs";
import { projectOf } from "../pipeline/spec.mjs";
const CLOCK_RE = /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;   // "11:58" | "11:59:50"
import { DesignError, loadDesign } from "./design.mjs";
import { didYouMean, getAsset, loadAsset } from "../catalog/library.mjs";
import { kindOf, loadResearch, probe } from "../media/research.mjs";
import { FX, SOUND, sfxVolume, sfxFile, sfxIds } from "../media/effects.mjs";
import { userMedia } from "../media/userlib.mjs";

export class ScriptError extends Error {}
let WIDGETS = BUILTIN_WIDGETS;     // + catalog / project widgets, refreshed by every normalize()

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function loadScript(file) {
  const src = texFriendly(fs.readFileSync(file, "utf8"));
  let raw;
  try {
    raw = YAML.parse(src);
  } catch (e) {
    throw new ScriptError(`YAML syntax error in ${file}:\n  ${e.message}\n  Tips: quote text that contains ":" or "#" (say: "Note: this works"); ` +
      `write LaTeX in single quotes (formula: '\\frac{a}{b}'); write code as a block (code: |)`);
  }
  const dir = path.dirname(file);
  let design = null, dwarn = [];
  try { ({ design, warnings: dwarn } = loadDesign(dir)); }
  catch (e) { if (e instanceof DesignError) throw new ScriptError(e.message); throw e; }
  const r = normalize(raw ?? {}, dir, design, projectOf(dir).spec);
  r.warnings.unshift(...dwarn);
  r.script.design = design;
  return r;
}

/** default stage marks for n people standing side by side (x, y) */
export const defaultMarks = (n) => {
  const xs = n <= 1 ? [0] : n === 2 ? [-0.75, 0.75] : Array.from({ length: n }, (_, i) => -1.1 + (2.2 * i) / (n - 1));
  return xs.map((x) => [x, 1.5]);
};

/** LaTeX inside YAML double quotes ("\frac", "\times") would be eaten as escapes: double the backslash before
 *  any 2+ letter word in double-quoted strings (block scalars `|` / `>` are left alone). */
function texFriendly(src) {
  let blockIndent = -1;
  return src.split(/\r?\n/).map((line) => {
    const indent = line.match(/^ */)[0].length;
    if (blockIndent >= 0) {
      if (line.trim() === "" || indent > blockIndent) return line;
      blockIndent = -1;
    }
    if (/:\s*[|>][-+]?\s*(#.*)?$/.test(line)) blockIndent = indent;
    return line.replace(/"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/\\\\|\\(?=[A-Za-z]{2,})/g, (m) => (m.length === 2 ? m : "\\\\")));
  }).join("\n");
}

/** Returns {script, warnings}. Throws ScriptError listing every problem found. */
export function normalize(raw, dir, design = null, spec = null) {
  const D = design ?? { cast: {}, sets: {}, look: {} };
  WIDGETS = widgets();
  const SP = spec ?? { format: "portrait", language: "pt", style: "mix", subtitles: cfg("spec.subtitles") };
  const errors = [], warnings = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  const warn = (where, msg) => warnings.push(`${where}: ${msg}`);
  const unknown = (where, obj, allowed) => {
    for (const k of Object.keys(obj)) if (!allowed.includes(k)) err(where, `unknown key "${k}"${suggest(k, allowed)}`);
  };

  if (typeof raw !== "object" || Array.isArray(raw)) throw new ScriptError("script must be a YAML mapping (title:, scenes:, ...)");
  unknown("top", raw, TOP_KEYS);
  if (raw.format != null && raw.format !== SP.format) err("top", `format: comes from the VIDEO SPEC (${SP.format}). Remove it here; to change the frame: node posts.mjs spec <project> format=${raw.format}`);
  const format = SP.format;
  for (const k of ["format", "style", "language"]) if (D[k] != null && (k !== "style" || D.styleGiven) && D[k] !== SP[k] && !(k === "language" && raw.language))
    err("design.yaml", `${k}: ${D[k]} — ${k} comes from the VIDEO SPEC (${SP[k]}). Remove it from design.yaml; to change it: node posts.mjs spec <project> ${k}=${D[k]}`);
  const [width, height] = FORMATS[format] ?? FORMATS.portrait;
  const rv = raw.voice ?? D.voice;
  // no voice: key → the configured TTS (tts.provider). v2 defaulted to "none" here: every AI-made video came out silent
  const voice = typeof rv === "object" && rv ? { provider: cfg("tts.provider"), ...rv } : { provider: rv ?? cfg("tts.provider") };
  const subtitles = raw.subtitles ?? SP.subtitles;
  if (!["karaoke", "plain", "none"].includes(subtitles)) err("top", `subtitles must be karaoke | plain | none`);
  const resolveFile = (where, f) => {
    const p = path.resolve(dir, String(f));
    if (!fs.existsSync(p)) err(where, `file not found: ${f} (paths are relative to the script folder)`);
    return p;
  };
  // sound effects: sfx: boom | { file: boom, volume: 0.3 } — library id (assets/sfx), user-added id, research id, or a path
  const resolveSfx = (where, v) => {
    if (Array.isArray(v)) { err(where, `sfx: one sound per beat (got a list: ${JSON.stringify(v)}) — split it over beats, or use when: on a beat with the other sound`); return { src: null, volume: 0 }; }
    const o = typeof v === "object" && v ? v : { file: v };
    const id = String(o.file ?? "");
    if (!id) { err(where, `sfx: needs a sound id (sfx: boom | sfx: { file: boom, volume: 0.3 })`); return { src: null, volume: 0 }; }
    const volume = Number(o.volume ?? sfxVolume());
    if (sfxIds().includes(id)) return { src: sfxFile(id), volume };
    const u = userMedia(id);
    if (u && u.kind === "audio") return { src: u.path, volume };
    if (R.media[id]) return { src: R.media[id].file, volume };
    const p = path.resolve(dir, id);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) err(where, `sfx "${id}" not found — library: ${sfxIds().join(", ")} (or a research.yaml id, a user-added id, a file path)`);
    return { src: p, volume };
  };
  // real media (research.yaml ids, or paths): -> {src, kind, from, to, len, audio, credit, width, height}
  const R = loadResearch(dir);
  for (const e of R.errors) warn("research.yaml", e);
  const resolveMedia = (where, v, want = null, o = {}) => {
    const id = String(v ?? "");
    let m = R.media[id];
    const u = !m && userMedia(id);
    if (u && (u.kind === "image" || u.kind === "video")) {     // a user-added image / video
      let info = {};
      try { info = probe(u.path, path.join(dir, "build", "media.json")); } catch (e) { err(where, e.message); return null; }
      m = { id, file: u.path, kind: u.kind, ...info, from: 0, to: info.duration, credit: null };
    }
    if (!m) {
      const p = path.resolve(dir, id);
      if (!id || !fs.existsSync(p) || !kindOf(p)) {
        err(where, `no media "${id}" — use an id from research.yaml (${Object.keys(R.media).join(", ") || "none yet: node posts.mjs research <name>"}) or a file path${suggest(id, Object.keys(R.media))}`);
        return null;
      }
      let info = {};
      try { info = probe(p, path.join(dir, "build", "media.json")); } catch (e) { err(where, e.message); return null; }
      m = { id, file: p, kind: kindOf(p), ...info, from: 0, to: info.duration, credit: null };
    }
    if (want && m.kind !== want) { err(where, `"${id}" is ${m.kind === "image" ? "an image" : "a video"} — use ${m.kind === "image" ? "image:" : "video:"}`); return null; }
    const from = o.from != null ? Number(o.from) : m.from, to = o.to != null ? Number(o.to) : m.to;
    if (m.kind === "video" && !(to > from && from >= 0 && to <= m.duration + 0.05)) err(where, `from/to ${from}-${to}s must be inside the video (0-${m.duration.toFixed(1)}s)`);
    return { src: m.file, kind: m.kind, from, to, len: m.kind === "video" ? Math.max(0, to - from) : 0, audio: !!m.audio, credit: m.credit ?? null, width: m.width, height: m.height };
  };
  const rm = raw.music ?? D.look?.music;
  // background music: { file, volume (0..1, default 0.15), duck (dB lower while someone speaks, default 8), from (s into the song) }
  const mo = rm == null ? null : typeof rm === "object" ? { ...rm } : { file: rm };
  if (mo && R.media[String(mo.file)]) mo.file = R.media[String(mo.file)].file;   // a research.yaml id (fetched track)
  else if (mo && userMedia(mo.file)?.kind === "audio") mo.file = userMedia(mo.file).path;   // a user-added track
  if (mo) for (const k of Object.keys(mo)) if (!["file", "volume", "duck", "from"].includes(k)) err("music", `unknown key "${k}" (file, volume, duck, from)`);
  const music = mo
    ? { file: resolveFile("music", mo.file), volume: Number(mo.volume ?? cfg("audio.music_volume")), duck: Number(mo.duck ?? cfg("audio.music_duck")), from: Number(mo.from ?? 0) }
    : null;
  if (music && !(music.volume > 0 && music.volume <= 1)) err("music", `volume is 0..1 (0.06 sits well under a voice)`);
  if (music && !(music.duck >= 0 && music.duck <= 30)) err("music", `duck is dB (0 = never lower, 12 = default, 20 = strong)`);
  // cast: design.yaml people (+ library characters used directly by id)
  const cast = D.cast ?? {};
  const voiceOf = (who) => {
    const c = cast[who];
    if (!c || !c.voice) return null;
    const v = typeof c.voice === "string" ? { speaker: c.voice } : { ...c.voice };
    if (c.speed != null) v.speed = c.speed;
    return v;
  };
  const characterOf = (who) => cast[who]?.character ?? (getAsset(who, "character") ? who : null);

  const script = {
    title: String(raw.title ?? D.title ?? "Untitled"),
    format, width, height,
    fps: raw.fps ?? cfg("output.fps"),
    voice: { provider: "none", ...voice },
    language: raw.language ?? SP.language,                // a language version's script.yaml sets its own
    pace: raw.pace ?? cfg("output.pace"),
    gap: Number(raw.gap ?? cfg("timing.gap")),           // seconds of silence after each line (posts.config.yaml timing.gap)
    subtitles,
    music,
    render: String(raw.render ?? D.look?.render ?? cfg("render.look")),   // pretty | plain (3D render look)
    theme: { ...(D.look?.theme ?? {}), ...(raw.theme ?? {}) },
    pronounce: raw.pronounce ?? {},
    scenes: [],
  };
  if (!(script.gap >= 0 && script.gap <= 2)) err("top", `gap: seconds of silence after each line, 0..2 (got ${raw.gap})`);
  if (!raw.title && !D.title) warn("top", `no "title:" — using "Untitled"`);
  if (!Array.isArray(raw.scenes) || !raw.scenes.length) err("top", `"scenes:" must be a non-empty list`);

  const ids = new Set();
  (raw.scenes ?? []).forEach((rs, si) => {
    const types = Object.keys(rs ?? {}).filter((k) => SCENE_TYPES.includes(k));
    const label = `scene ${si + 1}`;
    if (types.length !== 1) {
      err(label, types.length ? `has several types (${types.join(", ")}) — use exactly one` :
        `needs a type key: one of ${SCENE_TYPES.join(", ")} (e.g. "- board: My title")${suggest(Object.keys(rs ?? {})[0] ?? "", SCENE_TYPES)}`);
      return;
    }
    const kind = types[0];
    unknown(label, rs, [...SCENE_TYPES, ...SCENE_KEYS]);
    const id = String(rs.id ?? `s${si + 1}`);
    if (ids.has(id)) err(label, `duplicate scene id "${id}"`);
    ids.add(id);
    const where = `scene ${si + 1} (${kind}${rs[kind] ? ` "${rs[kind]}"` : ""})`;
    const teacher = kind === "board" || kind === "presenter" || (kind === "media" && rs.actor != null);   // media + actor: = spot (picture + presenter in a corner)
    const isSet = kind === "set";
    // a teacher at a chalkboard is only for lesson-style videos; story/mix show charts, text and animations
    // on a full-screen slide (cut to it) or in the middle of a 3D place (show: … then hide:)
    if (kind === "board" && SP.style !== "lesson") warn(where, `board scenes are made for style: lesson (a teacher at a board); in this style it may look off — to show a chart / text / animation use a "- slide:" scene (a full-screen canvas: cut to it) or show: it in the 3D place (it appears in the middle of the screen; hide: it after)`);
    for (const k of ["enter", "exit"]) {
      if (isSet) continue;
      if (rs[k] != null && !SIDES.includes(String(rs[k]))) err(where, `${k} must be left | right | none`);
      if (rs[k] != null && !teacher) warn(where, `"${k}" only matters in board/presenter/set scenes`);
    }
    const isMedia = kind === "media";
    for (const k of ["cast", "lighting"]) if (rs[k] != null && !isSet) err(where, `"${k}" only works in set scenes`);
    if (rs.heading != null && !isSet && !isMedia) err(where, `"heading" only works in set and media scenes`);
    for (const k of ["fit", "from", "to", "volume", "loop", "zoom"]) if (rs[k] != null && !isMedia) err(where, `"${k}" only works in media scenes (- media: <id>)`);
    if (rs.end != null && rs.end !== "cut") err(where, `end: cut is the only value (the scene stops dead on its last beat: no tail)`);
    for (const k of ["props", "traffic"]) if (rs[k] != null && !isSet) err(where, `"${k}" only works in set scenes`);
    // set extras: props that can move (cars, a ball...) and looping traffic
    const sceneProps = {};
    if (isSet && rs.props != null) {
      if (typeof rs.props !== "object" || Array.isArray(rs.props)) err(where, `props: { car1: { asset: car, at: [-12, 1.5], rot: 0 } }`);
      else for (const [pid, pv] of Object.entries(rs.props)) {
        const v = typeof pv === "string" ? { asset: pv } : pv ?? {};
        const asset = String(v.asset ?? pid);
        if (!getAsset(asset, "prop")) err(where, `props.${pid}: no prop "${asset}" in the library${didYouMean(asset, "prop")}`);
        if (v.at != null && !(Array.isArray(v.at) && v.at.length >= 2)) err(where, `props.${pid}.at must be [x, y] (or [x, y, z])`);
        for (const k of Object.keys(v)) if (!["asset", "at", "rot", "color"].includes(k)) err(where, `props.${pid}: unknown key "${k}" (asset, at, rot, color)`);
        sceneProps[pid] = { id: pid, asset, at: (v.at ?? [0, 3]).map(Number), rot: Number(v.rot ?? 0), color: v.color ?? null };
      }
    }
    // set extras: what the set's screens (wall_screen...) show: spores (idle) | off | "#hex" glow | [bg, c1, c2] | a research id / picture / clip
    let screen = null;
    if (rs.screen != null) {
      if (!isSet) err(where, `"screen" only works in set scenes (board scenes already show the widget full-frame)`);
      const one = (w, v) => {
        if (Array.isArray(v)) return v.map(String);
        const s = String(v);
        if (["spores", "idle", "off"].includes(s) || /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)) return s;
        const m = resolveMedia(w, s);
        return m ? m.file : null;
      };
      const isMap = typeof rs.screen === "object" && !Array.isArray(rs.screen);
      screen = isMap ? Object.fromEntries(Object.entries(rs.screen).map(([k, v]) => [k, one(`${where} screen.${k}`, v)]))
        : { "*": one(`${where} screen`, rs.screen) };
    }
    let traffic = null;
    if (isSet && rs.traffic != null && rs.traffic !== false) {
      const t = rs.traffic === true || rs.traffic === "busy" ? {} : rs.traffic;
      if (typeof t !== "object") err(where, `traffic: true | busy | { lanes: [0.2, 3.2, 5.2], speed: 13, gap: 9, asset: car }`);
      else {
        for (const k of Object.keys(t)) if (!["lanes", "speed", "gap", "asset", "colors"].includes(k)) err(where, `traffic: unknown key "${k}" (lanes, speed, gap, asset, colors)`);
        const asset = String(t.asset ?? "car");
        if (!getAsset(asset, "prop")) err(where, `traffic.asset: no prop "${asset}"${didYouMean(asset, "prop")}`);
        traffic = { lanes: t.lanes ? asList(t.lanes).map(Number) : null, speed: Number(t.speed ?? 13), gap: Number(t.gap ?? 9), asset, colors: t.colors ?? null };
      }
    }
    let media = null;
    if (isMedia) {
      media = resolveMedia(where, rs.media, null, { from: rs.from, to: rs.to });
      if (media) {
        media.fit = String(rs.fit ?? "cover");
        if (!["cover", "contain"].includes(media.fit)) err(where, `fit must be cover (fill the frame, crop) | contain (whole picture, blurred bars)`);
        media.volume = Number(rs.volume ?? 0);
        if (!(media.volume >= 0 && media.volume <= 2)) err(where, `volume is 0 (silent, default) .. 1 (original level)`);
        if (media.volume > 0 && media.kind === "video" && !media.audio) warn(where, `volume: this video has no sound track`);
        media.loop = !!rs.loop;
        media.zoom = String(rs.zoom ?? (media.kind === "image" ? "in" : "none"));
        if (!["in", "out", "none"].includes(media.zoom)) err(where, `zoom must be in | out | none (slow Ken Burns move)`);
      }
    }
    if (rs.who != null && !teacher) err(where, `scene "who:" picks the presenter of a board/presenter scene; in set scenes use cast: and beat who:`);
    // ---- set scenes: the place + who is in it
    let setInfo = null, sceneCast = [];
    const spots = new Set();
    if (isSet) {
      const ref = String(rs.set ?? "");
      const setId = D.sets?.[ref]?.set ?? ref;
      if (!getAsset(setId, "set")) err(where, `set "${ref}" is not in design.yaml sets nor in the library${didYouMean(setId, "set")} — see: node posts.mjs lib --type set`);
      else {
        let sy = {};
        try { sy = loadAsset("set", setId).y; } catch (e) { err(where, e.message); }
        const lighting = rs.lighting ?? D.sets?.[ref]?.lighting ?? D.look?.lighting ?? sy.lighting ?? "day";
        setInfo = { id: setId, lighting: String(lighting), marks: sy.marks ?? {}, items: (sy.items ?? []).map((it) => ({ id: String(it.id ?? it.asset), at: it.at })) };
        Object.keys(setInfo.marks).forEach((m) => spots.add(m));
        setInfo.items.forEach((it) => spots.add(it.id));
      }
      const rc = rs.cast ?? Object.keys(cast).filter((c) => cast[c].character).slice(0, 2);
      const entries = Array.isArray(rc) ? rc.map((c) => [String(c), null]) : Object.entries(rc ?? {}).map(([c, m]) => [c, m]);
      if (!entries.length) err(where, `set scenes need cast: [ids] (people from design.yaml cast)`);
      const dm = defaultMarks(entries.length);
      const enters = rs.enter && typeof rs.enter === "object" ? rs.enter : {};
      entries.forEach(([c, m], i) => {
        const ch = characterOf(c);
        if (!ch) err(where, `cast "${c}" is not a person in design.yaml cast (with character:) nor a library character${suggest(c, Object.keys(cast))}`);
        const mark = m == null ? dm[i] : Array.isArray(m) ? m.map(Number) : String(m);
        if (typeof mark === "string" && !spots.has(mark)) err(where, `cast "${c}": mark "${mark}" — use one of ${[...spots].join(", ")} or [x, y]${suggest(mark, [...spots])}`);
        const en = enters[c] ?? "none";
        if (!SIDES.includes(String(en))) err(where, `enter.${c} must be left | right | none`);
        sceneCast.push({ id: c, character: ch, mark, enter: String(en) });
      });
      for (const c of Object.keys(enters)) if (!entries.some(([x]) => x === c)) err(where, `enter: "${c}" is not in this scene's cast`);
    }
    let sceneWho = null;
    if (teacher && rs.who != null) {
      sceneWho = String(rs.who);
      if (!characterOf(sceneWho)) err(where, `who: "${sceneWho}" is not a person in design.yaml cast nor a library character${suggest(sceneWho, Object.keys(cast))}`);
    }
    const setItemIds = () => (setInfo?.items ?? []).map((it) => it.id);
    if (rs.clock != null) {   // time shown by the clock props of this scene: clock: "11:58" (ticks on from there)
      if (!isSet) err(where, `"clock" only works in set scenes`);
      else if (!CLOCK_RE.test(String(rs.clock))) err(where, `clock: "${rs.clock}" — give a time "HH:MM" or "HH:MM:SS" (e.g. clock: "11:58")`);
    }
    const scene = {
      id, kind, index: si,
      heading: rs[kind] == null ? "" : String(rs[kind]),
      subtitle: rs.subtitle ?? "",
      enter: String(rs.enter ?? (teacher && kind !== "media" ? "right" : "none")),
      actor: kind === "media" && rs.actor != null ? (String(rs.actor) === "left" ? "left" : "right") : null,
      custom: rs.custom && typeof rs.custom === "object" ? rs.custom : null,   // motions: { name: {args} } (custom/motions/<name>/motion.py)
      motionFiles: motionFiles(where, rs.custom, err),
      exit: String(rs.exit ?? (kind === "presenter" ? "left" : "none")),
      seed: rs.seed ?? si,
      stage: rs.stage ?? {},
      who: sceneWho, character: sceneWho ? characterOf(sceneWho) : null,
      set: setInfo, cast: sceneCast, media, props: sceneProps, traffic, screen, end: rs.end ?? null, clock: rs.clock != null ? String(rs.clock) : null,
      beats: [],
    };
    if (isSet || isMedia) scene.heading = rs.heading ? String(rs.heading) : "";
    if (!Array.isArray(rs.beats) || !rs.beats.length) {
      if (kind === "title") rs.beats = [{ wait: 2.5 }];
      else if (isMedia) rs.beats = [{ wait: media?.len ? "clip" : 3 }];
      else err(where, `"beats:" must be a non-empty list`);
    }
    const itemIds = new Set();
    let autoN = 0;
    let lastWho = isSet ? sceneCast[0]?.id ?? null : sceneWho;
    (rs.beats ?? []).forEach((rb, bi) => {
      const bw = `${where}, beat ${bi + 1}`;
      if (typeof rb === "string") rb = { say: rb };          // "- Hello" = say
      if (!rb || typeof rb !== "object") return err(bw, "a beat must be a mapping (say:, show:, ...)");
      unknown(bw, rb, BEAT_KEYS);
      const b = { ...rb };
      if (b.say != null) b.say = String(b.say);
      if (b.caption != null) b.caption = String(b.caption);
      if (b.say && /\$/.test(b.say)) warn(bw, `"say" contains $math$ — a voice would read it raw. Put math in "caption:" and plain words in "say:"`);
      if (b.wait === "clip") {   // as long as the video clip (this media scene's, or the video shown in this beat)
        const shown = asList(rb.show).find((x) => x && typeof x === "object" && x.video != null);
        const len = isMedia && media?.kind === "video" ? media.len : shown ? resolveMedia(bw, shown.video, "video", shown)?.len : null;
        if (!len) err(bw, `wait: clip needs a video (a media scene with a video, or show: { video: ... } in this beat)`);
        b.wait = len ?? 0;
      }
      if (b.wait != null && !(Number(b.wait) >= 0)) err(bw, `wait must be seconds (number) or "clip"`);
      if (b.when != null) {
        b.when = String(b.when);
        if (!b.say) err(bw, `"when" needs a "say" line to find the word in`);
        else if (!b.say.toLowerCase().includes(b.when.toLowerCase())) err(bw, `when: "${b.when}" is not in the say line`);
      }
      // who speaks / acts in this beat
      if (b.who != null) {
        b.who = String(b.who);
        // set scenes: a design cast member who is not in the scene speaks as a voice-over (narrator), body-less
        if (isSet && !sceneCast.some((c) => c.id === b.who) && !cast[b.who]) err(bw, `who: "${b.who}" is not in this scene's cast (${sceneCast.map((c) => c.id).join(", ")}) nor in design.yaml cast${suggest(b.who, [...sceneCast.map((c) => c.id), ...Object.keys(cast)])}`);
        else if (!isSet && !cast[b.who]) err(bw, `who: "${b.who}" is not in design.yaml cast${suggest(b.who, Object.keys(cast))}`);
        lastWho = b.who;
      } else if (isSet) b.who = lastWho;
      else b.who = sceneWho;
      b.voice = b.who ? voiceOf(b.who) : null;
      if (b.do != null) {
        b.do = asList(b.do).map(String);
        for (const g of b.do) if (!GESTURES.includes(g)) err(bw, `do: "${g}" unknown — gestures: ${GESTURES.join(", ")}${suggest(g, GESTURES)}`);
        if (!teacher && !isSet) err(bw, `"do" needs a person (board/presenter/set scene)`);
        if (isSet && !sceneCast.some((c) => c.id === b.who)) err(bw, `do: "${b.who}" is a voice-over here (not in this scene's cast) — only people in the scene can gesture`);
      }
      if (isMedia && (b.camera != null || b.point != null || b.tap != null)) err(bw, `media scenes have no camera/pointing — use zoom: in|out on the scene`);
      if (b.walk != null) {
        if (!isSet) err(bw, `"walk" works in set scenes (people move around the place)`);
        const ws = typeof b.walk === "object" && !Array.isArray(b.walk) ? Object.entries(b.walk) : [[b.who, b.walk]];
        b.walk = ws.map(([w, to]) => {
          if (!sceneCast.some((c) => c.id === w)) err(bw, `walk: "${w}" is not in this scene's cast`);
          const t = Array.isArray(to) ? to.map(Number) : String(to);
          if (typeof t === "string" && !spots.has(t) && !sceneProps[t] && !sceneCast.some((c) => c.id === t))
            err(bw, `walk to "${t}" — use a mark/item of the set (${[...spots].join(", ")}), a cast id, or [x, y]${suggest(t, [...spots])}`);
          return { who: w, to: t };
        });
      }
      if (b.move != null) {   // props drive/slide: move: { car1: [2, 1.5] } or { car1: { to: [2, 1.5], in: 1.5 } }
        if (!isSet) err(bw, `"move" works in set scenes (props: ... in the scene)`);
        b.move = typeof b.move === "object" && !Array.isArray(b.move) ? Object.entries(b.move).map(([pid, v]) => {
          if (!sceneProps[pid]) err(bw, `move: "${pid}" is not in this scene's props (${Object.keys(sceneProps).join(", ") || "none — add props: to the scene"})`);
          const o = Array.isArray(v) ? { to: v } : v ?? {};
          if (!(Array.isArray(o.to) && o.to.length >= 2)) err(bw, `move.${pid}: give the target, [x, y] or { to: [x, y], in: seconds }`);
          return { id: pid, to: (o.to ?? [0, 0]).map(Number), in: o.in != null ? Number(o.in) : null };
        }) : (err(bw, `move: { car1: [2, 1.5] }`), []);
      }
      // an actor holds a prop (it follows the left hand) until drop: — hold: cup (the beat's who) | hold: { cup: ana } ; drop: cup | [cup, jar]
      if (b.hold != null || b.drop != null) {
        if (!isSet) err(bw, `"hold"/"drop" work in set scenes (props: ... in the scene)`);
        const hold = typeof b.hold === "string" ? { [b.hold]: b.who } : b.hold ?? {};
        b.hold = Object.entries(hold).map(([pid, who]) => {
          if (!sceneProps[pid]) err(bw, `hold: "${pid}" is not in this scene's props (${Object.keys(sceneProps).join(", ") || "none — add props: to the scene"})`);
          if (!who || !sceneCast.some((c) => c.id === who)) err(bw, `hold: ${pid} — who holds it? give the beat a who: or write hold: { ${pid}: <cast id> }`);
          return { id: pid, who: who ? String(who) : null };
        });
        b.drop = (Array.isArray(b.drop) ? b.drop : b.drop != null ? [b.drop] : []).map(String);
        for (const pid of b.drop) if (!sceneProps[pid]) err(bw, `drop: "${pid}" is not in this scene's props`);
      }
      if (b.explode != null) {   // shorthand for fx: { explosion: <at> }
        b.fx = [...asList(b.fx), { kind: "explosion", at: b.explode }];
        delete b.explode;
      }
      if (b.fx != null) {        // special effects: fx: sparks | [flash, sparks] | { sparks: carro_a } | { kind, at, color, sound }
        const list = [];
        for (const e of asList(b.fx)) {
          if (typeof e === "string") list.push({ kind: e });
          else if (e && typeof e === "object" && e.kind) list.push({ ...e });
          else if (e && typeof e === "object") {   // { sparks: carro_a, color: .., sound: .. } — color/sound apply to all
            const { color, sound, ...kinds } = e;
            for (const [k, at] of Object.entries(kinds)) list.push({ kind: k, at, color, sound });
          }
        }
        const SCREEN = ["center", "left", "right", "top", "bottom"];
        b.fx = list.map((e) => {
          const kind = String(e.kind);
          if (!FX[kind]) err(bw, `fx: "${kind}" — effects: ${Object.keys(FX).join(", ")}${suggest(kind, Object.keys(FX))}`);
          let at = e.at ?? null;
          if (Array.isArray(at)) at = at.map(Number);
          else if (at != null) {
            at = String(at);
            if (isSet && !sceneProps[at] && !spots.has(at) && !sceneCast.some((c) => c.id === at))
              err(bw, `fx ${kind} at "${at}" — use a prop id, a spot of the set, a cast id or [x, y]`);
            if (!isSet && !SCREEN.includes(at)) err(bw, `fx ${kind} at "${at}" — in ${kind} scenes use ${SCREEN.join(", ")} or [x, y] (0..1)`);
          }
          if (at == null) at = isSet ? (b.who && sceneCast.some((c) => c.id === b.who) ? b.who : sceneCast[0]?.id ?? [0, 1.5]) : "center";
          const sound = e.sound === false ? null : e.sound ? resolveSfx(bw, e.sound).src : sfxFile(SOUND[kind]);
          return { kind, at, color: e.color ? String(e.color) : null, sound: sound && fs.existsSync(sound) ? sound : null };
        });
      }
      if (b.bullet != null) {
        if (kind !== "presenter") err(bw, `"bullet" only works in presenter scenes (use show: {bullets: [...]} on boards)`);
        b.bullet = asList(b.bullet).map(String);
      }
      if (b.sfx != null) b.sfx = resolveSfx(bw, b.sfx);
      // items
      b.show = asList(b.show).map((it, k) => {
        const iw = `${bw}, show #${k + 1}`;
        if (typeof it === "string") it = { text: it };         // show: "Hello" = text
        if (!it || typeof it !== "object") return err(iw, "an item must be a mapping like {text: Hi}");
        // {id: <media id>, caption: …} with no widget = that picture / clip (AI often forgets "image:")
        if (!Object.keys(it).some((x) => WIDGETS[x]) && it.id != null && R.media[String(it.id)]) {
          const mk = R.media[String(it.id)].kind === "video" ? "video" : "image";
          it = { ...it, [mk]: String(it.id) };
        }
        // "heatmap: true" next to "matrix:" is the matrix's color option, not a second widget
        const wkeys = Object.keys(it).filter((x) => WIDGETS[x] && !(x === "heatmap" && typeof it[x] === "boolean" && it.matrix != null));
        if (wkeys.length !== 1) {
          return err(iw, wkeys.length ? `has several widgets (${wkeys.join(", ")})` :
            `needs a widget key: ${Object.keys(WIDGETS).join(", ")}${suggest(Object.keys(it).find((x) => !ITEM_KEYS.includes(x)) ?? "", Object.keys(WIDGETS))}`);
        }
        const widget = wkeys[0];
        unknown(iw, it, [widget, ...ITEM_KEYS, ...WIDGETS[widget].props]);
        const item = { id: String(it.id ?? `${widget}${++autoN}`), widget, place: it.place, point: it.point, props: {} };
        for (const [k, v] of Object.entries(it)) if (!ITEM_KEYS.includes(k) && k !== widget) item.props[k] = v;
        if (widget === "image" || widget === "video") {
          const m = resolveMedia(iw, it[widget], widget, { from: it.from, to: it.to });
          if (m) Object.assign(item.props, { src: m.src, from: m.from, to: m.to, len: m.len, credit: m.credit, aspect: m.width && m.height ? m.width / m.height : null });
          if (widget === "video") {
            item.props.volume = Number(it.volume ?? 0);
            if (!(item.props.volume >= 0 && item.props.volume <= 2)) err(iw, `volume is 0 (silent, default) .. 1 (original level)`);
          }
          if (it.zoom != null && !["in", "out", "none"].includes(String(it.zoom))) err(iw, `zoom must be in | out | none`);
        } else mainProp(item, it[widget], iw, err, resolveFile);
        if (!BUILTIN_WIDGETS[widget]) {   // a catalog / project widget: a prop that names a media id (research, catalog) also arrives as <key>_src
          for (const [k, v] of Object.entries(it)) {
            if (k === widget || ITEM_KEYS.includes(k) || typeof v !== "string" || !(R.media[v] || userMedia(v))) continue;
            const m = resolveMedia(`${iw}, ${k}`, v);
            if (m) item.props[`${k}_src`] = m.src;
          }
        }
        if (widget === "code") {
          const long = Math.max(...item.props.code.split(/\n/).map((l) => l.length));
          if (long > 48) warn(iw, `code line of ${long} characters will render small (code shrinks to fit; ~40 fit well in portrait) — break long lines`);
        }
        if (itemIds.has(item.id)) err(iw, `item id "${item.id}" already used in this scene`);
        itemIds.add(item.id);
        if (item.place != null && !(PLACES[item.place] || (Array.isArray(item.place) && item.place.length === 4)))
          err(iw, `place "${item.place}" unknown — use ${Object.keys(PLACES).join(", ")} or [x, y, w, h]${suggest(item.place, Object.keys(PLACES))}`);
        if (kind === "title") err(iw, `title scenes have no board — use a slide scene`);
        return item;
      }).filter(Boolean);
      b.change = asList(b.change).filter((c) => {
        if (!c || typeof c !== "object" || !c.id) return err(bw, `change needs an id: {id: myItem, ...new props}`), false;
        return true;
      });
      b.hide = asList(b.hide).map(String);
      // set scenes: point: <prop | set mark/item | cast id | [x, y, z]> — the beat's who points at it (arm + head)
      if (isSet && b.point != null && b.point !== false) {
        const t = Array.isArray(b.point) ? b.point.map(Number) : String(b.point);
        if (!sceneCast.some((c) => c.id === b.who)) err(bw, `point: who points? "${b.who ?? "nobody"}" is not in this scene's cast — give the beat a who: from the cast`);
        if (typeof t === "string" && !spots.has(t) && !sceneProps[t] && !sceneCast.some((c) => c.id === t))
          err(bw, `point at "${t}" — in a set scene point at a prop, a mark/item of the set (${[...spots].join(", ")}), a cast id, or [x, y, z]${suggest(t, [...spots, ...Object.keys(sceneProps), ...sceneCast.map((c) => c.id)])}`);
        if (t === b.who) err(bw, `point: "${t}" points at themselves — point at a prop, a mark or another actor`);
        b.aim = { who: b.who, at: t };
        delete b.point;
      }
      for (const k of ["point", "tap"]) {
        if (b[k] == null || b[k] === false) continue;
        if (!teacher) err(bw, isSet ? `"tap" needs the teacher at a board/card — in a set scene use point: <prop | mark | cast>` : `"${k}" needs the teacher at a board/card (board/presenter scene)`);
        b[k] = String(b[k]);
      }
      if (b.camera != null) b.camera = String(b.camera);
      scene.beats.push(b);
    });
    // reference checks (items may be referenced after they are shown)
    const known = new Set(), widgetOf = {};
    scene.beats.forEach((b, bi) => {
      const bw = `${where}, beat ${bi + 1}`;
      b.show.forEach((it) => { known.add(it.id); widgetOf[it.id] = it.widget; });
      // change: {id, <widget main key>?, ...props} -> {id, props} in canonical prop names
      b.change = b.change.map((c) => {
        const w = widgetOf[String(c.id)];
        const { id, ...rest } = c;
        if (!w) return { id: String(id), props: rest };
        const tmp = { widget: w, props: {} };
        for (const [k, v] of Object.entries(rest)) {
          if (k === w || (w === "matrix" && k === "heatmap" && Array.isArray(v))) mainProp(tmp, v, `${bw}, change`, err, resolveFile);
          else if (!WIDGETS[w].props.includes(k)) err(`${bw}, change "${id}"`, `unknown key "${k}" for ${w}${suggest(k, [w, ...WIDGETS[w].props])}`);
          else tmp.props[k] = v;
        }
        return { id: String(id), props: tmp.props };
      });
      const ref = (what, id) => {
        if (id === "card" && kind === "presenter") return;
        if (!known.has(id)) err(bw, `${what}: "${id}" is not an item shown so far in this scene${suggest(id, [...known])}`);
      };
      for (const it of b.show) if (it.widget === "arrow") (it.props.between ?? []).forEach((x) => ref("arrow", x));
      if (b.point && b.point !== "false") ref("point", b.point);
      if (b.tap) ref("tap", b.tap);
      b.change.forEach((c) => ref("change", String(c.id)));
      b.hide.filter((h) => h !== "all").forEach((h) => ref("hide", h));
      if (b.camera && !isSet && !CAMERA_WORDS.includes(b.camera) && !known.has(b.camera))
        err(bw, `camera: "${b.camera}" — use ${CAMERA_WORDS.join(" | ")} or the id of an item shown so far${suggest(b.camera, [...CAMERA_WORDS, ...known])}`);
      if (b.camera === "teacher" && !teacher) err(bw, `camera: teacher needs a board/presenter scene`);
      if (isSet && b.camera) {
        const [shot, target] = b.camera.split(/\s+/);
        if (!SHOTS.includes(shot)) err(bw, `camera: "${b.camera}" — in set scenes use ${SHOTS.join(" | ")} (+ a cast id: "close ana", "over beto")${suggest(shot, SHOTS)}`);
        else if (shot === "insert") {
          if (!target) err(bw, `camera: insert needs an object: "insert <set item id or prop id>" (e.g. insert wall_clock)`);
          else if (!spots.has(target) && !sceneProps[target]) err(bw, `camera: "${b.camera}" — "${target}" is not an item of the set nor a prop of this scene (${[...setItemIds(), ...Object.keys(sceneProps)].join(", ")})`);
        }
        else if (target && !sceneCast.some((c) => c.id === target)) err(bw, `camera: "${b.camera}" — "${target}" is not in this scene's cast${suggest(target, sceneCast.map((c) => c.id))}`);
        const spk = sceneCast.some((c) => c.id === b.who) ? b.who : null;
        if (!target && !spk && ["close", "medium", "over"].includes(shot)) err(bw, `camera: "${shot}" alone means the speaker, but "${b.who}" is a voice-over — name someone: "${shot} ${sceneCast[0]?.id ?? "<id>"}"`);
        b.shot = { shot, who: target ?? (["close", "medium", "over"].includes(shot) ? spk : null) };
      }
      if (b.clock != null) {   // a clock prop jumps to this time at this beat (when: a word): clock: "12:00"
        if (!isSet) err(bw, `"clock" works in set scenes (a clock prop in the place)`);
        if (!CLOCK_RE.test(String(b.clock))) err(bw, `clock: "${b.clock}" — give a time "HH:MM" or "HH:MM:SS" (e.g. clock: "12:00")`);
        b.clock = String(b.clock);
      }
    });
    script.scenes.push(scene);
  });

  if (errors.length) throw new ScriptError(`${errors.length} problem(s) in the script:\n  - ${errors.join("\n  - ")}`);
  return { script, warnings };
}

/** custom: { <motion>: {args} } → {name: motion.py path} (project custom first, then the pinned catalog version) */
function motionFiles(where, custom, err) {
  if (!custom) return null;
  if (typeof custom !== "object" || Array.isArray(custom)) { err(where, `custom: { <motion name>: { args } }`); return null; }
  const out = {};
  for (const name of Object.keys(custom)) {
    const r = catalogResolve("motion", name, { pin: true });
    if (!r) err(where, `custom: no motion "${name}" (projects/<p>/custom/motions/${name}/motion.py or the catalog)${suggest(name, catalogIds("motion"))}`);
    else out[name] = r.file;
  }
  return out;
}

/** map the widget's main value into canonical props */
function mainProp(item, v, where, err, resolveFile) {
  const p = item.props;
  switch (item.widget) {
    case "text": p.text = String(v); break;
    case "formula": p.formula = String(v); break;
    case "code": p.code = String(v).replace(/\n$/, ""); break;
    case "bullets": p.items = asList(v).map(String); break;
    case "stat": p.value = Number(v); if (Number.isNaN(p.value)) err(where, "stat needs a number"); break;
    case "tokens": p.tokens = Array.isArray(v) ? v.map(String) : String(v).split(/\s+/).filter(Boolean); break;
    case "flow": p.steps = asList(v).map(String); break;
    case "atoms": p.mode = String(v); if (!["dodge", "hit", "fusion"].includes(p.mode)) err(where, `atoms: dodge (they swerve, never touch) | hit (a fast pair fuses in the crowd) | fusion (one pair: bounces, then fuses)`); break;
    case "arrow":
      p.between = asList(v).map(String);
      if (p.between.length !== 2) err(where, "arrow needs two item ids: arrow: [fromId, toId]");
      break;
    case "bar": case "line":
      if (Array.isArray(v)) p.values = v.map(Number);
      else if (v && typeof v === "object") { p.labels = Object.keys(v); p.values = Object.values(v).map(Number); }
      else err(where, `${item.widget} needs data: {Mon: 3, Tue: 5} or [3, 5] with labels: [...]`);
      break;
    case "matrix": case "heatmap":
      if (!Array.isArray(v) || !v.every(Array.isArray)) { err(where, `${item.widget} needs rows of values: [[1, 2], [3, 4]]`); break; }
      p.values = v;
      if (item.widget === "heatmap") { item.widget = "matrix"; p.heatmap = p.heatmap ?? true; }
      break;
    default: p.value = v;   // catalog / project widgets: props.value
  }
}
