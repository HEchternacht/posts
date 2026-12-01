// server.mjs — the studio (node posts.mjs ui → http://localhost:4747, local only). The control center of every project.
// It never renders anything itself: every action runs the same CLI an agent uses (`node posts.mjs …`) as a job — one job per
// project (409 when busy), Stop kills the whole process tree. Pipeline runs started anywhere (terminal, UI) show through
// state.json running.pid + logs/run.log (read by byte offset). Secrets: only "is this key set" booleans leave the server.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import YAML from "yaml";
import { ROOT, PROJECTS, CATALOG, DATA, rel } from "../core/paths.mjs";
import { SCHEMA, config, saveConfig, cfg } from "../core/config.mjs";
import { listProjects } from "../cli/project.mjs";
import { spec, setSpec, mode, SPEC_KEYS } from "../pipeline/spec.mjs";
import { readState, updateState, running, PHASES, nextPhase } from "../pipeline/state.mjs";
import * as approvals from "../agents/approvals.mjs";
import * as fb from "../feedback/store.mjs";
import { report } from "../feedback/report.mjs";
import { items as catalogItems } from "../catalog/index.mjs";
import { setProject, readLock, KINDS } from "../catalog/catalog.mjs";
import { candidates, feedbackDigest } from "../catalog/dream.mjs";
import { loadTakes, loadQa, picksSig } from "../render/takes.mjs";
import { loadResearch, bin } from "../media/research.mjs";
import { addUserAsset } from "../media/userlib.mjs";
import { buildIndex } from "../catalog/index.mjs";
import { findBlender } from "../blender/run.mjs";
import { SOURCES } from "../media/sources.mjs";
import { editYaml } from "../core/yamldoc.mjs";
import { enhance } from "../pipeline/enhance.mjs";
import { killWindows } from "../pipeline/run.mjs";

const UI = path.join(ROOT, "ui"), CLI = path.join(ROOT, "posts.mjs");
const EDITABLE = ["idea.md", "script.md", "shots.md", "research.yaml", "design.yaml", "script.yaml"];
const FILE_ROOTS = [PROJECTS, CATALOG, path.join(ROOT, "tests", "golden"), UI].map((r) => path.resolve(r) + path.sep);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm",
  ".mov": "video/quicktime", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".srt": "text/plain; charset=utf-8", ".json": "application/json",
  ".yaml": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".tsx": "text/plain; charset=utf-8", ".py": "text/plain; charset=utf-8" };
const KEYS = ["GRADIUM_API_KEY", ...SOURCES.filter((s) => s.key).map((s) => s.key)];

const err = (status, message) => Object.assign(new Error(message), { status });
const pdir = (p) => { if (!listProjects().includes(p)) throw err(404, `no project "${p}"`); return path.join(PROJECTS, p); };
export const fileUrl = (abs) => `/files/${path.relative(ROOT, abs).replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/")}?v=${Math.round(fs.statSync(abs).mtimeMs)}`;
const maybe = (abs) => (abs && fs.existsSync(abs) ? fileUrl(abs) : null);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const readY = (f) => { try { return YAML.parse(fs.readFileSync(f, "utf8")) ?? {}; } catch { return {}; } };
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);

// ------------------------------------------------------------------ jobs (one per project)
const jobs = new Map(), procs = new Map();
let seq = 0;
/** start `node posts.mjs <args>` for a project ("_dream", "_lib" for none) */
export function runJob(project, args) {
  const busy = [...jobs.values()].find((j) => !j.done && j.project === project);
  if (busy) throw err(409, `"${project}" is busy with: posts ${busy.args.join(" ")} — wait or stop it`);
  if (project && !project.startsWith("_")) { const r = running(project); if (r) throw err(409, `"${project}" is running (pid ${r.pid}, phase ${r.phase ?? "-"}) — stop it first`); }
  const id = `${Date.now().toString(36)}-${++seq}`;
  const job = { id, project, args, log: `$ node posts.mjs ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}\n`, done: false, code: null, started: Date.now() };
  jobs.set(id, job);
  const c = spawn(process.execPath, [CLI, ...args], { cwd: ROOT, env: { ...process.env, FORCE_COLOR: "0" }, detached: process.platform !== "win32", windowsHide: true });
  procs.set(id, c);
  c.stdout.on("data", (d) => (job.log += d));
  c.stderr.on("data", (d) => (job.log += d));
  c.on("error", (e) => { job.log += `\ncould not start: ${e.message}\n`; });
  c.on("close", (code) => {
    procs.delete(id); job.done = true; job.code = code;
    job.log += job.stopped ? `\n[stopped by you after ${Math.round((Date.now() - job.started) / 1000)} s]\n` : `\n[exit ${code} after ${Math.round((Date.now() - job.started) / 1000)} s]\n`;
  });
  return job;
}
const killTree = (pid) => (process.platform === "win32" ? spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"]) : process.kill(-pid, "SIGTERM"));
function stopJob(id) {
  const c = procs.get(id), j = jobs.get(id);
  if (!c || !j || j.done) return false;
  j.stopped = true; killTree(c.pid);
  return true;
}
const jobOf = (project) => [...jobs.values()].filter((j) => j.project === project).at(-1) ?? null;

// ------------------------------------------------------------------ sizes (cached: walking takes/ is slow)
const sizeCache = new Map();
function du(d) {
  const hit = sizeCache.get(d);
  if (hit && Date.now() - hit.at < 30000) return hit.n;
  let n = 0;
  if (fs.existsSync(d)) for (const f of fs.readdirSync(d, { recursive: true })) { try { const s = fs.statSync(path.join(d, String(f))); if (s.isFile()) n += s.size; } catch {} }
  sizeCache.set(d, { at: Date.now(), n });
  return n;
}
const disk = () => { try { const s = fs.statfsSync(ROOT); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; } };

// ------------------------------------------------------------------ health
let toolsCache = null;
function tools() {
  if (toolsCache && Date.now() - toolsCache.at < 60000) return toolsCache.v;
  const ok = (fn) => { try { return fn(); } catch (e) { return { ok: false, error: e.message }; } };
  const v = {
    blender: ok(() => { const b = findBlender(); return { ok: fs.existsSync(b), path: b }; }),
    ffmpeg: ok(() => { const b = bin("ffmpeg"); const r = spawnSync(b, ["-version"], { encoding: "utf8" }); return { ok: r.status === 0, path: b }; }),
    claude: ok(() => { const r = spawnSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8" }); return { ok: r.status === 0, path: r.stdout.split(/\r?\n/)[0] }; }),
    phonon: ok(() => { const r = spawnSync(cfg("tts.phonon_python"), ["-c", "import ptts"], { encoding: "utf8" }); return { ok: r.status === 0, path: cfg("tts.phonon_python"), error: r.status ? (r.stderr || "").split("\n").filter(Boolean).at(-1) : undefined }; }),
  };
  toolsCache = { at: Date.now(), v };
  return v;
}
export function health() {
  const d = disk(), min = cfg("render.min_free_gb") * 1e9;
  return { disk: d ? { ...d, low: d.free < min, min } : null, tools: tools(), keys: Object.fromEntries(KEYS.map((k) => [k, !!process.env[k]])),
    projects: listProjects().map((p) => ({ name: p, cache: du(path.join(PROJECTS, p, "build")), takes: du(path.join(PROJECTS, p, "takes")), out: du(path.join(PROJECTS, p, "out")) })),
    feedback: fb.counts({}).reduce((a, r) => a + r.n, 0), ai: { view: cfg("ai.view"), model: cfg("ai.model") } };
}

// ------------------------------------------------------------------ projects
function lastRun(p) {
  const calls = lines(path.join(PROJECTS, p, "logs", "ai", "calls.jsonl"));
  if (!calls.length) return null;
  const run = calls.at(-1).run, mine = calls.filter((c) => c.run === run);
  const tok = (u) => (u ? (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) : 0);
  return { run, at: mine[0].at, calls: mine.length, cost: mine.reduce((a, c) => a + (c.cost ?? 0), 0), tokens: mine.reduce((a, c) => a + tok(c.usage), 0) };
}
export function card(p) {
  const dir = path.join(PROJECTS, p), s = readState(p), r = running(p), y = readY(path.join(dir, "project.yaml"));
  let sp = null, specError = null;
  try { sp = spec(p); } catch (e) { specError = e.message; }
  const j = jobOf(p);
  return { name: p, theme: y.theme ?? "", mode: y.mode ?? "ai", spec: sp, specError, done: s.done, next: nextPhase(s), approved: s.approved ?? null,
    running: r, job: j && !j.done ? { id: j.id, args: j.args } : null, last: s.last ?? null, model: s.model ?? null, effort: s.effort ?? null, view: s.view ?? null,
    pending: approvals.list(p, { status: "pending" }).length, feedback: fb.list({ project: p, limit: 1000 }).length,
    disk: du(path.join(dir, "build")) + du(path.join(dir, "takes")) + du(path.join(dir, "out")), lastRun: lastRun(p),
    poster: maybe(path.join(dir, "out", `${p}.still.png`)) ?? maybe(path.join(dir, "out", `${p}.sheet.png`)), final: maybe(path.join(dir, "out", `${p}.mp4`)) };
}

const listUrls = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => ({ name: f, url: fileUrl(path.join(dir, f)) })) : []);
function versionsInfo(dir, p) {
  const root = path.join(dir, "out", "versions");
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((v) => /^v\d+$/.test(v)).map((v) => readJson(path.join(root, v, "version.json"), null)).filter(Boolean).map((v) => {
    const at = (f) => maybe(path.join(root, `v${v.n}`, f)), d = v.draft ? ".draft" : "";
    return { ...v, video: at(`${p}${d}.mp4`), srt: at(`${p}${d}.srt`), langs: Object.fromEntries((v.languages ?? []).map((l, i) => [l, { video: i ? at(`${p}.${l}${d}.mp4`) : at(`${p}${d}.mp4`) }])) };
  }).sort((a, b) => b.n - a.n);
}
function takesInfo(dir) {
  const T = loadTakes(dir);
  return Object.entries(T.scenes ?? {}).map(([scene, s]) => ({ scene, pick: s.pick, takes: s.takes.map((t) => ({ ...t, url: maybe(path.resolve(dir, t.file)) })).reverse() }));
}
function crewInfo(p, dir) {
  setProject(p);
  const d = readY(path.join(dir, "design.yaml")), all = catalogItems(["character", "set", "prop"]);
  const thumb = (kind, id) => { const i = all.find((x) => x.kind === kind && x.id === String(id)); return i?.thumb ? fileUrl(path.join(ROOT, i.thumb)) : null; };
  const props = new Map();
  for (const sc of readY(path.join(dir, "script.yaml")).scenes ?? []) for (const [k, v] of Object.entries(sc.props ?? {})) {
    const a = typeof v === "string" ? v : v?.asset ?? k;
    if (!props.has(a)) props.set(a, { id: k, asset: a, thumb: thumb("prop", a) });
  }
  return {
    cast: Object.entries(d.cast ?? {}).map(([id, c]) => ({ id, character: c?.character ?? null, voice: typeof c?.voice === "string" ? c.voice : c?.voice?.speaker ?? null, color: c?.color ?? null, thumb: thumb("character", c?.character) })),
    sets: Object.entries(d.sets ?? {}).map(([id, s]) => ({ id, set: s?.set ?? s, thumb: thumb("set", s?.set ?? s) })),
    props: [...props.values()],
  };
}
function customInfo(p, dir) {
  const out = [];
  for (const [kind, k] of Object.entries(KINDS)) {
    const base = path.join(dir, "custom", k.dir);
    if (!fs.existsSync(base)) continue;
    for (const id of fs.readdirSync(base)) {
      const d = path.join(base, id);
      if (!fs.existsSync(path.join(d, k.file))) continue;
      const meta = readY(path.join(d, ["character", "prop", "set"].includes(kind) ? k.file : "item.yaml"));
      out.push({ kind, id, description: meta.description ?? "", promoted: meta.promoted ?? null, thumb: maybe(path.join(d, "thumb.png")), file: fileUrl(path.join(d, k.file)) });
    }
  }
  return out;
}
const withUrls = (a) => ({ ...a, urls: (a.files ?? []).map((f) => { const abs = path.resolve(ROOT, f); return { file: f, url: FILE_ROOTS.some((r) => abs.startsWith(r)) ? maybe(abs) : null }; }) });
/** the spoken lines with their voiced audio (out/voice/NN-scene-who.wav from `voice`), to listen before the takes */
function linesInfo(dir) {
  const vj = path.join(dir, "build", "voice.json"), od = path.join(dir, "out", "voice"), sy = path.join(dir, "script.yaml");
  let L = []; try { L = JSON.parse(fs.readFileSync(vj, "utf8")); } catch {}
  const files = fs.existsSync(od) ? fs.readdirSync(od).filter((f) => f.endsWith(".wav")).sort() : [];
  const voiced = files.length ? fs.statSync(path.join(od, files[0])).mtimeMs : 0;
  return { stale: fs.existsSync(sy) && fs.statSync(sy).mtimeMs > voiced, lines: L.map((l, i) => {
    const f = files.find((x) => x.startsWith(`${String(i + 1).padStart(2, "0")}-`));
    return { n: i + 1, scene: l.scene, who: l.who ?? "narrator", text: l.text, as: l.as ?? null, redo: l.redo ?? 0, voice: l.voice?.speaker ?? null, duration: l.duration ?? null, audio: f ? fileUrl(path.join(od, f)) : null };
  }) };
}
export function detail(p) {
  const dir = pdir(p), read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : "");
  const sig = fs.existsSync(path.join(dir, "takes.json")) ? picksSig(dir) : null;
  let research = null; try { const R = loadResearch(dir); research = { errors: R.errors, media: Object.values(R.media).map((m) => ({ id: m.id, kind: m.kind, credit: m.credit ?? "", note: m.note ?? "", url: maybe(m.file) })) }; } catch (e) { research = { errors: [e.message], media: [] }; }
  return { ...card(p), files: Object.fromEntries(EDITABLE.map((f) => [f, read(f)])), specKeys: SPEC_KEYS, phases: PHASES,
    takes: takesInfo(dir), crew: crewInfo(p, dir), lines: linesInfo(dir), custom: customInfo(p, dir), research,
    qa: loadQa(dir).rounds.map((r) => ({ ...r, current: r.picks === sig, langs: Object.fromEntries(Object.entries(r.langs ?? {}).map(([l, L]) => [l, { scenes: Object.fromEntries(Object.entries(L.scenes).map(([id, s]) => [id, { ...s, url: s.image ? maybe(path.resolve(ROOT, s.image)) : null }])) }])) })),
    versions: versionsInfo(dir, p), draft: maybe(path.join(dir, "out", `${p}.draft.mp4`)), sheet: maybe(path.join(dir, "out", `${p}.sheet.png`)), still: maybe(path.join(dir, "out", `${p}.still.png`)),
    approvals: approvals.list(p).slice(-30).reverse().map(withUrls), feedbackRows: fb.list({ project: p, all: true, limit: 60 }) };
}

export function gallery() {
  const out = [];
  for (const p of listProjects()) {
    const dir = path.join(PROJECTS, p), mp4 = path.join(dir, "out", `${p}.mp4`);
    const vs = versionsInfo(dir, p).filter((v) => !v.draft);
    if (!fs.existsSync(mp4) && !vs.length) continue;
    let sp = null; try { sp = spec(p); } catch {}
    out.push({ project: p, theme: readY(path.join(dir, "project.yaml")).theme ?? "", spec: sp, video: maybe(mp4), srt: maybe(path.join(dir, "out", `${p}.srt`)),
      poster: maybe(path.join(dir, "out", `${p}.still.png`)) ?? maybe(path.join(dir, "out", `${p}.sheet.png`)), mtime: fs.existsSync(mp4) ? fs.statSync(mp4).mtimeMs : 0, versions: vs });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export function catalogInfo(q = "", type = null) {
  setProject(null);
  const pins = {};
  for (const p of listProjects()) { try { for (const [k, v] of Object.entries(readLock(p))) (pins[k] ??= []).push(`${p}@${v}`); } catch {} }
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  return catalogItems(type ? [type] : Object.keys(KINDS)).filter((i) => !words.length || words.every((w) => `${i.id} ${i.description} ${i.tags.join(" ")}`.toLowerCase().includes(w)))
    .map((i) => ({ ...i, thumb: i.thumb ? fileUrl(path.join(ROOT, i.thumb)) : null, pins: pins[`${i.kind}/${i.id}`] ?? [] }));
}

export function allApprovals() {
  return listProjects().flatMap((p) => approvals.list(p, { status: "pending" }).map(withUrls));
}

// ------------------------------------------------------------------ http
async function body(req, max = 2e9) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw err(413, "too big"); chunks.push(c); }
  return Buffer.concat(chunks);
}
const json = async (req) => { const b = (await body(req, 5e6)).toString("utf8"); try { return b ? JSON.parse(b) : {}; } catch (e) { throw err(400, `bad JSON: ${e.message}`); } };
const send = (res, code, data, type = "application/json") => { res.writeHead(code, { "content-type": type, "cache-control": "no-store" }); res.end(type === "application/json" ? JSON.stringify(data) : data); };

function serveFile(req, res, abs) {
  const real = path.resolve(abs);
  if (!FILE_ROOTS.some((r) => real.startsWith(r)) || !fs.existsSync(real) || fs.statSync(real).isDirectory()) return send(res, 404, { error: "not found" });
  const size = fs.statSync(real).size, type = MIME[path.extname(real).toLowerCase()] ?? "application/octet-stream";
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range && size) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])), end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { "content-range": `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "content-length": end - start + 1 });
    return fs.createReadStream(real, { start, end }).pipe(res);
  }
  res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": "no-cache" });
  fs.createReadStream(real).pipe(res);
}

/** actions a project page can start (each = one CLI job) */
const ACTIONS = {
  run: (p, a) => ["run", p, ...(a.until ? ["--until", a.until] : []), ...(a.note ? ["--note", a.note] : []), ...(a.noApproval ? ["--no-approval"] : [])],
  approve: (p) => ["approve", p],
  fix: (p, a) => { if (!a.note) throw err(400, "fix needs a note: what to change"); return ["fix", p, a.note]; },
  redo: (p, a) => { if (!PHASES.includes(a.phase)) throw err(400, `redo: phase ${PHASES.join("|")}`); return ["redo", p, a.phase, ...(a.note ? ["--note", a.note] : [])]; },
  final: (p, a) => ["final", p, ...(a.draft ? ["--draft"] : [])],
  take: (p, a) => ["take", p, a.scene ?? "all"],
  retake: (p, a) => { if (!a.scene) throw err(400, "retake: scene"); return ["retake", p, a.scene]; },
  pick: (p, a) => ["pick", p, String(a.scene), String(a.n)],
  sheet: (p) => ["sheet", p],
  still: (p, a) => ["still", p, ...(a.scene ? ["--scene", a.scene] : []), ...(a.beat ? ["--beat", String(a.beat)] : [])],
  voice: (p) => ["voice", p],
  revoice: (p, a) => ["revoice", p, String(a.n), ...(a.again ? ["--again"] : []), ...(typeof a.as === "string" ? ["--as", a.as] : []), ...(a.reset ? ["--reset"] : [])],
  reword: (p, a) => { if (!String(a.text ?? "").trim()) throw err(400, "reword: the new words"); return ["reword", p, String(a.n), String(a.text)]; },
  pronounce: (p, a) => { if (!a.word) throw err(400, "pronounce: word"); return ["pronounce", p, String(a.word), ...(a.as ? [String(a.as)] : [])]; },
  check: (p) => ["check", p],
  qa: (p) => ["qa", p],
  clean: (p, a) => ["clean", p, ...(a.takes ? ["--takes"] : [])],
};

async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const M = req.method;
  try {
    if (M === "GET" && (!parts.length || (parts.length === 1 && ["app.js", "style.css"].includes(parts[0])))) return serveFile(req, res, path.join(UI, parts[0] ?? "index.html"));
    if (parts[0] === "files") return serveFile(req, res, path.join(ROOT, ...parts.slice(1)));
    if (parts[0] !== "api") return send(res, 404, { error: "not found" });
    const [, what, a, b, c] = parts;

    if (what === "health" && M === "GET") return send(res, 200, health());
    if (what === "enhance" && M === "POST") return send(res, 200, { text: await enhance(await json(req)) });     // step 0: the AI expands the brief
    if (what === "meta" && M === "GET") return send(res, 200, { phases: PHASES, specKeys: SPEC_KEYS, specSchema: SCHEMA.spec, kinds: Object.keys(KINDS), editable: EDITABLE, actions: Object.keys(ACTIONS), effort: SCHEMA.ai.effort, view: SCHEMA.ai.view });
    if (what === "projects" && !a && M === "GET") return send(res, 200, listProjects().map(card));
    if (what === "projects" && !a && M === "POST") {
      const d = await json(req);
      if (!/^[a-z0-9_][a-z0-9_-]*$/.test(d.name ?? "")) throw err(400, "name: lowercase letters, digits, - and _");
      const args = ["new", d.name, "--theme", String(d.theme ?? "")];
      for (const k of ["mode", "format", "seconds", "lang", "style", "tone", "audience"]) if (d[k]) args.push(`--${k}`, String(d[k]));
      const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8" });
      if (r.status !== 0) throw err(400, (r.stderr || r.stdout).trim());
      if (d.view && !SCHEMA.ai.view.options.includes(d.view)) throw err(400, `view: ${SCHEMA.ai.view.options.join(" | ")}`);
      if (d.model || d.effort || d.view) updateState(d.name, (s) => { for (const k of ["model", "effort", "view"]) if (d[k]) s[k] = String(d[k]); });
      if (d.start) runJob(d.name, ["run", d.name]);
      return send(res, 200, card(d.name));
    }
    if (what === "projects" && a) {
      if (!b && M === "GET") return send(res, 200, detail(a));
      pdir(a);
      if (b === "file" && M === "PUT") {
        if (!EDITABLE.includes(c)) throw err(400, `editable files: ${EDITABLE.join(", ")}`);
        fs.writeFileSync(path.join(PROJECTS, a, c), (await body(req, 5e6)).toString("utf8"));
        return send(res, 200, { ok: true });
      }
      if (b === "spec" && M === "POST") return send(res, 200, setSpec(a, await json(req)));
      if (b === "settings" && M === "POST") {     // model / effort (re-read at each phase), view (at each AI call) and mode
        const d = await json(req);
        if (d.view && !SCHEMA.ai.view.options.includes(d.view)) throw err(400, `view: ${SCHEMA.ai.view.options.join(" | ")}`);
        if (d.mode !== undefined) { if (!["ai", "human"].includes(d.mode)) throw err(400, "mode: ai | human"); editYaml(path.join(PROJECTS, a, "project.yaml"), (doc) => doc.set("mode", d.mode)); }
        updateState(a, (s) => { for (const k of ["model", "effort", "view"]) if (d[k] !== undefined) { if (d[k]) s[k] = String(d[k]); else delete s[k]; } });
        return send(res, 200, card(a));
      }
      if (b === "cast" && M === "POST") {     // voice / subtitle colour of one cast member, comments kept
        const d = await json(req), f = path.join(PROJECTS, a, "design.yaml");
        editYaml(f, (doc) => {
          if (!doc.hasIn(["cast", d.id])) throw err(400, `no cast "${d.id}" in design.yaml`);
          if (d.voice !== undefined) doc.setIn(["cast", d.id, "voice"], d.voice);
          if (d.color !== undefined) { if (d.color && !/^#[0-9a-f]{6}$/i.test(d.color)) throw err(400, "color: #rrggbb"); if (d.color) doc.setIn(["cast", d.id, "color"], d.color); else doc.deleteIn(["cast", d.id, "color"]); }
        });
        return send(res, 200, { ok: true });
      }
      if (b === "action" && M === "POST") {
        const d = await json(req);
        if (d.action === "stop") {
          const j = jobOf(a), r = running(a);
          if (j && !j.done) stopJob(j.id);
          await killWindows(a);     // the detached Claude windows of this project
          if (r) { killTree(r.pid); updateState(a, (s) => { delete s.running; s.last = { ...(s.last ?? {}), ok: false, error: "stopped by the user", at: new Date().toISOString() }; }); }
          return send(res, 200, { ok: true });
        }
        const mk = ACTIONS[d.action];
        if (!mk) throw err(400, `actions: ${Object.keys(ACTIONS).join(", ")}, stop`);
        return send(res, 200, runJob(a, mk(a, d)));
      }
      if (b === "report" && M === "GET") return send(res, 200, report(a));     // time, tokens, agents, rework, feedback (partial while running)
      if (b === "log" && M === "GET") {     // the pipeline run log (logs/run.log), else the project's last UI job
        const f = path.join(PROJECTS, a, "logs", "run.log"), from = Number(url.searchParams.get("from") ?? 0);
        const r = running(a), j = jobOf(a);
        const useJob = j && (!j.done || !fs.existsSync(f) || j.started > fs.statSync(f).mtimeMs) && j.args[0] !== "run" && j.args[0] !== "approve" && j.args[0] !== "fix" && j.args[0] !== "redo";
        const t = useJob ? j.log : fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
        return send(res, 200, { log: t.slice(from), size: t.length, source: useJob ? `job ${j.args.join(" ")}` : "logs/run.log", running: r, job: j ? { id: j.id, done: j.done, code: j.code, args: j.args } : null });
      }
      if (b === "feedback" && M === "POST") {     // the human reports (kind human)
        const d = await json(req);
        const step = String(d.step ?? "").trim(), text = String(d.text ?? "").trim();     // step = the UI step it is about (tab / take / line)
        return send(res, 200, { id: fb.add({ kind: "human", who: "human", project: a, text: step && text ? `[${step}] ${text}` : text }) });
      }
    }
    if (what === "approvals" && !a && M === "GET") return send(res, 200, allApprovals());
    if (what === "approvals" && a && b && M === "POST") {
      const d = await json(req), ans = approvals.answer(a, b, d.text, "ui");
      let job = null;     // the pre-final: answering it continues the run (approved → final; a change → fix, QA, a new draft)
      if (ans.who === "final") { try { job = runJob(a, ["run", a]); } catch (e) { job = { error: e.message }; } }
      return send(res, 200, { approval: ans, job });
    }
    if (what === "gallery" && M === "GET") return send(res, 200, gallery());
    if (what === "catalog" && M === "GET") return send(res, 200, catalogInfo(url.searchParams.get("q") ?? "", url.searchParams.get("type") || null));
    if (what === "upload" && M === "POST") {     // a file → `media add` (catalog, or projects/<p>/custom) — v1 left uploads in .incoming
      const name = String(url.searchParams.get("name") ?? "").replace(/[^\w.-]/g, "_").slice(-80), project = url.searchParams.get("project") || null;
      if (!/\.[a-z0-9]+$/i.test(name)) throw err(400, "a file name with an extension is needed");
      if (project) pdir(project);
      const inc = path.join(DATA, "incoming"); fs.mkdirSync(inc, { recursive: true });
      const src = path.join(inc, name);
      fs.writeFileSync(src, await body(req));
      try {
        setProject(project);
        const e = addUserAsset(src, { kind: url.searchParams.get("kind") || undefined, description: url.searchParams.get("desc") ?? "", credit: url.searchParams.get("credit") ?? "", license: url.searchParams.get("license") ?? "", toProject: project });
        buildIndex();
        return send(res, 200, { id: e.id, kind: e.kind, where: e.where, dir: rel(e.dir) });
      } finally { fs.rmSync(src, { force: true }); }
    }
    if (what === "feedback" && !a && M === "GET") {
      const q = Object.fromEntries(url.searchParams);
      return send(res, 200, { rows: fb.list({ project: q.project || undefined, who: q.who || undefined, kind: q.kind || undefined, all: q.all === "1", limit: Number(q.limit ?? 300) }), counts: fb.counts({}) });
    }
    if (what === "feedback" && a === "done" && M === "POST") {
      const d = await json(req);
      if (d.as && !/^(info:\w+|fix:\S+|wontfix)$/.test(d.as)) throw err(400, "as: info:<role> | fix:<commit> | wontfix");
      return send(res, 200, { changed: fb.setHandled((d.ids ?? []).map(Number), d.undo ? false : true, d.as ?? null) });
    }
    if (what === "dream" && M === "GET") {
      const project = url.searchParams.get("project") || null;
      const g = candidates({ project }).map((x) => ({ ...x, items: x.items.map((i) => ({ ...i, thumb: maybe(path.join(ROOT, i.dir, "thumb.png")) })) }));
      const d = feedbackDigest({ project });
      const j = jobOf("_dream");
      return send(res, 200, { candidates: g, feedback: { rows: d.rows, lookups: d.lookups, text: d.text }, job: j ? { id: j.id, done: j.done, code: j.code, args: j.args } : null, view: cfg("ai.view") });
    }
    if (what === "dream" && M === "POST") {
      const d = await json(req);
      if (!["promote", "feedback", "both"].includes(d.scope)) throw err(400, "scope: promote | feedback | both");
      return send(res, 200, runJob("_dream", ["dream", d.scope, ...(d.project ? ["--project", d.project] : []), ...(d.view ? ["--view", d.view] : [])]));
    }
    if (what === "config" && M === "GET") return send(res, 200, { schema: SCHEMA, values: config() });
    if (what === "config" && M === "POST") { try { return send(res, 200, { values: saveConfig(await json(req)) }); } catch (e) { throw err(400, e.message); } }
    if (what === "jobs" && !a && M === "GET") return send(res, 200, [...jobs.values()].filter((j) => !j.done).map(({ log, ...j }) => j));
    if (what === "jobs" && a && b === "stop" && M === "POST") return send(res, stopJob(a) ? 200 : 404, { ok: true });
    if (what === "jobs" && a && M === "GET") {
      const j = jobs.get(a);
      if (!j) throw err(404, "no such job (the server restarted?)");
      const from = Number(url.searchParams.get("from") ?? 0);
      return send(res, 200, { ...j, log: j.log.slice(from), size: j.log.length });
    }
    if (what === "clean" && a && M === "POST") return send(res, 200, runJob(a, ["clean", a, ...((await json(req)).takes ? ["--takes"] : [])]));
    return send(res, 404, { error: `unknown endpoint ${M} ${url.pathname}` });
  } catch (e) {
    if (!e.status) console.error(e.stack ?? e);     // verbose: an unexpected server error is printed in full
    return send(res, e.status ?? 500, { error: e.message, stack: e.status ? undefined : String(e.stack ?? "") });
  }
}

export function serve({ port = 4747 } = {}) {
  const srv = http.createServer(handle);
  return new Promise((resolve, reject) => {
    srv.on("error", (e) => (e.code === "EADDRINUSE" ? reject(new Error(`port ${port} is in use: the studio is probably open already (http://localhost:${port}); or use --port ${port + 1}`)) : reject(e)));
    srv.listen(port, "127.0.0.1", () => resolve(srv));
  });
}
