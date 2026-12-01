// storage.mjs — where the heavy files of a project live (posts.config.yaml storage:).
//   policy local (default): everything stays in projects/<name>/.
//   policy cloud: after each final the heavy, re-creatable folders (storage.offload) move to the cloud; projects/<name>/cloud.json
//   remembers what is where, and a command that needs a folder back pulls it (ensureLocal). Handoffs still verify (contracts.mjs).
// Backends: folder = a synced folder (Google Drive for desktop: G:/My Drive/posts), rclone = an rclone remote (gdrive:posts).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cfg } from "./config.mjs";

export const GROUPS = {
  frames: ["build/shots", "build/shots-draft", "lang/*/build/shots", "lang/*/build/shots-draft"],
  takes: ["takes", "lang/*/takes"],
  versions: ["out/versions"],
};
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

/** a language version folder (projects/x/lang/en) → the source project + its prefix */
function locate(dir) {
  return path.basename(path.dirname(dir)) === "lang" ? { root: path.dirname(path.dirname(dir)), prefix: `lang/${path.basename(dir)}/` } : { root: dir, prefix: "" };
}
const mfile = (root) => path.join(root, "cloud.json");
export const manifest = (dir) => { try { return JSON.parse(fs.readFileSync(mfile(locate(dir).root), "utf8")); } catch { return {}; } };
const saveManifest = (root, m) => (Object.keys(m).length ? fs.writeFileSync(mfile(root), JSON.stringify(m, null, 1)) : fs.rmSync(mfile(root), { force: true }));

function du(d) {
  let n = 0, list = [];
  for (const f of fs.readdirSync(d, { recursive: true })) { const s = fs.statSync(path.join(d, String(f))); if (s.isFile()) { n += s.size; list.push(`${f}:${s.size}`); } }
  return { bytes: n, sha: sha(list.sort().join()) };
}
/** real folders of a group (junctions = shared caches of timing "fit" versions: skipped) */
function expand(root, pattern) {
  const [head, , ...tail] = pattern.split("/");
  const rels = pattern.includes("*") ? (fs.existsSync(path.join(root, head)) ? fs.readdirSync(path.join(root, head)).map((x) => [head, x, ...tail].join("/")) : []) : [pattern];
  return rels.filter((r) => { try { const s = fs.lstatSync(path.join(root, r)); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } });
}

function backend() {
  if (cfg("storage.backend") === "rclone") {
    const remote = cfg("storage.rclone_remote");
    const rclone = (a) => { const r = spawnSync("rclone", a, { encoding: "utf8" }); if (r.error || r.status) throw new Error(`rclone ${a[0]}: ${r.error?.message ?? r.stderr.slice(-800)}  (install: winget install Rclone.Rclone, then: rclone config → a "drive" remote)`); };
    return { where: (k) => `${remote}/${k}`, put: (src, k) => rclone(["move", src, `${remote}/${k}`, "--delete-empty-src-dirs"]), get: (k, dst) => rclone(["move", `${remote}/${k}`, dst, "--delete-empty-src-dirs"]) };
  }
  const base = cfg("storage.cloud_dir");
  if (!base) throw new Error(`storage.cloud_dir is empty — set it to your Google Drive folder (install Google Drive for desktop; e.g. G:/My Drive/posts) in posts.config.yaml or the UI Settings`);
  if (!fs.existsSync(path.dirname(path.resolve(base)))) throw new Error(`storage.cloud_dir: ${base} not found (is Google Drive for desktop running?)`);
  // rename when on the same disk; else copy file by file (fs.cpSync crashes Node on Windows with big folders), keeping mtimes
  const copy = (a, b) => {
    fs.mkdirSync(b, { recursive: true });
    for (const e of fs.readdirSync(a, { withFileTypes: true })) {
      const x = path.join(a, e.name), y = path.join(b, e.name);
      if (e.isDirectory()) copy(x, y);
      else { fs.copyFileSync(x, y); const s = fs.statSync(x); fs.utimesSync(y, s.atime, s.mtime); }
    }
  };
  const move = (a, b) => {
    fs.mkdirSync(path.dirname(b), { recursive: true });
    if (!fs.existsSync(b)) try { return fs.renameSync(a, b); } catch {}
    copy(a, b); fs.rmSync(a, { recursive: true, force: true });
  };
  return { where: (k) => path.join(base, k), put: (src, k) => move(src, path.join(base, k)), get: (k, dst) => move(path.join(base, k), dst) };
}

/** move the heavy folders of a project (+ its language versions) to the cloud. @returns {{moved: {rel, bytes}[], bytes}} */
export function offload(dir, { groups = cfg("storage.offload"), log = () => {} } = {}) {
  const { root } = locate(dir), name = path.basename(root), m = manifest(root), be = backend(), moved = [];
  for (const g of groups) for (const pat of GROUPS[g] ?? []) for (const rel of expand(root, pat)) {
    const abs = path.join(root, rel), info = du(abs);
    if (!info.bytes) continue;
    const key = `${name}/${rel}`;
    log(`  ↑ ${rel} (${(info.bytes / 1e6).toFixed(0)} MB) → ${be.where(key)}\n`);
    be.put(abs, key);
    m[rel] = { ...info, at: new Date().toISOString(), where: be.where(key) };
    moved.push({ rel, bytes: info.bytes });
    saveManifest(root, m);
  }
  return { moved, bytes: moved.reduce((a, x) => a + x.bytes, 0) };
}

/** bring folders back (all, or those under `rel`). @returns {string[]} pulled */
export function pull(dir, rel = null, { log = () => {} } = {}) {
  const { root, prefix } = locate(dir), m = manifest(root), want = rel == null ? null : prefix + rel;
  const keys = Object.keys(m).filter((k) => want == null || k === want || k.startsWith(want + "/") || want.startsWith(k + "/"));
  if (!keys.length) return [];
  const be = backend();
  for (const k of keys) {
    log(`  ↓ ${k} (${(m[k].bytes / 1e6).toFixed(0)} MB) ← ${m[k].where}\n`);
    be.get(`${path.basename(root)}/${k}`, path.join(root, k));
    delete m[k];
    saveManifest(root, m);
  }
  return keys;
}

/** before reading/writing `rel` of dir: pull it if it lives in the cloud (no-op otherwise) */
export const ensureLocal = (dir, rel) => (Object.keys(manifest(dir)).length ? pull(dir, rel, { log: (s) => process.stdout.write(s) }) : []);

/** the manifest entry for a path, as a contracts FileRef (so handoffs of offloaded folders still verify) */
export function cloudRef(dir, rel) {
  const e = manifest(dir)[rel.replace(/\/$/, "")];
  return e ? { path: rel, bytes: e.bytes, sha: e.sha, cloud: true } : null;
}
