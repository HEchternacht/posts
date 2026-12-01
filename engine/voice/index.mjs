// voice/index.mjs — turns every `say` line into {duration, words, file?}. Cached per line in build/audio/.
//
// A provider is a module in this folder exporting:
//   export default { name, ext, async synth(jobs, cfg) }   jobs = [{text, out}]  (out = absolute path to write)
//   -> returns [{duration (s), words?: [{text, start, end}] (s)}]  one per job, same order
// cfg = the script's `voice:` mapping + {language}. "none" writes no audio and estimates timing.
// Add a real TTS (ElevenLabs, OpenAI, Piper...) by copying TEMPLATE.mjs -> <name>.mjs and setting
// `voice: <name>` (or `voice: {provider: <name>, ...options}`) in the script.
import { cfg as conf } from "../core/config.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WORDS_PER_SEC = conf("tts.words_per_sec");

/** speakable text: pronunciation dictionary applied, $math$ reduced to its letters */
export function spoken(text, pronounce = {}) {
  let t = text.replace(/\$([^$]*)\$/g, (_, m) => m.replace(/[\\{}^_]/g, " "));
  for (const [k, v] of Object.entries(pronounce)) {
    t = t.replace(new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), v);
  }
  return t.replace(/\s+/g, " ").trim();
}

/** timing guess for a line (used by "none") */
export function estimate(text, pace = 1) {
  const words = text.split(/\s+/).filter(Boolean);
  const commas = (text.match(/[,;:—–]\s/g) || []).length;
  const stops = (text.match(/[.!?](\s|$)/g) || []).length;
  const duration = Math.max(0.6, words.length / (WORDS_PER_SEC * pace) + commas * 0.12 + stops * 0.22);
  return { duration, words: spreadWords(words, duration) };
}

/** spread words over [0, duration] weighted by length, with pauses after punctuation */
export function spreadWords(words, duration) {
  const wt = words.map((w) => w.replace(/\$[^$]*\$/g, "xxxx").length + 2);
  const pause = words.map((w) => (/[.!?]$/.test(w) ? 5 : /[,;:]$/.test(w) ? 2.5 : 0));
  const total = wt.reduce((a, b) => a + b, 0) + pause.slice(0, -1).reduce((a, b) => a + b, 0) || 1;
  let t = 0;
  return words.map((text, i) => {
    const start = (t / total) * duration;
    t += wt[i];
    const end = (t / total) * duration;
    t += i < words.length - 1 ? pause[i] : 0;
    return { text, start, end };
  });
}

/** config values a provider reads besides the line's cfg: part of the cache key (a change re-synthesizes) */
const synthSettings = (name) => name === "phonon" ? [conf("tts.phonon_temperature"), conf("tts.phonon_quant")] : name === "gradium" ? [conf("tts.gradium_model")] : [];

export const providers = () => fs.readdirSync(HERE).filter((f) => f.endsWith(".mjs") && !["index.mjs", "TEMPLATE.mjs"].includes(f)).map((f) => f.slice(0, -4));

/** lines = [{text, pace, voice?}] -> [{duration, words, file?}] same order. `voice` (per line, e.g. a cast member's
 *  speaker) overrides the default cfg; lines are batched per distinct voice. */
export async function voiceLines(lines, cfg, audioDir) {
  const results = new Array(lines.length);
  const groups = new Map();
  lines.forEach((l, i) => {
    const c = { ...cfg, ...(l.voice ?? {}) };
    const k = JSON.stringify(c);
    if (!groups.has(k)) groups.set(k, { cfg: c, items: [] });
    groups.get(k).items.push(i);
  });
  fs.mkdirSync(audioDir, { recursive: true });
  for (const { cfg: c, items } of groups.values()) {
    let name = process.env.POSTS_TTS || (c.provider ?? "none");     // POSTS_TTS=none: estimated timing, no audio (tests, quick checks)
    // posts.config.yaml tts.provider decides local (phonon) vs cloud (gradium) for every neural voice;
    // custom .safetensors voices exist only locally, so they stay on phonon
    const custom = c.speaker && (/\.safetensors$/i.test(c.speaker) || !!(await import("./phonon.mjs")).voiceFile(c.speaker));
    if (name === "phonon" && conf("tts.provider") === "gradium" && !custom) name = "gradium";
    const file = path.join(HERE, `${name}.mjs`);
    if (!fs.existsSync(file)) throw new Error(`voice provider "${name}" not found — available: ${providers().join(", ")} (add one: engine/voice/TEMPLATE.mjs)`);
    if (name === "none" && !process.env.POSTS_TTS) console.log(`warning: voice provider "none": ${items.length} line(s) get NO audio (silent, estimated timing). Real voices: remove voice: none from script.yaml / design.yaml (tts.provider = ${conf("tts.provider")})`);
    if (name === "none") { for (const i of items) results[i] = estimate(lines[i].text, lines[i].pace); continue; }
    const provider = (await import(pathToFileURL(file).href)).default;
    const todo = [];
    for (const i of items) {
      const l = lines[i];
      const key = crypto.createHash("sha1").update(JSON.stringify([name, c, l.text, synthSettings(name)])).digest("hex").slice(0, 16);
      const meta = path.join(audioDir, `${key}.json`);
      if (fs.existsSync(meta)) { results[i] = JSON.parse(fs.readFileSync(meta, "utf8")); continue; }
      todo.push({ i, meta, job: { text: l.text, out: path.join(audioDir, `${key}.${provider.ext ?? "wav"}`) } });
    }
    if (!todo.length) continue;
    console.log(`voice: synthesizing ${todo.length} line(s) with "${name}"${c.speaker ? ` (${c.speaker})` : ""}...`);
    const out = await provider.synth(todo.map((t) => t.job), c);
    todo.forEach((t, k) => {
      const r = { ...out[k], file: path.basename(t.job.out) };
      if (!r.words) r.words = spreadWords(t.job.text.split(/\s+/).filter(Boolean), r.duration);
      fs.writeFileSync(t.meta, JSON.stringify(r));
      results[t.i] = r;
    });
  }
  return results;
}

/** duration of a PCM .wav file in seconds */
export function wavDuration(file) {
  const b = fs.readFileSync(file);
  let off = 12, byteRate = 0;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === "fmt ") byteRate = b.readUInt32LE(off + 16);
    if (id === "data") return size / byteRate;
    off += 8 + size + (size % 2);
  }
  throw new Error(`bad wav: ${file}`);
}

// ---------------------------------------------------------------- mouth (lip flap) curves
/** read a PCM16 / float32 .wav -> {rate, samples: Float32Array (first channel)} */
export function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12, fmt = 1, ch = 1, rate = 22050, bits = 16;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === "fmt ") { fmt = b.readUInt16LE(off + 8); ch = b.readUInt16LE(off + 10); rate = b.readUInt32LE(off + 12); bits = b.readUInt16LE(off + 22); }
    if (id === "data") {
      const step = (bits / 8) * ch, n = Math.floor(Math.min(size, b.length - off - 8) / step);
      const s = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const p = off + 8 + i * step;
        s[i] = fmt === 3 ? b.readFloatLE(p) : bits === 16 ? b.readInt16LE(p) / 32768 : bits === 32 ? b.readInt32LE(p) / 2147483648 : (b[p] - 128) / 128;
      }
      return { rate, samples: s };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error(`bad wav: ${file}`);
}

/** cartoon mouth: snap to 0 / 0.55 / 1 (South Park style), at least 2 frames per shape */
function snap(raw) {
  const q = raw.map((v) => (v < 0.18 ? 0 : v < 0.55 ? 0.55 : 1));
  for (let i = 1; i < q.length - 1; i++) if (q[i] !== q[i - 1] && q[i] !== q[i + 1]) q[i] = q[i - 1];   // no 1-frame flickers
  // long open stretches -> flap rhythm (~7 shapes/s): open, open, half, closed, ...
  for (let i = 0, run = 0; i < q.length; i++) {
    run = q[i] > 0 ? run + 1 : 0;
    if (run > 3) { const k = (run - 4) % 4; if (k === 0) q[i] = 0.55; else if (k === 1) q[i] = 0; }
  }
  return q;
}

/** per-frame mouth openness for a line: from the audio loudness if there is a wav, else from the syllables */
export function mouthCurve(result, fps, audioDir) {
  const frames = Math.max(1, Math.round(result.duration * fps));
  if (result.file && /\.wav$/i.test(result.file)) {
    const { rate, samples } = readWav(path.join(audioDir, result.file));
    const win = rate / fps;
    const rms = Array.from({ length: frames }, (_, f) => {
      let a = 0, n = 0;
      for (let i = Math.floor(f * win); i < Math.min(samples.length, Math.floor((f + 1) * win)); i++) { a += samples[i] * samples[i]; n++; }
      return Math.sqrt(a / Math.max(n, 1));
    });
    const ref = [...rms].sort((x, y) => x - y)[Math.floor(rms.length * 0.9)] || 1;
    // open on loudness, but close briefly every few frames so long vowels still "flap"
    return snap(rms.map((v) => Math.min(1, v / ref)));
  }
  const raw = new Array(frames).fill(0);
  const V = /[aeiouyáàâãéêíóôõúü]+/gi;
  for (const w of result.words ?? []) {
    const syl = Math.max(1, (w.text.match(V) || []).length);
    const a = Math.round(w.start * fps), z = Math.max(a + 2, Math.round(w.end * fps));
    const per = (z - a) / syl;
    for (let k = 0; k < syl; k++) {
      const s = Math.round(a + k * per), m = Math.round(a + (k + 0.65) * per);
      for (let f = s; f < m && f < frames; f++) raw[f] = k % 2 ? 0.6 : 1;
    }
  }
  return snap(raw);
}

/** seconds of actual speech in a wav (trailing silence cut) — used for timing so beats don't drag */
export function speechLength(file) {
  const { rate, samples } = readWav(file);
  const win = Math.round(rate * 0.02);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  for (let i = samples.length - win; i > 0; i -= win) {
    let a = 0;
    for (let j = i; j < i + win; j++) a = Math.max(a, Math.abs(samples[j]));
    if (a > peak * 0.06) return Math.min(samples.length, i + win * 4) / rate;
  }
  return samples.length / rate;
}
