// language versions: from the VIDEO SPEC, translator prompt from agents/translator.md, only strings go to the AI, idempotent,
// lang/<l>/ is a normal project folder spoken in <l> (own plates, no v1 junction).
process.env.POSTS_TTS = "none";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, PROJECTS } from "../../engine/core/paths.mjs";
import { cleanup, tempProject } from "./helpers.mjs";

process.env.POSTS_FEEDBACK_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fb-")), "feedback.db");
const { makeVersions, langPlan } = await import("../../engine/stage/translate.mjs");
const { handle, prepare } = await import("../../engine/stage/prepare.mjs");
const { setProject } = await import("../../engine/catalog/catalog.mjs");
after(cleanup);

const BASE = path.join(ROOT, "tests", "baselines", "_baseline_story");

test("translate: spec languages, prompt, strings only, idempotent; the version is spoken in its language", async () => {
  const p = tempProject(`zz_test_lang${process.pid}`, ["--style", "story", "--seconds", "10-240", "--languages", "en"]); setProject(p);
  const dir = path.join(PROJECTS, p);
  for (const f of ["script.yaml", "design.yaml"]) fs.copyFileSync(path.join(BASE, f), path.join(dir, f));
  assert.deepEqual(langPlan(dir), { source: "pt", targets: ["en"], timing: "own" });
  const calls = [];
  const ai = async (o) => {
    calls.push(o);
    const items = JSON.parse(o.prompt.match(/\{\n[\s\S]*?\n\}/)[0]);
    return JSON.stringify(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, `EN ${v}`])));
  };
  const r = await makeVersions(dir, { ai, log: () => {} });
  assert.deepEqual(r.map((v) => [v.lang, v.rebuilt]), [["en", true]]);
  assert.equal(calls[0].role, "translator");
  assert.ok(calls[0].prompt.startsWith("VIDEO SPEC"));
  assert.match(calls[0].prompt, /from Português \(Brasil\) to English/);
  assert.ok(!calls[0].prompt.includes('"ana"'), "ids never leave");
  const vdir = path.join(dir, "lang", "en");
  const s = fs.readFileSync(path.join(vdir, "script.yaml"), "utf8");
  assert.match(s, /say: EN Bom dia!/);
  assert.match(s, /who: ana/);
  assert.ok(!/^language:/m.test(fs.readFileSync(path.join(vdir, "design.yaml"), "utf8")));
  const h = handle(vdir);
  assert.equal(h.spec.language, "en");
  assert.equal(h.spec.format, "portrait");
  const { timeline } = await prepare(h, { quiet: true });
  assert.equal(timeline.language, "en");
  assert.ok(!fs.existsSync(path.join(vdir, "build", "shots")) || !fs.lstatSync(path.join(vdir, "build", "shots")).isSymbolicLink(), "own plates");
  const again = await makeVersions(dir, { ai, log: () => {} });
  assert.equal(again[0].rebuilt, false);
  assert.equal(calls.length, 1, "unchanged source = no AI call");
});
