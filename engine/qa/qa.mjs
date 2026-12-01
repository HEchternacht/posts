// qa.mjs — phase 3 review: the checker (config qa.model, it never saw the plan) looks at a grid of frames of every picked take,
// of the source and of each language version, and reports what a viewer would notice. Its prompt is agents/checker.md "## PHASE qa"
// (+ the VIDEO SPEC, + rules.qa). Every round is kept: projects/<p>/qa.json (rounds[]) + qa/round-N/<lang>-<scene>.jpg.
// Each issue carries the fix type (retake | scene | assets | design) and a severity; the director gets the failing ones.
import fs from "node:fs";
import path from "node:path";
import { ask } from "../agents/claude.mjs";
import { fill, manual, vars } from "../agents/prompt.mjs";
import { cfg, rulesFor } from "../core/config.mjs";
import { ROOT } from "../core/paths.mjs";
import { specBlock } from "../pipeline/spec.mjs";
import { loadQa, loadTakes, picksSig, qaFile } from "../render/takes.mjs";
import { loadScript } from "../stage/script.mjs";
import { ffmpeg } from "../stage/prepare.mjs";
import { ensureLocal } from "../core/storage.mjs";

export const FIXES = ["retake", "scene", "assets", "design"];

/** N evenly spaced frames of a clip → one grid image (3 columns, time order, tile 1 = top-left) */
function grid(video, seconds, out, n = cfg("qa.frames")) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  ffmpeg(["-y", "-loglevel", "error", "-i", video, "-vf", `fps=${(n / seconds).toFixed(4)},scale=320:-2,tile=3x${Math.ceil(n / 3)}:padding=4`, "-frames:v", "1", "-q:v", "4", out]);
  return out;
}

/** the checker's reply → {scene: {ok, issues}} (unknown fix → scene, unknown severity → high) */
export function parse(txt, ids) {
  const m = String(txt).match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`the QA reply has no JSON:\n${String(txt).slice(0, 1500)}`);
  let o;
  try { o = JSON.parse(m[0]).scenes ?? {}; } catch (er) { throw new Error(`the QA reply is not valid JSON (${er.message}):\n${m[0].slice(0, 1500)}`); }
  return Object.fromEntries(ids.map((id) => {
    const s = o[id] ?? { ok: true, issues: [] };
    const issues = (Array.isArray(s.issues) ? s.issues : []).filter((x) => x?.what).map((x) => ({
      tile: Number(x.tile) || null, what: String(x.what), severity: x.severity === "low" ? "low" : "high",
      fix: FIXES.includes(x.fix) ? x.fix : "scene", change: String(x.change ?? "") }));
    return [id, { ok: !issues.length, issues }];
  }));
}

export const failing = (i) => cfg("qa.fail_on") === "any" || i.severity === "high";

/** the prompt for one version's grids */
export function qaPrompt(project, lang, imgs) {
  const text = fill(manual("checker").phases.qa, vars(project, { lang, images: imgs.map((i) => `- scene "${i.scene}" (${i.seconds.toFixed(1)} s): ${i.file}`).join("\n") }));
  return [specBlock(project), text, rulesFor("qa").trim()].filter(Boolean).join("\n\n");
}

/**
 * One QA round over the source project + its language versions.
 * @param {string} project  @param {{p: {dir, file}, lang}[]} versions (the source first)
 * @param {{log?, ai?}} o  ai = the ask() to use (tests pass a fake)
 * @returns the round (also appended to qa.json)
 */
export async function runQA(project, versions, { log = (s) => process.stdout.write(s), ai = ask } = {}) {
  const src = versions[0].p, Q = loadQa(src.dir), n = (Q.rounds.at(-1)?.n ?? 0) + 1;
  const round = { n, at: new Date().toISOString(), model: cfg("qa.model"), picks: picksSig(src.dir), passed: true, issues: 0, langs: {} };
  if (!cfg("qa.enabled")) { round.skipped = true; log("QA is off (qa.enabled: false) — passes without looking\n"); }
  else for (const { p, lang } of versions) {
    ensureLocal(p.dir, "takes");
    const T = loadTakes(p.dir), imgs = [];
    for (const s of loadScript(p.file).script.scenes) {
      const k = T.scenes[s.id]?.takes.find((t) => t.n === T.scenes[s.id].pick);
      if (!k) throw new Error(`${lang}: scene "${s.id}" has no take — node posts.mjs take ${project} all`);
      const seconds = k.frames / k.fps, file = path.join(src.dir, "qa", `round-${n}`, `${lang}-${s.id}.jpg`);
      grid(path.resolve(p.dir, k.file), seconds, file);
      imgs.push({ scene: s.id, file: path.relative(ROOT, file).replace(/\\/g, "/"), seconds, take: k.n });
    }
    log(`── QA ${lang}: ${imgs.length} scene grids → ${round.model}\n`);
    let scenes;
    for (let t = 1; ; t++) {
      const prompt = qaPrompt(project, lang, imgs) + (t > 1 ? "\n(Your last reply was not valid JSON. Reply with the JSON only.)" : "");
      try { scenes = parse(await ai({ project, task: `qa-${lang}`, role: "checker", model: cfg("qa.model"), effort: "low", prompt, log }), imgs.map((i) => i.scene)); break; }
      catch (e) { if (t >= 2) throw new Error(`QA ${lang}: ${e.message}`); log(`  ${e.message.split("\n")[0]} — asking again\n`); }
    }
    for (const i of imgs) Object.assign(scenes[i.scene], { take: i.take, image: i.file });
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

/** the failing issues of a round as the director's report (cut to 6000 chars, v1) */
export function report(round, source) {
  const lines = [];
  for (const [lang, L] of Object.entries(round.langs ?? {})) for (const [id, s] of Object.entries(L.scenes)) for (const i of s.issues.filter(failing))
    lines.push(`- scene ${id}${lang !== source ? ` (${lang} version)` : ""}, take ${s.take}, tile ${i.tile ?? "?"} [${i.severity}, fix: ${i.fix}]: ${i.what}${i.change ? ` → ${i.change}` : ""}`);
  return lines.join("\n").slice(0, 6000);
}
