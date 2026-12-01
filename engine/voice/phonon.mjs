// voice "phonon" — Gradium Phonon-40M, local neural TTS (pt, en, es, fr, de: one model per language; CPU, 24 kHz mono WAV).
// Models: pt = hf://gradium/phonon-40m-pt (cached), en/es/fr/de = posts/tts/models/phonon-40m-<lang>/ (config + tokenizer + weights).
// Same model/env as Omni-call (tts/phonon.py). Weights: hf://gradium/phonon-40m-pt (gated, CC BY-NC 4.0, cached in
// ~/.cache/huggingface). All lines go through ONE Python process (phonon_synth.py) that loads the model once.
//   voice: phonon                                                  # speaker Davi, language must be pt
//   voice: {provider: phonon, speaker: Isadora, speed: 1.1}
//     speaker      Davi (default), Igor, Isadora, Manuela-Lu, Débora, Rafaela, Clarice, Flávia — or a custom voice: the name of a
//                  file in posts/tts/ (speaker: silvio = tts/silvio.safetensors, a Gradium voice file) or a path to a .safetensors
//     speed        1 = normal; usable ~0.9..1.23 (model's duration_delta condition)
//     temperature  sampling temperature (ptts default 0.3; Omni-call "estabilidade")
//     seed         int, for a different take of the same line
//     quant        q8 (default), f32, q4k, ...
// Env: PHONON_PYTHON (default "python" — the interpreter with `pip install ptts num2words`),
//      PHONON_HOME   (Omni-call folder; its tts/normalize.py reads numbers/"R$"/"17h30" — default the Desktop copy),
//      PHONON_MODEL  (default hf://gradium/phonon-40m-pt, or a local model dir).
import { cfg as conf } from "../core/config.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wavDuration } from "./index.mjs";
import { ids, resolve } from "../catalog/catalog.mjs";
import { ROOT } from "../core/paths.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** the Portuguese voices of the Phonon catalog (ptts.catalog_voices(), language "pt") */
export const PHONON_VOICES = [
  { name: "Davi", gender: "m", description: "confident, upbeat adult, infectious energy (default)" },
  { name: "Igor", gender: "m", description: "lifted and lively, quick tidy articulation" },
  { name: "Vitor", gender: "m", description: "lean and focused, light pitch movement" },
  { name: "Otávio", gender: "m", description: "low, chest-resonant, settled, real pauses (narrator)" },
  { name: "Marcelo", gender: "m", description: "low and grounded, short sure phrases" },
  { name: "Isadora", gender: "f", description: "upbeat young, light and warm, quick" },
  { name: "Manuela-Lu", gender: "f", description: "bright, sweet, chirpy young, always smiling" },
  { name: "Rafaela", gender: "f", description: "spirited young, bell-like, joyful" },
  { name: "Débora", gender: "f", description: "low-set, resonant, firm decisive phrasing" },
  { name: "Clarice", gender: "f", description: "quiet authority, deep and even (narrator)" },
  { name: "Flávia", gender: "f", description: "compact resonant timbre, crisp consonants" },
];
/** custom voices: catalog/voices/<id>/<v>/voice.safetensors or projects/<p>/custom/voices/<id>/ (Gradium voice files) */
export const customVoices = () => ids("voice");
export function voiceFile(name) {
  const r = name && resolve("voice", String(name), { pin: true });
  if (!r) return null;
  const f = path.join(r.dir, "voice.safetensors");
  return fs.existsSync(f) ? f : null;
}
const resolveSpeaker = (s) => voiceFile(s) ?? s;
export const TTS_DIR = path.join(ROOT, "data", "tts");
/** one model per language: pt from Hugging Face (or PHONON_MODEL), the others in data/tts/models/phonon-40m-<lang>/ (or PHONON_MODELS) */
export const MODELS_DIR = process.env.PHONON_MODELS ?? path.join(TTS_DIR, "models");
export const localModels = () => (fs.existsSync(MODELS_DIR) ? fs.readdirSync(MODELS_DIR).map((d) => d.match(/^phonon-40m-(\w+)$/)?.[1]).filter(Boolean) : []);
function modelFor(lang) {
  const dir = path.join(MODELS_DIR, `phonon-40m-${lang}`);
  if (fs.existsSync(path.join(dir, "config.json"))) return dir;
  if (lang === "pt") return process.env.PHONON_MODEL ?? "hf://gradium/phonon-40m-pt";
  throw new Error(`phonon: no model for "${lang}" — local models: ${["pt", ...localModels()].join(", ")} (${MODELS_DIR}/phonon-40m-<lang>/), or use provider: gradium`);
}
const OMNI = process.env.PHONON_HOME ?? path.join(os.homedir(), "OneDrive", "Área de Trabalho", "Omni-call");

export default {
  name: "phonon",
  ext: "wav",
  async synth(jobs, cfg) {
    const lang = String(cfg.language ?? "pt").slice(0, 2).toLowerCase();
    const model = modelFor(lang);
    const jobFile = path.join(os.tmpdir(), `posts-phonon-${process.pid}.json`);
    const { speaker, speed, seed, clone } = cfg;
    const temperature = cfg.temperature ?? conf("tts.phonon_temperature"), quant = cfg.quant ?? conf("tts.phonon_quant");
    fs.writeFileSync(jobFile, JSON.stringify({ jobs, speaker: resolveSpeaker(speaker), speed, temperature, seed, quant, clone, model, lang, omni: OMNI }), "utf8");
    const r = spawnSync(process.env.PHONON_PYTHON ?? conf("tts.phonon_python"), [path.join(HERE, "phonon_synth.py"), jobFile], {
      encoding: "utf8",
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    fs.rmSync(jobFile, { force: true });
    if (r.status !== 0) throw new Error(`phonon failed (exit ${r.status}): ${r.error?.message ?? r.stdout}`);
    return jobs.map((j) => ({ duration: wavDuration(j.out) }));
  },
};
