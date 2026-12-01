// catalog.mjs — WHERE an item lives. Two places, the project wins:
//   projects/<p>/custom/<kind>/<id>/            the project's own (agents create freely here; never shared)
//   catalog/<kind>/<id>/<version>/              the common library, versioned (only `dream` / a human adds versions)
// A project pins the catalog version it first used in projects/<p>/catalog.lock.yaml ("prop/table": 1), so a newer
// version never changes an old video. `posts catalog upgrade <p> [kind/id]` re-pins on purpose.
// The current project is process-wide (setProject): one CLI process works on one project.
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { CATALOG, PROJECTS, rel } from "../core/paths.mjs";
import { suggest } from "../core/suggest.mjs";

/** kind → {dir: folder name, file: the main file inside an item folder} */
export const KINDS = {
  character: { dir: "characters", file: "character.yaml" },
  prop: { dir: "props", file: "prop.yaml" },
  set: { dir: "sets", file: "set.yaml" },
  widget: { dir: "widgets", file: "widget.tsx" },
  motion: { dir: "motions", file: "motion.py" },
  sfx: { dir: "sfx", file: "item.yaml" },
  music: { dir: "music", file: "item.yaml" },
  media: { dir: "media", file: "item.yaml" },
  voice: { dir: "voices", file: "item.yaml" },
};
export const ID_RE = /^[a-z0-9_]+$/;

let PROJECT = null;
export const setProject = (p) => { PROJECT = p || null; forget(); };
export const currentProject = () => PROJECT;

const kindOf = (k) => { if (!KINDS[k]) throw new Error(`unknown catalog kind "${k}" (kinds: ${Object.keys(KINDS).join(", ")})${suggest(k, Object.keys(KINDS))}`); return KINDS[k]; };
const versions = (kind, id) => {
  const d = path.join(CATALOG, kindOf(kind).dir, id);
  return fs.existsSync(d) ? fs.readdirSync(d).filter((v) => /^\d+$/.test(v) && fs.existsSync(path.join(d, v, KINDS[kind].file))).map(Number).sort((a, b) => a - b) : [];
};
export const customDir = (p, kind, id) => path.join(PROJECTS, p, "custom", kindOf(kind).dir, id);
export const catalogDir = (kind, id, v) => path.join(CATALOG, kindOf(kind).dir, id, String(v));

// ------------------------------------------------------------------ lockfile
const lockFile = (p) => path.join(PROJECTS, p, "catalog.lock.yaml");
export function readLock(p) {
  const f = lockFile(p);
  if (!fs.existsSync(f)) return {};
  try { return YAML.parse(fs.readFileSync(f, "utf8")) ?? {}; } catch (er) { throw new Error(`${rel(f)}: invalid YAML: ${er.message}`); }
}
function writeLock(p, lock) {
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(lockFile(p), `# catalog versions this project uses (written on first use). Upgrade on purpose: node posts.mjs catalog upgrade ${p}\n${YAML.stringify(sorted)}`);
}

// ------------------------------------------------------------------ resolve
/** POSTS_AS="widget/pinball_sky=pinball@1;motion/x=y@2" (set by the golden check) → {"widget/pinball_sky": {id, v}} */
const asCatalog = () => Object.fromEntries(String(process.env.POSTS_AS ?? "").split(";").filter(Boolean).map((s) => {
  const [key, ref] = s.split("="), [id, v] = String(ref).split("@");
  return [key, { id, v: Number(v) }];
}));
/** where kind/id lives for the current project → {kind, id, dir, file, source: "custom"|"catalog", version} or null.
 *  pin=true writes the lockfile entry the first time a catalog item is used (pass it when the item is really used). */
export function resolve(kind, id, { pin = false, project = PROJECT } = {}) {
  const k = kindOf(kind);
  if (!ID_RE.test(String(id))) return null;
  const as = asCatalog()[`${kind}/${id}`];     // golden check: this id renders from that catalog version, not the project's copy
  if (as) { const dir = catalogDir(kind, as.id, as.v); return { kind, id, dir, file: path.join(dir, k.file), source: "catalog", version: as.v }; }
  if (project) {
    const d = customDir(project, kind, id);
    if (fs.existsSync(path.join(d, k.file))) return { kind, id, dir: d, file: path.join(d, k.file), source: "custom", version: null };
  }
  const vs = versions(kind, id);
  if (!vs.length) return null;
  let v = vs.at(-1);
  if (project && fs.existsSync(path.join(PROJECTS, project))) {
    const lock = readLock(project), key = `${kind}/${id}`;
    if (lock[key] != null) {
      v = Number(lock[key]);
      if (!vs.includes(v)) throw new Error(`projects/${project}/catalog.lock.yaml pins ${key} to version ${v}, but the catalog has only ${vs.join(", ")}. Fix: node posts.mjs catalog upgrade ${project} ${key}`);
    } else if (pin) { lock[key] = v; writeLock(project, lock); }
  }
  const dir = catalogDir(kind, id, v);
  return { kind, id, dir, file: path.join(dir, k.file), source: "catalog", version: v };
}

/** must exist (throws with a did-you-mean) */
export function need(kind, id, opts) {
  const r = resolve(kind, id, opts);
  if (!r) throw new Error(`no ${kind} "${id}" in ${PROJECT ? `projects/${PROJECT}/custom or ` : ""}the catalog${suggest(id, ids(kind))} — search: node posts.mjs lib <words> --type ${kind}`);
  return r;
}

let cache = null;
export const forget = () => { cache = null; };
/** every id of a kind visible to the current project (custom + catalog) */
export function ids(kind) {
  const k = kindOf(kind), out = new Set();
  const add = (base, versioned) => {
    if (!fs.existsSync(base)) return;
    for (const id of fs.readdirSync(base)) {
      if (id.startsWith("_") || !ID_RE.test(id)) continue;
      if (versioned ? versions(kind, id).length : fs.existsSync(path.join(base, id, k.file))) out.add(id);
    }
  };
  if (PROJECT) add(path.join(PROJECTS, PROJECT, "custom", k.dir), false);
  add(path.join(CATALOG, k.dir), true);
  return [...out].sort();
}
/** every item visible to the current project: [{kind, id, dir, file, source, version}] (cached until forget()) */
export function all() {
  if (cache) return cache;
  cache = Object.keys(KINDS).flatMap((kind) => ids(kind).map((id) => resolve(kind, id)));
  return cache;
}

// ------------------------------------------------------------------ versions / upgrade
export const catalogVersions = versions;

/** re-pin to the latest catalog version: one key ("prop/table") or all */
export function upgrade(p, key = null) {
  const lock = readLock(p), changed = [];
  for (const k of key ? [key] : Object.keys(lock)) {
    const [kind, id] = k.split("/");
    const vs = versions(kind, id);
    if (!vs.length) throw new Error(`catalog has no ${k}`);
    if (lock[k] !== vs.at(-1)) { changed.push(`${k}: ${lock[k] ?? "-"} → ${vs.at(-1)}`); lock[k] = vs.at(-1); }
  }
  writeLock(p, lock);
  return changed;
}

/** next free version folder for kind/id in the catalog (dream writes there) */
export const nextVersion = (kind, id) => (versions(kind, id).at(-1) ?? 0) + 1;

/** item.yaml next to the main file (widgets, motions, sfx, music, media, voices): metadata {name, description, tags, ...} */
export function meta(r) {
  const f = r.kind === "character" || r.kind === "prop" || r.kind === "set" ? r.file : path.join(r.dir, "item.yaml");
  if (!fs.existsSync(f)) return {};
  try { return YAML.parse(fs.readFileSync(f, "utf8")) ?? {}; } catch (er) { return { description: `(YAML error: ${er.message})` }; }
}
