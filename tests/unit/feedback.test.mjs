import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, PROJECTS } from "../../engine/core/paths.mjs";
import { cleanup, tempProject } from "./helpers.mjs";

const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fb-")), "feedback.db");
process.env.POSTS_FEEDBACK_DB = DB;
const { add, list, setHandled, counts, close } = await import("../../engine/feedback/store.mjs");
const { lookupOf } = await import("../../engine/feedback/lookup.mjs");
const { calls, kind, stats } = await import("../../engine/feedback/sessions.mjs");
after(() => { close(); cleanup(); });

const run = (args, input) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", input, env: { ...process.env, POSTS_FEEDBACK_DB: DB } });

test("store: add with kind prefix, list open, done with resolution", () => {
  const a = add({ text: "gap: needed the widget size because INFO did not say", who: "animator", project: "x" });
  const b = add({ text: "check crashed on empty scene", kind: "bug", who: "stager" });
  assert.equal(list().find((r) => r.id === a).kind, "gap");
  assert.equal(list().find((r) => r.id === a).text, "needed the widget size because INFO did not say");
  assert.equal(setHandled([a], true, "info:animator"), 1);
  assert.ok(!list().some((r) => r.id === a));
  assert.equal(list({ all: true }).find((r) => r.id === a).resolution, "info:animator");
  assert.ok(counts().some((r) => r.who === "stager" && r.kind === "bug"));
  assert.throws(() => add({ text: "  " }), /empty text/);
  assert.throws(() => add({ text: "x", kind: "nope" }), /kind "nope"/);
  void b;
});

test("lookup detection: engine/agents reads yes, running posts or reading the project no", () => {
  assert.match(lookupOf({ tool_name: "Read", tool_input: { file_path: "C:\\x\\postsv2\\engine\\stage\\timeline.mjs" } }), /^Read engine\/stage\/timeline.mjs/);
  assert.match(lookupOf({ tool_name: "Grep", tool_input: { pattern: "useVideoConfig", path: "engine/remotion" } }), /pattern=useVideoConfig/);
  assert.match(lookupOf({ tool_name: "Bash", tool_input: { command: "grep -n place engine/stage/script.mjs | head" } }), /^Bash/);
  assert.equal(lookupOf({ tool_name: "Bash", tool_input: { command: "node posts.mjs check leo --project leo" } }), null);
  assert.equal(lookupOf({ tool_name: "Read", tool_input: { file_path: "projects/leo/shots.md" } }), null);
  assert.equal(lookupOf({ tool_name: "Bash", tool_input: { command: "ffmpeg -i projects/leo/takes/s1/take-1.mp4 x.png" } }), null);
});

test("hook script: logs a lookup row and answers with a warning (no block)", () => {
  const ev = JSON.stringify({ tool_name: "Read", agent_type: "blender", tool_input: { file_path: "engine/blender/kit.py" } });
  const r = run([path.join(ROOT, "engine", "feedback", "hook.mjs"), "--project", "leo", "--run", "r1"], ev);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "PostToolUse");
  assert.match(out.hookSpecificOutput.additionalContext, /WARNING \(blender\).*feedback gap/);
  assert.ok(!("decision" in out), "never blocks");
  const row = list({ kind: "lookup" })[0];
  assert.equal(row.who, "blender"); assert.equal(row.project, "leo"); assert.equal(row.run, "r1");
  const quiet = run([path.join(ROOT, "engine", "feedback", "hook.mjs")], JSON.stringify({ tool_name: "Read", tool_input: { file_path: "projects/leo/script.md" } }));
  assert.equal(quiet.stdout, "");
});

test("CLI: feedback add / list / done", () => {
  const P = tempProject();
  let r = run(["posts.mjs", "feedback", "idea", "a", "flower", "prop", "would", "help", "--who", "director", "--project", P]);
  assert.equal(r.status, 0, r.stderr); const id = Number(r.stdout.match(/#(\d+)/)[1]);
  r = run(["posts.mjs", "feedback", "list", "--project", P]);
  assert.match(r.stdout, new RegExp(`#${id} .* idea \\[director@${P}\\] a flower prop would help`));
  r = run(["posts.mjs", "feedback", "done", String(id), "--as", "wontfix"]);
  assert.match(r.stdout, /done: 1 row/);
  r = run(["posts.mjs", "feedback", "done", String(id), "--as", "maybe"]);
  assert.notEqual(r.status, 0); assert.match(r.stderr, /--as info:<role>/);
});

test("sessions: lookups counted per agent type from project log copies", () => {
  const P = tempProject();
  const d = path.join(PROJECTS, P, "logs", "claude", "s1");
  fs.mkdirSync(path.join(d, "subagents"), { recursive: true });
  const ev = (id, name, input, result) => [
    JSON.stringify({ message: { content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({ message: { content: [{ type: "tool_result", tool_use_id: id, content: result }] } })];
  fs.writeFileSync(path.join(d, "director.jsonl"), [...ev("a", "Read", { file_path: "engine/x.mjs" }, "x".repeat(4000)), ...ev("b", "Bash", { command: "node posts.mjs check" }, "ok")].join("\n"));
  fs.writeFileSync(path.join(d, "subagents", "agent-1.jsonl"), ev("c", "Read", { file_path: "projects/p/render.png" }, "img").join("\n"));
  fs.writeFileSync(path.join(d, "subagents", "agent-1.meta.json"), JSON.stringify({ agentType: "animator" }));
  const st = stats({ project: P });
  assert.equal(st.director.calls, 2); assert.equal(st.director.lookups, 1);
  assert.equal(st.animator.lookups, 0, "looking at a render is the job");
  assert.equal(calls(path.join(d, "director.jsonl")).length, 2);
  assert.equal(kind({ tool: "Bash", input: { command: "cd x && cat engine/a.mjs" }, error: false }).k, "shell");
});
