// hook.mjs — Claude Code PostToolUse hook, run for every Read / Grep / Glob / Bash of the director and every subagent:
//   node engine/feedback/hook.mjs --project <p> --run <id>      (JSON event on stdin)
// When the tool touched engine/ (code) or agents/ (manuals, already pasted into the prompt) it
//   1. logs a "lookup" row in data/feedback.db (who = the subagent type, or director)
//   2. answers with additionalContext: a WARNING (never blocks — the user decided: warn, don't block).
// Lean on purpose (runs on every tool call): only node built-ins + the store.
import { add, close } from "./store.mjs";
import { lookupOf } from "./lookup.mjs";

const a = process.argv.slice(2), opt = (k) => { const i = a.indexOf(k); return i < 0 ? null : a[i + 1]; };
{
  let s = "";
  for await (const c of process.stdin) s += c;
  let ev = {};
  try { ev = JSON.parse(s || "{}"); } catch { process.exit(0); }
  const what = lookupOf(ev);
  if (what) {
    const who = ev.agent_type || "director";
    try { add({ kind: "lookup", who, project: opt("--project") ?? process.env.POSTS_PROJECT ?? null, run: opt("--run") ?? process.env.POSTS_RUN ?? null, text: what, file: what.split(" ")[1] ?? null }); } catch {}
    close();
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext:
      `WARNING (${who}): ${what.split(" ")[1]} is off limits — engine/ is code and agents/ manuals are already in your prompt. ` +
      `Check the INFO section of your instructions first. If the answer was missing there, finish your task, then report it once: ` +
      `node posts.mjs feedback gap "<what I needed> because <why my instructions did not say it>" --who ${who}` } }));
  }
}
