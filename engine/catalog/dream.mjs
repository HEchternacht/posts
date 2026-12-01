// dream.mjs — the human's maintenance command: `posts dream promote|feedback|both`.
// It opens ONE Claude Code opus session (agents/curator.md, shown per ai.view: cli window, ui stream or both) that
//   promote : parametrizes each project custom item that is not promoted yet into a generic one, checks the origin still did not
//             change (compare), then writes it as the next catalog version (promote)
//   feedback: reads the open feedback rows + the transcripts of the runs they came from, fixes the cause (INFO line, engine fix),
//             marks them done
// The engine side is here: candidates(), promote(), compare(), feedbackDigest(), dreamPrompt().
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PROJECTS, ROOT, rel } from "../core/paths.mjs";
import { editYaml, readYaml } from "../core/yamldoc.mjs";
import { KINDS, ID_RE, customDir, catalogDir, nextVersion, catalogVersions, setProject } from "./catalog.mjs";
import { buildIndex } from "./index.mjs";
import { list as fbList } from "../feedback/store.mjs";
import { manual, fill } from "../agents/prompt.mjs";
import { bin } from "../media/research.mjs";

export const SCOPES = ["promote", "feedback", "both"];
export const SSIM_MIN = 0.98;     // a parametrized item must look the same in its origin project
const THREE_D = ["character", "prop", "set"];
export const GOLDEN = path.join(ROOT, "tests", "golden");

/** the metadata file of an item folder: the main yaml (3D) or item.yaml */
export const metaFile = (kind, dir) => path.join(dir, THREE_D.includes(kind) ? KINDS[kind].file : "item.yaml");

const projects = () => (fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS).filter((p) => fs.existsSync(path.join(PROJECTS, p, "project.yaml"))).sort() : []);
const filesOf = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort();

/** every project custom item not promoted yet, grouped (same id or same main-file content = one group) → [{key, items: [...]}] */
export function candidates({ project = null } = {}) {
  const items = [];
  for (const p of project ? [project] : projects()) for (const kind of Object.keys(KINDS)) {
    const base = path.join(PROJECTS, p, "custom", KINDS[kind].dir);
    if (!fs.existsSync(base)) continue;
    for (const id of fs.readdirSync(base)) {
      const dir = path.join(base, id), main = path.join(dir, KINDS[kind].file);
      if (!ID_RE.test(id) || !fs.existsSync(main)) continue;
      const meta = readYaml(metaFile(kind, dir), {}) ?? {};
      if (meta.promoted) continue;
      items.push({ kind, id, project: p, dir: rel(dir), files: filesOf(dir), description: meta.description ?? meta.name ?? "",
        hash: crypto.createHash("sha1").update(fs.readFileSync(main)).digest("hex").slice(0, 10) });
    }
  }
  const groups = [];
  for (const it of items) {
    const g = groups.find((x) => x.kind === it.kind && x.items.some((o) => o.id === it.id || o.hash === it.hash));
    if (g) g.items.push(it); else groups.push({ kind: it.kind, key: `${it.kind}/${it.id}`, items: [it] });
  }
  return groups;
}

function copyDir(src, dst) {     // file by file (fs.cpSync crashes node on Windows with non-ASCII paths)
  for (const f of filesOf(src)) { fs.mkdirSync(path.dirname(path.join(dst, f)), { recursive: true }); fs.copyFileSync(path.join(src, f), path.join(dst, f)); }
}

/**
 * project custom item → catalog/<kind>/<id>/<N>/ (the next version); the origin gets promoted: <id>@<N>; the index is rebuilt.
 * as = a generic id; golden = a still (png) kept as tests/golden/<kind>/<id>@<N>.png, at = "<scene>:<beat>" the origin beat it shows
 * (kept next to it as .json: `posts test` renders it again from the catalog version); same = "<id>@<N>": a duplicate of an
 * already promoted version (only marks the origin).
 */
export function promote(p, kind, id, { as = null, golden = null, at = null, same = null } = {}) {
  if (!KINDS[kind]) throw new Error(`unknown kind "${kind}" (kinds: ${Object.keys(KINDS).join(", ")})`);
  const src = customDir(p, kind, id);
  if (!fs.existsSync(path.join(src, KINDS[kind].file))) throw new Error(`no ${kind} "${id}" in ${rel(src)} (missing ${KINDS[kind].file})`);
  const mark = (v) => editYaml(metaFile(kind, src), (d) => { d.set("promoted", v); });
  if (same) {
    const m = String(same).match(/^([a-z0-9_]+)@(\d+)$/);
    if (!m || !catalogVersions(kind, m[1]).includes(Number(m[2]))) throw new Error(`--same ${same}: no catalog ${kind} ${m?.[1] ?? same} version ${m?.[2] ?? "?"} (format <id>@<N>)`);
    mark(same);
    return { id: m[1], version: Number(m[2]), dir: catalogDir(kind, m[1], m[2]), same: true };
  }
  const nid = as ?? id;
  if (!ID_RE.test(nid)) throw new Error(`--as "${nid}": lowercase letters, digits and _ only`);
  if (golden && !fs.existsSync(golden)) throw new Error(`--golden ${golden}: no such file`);
  const use = String(at ?? "").match(/^([\w-]+):(\d+)$/);
  if (golden && !use) throw new Error(`--golden needs --at <scene>:<beat> (the origin beat the still shows, e.g. --at s2:3; got "${at ?? ""}")`);
  const v = nextVersion(kind, nid), dst = catalogDir(kind, nid, v);
  copyDir(src, dst);
  editYaml(metaFile(kind, dst), (d) => { d.delete("promoted"); d.set("version", v); d.set("origin", `${p}/${id}`); d.set("promoted_at", new Date().toISOString().slice(0, 10)); });
  mark(`${nid}@${v}`);
  let g = null;
  if (golden) {
    g = path.join(GOLDEN, KINDS[kind].dir, `${nid}@${v}.png`);
    fs.mkdirSync(path.dirname(g), { recursive: true });
    fs.copyFileSync(golden, g);
    fs.writeFileSync(g.replace(/\.png$/, ".json"), JSON.stringify({ kind, id: nid, version: v, project: p, as: id, scene: use[1], beat: Number(use[2]) }, null, 2) + "\n");
  }
  buildIndex();
  return { id: nid, version: v, dir: dst, golden: g };
}

/** SSIM of two stills (the second is scaled to the first) → {ssim, ok} */
export function compare(a, b) {
  for (const f of [a, b]) if (!fs.existsSync(f)) throw new Error(`compare: no such file ${f}`);
  const r = spawnSync(bin("ffmpeg"), ["-hide_banner", "-i", a, "-i", b, "-lavfi", "[1:v][0:v]scale2ref[b][a];[a][b]ssim", "-f", "null", "-"], { encoding: "utf8" });
  const m = String(r.stderr).match(/All:([\d.]+)/);
  if (r.status !== 0 || !m) throw new Error(`compare: ffmpeg ssim failed (exit ${r.status}):\n${String(r.stderr).slice(-1500)}`);
  const ssim = Number(m[1]);
  return { ssim, ok: ssim >= SSIM_MIN };
}

/** every golden still (tests/golden/<dir>/<id>@<N>.json + .png): its origin beat rendered again with the item taken from that
 *  catalog version (POSTS_AS), compared by SSIM. A golden whose origin project is gone is skipped.
 *  @returns {{name, ok, ssim?, skip?, error?}[]} */
export async function goldenCheck({ log = () => {} } = {}) {
  const { handle } = await import("../stage/prepare.mjs");
  const { still } = await import("../render/takes.mjs");
  const out = [], files = fs.existsSync(GOLDEN) ? fs.readdirSync(GOLDEN, { recursive: true }).map(String).filter((f) => f.endsWith(".json")).sort() : [];
  for (const f of files) {
    const g = JSON.parse(fs.readFileSync(path.join(GOLDEN, f), "utf8")), name = f.replace(/\\/g, "/").replace(/\.json$/, "");
    const dir = path.join(PROJECTS, g.project);
    if (!fs.existsSync(path.join(dir, "project.yaml"))) { out.push({ name, ok: true, skip: `origin project ${g.project} is gone` }); continue; }
    const prev = process.env.POSTS_AS;
    process.env.POSTS_AS = `${g.kind}/${g.as}=${g.id}@${g.version}`;
    try {
      setProject(g.project);
      const r = await still(handle(dir), { scene: g.scene, beat: g.beat });
      out.push({ name, ...compare(path.join(GOLDEN, f.replace(/\.json$/, ".png")), r.out) });
    } catch (e) {
      out.push({ name, ok: false, error: e.message });
    } finally {
      if (prev == null) delete process.env.POSTS_AS; else process.env.POSTS_AS = prev;
    }
    log(`${out.at(-1).ok ? "✓" : "✗"} ${name}\n`);
  }
  return out;
}

/** the transcripts of a run (projects/<p>/logs/ai/calls.jsonl) */
function transcripts(project, run) {
  if (!project || !run) return [];
  const f = path.join(PROJECTS, project, "logs", "ai", "calls.jsonl");
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((c) => c?.run === run && c.transcript).map((c) => c.transcript).filter((t, i, a) => a.indexOf(t) === i);
}

/** open feedback → the text the dream session gets: reported rows with their transcripts, lookups grouped by role + file */
export function feedbackDigest({ project = null, limit = 500 } = {}) {
  const rows = fbList({ project, limit });
  const told = rows.filter((r) => r.kind !== "lookup"), looks = rows.filter((r) => r.kind === "lookup");
  const out = [];
  for (const r of told) {
    const t = transcripts(r.project, r.run);
    out.push(`- #${r.id} ${r.kind} [${r.who ?? "?"}${r.project ? `@${r.project}` : ""}] ${r.text}${t.length ? `\n    transcripts: ${t.join(" ")}` : ""}`);
  }
  const g = {};
  for (const r of looks) { const k = `${r.who ?? "?"} read ${r.file ?? r.text}`; (g[k] ??= []).push(r); }
  const lk = Object.entries(g).sort((a, b) => b[1].length - a[1].length);
  if (lk.length) {
    out.push("", "LOOKUPS (an agent read engine/ or agents/: its manual lacked something) — count, who, what, ids:");
    for (const [k, l] of lk.slice(0, 40)) out.push(`- ${l.length}× ${k}  ids: ${l.map((r) => r.id).join(",")}${transcripts(l[0].project, l[0].run).length ? `\n    e.g. ${transcripts(l[0].project, l[0].run)[0]}` : ""}`);
    if (lk.length > 40) out.push(`- … ${lk.length - 40} more groups (node posts.mjs feedback list --kind lookup)`);
  }
  return { text: out.join("\n"), rows: told.length, lookups: looks.length };
}

/** the candidates as prompt lines */
export function candidateLines(groups) {
  return groups.map((g) => `- ${g.key}: ${g.items.map((i) => `${i.project} (${i.dir}: ${i.files.join(", ")}${i.description ? ` — ${i.description}` : ""})`).join(" | ")}`).join("\n");
}

/** the whole dream task: curator manual + the phase(s) of the scope with their lists */
export function dreamPrompt(scope, { project = null } = {}) {
  if (!SCOPES.includes(scope)) throw new Error(`dream ${SCOPES.join("|")} (got "${scope ?? ""}")`);
  const JOB = { promote: "PROMOTE project custom items to the common catalog (only that: no feedback fixing).",
    feedback: "FEEDBACK: fix what the agents and the human reported (only that: no promoting).",
    both: "two jobs: PROMOTE project custom items to the common catalog, then FEEDBACK: fix what the agents and the human reported." };
  const m = manual("curator"), blocks = [fill(m.body, { job: JOB[scope] })];
  const refs = m.meta.refs.map((r) => fs.readFileSync(path.join(ROOT, "agents", "reference", `${r}.md`), "utf8"));
  const has = { promote: 0, feedback: 0 };
  if (scope !== "feedback") {
    const g = candidates({ project });
    has.promote = g.length;
    blocks.push(fill(m.phases.promote, { candidates: g.length ? candidateLines(g) : "(none: every custom item is promoted already)" }), ...refs);
  }
  if (scope !== "promote") {
    const d = feedbackDigest({ project });
    has.feedback = d.rows + d.lookups;
    blocks.push(fill(m.phases.feedback, { feedback: d.text || "(none open)" }));
  }
  return { prompt: blocks.join("\n\n"), ...has };
}
