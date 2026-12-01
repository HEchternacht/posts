// report.mjs — one project's run report (CLI `posts report <p>`, UI project tab "report"): time, tokens, cost, every agent and
// subagent (tool calls, errors, retries, rework = reading or doing things because the manual was not clear enough), feedback.
// Works on finished and partial runs: a call still running is read from the live Claude session files.
import fs from "node:fs";
import path from "node:path";
import { ROOT, PROJECTS } from "../core/paths.mjs";
import { claudeDir } from "./sessions.mjs";
import { list } from "./store.mjs";

/** rework = an agent working around its manual; first match wins */
export const REWORK = [
  [/(^|[\s"'/\\=])engine[\\/]/, "read engine/ source"],
  [/(^|[\s"'/\\=])agents[\\/]/, "read agents/ manuals (already in its prompt)"],
  [/catalog[\\/]\S*\.(tsx|ts|py|mjs|js)\b/, "read catalog code (to learn args/props)"],
  [/tests[\\/]unit/, "read unit tests"],     // tests/baselines = the example script the stager INFO points to: not rework
  [/node_modules/, "read node_modules"],
  [/(\s|^)--help\b|\bposts\.mjs\s+help\b/, "asked a command for help"],
];
const USAGE = /^(usage:|unknown (command|flag|option)|error: unknown)/im;

const readL = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
const rel = (s) => String(s ?? "").replace(/\\/g, "/").replace(/^.*?\/postsv2\//, "").replace(/\s+/g, " ");
const tok = (u = {}) => ({ in: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), fresh: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), out: u.output_tokens ?? 0 });
const addT = (a, b) => { a.in += b.in; a.fresh += b.fresh; a.out += b.out; return a; };

/** one transcript (director or subagent) → its numbers */
export function agentOf(file) {
  const pend = new Map(), cs = [], seen = new Set(), tokens = { in: 0, fresh: 0, out: 0 };
  let from = null, to = null, model = null;
  for (const j of readL(file)) {
    if (j.timestamp) { const ms = Date.parse(j.timestamp); if (!Number.isNaN(ms)) { from ??= ms; to = ms; } }
    const m = j.message;
    if (j.type === "assistant" && m?.usage && !seen.has(m.id)) { seen.add(m.id); addT(tokens, tok(m.usage)); model = m.model ?? model; }
    for (const c of Array.isArray(m?.content) ? m.content : []) {
      if (c.type === "tool_use") pend.set(c.id, { tool: c.name, input: c.input ?? {} });
      if (c.type === "tool_result" && pend.has(c.tool_use_id)) {
        const p = pend.get(c.tool_use_id), text = typeof c.content === "string" ? c.content : (c.content ?? []).map((x) => x.text ?? "").join("");
        cs.push({ ...p, error: !!c.is_error || /^Exit code [1-9]/.test(text), text });
      }
    }
  }
  const what = (c) => { const i = c.input; return rel(i.command ?? i.file_path ?? (i.pattern != null ? `"${i.pattern}" in ${i.path ?? "."}${i.glob ? ` (${i.glob})` : ""}` : null) ?? i.path ?? i.description ?? i.query ?? i.url ?? ""); };
  const tools = {}, errors = [], rework = [];
  let retries = 0, checks = 0;
  cs.forEach((c, i) => {
    tools[c.tool] = (tools[c.tool] ?? 0) + 1;
    const w = what(c);
    if (/posts\.mjs\s+check\b/.test(c.input.command ?? "")) checks++;
    if (c.error) errors.push({ tool: c.tool, what: w.slice(0, 200), out: rel(c.text).slice(0, 300) });
    if (i && cs[i - 1].error && cs[i - 1].tool === c.tool) retries++;
    if (/\.manual\.md$/.test(w)) return;     // window mode: reading its own manual is how it starts
    const hit = REWORK.find(([rx]) => rx.test(w));
    if (hit) rework.push({ why: hit[1], tool: c.tool, what: w.slice(0, 200) });
    else if (c.error && USAGE.test(c.text)) rework.push({ why: "misused a command (usage error)", tool: c.tool, what: w.slice(0, 200) });
  });
  return { model, from, to, secs: from && to ? Math.round((to - from) / 1000) : 0, calls: cs.length, tools, tokens, errors, retries, checks, rework };
}

/** session id → task, from the run log ("── AI <model> (<task>, …" then "session <id>") */
function sessionTasks(p) {
  const out = {}, f = path.join(PROJECTS, p, "logs", "run.log");
  if (!fs.existsSync(f)) return out;
  let task = null;
  for (const l of fs.readFileSync(f, "utf8").split("\n")) {
    const a = l.match(/── AI \S+ \(([^,)]+)/); if (a) task = a[1];
    const s = l.match(/session ([0-9a-f]{8}-[0-9a-f-]{27})/); if (s && task && !out[s[1]]) out[s[1]] = task;
  }
  return out;
}

export function report(p) {
  const dir = path.join(PROJECTS, p);
  if (!fs.existsSync(path.join(dir, "project.yaml"))) throw new Error(`no project "${p}"`);
  const calls = readL(path.join(dir, "logs", "ai", "calls.jsonl")).map((r) => ({ at: r.at, run: r.run, task: r.task, model: r.model, secs: Math.round((r.ms ?? 0) / 1000), ok: r.ok, error: r.error, turns: r.turns, cost: r.cost, tokens: r.usage ? tok(r.usage) : null, tools: r.tools }));
  const tasks = sessionTasks(p), kept = path.join(dir, "logs", "claude"), live = claudeDir();
  const ids = new Set([...(fs.existsSync(kept) ? fs.readdirSync(kept) : []), ...Object.keys(tasks)]);
  const agents = [];
  for (const id of ids) {
    const main = [path.join(kept, id, "director.jsonl"), path.join(live, `${id}.jsonl`)].filter((f) => fs.existsSync(f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    const isLive = main ? main.startsWith(live) : false;
    if (main) agents.push({ session: id, task: tasks[id] ?? null, role: "director", live: isLive, ...agentOf(main) });
    const subs = new Map();
    for (const sd of [path.join(kept, id, "subagents"), path.join(live, id, "subagents")]) for (const f of fs.existsSync(sd) ? fs.readdirSync(sd).filter((x) => x.endsWith(".jsonl")) : []) {
      const full = path.join(sd, f);
      if (!subs.has(f) || fs.statSync(full).size > fs.statSync(subs.get(f)).size) subs.set(f, full);
    }
    for (const [f, full] of subs) {
      let meta = {}; try { meta = JSON.parse(fs.readFileSync(full.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch {}
      agents.push({ session: id, task: tasks[id] ?? null, role: meta.agentType ?? "subagent", description: meta.description ?? "", live: full.startsWith(live) && !meta.finished, ...agentOf(full) });
    }
  }
  // a window stays open after its task: a session is finished once posts logged a call that covers its start
  const ended = (a) => calls.some((c) => c.task === a.task && Date.parse(c.at) <= (a.from ?? 0) + 60000 && Date.parse(c.at) + c.secs * 1000 >= (a.from ?? 0));
  for (const a of agents) if (a.live && ended(a)) a.live = false;
  agents.sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
  const feedback = list({ project: p, all: true, limit: 500 });
  const sum = (xs, f) => xs.reduce((s, x) => s + (f(x) ?? 0), 0);
  const froms = agents.map((a) => a.from).filter(Boolean), tos = agents.map((a) => a.to).filter(Boolean);
  const callFrom = calls.length ? Date.parse(calls[0].at) : null, callTo = calls.length ? Date.parse(calls.at(-1).at) + calls.at(-1).secs * 1000 : null;
  const t0 = Math.min(...[...froms, callFrom].filter(Boolean)), t1 = Math.max(...[...tos, callTo].filter(Boolean));
  const totals = {
    wallSecs: Number.isFinite(t0) && Number.isFinite(t1) ? Math.round((t1 - t0) / 1000) : 0,
    aiSecs: sum(calls, (c) => c.secs),
    cost: calls.some((c) => c.cost != null) ? sum(calls, (c) => c.cost) : null,
    tokens: agents.reduce((s, a) => addT(s, a.tokens), { in: 0, fresh: 0, out: 0 }),
    toolCalls: sum(agents, (a) => a.calls), errors: sum(agents, (a) => a.errors.length), retries: sum(agents, (a) => a.retries),
    rework: sum(agents, (a) => a.rework.length), checks: sum(agents, (a) => a.checks),
    subagents: agents.filter((a) => a.role !== "director").length, feedback: feedback.length, feedbackOpen: feedback.filter((r) => !r.handled).length,
    running: agents.some((a) => a.live),
  };
  return { project: p, totals, calls, agents, feedback };
}

const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1e3)}k`);
const mm = (s) => (s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s` : `${s}s`);
/** the report as text (CLI) */
export function reportText(r) {
  const t = r.totals, out = [];
  out.push(`${r.project}${t.running ? "  (running — partial)" : ""}`);
  out.push(`time ${mm(t.wallSecs)} wall · ${mm(t.aiSecs)} in AI calls${t.cost != null ? ` · $${t.cost.toFixed(2)}` : ""}`);
  out.push(`tokens in ${k(t.tokens.in)} (fresh ${k(t.tokens.fresh)}, rest cache reads) · out ${k(t.tokens.out)}`);
  out.push(`${t.subagents} subagent run(s) · ${t.toolCalls} tool calls · ${t.errors} errors · ${t.retries} retries · ${t.rework} rework · check x${t.checks} · feedback ${t.feedback} (${t.feedbackOpen} open)`);
  out.push(`\nAI calls`);
  for (const c of r.calls) out.push(`  ${String(c.task).padEnd(16)} ${String(c.model).padEnd(7)} ${mm(c.secs).padStart(7)}${c.cost != null ? `  $${c.cost.toFixed(2)}` : ""}  ${c.ok ? "ok" : `FAILED ${String(c.error ?? "").split("\n")[0].slice(0, 100)}`}`);
  out.push(`\nagents`);
  for (const a of r.agents) {
    out.push(`  ${a.role === "director" ? `director (${a.task ?? a.session.slice(0, 8)})` : `└ ${a.role}: ${a.description.slice(0, 50)}`}${a.live ? " [running]" : ""}`);
    out.push(`      ${mm(a.secs)} · ${a.model ?? "?"} · ${a.calls} tools ${Object.entries(a.tools).map(([x, n]) => `${x}:${n}`).join(" ")} · in ${k(a.tokens.in)} (fresh ${k(a.tokens.fresh)}) out ${k(a.tokens.out)} · errors ${a.errors.length} · retries ${a.retries} · rework ${a.rework.length}`);
    for (const e of a.errors) out.push(`      ✖ ${e.tool} ${e.what.slice(0, 110)}\n          → ${e.out.slice(0, 160)}`);
    for (const w of a.rework) out.push(`      ↻ ${w.why}: ${w.tool} ${w.what.slice(0, 110)}`);
  }
  out.push(`\nfeedback`);
  for (const f of r.feedback) out.push(`  #${f.id} ${f.kind} [${f.who}] ${f.text}${f.handled ? `  → ${f.resolution ?? "done"}` : ""}`);
  return out.join("\n");
}
