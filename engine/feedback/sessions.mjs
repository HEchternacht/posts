// sessions.mjs — keep every Claude transcript (director + subagents) INSIDE the project, and measure lookups.
//   copySession(p, sessionId): ~/.claude/projects/<slug>/<session>.jsonl (+ <session>/subagents/*.jsonl + .meta.json)
//                              → projects/<p>/logs/claude/<session>/  (safe from Claude cache cleans; re-copy = update)
//   stats({project, days}):    per agent type: tool calls, lookups (reads to understand, not to do the job), tokens read
// v1 waste.mjs, now reading the project copies.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, PROJECTS, LOGS } from "../core/paths.mjs";

export const claudeDir = (cwd = ROOT) => path.join(os.homedir(), ".claude", "projects", path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, "-"));

function copyFile(src, dst) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }

/** copy one session (and its subagents) into projects/<p>/logs/claude/<session>/ → number of files */
export function copySession(p, sessionId, cwd = ROOT) {
  const base = claudeDir(cwd), out = p ? path.join(PROJECTS, p, "logs", "claude", sessionId) : path.join(LOGS, "claude", sessionId);     // no project: dream
  let n = 0;
  const main = path.join(base, `${sessionId}.jsonl`);
  if (fs.existsSync(main)) { copyFile(main, path.join(out, "director.jsonl")); n++; }
  const sub = path.join(base, sessionId, "subagents");
  if (fs.existsSync(sub)) for (const f of fs.readdirSync(sub)) { copyFile(path.join(sub, f), path.join(out, "subagents", f)); n++; }
  return n;
}

// ------------------------------------------------------------------ lookup stats
const LOOK = /^\s*(cat|head|tail|sed -n|grep|rg|ls|find|type|Get-Content|Select-String|dir|wc)\b/;
const SRC_LOOK = /\b(sed -n|grep|cat)\b[^|]*(engine|agents)\//;
const LEAD = /^\s*(cd\s+("[^"]*"|\S+)|[A-Z]\w*=("[^"]*"|\S+))\s*(;|&&)\s*/;
const short = (s) => String(s).replace(/\\/g, "/").replace(/^.*?\/postsv2\//, "").replace(/\s+/g, " ").slice(0, 150);

/** tool calls of one transcript: [{tool, input, error, size}] */
export function calls(file) {
  const out = [], pending = new Map();
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    for (const c of j.message?.content ?? []) {
      if (c.type === "tool_use") pending.set(c.id, { tool: c.name, input: c.input ?? {} });
      if (c.type === "tool_result" && pending.has(c.tool_use_id)) {
        const p = pending.get(c.tool_use_id), text = typeof c.content === "string" ? c.content : (c.content ?? []).map((x) => x.text ?? "").join("");
        out.push({ ...p, error: !!c.is_error || /^Exit code [1-9]/.test(text), size: text.length });
      }
    }
  }
  return out;
}
/** a lookup = reading to understand, not doing the task → {k, what} or null */
export function kind(c) {
  const i = c.input;
  if (c.tool === "Read" && /\.(png|jpe?g|webp|gif)$/i.test(i.file_path ?? "")) return null;     // looking at a render = the job
  if (c.tool === "Read") return { k: "read", what: short(i.file_path) + (i.offset ? `:${i.offset}` : "") };
  if (c.tool === "Grep") return { k: "grep", what: `"${i.pattern}" in ${short(i.path ?? ".")}${i.glob ? ` (${i.glob})` : ""}` };
  if (c.tool === "Glob") return { k: "glob", what: `${i.pattern} in ${short(i.path ?? ".")}` };
  if (c.tool === "Bash" || c.tool === "PowerShell") {
    let cmd = String(i.command ?? "");
    while (LEAD.test(cmd)) cmd = cmd.replace(LEAD, "");
    if (LOOK.test(cmd) || SRC_LOOK.test(cmd)) return { k: "shell", what: short(cmd) };
    if (c.error) return { k: "failed", what: short(cmd) };
  }
  return null;
}

/** {type: {runs, calls, lookups, bytes, items: [[what, {n, bytes}]]}} over projects/<p>/logs/claude */
export function stats({ project = null, days = 30 } = {}) {
  const since = Date.now() - days * 864e5, out = {};
  const S = (t) => (out[t] ??= { runs: 0, calls: 0, lookups: 0, bytes: 0, items: new Map() });
  const add = (t, c) => {
    const s = S(t), k = kind(c);
    s.calls++;
    if (!k) return;
    s.lookups++; s.bytes += c.size;
    const key = `${k.k.padEnd(6)} ${k.what}`, it = s.items.get(key) ?? { n: 0, bytes: 0 };
    it.n++; it.bytes += c.size; s.items.set(key, it);
  };
  const projects = project ? [project] : fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS) : [];
  for (const p of projects) {
    const base = path.join(PROJECTS, p, "logs", "claude");
    if (!fs.existsSync(base)) continue;
    for (const ses of fs.readdirSync(base)) {
      const d = path.join(base, ses), main = path.join(d, "director.jsonl");
      if (fs.existsSync(main) && fs.statSync(main).mtimeMs >= since) { S("director").runs++; for (const c of calls(main)) add("director", c); }
      const sub = path.join(d, "subagents");
      for (const f of fs.existsSync(sub) ? fs.readdirSync(sub).filter((x) => x.endsWith(".jsonl")) : []) {
        const file = path.join(sub, f);
        if (fs.statSync(file).mtimeMs < since) continue;
        let t = "subagent";
        try { t = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, ".meta.json"), "utf8")).agentType ?? t; } catch {}
        S(t).runs++;
        for (const c of calls(file)) add(t, c);
      }
    }
  }
  for (const s of Object.values(out)) s.items = [...s.items].sort((x, y) => y[1].n - x[1].n || y[1].bytes - x[1].bytes);
  return out;
}
