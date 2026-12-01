// langs.mjs — the output languages and how a voice carries over between them.
// Every video is made in the design's language (pt) + translated versions (design.yaml `languages:`, default all 5).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LANGS = { pt: "Português (Brasil)", en: "English", es: "Español", fr: "Français", de: "Deutsch" };
export const DEFAULT_LANGS = Object.keys(LANGS);
export const TIMINGS = ["own", "fit"];   // own: natural pace per language (re-renders 3D) | fit: squeeze into the source timing (reuses 3D)

/** Phonon/Gradium catalog voices (same voice_ids in both): [{name, id, lang, locale, gender: f|m|?}] */
export const VOICES = JSON.parse(fs.readFileSync(path.join(HERE, "..", "voice", "voices.json"), "utf8"));
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const findVoice = (name) => VOICES.find((v) => norm(v.name) === norm(name) || v.id === name);
export const voicesOf = (lang, gender) => VOICES.filter((v) => v.lang === lang && (!gender || v.gender === gender));

/**
 * The voice to use for `speaker` in `lang`: a custom voice file (tts/<name>.safetensors) or a voice of that language stays;
 * a catalog voice of another language becomes the voice of the same gender and rank in the target language
 * (so two different characters keep two different voices). No speaker → null (the model's default voice).
 */
export function mapVoice(speaker, lang, custom = []) {
  if (!speaker) return null;
  if (custom.includes(speaker) || /\.safetensors$/i.test(speaker)) return speaker;
  const v = findVoice(speaker);
  if (!v || v.lang === lang) return speaker;
  const same = voicesOf(v.lang, v.gender), target = voicesOf(lang, v.gender === "?" ? null : v.gender);
  if (!target.length) return voicesOf(lang)[0]?.name ?? speaker;
  return target[Math.max(0, same.findIndex((x) => x.id === v.id)) % target.length].name;
}
