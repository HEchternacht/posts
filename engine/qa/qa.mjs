// qa.mjs — stage "qa": before the final, a cheap vision model (posts.config.yaml qa.model, default claude/haiku) looks at a
// grid of frames of every picked take — the source and each language version — and reports what a viewer would notice:
// warped / deformed models, unreadable text (dark on dark, cut off), broken frames. Each issue carries the fix:
//   retake = render the scene again · scene = edit that scene of the script · assets / design = redo that stage.
// Every round is kept: projects/<name>/qa.json (rounds[]) + qa/round-N/<lang>-<scene>.jpg. e2e (auto.mjs) applies the fixes.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askVision, modelName, parseModel, subModel } from "../agents/claude.mjs";
import { cfg, rulesFor } from "../core/config.mjs";
import { loadQa, loadTakes, picksSig, qaFile } from "../render/takes.mjs";
import { loadScript } from "../stage/script.mjs";
import { ensureLocal } from "../core/storage.mjs";

const VIDEO = path.dirname(path.dirname(fileURLToPath(import.meta.url))), ROOT = path.dirname(VIDEO);
export const FIXES = ["retake", "scene", "assets", "design"];

function ffmpeg(args) {
  let r = spawnSync(process.env.FFMPEG ?? "ffmpeg", args, { encoding: "utf8" });
  if (r.error) r = spawnSync("npx", ["remotion", "ffmpeg", ...args], { cwd: VIDEO, encoding: "utf8", shell: true });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${(r.stderr || r.error?.message || "").slice(-800)}`);
}

/** N evenly spaced frames of a clip → one grid image (3 columns, time order, tile 1 = top-left) */
function grid(video, seconds, out, n = cfg("qa.frames")) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  ffmpeg(["-y", "-loglevel", "error", "-i", video, "-vf", `fps=${(n / seconds).toFixed(4)},scale=320:-2,tile=3x${Math.ceil(n / 3)}:padding=4`, "-frames:v", "1", "-q:v", "4", out]);
  return out;
}

const PROMPT = (lang, imgs) => `You are the visual QA of short explainer videos (low-poly 3D animation, portrait 9:16, language: ${lang}).
Use the Read tool to look at EVERY image below. Each image is one scene: a grid of frames in time order (tile 1 = top-left, left to right, row by row).

Report ONLY real defects a viewer would notice:
- deformed, warped, stretched, exploded or melted 3D models; limbs through bodies; people floating, sunk into the floor or cut in half
- text that is hard to read: low contrast (dark on dark, light on light), cut off by the frame edge, overlapping other text, too small
- black / empty / broken frames, a missing picture, render glitches
- dead screen: several tiles in a row showing only an empty wall / the bare set, no person in focus and nothing shown (fix: scene — show a picture or fact there)
- subtitles or titles covering the important thing
Do NOT report the low-poly style, simple shapes, colors or composition choices, or anything you are not sure about.

For each issue pick the fix:
  "retake" = just render the scene again (a random glitch, a pose went wrong once)
  "scene"  = edit that scene of the script (text color / place / size, camera, what is shown) — say exactly what to change
  "assets" = a person or place model itself is broken (in every scene) — say which
  "design" = the whole look is wrong (colors, lighting) — say what
severity: "high" = clearly broken / unreadable, "low" = small.

Reply with ONLY this JSON (every scene, ok:true with [] when fine), no markdown:
{"scenes": {"<scene>": {"ok": true, "issues": [{"tile": 1, "what": "…", "severity": "high", "fix": "scene", "change": "…"}]}}}

Images:
${imgs.map((i) => `- scene "${i.scene}" (${i.seconds.toFixed(1)} s): ${i.file}`).join("\n")}${rulesFor("qa")}`;

function parse(txt, ids) {
  const m = String(txt).match(/\{[\s\S]*\}/);
  if (!m) throw new Error("the QA reply has no JSON");
  const o = JSON.parse(m[0]).scenes ?? {};
  return Object.fromEntries(ids.map((id) => {
    const s = o[id] ?? { ok: true, issues: [] };
    const issues = (Array.isArray(s.issues) ? s.issues : []).filter((x) => x?.what).map((x) => ({
      tile: Number(x.tile) || null, what: String(x.what), severity: x.severity === "low" ? "low" : "high",
      fix: FIXES.includes(x.fix) ? x.fix : "scene", change: String(x.change ?? "") }));
    return [id, { ok: !issues.length, issues }];
  }));
}

export const failing = (i) => cfg("qa.fail_on") === "any" || i.severity === "high";

/**
 * One QA round over the source project + its language versions.
 * @param {{dir, name}} src  @param {{p: {dir, file}, lang}[]} versions (the source first)
 * @returns {Promise<object>} the round, also appended to qa.json
 */
export async function runQA(src, versions, { log = (s) => process.stdout.write(s), model } = {}) {
  const Q = loadQa(src.dir), n = (Q.rounds.at(-1)?.n ?? 0) + 1;
  const sel = model ? parseModel(model) : subModel(cfg("qa.model"));
  const round = { n, at: new Date().toISOString(), model: modelName(sel), picks: picksSig(src.dir), passed: true, issues: 0, langs: {} };
  if (!cfg("qa.enabled")) { round.skipped = true; log("QA is off (qa.enabled: false) — passes without looking\n"); }
  else for (const { p, lang } of versions) {
    ensureLocal(p.dir, "takes");
    const T = loadTakes(p.dir), imgs = [];
    for (const s of loadScript(p.file).script.scenes) {
      const k = T.scenes[s.id]?.takes.find((t) => t.n === T.scenes[s.id].pick);
      if (!k) throw new Error(`${lang}: scene "${s.id}" has no take — node posts.mjs take ${src.name} all`);
      const seconds = k.frames / k.fps, file = path.join(src.dir, "qa", `round-${n}`, `${lang}-${s.id}.jpg`);
      grid(path.join(ROOT, k.file), seconds, file);
      imgs.push({ scene: s.id, file, seconds, take: k.n });
    }
    log(`── QA ${lang}: ${imgs.length} scene grids → ${round.model}\n`);
    let scenes;
    for (let t = 1; ; t++) {
      try { scenes = parse(await askVision(sel, PROMPT(lang, imgs) + (t > 1 ? "\n(Your last reply was not valid JSON. Reply with the JSON only.)" : ""), { log, dir: src.dir, name: `qa-${lang}` }), imgs.map((i) => i.scene)); break; }
      catch (e) { if (t >= 2) throw new Error(`QA ${lang}: ${e.message}`); log(`  ${e.message} — asking again\n`); }
    }
    for (const i of imgs) Object.assign(scenes[i.scene], { take: i.take, image: path.relative(src.dir, i.file).replace(/\\/g, "/") });
    round.langs[lang] = { scenes };
    for (const [id, s] of Object.entries(scenes)) for (const i of s.issues) {
      round.issues++;
      if (failing(i)) round.passed = false;
      log(`  ${failing(i) ? "✗" : "·"} ${lang}/${id} tile ${i.tile ?? "?"} [${i.severity}, fix: ${i.fix}] ${i.what}${i.change ? ` → ${i.change}` : ""}\n`);
    }
  }
  Q.rounds.push(round);
  fs.writeFileSync(qaFile(src.dir), JSON.stringify(Q, null, 1));
  log(round.passed ? `✓ QA round ${n} passed (${round.issues} small note${round.issues === 1 ? "" : "s"})\n` : `✗ QA round ${n}: ${round.issues} issue(s)\n`);
  return round;
}

/** what to do about a round's failing issues: {stages: {assets|design: [text]}, scenes: {id: [text]}, retakes: [{scene, lang}]} */
export function fixPlan(round, source) {
  const plan = { stages: {}, scenes: {}, retakes: [] };
  for (const [lang, L] of Object.entries(round.langs ?? {})) for (const [id, s] of Object.entries(L.scenes)) for (const i of s.issues.filter(failing)) {
    const text = `- ${i.what}${i.change ? ` → ${i.change}` : ""}${lang !== source ? ` (seen in the ${lang} version)` : ""}`;
    if (i.fix === "assets" || i.fix === "design") (plan.stages[i.fix] ??= []).push(text);
    else if (i.fix === "scene") (plan.scenes[id] ??= []).push(text);
    else plan.retakes.push({ scene: id, lang });
  }
  plan.retakes = plan.retakes.filter((r, k, a) => !plan.scenes[r.scene] && a.findIndex((x) => x.scene === r.scene && x.lang === r.lang) === k);
  return plan;
}
