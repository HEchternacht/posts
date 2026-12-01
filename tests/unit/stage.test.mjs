// stage: script schema + VIDEO SPEC, timeline, check rules, catalog widgets / motions / sfx, subtitle colour per speaker.
process.env.POSTS_TTS = "none";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { cli, tempProject, cleanup } from "./helpers.mjs";
import { PROJECTS, ROOT } from "../../engine/core/paths.mjs";
import { setProject } from "../../engine/catalog/catalog.mjs";
import { setSpec } from "../../engine/pipeline/spec.mjs";
import { handle, prepare, screenNotes, unusedMedia, unusedNote } from "../../engine/stage/prepare.mjs";
import { dropMedia } from "../../engine/media/research.mjs";

after(cleanup);
const P = tempProject();
setProject(P);
const dir = path.join(PROJECTS, P);
const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
const DESIGN = `cast:\n  ana: { character: ana, voice: Isadora, color: "#ffd166" }\n  narrator: { voice: Davi, color: "#8ecae6" }\nsets:\n  cafe: { set: cafe }\n`;
write("design.yaml", DESIGN);
const SCRIPT = (extra = "") => `title: Teste
scenes:
  - slide: "Números"
    beats:
      - say: "Uma frase dita pelo narrador sem ninguém na tela."
        show: { id: n1, example_count: 42 }
      - say: "Outra frase curta."
        who: ana
${extra}`;

test("baselines pass check (stage regression)", () => {
  for (const b of ["_baseline", "_baseline_story", "_baseline_media"]) {
    const r = cli("check", "--dir", `tests/baselines/${b}`);
    assert.equal(r.code, 0, `${b}:\n${r.all}`);
    assert.match(r.out, /OK — script is valid/);
  }
});

test("timeline is deterministic and follows the VIDEO SPEC frame", async () => {
  write("script.yaml", SCRIPT());
  const a = await prepare(handle(dir), { quiet: true }), b = await prepare(handle(dir), { quiet: true });
  assert.deepEqual(JSON.parse(JSON.stringify(a.timeline)), JSON.parse(JSON.stringify(b.timeline)));
  assert.equal(a.timeline.width, 1080);
  setSpec(P, { format: "landscape" });
  const c = await prepare(handle(dir), { quiet: true });
  assert.equal(c.timeline.width, 1920);
  assert.equal(c.timeline.height, 1080);
  setSpec(P, { format: "portrait" });
});

test("format / style in script.yaml or design.yaml must match the spec", async () => {
  write("script.yaml", `format: landscape\n${SCRIPT()}`);
  await assert.rejects(prepare(handle(dir), { quiet: true }), /format: comes from the VIDEO SPEC \(portrait\)/);
  write("script.yaml", SCRIPT());
  write("design.yaml", `style: lesson\n${DESIGN}`);
  await assert.rejects(prepare(handle(dir), { quiet: true }), /style comes from the VIDEO SPEC/);
  write("design.yaml", DESIGN);
});

test("catalog widget is known; a project-only widget id is suggested", async () => {
  write("script.yaml", SCRIPT());
  const c = await prepare(handle(dir), { quiet: true });
  const item = c.timeline.scenes[0].items[0];
  assert.equal(item.widget, "example_count");
  assert.equal(item.states[0].props.value, 42);
  write("script.yaml", SCRIPT().replace("example_count: 42", "example_cont: 42"));
  await assert.rejects(prepare(handle(dir), { quiet: true }), /did you mean "example_count"/);
});

test("subtitle colour per speaker (cast.<id>.color, narrator for lines with no who)", async () => {
  write("script.yaml", SCRIPT());
  const { timeline } = await prepare(handle(dir), { quiet: true });
  const cues = timeline.subtitles.cues;
  assert.ok(cues.some((q) => q.who === null && q.color === "#8ecae6"), "narrator colour");
  assert.ok(cues.some((q) => q.who === "ana" && q.color === "#ffd166"), "ana colour");
  write("design.yaml", DESIGN.replace('"#ffd166"', '"yellow"'));
  await assert.rejects(prepare(handle(dir), { quiet: true }), /color "yellow" — a hex colour/);
  write("design.yaml", DESIGN);
});

test("motions resolve from the catalog into the Blender plan; unknown ones fail", async () => {
  const set = `  - set: cafe\n    cast: [ana]\n    custom: { example_spin: { speed: 2 } }\n    beats:\n      - say: "Girando."\n        show: { id: t1, text: "gira" }\n`;
  write("script.yaml", SCRIPT(set));
  const c = await prepare(handle(dir), { quiet: true });
  const plan = Object.values(c.plans).find((x) => x.kind === "set");
  assert.ok(plan.motion_files.example_spin.endsWith(path.join("example_spin", "1", "motion.py")));
  assert.equal(fs.readFileSync(path.join(dir, "catalog.lock.yaml"), "utf8").includes("motion/example_spin: 1"), true, "pinned on use");
  write("script.yaml", SCRIPT(set.replace("example_spin:", "example_spn:")));
  await assert.rejects(prepare(handle(dir), { quiet: true }), /no motion "example_spn".*did you mean "example_spin"/s);
});

test("set scenes: place [x, y, w, h] is a fraction of the FRAME, not of the overlay band (#70)", async () => {
  const set = `  - set: cafe
    cast: [ana]
    beats:
      - say: "Números."
        show: [{ id: w, stat: 42, place: [0.04, 0.05, 0.92, 0.2] }, { id: p, text: "x", place: [0.5, 0.04, 0.46, 0.3] }]
`;
  write("script.yaml", SCRIPT(set));
  const c = await prepare(handle(dir), { quiet: true });
  const sc = c.timeline.scenes.find((s) => s.kind === "set");
  const inFrame = (r) => [sc.board.x + r[0] * sc.board.w, sc.board.y + r[1] * sc.board.h, r[2] * sc.board.w, r[3] * sc.board.h].map((v) => +v.toFixed(4));
  assert.deepEqual(inFrame(sc.items.find((i) => i.id === "w").rect), [0.04, 0.05, 0.92, 0.2]);
  assert.deepEqual(inFrame(sc.items.find((i) => i.id === "p").rect), [0.5, 0.04, 0.46, 0.3]);
});

test("script gap: is the silence after each line (#65)", async () => {
  write("script.yaml", SCRIPT());
  const a = (await prepare(handle(dir), { quiet: true })).timeline;
  write("script.yaml", `gap: 0
${SCRIPT()}`);
  const b = (await prepare(handle(dir), { quiet: true })).timeline;
  assert.equal(a.frames - b.frames, 2 * Math.round((await import("../../engine/core/config.mjs")).config().timing.gap * a.fps));
  assert.ok(b.speech > 0 && b.speech === a.speech);
  write("script.yaml", `gap: 5
${SCRIPT()}`);
  await assert.rejects(prepare(handle(dir), { quiet: true }), /gap: seconds of silence after each line, 0..2/);
});

test("set scenes: point: <prop | mark | cast | [x, y, z]> — the beat's who points (#57)", async () => {
  const set = (pt) => `  - set: cafe
    cast: [ana]
    beats:
      - say: "Olha ali."
        who: ana
        point: ${pt}
`;
  write("script.yaml", SCRIPT(set("[1, 2, 1.2]")));
  const c = await prepare(handle(dir), { quiet: true });
  const plan = Object.values(c.plans).find((x) => x.kind === "set");
  const g = plan.gestures.find((x) => x.type === "point");
  assert.deepEqual([g.who, g.at], ["ana", [1, 2, 1.2]]);
  assert.ok(g.hold > 0);
  write("script.yaml", SCRIPT(set("nowhere")));
  await assert.rejects(prepare(handle(dir), { quiet: true }), /point at "nowhere" — in a set scene point at a prop, a mark\/item of the set/);
  write("script.yaml", SCRIPT(set("ana").replace("point:", "tap:")));
  await assert.rejects(prepare(handle(dir), { quiet: true }), /in a set scene use point:/);
});

test("sfx come from the catalog (pinned)", async () => {
  write("script.yaml", SCRIPT().replace("        who: ana\n", "        who: ana\n        sfx: boom\n"));
  const { timeline } = await prepare(handle(dir), { quiet: true });
  assert.equal(timeline.sfx.length, 1);
  assert.ok(fs.existsSync(path.join(dir, "build", timeline.sfx[0].src)));
  // feedback #29: a list (or nothing) used to resolve to the project folder itself and crash prepare with EPERM
  write("script.yaml", SCRIPT().replace("        who: ana\n", "        who: ana\n        sfx: [boom, whoosh]\n"));
  await assert.rejects(prepare(handle(dir), { quiet: true }), /sfx: one sound per beat \(got a list: \["boom","whoosh"\]\)/);
  write("script.yaml", SCRIPT().replace("        who: ana\n", "        who: ana\n        sfx: { volume: 0.3 }\n"));
  await assert.rejects(prepare(handle(dir), { quiet: true }), /sfx: needs a sound id/);
});

test("check: length outside the spec, and media shown through any key counts as shown", async () => {
  write("script.yaml", SCRIPT());
  const p = handle(dir);
  setSpec(P, { min_seconds: 60, max_seconds: 90 });
  const { timeline } = await prepare(handle(dir), { quiet: true });
  assert.match(screenNotes(handle(dir), timeline).join("\n"), /outside the VIDEO SPEC 60–90 s — anywhere inside is fine: add a real beat/);
  setSpec(P, { min_seconds: 5, max_seconds: 90 });
  fs.mkdirSync(path.join(dir, "media"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tests", "baselines", "_baseline_media", "media", fs.readdirSync(path.join(ROOT, "tests/baselines/_baseline_media/media")).find((f) => /\.(png|jpe?g)$/i.test(f))), path.join(dir, "media", "foto.jpg"));
  write("research.yaml", "notes: x\nmedia:\n  foto: { file: media/foto.jpg, credit: teste }\n");
  assert.deepEqual(screenNotes(handle(dir), timeline), [], "an unused picture is not a screen note (it has its own reminder)");
  assert.deepEqual(unusedMedia(p), ["foto"]);
  assert.match(unusedNote(p, ["foto"]), /If you chose not to use them, that is fine .*media drop .*If you forgot them, here is the reminder/);
  write("script.yaml", SCRIPT().replace("example_count: 42", "example_count: 42, photo: foto"));
  assert.deepEqual(unusedMedia(handle(dir)), [], "photo: foto counts as shown");
  assert.throws(() => dropMedia(dir, "foto"), /"foto" is still shown in script\.yaml/);
  write("script.yaml", SCRIPT());
  write("research.yaml", "notes: x\nmedia:\n  # the photo\n  foto: { file: media/foto.jpg, credit: teste }\n  other: { file: media/other.jpg }\n");
  assert.deepEqual(dropMedia(dir, "foto"), { id: "foto", file: "media/foto.jpg" });
  assert.ok(!fs.existsSync(path.join(dir, "media", "foto.jpg")));
  const y = fs.readFileSync(path.join(dir, "research.yaml"), "utf8");
  assert.ok(!/foto/.test(y.replace("# the photo", "")) && /other:/.test(y), y);
  assert.throws(() => dropMedia(dir, "nope"), /no media "nope" in .*research.yaml/);
});

test("props color: repaints the prop's main colour (v1 only swapped #c0392b)", async () => {
  const { recolorMain } = await import("../../engine/stage/timeline.mjs");
  const { loadAsset } = await import("../../engine/catalog/library.mjs");
  assert.deepEqual(recolorMain(loadAsset("prop", "car").y, "#2e86de"), { "#c0392b": "#2e86de" });
  const crate = recolorMain(loadAsset("prop", "crate").y, "#2e86de");
  assert.ok(crate && Object.keys(crate)[0] !== "#c0392b", JSON.stringify(crate));
  assert.equal(recolorMain({ parts: [] }, "#fff"), null);
});

test("lineNotes: a story line cut or rewritten after the story is noted; word for word, split over beats or prose is fine", async () => {
  const { lineNotes } = await import("../../engine/stage/prepare.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lines-"));
  fs.writeFileSync(path.join(dir, "script.md"), 'ZECA: "Fala baixo, senão todo mundo vai querer!"\nMARCOS: "Garçom! Tem uma mosca na minha sopa!"\nhe sighs: ok then\n');
  const L = (...t) => t.map((text) => ({ text }));
  assert.deepEqual(lineNotes({ dir }, L("Fala baixo, senão todo mundo vai querer!", "Garçom!", "Tem uma mosca na minha sopa!", "ok then")), []);
  const n = lineNotes({ dir }, L("Fala baixo, todo mundo vai querer!"));
  assert.equal(n.length, 1);
  assert.match(n[0], /not the story's words \(script\.md \/ shots\.md: "Fala baixo, senão todo mundo vai querer!"\)/);
  assert.deepEqual(lineNotes({ dir: os.tmpdir() + "/none-" + process.pid }, L("anything")), []);
});
