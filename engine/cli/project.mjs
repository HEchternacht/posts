// cli/project.mjs — new, status, spec, config, logs.
import fs from "node:fs";
import path from "node:path";
import { config, saveConfig, CONFIG_FILE } from "../core/config.mjs";
import { projectDir, existingProject, PROJECTS, rel } from "../core/paths.mjs";
import { report } from "../core/logs.mjs";
import { editYaml } from "../core/yamldoc.mjs";
import { spec, setSpec, specBlock, SPEC_KEYS, mode } from "../pipeline/spec.mjs";
import { enhance } from "../pipeline/enhance.mjs";
import { readState, running, PHASES, nextPhase } from "../pipeline/state.mjs";

/** room around a single target: "45" means ~45, so 38–52 is just as good (no cut words, no filler to hit a number) */
export const LENGTH_ROOM = 0.15;
/** "60-90" → [60, 90]; "45" → [38, 52] (±LENGTH_ROOM) */
export function seconds(v) {
  const m = String(v).match(/^(\d+)\s*(?:-\s*(\d+))?$/);
  if (!m) throw new Error(`--seconds: "60-90" or "45" (= 38-52, ±15%), got "${v}"`);
  const n = Number(m[1]);
  return m[2] ? [n, Number(m[2])] : [Math.max(1, Math.round(n * (1 - LENGTH_ROOM))), Math.round(n * (1 + LENGTH_ROOM))];
}
/** key=value pairs; values parsed as JSON when possible, "a,b" → list */
export function pairs(list) {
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

export function newProject(p, flags) {
  const d = projectDir(p);
  if (fs.existsSync(path.join(d, "project.yaml"))) throw new Error(`project "${p}" already exists (${rel(d)}). Continue it with: node posts.mjs run ${p}`);
  if (!flags.theme) throw new Error(`new: --theme "…" is required (what the video is about)`);
  if (flags.mode && !["ai", "human"].includes(flags.mode)) throw new Error(`--mode: ai or human (got "${flags.mode}")`);
  const sp = {};
  if (flags.format) sp.format = flags.format;
  if (flags.seconds) [sp.min_seconds, sp.max_seconds] = seconds(flags.seconds);
  if (flags.lang) sp.language = flags.lang;
  if (flags.languages) sp.languages = String(flags.languages).split(",").map((s) => s.trim()).filter(Boolean);
  for (const k of ["style", "tone", "audience", "subtitles"]) if (flags[k]) sp[k] = flags[k];
  fs.mkdirSync(d, { recursive: true });
  try {
    editYaml(path.join(d, "project.yaml"), (doc) => {
      doc.set("theme", flags.theme);
      doc.set("mode", flags.mode ?? config().spec.mode);
      doc.set("spec", { ...Object.fromEntries(SPEC_KEYS.map((k) => [k, config().spec[k]])), ...sp });
      doc.commentBefore = ` project.yaml — ${p}. spec = the VIDEO SPEC every agent and step follows. mode: ai | human.`;
    });
    spec(p);
  } catch (er) { fs.rmSync(d, { recursive: true, force: true }); throw er; }
  fs.writeFileSync(path.join(d, "idea.md"), `# ${p}\n\n${flags.theme}\n`);
  for (const sub of ["custom", "media", "approvals", "logs"]) fs.mkdirSync(path.join(d, sub), { recursive: true });
  fs.writeFileSync(path.join(d, "state.json"), JSON.stringify({ done: {} }, null, 2));
  return d;
}

export function listProjects() {
  return fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS).filter((x) => fs.existsSync(path.join(PROJECTS, x, "project.yaml"))).sort() : [];
}

export const commands = {
  new: {
    projectArg: "new",
    help: `new <p> --theme "…" [--mode ai|human] [--format portrait|landscape|square] [--seconds 45 (= 38-52) | 60-90] [--lang pt] [--languages en,es] [--style story|lesson|mix] [--tone "…"] [--audience "…"]`,
    run(pos, f) { const d = newProject(pos[0], f); console.log(`created ${rel(d)}\n\n${specBlock(pos[0])}\n\nnext: node posts.mjs run ${pos[0]}`); },
  },
  enhance: {
    help: `enhance "<theme + instructions>" [--lang pt] [--seconds 45] [--format …] [--style …] [--tone "…"] [--audience "…"]   the AI expands your brief (keeps all you wrote) → use it as --theme`,
    async run(pos, f) {
      if (!pos.length) throw new Error(`usage: node posts.mjs ${commands.enhance.help}`);
      console.log(await enhance({ theme: pos.join(" "), lang: f.lang, seconds: f.seconds, format: f.format, style: f.style, tone: f.tone, audience: f.audience }));
    },
  },
  status: {
    projectArg: true,
    help: "status [<p>]   phases, running, mode, spec (every project when no name)",
    run(pos) {
      const list = pos[0] ? [pos[0]] : listProjects();
      if (!list.length) return console.log(`no projects yet: node posts.mjs new <name> --theme "…"`);
      for (const x of list) {
        existingProject(x);
        const s = readState(x), r = running(x), sp = spec(x);
        const bar = PHASES.map((ph) => (s.done[ph] ? `[${ph}]` : r?.phase === ph ? `>${ph}<` : ` ${ph} `)).join(" ");
        console.log(`${x.padEnd(24)} ${bar}  ${r ? `RUNNING pid ${r.pid}` : nextPhase(s) ? `next: ${nextPhase(s)}` : "done"}  ·  ${mode(x)} · ${sp.format} ${sp.min_seconds}-${sp.max_seconds}s · ${sp.language}${s.last?.error ? `\n  last error: ${s.last.error}` : ""}`);
      }
    },
  },
  spec: {
    projectArg: true,
    help: `spec <p> [key=value …]   show / change the VIDEO SPEC (${SPEC_KEYS.join(", ")})`,
    run(pos) { existingProject(pos[0]); if (pos.length > 1) setSpec(pos[0], pairs(pos.slice(1))); console.log(specBlock(pos[0])); },
  },
  config: {
    help: `config [section.key=value …]   show / change settings (${rel(CONFIG_FILE)})`,
    run(pos) { if (pos.length) saveConfig(pairs(pos)); console.log(fs.readFileSync(CONFIG_FILE, "utf8")); },
  },
  logs: {
    nolog: true,
    help: "logs [--days N] [--project p]   time and cost of commands and AI calls",
    run(pos, f) { console.log(report({ days: Number(f.days ?? 7), project: f.project ?? null })); },
  },
};
