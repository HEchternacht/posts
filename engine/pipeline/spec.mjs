// spec.mjs — the VIDEO SPEC: format, length, language, style, tone… of ONE project (project.yaml spec:).
// Every prompt starts with specBlock(); render / check / layout read spec() — one source of truth.
import path from "node:path";
import { config, FORMATS, SCHEMA, invalid } from "../core/config.mjs";
import { readYaml, editYaml } from "../core/yamldoc.mjs";
import { existingProject } from "../core/paths.mjs";

export const SPEC_KEYS = Object.keys(SCHEMA.spec).filter((k) => k !== "_" && k !== "mode");

/** resolved spec of a project: config defaults < project.yaml spec */
export function spec(p) {
  const y = readYaml(path.join(existingProject(p), "project.yaml"), {});
  const out = {};
  for (const k of SPEC_KEYS) {
    const v = y.spec?.[k];
    const bad = v === undefined ? null : invalid(`spec.${k}`, v);
    if (bad) throw new Error(`projects/${p}/project.yaml: ${bad}`);
    out[k] = v ?? config().spec[k];
  }
  if (out.min_seconds > out.max_seconds) throw new Error(`projects/${p}/project.yaml: spec.min_seconds (${out.min_seconds}) is above max_seconds (${out.max_seconds})`);
  const [w, h] = FORMATS[out.format];
  return { ...out, width: w, height: h, aspect: out.format === "portrait" ? "9:16" : out.format === "landscape" ? "16:9" : "1:1" };
}

/** mode of a project: ai | human */
export const mode = (p) => readYaml(path.join(existingProject(p), "project.yaml"), {}).mode ?? config().spec.mode;

/** the block pasted at the top of EVERY prompt */
export function specBlock(p) {
  const s = spec(p);
  return [
    "VIDEO SPEC (fixed for this project — follow it in every decision):",
    `- format: ${s.format} ${s.aspect}, ${s.width}×${s.height} px (place things as fractions of this frame)`,
    `- length: ${s.min_seconds}–${s.max_seconds} s in total`,
    `- language: ${s.language}${s.languages.length ? ` (versions later: ${s.languages.join(", ")})` : ""} — every spoken line in ${s.language}`,
    `- style: ${s.style} · audience: ${s.audience} · tone: ${s.tone} · subtitles: ${s.subtitles}`,
    `- mode: ${mode(p)}`,
  ].join("\n");
}

/** change spec keys (validated); returns the new spec */
export function setSpec(p, changes) {
  const errs = Object.entries(changes).map(([k, v]) => (SPEC_KEYS.includes(k) ? invalid(`spec.${k}`, v) : `unknown spec key "${k}" (keys: ${SPEC_KEYS.join(", ")})`)).filter(Boolean);
  if (errs.length) throw new Error(errs.join("; "));
  editYaml(path.join(existingProject(p), "project.yaml"), (d) => { for (const [k, v] of Object.entries(changes)) d.setIn(["spec", k], v); });
  return spec(p);
}
