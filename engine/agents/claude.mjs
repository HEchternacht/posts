// claude.mjs — the ONE place that runs the AI (Claude Code CLI). Adapter shape: run(opts) → {ok, result, session, cost}.
// Another CLI could be added later behind the same run() (the plan: Claude only, one adapter slot).
//   view (config ai.view): ui   = headless `claude -p`, stream-json → readable log + transcript (the UI streams it)
//                          cli  = a real Claude Code window per call (Windows), posts waits for its Stop hook
//                          both = the window + its session mirrored into the log/transcript live
// Every call: our own settings file (feedback hook on every tool call, Stop hook for windows; no user hooks/plugins), an MCP
// config (human mode: the approval tool), the full transcript in projects/<p>/logs/ai/, and afterwards the Claude session
// files (director + subagents) copied into projects/<p>/logs/claude/<session>/.
import { execSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cfg } from "../core/config.mjs";
import { ROOT, ENGINE, PROJECTS, DATA, fwd } from "../core/paths.mjs";
import { aiTranscript } from "../core/logs.mjs";
import { copySession, claudeDir } from "../feedback/sessions.mjs";

export const LEAN_SYSTEM = "You are a headless agent driving the posts video CLI (node posts.mjs) in this folder. The task message has everything you need: do not explore the repo. Use the fewest tool calls (batch shell commands), never ask questions in text, no explanations; end with the short summary the task asks for.";
const HUMAN_TIMEOUT = String(7 * 24 * 3600 * 1000);     // a human may answer days later

/** "claude/opus" | "opus" | "claude-opus-4" → the --model value */
export const modelOf = (s) => String(s || cfg("ai.model")).replace(/^claude\//, "");

const build = (p) => (p ? path.join(PROJECTS, p, "build", "ai") : path.join(DATA, "ai"));     // no project: dream
const node = (f) => `"${fwd(process.execPath)}" "${fwd(path.join(ENGINE, f))}"`;

/** the approval MCP server definition for one role */
export const approvalServer = (p) => (who) => ({ type: "stdio", command: process.execPath, args: [path.join(ENGINE, "agents", "approval-mcp.mjs"), "--project", p, "--who", who] });

// ------------------------------------------------------------------ sessions (build/ai/sessions.json)
const sesFile = (p) => path.join(build(p), "sessions.json");
export function loadSessions(p) { try { return JSON.parse(fs.readFileSync(sesFile(p), "utf8")); } catch { return {}; } }
function saveSession(p, key, v) {
  const all = loadSessions(p);
  if (v) all[key] = { ...all[key], ...v }; else delete all[key];
  fs.mkdirSync(build(p), { recursive: true });
  fs.writeFileSync(sesFile(p), JSON.stringify(all, null, 2));
}

/** the last error result of a stream-json output as one line: "You've hit your limit · resets 6:30am (HTTP 429 usage_limit_reached)" */
export function errorHead(out) {
  for (const l of String(out ?? "").split("\n").reverse()) {
    if (!l.includes('"is_error":true')) continue;
    let e;
    try { e = JSON.parse(l.slice(l.indexOf("{"))); }
    catch {     // a line cut by the output tail: read the fields straight from the text
      const f = (k) => l.match(new RegExp(`"${k}":(?:"((?:[^"\\\\]|\\\\.)*)"|(\\d+))`))?.slice(1).find((x) => x != null);
      e = { result: f("result"), subtype: f("subtype"), api_error_status: f("api_error_status"), api_error: f("api_error") };
    }
    return `${e.result || e.subtype || "error"}${e.api_error_status ? ` (HTTP ${e.api_error_status}${e.api_error ? ` ${e.api_error}` : ""})` : ""}`;
  }
  return null;
}

// ------------------------------------------------------------------ readable log lines from stream-json
const clip = (s, n) => { s = String(s ?? "").trim(); return s.length > n ? s.slice(0, n) + " …" : s; };
const indent = (s, p = "      ") => s.split("\n").map((l) => p + l).join("\n");
export function showEvent(e, log) {
  const t = new Date().toTimeString().slice(0, 8), sub = e.parent_tool_use_id ? "  ↳ " : "";
  if (e.type === "system" && e.subtype === "init") log(`  [${t}] AI session ${e.session_id}: ${e.model}, ${(e.tools ?? []).length} tools${e.mcp_servers?.length ? `, mcp: ${e.mcp_servers.map((m) => `${m.name}(${m.status})`).join(" ")}` : ""}\n`);
  if (e.type === "assistant") for (const c of e.message?.content ?? []) {
    if (c.type === "text" && c.text.trim()) log(`  [${t}] ${sub}💬 ${indent(clip(c.text, 1200), "     ").trimStart()}\n`);
    if (c.type === "tool_use") {
      const i = c.input ?? {};
      const what = c.name === "Agent" ? `${i.subagent_type}: ${i.description ?? ""}` : i.command ?? i.file_path ?? i.pattern ?? i.query ?? i.url ?? i.message ?? JSON.stringify(i);
      log(`  [${t}] ${sub}▶ ${c.name}: ${clip(String(what).replaceAll(ROOT, "."), 300)}\n`);
    }
  }
  if (e.type === "user") for (const c of e.message?.content ?? []) if (c.type === "tool_result") {
    const txt = Array.isArray(c.content) ? c.content.map((x) => x.text ?? "").join("\n") : c.content;
    log(`  [${t}] ${sub}${c.is_error ? "✗" : "←"} ${indent(clip(txt, 900), "     ").trimStart()}\n`);
  }
  if (e.type === "result") {
    log(`  [${t}] AI finished: ${e.num_turns} turns, ${Math.round((e.duration_ms ?? 0) / 1000)} s${e.total_cost_usd ? `, session total $${e.total_cost_usd.toFixed(3)}` : ""}${e.is_error ? ` (error: ${e.subtype})` : ""}\n`);
    return e;
  }
  return null;
}

// a Claude Code that launched posts leaves session vars: a child claude would then not save its session
// ("Transcript saving is off — inherited CLAUDE_CODE_CHILD_SESSION marker") and could reach the parent's messaging socket
export const PARENT_VARS = /^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SSE|CHILD_|BRIDGE_|MESSAGING_|SESSION_)|CLAUDE_PID|CLAUDE_EFFORT|AI_AGENT)/i;
const CLEAN_ENV = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !PARENT_VARS.test(k)));

/**
 * run one AI task.
 * opts: project, task (name), prompt (the user message), model, effort, tools (array), web, agents (object → --agents),
 *       human (bool: the director gets the approval tool), session {key, fresh}, view, log(fn), run (id), role,
 *       hooks (false = no feedback lookup hook: dream may read the engine), system
 */
export async function run(o) {
  const p = o.project, log = o.log ?? ((s) => process.stdout.write(s));
  const dir = build(p); fs.mkdirSync(dir, { recursive: true });
  const task = o.task ?? "agent", model = modelOf(o.model);
  const effort = o.effort ?? (cfg("ai.effort") === "none" ? null : cfg("ai.effort"));
  // session: continue the saved one for this key unless fresh
  const old = o.session ? loadSessions(p)[o.session.key] : null;
  const ses = old && !o.session?.fresh ? { id: old.id, resume: true, turns: old.turns ?? 1 } : { id: randomUUID(), resume: false, turns: 0 };
  if (o.session) log(ses.resume ? `  continuing the ${o.session.key} conversation (${ses.turns} earlier request(s))\n` : `  new ${o.session.key} conversation\n`);
  // our settings: hooks only (no user settings, hooks, plugins)
  const stopMark = path.join(dir, `${task}.stop`);
  fs.rmSync(stopMark, { force: true });
  const settings = path.join(dir, `${task}.settings.json`);
  fs.writeFileSync(settings, JSON.stringify({ skipDangerousModePermissionPrompt: true, hooks: {
    ...(o.hooks === false || !p ? {} : { PostToolUse: [{ matcher: "Read|Grep|Glob|Bash|PowerShell", hooks: [{ type: "command", command: `${node("feedback/hook.mjs")} --project ${p} --run ${o.run ?? ses.id}` }] }] }),
    Stop: [{ hooks: [{ type: "command", command: `${node("agents/stophook.mjs")} "${fwd(stopMark)}"` }] }] } }, null, 1));
  const mcp = path.join(dir, `${task}.mcp.json`);
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: o.human ? { posts: approvalServer(p)(o.role ?? "director") } : {} }, null, 1));
  let agentsFile = null;
  if (o.agents) { agentsFile = path.join(dir, `${task}.agents.json`); fs.writeFileSync(agentsFile, JSON.stringify(o.agents, null, 1)); }
  const tools = [...(o.tools ?? ["Read", "Write", "Edit", "Bash"]), ...(o.web ? ["WebSearch", "WebFetch"] : []), ...(o.agents ? ["Agent", "SendMessage"] : []), ...(o.human ? ["mcp__posts__posts_ask_for_approval"] : [])];
  const args = ["--model", model, ses.resume ? "--resume" : "--session-id", ses.id,
    "--strict-mcp-config", "--mcp-config", mcp, "--setting-sources", "", "--settings", settings, "--disable-slash-commands",
    "--system-prompt", o.system ?? LEAN_SYSTEM, ...(effort ? ["--effort", effort] : []),
    "--permission-mode", "bypassPermissions", "--tools", [...new Set(tools)].join(","), "--allowedTools", [...new Set(tools)].join(","),
    ...(agentsFile ? ["--agents", agentsFile] : [])];
  const env = { ...CLEAN_ENV(), POSTS_PROJECT: p ?? "", POSTS_RUN: o.run ?? ses.id, POSTS_ROLE: o.role ?? "director", PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8",
    MAX_MCP_OUTPUT_TOKENS: String(cfg("ai.max_mcp_output_tokens")), ...(o.human ? { MCP_TOOL_TIMEOUT: HUMAN_TIMEOUT } : {}) };
  // a continued conversation already holds the manual: send only the new task (else the task drowns in a repeated 27k manual)
  const prompt = ses.resume && o.followUp ? o.followUp : o.prompt;
  fs.writeFileSync(path.join(dir, `${task}.prompt.md`), prompt);     // the exact task, kept for inspection
  const view = o.view ?? cfg("ai.view");
  const tr = aiTranscript({ model, project: p, task, run: o.run ?? ses.id, prompt: prompt });
  log(`\n── AI ${model} (${task}, ${prompt.length} chars${o.agents ? `, subagents: ${Object.keys(o.agents).join(" ")}` : ""}${o.human ? ", human mode" : ""}, view ${view})\n`);
  let r;
  try {
    r = view === "ui" || process.platform !== "win32" ? await headless(args, prompt, env, tr, log) : await windowed(args, prompt, env, tr, log, { p, task, ses, stopMark, both: view === "both" });
  } finally {
    try { const n = copySession(p, ses.id); if (n) log(`  transcripts kept: ${p ? `projects/${p}` : "data"}/logs/claude/${ses.id}/ (${n} file(s))\n`); } catch (er) { log(`  (could not copy the session transcripts: ${er.message})\n`); }
  }
  if (!r.ok && ses.resume && /no conversation found|(session|conversation).{0,40}not found/i.test(r.out)) {     // the saved conversation is gone
    saveSession(p, o.session.key, null);
    tr.end({ ok: false, error: "session gone, retrying fresh" });
    return run({ ...o, session: { ...o.session, fresh: true } });
  }
  tr.end({ ok: r.ok, error: r.ok ? undefined : r.out.slice(-4000) });
  if (r.ok && o.session) saveSession(p, o.session.key, { id: ses.id, turns: ses.turns + 1, at: new Date().toISOString() });
  if (!r.ok) {
    const head = errorHead(r.out);     // the readable line first (e.g. a usage limit and when it resets); the full output stays below
    throw new Error(`claude failed (${task})${head ? `: ${head}` : ""}\n${r.out.slice(-6000)}`);
  }
  return { ok: true, result: r.result ?? "", session: ses.id, cost: r.cost ?? null };
}

/** claude -p, stream-json */
function headless(args, prompt, env, tr, log) {
  return new Promise((resolve) => {
    const proc = spawn("claude", ["-p", "--output-format", "stream-json", "--verbose", ...args], { cwd: ROOT, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", buf = "", result = null, cost = null, isErr = false;
    proc.stdout.on("data", (d) => {
      out = (out + d).slice(-40000); buf += d;
      const lines = buf.split("\n"); buf = lines.pop();
      for (const l of lines) {
        if (!l.trim()) continue;
        tr.line(l);
        let e; try { e = JSON.parse(l); } catch { log(l + "\n"); continue; }
        const res = showEvent(e, log);
        if (res) { result = res.result ?? ""; cost = res.total_cost_usd ?? null; isErr = !!res.is_error; }
      }
    });
    proc.stderr.on("data", (d) => { out = (out + d).slice(-40000); tr.text(d); log(String(d)); });
    proc.on("error", (er) => resolve({ ok: false, out: `could not start claude (is Claude Code installed and on PATH?): ${er.message}` }));
    proc.on("close", (code) => resolve({ ok: code === 0 && !isErr, out: isErr ? `${out}\n${result}` : out, result, cost }));
    proc.stdin.end(prompt);
  });
}

// ------------------------------------------------------------------ a visible Claude Code window (Windows)
const QUIET = 30000;     // done = Stop hook fired and nothing new for QUIET ms (a background subagent's report wakes it again)
let CLAUDE_EXE = null;
const claudeExe = () => (CLAUDE_EXE ??= (() => { try { return execSync("where claude", { encoding: "utf8" }).split(/\r?\n/).find((l) => /\.exe$/i.test(l.trim()))?.trim() || "claude"; } catch { return "claude"; } })());

/** window mode: each subagent's manual goes to <base>.<name>.manual.md and its inline prompt only points there (Read is added) */
export function manualPointers(agents, base) {
  return Object.fromEntries(Object.entries(agents).map(([name, d]) => {
    const f = `${base}.${name}.manual.md`;
    fs.writeFileSync(f, d.prompt ?? "");
    const tools = d.tools && !d.tools.includes("Read") ? [...d.tools, "Read"] : d.tools;
    return [name, { ...d, tools, prompt: `Your full instructions (your manual, the VIDEO SPEC, your rules) are in ${path.relative(ROOT, f).replace(/\\/g, "/")}. Read that whole file first, then follow it for every task you get.` }];
  }));
}

async function windowed(args, prompt, env, tr, log, { p, task, ses, stopMark, both }) {
  const dir = build(p), base = path.join(dir, task), exit = `${base}.exit`, taskFile = `${base}.prompt.md`;
  fs.rmSync(exit, { force: true });
  const a = [...args];
  // interactive claude takes --agents only as inline JSON; all manuals inline (~80k chars) overflow the 32k Windows command line
  const ag = a.indexOf("--agents");
  if (ag >= 0) a[ag + 1] = JSON.stringify(manualPointers(JSON.parse(fs.readFileSync(a[ag + 1], "utf8")), base));
  a.push("--no-chrome", `Do the task in ${path.relative(ROOT, taskFile).replace(/\\/g, "/")} (read it first).`);
  const spec = `${base}.window.json`;
  fs.writeFileSync(spec, JSON.stringify({ exe: claudeExe(), args: a, exit, env }));
  const launcher = `${base}.window.cmd`;
  fs.writeFileSync(launcher, ["@echo off", "chcp 65001 >nul", `title posts · ${p ?? "dream"} · ${task}`, `cd /d "${ROOT}"`, `"${process.execPath}" "${path.join(ENGINE, "agents", "winclaude.mjs")}" "${spec}"`, ""].join("\r\n"));
  spawn(`start "posts" cmd /k call "${launcher}"`, { cwd: ROOT, shell: true, detached: true, stdio: "ignore", env }).unref();
  log(`  Claude opened in its own window (session ${ses.id}). posts waits for it; the window stays open.\n`);
  const m = mirror(ses.id, tr, both ? log : null);
  let err = null, ok = false;
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    if (m.error) { err = m.error; break; }
    const stop = fs.existsSync(stopMark) ? fs.statSync(stopMark).mtimeMs : 0;
    if (stop && Date.now() - stop > QUIET && m.lastAt <= stop + 1500) { ok = true; break; }
    if (fs.existsSync(exit)) { ok = !!stop; if (!ok) err = `the Claude window was closed before the task finished (exit ${fs.readFileSync(exit, "utf8").trim()})`; break; }
  }
  m.stop();
  return { ok, out: err ?? "", result: m.last ?? "" };
}

/** tail an interactive session's files into the transcript (same shape as stream-json) and, with log, into the run log */
export function mirror(id, tr, log = null) {
  const dir = claudeDir(), pos = new Map(), started = new Set(), m = { last: null, lastAt: 0 };
  const pump = (f, parent) => {
    if (!fs.existsSync(f)) return;
    const t = fs.readFileSync(f, "utf8"), from = pos.get(f) ?? 0, end = t.lastIndexOf("\n") + 1;
    if (end <= from) return;
    pos.set(f, end);
    for (const l of t.slice(from, end).split("\n")) {
      let e; try { e = JSON.parse(l); } catch { continue; }
      if (e.type !== "assistant" && e.type !== "user") continue;
      m.lastAt = Math.max(m.lastAt, Date.parse(e.timestamp) || Date.now());
      const ev = { type: e.type, message: e.message, parent_tool_use_id: parent };
      tr.line(JSON.stringify(ev));
      if (log) showEvent(ev, log);
      if (!parent && e.isApiErrorMessage) m.error = `${(e.message?.content ?? []).map((c) => c.text ?? "").join(" ")} ${e.error ?? ""} ${e.apiErrorStatus ?? ""}`.trim() || l.slice(0, 2000);
      if (!parent && e.type === "assistant") for (const c of e.message?.content ?? []) if (c.type === "text" && c.text.trim()) m.last = c.text;
    }
  };
  const tick = () => {
    try {
      pump(path.join(dir, `${id}.jsonl`), null);
      const sd = path.join(dir, id, "subagents");
      if (fs.existsSync(sd)) for (const f of fs.readdirSync(sd).filter((f) => f.endsWith(".meta.json"))) {
        let meta; try { meta = JSON.parse(fs.readFileSync(path.join(sd, f), "utf8")); } catch { continue; }
        if (!meta.toolUseId) continue;
        if (!started.has(f)) { started.add(f); tr.line(JSON.stringify({ type: "system", subtype: "task_started", tool_use_id: meta.toolUseId, subagent_type: meta.agentType, description: meta.description })); }
        pump(path.join(sd, f.replace(/\.meta\.json$/, ".jsonl")), meta.toolUseId);
      }
    } catch {}
  };
  const iv = setInterval(tick, 2000);
  m.stop = () => { clearInterval(iv); tick(); };
  return m;
}

/** a quick tool-limited question (QA grids: Read only) → the text */
export async function ask(o) {
  const r = await run({ ...o, tools: o.tools ?? ["Read"], view: "ui", session: null });
  return r.result;
}
