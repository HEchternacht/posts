// the 4-phase pipeline with a fake AI (writes what a real director would), fake renders, fake QA; `check` is the real one.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, PROJECTS } from "../../engine/core/paths.mjs";
import { cleanup, tempProject } from "./helpers.mjs";

process.env.POSTS_FEEDBACK_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fb-")), "feedback.db");
process.env.POSTS_TTS = "none";
const { runPipeline, approve, postsCmd, finalRequest } = await import("../../engine/pipeline/run.mjs");
const { readState, updateState } = await import("../../engine/pipeline/state.mjs");
const { setSpec } = await import("../../engine/pipeline/spec.mjs");
const ap = await import("../../engine/agents/approvals.mjs");
const { setProject } = await import("../../engine/catalog/catalog.mjs");
after(cleanup);

const BASE = path.join(ROOT, "tests", "baselines", "_baseline_story");
const STYLE = ["--style", "story", "--seconds", "10-240", "--lang", "pt", "--format", "portrait"];
const quiet = () => {};

/** a fake director: story → script.md + shots.md, build/fix/qa → the baseline's staging (or a broken one first) */
function fakeAI(p, o = {}) {
  const calls = [];
  const dir = path.join(PROJECTS, p);
  const ai = async (a) => {
    calls.push(a);
    const task = a.task.replace(/^director-/, "");
    if (task === "story") {
      if (!(o.onlyScript && calls.filter((c) => c.task === "director-story").length === 1)) fs.writeFileSync(path.join(dir, "shots.md"), "# shots\n" + "take 1: camera wide, Ana walks in.\n".repeat(30));
      fs.writeFileSync(path.join(dir, "script.md"), "# script\n" + "Ana diz: ola.\n".repeat(30));
    } else {
      for (const f of ["design.yaml", "script.yaml"]) fs.copyFileSync(path.join(BASE, f), path.join(dir, f));
      if (o.brokenFirst && calls.length === 1) fs.writeFileSync(path.join(dir, "script.yaml"), "scenes:\n  - id: a\n    type: nope\n");
    }
    return { ok: true, result: "done", session: "s", cost: 0 };
  };
  return { ai, calls };
}
/** check runs for real; take / final are recorded, not rendered */
function fakePosts(p) {
  const ran = [];
  const posts = async (log, ...a) => {
    ran.push(a.join(" "));
    if (a[0] === "check") return postsCmd(log, ...a);
    if (a[0] === "final") { const out = path.join(PROJECTS, p, "out"); fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, `${p}${a.includes("--draft") ? ".draft" : ""}.mp4`), "x"); }
    return { ok: true, out: "" };
  };
  return { posts, ran };
}
/** QA rounds from a list of pass/fail */
function fakeQA(results) {
  let i = 0;
  return async () => {
    const passed = results[Math.min(i++, results.length - 1)];
    return { n: i, passed, issues: passed ? 0 : 1, langs: { pt: { scenes: { s1: { take: 1, ok: passed, issues: passed ? [] : [{ tile: 2, what: "Ana's face is covered by the picture", severity: "high", fix: "scene", change: "move the picture right" }] } } } } };
  };
}

test("ai mode: story → build → qa (fix round) → pre-final stop → approve → final", async () => {
  const p = tempProject(`zz_test_run${process.pid}`, STYLE); setProject(p);
  const { ai, calls } = fakeAI(p), { posts, ran } = fakePosts(p);
  let r = await runPipeline(p, {}, { ai, posts, qa: fakeQA([false, true]), log: quiet });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.done, ["story", "build", "qa"]);
  assert.equal(r.review, "approval");
  const story = calls[0];
  assert.equal(story.model, "claude/opus");
  assert.ok(story.prompt.startsWith("VIDEO SPEC"));
  assert.match(story.prompt, /PHASE 1 — STORY/);
  assert.match(story.prompt, /EXAMPLE shots\.md/);
  assert.equal(story.human, false);
  assert.deepEqual(Object.keys(story.agents).sort(), ["animator", "blender", "checker", "media", "researcher", "stager"]);
  assert.ok(!JSON.stringify(story.agents).includes("posts_ask_for_approval"), "ai mode: no approval tool");
  assert.equal(story.session.fresh, true);
  const qaCall = calls.find((c) => c.task === "director-qa");
  assert.match(qaCall.prompt, /PHASE 3 — REVIEW[\s\S]*face is covered[\s\S]*move the picture right/);
  assert.ok(ran.filter((x) => x === `take ${p} all`).length === 2, "takes after build and after the QA fix");
  assert.ok(ran.includes(`final ${p} --draft`));
  const a = finalRequest(p);
  assert.equal(a.status, "pending");
  assert.deepEqual(a.files, [`projects/${p}/out/${p}.draft.mp4`]);
  assert.equal(readState(p).running, undefined);

  approve(p);
  r = await runPipeline(p, {}, { ai, posts, qa: fakeQA([true]), log: quiet });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.done, ["final"]);
  assert.ok(r.video.endsWith(`${p}.mp4`));
  assert.ok(ran.includes(`final ${p}`));
  const s = readState(p);
  assert.ok(s.done.final && s.approved && s.last.ok);
  assert.ok(fs.readFileSync(path.join(PROJECTS, p, "logs", "run.log"), "utf8").includes("═══ final"));
});

test("story gate: re-asks for the missing file; never written → fails with sizes", async () => {
  const p = tempProject(`zz_test_gate${process.pid}`, STYLE); setProject(p);
  const { ai, calls } = fakeAI(p, { onlyScript: true });
  const r = await runPipeline(p, { until: "story" }, { ai, ...fakePosts(p), log: quiet });
  assert.equal(r.ok, true, r.error);
  assert.match(calls[1].prompt, /shots\.md is missing or too short/);
  assert.equal(calls[1].session.fresh, false, "same conversation");

  const q = tempProject(`zz_test_gate2${process.pid}`, STYLE); setProject(q);
  const r2 = await runPipeline(q, { until: "story" }, { ai: async () => ({ ok: true }), ...fakePosts(q), log: quiet });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /script\.md is 0 bytes \(needs ≥ 200\)/);
  assert.equal(readState(q).last.ok, false);
  assert.match(readState(q).last.error, /story/);
});

test("build: a failing check goes back to the director with the full error, then passes", async () => {
  const p = tempProject(`zz_test_chk${process.pid}`, STYLE); setProject(p);
  updateState(p, (s) => { s.done.story = "x"; });
  const { ai, calls } = fakeAI(p, { brokenFirst: true });
  const r = await runPipeline(p, { until: "build" }, { ai, ...fakePosts(p), log: quiet });
  assert.equal(r.ok, true, r.error);
  assert.equal(calls[1].task, "director-build");
  assert.match(calls[1].prompt, /check .* fails:[\s\S]*needs a type key/);
  assert.equal(calls[1].session.fresh, false);
});

test("qa still failing after max_rounds = phase failed, not done (v2 fix)", async () => {
  const p = tempProject(`zz_test_qa${process.pid}`, STYLE); setProject(p);
  updateState(p, (s) => { s.done.story = s.done.build = "x"; });
  const { ai } = fakeAI(p);
  for (const f of ["design.yaml", "script.yaml"]) fs.copyFileSync(path.join(BASE, f), path.join(PROJECTS, p, f));
  const r = await runPipeline(p, {}, { ai, ...fakePosts(p), qa: fakeQA([false]), log: quiet });
  assert.equal(r.ok, false);
  assert.match(r.error, /qa: still failing after 3 round\(s\)[\s\S]*face is covered/);
  assert.equal(readState(p).done.qa, undefined);
});

test("human mode: approval tool everywhere; the pre-final always asks; a change note fixes and asks again", async () => {
  const p = tempProject(`zz_test_hum${process.pid}`, [...STYLE, "--mode", "human"]); setProject(p);
  updateState(p, (s) => { s.done.story = s.done.build = s.done.qa = "x"; });
  const { ai, calls } = fakeAI(p), { posts } = fakePosts(p);
  let r = await runPipeline(p, { approval: false }, { ai, posts, qa: fakeQA([true]), log: quiet });
  assert.equal(r.review, "approval", "human mode ignores --no-approval");
  const a = finalRequest(p);
  ap.answer(p, a.id, "a música está alta demais", "test");
  r = await runPipeline(p, {}, { ai, posts, qa: fakeQA([true]), log: quiet });
  const fix = calls.find((c) => c.task === "director-fix");
  assert.ok(fix, "the change note went to the director");
  assert.match(fix.prompt, /a música está alta demais/);
  assert.match(fix.prompt, /HUMAN IN THE LOOP/);
  assert.equal(fix.human, true);
  assert.ok(JSON.stringify(fix.agents.stager).includes("mcp__posts__posts_ask_for_approval"));
  assert.equal(r.review, "approval", "after the fix: QA again, a new draft, a new request");
  const b = finalRequest(p);
  assert.notEqual(b.id, a.id);
  assert.equal(b.status, "pending");
});

test("a fix while the pre-final waits retires that request: the next run renders a NEW draft and asks again", async () => {
  const p = tempProject(`zz_test_pre${process.pid}`, STYLE); setProject(p);
  updateState(p, (s) => { s.done = { story: "x", build: "x", qa: "x" }; });
  const { ai } = fakeAI(p), { posts, ran } = fakePosts(p);
  await runPipeline(p, {}, { ai, posts, qa: fakeQA([true]), log: quiet });
  const a = finalRequest(p);
  assert.equal(a.status, "pending");
  await runPipeline(p, { fix: "voices were missing: retake" }, { ai, posts, log: quiet });
  assert.equal(ap.get(p, a.id).status, "superseded", "the old draft's request is out of the inbox");
  const drafts = ran.filter((x) => x === `final ${p} --draft`).length;
  const r = await runPipeline(p, {}, { ai, posts, qa: fakeQA([true]), log: quiet });
  assert.equal(r.review, "approval");
  assert.equal(ran.filter((x) => x === `final ${p} --draft`).length, drafts + 1, "a new draft was rendered");
  assert.notEqual(finalRequest(p).id, a.id);
});

test("fix clears qa/final/approval; redo story: note = revision, none = rewrite; spec change after build = build again", async () => {
  const p = tempProject(`zz_test_fix${process.pid}`, STYLE); setProject(p);
  updateState(p, (s) => { s.done = { story: "x", build: "x", qa: "x", final: "x" }; s.approved = "x"; });
  const { ai, calls } = fakeAI(p);
  let r = await runPipeline(p, { fix: "Ana mais perto" }, { ai, ...fakePosts(p), log: quiet });
  assert.equal(r.ok, true, r.error);
  let s = readState(p);
  assert.ok(s.done.build && !s.done.qa && !s.done.final && !s.approved);

  fs.writeFileSync(path.join(PROJECTS, p, "shots.md"), "x".repeat(600));
  r = await runPipeline(p, { redo: "story", note: "mais piadas", until: "story" }, { ai, ...fakePosts(p), log: quiet });
  assert.match(calls.at(-1).prompt, /STORY, REVISION[\s\S]*mais piadas/);
  assert.equal(calls.at(-1).session.fresh, false);
  assert.ok(!readState(p).done.build, "redo story clears the later phases");
  r = await runPipeline(p, { redo: "story", until: "story" }, { ai, ...fakePosts(p), log: quiet });
  assert.match(calls.at(-1).prompt, /REWRITE FROM SCRATCH/);

  await runPipeline(p, { until: "build" }, { ai, ...fakePosts(p), log: quiet });
  assert.ok(readState(p).done.build);
  setSpec(p, { max_seconds: 200 });
  const n = calls.length;
  await runPipeline(p, { until: "build" }, { ai, ...fakePosts(p), log: quiet });
  assert.equal(calls[n].task, "director-build", "spec changed → build again");
  setSpec(p, { max_seconds: 180 });
  await runPipeline(p, { fix: "keep every word" }, { ai, ...fakePosts(p), log: quiet });
  assert.ok(readState(p).done.build, "a fix after a spec change re-takes under the new spec: the build stands");
  const m = calls.length;
  await runPipeline(p, { until: "build" }, { ai, ...fakePosts(p), log: quiet });
  assert.equal(calls.length, m, "no second build after the fix");
});

test("one run per project", async () => {
  const p = tempProject(`zz_test_lock${process.pid}`, STYLE);
  updateState(p, (s) => { s.running = { pid: process.pid, phase: "build" }; });
  await assert.rejects(runPipeline(p, {}, { ai: async () => ({}), log: quiet }), /already running \(pid \d+, phase build\)/);
  updateState(p, (s) => { delete s.running; });
});

test("checker gate: a picked take without an OK verdict sends the director back (build-verify), then the run goes on", async () => {
  const p = tempProject(`zz_test_verdict${process.pid}`, STYLE); setProject(p);
  const { ai, calls } = fakeAI(p), base = fakePosts(p);
  let open = 1;
  const posts = async (log, ...a) => (a[0] === "verdict" ? (open-- > 0 ? { ok: false, out: "picked takes not OK by the checker:\n- s2/take-6: never checked" } : { ok: true, out: "" }) : base.posts(log, ...a));
  const r = await runPipeline(p, { until: "build" }, { ai, posts, qa: fakeQA([true]), log: quiet });
  assert.equal(r.ok, true, r.error);
  const v = calls.filter((c) => /PHASE build-verify|have no OK from the checker/.test(c.prompt));
  assert.equal(v.length, 1);
  assert.match(v[0].prompt, /s2\/take-6: never checked/);
  assert.match(v[0].followUp, /^NEW TASK in the same project[\s\S]*s2\/take-6: never checked/, "a continued conversation gets only the task, not the manual again");
});

test("verdict + unchecked: only an OK on the picked take closes it", async () => {
  const { verdict, unchecked, saveTakes } = await import("../../engine/render/takes.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verdict-"));
  saveTakes(dir, { scenes: { s1: { pick: 2, takes: [{ n: 1 }, { n: 2 }] }, s2: { pick: 1, takes: [{ n: 1 }] } } });
  const p = { dir };
  assert.deepEqual(unchecked(p, ["s1", "s2", "s3"]).map((x) => `${x.scene}:${x.why}`), ["s1:never checked", "s2:never checked", "s3:no take"]);
  verdict(p, "s1", 2, "OK");
  verdict(p, "s2", 1, "picture over Zeca's face (at 3s)");
  assert.deepEqual(unchecked(p, ["s1", "s2"]).map((x) => `${x.scene}:${x.why}`), ["s2:checker: picture over Zeca's face (at 3s)"]);
  verdict(p, "s2", 1, "OK — kept on purpose: the gag");
  assert.deepEqual(unchecked(p, ["s1", "s2"]), []);
  assert.throws(() => verdict(p, "s1", 9, "OK"), /has takes: 1, 2/);
});
