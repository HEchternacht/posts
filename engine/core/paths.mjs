// paths.mjs — every folder of posts v2 in one place.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const ENGINE = path.join(ROOT, "engine");
export const AGENTS = path.join(ROOT, "agents");
export const CATALOG = path.join(ROOT, "catalog");
export const PROJECTS = path.join(ROOT, "projects");
export const DATA = path.join(ROOT, "data");
export const CONFIG_DIR = path.join(ROOT, "config");
export const LOGS = path.join(DATA, "logs");     // commands not tied to a project

/** projects/<p> (validated name) */
export function projectDir(p) {
  if (!/^[a-z0-9_][a-z0-9_-]*$/.test(String(p ?? ""))) throw new Error(`bad project name "${p}": use lowercase letters, digits, - and _`);
  return path.join(PROJECTS, p);
}
/** projects/<p>, must exist */
export function existingProject(p) {
  const d = projectDir(p);
  if (!fs.existsSync(path.join(d, "project.yaml"))) throw new Error(`no project "${p}" (missing ${path.relative(ROOT, path.join(d, "project.yaml"))}). Create it: node posts.mjs new ${p} --theme "…"`);
  return d;
}
export const rel = (f) => path.relative(ROOT, f).replace(/\\/g, "/");
export const fwd = (f) => String(f).replace(/\\/g, "/");
