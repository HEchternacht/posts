// main.mjs — posts v2 CLI. Every command logs to the project's logs/commands.jsonl. Errors are printed IN FULL (message,
// stack, cause chain): never swallowed.
import fs from "node:fs";
import path from "node:path";
import { ensureConfig, config, saveConfig, CONFIG_FILE } from "../core/config.mjs";
import { projectDir, existingProject, PROJECTS, rel } from "../core/paths.mjs";
import { logCommand, report } from "../core/logs.mjs";
import { editYaml } from "../core/yamldoc.mjs";
import { spec, setSpec, specBlock, SPEC_KEYS, mode } from "../pipeline/spec.mjs";
import { readState, running, PHASES, nextPhase } from "../pipeline/state.mjs";

const HELP = `posts v2 — idea → finished video

  new <p> --theme "…" [--mode ai|human] [--format portrait|landscape|square] [--seconds 60-90] [--lang pt]
          [--languages en,es] [--style story|lesson|mix] [--tone "…"] [--audience "…"]
  status [<p>]                     phase, running, mode, spec (all projects when no name)
  spec <p> [key=value …]           show / change the VIDEO SPEC (${SPEC_KEYS.join(", ")})
  config [section.key=value …]     show / change settings (${rel(CONFIG_FILE)})
  logs [--days N] [--project p]    time and cost of commands and AI calls

  (coming: run, approve, answer, fix, redo, still, take, final, lib, media, feedback, dream, ui, test)`;

const argv = process.argv.slice(2);
const cmd = argv[0];
const flags = {}, pos = [];
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) { const k = a.slice(2); const v = argv[i + 1]; if (v === undefined || v.startsWith("--")) flags[k] = true; else { flags[k] = v; i++; } }
  else pos.push(a);
}

/** "60-90" → [60, 90]; "90" → [config min, 90] */
function seconds(v) {
  const m = String(v).match(/^(\d+)\s*(?:-\s*(\d+))?$/);
  if (!m) throw new Error(`--seconds: "60-90" or "90", got "${v}"`);
  return m[2] ? [Number(m[1]), Number(m[2])] : [Math.min(config().spec.min_seconds, Number(m[1])), Number(m[1])];
}
/** key=value pairs with JSON-ish values */
function pairs(list) {
  const o = {};
  for (const x of list) {
    const i = x.indexOf("=");
    if (i < 1) throw new Error(`expected key=value, got "${x}"`);
    const raw = x.slice(i + 1);
    let v; try { v = JSON.parse(raw); } catch { v = raw.includes(",") ? raw.split(",").map((s) => s.trim()).filter(Boolean) : raw; }
    o[x.slice(0, i)] = v;
  }
  return o;
}

function newProject(p) {
  const d = projectDir(p);
  if (fs.existsSync(path.join(d, "project.yaml"))) throw new Error(`project "${p}" already exists (${rel(d)}). Continue it with: node posts.mjs run ${p}`);
  if (!flags.theme) throw new Error(`new: --theme "…" is required (what the video is about)`);
  const sp = {};
  if (flags.format) sp.format = flags.format;
  if (flags.seconds) [sp.min_seconds, sp.max_seconds] = seconds(flags.seconds);
  if (flags.lang) sp.language = flags.lang;
  if (flags.languages) sp.languages = String(flags.languages).split(",").map((s) => s.trim()).filter(Boolean);
  for (const k of ["style", "tone", "audience", "subtitles"]) if (flags[k]) sp[k] = flags[k];
  fs.mkdirSync(d, { recursive: true });
  editYaml(path.join(d, "project.yaml"), (doc) => {
    doc.set("theme", flags.theme);
    doc.set("mode", flags.mode ?? config().spec.mode);
    doc.set("spec", { ...Object.fromEntries(SPEC_KEYS.map((k) => [k, config().spec[k]])), ...sp });
    doc.commentBefore = ` project.yaml — ${p}. spec = the VIDEO SPEC every agent and step follows. mode: ai | human.`;
  });
  try { spec(p); } catch (er) { fs.rmSync(d, { recursive: true, force: true }); throw er; }
  if (!["ai", "human"].includes(mode(p))) { fs.rmSync(d, { recursive: true, force: true }); throw new Error(`--mode: ai or human`); }
  fs.writeFileSync(path.join(d, "idea.md"), `# ${p}\n\n${flags.theme}\n`);
  for (const sub of ["custom", "media", "approvals", "logs"]) fs.mkdirSync(path.join(d, sub), { recursive: true });
  fs.writeFileSync(path.join(d, "state.json"), JSON.stringify({ done: {} }, null, 2));
  console.log(`created ${rel(d)}\n\n${specBlock(p)}\n\nnext: node posts.mjs run ${p}`);
}

function status(p) {
  const list = p ? [p] : fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS).filter((x) => fs.existsSync(path.join(PROJECTS, x, "project.yaml"))) : [];
  if (!list.length) return console.log("no projects yet: node posts.mjs new <name> --theme \"…\"");
  for (const x of list) {
    existingProject(x);
    const s = readState(x), r = running(x), sp = spec(x);
    const bar = PHASES.map((ph) => (s.done[ph] ? `[${ph}]` : r?.phase === ph ? `>${ph}<` : ` ${ph} `)).join(" ");
    console.log(`${x.padEnd(24)} ${bar}  ${r ? `RUNNING pid ${r.pid}` : nextPhase(s) ? `next: ${nextPhase(s)}` : "done"}  ·  ${mode(x)} · ${sp.format} ${sp.min_seconds}-${sp.max_seconds}s · ${sp.language}${s.last?.error ? `\n  last error: ${s.last.error}` : ""}`);
  }
}

async function main() {
  ensureConfig();
  switch (cmd) {
    case "new": return newProject(pos[0]);
    case "status": return status(pos[0]);
    case "spec": {
      existingProject(pos[0]);
      if (pos.length > 1) setSpec(pos[0], pairs(pos.slice(1)));
      return console.log(specBlock(pos[0]));
    }
    case "config": {
      if (pos.length) saveConfig(pairs(pos));
      return console.log(fs.readFileSync(CONFIG_FILE, "utf8"));
    }
    case "logs": return console.log(report({ days: Number(flags.days ?? 7), project: flags.project ?? null }));
    case undefined: case "help": case "--help": return console.log(HELP);
    default: throw new Error(`unknown command "${cmd}"\n\n${HELP}`);
  }
}

/** full error text: message, stack, every cause */
export function fullError(er) {
  const out = [];
  for (let e = er, d = 0; e && d < 8; e = e.cause, d++) out.push(d ? `caused by: ${e.stack ?? e}` : String(e.stack ?? e));
  return out.join("\n");
}

const t0 = Date.now();
const project = ["new", "status", "spec"].includes(cmd) ? pos[0] : flags.project ?? null;
try {
  await main();
  if (cmd && !["logs", "help"].includes(cmd)) logCommand(project, { cmd, args: argv.slice(1), ms: Date.now() - t0, ok: true });
} catch (er) {
  console.error(`✗ ${cmd ?? ""}: ${fullError(er)}`);
  logCommand(project, { cmd, args: argv.slice(1), ms: Date.now() - t0, ok: false, error: fullError(er) });
  process.exitCode = 1;
}
