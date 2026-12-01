import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { ROOT } from "../../engine/core/paths.mjs";
import { cleanup, tempProject, cli } from "./helpers.mjs";

process.env.POSTS_FEEDBACK_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fb-")), "feedback.db");
const { manual, rolePrompt, phaseText, subagents, ROLES, SUBAGENT_ROLES, fill } = await import("../../engine/agents/prompt.mjs");
const ap = await import("../../engine/agents/approvals.mjs");
const { approvalServer } = await import("../../engine/agents/claude.mjs");
const { setProject } = await import("../../engine/catalog/catalog.mjs");
after(cleanup);

const P = tempProject(undefined, ["--format", "landscape", "--seconds", "40-60"]);
const H = tempProject(`zz_test_h${process.pid}`, ["--mode", "human"]);

test("every manual parses: front matter + JOB / FAST PATH / RULES / INFO", () => {
  for (const r of ROLES) {
    const m = manual(r);
    assert.ok(m.meta.description && m.meta.model && m.meta.tools.length, `${r} front matter`);
    for (const s of ["JOB:", "FAST PATH", "RULES:"]) assert.ok(m.body.includes(s), `${r} has ${s}`);
  }
  for (const ph of ["story", "story-revise", "story-rewrite", "story-missing", "build", "build-check", "qa", "fix"]) assert.ok(manual("director").phases[ph], ph);
});

test("prompts: VIDEO SPEC first, common, role, refs, catalog; prefs only where asked; no leftovers", () => {
  setProject(P);
  const st = rolePrompt("stager", P), md = rolePrompt("media", P);
  assert.ok(st.startsWith("VIDEO SPEC"));
  assert.match(st, /landscape 16:9, 1920×1080/);
  assert.match(st, /40–60 s/);
  assert.match(st, /IMPORTANT: take the direct path/);
  assert.match(st, /KEYS — design.yaml/);
  assert.match(st, /CATALOG .*\n[\s\S]*cafe/);
  assert.match(st, /--who stager --project zz_test/);
  assert.ok(!/<project>|<role>|\{\{/.test(st), "placeholders filled");
  assert.match(md, /MEDIA COMMANDS/);
  const prefs = (fs.readFileSync(path.join(ROOT, "config", "posts.config.yaml"), "utf8").match(/direct: "(.{20})/) ?? [])[1];
  if (prefs) { assert.ok(st.includes("THE USER'S PREFERENCES")); assert.ok(!md.includes("THE USER'S PREFERENCES"), "media gets no prefs"); }
  assert.ok(!st.includes("HUMAN IN THE LOOP"));
});

test("human mode: approval rule + the tool on every subagent", () => {
  setProject(H);
  assert.match(rolePrompt("blender", H), /HUMAN IN THE LOOP/);
  const ag = subagents(H, { approvalServer: approvalServer(H) });
  for (const r of SUBAGENT_ROLES) {
    assert.ok(ag[r].tools.includes("mcp__posts__posts_ask_for_approval"), r);
    assert.equal(ag[r].mcpServers[0].posts.args.at(-1), r);
  }
  assert.ok(!subagents(P).researcher.tools.some((t) => t.startsWith("mcp__posts")));
});

test("phase texts fill placeholders; unknown ones fail loudly", () => {
  setProject(P);
  const t = phaseText(P, "story", { note: "Wishes: more jokes\n" });
  assert.match(t, /Spoken lines in pt/); assert.match(t, /40-60 s/); assert.match(t, /Wishes: more jokes/);
  assert.match(phaseText(P, "qa", { report: "R" }), /reported:\nR/);
  assert.throws(() => phaseText(P, "qa"), /\{\{report\}\} has no value/);
  assert.throws(() => fill("{{nope}}", {}), /no value/);
  assert.throws(() => phaseText(P, "nope"), /no "## PHASE nope"/);
});

test("approvals: ask, answer kinds, same question reuses / returns the stored answer once", () => {
  const q = ap.ask(H, { who: "blender", message: "flower ok?", files: ["catalog/props/bench/1/thumb.png"] });
  assert.equal(q.status, "pending"); assert.deepEqual(q.missing, []);
  assert.equal(ap.ask(H, { who: "blender", message: "flower ok?", files: ["catalog/props/bench/1/thumb.png"] }).id, q.id, "same pending");
  ap.answer(H, q.id, "make it red");
  const again = ap.ask(H, { who: "blender", message: "flower ok?", files: ["catalog/props/bench/1/thumb.png"] });
  assert.equal(again.status, "changes"); assert.match(ap.reply(again), /CHANGES.*make it red/s);
  ap.consume(H, again.id);
  assert.equal(ap.ask(H, { who: "blender", message: "flower ok?", files: ["catalog/props/bench/1/thumb.png"] }).status, "pending", "consumed → a new question");
  const r = ap.ask(H, { who: "media", message: "logo?" });
  assert.equal(ap.answer(H, r.id, "ok").status, "approved");
  assert.throws(() => ap.answer(H, r.id, "ok"), /already answered/);
  const j = ap.ask(H, { who: "media", message: "poster?" });
  assert.equal(ap.answer(H, j.id, "reject: wrong movie").note, "wrong movie");
  assert.throws(() => ap.ask(H, { who: "x", message: " " }), /message is empty/);
});

test("approval MCP server: initialize, tools/list, a blocking tools/call answered from outside", async () => {
  const proc = spawn(process.execPath, [path.join(ROOT, "engine", "agents", "approval-mcp.mjs"), "--project", H, "--who", "animator"], { cwd: ROOT, env: process.env });
  const got = []; let buf = "";
  proc.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const send = (o) => proc.stdin.write(JSON.stringify(o) + "\n");
  const waitFor = async (id) => { for (let t = 0; t < 100; t++) { const m = got.find((x) => x.id === id); if (m) return m; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`no reply ${id}`); };
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal((await waitFor(1)).result.serverInfo.name, "posts");
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.equal((await waitFor(2)).result.tools[0].name, "posts_ask_for_approval");
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "posts_ask_for_approval", arguments: { message: "widget still ok?", files: [] } } });
  let q; for (let t = 0; t < 50 && !q; t++) { q = ap.list(H, { status: "pending" }).find((a) => a.message === "widget still ok?"); await new Promise((r) => setTimeout(r, 100)); }
  assert.ok(q, "pending question written");
  assert.ok(!got.some((x) => x.id === 3), "still blocking");
  const r = cli("answer", H, q.id, "ok");
  assert.equal(r.code, 0, r.all);
  assert.match((await waitFor(3)).result.content[0].text, /^APPROVED/);
  proc.kill();
});

test("claude errors: the readable line first (usage limit), also from an output cut mid-line", async () => {
  const { errorHead } = await import("../../engine/agents/claude.mjs");
  assert.equal(errorHead('{"type":"result","is_error":true,"result":"You\'ve hit your limit · resets 6:30am","api_error_status":429,"api_error":"usage_limit_reached"}'), "You've hit your limit · resets 6:30am (HTTP 429 usage_limit_reached)");
  assert.equal(errorHead('cut":4},"is_error":true,"num_turns":1,"api_error_status":429,"result":"limit · resets 6:30am","type":"result"}'), "limit · resets 6:30am (HTTP 429)");
  assert.equal(errorHead("no json here"), null);
});

test("window mode: subagent manuals go to files, the inline --agents JSON stays under the 32k Windows command line", async () => {
  const { manualPointers } = await import("../../engine/agents/claude.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "win-")), base = path.join(dir, "director-build");
  const agents = { stager: { description: "s", prompt: "M".repeat(40000), tools: ["Bash", "Write"] }, checker: { description: "c", prompt: "C".repeat(40000), tools: ["Read"] } };
  const out = manualPointers(agents, base);
  assert.ok(JSON.stringify(out).length < 2000);
  assert.equal(fs.readFileSync(`${base}.stager.manual.md`, "utf8"), agents.stager.prompt);
  assert.deepEqual(out.stager.tools, ["Bash", "Write", "Read"]);
  assert.deepEqual(out.checker.tools, ["Read"]);
  assert.match(out.stager.prompt, /director-build\.stager\.manual\.md\. Read that whole file first/);
});

test("a child claude gets none of the parent Claude Code session vars (else: no transcript saved)", async () => {
  const { PARENT_VARS } = await import("../../engine/agents/claude.mjs");
  for (const k of ["CLAUDECODE", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_CHILD_NOTES_DIR", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_BRIDGE_SESSION_ID", "CLAUDE_PID", "AI_AGENT"]) assert.ok(PARENT_VARS.test(k), k);
  for (const k of ["CLAUDE_CODE_ALWAYS_SHOW_THINKING", "PATH", "GRADIUM_API_KEY"]) assert.ok(!PARENT_VARS.test(k), k);
});

test("--seconds: one number gets ±15% room (no cut words, no filler); a range stays as given", async () => {
  const { seconds } = await import("../../engine/cli/project.mjs");
  assert.deepEqual(seconds("45"), [38, 52]);
  assert.deepEqual(seconds("10"), [9, 12]);
  assert.deepEqual(seconds("60-90"), [60, 90]);
  assert.throws(() => seconds("abc"), /"60-90" or "45"/);
});
