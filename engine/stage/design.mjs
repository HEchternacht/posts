// design.mjs — projects/<name>/design.yaml: the look and the cast, decided BEFORE the script.
// It keeps every scene and every take coherent: same people, same voices, same places, same lighting, same colors.
//
//   title, idea, style (lesson | story | mix), format, language, voice (default), look {mood, lighting, theme, font, render,
//   music}, cast {id: {character, voice, role, speed, color (subtitles)}}, sets {id: {set, lighting}}, notes
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { FORMATS, suggest } from "./vocab.mjs";
import { LIGHTINGS, didYouMean, getAsset } from "../catalog/library.mjs";
import { PHONON_VOICES, customVoices } from "../voice/phonon.mjs";
import { LANGS, TIMINGS, findVoice } from "./langs.mjs";

export class DesignError extends Error {}
const TOP = ["title", "idea", "style", "format", "language", "languages", "timing", "voice", "look", "cast", "sets", "notes"];
const LOOK = ["mood", "lighting", "theme", "font", "music", "render"];
const THEME = ["wall", "floor", "board", "boardFrame", "chalk", "accent", "accent2", "accent3", "backdrop"];

export const designFile = (dir) => path.join(dir, "design.yaml");

/** -> {design, warnings, missing: [{type, id}]} ; throws DesignError listing every problem */
export function loadDesign(dir, { required = false } = {}) {
  const file = designFile(dir);
  if (!fs.existsSync(file)) {
    if (required) throw new DesignError(`no design.yaml in ${dir} — create it: node posts.mjs design ${path.basename(dir)} (writes a template)`);
    return { design: null, warnings: [], missing: [] };
  }
  let y;
  try { y = YAML.parse(fs.readFileSync(file, "utf8")) ?? {}; }
  catch (e) { throw new DesignError(`YAML syntax error in design.yaml: ${e.message}`); }
  const errs = [], warnings = [], missing = [];
  const unknown = (where, obj, allowed) => { for (const k of Object.keys(obj ?? {})) if (!allowed.includes(k)) errs.push(`${where}: unknown key "${k}"${suggest(k, allowed)}`); };
  unknown("design", y, TOP);
  if (y.format && !FORMATS[y.format]) errs.push(`design: format "${y.format}" — use ${Object.keys(FORMATS).join(", ")}`);
  if (y.style && !["lesson", "story", "mix"].includes(y.style)) errs.push(`design: style must be lesson | story | mix`);
  if (y.languages != null && (!Array.isArray(y.languages) || y.languages.some((l) => !LANGS[String(l).slice(0, 2)])))
    errs.push(`design: languages must be a list of ${Object.keys(LANGS).join(", ")} (e.g. [pt, en, es, fr, de])`);
  if (y.timing != null && !TIMINGS.includes(y.timing)) errs.push(`design: timing must be ${TIMINGS.join(" | ")} (own: natural pace per language; fit: same timing as the source, reuses the 3D renders)`);
  const look = y.look ?? {};
  unknown("look", look, LOOK);
  if (look.lighting && !LIGHTINGS.includes(look.lighting)) errs.push(`look.lighting "${look.lighting}" — use ${LIGHTINGS.join(", ")}${suggest(look.lighting, LIGHTINGS)}`);
  if (look.render != null && !["pretty", "plain"].includes(look.render)) errs.push(`look.render must be pretty (default: soft shadows, occlusion, reflections, bloom) | plain (flat, faster)`);
  if (look.font && !["chalk", "clean"].includes(look.font)) errs.push(`look.font must be chalk (hand-written) | clean (modern sans)`);
  unknown("look.theme", look.theme, THEME);
  const cast = {};
  for (const [id, c0] of Object.entries(y.cast ?? {})) {
    const c = typeof c0 === "string" ? { character: c0 } : (c0 ?? {});
    unknown(`cast.${id}`, c, ["character", "voice", "role", "speed", "color"]);
    if (c.color != null && !/^#[0-9a-f]{6}$/i.test(String(c.color))) errs.push(`cast.${id}: color "${c.color}" — a hex colour like "#ffd166" (that speaker's subtitles)`);
    if (!/^[a-z0-9_]+$/i.test(id)) errs.push(`cast "${id}": ids are one word (letters, digits, _)`);
    if (c.character && !getAsset(String(c.character), "character")) {
      missing.push({ type: "character", id: String(c.character) });
      warnings.push(`cast.${id}: character "${c.character}" is not in the library yet${didYouMean(c.character, "character")} — the assets step creates it (node posts.mjs asset new character ${c.character})`);
    }
    const v = typeof c.voice === "string" ? c.voice : c.voice?.speaker;
    if (v && (y.voice?.provider ?? y.voice ?? "phonon") === "phonon" && !PHONON_VOICES.some((p) => p.name === v) && !findVoice(v) && !customVoices().includes(v) && !/\.safetensors$/i.test(v))
      errs.push(`cast.${id}: voice "${v}" — phonon voices: ${[...PHONON_VOICES.map((p) => p.name), ...customVoices()].join(", ")}${suggest(v, [...PHONON_VOICES.map((p) => p.name), ...customVoices()])}`);
    cast[id] = { id, character: c.character ? String(c.character) : null, voice: c.voice ?? null, role: c.role ?? "", speed: c.speed, color: c.color ? String(c.color) : null };
  }
  const sets = {};
  for (const [id, s0] of Object.entries(y.sets ?? {})) {
    const s = typeof s0 === "string" ? { set: s0 } : (s0 ?? {});
    unknown(`sets.${id}`, s, ["set", "lighting"]);
    const sid = String(s.set ?? id);
    if (!getAsset(sid, "set")) {
      missing.push({ type: "set", id: sid });
      warnings.push(`sets.${id}: set "${sid}" is not in the library yet${didYouMean(sid, "set")} — the assets step creates it (node posts.mjs asset new set ${sid})`);
    }
    if (s.lighting && !LIGHTINGS.includes(s.lighting)) errs.push(`sets.${id}.lighting "${s.lighting}" — use ${LIGHTINGS.join(", ")}`);
    sets[id] = { id, set: sid, lighting: s.lighting ?? look.lighting ?? null };
  }
  if (!y.idea) warnings.push(`design: no "idea:" — write the idea in one paragraph (it guides the script)`);
  if (errs.length) throw new DesignError(`${errs.length} problem(s) in design.yaml:\n  - ${errs.join("\n  - ")}`);
  const theme = { ...(look.theme ?? {}) };
  if (look.font) theme.font = look.font;
  return {
    design: { title: y.title, idea: y.idea ?? "", style: y.style ?? "mix", styleGiven: !!y.style, format: y.format, language: y.language, voice: y.voice,
      look: { ...look, theme }, cast, sets, notes: y.notes ?? "" },
    warnings, missing,
  };
}

export function designSummary(d) {
  const lines = [`title: ${d.title ?? "(none)"}   style: ${d.style}   format: ${d.format ?? "portrait"}   lighting: ${d.look.lighting ?? "-"}   font: ${d.look.font ?? "chalk"}`];
  for (const c of Object.values(d.cast)) lines.push(`  cast  ${c.id.padEnd(10)} ${String(c.character ?? "(voice only)").padEnd(12)} voice ${typeof c.voice === "string" ? c.voice : c.voice?.speaker ?? "default"}  ${c.role}`);
  for (const s of Object.values(d.sets)) lines.push(`  set   ${s.id.padEnd(10)} ${s.set.padEnd(12)} lighting ${s.lighting ?? "(set default)"}`);
  return lines.join("\n");
}

export const DESIGN_TEMPLATE = (name, idea = "", style = "story") => style === "lesson" ? `# ${name} — design (lesson style). Docs: create_animation.md (step 2)
title: "${name}"
idea: |
  ${String(idea || "Write the idea here: what the video teaches, for whom, the tone.").replace(/\n/g, "\n  ")}
style: lesson             # teacher at a chalkboard (board / slide / presenter scenes)
format: portrait
language: pt
# languages: [pt, en]   # optional: fewer versions than Settings (output.languages) — Settings decides by default
timing: own               # own: natural pace per language | fit: same timing as pt (reuses the 3D renders, faster)
voice: { provider: phonon, speaker: Davi }   # narrator (title scenes)
look:
  mood: "clear, friendly"
  font: chalk             # chalk (hand-written) | clean (modern)
  render: pretty          # pretty (shadows, occlusion, reflections, glow) | plain (flat, faster)
  theme: { accent: "#f6d55c" }
cast:                     # the presenter: any library person (node posts.mjs lib person); scripts use who: prof
  prof: { character: teacher, voice: Davi, role: "presenter" }
sets: {}                  # lessons need no 3D places (add some for a mix of lesson + story)
notes: ""
` : `# ${name} — design: the look, the cast and the places. Docs: create_animation.md (step 2)
title: "${name}"
idea: |
  ${String(idea || "Write the idea here: what the video teaches or tells, for whom, the tone.").replace(/\n/g, "\n  ")}
style: story              # lesson (teacher at a chalkboard) | story (characters in 3D places; charts/text on full-screen slides) | mix
format: portrait          # portrait | landscape | square
language: pt
# languages: [pt, en]   # optional: fewer versions than Settings (output.languages) — Settings decides by default
timing: own               # own: natural pace per language | fit: same timing as pt (reuses the 3D renders, faster)
voice: { provider: phonon }   # default voice (narrator); cast members pick their own below
look:
  mood: "warm, funny, cozy"
  lighting: interior      # day sunset night interior studio overcast
  font: clean             # chalk (hand-written) | clean (modern)
  render: pretty          # pretty (shadows, occlusion, reflections, glow) | plain (flat, faster)
  theme: { accent: "#ffb703" }
cast:                     # people: character = library id (node posts.mjs lib person), voice = phonon speaker
  ana: { character: ana, voice: Isadora, role: "barista" }
  beto: { character: beto, voice: Vitor, role: "customer" }
sets:                     # places: set = library id (node posts.mjs lib --type set)
  cafe: { set: cafe }
notes: ""
`;
