// lines: reword (text edit of one line, comments kept), the UI lines data, the enhance prompt.
process.env.POSTS_TTS = "none";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cli, tempProject, cleanup } from "./helpers.mjs";
import { PROJECTS } from "../../engine/core/paths.mjs";
import { detail } from "../../engine/server/server.mjs";
import { enhancePrompt } from "../../engine/pipeline/enhance.mjs";

after(cleanup);
const P = tempProject();
const dir = path.join(PROJECTS, P), file = path.join(dir, "script.yaml");
fs.writeFileSync(path.join(dir, "design.yaml"), `cast:\n  narrator: { voice: Davi }\n`);
fs.writeFileSync(file, `title: Teste
# a comment that must stay
scenes:
  - slide: "Um"
    beats:
      - say: "Primeira frase do narrador."
      - say: 'Segunda frase, com "aspas".'
`);

test("reword: changes only line n, keeps comments; a bad n is refused", () => {
  let r = cli("reword", P, "1", "Primeira frase, agora maior.");
  assert.equal(r.code, 0, r.all);
  const s = fs.readFileSync(file, "utf8");
  assert.match(s, /# a comment that must stay/);
  assert.match(s, /say: "Primeira frase, agora maior\."/);
  assert.match(s, /Segunda frase, com "aspas"/);
  r = cli("reword", P, "2", "Segunda nova.");
  assert.equal(r.code, 0, r.all);
  assert.match(fs.readFileSync(file, "utf8"), /say: "Segunda nova\."/);
  r = cli("reword", P, "3", "nada");
  assert.notEqual(r.code, 0);
  assert.match(r.all, /line 1\.\.2/);
});

test("lines tab data: one row per spoken line, in order, with who and text", () => {
  cli("voice", P);
  const L = detail(P).lines;
  assert.deepEqual(L.lines.map((l) => [l.n, l.who, l.text]), [[1, "narrator", "Primeira frase, agora maior."], [2, "narrator", "Segunda nova."]]);
  assert.equal(typeof L.stale, "boolean");
});

test("no voice: key → the configured TTS provider, not a silent 'none' (every AI video came out mute)", async () => {
  const { loadScript } = await import("../../engine/stage/script.mjs");
  const { cfg } = await import("../../engine/core/config.mjs");
  assert.equal(loadScript(file).script.voice.provider, cfg("tts.provider"));
});

test("enhance prompt: keeps the brief verbatim, the spec context and the language", () => {
  const brief = "piada da mosca na sopa, 2 atores, 5 props";
  const p = enhancePrompt({ theme: brief, lang: "pt", seconds: "45", format: "portrait" });
  assert.ok(p.includes(brief));
  assert.match(p, /language: pt/);
  assert.match(p, /length \(s\): 45/);
  assert.match(p, /to research:/);
});
