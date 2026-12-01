// LIVE (costs a few cents, haiku): node tests/live/runner.live.mjs
// headless claude + human mode: hook warns on an engine read, the approval tool round-trips, transcripts land in the project.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
process.env.POSTS_FEEDBACK_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fb-")), "feedback.db");
const { ROOT, PROJECTS } = await import("../../engine/core/paths.mjs");
const { newProject } = await import("../../engine/cli/project.mjs");
const { run } = await import("../../engine/agents/claude.mjs");
const ap = await import("../../engine/agents/approvals.mjs");
const { list, close } = await import("../../engine/feedback/store.mjs");

const P = "zz_live_runner";
fs.rmSync(path.join(PROJECTS, P), { recursive: true, force: true });
newProject(P, { theme: "live test", mode: "human" });
let answered = null;
const iv = setInterval(() => { const q = ap.list(P, { status: "pending" })[0]; if (q) { answered = ap.answer(P, q.id, "ok", "test"); console.log(`   [test answered ${q.id}: ${q.message}]`); } }, 500);
try {
  const r = await run({ project: P, task: "live", model: "haiku", effort: null, human: true, view: "ui", tools: ["Read", "Bash"],
    prompt: `Do exactly these steps, nothing else:
1. Use the Read tool on engine/core/paths.mjs (only the first 5 lines: limit 5).
2. Call the tool posts_ask_for_approval with message "live test flower" and files ["catalog/props/bench/1/thumb.png"].
3. Reply with one line: the first word the approval tool returned.`, log: (s) => process.stdout.write(s) });
  clearInterval(iv);
  console.log("\nRESULT:", r.result);
  assert.ok(answered, "the agent asked for approval");
  assert.match(r.result, /APPROVED/i);
  const rows = list({ project: P, kind: "lookup" });
  assert.ok(rows.some((x) => /engine\/core\/paths.mjs/.test(x.text)), "hook logged the engine read");
  assert.ok(fs.existsSync(path.join(PROJECTS, P, "logs", "claude", r.session, "director.jsonl")), "transcript copied");
  assert.ok(fs.readdirSync(path.join(PROJECTS, P, "logs", "ai")).length, "ai log");
  const tr = fs.readFileSync(path.join(PROJECTS, P, "logs", "claude", r.session, "director.jsonl"), "utf8");
  assert.match(tr, /WARNING \(director\)/, "the warning reached the agent");
  console.log("LIVE OK: approval round-trip, hook warning + lookup row, transcripts kept");
} finally { clearInterval(iv); close(); fs.rmSync(path.join(PROJECTS, P), { recursive: true, force: true }); }
