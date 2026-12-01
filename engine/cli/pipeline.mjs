// cli/pipeline.mjs — run, approve, fix, redo, stop, qa: the 4-phase pipeline (engine/pipeline/run.mjs).
import { existingProject, rel } from "../core/paths.mjs";
import { runPipeline, approve, stop, finalRequest } from "../pipeline/run.mjs";
import { PHASES } from "../pipeline/state.mjs";
import { spec } from "../pipeline/spec.mjs";
import { handle } from "../stage/prepare.mjs";
import { runQA } from "../qa/qa.mjs";

/** print the outcome; a failed run exits 1 with its full error (already in the log) */
function done(p, r) {
  if (!r.ok) { process.exitCode = 1; console.error(`\n✗ run stopped: ${r.error}\n  log: projects/${p}/logs/run.log`); return; }
  console.log(r.video ? `\n★ done: ${rel(r.video)}` : r.review === "approval" ? `\nwaiting for your approval — node posts.mjs approve ${p}` : `\nstopped (${r.done.join(", ") || "nothing new"}). Continue: node posts.mjs run ${p}`);
}
const VIEWS = ["ui", "cli", "both"];
const job = (f) => {
  if (f.view !== undefined && !VIEWS.includes(f.view)) throw new Error(`--view ${f.view}: ui (headless, watch in the studio) | cli (a Claude Code window per AI call) | both`);
  return { until: f.until, model: f.model, effort: f.effort, view: f.view, note: typeof f.note === "string" ? f.note : undefined, approval: f["no-approval"] ? false : undefined };
};

export const commands = {
  run: {
    projectArg: true,
    help: `run <p> [--until ${PHASES.join("|")}] [--model claude/opus] [--effort low] [--view ui|cli|both] [--note "wishes"] [--no-approval]   make the video (continues where it stopped)`,
    async run(pos, f) { const p = pos[0]; if (!p) throw new Error(`usage: ${commands.run.help}`); done(p, await runPipeline(p, job(f))); },
  },
  approve: {
    projectArg: true,
    help: "approve <p> [--no-run]   approve the pre-final draft, then render the final",
    async run(pos, f) {
      const p = pos[0];
      existingProject(p);
      const a = approve(p);
      console.log(a ? `approved ${a.id}` : `approved${finalRequest(p) ? "" : " (no pending draft request)"}`);
      if (!f["no-run"]) done(p, await runPipeline(p, job(f)));
    },
  },
  fix: {
    projectArg: true,
    help: `fix <p> "what to change in the takes"   the AI changes and retakes; QA and final run again on the next run`,
    async run(pos, f) {
      const [p, ...note] = pos;
      if (!note.length) throw new Error(`usage: ${commands.fix.help}`);
      const r = await runPipeline(p, { ...job(f), fix: note.join(" ") });
      if (r.ok) console.log(`\nfixed. Continue: node posts.mjs run ${p}`); else done(p, r);
    },
  },
  redo: {
    projectArg: true,
    help: `redo <p> <${PHASES.join("|")}> [--note "…"]   do that phase (and the later ones) again; story + note = revise, story alone = rewrite`,
    async run(pos, f) {
      const [p, phase] = pos;
      if (!PHASES.includes(phase)) throw new Error(`usage: ${commands.redo.help}`);
      done(p, await runPipeline(p, { ...job(f), redo: phase }));
    },
  },
  stop: {
    projectArg: true,
    help: "stop <p>   stop a running pipeline (the whole process tree)",
    async run(pos) { const r = await stop(pos[0]); console.log(r ? `stopped pid ${r.pid} (phase ${r.phase ?? "-"})` : "not running"); },
  },
  qa: {
    projectArg: true,
    help: "qa <p>   one QA round now (the checker looks at the picked takes) → qa.json",
    async run(pos) {
      const p = pos[0], dir = existingProject(p);
      const r = await runQA(p, [{ p: handle(dir), lang: spec(p).language }]);
      if (!r.passed) process.exitCode = 1;
    },
  },
};
