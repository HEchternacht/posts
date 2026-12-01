// logs.mjs — what every command and AI call did, kept INSIDE the project (safe from Claude cache cleans).
//   projects/<p>/logs/commands.jsonl          one line per `node posts.mjs …`: {at, cmd, args, ms, ok, error}
//   projects/<p>/logs/ai/calls.jsonl          one line per AI call: {at, run, model, task, ms, turns, cost, tools, transcript}
//   projects/<p>/logs/ai/<day>/<time>-<task>.jsonl   full transcript (prompt + every streamed event with t ms)
//   data/logs/…                               same, for commands with no project
// Logging never breaks a run (errors here are swallowed on purpose; the run's own errors are always shown in full).
import fs from "node:fs";
import path from "node:path";
import { LOGS, PROJECTS, ROOT } from "./paths.mjs";

const append = (f, o) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(o) + "\n"); } catch {} };
const safe = (s) => String(s || "x").replace(/[^\w.-]+/g, "_").slice(0, 40);
export const logDir = (project) => (project && fs.existsSync(path.join(PROJECTS, project)) ? path.join(PROJECTS, project, "logs") : LOGS);

export function logCommand(project, o) { append(path.join(logDir(project), "commands.jsonl"), { at: new Date().toISOString(), ...o }); }

/** start an AI call transcript → {file, line(raw stream-json), text(chunk), end({ok, error})} */
export function aiTranscript({ model, project, task, run, prompt }) {
  const t0 = Date.now(), at = new Date(t0).toISOString(), dir = path.join(logDir(project), "ai");
  const file = path.join(dir, at.slice(0, 10), `${at.slice(11, 19).replace(/:/g, "")}-${safe(task)}.jsonl`);
  append(file, { t: 0, type: "prompt", model, project, task, run, prompt });
  const open = new Map(), tools = {}, slow = [];
  let turns = null, cost = null, usage = null;
  return {
    file,
    line(raw) {
      const t = Date.now() - t0;
      let e; try { e = JSON.parse(raw); } catch { return append(file, { t, type: "raw", text: raw }); }
      append(file, { t, ...e });
      if (e.type === "assistant") for (const c of e.message?.content ?? []) if (c.type === "tool_use") {
        const i = c.input ?? {};
        open.set(c.id, { name: c.name, t, what: String(i.command ?? i.file_path ?? i.pattern ?? i.query ?? i.url ?? i.description ?? "").slice(0, 160) });
      }
      if (e.type === "user") for (const c of e.message?.content ?? []) if (c.type === "tool_result" && open.has(c.tool_use_id)) {
        const o = open.get(c.tool_use_id); open.delete(c.tool_use_id);
        const x = (tools[o.name] ??= { n: 0, ms: 0 }); x.n++; x.ms += t - o.t; slow.push({ name: o.name, ms: t - o.t, what: o.what });
      }
      if (e.type === "result") { turns = e.num_turns ?? null; cost = e.total_cost_usd ?? null; usage = e.usage ?? null; }
    },
    text(chunk) { append(file, { t: Date.now() - t0, type: "out", text: String(chunk) }); },
    end({ ok, error } = {}) {
      const ms = Date.now() - t0;
      append(file, { t: ms, type: "end", ok, error: error ? String(error) : undefined });
      append(path.join(dir, "calls.jsonl"), { at, run, model, project, task, ms, ok, error: error ? String(error).slice(0, 2000) : undefined, turns, cost, usage, tools,
        slowest: slow.sort((a, b) => b.ms - a.ms).slice(0, 5), transcript: path.relative(ROOT, file).replace(/\\/g, "/") });
    },
  };
}

const readL = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
const sec = (ms) => `${(ms / 1000).toFixed(0)}s`.padStart(7);

/** `posts logs [--days N] [--project p]` summary */
export function report({ days = 7, project = null } = {}) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const dirs = project ? [logDir(project)] : [LOGS, ...(fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS).map((p) => path.join(PROJECTS, p, "logs")) : [])];
  const calls = dirs.flatMap((d) => readL(path.join(d, "ai", "calls.jsonl"))).filter((c) => c.at >= since);
  const cmds = dirs.flatMap((d) => readL(path.join(d, "commands.jsonl"))).filter((c) => c.at >= since);
  const group = (list, key) => Object.entries(list.reduce((a, x) => { const k = key(x); (a[k] ??= { n: 0, ms: 0, cost: 0 }); a[k].n++; a[k].ms += x.ms ?? 0; a[k].cost += x.cost ?? 0; return a; }, {})).sort((a, b) => b[1].ms - a[1].ms);
  const rows = (g) => g.slice(0, 15).map(([k, v]) => `  ${sec(v.ms)}  ${String(v.n).padStart(4)}×  ${v.cost ? `$${v.cost.toFixed(3)}`.padStart(8) : "".padStart(8)}  ${k}`).join("\n") || "  (none)";
  const cost = calls.reduce((a, c) => a + (c.cost ?? 0), 0);
  return `posts logs — last ${days} day(s)${project ? `, project ${project}` : ""}
AI: ${calls.length} call(s), $${cost.toFixed(3)}
by task:
${rows(group(calls, (c) => `${c.project ?? "-"}/${c.task} (${c.model ?? "default"})`))}
commands: ${cmds.length}, failed ${cmds.filter((c) => !c.ok).length}
${rows(group(cmds, (c) => c.cmd))}`;
}
