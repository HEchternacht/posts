// translate.mjs — the language versions of a project: projects/<name>/lang/<code>/ (a full, normal project folder:
// translated script.yaml + design.yaml (voices mapped to the language) + research.yaml pointing at ../../media).
// Only human-readable strings go to the AI (as JSON, ids/files/colors/enums never leave), so the structure can't break.
// Idempotent: a version is rebuilt only when the source strings, the language or the timing change (translation.json).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { askText, parseModel, subModel } from "../agents/claude.mjs";
import { cfg, rulesFor } from "../core/config.mjs";
import { DEFAULT_LANGS, LANGS, TIMINGS, mapVoice } from "./langs.mjs";
import { customVoices } from "../voice/phonon.mjs";
import { speechLength } from "../voice/index.mjs";

// keys whose string values are ids, enums, files or code — never translated
const KEEP = new Set(["id", "who", "cast", "set", "media", "image", "video", "file", "fx", "sfx", "camera", "do", "walk", "move", "at", "color",
  "place", "kind", "atoms", "avc", "explode", "hide", "point", "tap", "change", "enter", "exit", "stage", "lighting", "end", "seed", "fit", "from", "to",
  "zoom", "loop", "volume", "when", "traffic", "props", "voice", "pronounce", "theme", "music", "format", "fps", "pace", "subtitles", "language",
  "code", "formula", "math", "latex", "tex", "src", "url", "source", "type", "style", "font", "speaker", "provider", "character", "render", "languages", "timing"]);
const isText = (v) => typeof v === "string" && /\p{L}/u.test(v) && !/^[a-z0-9_.\-#/]+$/.test(v.trim());

/** every translatable string of a parsed YAML value: [[path, text]] */
function strings(v, at = [], out = []) {
  if (Array.isArray(v)) v.forEach((x, i) => strings(x, [...at, i], out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (!KEEP.has(k)) strings(x, [...at, k], out); }
  else if (isText(v)) out.push([at, v]);
  return out;
}
const setIn = (o, at, v) => { let x = o; for (const k of at.slice(0, -1)) x = x[k]; x[at.at(-1)] = v; };
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);
const readY = (f) => (fs.existsSync(f) ? YAML.parse(fs.readFileSync(f, "utf8")) ?? {} : {});

/** design.yaml languages + timing (with defaults), and the source language */
export function langPlan(dir) {
  const d = readY(path.join(dir, "design.yaml")), s = readY(path.join(dir, "script.yaml"));
  const source = String(s.language ?? d.language ?? "pt").slice(0, 2);
  // Settings (output.languages) is the master list; a design.yaml languages: can only narrow it, never add
  const allowed = (cfg("output.languages") ?? DEFAULT_LANGS).map((l) => String(l).slice(0, 2));
  const langs = d.languages ? d.languages.map((l) => String(l).slice(0, 2)).filter((l) => allowed.includes(l)) : allowed;
  const timing = d.timing ?? cfg("output.timing");
  if (!TIMINGS.includes(timing)) throw new Error(`design.yaml timing must be ${TIMINGS.join(" or ")} (got "${timing}")`);
  for (const l of langs) if (!LANGS[l]) throw new Error(`design.yaml languages: "${l}" is not supported — use ${Object.keys(LANGS).join(", ")}`);
  return { source, targets: langs.filter((l) => l !== source), timing };
}
export const versionDir = (dir, lang) => path.join(dir, "lang", lang);
export const versionScript = (dir, lang) => path.join(versionDir(dir, lang), "script.yaml");

const PROMPT = (from, to, title, items, fit) => `Translate the strings of a short explainer video from ${LANGS[from]} to ${LANGS[to]}.
Video: "${title}". These are spoken lines (say), on-screen titles, captions and labels.
Rules: natural, spoken ${LANGS[to]} for a general audience; keep names, numbers and the tone; numbers written in words stay in words;
keep every key; translate ONLY the values.${fit ? ` Spoken lines must take about the same time to say as the original (similar length) — rephrase shorter if needed.` : ""}${rulesFor("translate")}
Reply with ONLY the JSON object, no markdown.

${JSON.stringify(Object.fromEntries(items.map(([, t], i) => [`s${i}`, t])), null, 1)}`;

function parseReply(txt, n) {
  const m = String(txt).match(/\{[\s\S]*\}/);
  if (!m) throw new Error("the AI reply has no JSON");
  const o = JSON.parse(m[0]);
  const miss = Array.from({ length: n }, (_, i) => `s${i}`).filter((k) => typeof o[k] !== "string" || !o[k].trim());
  if (miss.length) throw new Error(`the AI reply misses ${miss.slice(0, 5).join(", ")}${miss.length > 5 ? "…" : ""}`);
  return o;
}

/**
 * Build/refresh every language version of project dir. Needs the source voice (build/voice.json) for timing "fit".
 * @returns {Promise<{lang, dir, rebuilt}[]>}
 */
export async function makeVersions(dir, { log = (s) => process.stdout.write(s), model } = {}) {
  const { source, targets, timing } = langPlan(dir);
  const script = readY(path.join(dir, "script.yaml")), design = readY(path.join(dir, "design.yaml")), research = readY(path.join(dir, "research.yaml"));
  const items = [
    ...strings(script).map(([at, t]) => [["script", ...at], t]),
    ...(isText(design.title) ? [[["design", "title"], design.title]] : []),
    ...Object.entries(research.media ?? {}).flatMap(([id, m]) => (isText(m.credit) ? [[["research", "media", id, "credit"], m.credit]] : [])),
  ];
  const custom = customVoices();
  const out = [];
  for (const lang of targets) {
    const vdir = versionDir(dir, lang);
    const rules = rulesFor("translate");      // new translation rules → translate again
    const hash = sha(JSON.stringify([items, lang, timing, design.voice, design.cast, ...(rules ? [rules] : [])]));
    const tf = path.join(vdir, "translation.json");
    const prev = fs.existsSync(tf) ? JSON.parse(fs.readFileSync(tf, "utf8")) : null;
    let tr = prev?.hash === hash ? prev.strings : null;
    if (!tr) {
      log(`translate: ${items.length} strings ${source} → ${lang}${timing === "fit" ? " (fit to the source timing)" : ""}\n`);
      const prompt = PROMPT(source, lang, design.title ?? path.basename(dir), items, timing === "fit");
      for (let t = 1; ; t++) {
        try { tr = parseReply(await askText(model ? parseModel(model) : subModel(cfg("ai.translate_model")), prompt + (t > 1 ? "\n(Your last reply was not valid JSON with every key. Reply with the JSON object only.)" : ""), { log, dir, name: `translate-${lang}` }), items.length); break; }
        catch (e) { if (t >= 2) throw new Error(`translate ${lang}: ${e.message}`); log(`  ${e.message} — asking again\n`); }
      }
    }
    const doc = { script: structuredClone(script), design: structuredClone(design), research: structuredClone(research) };
    items.forEach(([at], i) => setIn(doc[at[0]], at.slice(1), tr[`s${i}`]));
    // script: the language, no pt pronunciation dictionary
    doc.script.language = lang;
    delete doc.script.pronounce;
    // design: same look; voices mapped to the language; this folder makes only its own language
    const d = doc.design;
    d.language = lang; d.languages = [lang]; delete d.timing;
    if (d.voice?.speaker) d.voice.speaker = mapVoice(d.voice.speaker, lang, custom);
    for (const c of Object.values(d.cast ?? {})) if (c.voice) c.voice = mapVoice(c.voice, lang, custom);
    // research: media stay in the source project
    for (const m of Object.values(doc.research.media ?? {})) if (m.file && !path.isAbsolute(m.file)) m.file = path.posix.join("..", "..", m.file);
    fs.mkdirSync(vdir, { recursive: true });
    const head = `# ${path.basename(dir)} — ${LANGS[lang]} version, made by translate.mjs from ../../. Edits here are overwritten when the source changes.\n`;
    const write = (f, o) => { const s = head + YAML.stringify(o, { lineWidth: 0 }); if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== s) fs.writeFileSync(f, s); };
    write(path.join(vdir, "script.yaml"), doc.script);
    write(path.join(vdir, "design.yaml"), d);
    write(path.join(vdir, "research.yaml"), doc.research);
    if (!tr || prev?.hash !== hash) fs.writeFileSync(tf, JSON.stringify({ hash, from: source, to: lang, timing, strings: tr }, null, 1));
    // timing "fit": each line gets the source's speech length; the 3D renders of the source are shared
    const fitF = path.join(vdir, "fit.json");
    if (timing === "fit") {
      const vj = path.join(dir, "build", "voice.json");
      if (!fs.existsSync(vj)) throw new Error(`timing: fit needs the ${source} voice first (node posts.mjs voice ${path.basename(dir)})`);
      const fit = Object.fromEntries(JSON.parse(fs.readFileSync(vj, "utf8")).filter((l) => l.file).map((l) => {
        const f = path.join(dir, "build", "audio", l.file);
        return [l.key, +(/\.wav$/i.test(l.file) ? Math.min(l.duration, speechLength(f)) : l.duration).toFixed(3)];
      }));
      fs.writeFileSync(fitF, JSON.stringify(fit));
      for (const sub of ["shots", "shots-draft"]) {
        const link = path.join(vdir, "build", sub), target = path.join(dir, "build", sub);
        fs.mkdirSync(target, { recursive: true }); fs.mkdirSync(path.dirname(link), { recursive: true });
        if (!fs.existsSync(link)) fs.symlinkSync(target, link, "junction");
      }
    } else if (fs.existsSync(fitF)) {
      fs.rmSync(fitF);
      for (const sub of ["shots", "shots-draft"]) { const link = path.join(vdir, "build", sub); try { if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link); } catch {} }
    }
    out.push({ lang, dir: vdir, rebuilt: prev?.hash !== hash });
  }
  return out;
}
