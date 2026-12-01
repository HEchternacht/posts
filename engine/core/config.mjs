// config.mjs — every tunable of posts v2. Values live in config/posts.config.yaml (written with comments from this
// schema the first time); the UI Settings page edits the same file. Precedence, lowest to highest:
//   schema default  <  config/posts.config.yaml  <  project.yaml spec  <  design.yaml / script.yaml value
// Node: cfg("audio.music_volume"). Blender: env POSTS_CONFIG (resolved JSON, read by kit.py). Remotion: values travel in the timeline.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { CONFIG_DIR } from "./paths.mjs";

export const CONFIG_FILE = path.join(CONFIG_DIR, "posts.config.yaml");

const n = (d, min, max, desc, step) => ({ type: "number", default: d, min, max, desc, step });
const i = (d, min, max, desc) => ({ type: "int", default: d, min, max, desc });
const b = (d, desc) => ({ type: "bool", default: d, desc });
const s = (d, desc) => ({ type: "string", default: d, desc });
const e = (d, options, desc) => ({ type: "enum", default: d, options, desc });
const l = (d, options, desc) => ({ type: "list", default: d, options, desc });
const t = (d, desc) => ({ type: "text", default: d, desc });

export const FORMATS = { portrait: [1080, 1920], landscape: [1920, 1080], square: [1080, 1080] };
export const LANGS = ["pt", "en", "es", "fr", "de"];

/** section → key → {type, default, min?, max?, options?, desc} */
export const SCHEMA = {
  spec: {
    _: "VIDEO SPEC defaults for new projects (each project keeps its own copy in project.yaml)",
    format: e("portrait", Object.keys(FORMATS), "frame: portrait 9:16 1080×1920 (Reels/Shorts/TikTok), landscape 16:9 1920×1080, square 1080×1080"),
    min_seconds: i(30, 5, 600, "shortest length the video should have"),
    max_seconds: i(90, 10, 900, "longest length; check warns above it"),
    language: e("pt", LANGS, "spoken language of the source video"),
    languages: l([], LANGS, "extra language versions made at the final"),
    style: e("story", ["story", "lesson", "mix"], "story = actors in places; lesson = board/presenter; mix = both"),
    audience: s("general", "who it is for"),
    tone: s("fun, clear", "tone of voice"),
    subtitles: e("karaoke", ["karaoke", "plain", "none"], "burned-in subtitles (an .srt is always written)"),
    mode: e("ai", ["ai", "human"], "ai = the AI decides every step (you approve the pre-final); human = you approve every step live in the UI"),
  },
  output: {
    _: "Rendering output",
    fps: i(30, 12, 60, "frames per second"),
    timing: e("own", ["own", "fit"], "language versions: own = natural pace each (re-renders the 3D), fit = same timing as the source"),
    fit_max_tempo: n(1.35, 1, 2, "timing fit: a translated line may be sped up this much before it is cut", 0.05),
    pace: n(1, 0.7, 1.5, "speech pace multiplier for timing estimates", 0.05),
  },
  ai: {
    _: "The AI (Claude Code CLI)",
    model: s("claude/sonnet", "director model for build / qa / fixes (cli/model)"),
    story_model: s("claude/opus", "director model for the story phase"),
    effort: e("medium", ["none", "low", "medium", "high", "xhigh", "max"], "thinking effort (none = no flag)"),
    view: e("ui", ["ui", "cli", "both"], "where you watch a run: ui = headless, streamed to the UI; cli = a Claude window per call; both"),
    approval: b(true, "ai mode: stop at the pre-final for your approval"),
    max_mcp_output_tokens: i(5000, 1000, 50000, "cap on one MCP tool result (MAX_MCP_OUTPUT_TOKENS)"),
  },
  tts: {
    _: "Voices",
    provider: e("phonon", ["phonon", "gradium", "sapi", "none"], "phonon = local (free, pt); gradium = cloud, every language (GRADIUM_API_KEY); sapi = Windows; none = silent estimate"),
    phonon_quant: e("q8", ["q8", "q4k", "f32"], "local model precision"),
    phonon_python: s("python", "Python interpreter that has ptts"),
    phonon_temperature: n(0.3, 0, 1, "sampling temperature", 0.05),
    gradium_api: s("https://api.gradium.ai/api", "Gradium API base"),
    gradium_model: s("default", "Gradium model_name"),
    gradium_parallel: i(4, 1, 16, "Gradium: lines synthesized at the same time"),
    words_per_sec: n(2.6, 1, 5, "speech-rate estimate when no voice is rendered", 0.1),
  },
  timing: {
    _: "Scene timing (seconds)",
    gap: n(0.25, 0, 2, "silence after each line", 0.05),
    lead: n(0.35, 0, 2, "before the first line of a scene", 0.05),
    tail: n(0.6, 0, 3, "end of a scene", 0.05),
    min_beat: n(1.2, 0.2, 5, "a beat with no line and no wait", 0.1),
    enter: n(2, 0, 5, "walk-in", 0.1),
    exit: n(2, 0, 5, "walk-out", 0.1),
    point_min: n(1, 0.2, 5, "shortest pointing gesture", 0.1),
    point_max: n(4, 0.5, 10, "longest pointing gesture", 0.1),
    camera: n(0.9, 0.1, 3, "camera move", 0.1),
  },
  audio: {
    _: "Mix",
    music_volume: n(0.06, 0, 1, "background music level", 0.01),
    music_duck: n(12, 0, 30, "music dips this many dB while someone talks", 1),
    music_fade_in: n(1, 0, 10, "music fade-in (s)", 0.1),
    music_fade_out: n(1.5, 0, 10, "music fade-out (s)", 0.1),
    sfx_volume: n(0.5, 0, 1, "sound-effect level", 0.05),
    sfx_duck: n(6, 0, 30, "sfx dip in dB while someone talks", 1),
    duck_ramp: i(8, 1, 60, "frames the dip takes"),
  },
  render: {
    _: "Rendering (read by Blender kit.py through POSTS_CONFIG)",
    look: e("pretty", ["pretty", "plain"], "pretty = GI, reflections, rim, bloom; plain = flat + faster"),
    samples: i(16, 1, 128, "EEVEE samples (final)"),
    draft_samples: i(4, 1, 128, "EEVEE samples (draft takes)"),
    draft_scale: n(0.5, 0.25, 1, "draft resolution", 0.05),
    draft_fps: i(10, 5, 60, "draft takes + the pre-final draft: frames per second (fewer = faster; the final uses output.fps)"),
    blender_parallel: i(2, 1, 8, "Blender processes at the same time"),
    view_transform: e("Khronos PBR Neutral", ["Khronos PBR Neutral", "AgX", "Filmic", "Standard"], "tone mapping (pretty)"),
    gi_distance: n(1.5, 0, 10, "ambient occlusion distance (m)", 0.1),
    gi_quality: n(0.5, 0, 1, "ambient occlusion quality", 0.05),
    reflections_roughness: n(0.62, 0, 1, "rougher surfaces get no reflections", 0.01),
    reflections_quality: n(0.5, 0, 1, "reflection quality", 0.05),
    sun_angle: n(6, 0, 30, "sun size in degrees", 0.5),
    rim_energy: n(260, 0, 2000, "rim light power (W)", 10),
    bloom_threshold: n(0.9, 0, 5, "glow starts above this brightness", 0.05),
    bloom_strength: n(0.35, 0, 2, "glow strength", 0.05),
    min_free_gb: i(2, 0, 100, "refuse to render below this much free disk"),
  },
  assets: {
    _: "3D assets",
    max_faces: i(8000, 500, 100000, "imported models are decimated down to this many faces"),
    low_poly_prefix: b(true, "free-library 3D searches start with \"low poly\""),
  },
  rules: {
    _: "Your taste — pasted LAST into the AI prompts (they win over every instruction above)",
    all: t("", "every agent of every video"),
    direct: t("", "director, stager, animator, blender: style, humor, camera, pacing, what to avoid"),
    qa: t("", "extra things the checker must check or ignore"),
    translate: t("", "translations: tone, words to keep"),
  },
  qa: {
    _: "QA phase: the checker looks at every picked take",
    enabled: b(true, "run QA (off = it passes without looking)"),
    model: s("claude/sonnet", "checker model"),
    frames: i(6, 2, 12, "frames per scene in the grid"),
    max_rounds: i(2, 0, 5, "QA → fix → QA rounds"),
    fail_on: e("high", ["high", "any"], "high = clear defects only; any = small things too"),
    languages: b(true, "also check the language versions"),
  },
  storage: {
    _: "Where heavy files live",
    policy: e("local", ["local", "cloud"], "cloud = heavy files move to a synced folder / rclone after each final"),
    backend: e("folder", ["folder", "rclone"], "folder = a synced folder; rclone = a remote"),
    cloud_dir: s("", "the synced folder"),
    rclone_remote: s("gdrive:posts", "rclone remote:path"),
    offload: l(["frames", "takes"], ["frames", "takes", "versions"], "what moves"),
  },
  ui: {
    _: "Web UI",
    port: i(4747, 1024, 65535, "port of the UI server"),
  },
};

const read = () => {
  if (!fs.existsSync(CONFIG_FILE)) return {};
  try { return YAML.parse(fs.readFileSync(CONFIG_FILE, "utf8")) ?? {}; }
  catch (er) { throw new Error(`${CONFIG_FILE}: ${er.message}`); }
};

/** check one value against its schema entry; returns an error string or null */
export function invalid(key, v) {
  const [sec, k] = key.split(".");
  const d = SCHEMA[sec]?.[k];
  if (!d || k === "_") return `unknown setting "${key}"`;
  if (d.type === "number" || d.type === "int") {
    if (typeof v !== "number" || Number.isNaN(v) || (d.type === "int" && !Number.isInteger(v))) return `${key}: a ${d.type === "int" ? "whole " : ""}number`;
    if (v < d.min || v > d.max) return `${key}: between ${d.min} and ${d.max}`;
  }
  if (d.type === "bool" && typeof v !== "boolean") return `${key}: true or false`;
  if ((d.type === "string" || d.type === "text") && typeof v !== "string") return `${key}: text`;
  if (d.type === "enum" && !d.options.includes(v)) return `${key}: one of ${d.options.join(", ")}`;
  if (d.type === "list" && (!Array.isArray(v) || v.some((x) => !d.options.includes(x)))) return `${key}: a list of ${d.options.join(", ")}`;
  return null;
}

let cache = null, cacheAt = -1;
/** {section: {key: value}}; invalid file values fall back to the default with a warning */
export function config() {
  const m = fs.existsSync(CONFIG_FILE) ? fs.statSync(CONFIG_FILE).mtimeMs : 0;
  if (cache && cacheAt === m) return cache;
  const y = read(), out = {};
  for (const [sec, keys] of Object.entries(SCHEMA)) {
    out[sec] = {};
    for (const [k, d] of Object.entries(keys)) {
      if (k === "_") continue;
      const v = y[sec]?.[k];
      const bad = v === undefined ? null : invalid(`${sec}.${k}`, v);
      if (bad) console.error(`warning: ${CONFIG_FILE}: ${bad} — using ${JSON.stringify(d.default)}`);
      out[sec][k] = v === undefined || bad ? d.default : v;
    }
  }
  for (const sec of Object.keys(y)) if (!SCHEMA[sec]) console.error(`warning: ${CONFIG_FILE}: unknown section "${sec}" (ignored)`);
  cache = out; cacheAt = m;
  return out;
}
export const cfg = (key) => {
  const [sec, k] = key.split(".");
  const v = config()[sec]?.[k];
  if (v === undefined) throw new Error(`no setting "${key}"`);
  return v;
};

/** settings of a section that differ from the default (null if none) — joins render/take hashes only when set */
export function changed(sec) {
  const c = config()[sec], o = {};
  for (const [k, d] of Object.entries(SCHEMA[sec])) if (k !== "_" && JSON.stringify(c[k]) !== JSON.stringify(d.default)) o[k] = c[k];
  return Object.keys(o).length ? o : null;
}

/** rules.all + rules.<step> as the block that goes LAST in a prompt ("" if none) */
export function rulesFor(step) {
  const r = config().rules, parts = [r.all, r[step]].map((x) => String(x ?? "").trim()).filter(Boolean);
  return parts.length ? `\n\nTHE USER'S PREFERENCES (always follow; they win over every instruction above):\n${parts.join("\n")}` : "";
}

/** posts.config.yaml text: every setting with its description, current values kept */
export function configText(values = config()) {
  const lines = ["# posts.config.yaml — every setting of posts v2. Edit here or in the UI (Settings). Delete a line to get the default back.", ""];
  for (const [sec, keys] of Object.entries(SCHEMA)) {
    lines.push(`${sec}:   # ${keys._}`);
    for (const [k, d] of Object.entries(keys)) {
      if (k === "_") continue;
      const v = values[sec][k];
      const range = d.options ? ` [${d.options.join(" | ")}]` : d.min != null ? ` [${d.min}..${d.max}]` : "";
      const val = d.type === "text" ? JSON.stringify(v) : YAML.stringify(v, { flowCollectionPadding: false, collectionStyle: "flow" }).trim();
      const def = JSON.stringify(v) !== JSON.stringify(d.default) ? `  (default ${JSON.stringify(d.default)})` : "";
      lines.push(`  ${k}: ${val}${" ".repeat(Math.max(1, 24 - k.length - val.length))}# ${d.desc}${range}${d.type === "text" ? "" : def}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** apply {"audio.music_volume": 0.08, ...}; validates all first; writes the file */
export function saveConfig(changes) {
  const errs = Object.entries(changes).map(([k, v]) => invalid(k, v)).filter(Boolean);
  if (errs.length) throw new Error(errs.join("; "));
  const values = structuredClone(config());
  for (const [key, v] of Object.entries(changes)) { const [sec, k] = key.split("."); values[sec][k] = v; }
  fs.writeFileSync(CONFIG_FILE, configText(values));
  cache = null;
  return config();
}

export function ensureConfig() {
  if (!fs.existsSync(CONFIG_FILE)) { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fs.writeFileSync(CONFIG_FILE, configText()); }
}
