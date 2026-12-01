// library.mjs — 3D items (character, prop, set): validate the YAML, inline recipes for Blender, build .blend + thumb.png.
// WHERE an item lives comes from catalog.mjs (project custom first, then the pinned catalog version).
//   character.yaml  look of a person (every character shares the teacher rig → engine/blender/teacher_anim.py)
//   prop.yaml       a thing built from primitives (or an imported model, decimated to low poly)
//   set.yaml        a place: floor/walls or ground + props placed on it, marks to stand on
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { ENGINE, rel } from "../core/paths.mjs";
import { suggest } from "../core/suggest.mjs";
import { resolve, ids, forget, customDir, catalogDir, currentProject, meta, KINDS } from "./catalog.mjs";
import { runBlender } from "../blender/run.mjs";

export const TYPES3D = ["character", "prop", "set"];
const KIT = ["kit.py", "build_asset.py", "character.py"].map((f) => path.join(ENGINE, "blender", f));

export const SHAPES = ["box", "cylinder", "cone", "sphere", "wedge", "torus", "plane", "pie", "text"];
const PIVOT_KEYS = ["at", "parent", "spin", "swing", "open", "wobble", "bump"];
const PART_KEYS = ["shape", "size", "at", "rot", "color", "glow", "top", "segs", "mirror", "array", "rough", "metal", "group", "alpha", "text", "wrap", "font", "arc", "start", "screen"];
const MARCH_KEYS = ["path", "count", "speed", "parts", "phase", "bob", "jitter", "smooth"];
const LIGHT_KEYS = ["at", "power", "color", "kind", "size"];
export const LIGHTINGS = ["day", "sunset", "night", "interior", "studio", "overcast"];
const LOOK_KEYS = ["skin", "hair", "beard", "brows", "glasses", "hat", "top", "bottom", "hold", "belly", "height", "seed", "colors"];
export const LOOK_VALUES = {
  hair: ["wild", "short", "long", "bun", "ponytail", "curly", "buzz", "bald"], beard: ["none", "full", "mustache", "goatee"],
  hat: ["none", "cap", "beanie", "bowler"], top: ["jacket", "sweater", "tshirt", "apron", "dress"], bottom: ["pants", "skirt"],
  hold: ["pointer", "cup", "book", "phone", "none"], brows: ["friendly", "flat", "angry"],
};
const COLOR_KEYS = ["top", "shirt", "tie", "pants", "shoes", "patch", "apron", "accent", "hat"];
const META_KEYS = ["name", "tags", "description", "source", "credit", "license", "promoted", "origin", "version", "promoted_at"];

export class AssetError extends Error {}

const readYaml = (f) => {
  try { return YAML.parse(fs.readFileSync(f, "utf8")) ?? {}; }
  catch (e) { throw new AssetError(`YAML error in ${rel(f)}: ${e.message}`); }
};

/** every 3D item visible to the current project: {id, type, name, tags, description, dir, file, thumb, built, source, version} */
export function listAssets(type = null) {
  return TYPES3D.filter((t) => !type || t === type).flatMap((t) => ids(t).map((id) => [id, resolve(t, id)]).filter(([, r]) => r).map(([id, r]) => {     // an item removed while listing is skipped
    const y = meta(r), thumb = path.join(r.dir, "thumb.png");
    return { id, type: t, name: y.name ?? id, tags: (y.tags ?? []).map(String), description: y.description ?? "", dir: r.dir, file: r.file,
      thumb: fs.existsSync(thumb) ? thumb : null, built: isBuilt(r, y), source: r.source, version: r.version };
  }));
}
export const getAsset = (id, type) => (resolve(type, String(id)) ? listAssets(type).find((a) => a.id === String(id)) : null);
export const didYouMean = (id, type) => suggest(id, ids(type));

// ------------------------------------------------------------------ validation
function checkParts(parts, where, errs) {
  (parts ?? []).forEach((p, i) => {
    const w = `${where} part ${i + 1}`;
    if (!p || typeof p !== "object") return errs.push(`${w}: must be a mapping {shape: box, size: [x, y, z], ...}`);
    for (const k of Object.keys(p)) if (!PART_KEYS.includes(k)) errs.push(`${w}: unknown key "${k}"${suggest(k, PART_KEYS)}`);
    if (!SHAPES.includes(p.shape ?? "box")) errs.push(`${w}: shape "${p.shape}" — use ${SHAPES.join(", ")}${suggest(p.shape, SHAPES)}`);
    if (p.size != null && !(typeof p.size === "number" || (Array.isArray(p.size) && p.size.length >= 1 && p.size.length <= 3 && p.size.every((x) => typeof x === "number"))))
      errs.push(`${w}: size must be [x, y, z] metres (or [diameter, height] for round shapes)`);
    if (p.at != null && !(Array.isArray(p.at) && (p.at.length === 2 || p.at.length === 3))) errs.push(`${w}: at must be [x, y] or [x, y, z]`);
  });
}

export function validateAsset(type, y, where) {
  const errs = [];
  if (type === "prop") {
    const keys = [...META_KEYS, "parts", "lights", "model", "height", "max_faces", "pivots", "groups", "poses", "show_pose", "clock", "march"];
    for (const k of Object.keys(y)) if (!keys.includes(k)) errs.push(`${where}: unknown key "${k}"${suggest(k, keys)}`);
    const groups = new Set((y.parts ?? []).map((p) => p?.group).filter(Boolean));
    for (const [g, pv] of Object.entries(y.pivots ?? {})) {
      for (const k of Object.keys(pv ?? {})) if (!PIVOT_KEYS.includes(k)) errs.push(`${where} pivots.${g}: unknown key "${k}"${suggest(k, PIVOT_KEYS)}`);
      if (!Array.isArray(pv?.at) || pv.at.length !== 3) errs.push(`${where} pivots.${g}: needs at: [x, y, z] (the hinge / axle point)`);
      if (pv?.parent && !(y.pivots ?? {})[pv.parent]) errs.push(`${where} pivots.${g}: parent "${pv.parent}" is not a pivot`);
    }
    for (const g of groups) if (!(y.pivots ?? {})[g] && !(y.groups ?? {})[g]) errs.push(`${where}: parts use group "${g}" but pivots.${g} (or groups.${g}) is missing`);
    if (!y.model && (!Array.isArray(y.parts) || !y.parts.length)) errs.push(`${where}: needs "parts:" (a list of shapes) or "model:" (an imported .glb/.blend/.fbx/.obj next to prop.yaml)`);
    if (y.model && !/\.(glb|gltf|blend|fbx|obj)$/i.test(String(y.model))) errs.push(`${where}: model must be a .glb .gltf .blend .fbx or .obj file`);
    if (y.parts) checkParts(y.parts, where, errs);
    (Array.isArray(y.march) ? y.march : y.march != null ? [null] : []).forEach((m, i) => {
      const w = `${where} march ${i + 1}`;
      if (!m || typeof m !== "object") return errs.push(`${w}: must be {path, count, speed, parts}`);
      for (const k of Object.keys(m)) if (!MARCH_KEYS.includes(k)) errs.push(`${w}: unknown key "${k}"${suggest(k, MARCH_KEYS)}`);
      if (!Array.isArray(m.path) || m.path.length < 3 || !m.path.every((p) => Array.isArray(p) && p.length === 3)) errs.push(`${w}: path needs 3+ points [x, y, z] (a closed loop)`);
      if (!Array.isArray(m.parts) || !m.parts.length) errs.push(`${w}: parts: the shapes of ONE walker (feet at z=0, facing +x)`);
      else checkParts(m.parts, w, errs);
    });
    (y.lights ?? []).forEach((l, i) => { for (const k of Object.keys(l ?? {})) if (!LIGHT_KEYS.includes(k)) errs.push(`${where} light ${i + 1}: unknown key "${k}"${suggest(k, LIGHT_KEYS)}`); });
  } else if (type === "character") {
    const keys = [...META_KEYS, "base", "look", "blend", "collection"];
    for (const k of Object.keys(y)) if (!keys.includes(k)) errs.push(`${where}: unknown key "${k}"${suggest(k, keys)}`);
    const look = y.look ?? {};
    for (const k of Object.keys(look)) if (!LOOK_KEYS.includes(k)) errs.push(`${where} look: unknown key "${k}"${suggest(k, LOOK_KEYS)}`);
    for (const [k, vals] of Object.entries(LOOK_VALUES)) {
      let v = look[k];
      if (k === "hair" && v && typeof v === "object") v = v.style;
      if (v != null && !vals.includes(String(v))) errs.push(`${where} look.${k}: "${v}" — use ${vals.join(", ")}${suggest(v, vals)}`);
    }
    for (const k of Object.keys(look.colors ?? {})) if (!COLOR_KEYS.includes(k)) errs.push(`${where} look.colors: unknown "${k}" — use ${COLOR_KEYS.join(", ")}${suggest(k, COLOR_KEYS)}`);
  } else if (type === "set") {
    const keys = [...META_KEYS, "kind", "size", "floor", "walls", "ground", "ceiling", "lighting", "items", "parts", "lights", "marks"];
    for (const k of Object.keys(y)) if (!keys.includes(k)) errs.push(`${where}: unknown key "${k}"${suggest(k, keys)}`);
    if (y.kind && !["interior", "exterior"].includes(y.kind)) errs.push(`${where}: kind must be interior | exterior`);
    if (y.lighting && !LIGHTINGS.includes(y.lighting)) errs.push(`${where}: lighting "${y.lighting}" — use ${LIGHTINGS.join(", ")}${suggest(y.lighting, LIGHTINGS)}`);
    (y.items ?? []).forEach((it, i) => {
      const w = `${where} item ${i + 1}`;
      if (!it?.asset) return errs.push(`${w}: needs asset: <prop id>`);
      if (!resolve("prop", String(it.asset))) errs.push(`${w}: prop "${it.asset}" not found${didYouMean(it.asset, "prop")} — create it: node posts.mjs asset new prop ${it.asset}`);
      if (!Array.isArray(it.at) || it.at.length < 2) errs.push(`${w}: needs at: [x, y] (metres; x = left/right, y = depth, 0 = front of the stage)`);
      for (const k of Object.keys(it)) if (!["asset", "at", "rot", "scale", "repeat", "id", "screen"].includes(k)) errs.push(`${w}: unknown key "${k}"`);
    });
    checkParts(y.parts, where, errs);
  }
  return errs;
}

/** load + validate; pins the catalog version for the current project */
export function loadAsset(type, id) {
  const r = resolve(type, String(id), { pin: true });
  if (!r) throw new AssetError(`no ${type} "${id}"${didYouMean(id, type)} — search: node posts.mjs lib <words> --type ${type}`);
  const y = readYaml(r.file);
  const errs = validateAsset(type, y, rel(r.file));
  if (errs.length) throw new AssetError(`${errs.length} problem(s):\n  - ${errs.join("\n  - ")}`);
  if (type === "prop" && y.model) {
    y.model = path.resolve(r.dir, String(y.model));
    if (!fs.existsSync(y.model)) throw new AssetError(`${rel(r.file)}: model file not found: ${y.model}`);
  }
  return { ...r, type, y };
}

/** set spec for Blender: prop recipes inlined */
export function resolveSet(id) {
  const { y } = loadAsset("set", id);
  return { ...y, items: (y.items ?? []).map((it) => ({ ...it, recipe: loadAsset("prop", String(it.asset)).y })) };
}

/** {blend, collection} of a character (build it first if needed) */
export function characterFiles(id) {
  const { y, dir } = loadAsset("character", id);
  return { blend: path.join(dir, y.blend ?? `${id}.blend`), collection: y.collection ?? id };
}

// ------------------------------------------------------------------ building
const hashOf = (type, id, y) => crypto.createHash("sha1").update(JSON.stringify([type, id, y, type === "set" ? resolveSet(id).items.map((i) => i.recipe) : 0]))
  .update(KIT.map((f) => fs.readFileSync(f)).join("")).digest("hex").slice(0, 16);

function isBuilt(r, y) {
  if (y.blend) return fs.existsSync(path.join(r.dir, y.blend));
  return fs.existsSync(path.join(r.dir, "thumb.png")) && fs.existsSync(path.join(r.dir, ".hash"));
}

export function needsBuild(type, id) {
  const a = loadAsset(type, id);
  if (a.y.blend && fs.existsSync(path.join(a.dir, a.y.blend)) && fs.existsSync(path.join(a.dir, "thumb.png"))) return false;
  // a catalog version is frozen (pinned by old projects): built once when its files are missing, never rebuilt because the builder
  // code changed (only `asset build --force` does that, on purpose)
  if (a.source === "catalog") return !(fs.existsSync(path.join(a.dir, "thumb.png")) && fs.existsSync(path.join(a.dir, `${id}.blend`)));
  const hf = path.join(a.dir, ".hash");
  return !(fs.existsSync(hf) && fs.readFileSync(hf, "utf8") === hashOf(type, id, a.y) && fs.existsSync(path.join(a.dir, "thumb.png")));
}

export async function buildAsset(type, id, { force = false } = {}) {
  const a = loadAsset(type, id);
  const thumb = path.join(a.dir, "thumb.png");
  if (!force && !needsBuild(type, id)) return { id, type, thumb, cached: true };
  const t0 = Date.now();
  if (type === "prop") {
    await runBlender("build_asset.py", { kind: "prop", id, recipe: a.y, blend: path.join(a.dir, `${id}.blend`), thumb, description: a.y.description ?? "" }, { label: `prop ${id}` });
  } else if (type === "character") {
    if (a.y.blend) throw new AssetError(`character "${id}" is prebuilt (${a.y.blend}): edit its own build scripts`);
    await runBlender("build_asset.py", { kind: "character", id, collection: id, look: a.y.look ?? {}, blend: path.join(a.dir, `${id}.blend`), thumb, width: 384, height: 640, description: a.y.description ?? "" }, { label: `character ${id}` });
  } else {
    for (const it of a.y.items ?? []) await buildAsset("prop", String(it.asset));
    await runBlender("build_asset.py", { kind: "set", id, spec: resolveSet(id), blend: path.join(a.dir, `${id}.blend`), thumb, width: 768, height: 512 }, { label: `set ${id}` });
  }
  fs.writeFileSync(path.join(a.dir, ".hash"), hashOf(type, id, a.y));
  forget();
  return { id, type, thumb, cached: false, secs: Math.round((Date.now() - t0) / 1000), source: a.source };
}

// ------------------------------------------------------------------ new items (project custom by default)
const TEMPLATES = {
  prop: (id) => `# ${id} — a prop. Units: metres; it stands on the floor at (0, 0); x = width, y = depth, z = up. The camera looks from -y.
name: "${id}"
tags: [${id}]
description: "describe it in one line"
parts:
  - { shape: box, size: [0.8, 0.5, 0.75], color: wood }            # no "at" = resting on the floor, centred
  - { shape: cylinder, size: [0.06, 0.7], at: [0.33, 0.2, 0.35], color: darkwood, mirror: x }   # [diameter, height]
`,
  character: (id) => `# ${id} — a character (same rig + animations as every character).
name: "${id}"
tags: [person]
description: "who they are, in one line"
look:
  skin: "#c68863"
  hair: { style: short, color: "#3b2a1a" }    # wild short long bun ponytail curly buzz bald
  beard: none                                 # none full mustache goatee
  glasses: false
  hat: none                                   # none cap beanie bowler
  top: sweater                                # jacket sweater tshirt apron dress
  bottom: pants                               # pants skirt
  hold: none                                  # pointer cup book phone none
  belly: 0.3                                  # 0..1
  height: 1.0                                 # 0.85..1.1
  colors: { top: "#2e6b4f", pants: "#2b2b35", shoes: "#1a1a1a" }
`,
  set: (id) => `# ${id} — a set (place). Units: metres. x = left(-)/right(+), y = depth (0 = front of the stage). People stand near y = 1.5.
name: "${id}"
tags: [${id}]
description: "the place in one line"
kind: interior          # interior (floor + walls) | exterior (ground + sky)
size: [8, 6]            # width, depth
floor: { color: wood }
walls: { color: cream, height: 3.2 }
lighting: interior      # day sunset night interior studio overcast
items:
  - { asset: table, at: [-2, 3] }
marks: { left: [-0.8, 1.5], right: [0.8, 1.5] }
`,
};

/** create a new 3D item in the current project's custom/ (or the catalog, version 1, with toCatalog) */
export function newAsset(type, id, { from = null, toCatalog = false } = {}) {
  if (!TYPES3D.includes(type)) throw new AssetError(`asset type must be one of ${TYPES3D.join(", ")}${suggest(type, TYPES3D)}`);
  if (!/^[a-z0-9_]+$/.test(id)) throw new AssetError(`asset id "${id}": use lowercase letters, digits and _ (e.g. coffee_cup)`);
  const p = currentProject();
  if (!toCatalog && !p) throw new AssetError(`asset new needs a project (--project <p>): new items go to projects/<p>/custom/. The common catalog only grows through: node posts.mjs dream`);
  const dir = toCatalog ? catalogDir(type, id, 1) : customDir(p, type, id);
  const file = path.join(dir, KINDS[type].file);
  if (fs.existsSync(file)) throw new AssetError(`${rel(file)} already exists`);
  if (!toCatalog && resolve(type, id, { project: null })) console.log(`note: the catalog already has ${type} "${id}"; this project's custom copy will win`);
  let text = TEMPLATES[type](id);
  if (from) {
    const src = resolve(type, from);
    if (!src) throw new AssetError(`no ${type} "${from}" to copy${didYouMean(from, type)}`);
    text = `# ${id} — copy of ${from}\n` + fs.readFileSync(src.file, "utf8").replace(/^#.*\n/, "").replace(/^name:.*$/m, `name: "${id}"`).replace(/^promoted:.*\n/m, "");
    if (type === "character" && /^blend:/m.test(text)) throw new AssetError(`"${from}" is a prebuilt character (blend:); copy its look by hand`);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, text);
  forget();
  return file;
}
