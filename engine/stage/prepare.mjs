// prepare.mjs — a project folder → voiced, compiled timeline (+ Blender plans), and what `check` refuses.
// Every render command (check, scenes, still, sheet, take, final) starts here.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cfg, changed } from "../core/config.mjs";
import { ScriptError, loadScript } from "./script.mjs";
import { compile } from "./timeline.mjs";
import { mouthCurve, speechLength, spoken, voiceLines } from "../voice/index.mjs";
import { loadResearch } from "../media/research.mjs";
import { bin } from "../media/research.mjs";
import { projectOf } from "../pipeline/spec.mjs";

/** a project handle: {name, dir, file, build, out, spec, mode}. dir = projects/<p>, a language version, or any folder with a script.yaml */
export function handle(dir) {
  const p = projectOf(dir);
  const h = { name: path.basename(dir), dir, file: path.join(dir, "script.yaml"), build: path.join(dir, "build"), out: path.join(dir, "out"), spec: p.spec, mode: p.mode };
  fs.mkdirSync(h.build, { recursive: true });
  fs.mkdirSync(h.out, { recursive: true });
  return h;
}

// voice-only fixes, never in the subtitles: { words: { word: "sounds like" }, lines: { "<say>": { as?: "how to say it", redo?: n } } }
// kept out of script.yaml so fixing a sound does not mark the script as changed
export const loadVoiceFix = (dir) => { try { const j = JSON.parse(fs.readFileSync(path.join(dir, "voicefix.json"), "utf8")); return { words: j.words ?? {}, lines: j.lines ?? {} }; } catch { return { words: {}, lines: {} }; } };
export const saveVoiceFix = (dir, v) => fs.writeFileSync(path.join(dir, "voicefix.json"), JSON.stringify(v, null, 2));

export function ffmpeg(args) {
  const r = spawnSync(bin("ffmpeg"), args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg failed (exit ${r.status}): ${(r.stderr || r.error?.message || "").slice(-1500)}\n  args: ${args.join(" ")}`);
}

/** voice + compile. overrides = {sceneId: {seed, voiceSeed}} (takes) */
export async function prepare(p, { overrides = {}, quiet = false, fps = null } = {}) {
  if (!fs.existsSync(p.file)) throw new ScriptError(`no script.yaml yet in ${p.dir}`);
  const { script, warnings } = loadScript(p.file);
  if (fps) script.fps = fps;     // drafts: a lower frame rate (render.draft_fps), everything else the same
  const lines = [], fixes = loadVoiceFix(p.dir);
  for (const s of script.scenes) {
    const ov = overrides[s.id];
    if (ov?.seed != null) s.seed = ov.seed;
    s.beats.forEach((b, bi) => {
      if (!b.say) return;
      const fx = fixes.lines[b.say] ?? {};      // "say it as" respelling (audio only) and "again" = another take of the line
      let voice = ov?.voiceSeed != null ? { ...(b.voice ?? {}), seed: ov.voiceSeed } : b.voice;
      if (fx.redo) voice = { ...(voice ?? {}), seed: (voice?.seed ?? 0) + 7919 * fx.redo };
      lines.push({ key: `${s.index}:${bi}`, scene: s.id, who: b.who, text: spoken(fx.as || b.say, { ...script.pronounce, ...fixes.words }), say: b.say, as: fx.as ?? null, redo: fx.redo ?? 0, pace: script.pace, voice });
    });
  }
  const audioDir = path.join(p.build, "audio");
  const res = await voiceLines(lines, { ...script.voice, language: script.language }, audioDir);
  // a language version with timing "fit": every line lasts exactly as long as in the source language
  const fitF = path.join(p.dir, "fit.json");
  const fit = fs.existsSync(fitF) ? JSON.parse(fs.readFileSync(fitF, "utf8")) : null;
  const maxTempo = cfg("output.fit_max_tempo");
  const speech = new Map(lines.map((l, i) => {
    const r = { ...res[i] };
    if (r.file && /\.wav$/i.test(r.file)) {           // time beats by the speech, not the clip's silent tail
      const len = speechLength(path.join(audioDir, r.file));
      if (len < r.duration) { const k = len / r.duration; r.duration = len; r.words = r.words?.map((w) => ({ ...w, start: w.start * k, end: w.end * k })); }
    }
    const target = fit?.[l.key];
    if (target && r.file) {
      if (r.duration > target * 1.02) {             // too long: speed it up (beyond fit_max_tempo it is cut with a fade)
        const k = r.duration / target, tempo = Math.min(k, maxTempo);
        const out = r.file.replace(/\.\w+$/, `.fit${target}.wav`);
        if (!fs.existsSync(path.join(audioDir, out))) ffmpeg(["-y", "-loglevel", "error", "-i", path.join(audioDir, r.file), "-filter:a",
          `atempo=${tempo.toFixed(4)},atrim=0:${target},afade=t=out:st=${Math.max(0, target - 0.08)}:d=0.08`, path.join(audioDir, out)]);
        if (k > maxTempo && !quiet) console.log(`warning: fit: line ${l.key} is ${Math.round((k - 1) * 100)}% longer than the source — cut at ${target}s (shorten it in the source, or use timing: own)`);
        r.file = out;
        r.words = r.words?.map((w) => ({ ...w, start: Math.min(w.start / tempo, target), end: Math.min(w.end / tempo, target) }));
      }
      r.duration = target;                            // shorter: silence fills the rest
    }
    return [l.key, { ...r, mouth: mouthCurve(r, script.fps, audioDir) }];
  }));
  if (!Object.keys(overrides).length)
    fs.writeFileSync(path.join(p.build, "voice.json"), JSON.stringify(lines.map((l, i) => ({ ...l, file: res[i].file, duration: res[i].duration })), null, 1));
  const c = compile(script, speech);
  for (const [abs, r] of c.assets) {
    fs.mkdirSync(path.dirname(path.join(p.build, r)), { recursive: true });
    fs.copyFileSync(abs, path.join(p.build, r));
  }
  if (!quiet) for (const w of [...warnings, ...c.warnings]) console.log(`warning: ${w}`);
  return { script, lines, res, ...c };
}

/** the downloaded pictures / clips (research.yaml media:) that script.yaml and design.yaml never show. Not an error: a reminder. */
export function unusedMedia(p) {
  const R = loadResearch(p.dir);
  const text = ["script.yaml", "design.yaml"].map((f) => (fs.existsSync(path.join(p.dir, f)) ? fs.readFileSync(path.join(p.dir, f), "utf8") : "")).join("\n");
  // a media id counts as shown when it is the VALUE of any key (image:, video:, media:, photo:, logo:, inset:, screen:, poster:, {id: x} …) or a list item
  const shown = (id) => new RegExp(`(?:[:\\[,]|^\\s*-)\\s*["']?${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']?\\s*(?=[,}\\]#\\r\\n]|$)`, "m").test(text);
  return Object.entries(R.media).filter(([id, m]) => /\.(png|jpe?g|webp|gif|mp4|webm|mov|mkv)$/i.test(String(m.file)) && !shown(id)).map(([id]) => id);
}
export const unusedNote = (p, ids) => `downloaded but not shown: ${ids.join(", ")}. If you chose not to use them, that is fine (tidy up: node posts.mjs media drop ${p.name} <id>). If you forgot them, here is the reminder: show each only where it matches what is said (show: { image: <id> } in a beat, or a "- media: <id>" scene). Never put a picture on a line it has nothing to do with.`;

/** what a viewer may miss, and the VIDEO SPEC length: reminders (check prints them, never fails on them — the director decides). */
export const BLANK_MAX_S = 3;
const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** spoken lines that are not the story's words (script.md / shots.md): they were cut or rewritten after the story — warn, never fail */
export function lineNotes(p, lines) {
  const story = ["script.md", "shots.md"].map((f) => path.join(p.dir, f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  if (!story) return [];
  const all = ` ${norm(story)} `, quoted = [...story.matchAll(/["“]([^"”\n]{3,})["”]/g)].map((m) => m[1]), qn = new Set(quoted.map(norm));
  const words = (s) => new Set(norm(s).split(" "));
  const texts = lines.map((l) => l.text), out = [];
  texts.forEach((t, i) => {
    const n = norm(t);
    if (!n || qn.has(n)) return;     // the story's line, word for word
    if ([[texts[i - 1], t], [t, texts[i + 1]], [texts[i - 1], t, texts[i + 1]]].some((g) => g.every(Boolean) && qn.has(norm(g.join(" "))))) return;     // one story line split over beats
    const w = words(t), [near, share] = quoted.map((q) => [q, [...words(q)].filter((x) => w.has(x)).length / Math.max(w.size, words(q).size)]).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!(share >= 0.5) && all.includes(` ${n} `)) return;     // said in the story's prose, not a cut quote
    out.push(`line "${t}" is not the story's words${share >= 0.5 ? ` (script.md / shots.md: "${near}")` : ""} — keep the story's lines word for word; to fit the length change pauses (gap:), walk-ins or a whole beat, never the words. Fine only if the human asked for this wording.`);
  });
  return [...new Set(out)];
}

export function screenNotes(p, tl) {
  const out = [];
  for (const s of tl.scenes.filter((x) => x.kind === "set")) {   // a 3D place with no picture / fact / chart on screen = an empty wall
    const on = s.items.map((i) => [i.from, i.to ?? s.frames]).sort((a, b) => a[0] - b[0]);
    let t = 0, gap = [0, 0];
    for (const [a, b] of [...on, [s.frames, s.frames]]) { if (a - t > gap[1] - gap[0]) gap = [t, a]; t = Math.max(t, b); }
    const len = (gap[1] - gap[0]) / tl.fps;
    if (len > BLANK_MAX_S) out.push(`scene "${s.id}": ${len.toFixed(1)} s (from ${(gap[0] / tl.fps).toFixed(1)} s) with nothing on screen but the set — fine if the moment is meant to breathe; otherwise show something there (a research image, a fact or number card, a chart: show: in a beat)`);
  }
  const secs = tl.frames / tl.fps, { min_seconds: lo, max_seconds: hi } = p.spec;
  if (secs < lo || secs > hi) out.push(`length ${secs.toFixed(1)} s is outside the VIDEO SPEC ${lo}–${hi} s — anywhere inside is fine: ${secs < lo ? "add a real beat or scene (a gag, a reaction, a picture moment), never filler" : "shorten pauses (gap:) or drop a whole beat/scene, never cut words mid-line"} (node posts.mjs scenes <project> shows each scene's seconds)`);
  return out;
}

/** subtitles over a 3D place: look at the plate under each cue and pick the text tone that reads there. Sets cue.tone. */
export function subtitleTones(p, tl) {
  if (tl.subtitles.style === "plain") return;   // plain has its own dark box
  const portrait = tl.height > tl.width, top = portrait ? 0.79 : 0.84, band = portrait ? 0.13 : 0.12;
  for (const cue of tl.subtitles.cues) {
    const s = tl.scenes.find((x) => cue.from >= x.from && cue.from < x.from + x.frames);
    if (s?.kind !== "set" || !s.plate) continue;
    const at = new Set([cue.from, (cue.from + cue.to) >> 1, cue.to - 1].map((f) => Math.min(Math.max(f - s.from, 0), s.plate.frames - 1) + 1));
    let bright = 0, n = 0;
    for (const f of at) {
      const file = path.join(p.build, s.plate.dir, `${String(f).padStart(4, "0")}.png`);
      if (!fs.existsSync(file)) continue;
      const r = spawnSync(bin("ffmpeg"), ["-loglevel", "error", "-i", file, "-vf",
        `crop=iw*0.88:ih*${band}:iw*0.06:ih*${top},scale=12:3:flags=area,format=gray`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 20 });
      if (r.status !== 0 || !r.stdout?.length) continue;
      for (const v of r.stdout) { n++; if (v > 165) bright++; }
    }
    if (n) cue.tone = bright / n >= 0.25 ? "dark" : "light";   // a quarter of the band bright = white text would get lost
  }
}

/** heavy renders write hundreds of MB: stop early with a clear message instead of a Blender crash */
export function diskCheck(p, needGB = cfg("render.min_free_gb")) {
  const st = fs.statfsSync(p.dir);
  const free = (st.bavail * st.bsize) / 1e9;
  if (free < needGB) throw new ScriptError(`only ${free.toFixed(1)} GB free on the disk (need ~${needGB} GB to render). Free space, or drop render caches: node posts.mjs clean <project>`);
}

export const sceneRange = (tl, id) => {
  if (!id) return null;
  const s = tl.scenes.find((x) => x.id === id);
  if (!s) throw new ScriptError(`no scene "${id}" — scenes: ${tl.scenes.map((x) => x.id).join(", ")}`);
  return [s.from, s.from + s.frames - 1];
};

/** what makes a scene's take outdated: its compiled timeline + Blender plan + voice files + music + the sfx it plays (v1 missed sfx) */
export const sceneHash = (c, id) => {
  const s = c.timeline.scenes.find((x) => x.id === id);
  const inScene = (a) => a.from >= s.from && a.from < s.from + s.frames;
  const audio = c.timeline.audio.filter(inScene).map((a) => a.src);
  const sfx = c.timeline.sfx.filter(inScene).map((a) => [a.src, a.from - s.from, a.volume]);
  const cues = c.timeline.subtitles.cues.filter((q) => q.from >= s.from && q.from < s.from + s.frames).map((q) => q.color);
  const { plate, geo, from, board, ...rest } = s;   // plate/geo/board come from the render, not the script
  const tweaks = [changed("audio"), changed("render")].filter(Boolean);   // non-default mix/render settings → new takes
  return crypto.createHash("sha1").update(JSON.stringify([rest, c.plans[id] ?? null, audio, sfx, cues, c.timeline.theme, c.timeline.subtitles.style, c.timeline.music ?? null, ...(tweaks.length ? [tweaks] : [])])).digest("hex").slice(0, 12);
};

const fmt = (f, fps) => `${(f / fps).toFixed(1).padStart(5)}s`;
export function printTimeline(tl, log = console.log) {
  for (const s of tl.scenes) {
    log(`\n[${s.id}] ${s.kind}${s.heading ? ` "${s.heading}"` : ""}  ${fmt(s.from, tl.fps)} +${(s.frames / tl.fps).toFixed(1)}s`);
    s.beats.forEach((b, i) => {
      const acts = s.items.filter((it) => it.from === b.act).map((it) => `+${it.id}`);
      log(`  ${String(i + 1).padStart(2)} ${fmt(s.from + b.from, tl.fps)}  ${b.who ? `${b.who}: ` : ""}${b.say ? `"${b.say.length > 70 ? b.say.slice(0, 67) + "..." : b.say}"` : "(silent)"} ${acts.join(" ")}`);
    });
  }
  const total = tl.frames / tl.fps, rest = Math.max(0, total - (tl.speech ?? 0));
  log(`\ntotal ${total.toFixed(1)}s = speech ${(tl.speech ?? 0).toFixed(1)}s + ${rest.toFixed(1)}s pauses / walk-ins / waits / scene ends, ${tl.scenes.length} scenes, ${tl.subtitles.cues.length} subtitle cues, ${tl.audio.length} voice clips`
    + (tl.audio.length ? "" : " (speech ESTIMATED from the text — voice it for the real length)"));
  if (rest > total * 0.3) log(`  shorter without cutting words: gap: 0.1 at the top of script.yaml (pause after each line), enter: none (no walk-in), smaller wait:`);
}
