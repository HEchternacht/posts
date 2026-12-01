// dream: candidates (grouped), promote (next version, origin marked, golden, index), compare (SSIM), feedback digest, the prompt.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, PROJECTS, CATALOG } from "../../engine/core/paths.mjs";
import { cleanup, tempProject, ownCatalog, cli } from "./helpers.mjs";

process.env.POSTS_FEEDBACK_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fb-")), "feedback.db");
const D = await import("../../engine/catalog/dream.mjs");
const fb = await import("../../engine/feedback/store.mjs");
const { ffmpeg } = await import("../../engine/stage/prepare.mjs");
after(cleanup);

const W = `zz_test_dw${process.pid}`;
const widget = (p, id, body = "export default () => null;\n") => {
  const d = path.join(PROJECTS, p, "custom", "widgets", id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "widget.tsx"), body);
  fs.writeFileSync(path.join(d, "item.yaml"), "# my widget\ndescription: a price card\n");
  return d;
};

test("candidates: unpromoted custom items, same id or same content = one group", () => {
  const a = tempProject(`zz_test_da${process.pid}`), b = tempProject(`zz_test_db${process.pid}`);
  widget(a, W); widget(b, W, "export default () => 1;\n"); widget(b, `${W}_copy`);
  const g = D.candidates().filter((x) => x.key.includes(W));
  assert.equal(g.length, 1, JSON.stringify(g));
  assert.deepEqual(g[0].items.map((i) => `${i.project}:${i.id}`).sort(), [`${a}:${W}`, `${b}:${W}`, `${b}:${W}_copy`].sort());
  assert.match(D.candidateLines(g), new RegExp(`widget/${W}: .*widget\\.tsx.*a price card`));
});

test("promote: next catalog version, origin marked (comments kept), golden kept, index rebuilt; --same; then not a candidate", () => {
  const p = tempProject(`zz_test_dp${process.pid}`), q = tempProject(`zz_test_dq${process.pid}`);
  const src = widget(p, W), id = `${W}_card`;
  ownCatalog(path.join(CATALOG, "widgets", id));
  const png = path.join(os.tmpdir(), `zz_${process.pid}.png`);
  ffmpeg(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", png]);
  const r = D.promote(p, "widget", W, { as: id, golden: png });
  ownCatalog(r.golden);
  assert.equal(r.version, 1);
  const y = fs.readFileSync(path.join(CATALOG, "widgets", id, "1", "item.yaml"), "utf8");
  assert.match(y, /version: 1/); assert.match(y, new RegExp(`origin: ${p}/${W}`)); assert.ok(!/promoted:/.test(y));
  assert.ok(fs.existsSync(path.join(CATALOG, "widgets", id, "1", "widget.tsx")));
  const o = fs.readFileSync(path.join(src, "item.yaml"), "utf8");
  assert.match(o, /^# my widget/); assert.match(o, new RegExp(`promoted: ${id}@1`));
  assert.ok(fs.existsSync(path.join(ROOT, "tests", "golden", "widgets", `${id}@1.png`)));
  assert.match(fs.readFileSync(path.join(CATALOG, "INDEX.md"), "utf8"), new RegExp(`- ${id}: a price card`));
  assert.equal(D.promote(p, "widget", W, { as: id }).version, 2, "again = the next version");
  widget(q, `${W}_dup`);
  assert.equal(D.promote(q, "widget", `${W}_dup`, { same: `${id}@1` }).same, true);
  assert.throws(() => D.promote(q, "widget", `${W}_dup`, { same: `${id}@9` }), /no catalog widget .* version 9/);
  assert.ok(!D.candidates().some((g) => g.items.some((i) => i.project === p || i.project === q)));
  assert.throws(() => D.promote(p, "widget", "nope"), /no widget "nope" in projects\/.*custom\/widgets\/nope \(missing widget\.tsx\)/);
});

test("compare: same still passes, a different one fails", () => {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "cmp-")), a = path.join(t, "a.png"), b = path.join(t, "b.png"), c = path.join(t, "c.png");
  ffmpeg(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=s=160x120", "-frames:v", "1", a]);
  fs.copyFileSync(a, b);
  ffmpeg(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=160x120", "-frames:v", "1", c]);
  assert.equal(D.compare(a, b).ok, true);
  assert.equal(D.compare(a, c).ok, false);
  const r = cli("dream", "compare", a, c);
  assert.equal(r.code, 1); assert.match(r.out, /DIFFERENT/);
});

test("feedback digest: reported rows with the transcripts of their run, lookups grouped; the prompt has both phases", () => {
  const p = tempProject(`zz_test_df${process.pid}`);
  fs.mkdirSync(path.join(PROJECTS, p, "logs", "ai"), { recursive: true });
  fs.writeFileSync(path.join(PROJECTS, p, "logs", "ai", "calls.jsonl"), JSON.stringify({ run: "R1", transcript: `projects/${p}/logs/ai/x-director-build.jsonl` }) + "\n");
  const g = fb.add({ kind: "gap", who: "stager", project: p, run: "R1", text: "no list of marks because INFO lacks it" });
  for (let i = 0; i < 3; i++) fb.add({ kind: "lookup", who: "animator", project: p, run: "R1", text: "read engine/remotion/src/Post.tsx", file: "engine/remotion/src/Post.tsx" });
  const d = D.feedbackDigest({ project: p });
  assert.equal(d.rows, 1); assert.equal(d.lookups, 3);
  assert.match(d.text, new RegExp(`#${g} gap \\[stager@${p}\\] no list of marks[\\s\\S]*transcripts: projects/${p}/logs/ai/x-director-build\\.jsonl`));
  assert.match(d.text, /3× animator read engine\/remotion\/src\/Post\.tsx {2}ids: \d+,\d+,\d+/);
  const pr = D.dreamPrompt("both", { project: p });
  assert.match(pr.prompt, /^JOB: you are the maintainer/);
  assert.match(pr.prompt, /PROMOTE these project items[\s\S]*FEEDBACK to fix[\s\S]*no list of marks/);
  assert.ok(!/\{\{(candidates|feedback)\}\}/.test(pr.prompt));
  assert.equal(pr.feedback, 4);
  assert.throws(() => D.dreamPrompt("all"), /dream promote\|feedback\|both/);
});
