// QA: the checker's prompt comes from agents/checker.md, its JSON is parsed leniently, a round grids every picked take.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, PROJECTS } from "../../engine/core/paths.mjs";
import { cleanup, tempProject } from "./helpers.mjs";

process.env.POSTS_FEEDBACK_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fb-")), "feedback.db");
const { parse, qaPrompt, runQA, report } = await import("../../engine/qa/qa.mjs");
const { handle } = await import("../../engine/stage/prepare.mjs");
const { setProject } = await import("../../engine/catalog/catalog.mjs");
after(cleanup);

const BASE = path.join(ROOT, "tests", "baselines", "_baseline_story");

test("parse: lenient (text around the JSON, unknown fix/severity), missing scenes = ok", () => {
  const r = parse('Here:\n{"scenes": {"s1": {"ok": false, "issues": [{"tile": "2", "what": "face covered", "severity": "medium", "fix": "zoom"}]}}}\nbye', ["s1", "s2"]);
  assert.deepEqual(r.s1.issues[0], { tile: 2, what: "face covered", severity: "high", fix: "scene", change: "" });
  assert.equal(r.s2.ok, true);
  assert.throws(() => parse("no json here", ["s1"]), /no JSON:\nno json here/);
  assert.throws(() => parse("{bad json}", ["s1"]), /not valid JSON/);
});

test("prompt: VIDEO SPEC + the checker's PHASE qa + the images", () => {
  const p = tempProject(`zz_test_qap${process.pid}`, ["--format", "landscape"]);
  const t = qaPrompt(p, "pt", [{ scene: "s1", seconds: 4.1, file: "projects/x/qa/round-1/pt-s1.jpg" }]);
  assert.ok(t.startsWith("VIDEO SPEC"));
  assert.match(t, /QA REVIEW of projects\/zz_test_qap\d+ \(landscape 16:9 1920×1080, language pt\)/);
  assert.match(t, /- scene "s1" \(4\.1 s\): projects\/x\/qa\/round-1\/pt-s1\.jpg/);
  assert.ok(!/\{\{/.test(t));
});

test("a round: grids of the picked takes, the checker's issues, qa.json, the director's report", { skip: !fs.existsSync(path.join(BASE, "takes.json")) && "no baseline takes (render them: take --dir tests/baselines/_baseline_story all)" }, async () => {
  const p = tempProject(`zz_test_qar${process.pid}`, ["--style", "story", "--seconds", "10-240"]); setProject(p);
  const dir = path.join(PROJECTS, p);
  for (const f of ["script.yaml", "design.yaml", "takes.json"]) fs.copyFileSync(path.join(BASE, f), path.join(dir, f));
  for (const s of fs.readdirSync(path.join(BASE, "takes"))) {     // not fs.cpSync: it crashes node (0xC0000409) on this non-ASCII path
    fs.mkdirSync(path.join(dir, "takes", s), { recursive: true });
    for (const f of fs.readdirSync(path.join(BASE, "takes", s))) fs.copyFileSync(path.join(BASE, "takes", s, f), path.join(dir, "takes", s, f));
  }
  let asked = null;
  const ai = async (o) => { asked = o; return '{"scenes": {"s2": {"ok": false, "issues": [{"tile": 3, "what": "Ana cut in half by the frame edge", "severity": "high", "fix": "scene", "change": "camera wider"}]}}}'; };
  const r = await runQA(p, [{ p: handle(dir), lang: "pt" }], { ai, log: () => {} });
  assert.equal(asked.role, "checker");
  assert.equal(asked.model, "claude/sonnet");
  for (const s of ["s1", "s2", "s3"]) assert.ok(fs.statSync(path.join(dir, "qa", "round-1", `pt-${s}.jpg`)).size > 1000, `grid ${s}`);
  assert.equal(r.passed, false);
  assert.equal(r.langs.pt.scenes.s2.take, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "qa.json"), "utf8")).rounds.length, 1);
  assert.match(report(r, "pt"), /scene s2, take 1, tile 3 \[high, fix: scene\]: Ana cut in half by the frame edge → camera wider/);
});
