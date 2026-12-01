// make.mjs — the commands that turn script.yaml into pictures and sound: check, scenes (… still, sheet, take, final as they land).
// <p> is a project name; --dir <folder> works on any folder with a script.yaml + project.yaml (tests/baselines/<name>).
import path from "node:path";
import { existingProject } from "../core/paths.mjs";
import { ScriptError } from "../stage/script.mjs";
import { handle, prepare, printTimeline, screenProblems } from "../stage/prepare.mjs";

export function target(pos, f) {
  if (f.dir) return handle(path.resolve(String(f.dir)));
  if (!pos[0]) throw new Error("missing project name (or --dir <folder>)");
  return handle(existingProject(pos[0]));
}

/** check = the script is valid AND the video would show what it should (research media used, no empty 3D wall, length in spec) */
export async function check(p, { log = console.log } = {}) {
  const c = await prepare(p);
  printTimeline(c.timeline, log);
  const bad = screenProblems(p, c.timeline);
  if (bad.length) throw new ScriptError(`the script runs, but the video would not show what it should:\n${bad.map((x) => `  - ${x}`).join("\n")}`);
  return c;
}

export const commands = {
  check: {
    projectArg: true,
    help: "check <p> | --dir <folder>   validate script.yaml + design.yaml, print the timeline, refuse what a viewer would miss",
    async run(pos, f) {
      const p = target(pos, f);
      await check(p);
      console.log(`\nOK — script is valid. Next: node posts.mjs still ${p.name} --scene <id>  (look at it)`);
    },
  },
  scenes: {
    projectArg: true,
    help: "scenes <p> | --dir <folder>   each scene: start–end seconds + beats (for still --at / --beat), total vs the spec length",
    async run(pos, f) {
      const p = target(pos, f), tl = (await prepare(p, { quiet: true })).timeline;
      for (const s of tl.scenes) console.log(`${s.id.padEnd(14)} ${(s.from / tl.fps).toFixed(1).padStart(6)}s - ${((s.from + s.frames) / tl.fps).toFixed(1).padStart(6)}s   ${s.beats.length} beats`);
      console.log(`total ${(tl.frames / tl.fps).toFixed(1)} s (spec ${p.spec.min_seconds}–${p.spec.max_seconds} s)`);
    },
  },
};
